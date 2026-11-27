/**
 * FabricAdapter — renders the Document into a Fabric.js canvas
 * and dispatches user gestures back to the store.
 *
 * Fabric is only the VIEW. The Document (zustand store) is the
 * single source of truth.
 */
import { Canvas, FabricImage, IText, Rect, Pattern, Shadow, filters } from 'fabric';
import { createDefaultLayer } from '../document/schema.js';
import { loadFont, loadDocumentFonts } from './fonts.js';
import { createFabricShape, getShapeGeometryKey } from './shapes.js';
import { PaintEngine } from './paintEngine.js';
import { commitPixelEdit } from '../document/store.js';
import { createFabricGradient, isGradient } from './gradients.js';
import { floodFill } from './floodFill.js';
import { addRecentColor } from './colorManager.js';
import { compileAdjustmentsLuts } from './lutEngine.js';
import { CurvesLevelsLutFilter } from './lutFilter.js';

export class FabricAdapter {
  /**
   * @param {HTMLCanvasElement} canvasEl
   * @param {import('zustand').StoreApi} store
   * @param {import('./assetStore.js').AssetStore} assetStore
   */
  constructor(canvasEl, store, assetStore) {
    this._store = store;
    this._assetStore = assetStore;
    /** @type {Map<string, FabricImage>} layerId → fabric object */
    this._objectMap = new Map();
    this._isUserTransforming = false;
    this._checkerRect = null;
    this._bgRect = null;
    this._loading = new Set();
    this._activeTool = 'move';
    this._activeShapeKind = 'rectangle';
    this._isDrawingShape = false;
    this._shapeStartPoint = null;
    this._previewShape = null;
    this._paintEngine = new PaintEngine();
    this._paintWorkingCanvases = new Map(); // layerId -> HTMLCanvasElement
    this._isPainting = false;
    this._currentPaintLayer = null;
    this._bucketSettings = { tolerance: 32, contiguous: true };
    this._handleWindowKeyDown = null;

    this._canvas = new Canvas(canvasEl, {
      preserveObjectStacking: true,
      selection: false,
      backgroundColor: '#1a1a1e',
      controlsAboveOverlay: true,
      renderOnAddRemove: false,
      enableRetinaScaling: true,
      imageSmoothingEnabled: true,
      uniScaleKey: 'shiftKey',
    });

    this._initArtboard(store.getState().document);
    this._setupEvents();

    // Initial async layer load
    this._loadAllLayers(store.getState().document);

    // Subscribe to store changes
    this._unsubscribe = store.subscribe((state, prevState) => {
      // Session comparison takes precedence over live document
      if (state.isComparingSession !== prevState.isComparingSession) {
        if (state.isComparingSession) {
          if (this._canvas.getActiveObject()) {
            this._canvas.discardActiveObject();
          }
          this._syncLayers(state.initialSessionDoc || state.document, null);
        } else {
          this._syncLayers(state.document, state.comparingLayerId);
          this._syncSelection(state.selectedLayerId);
        }
        return;
      }

      if (state.isComparingSession) {
        return;
      }

      if (
        (state.document !== prevState.document || state.comparingLayerId !== prevState.comparingLayerId) &&
        !this._isUserTransforming
      ) {
        this._syncLayers(state.document, state.comparingLayerId);
      }
      if (state.selectedLayerId !== prevState.selectedLayerId) {
        this._syncSelection(state.selectedLayerId);
      }
    });
  }

  get canvas() {
    return this._canvas;
  }

  // ── Artboard (checkerboard + doc background) ──────────────

  _initArtboard(doc) {
    // Build a subtle dark luxury checkerboard tile for transparency
    const tile = document.createElement('canvas');
    tile.width = 24;
    tile.height = 24;
    const ctx = tile.getContext('2d');
    ctx.fillStyle = '#26262c';
    ctx.fillRect(0, 0, 24, 24);
    ctx.fillStyle = '#1e1e23';
    ctx.fillRect(0, 0, 12, 12);
    ctx.fillRect(12, 12, 12, 12);

    this._checkerRect = new Rect({
      originX: 'left',
      originY: 'top',
      left: 0,
      top: 0,
      width: doc.width,
      height: doc.height,
      fill: new Pattern({ source: tile, repeat: 'repeat' }),
      stroke: 'rgba(212, 175, 55, 0.35)',
      strokeWidth: 1,
      selectable: false,
      evented: false,
      hoverCursor: 'default',
    });

    const isTransparent = !doc.background || doc.background === 'transparent';
    this._bgRect = new Rect({
      originX: 'left',
      originY: 'top',
      left: 0,
      top: 0,
      width: doc.width,
      height: doc.height,
      fill: isTransparent ? 'transparent' : doc.background,
      selectable: false,
      evented: false,
      hoverCursor: 'default',
    });

    this._canvas.add(this._checkerRect);
    this._canvas.add(this._bgRect);
  }

  // ── Event wiring ──────────────────────────────────────────

