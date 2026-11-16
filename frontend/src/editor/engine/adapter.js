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

    // Drawing shapes live preview & drag
    this._canvas.on('mouse:move', (e) => {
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

    // Safety: if mouse up without object:modified, close gesture
    this._canvas.on('mouse:up', (e) => {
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

    // Click to place text layer when Text tool (T) is active or start shape drag
    this._canvas.on('mouse:down', (e) => {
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

      // Need to load a new layer image, text, or shape object
      if (!obj && (layer.assetId || layer.type === 'text' || layer.type === 'shape') && !this._loading.has(layer.id)) {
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
          const fill = !layer.fill || layer.fill === 'none' ? 'transparent' : layer.fill;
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
      if (!obj._isText && !obj._isShape) {
        const isComparing = comparingLayerId === layer.id;
        const adj = isComparing ? {} : (layer.adjustments || {});
        const adjKey = `${adj.brightness || 0}|${adj.contrast || 0}|${adj.saturation || 0}|${adj.blur || 0}|${Boolean(adj.grayscale)}|${Boolean(adj.sepia)}|${Boolean(adj.invert)}|${isComparing}`;
        if (obj._lastAdjKey !== adjKey) {
          obj._lastAdjKey = adjKey;
          const filterList = [];
          if (!isComparing) {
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
    if (tool === 'text') {
      this._canvas.defaultCursor = 'text';
      this._canvas.hoverCursor = 'text';
      this._canvas.setCursor('text');
    } else if (tool === 'shape') {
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