  _setupEvents() {
    // Start of a user transform gesture
    this._canvas.on('object:moving', () => this._ensureGesture());
    this._canvas.on('object:scaling', (e) => {
      this._ensureGesture();
      const obj = e.target;
      const evt = e.e;
      if (evt?.shiftKey && obj) {
        // Shift while dragging constrains aspect
        const maxScale = Math.max(Math.abs(obj.scaleX), Math.abs(obj.scaleY));
        obj.set({
          scaleX: (obj.scaleX < 0 ? -1 : 1) * maxScale,
          scaleY: (obj.scaleY < 0 ? -1 : 1) * maxScale,
        });
      }
    });
    this._canvas.on('object:rotating', (e) => {
      this._ensureGesture();
      const obj = e.target;
      const evt = e.e;
      if (evt?.shiftKey && obj) {
        // Shift while rotating snaps to 15 degrees
        const angle = ((obj.angle % 360) + 360) % 360;
        const snapped = Math.round(angle / 15) * 15;
        obj.set({ angle: snapped % 360 });
      }
    });

    // End of transform — dispatch final state, close gesture
    // Defer state dispatch via rAF so the pointerup interaction paints immediately (< 16ms INP)
    this._canvas.on('object:modified', (e) => {
      const obj = e.target;
      const layerId = obj?._layerId;
      if (!layerId) return;

      const scaleFactorX = obj._scaleFactorX || 1;
      const scaleFactorY = obj._scaleFactorY || 1;
      const left = obj.left;
      const top = obj.top;
      const scaleX = Math.abs(obj.scaleX) / scaleFactorX;
      const scaleY = Math.abs(obj.scaleY) / scaleFactorY;
      const rotation = ((obj.angle % 360) + 360) % 360;

      requestAnimationFrame(() => {
        this._store.getState().dispatch({
          type: 'transformLayer',
          layerId,
          x: left,
          y: top,
          scaleX,
          scaleY,
          rotation,
        });

        this._isUserTransforming = false;
        this._store.getState().endGesture();
      });
    });

    // Drawing shapes live preview & drag or painting stroke
    this._canvas.on('mouse:move', (e) => {
      if (this._isPainting && this._currentPaintLayer) {
        const p = e.scenePoint || this._canvas.getScenePoint(e.e);
        const lx = Math.round((p.x - this._currentPaintLayer.x) / (this._currentPaintLayer.scaleX || 1));
        const ly = Math.round((p.y - this._currentPaintLayer.y) / (this._currentPaintLayer.scaleY || 1));
        const pressure = e.e?.pressure ?? 1;

        this._paintEngine.strokeTo({ x: lx, y: ly, pressure });
        this._canvas.requestRenderAll();
        return;
      }

      if (this._isDrawingShape && this._shapeStartPoint) {
        const p = e.scenePoint || this._canvas.getScenePoint(e.e);
        let dx = p.x - this._shapeStartPoint.x;
        let dy = p.y - this._shapeStartPoint.y;

        if (e.e?.shiftKey) {
          if (this._activeShapeKind === 'line') {
            const len = Math.hypot(dx, dy);
            const angle = Math.atan2(dy, dx);
            const snapped = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
            dx = len * Math.cos(snapped);
            dy = len * Math.sin(snapped);
          } else {
            const maxD = Math.max(Math.abs(dx), Math.abs(dy));
            dx = (dx < 0 ? -1 : 1) * maxD;
            dy = (dy < 0 ? -1 : 1) * maxD;
          }
        }

        const x = Math.round(dx >= 0 ? this._shapeStartPoint.x : this._shapeStartPoint.x + dx);
        const y = Math.round(dy >= 0 ? this._shapeStartPoint.y : this._shapeStartPoint.y + dy);
        const w = Math.round(Math.max(2, Math.abs(dx)));
        const h = Math.round(Math.max(2, Math.abs(dy)));

        if (this._previewShape) {
          this._canvas.remove(this._previewShape);
        }
        this._previewShape = createFabricShape({
          id: '__preview_shape__',
          type: 'shape',
          shape: this._activeShapeKind || 'rectangle',
          shapeKind: this._activeShapeKind || 'rectangle',
          x,
          y,
          width: w,
          height: h,
          fill: this._activeShapeKind === 'line' ? 'transparent' : 'rgba(212, 175, 55, 0.25)',
          stroke: '#d4af37',
          strokeWidth: 1.5,
          strokeDashArray: [4, 4],
          cornerRadius: 0,
          points: 5,
          sides: 5,
          innerRatio: 0.4,
          arrowhead: 'end',
          locked: true,
        });
        this._previewShape.selectable = false;
        this._previewShape.evented = false;
        this._canvas.add(this._previewShape);
        this._canvas.requestRenderAll();
      }
    });

    // Safety: if mouse up without object:modified, close gesture or finish painting/drawing
    this._canvas.on('mouse:up', (e) => {
      if (this._isPainting && this._currentPaintLayer) {
        this._finishPaintStroke();
        return;
      }

      if (this._isDrawingShape) {
        if (this._previewShape) {
          this._canvas.remove(this._previewShape);
          this._previewShape = null;
        }
        this._isDrawingShape = false;

        const p = e.scenePoint || (e.e ? this._canvas.getScenePoint(e.e) : null) || this._shapeStartPoint;
        let dx = p ? p.x - this._shapeStartPoint.x : 0;
        let dy = p ? p.y - this._shapeStartPoint.y : 0;

        let x, y, w, h;
        if (Math.hypot(dx, dy) < 5) {
          w = 150;
          h = 150;
          x = Math.round(this._shapeStartPoint.x - 75);
          y = Math.round(this._shapeStartPoint.y - 75);
        } else {
          if (e.e?.shiftKey) {
            if (this._activeShapeKind === 'line') {
              const len = Math.hypot(dx, dy);
              const angle = Math.atan2(dy, dx);
              const snapped = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
              dx = len * Math.cos(snapped);
              dy = len * Math.sin(snapped);
            } else {
              const maxD = Math.max(Math.abs(dx), Math.abs(dy));
              dx = (dx < 0 ? -1 : 1) * maxD;
              dy = (dy < 0 ? -1 : 1) * maxD;
            }
          }
          x = Math.round(dx >= 0 ? this._shapeStartPoint.x : this._shapeStartPoint.x + dx);
          y = Math.round(dy >= 0 ? this._shapeStartPoint.y : this._shapeStartPoint.y + dy);
          w = Math.round(Math.max(10, Math.abs(dx)));
          h = Math.round(Math.max(10, Math.abs(dy)));
        }

        const kind = this._activeShapeKind || 'rectangle';
        const kindName = kind.charAt(0).toUpperCase() + kind.slice(1);

        const newLayer = createDefaultLayer({
          type: 'shape',
          name: kindName,
          shape: kind,
          shapeKind: kind,
          x,
          y,
          width: w,
          height: h,
          fill: kind === 'line' ? 'transparent' : '#d4af37',
          stroke: kind === 'line' ? '#d4af37' : '#000000',
          strokeWidth: kind === 'line' ? 3 : 0,
          cornerRadius: 0,
          points: 5,
          sides: 5,
          innerRatio: 0.4,
          arrowhead: 'end',
        });

        this._store.getState().dispatch({
          type: 'addLayer',
          payload: newLayer,
        });

        this._store.getState().setSelectedLayerId(newLayer.id);
        this._shapeStartPoint = null;
        this._canvas.requestRenderAll();
        return;
      }

      if (this._isUserTransforming) {
        requestAnimationFrame(() => {
          this._isUserTransforming = false;
          this._store.getState().endGesture();
        });
      }
    });

    // Selection events from canvas to store (deferred so control handle rendering is instantaneous)
    this._canvas.on('selection:created', (e) => {
      const target = e.selected?.[0] || e.target;
      if (target?._layerId) {
        requestAnimationFrame(() => {
          this._store.getState().setSelectedLayerId(target._layerId);
        });
      }
    });
    this._canvas.on('selection:updated', (e) => {
      const target = e.selected?.[0] || e.target;
      if (target?._layerId) {
        requestAnimationFrame(() => {
          this._store.getState().setSelectedLayerId(target._layerId);
        });
      }
    });

    // ── Text editing events ──────────────────────────────────
    // Double-click to edit text layer in place
    this._canvas.on('mouse:dblclick', (e) => {
      const target = e.target;
      if (target && target._isText && target.editable && !target.isEditing) {
        this._canvas.setActiveObject(target);
        target.enterEditing(e.e);
        this._canvas.requestRenderAll();
      }
    });

    // Click to place text layer when Text tool (T) is active, draw shapes, paint with brush/eraser, sample with eyedropper, or flood fill with bucket
    this._canvas.on('mouse:down', (e) => {
      // 1. Eyedropper: active eyedropper tool OR Alt+click during brush
      if (
        this._activeTool === 'eyedropper' ||
        (this._activeTool === 'brush' && e.e?.altKey)
      ) {
        const lowerEl = this._canvas.lowerCanvasEl;
        if (lowerEl) {
          const rect = lowerEl.getBoundingClientRect();
          const scaleX = lowerEl.width / (rect.width || 1);
          const scaleY = lowerEl.height / (rect.height || 1);
          const px = Math.floor((e.e.clientX - rect.left) * scaleX);
          const py = Math.floor((e.e.clientY - rect.top) * scaleY);
          const ctx = lowerEl.getContext('2d');
          if (ctx && px >= 0 && px < lowerEl.width && py >= 0 && py < lowerEl.height) {
            const pixel = ctx.getImageData(px, py, 1, 1).data;
            const sampledColor =
              pixel[3] < 255
                ? `rgba(${pixel[0]}, ${pixel[1]}, ${pixel[2]}, ${Math.round((pixel[3] / 255) * 100) / 100})`
                : `#${((1 << 24) + (pixel[0] << 16) + (pixel[1] << 8) + pixel[2]).toString(16).slice(1).toUpperCase()}`;

            this._paintEngine.setBrush({ color: sampledColor });
            addRecentColor(sampledColor);
            if (typeof window !== 'undefined') {
              window.dispatchEvent(
                new CustomEvent('pixabel:color-sampled', {
                  detail: { color: sampledColor, isAltEyedropper: Boolean(e.e?.altKey) },
                })
              );
            }
            return;
          }
        }
      }

      // 2. Paint Bucket (G)
      if (this._activeTool === 'bucket') {
        const selId = this._store.getState().selectedLayerId;
        const doc = this._store.getState().document;
        const selLayer = doc.layers.find((l) => l.id === selId);

        if (!selLayer || selLayer.type !== 'paint') {
          if (typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('pixabel:offer-paint-layer', {
                detail: { selectedLayer: selLayer || null },
              })
            );
          }
          return;
        }

        if (selLayer.locked) return;

        const p = e.scenePoint || this._canvas.getScenePoint(e.e);
        const lx = Math.round((p.x - selLayer.x) / (selLayer.scaleX || 1));
        const ly = Math.round((p.y - selLayer.y) / (selLayer.scaleY || 1));

        let canvas = this._paintWorkingCanvases.get(selLayer.id);
        if (!canvas) {
          canvas = document.createElement('canvas');
          canvas.width = Math.max(1, selLayer.width || doc.width);
          canvas.height = Math.max(1, selLayer.height || doc.height);
          if (selLayer.assetId) {
            const url = this._assetStore.getUrl(selLayer.assetId);
            if (url) {
              const img = new Image();
              img.crossOrigin = 'anonymous';
              img.onload = () => {
                const c2 = canvas.getContext('2d');
                c2.drawImage(img, 0, 0);
              };
              img.src = url;
            }
          }
          this._paintWorkingCanvases.set(selLayer.id, canvas);
        }

        const ctx = canvas.getContext('2d');
        const fillColor = this._paintEngine.brush.color || '#d4af37';
        floodFill(ctx, lx, ly, fillColor, this._bucketSettings);

        let obj = this._objectMap.get(selLayer.id);
        if (obj) {
          obj.setElement(canvas);
          this._canvas.requestRenderAll();
        }

        if (typeof canvas.toBlob === 'function') {
          canvas.toBlob((blob) => {
            if (!blob) return;
            const { assetId } = commitPixelEdit(this._store, this._assetStore, selLayer.id, blob);
            if (obj) {
              obj._currentAssetId = assetId;
            }
          }, 'image/png');
        }
        return;
      }

      if (this._activeTool === 'brush' || this._activeTool === 'eraser') {
        const selId = this._store.getState().selectedLayerId;
        const doc = this._store.getState().document;
        const selLayer = doc.layers.find((l) => l.id === selId);

        if (!selLayer || selLayer.type !== 'paint') {
          if (typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('pixabel:offer-paint-layer', {
                detail: { selectedLayer: selLayer || null },
              })
            );
          }
          return;
        }

        if (selLayer.locked) return;

        const p = e.scenePoint || this._canvas.getScenePoint(e.e);
        const lx = Math.round((p.x - selLayer.x) / (selLayer.scaleX || 1));
        const ly = Math.round((p.y - selLayer.y) / (selLayer.scaleY || 1));
        const pressure = e.e?.pressure ?? (e.e?.pointerType === 'mouse' ? 1 : 0.5);

        this._startPaintStroke(selLayer, lx, ly, pressure);
        return;
      }

      if (this._activeTool === 'shape') {
        const p = e.scenePoint || this._canvas.getScenePoint(e.e);
        this._isDrawingShape = true;
        this._shapeStartPoint = { x: Math.round(p.x), y: Math.round(p.y) };
        if (this._canvas.getActiveObject()) {
          this._canvas.discardActiveObject();
          this._canvas.requestRenderAll();
        }
        return;
      }

      if (this._activeTool === 'text') {
        // If clicked on an existing text object, select and let user edit it
        if (e.target && e.target._isText) {
          return;
        }
        // Clicked on empty canvas/artboard -> place a new text layer
        const p = e.scenePoint || this._canvas.getScenePoint(e.e);
        const x = Math.round(p.x);
        const y = Math.round(p.y);

        const newLayer = createDefaultLayer({
          type: 'text',
          name: 'Text',
          text: 'Text',
          x,
          y,
        });

        this._store.getState().dispatch({
          type: 'addLayer',
          payload: newLayer,
        });

        this._store.getState().setSelectedLayerId(newLayer.id);

        setTimeout(() => {
          const obj = this._objectMap.get(newLayer.id);
          if (obj && obj.enterEditing) {
            this._canvas.setActiveObject(obj);
            obj.enterEditing();
            obj.selectAll?.();
            this._canvas.requestRenderAll();
          }
        }, 60);
      }
    });

    // When text editing finishes, sync changes back to store in ONE step
    this._canvas.on('text:editing:exited', (e) => {
      const obj = e.target;
      const layerId = obj?._layerId;
      if (!layerId) return;

      const currentDoc = this._store.getState().document;
      const currentLayer = currentDoc.layers.find((l) => l.id === layerId);
      if (currentLayer && currentLayer.text !== obj.text) {
        this._store.getState().dispatch({
          type: 'updateLayer',
          layerId,
          properties: {
            text: obj.text,
          },
        });
      }
    });

    // Esc to finish editing text
    this._handleWindowKeyDown = (e) => {
      if (e.key === 'Escape') {
        const active = this._canvas.getActiveObject();
        if (active && active.isEditing) {
          e.preventDefault();
          e.stopPropagation();
          active.exitEditing();
          this._canvas.requestRenderAll();
        }
      }
    };
    window.addEventListener('keydown', this._handleWindowKeyDown, true);
  }

  _ensureGesture() {
    if (!this._isUserTransforming) {
      this._isUserTransforming = true;
      this._store.getState().beginGesture();
    }
  }

  // ── Painting operations ──────────────────────────────────

  _startPaintStroke(layer, lx, ly, pressure) {
    const doc = this._store.getState().document;
    let canvas = this._paintWorkingCanvases.get(layer.id);

    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.width = Math.max(1, layer.width || doc.width);
      canvas.height = Math.max(1, layer.height || doc.height);

      if (layer.assetId) {
        const url = this._assetStore.getUrl(layer.assetId);
        if (url) {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0);
            const obj = this._objectMap.get(layer.id);
            if (obj) {
              obj.setElement(canvas);
              this._canvas.requestRenderAll();
            }
          };
          img.src = url;
        }
      }
      this._paintWorkingCanvases.set(layer.id, canvas);
    }

    let obj = this._objectMap.get(layer.id);
    if (!obj) {
      obj = new FabricImage(canvas, {
        originX: 'left',
        originY: 'top',
        left: layer.x || 0,
        top: layer.y || 0,
        scaleX: layer.scaleX ?? 1,
        scaleY: layer.scaleY ?? 1,
        angle: layer.rotation || 0,
        flipX: Boolean(layer.flipX),
        flipY: Boolean(layer.flipY),
        opacity: layer.opacity ?? 1,
        visible: layer.visible ?? true,
        selectable: !layer.locked,
        evented: !layer.locked,
        objectCaching: false,
      });
      obj._layerId = layer.id;
      obj._isPaint = true;
      obj._currentAssetId = layer.assetId;
      this._objectMap.set(layer.id, obj);
      this._canvas.add(obj);
    } else {
      obj.setElement(canvas);
      obj.objectCaching = false;
    }

    this._isPainting = true;
    this._currentPaintLayer = layer;
    this._paintEngine.startStroke(canvas, { x: lx, y: ly, pressure }, { tool: this._activeTool });
    this._canvas.requestRenderAll();
  }

  _finishPaintStroke() {
    if (!this._isPainting || !this._currentPaintLayer) return;

    const { points } = this._paintEngine.endStroke();
    this._isPainting = false;
    const layerId = this._currentPaintLayer.id;
    const canvas = this._paintWorkingCanvases.get(layerId);
    this._currentPaintLayer = null;

    if (!points || !points.length || !canvas) return;

    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob(async (blob) => {
        if (!blob) return;
        const { assetId } = commitPixelEdit(this._store, this._assetStore, layerId, blob);
        const obj = this._objectMap.get(layerId);
        if (obj) {
          obj._currentAssetId = assetId;
        }
      }, 'image/png');
    }
  }

  // ── Layer loading ─────────────────────────────────────────

  async _loadAllLayers(doc) {
    await loadDocumentFonts(doc);
    for (const layer of doc.layers) {
      await this._ensureLayerObject(layer);
    }
    this._syncLayers(doc);
  }

  async _ensureLayerObject(layer) {
    if (this._objectMap.has(layer.id) || this._loading.has(layer.id)) return;

    if (layer.type === 'paint') {
      let canvas = this._paintWorkingCanvases.get(layer.id);
      if (!canvas) {
        canvas = document.createElement('canvas');
        canvas.width = Math.max(1, layer.width || this._store.getState().document.width);
        canvas.height = Math.max(1, layer.height || this._store.getState().document.height);
        if (layer.assetId) {
          const url = this._assetStore.getUrl(layer.assetId);
          if (url) {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
              const ctx = canvas.getContext('2d');
              ctx.drawImage(img, 0, 0);
              const obj = this._objectMap.get(layer.id);
              if (obj) {
                obj.setElement(canvas);
                this._canvas.requestRenderAll();
              }
            };
            img.src = url;
          }
        }
        this._paintWorkingCanvases.set(layer.id, canvas);
      }

      const paintObj = new FabricImage(canvas, {
        originX: 'left',
        originY: 'top',
        left: layer.x || 0,
        top: layer.y || 0,
        scaleX: layer.scaleX ?? 1,
        scaleY: layer.scaleY ?? 1,
        angle: layer.rotation || 0,
        flipX: Boolean(layer.flipX),
        flipY: Boolean(layer.flipY),
        opacity: layer.opacity ?? 1,
        visible: layer.visible ?? true,
        selectable: !layer.locked,
        evented: !layer.locked,
        objectCaching: false,
      });
      paintObj._layerId = layer.id;
      paintObj._isPaint = true;
      paintObj._currentAssetId = layer.assetId;
      this._objectMap.set(layer.id, paintObj);
      this._canvas.add(paintObj);
      paintObj.setCoords();
      return;
    }

    if (layer.type === 'fill') {
      const doc = this._store.getState().document;
      const w = Math.max(1, layer.width || doc.width);
      const h = Math.max(1, layer.height || doc.height);
      const fill = isGradient(layer.fill)
        ? createFabricGradient(layer.fill, w, h)
        : (!layer.fill || layer.fill === 'none' ? 'transparent' : layer.fill);

      const fillObj = new Rect({
        originX: 'left',
        originY: 'top',
        left: layer.x || 0,
        top: layer.y || 0,
        width: w,
        height: h,
        scaleX: layer.scaleX ?? 1,
        scaleY: layer.scaleY ?? 1,
        angle: layer.rotation || 0,
        flipX: Boolean(layer.flipX),
        flipY: Boolean(layer.flipY),
        opacity: layer.opacity ?? 1,
        visible: layer.visible ?? true,
        fill,
        objectCaching: false,
        selectable: !layer.locked,
        evented: !layer.locked,
      });
      fillObj._layerId = layer.id;
      fillObj._isFill = true;
      this._objectMap.set(layer.id, fillObj);
      this._canvas.add(fillObj);
      fillObj.setCoords();
      return;
    }

    if (layer.type === 'shape') {
      const shapeObj = createFabricShape(layer);
      shapeObj._layerId = layer.id;
      shapeObj._isShape = true;
      this._objectMap.set(layer.id, shapeObj);
      this._canvas.add(shapeObj);
      shapeObj.setCoords();
      return;
    }

    if (layer.type === 'text') {
      this._loading.add(layer.id);
      try {
        await loadFont(layer.fontFamily || 'Inter', layer.fontWeight, layer.fontStyle);
        const shadow = layer.shadow?.color
          ? new Shadow({
              color: layer.shadow.color,
              blur: layer.shadow.blur ?? 4,
              offsetX: layer.shadow.offsetX ?? 0,
              offsetY: layer.shadow.offsetY ?? 0,
            })
          : null;

        const cleanFamily = (layer.fontFamily || 'Inter').replace(/['"]/g, '');
        const textObj = new IText(layer.text || 'Text', {
          originX: 'left',
          originY: 'top',
          left: layer.x || 0,
          top: layer.y || 0,
          scaleX: layer.scaleX ?? 1,
          scaleY: layer.scaleY ?? 1,
          angle: layer.rotation || 0,
          flipX: Boolean(layer.flipX),
          flipY: Boolean(layer.flipY),
          opacity: layer.opacity ?? 1,
          visible: layer.visible ?? true,
          fontFamily: cleanFamily,
          fontSize: layer.fontSize || 48,
          fontWeight: layer.fontWeight || 'normal',
          fontStyle: layer.fontStyle || 'normal',
          fill: layer.fill || '#ffffff',
          textAlign: layer.align || 'left',
          lineHeight: layer.lineHeight || 1.2,
          charSpacing: (layer.letterSpacing || 0) * 10,
          stroke: layer.stroke || null,
          strokeWidth: layer.strokeWidth || 0,
          shadow,
          objectCaching: false,
          editable: true,
        });
        textObj._layerId = layer.id;
        textObj._isText = true;
        this._objectMap.set(layer.id, textObj);
        this._canvas.add(textObj);
        textObj.setCoords();
      } finally {
        this._loading.delete(layer.id);
      }
      return;
    }

    if (!layer.assetId) return;
    const url = this._assetStore.getUrl(layer.assetId);
    if (!url) return;

    this._loading.add(layer.id);
    try {
      const img = await FabricImage.fromURL(url);
      img._layerId = layer.id;
      img.set({
        originX: 'left',
        originY: 'top',
        objectCaching: false,
      });
      img.setCoords();
      this._objectMap.set(layer.id, img);
      this._canvas.add(img);
    } finally {
      this._loading.delete(layer.id);
    }
  }

  // ── Sync document → Fabric ────────────────────────────────

  _syncLayers(doc, comparingLayerId = null) {
    const liveDoc = this._store.getState().document;
    const liveIds = new Set(liveDoc.layers.map((l) => l.id));
    const activeDocIds = new Set(doc.layers.map((l) => l.id));

    // Remove fabric objects whose layers were deleted from the document
    for (const [id, obj] of this._objectMap) {
      if (!liveIds.has(id)) {
        this._canvas.remove(obj);
        this._objectMap.delete(id);
      } else if (!activeDocIds.has(id)) {
        // Hide object if it is temporarily omitted from the active view (e.g. session comparison baseline)
        obj.set({ visible: false, selectable: false, evented: false });
        obj.setCoords();
      }
    }

    // Update or create each layer
    for (let i = 0; i < doc.layers.length; i++) {
      const layer = doc.layers[i];
      let obj = this._objectMap.get(layer.id);

      // Need to load a new layer image, text, shape, paint, or fill object
      if (!obj && (layer.assetId || layer.type === 'text' || layer.type === 'shape' || layer.type === 'paint' || layer.type === 'fill') && !this._loading.has(layer.id)) {
        this._ensureLayerObject(layer).then(() => {
          this._syncLayers(this._store.getState().document, this._store.getState().comparingLayerId);
        });
        continue;
      }
      if (!obj) continue;

      const isComparingSession = Boolean(this._store.getState().isComparingSession);
      const isInteractive = !isComparingSession && !layer.locked;

      if (obj._isText) {
        if (!obj.isEditing && obj.text !== (layer.text || 'Text')) {
          obj.set({ text: layer.text || 'Text' });
        }
        const cleanFamily = (layer.fontFamily || 'Inter').replace(/['"]/g, '');
        const shadow = layer.shadow?.color
          ? new Shadow({
              color: layer.shadow.color,
              blur: layer.shadow.blur ?? 4,
              offsetX: layer.shadow.offsetX ?? 0,
              offsetY: layer.shadow.offsetY ?? 0,
            })
          : null;

        obj.set({
          fontFamily: cleanFamily,
          fontSize: layer.fontSize || 48,
          fontWeight: layer.fontWeight || 'normal',
          fontStyle: layer.fontStyle || 'normal',
          fill: layer.fill || '#ffffff',
          textAlign: layer.align || 'left',
          lineHeight: layer.lineHeight || 1.2,
          charSpacing: (layer.letterSpacing || 0) * 10,
          stroke: layer.stroke || null,
          strokeWidth: layer.strokeWidth || 0,
          shadow,
        });
        obj.initDimensions?.();
      }

      if (obj._isShape) {
        const geomKey = getShapeGeometryKey(layer);
        if (obj._shapeGeomKey !== geomKey) {
          const wasActive = this._canvas.getActiveObject() === obj;
          this._canvas.remove(obj);
          const newShapeObj = createFabricShape(layer);
          this._objectMap.set(layer.id, newShapeObj);
          this._canvas.add(newShapeObj);
          obj = newShapeObj;
          if (wasActive) {
            this._canvas.setActiveObject(obj);
          }
        } else {
          const fill = isGradient(layer.fill)
            ? createFabricGradient(layer.fill, layer.width || 100, layer.height || 100)
            : (!layer.fill || layer.fill === 'none' ? 'transparent' : layer.fill);
          const hasStroke = Boolean(layer.stroke) && layer.stroke !== 'none' && layer.stroke !== 'transparent';
          const strokeWidth = layer.strokeWidth || 0;
          const stroke = hasStroke && strokeWidth > 0 ? layer.stroke : null;
          obj.set({
            fill,
            stroke,
            strokeWidth,
          });
        }
      }

      if (obj._isFill) {
        const w = Math.max(1, layer.width || doc.width);
        const h = Math.max(1, layer.height || doc.height);
        const fill = isGradient(layer.fill)
          ? createFabricGradient(layer.fill, w, h)
          : (!layer.fill || layer.fill === 'none' ? 'transparent' : layer.fill);
        obj.set({
          width: w,
          height: h,
          fill,
        });
      }

      if (obj._isPaint) {
        // If the layer's assetId changed (e.g. via Undo / Redo or revert)
        if (obj._currentAssetId !== layer.assetId) {
          obj._currentAssetId = layer.assetId;
          const canvas = this._paintWorkingCanvases.get(layer.id);
          if (canvas) {
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.clearRect(0, 0, canvas.width, canvas.height);
              if (layer.assetId) {
                const url = this._assetStore.getUrl(layer.assetId);
                if (url) {
                  const img = new Image();
                  img.crossOrigin = 'anonymous';
                  img.onload = () => {
                    ctx.clearRect(0, 0, canvas.width, canvas.height);
                    ctx.drawImage(img, 0, 0);
                    obj.setElement(canvas);
                    this._canvas.requestRenderAll();
                  };
                  img.src = url;
                }
              } else {
                obj.setElement(canvas);
                this._canvas.requestRenderAll();
              }
            }
          }
        }
      }

      const scaleFactorX = obj._scaleFactorX || 1;
      const scaleFactorY = obj._scaleFactorY || 1;

      obj.set({
        originX: 'left',
        originY: 'top',
        left: layer.x,
        top: layer.y,
        scaleX: layer.scaleX * scaleFactorX,
        scaleY: layer.scaleY * scaleFactorY,
        angle: layer.rotation,
        flipX: layer.flipX,
        flipY: layer.flipY,
        opacity: layer.opacity,
        visible: layer.visible,
        selectable: isInteractive,
        evented: isInteractive,
        globalCompositeOperation:
          layer.blendMode === 'normal' ? 'source-over' : layer.blendMode,
      });
      obj.setCoords();

      // Sync adjustments to Fabric filters (for image layers only)
      if (!obj._isText && !obj._isShape && !obj._isPaint && !obj._isFill) {
        const isComparing = comparingLayerId === layer.id;
        const adj = isComparing ? {} : (layer.adjustments || {});
        const adjKey = `${adj.brightness || 0}|${adj.contrast || 0}|${adj.saturation || 0}|${adj.blur || 0}|${Boolean(adj.grayscale)}|${Boolean(adj.sepia)}|${Boolean(adj.invert)}|${JSON.stringify(adj.levels || null)}|${JSON.stringify(adj.curves || null)}|${isComparing}`;
        if (obj._lastAdjKey !== adjKey) {
          obj._lastAdjKey = adjKey;
          const filterList = [];
          if (!isComparing) {
            const luts = compileAdjustmentsLuts(adj);
            if (!luts.isIdentity) {
              filterList.push(
                new CurvesLevelsLutFilter({
                  rLut: luts.r,
                  gLut: luts.g,
                  bLut: luts.b,
                })
              );
            }
            if (adj.brightness) {
              filterList.push(new filters.Brightness({ brightness: adj.brightness / 100 }));
            }
            if (adj.contrast) {
              filterList.push(new filters.Contrast({ contrast: adj.contrast / 100 }));
            }
            if (adj.saturation) {
              filterList.push(new filters.Saturation({ saturation: adj.saturation / 100 }));
            }
            if (adj.blur) {
              filterList.push(new filters.Blur({ blur: Math.min(1, Math.max(0, adj.blur / 100)) }));
            }
            if (adj.grayscale) {
              filterList.push(new filters.Grayscale());
            }
            if (adj.sepia) {
              filterList.push(new filters.Sepia());
            }
            if (adj.invert) {
              filterList.push(new filters.Invert());
            }
          }
          obj.filters = filterList;
          obj.applyFilters();
        }
      }

      // Z-order: checkerRect(0), bgRect(1), then layers
      const targetIndex = i + 2;
      const objs = this._canvas.getObjects();
      if (objs[targetIndex] !== obj) {
        this._canvas.moveObjectTo(obj, targetIndex);
      }
    }

    // Update artboard size and background if changed
    if (this._checkerRect) {
      this._checkerRect.set({ width: doc.width, height: doc.height });
      this._checkerRect.setCoords();
    }
    if (this._bgRect) {
      const isTransparent = !doc.background || doc.background === 'transparent';
      this._bgRect.set({
        width: doc.width,
        height: doc.height,
        fill: isTransparent ? 'transparent' : doc.background,
      });
      this._bgRect.setCoords();
    }

    this._canvas.requestRenderAll();
  }

  _syncSelection(selectedId) {
    if (!selectedId) {
      if (this._canvas.getActiveObject()) {
        this._canvas.discardActiveObject();
        this._canvas.requestRenderAll();
      }
      return;
    }
    const obj = this._objectMap.get(selectedId);
    if (obj && obj.selectable && this._canvas.getActiveObject() !== obj) {
      this._canvas.setActiveObject(obj);
      this._canvas.requestRenderAll();
    }
  }

  // ── Public helpers ────────────────────────────────────────

  setActiveTool(tool) {
    this._activeTool = tool;
    if (tool === 'brush' || tool === 'eraser') {
      this._canvas.defaultCursor = 'crosshair';
      this._canvas.hoverCursor = 'crosshair';
      this._canvas.setCursor('crosshair');
      this._paintEngine.setBrush({ tool });
    } else if (tool === 'text') {
      this._canvas.defaultCursor = 'text';
      this._canvas.hoverCursor = 'text';
      this._canvas.setCursor('text');
    } else if (tool === 'shape' || tool === 'bucket' || tool === 'eyedropper') {
      this._canvas.defaultCursor = 'crosshair';
      this._canvas.hoverCursor = 'crosshair';
      this._canvas.setCursor('crosshair');
    } else if (tool === 'move') {
      this._canvas.defaultCursor = 'default';
      this._canvas.hoverCursor = 'move';
      this._canvas.setCursor('default');
    }
    this._canvas.requestRenderAll();
  }

  setBucketSettings(settings) {
    this._bucketSettings = { ...this._bucketSettings, ...settings };
  }

  getBucketSettings() {
    return { ...this._bucketSettings };
  }

  setBrushSettings(settings) {
    this._paintEngine.setBrush(settings);
  }

  getPaintEngine() {
    return this._paintEngine;
  }

  setActiveShapeKind(kind) {
    this._activeShapeKind = kind || 'rectangle';
  }

  resize(width, height) {
    this._canvas.setDimensions({ width, height });
    this._canvas.requestRenderAll();
  }

  dispose() {
    if (this._handleWindowKeyDown) {
      window.removeEventListener('keydown', this._handleWindowKeyDown, true);
    }
    this._unsubscribe?.();
    this._canvas.dispose();
    this._objectMap.clear();
  }
}

