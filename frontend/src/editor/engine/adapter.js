/**
 * FabricAdapter — renders the Document into a Fabric.js canvas
 * and dispatches user gestures back to the store.
 *
 * Fabric is only the VIEW. The Document (zustand store) is the
 * single source of truth.
 */
import { Canvas, FabricImage, IText, Rect, Pattern, Shadow, filters } from 'fabric';
import { createDefaultLayer, getDescendantIds, isLayerEffectivelyVisible } from '../document/schema.js';
import { computeSnapAdjustment } from './snapEngine.js';
import { loadFont, loadDocumentFonts } from './fonts.js';
import { createFabricShape, getShapeGeometryKey } from './shapes.js';
import { PaintEngine } from './paintEngine.js';
import { commitPixelEdit, commitMaskEdit } from '../document/store.js';
import { createFabricGradient, isGradient } from './gradients.js';
import { floodFill } from './floodFill.js';
import { addRecentColor } from './colorManager.js';
import { compileAdjustmentsLuts } from './lutEngine.js';
import { CurvesLevelsLutFilter } from './lutFilter.js';
import {
  createMaskCanvas,
  invertMaskCanvas,
  buildAlphaMaskCanvas,
  buildRedOverlayCanvas,
  canvasToPngBlob,
} from './maskEngine.js';
import {
  rasterizeRectMask,
  rasterizeEllipseMask,
  rasterizePolygonMask,
  applySelectionOp,
  moveSelectionMask,
  isPointInSelection,
  blendMaskedPixels,
  fillSelectionOnCanvas,
  clearSelectionOnCanvas,
} from './selectionEngine.js';
import { runMagicWandAsync } from './magicWandClient.js';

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
    this._isDrawingGradient = false;
    this._gradientStartPoint = null;
    this._gradientLayer = null;
    this._paintEngine = new PaintEngine();
    this._paintWorkingCanvases = new Map(); // layerId -> HTMLCanvasElement
    this._maskWorkingCanvases = new Map(); // layerId -> { canvas: HTMLCanvasElement, assetId: string }
    this._isPainting = false;
    this._isPaintingMask = false;
    this._currentPaintLayer = null;
    this._currentMaskLayer = null;
    this._preStrokeCanvas = null;
    this._preStrokeData = null;
    this._bucketSettings = { tolerance: 32, contiguous: true };
    this._wandSettings = {
      tolerance: 32,
      contiguous: true,
      antiAlias: true,
      sampleAllLayers: true,
    };
    this._isSelecting = false;
    this._isDrawingPoly = false;
    this._selectionMode = 'replace';
    this._selectStartPoint = null;
    this._lassoPoints = [];
    this._isMovingSelection = false;
    this._moveSelectionInitial = null;
    this._moveSelectionStartPoint = null;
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
        (state.document !== prevState.document ||
          state.comparingLayerId !== prevState.comparingLayerId ||
          state.showMaskOverlay !== prevState.showMaskOverlay) &&
        !this._isUserTransforming
      ) {
        this._syncLayers(state.document, state.comparingLayerId);
      }
      if (state.selectedLayerId !== prevState.selectedLayerId) {
        this._syncSelection(state.selectedLayerId);
        const involvesGroup = state.document.layers.some(
          (l) =>
            l.type === 'group' &&
            (l.id === state.selectedLayerId || l.id === prevState.selectedLayerId)
        );
        if (state.showMaskOverlay || involvesGroup) {
          this._syncLayers(state.document, state.comparingLayerId);
        }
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
    // Start of a user transform gesture + smart snap guides
    this._canvas.on('object:moving', (e) => {
      this._ensureGesture('Move layer');
      const obj = e.target;
      const layerId = obj?._layerId;
      if (!layerId) return;

      const state = this._store.getState();
      const doc = state.document;
      const movingLayer = doc.layers.find((l) => l.id === layerId);
      const excludeIds = new Set([layerId]);
      if (movingLayer?.type === 'group') {
        for (const d of getDescendantIds(doc.layers, layerId)) {
          excludeIds.add(d);
        }
      }

      const otherBounds = [];
      for (const l of doc.layers) {
        if (excludeIds.has(l.id)) continue;
        if (!isLayerEffectivelyVisible(doc.layers, l)) continue;
        if (l.type === 'group' && l.parentId) continue;
        const otherObj = this._objectMap.get(l.id);
        if (otherObj && typeof otherObj.getBoundingRect === 'function') {
          otherBounds.push(otherObj.getBoundingRect());
        }
      }

      const movingBounds = obj.getBoundingRect();
      const zoom = this._canvas.getZoom() || 1;
      const snap = computeSnapAdjustment({
        movingBounds,
        docWidth: doc.width,
        docHeight: doc.height,
        otherBounds,
        threshold: 8 / zoom,
        enabled: state.snapEnabled !== false,
        altKey: Boolean(e.e?.altKey),
        gridSettings: state.gridSettings,
      });

      if (snap.dx !== 0 || snap.dy !== 0) {
        obj.set({
          left: (obj.left || 0) + snap.dx,
          top: (obj.top || 0) + snap.dy,
        });
        obj.setCoords();
      }
      this._emitSnapGuides(snap.guides);
    });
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

        this._emitSnapGuides([]);
        this._isUserTransforming = false;
        this._store.getState().endGesture();
      });
    });

    // Drawing shapes live preview & drag, selection preview/move, gradient drag, or painting stroke
    this._canvas.on('mouse:move', (e) => {
      if (this._isDrawingGradient && this._gradientStartPoint) {
        const p = e.scenePoint || this._canvas.getScenePoint(e.e);
        this._emitGradientPreview({
          start: this._gradientStartPoint,
          end: { x: p.x, y: p.y },
          color: this._paintEngine.brush.color || '#d4af37',
        });
        return;
      }
      if (this._isMovingSelection && this._moveSelectionInitial && this._moveSelectionStartPoint) {
        const p = e.scenePoint || this._canvas.getScenePoint(e.e);
        const dx = p.x - this._moveSelectionStartPoint.x;
        const dy = p.y - this._moveSelectionStartPoint.y;
        const moved = moveSelectionMask(this._moveSelectionInitial, dx, dy);
        this._store.getState().setSelectionLive(moved);
        return;
      }

      if (this._isSelecting && this._selectStartPoint) {
        const p = e.scenePoint || this._canvas.getScenePoint(e.e);
        if (this._activeTool === 'select-lasso') {
          const last = this._lassoPoints[this._lassoPoints.length - 1];
          if (!last || Math.hypot(p.x - last.x, p.y - last.y) >= 2) {
            this._lassoPoints.push({ x: p.x, y: p.y });
          }
          this._emitSelectionPreview({ type: 'lasso', points: this._lassoPoints });
        } else {
          let dx = p.x - this._selectStartPoint.x;
          let dy = p.y - this._selectStartPoint.y;
          if (e.e?.shiftKey) {
            const maxD = Math.max(Math.abs(dx), Math.abs(dy));
            dx = (dx < 0 ? -1 : 1) * maxD;
            dy = (dy < 0 ? -1 : 1) * maxD;
          }
          const x = Math.round(dx >= 0 ? this._selectStartPoint.x : this._selectStartPoint.x + dx);
          const y = Math.round(dy >= 0 ? this._selectStartPoint.y : this._selectStartPoint.y + dy);
          const width = Math.round(Math.abs(dx));
          const height = Math.round(Math.abs(dy));
          this._emitSelectionPreview({
            type: this._activeTool === 'select-ellipse' ? 'ellipse' : 'rect',
            rect: { x, y, width, height },
          });
        }
        return;
      }

      if (this._isDrawingPoly && this._lassoPoints.length > 0) {
        const p = e.scenePoint || this._canvas.getScenePoint(e.e);
        this._emitSelectionPreview({
          type: 'poly',
          points: [...this._lassoPoints, { x: p.x, y: p.y }],
        });
        return;
      }

      if (this._isPaintingMask && this._currentMaskLayer) {
        const p = e.scenePoint || this._canvas.getScenePoint(e.e);
        const mask = this._currentMaskLayer.mask || {};
        const mx = Math.round((p.x - (mask.x || 0)) / (mask.scaleX || 1));
        const my = Math.round((p.y - (mask.y || 0)) / (mask.scaleY || 1));
        const pressure = e.e?.pressure ?? 1;
        this._paintEngine.strokeTo({ x: mx, y: my, pressure });
        this._canvas.requestRenderAll();
        return;
      }

      if (this._isPainting && this._currentPaintLayer) {
        const p = e.scenePoint || this._canvas.getScenePoint(e.e);
        const lx = Math.round((p.x - this._currentPaintLayer.x) / (this._currentPaintLayer.scaleX || 1));
        const ly = Math.round((p.y - this._currentPaintLayer.y) / (this._currentPaintLayer.scaleY || 1));
        const pressure = e.e?.pressure ?? 1;

        const stepDirty = this._paintEngine.strokeTo({ x: lx, y: ly, pressure });
        const canvas = this._paintWorkingCanvases.get(this._currentPaintLayer.id);
        if (canvas && stepDirty) {
          this._maskPaintCanvasToSelection(canvas, this._currentPaintLayer, stepDirty);
        }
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

    // Safety: if mouse up without object:modified, close gesture or finish painting/drawing/selecting
    this._canvas.on('mouse:up', (e) => {
      this._emitSnapGuides([]);

      if (this._isDrawingGradient && this._gradientStartPoint && this._gradientLayer) {
        this._isDrawingGradient = false;
        this._emitGradientPreview(null);
        const start = this._gradientStartPoint;
        const layer = this._gradientLayer;
        this._gradientStartPoint = null;
        this._gradientLayer = null;
        const p = e.scenePoint || (e.e ? this._canvas.getScenePoint(e.e) : null) || start;
        this._finishGradientFill(layer, start, { x: p.x, y: p.y });
        return;
      }

      if (this._isMovingSelection) {
        this._isMovingSelection = false;
        const finalSel = this._store.getState().selection;
        this._store.getState().commitSelection(this._moveSelectionInitial, finalSel);
        this._moveSelectionInitial = null;
        this._moveSelectionStartPoint = null;
        return;
      }

      if (this._isSelecting && this._selectStartPoint) {
        this._isSelecting = false;
        this._emitSelectionPreview(null);
        const doc = this._store.getState().document;
        const currentSel = this._store.getState().selection;
        const p = e.scenePoint || (e.e ? this._canvas.getScenePoint(e.e) : null) || this._selectStartPoint;

        let newMask = null;
        if (this._activeTool === 'select-lasso') {
          if (this._lassoPoints.length >= 3) {
            newMask = rasterizePolygonMask(doc.width, doc.height, this._lassoPoints);
          }
        } else {
          let dx = p.x - this._selectStartPoint.x;
          let dy = p.y - this._selectStartPoint.y;
          if (e.e?.shiftKey) {
            const maxD = Math.max(Math.abs(dx), Math.abs(dy));
            dx = (dx < 0 ? -1 : 1) * maxD;
            dy = (dy < 0 ? -1 : 1) * maxD;
          }
          const x = Math.round(dx >= 0 ? this._selectStartPoint.x : this._selectStartPoint.x + dx);
          const y = Math.round(dy >= 0 ? this._selectStartPoint.y : this._selectStartPoint.y + dy);
          const w = Math.round(Math.abs(dx));
          const h = Math.round(Math.abs(dy));
          if (w >= 2 && h >= 2) {
            newMask =
              this._activeTool === 'select-ellipse'
                ? rasterizeEllipseMask(doc.width, doc.height, { x, y, width: w, height: h })
                : rasterizeRectMask(doc.width, doc.height, { x, y, width: w, height: h });
          }
        }

        this._selectStartPoint = null;
        this._lassoPoints = [];

        if (!newMask) {
          if (this._selectionMode === 'replace' && currentSel) {
            this._store.getState().setSelection(null);
          }
          return;
        }

        const selLabel =
          this._activeTool === 'select-lasso'
            ? 'Lasso selection'
            : this._activeTool === 'select-ellipse'
            ? 'Ellipse marquee'
            : 'Rectangle marquee';
        const nextSel = applySelectionOp(currentSel, newMask, this._selectionMode, doc.width, doc.height);
        this._store.getState().setSelection(nextSel, selLabel);
        return;
      }

      if (this._isPaintingMask && this._currentMaskLayer) {
        this._finishMaskStroke();
        return;
      }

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

    // ── Text editing & Polygonal Lasso events ─────────────────
    // Double-click to edit text layer in place, or close Polygonal Lasso
    this._canvas.on('mouse:dblclick', (e) => {
      if (this._activeTool === 'select-poly' && this._isDrawingPoly) {
        this._finishPolySelection();
        return;
      }
      const target = e.target;
      if (target && target._isText && target.editable && !target.isEditing) {
        this._canvas.setActiveObject(target);
        target.enterEditing(e.e);
        this._canvas.requestRenderAll();
      }
    });

    // Click to place text layer when Text tool (T) is active, draw shapes, paint with brush/eraser, sample with eyedropper, flood fill with bucket, or select
    this._canvas.on('mouse:down', (e) => {
      // 0. Selection tools (Magic Wand, Marquee Rect/Ellipse, Lasso, Polygonal Lasso)
      if (this._activeTool === 'select-wand') {
        const p = e.scenePoint || this._canvas.getScenePoint(e.e);
        const mode =
          e.e?.shiftKey && e.e?.altKey
            ? 'intersect'
            : e.e?.shiftKey
            ? 'add'
            : e.e?.altKey
            ? 'subtract'
            : 'replace';
        this._runMagicWandAt(p.x, p.y, mode);
        return;
      }

      if (this._isSelectionTool(this._activeTool)) {
        const p = e.scenePoint || this._canvas.getScenePoint(e.e);
        const currentSel = this._store.getState().selection;
        const mode =
          e.e?.shiftKey && e.e?.altKey
            ? 'intersect'
            : e.e?.shiftKey
            ? 'add'
            : e.e?.altKey
            ? 'subtract'
            : 'replace';

        if (this._activeTool === 'select-poly') {
          if (!this._isDrawingPoly) {
            if (mode === 'replace' && isPointInSelection(currentSel, p.x, p.y)) {
              this._isMovingSelection = true;
              this._moveSelectionInitial = currentSel;
              this._moveSelectionStartPoint = { x: p.x, y: p.y };
              return;
            }
            this._isDrawingPoly = true;
            this._selectionMode = mode;
            this._lassoPoints = [{ x: p.x, y: p.y }];
            this._emitSelectionPreview({ type: 'poly', points: this._lassoPoints });
            return;
          }

          // Close if clicking near the first vertex
          const first = this._lassoPoints[0];
          const zoom = this._canvas.getZoom() || 1;
          if (
            this._lassoPoints.length >= 3 &&
            first &&
            Math.hypot(p.x - first.x, p.y - first.y) <= 10 / zoom
          ) {
            this._finishPolySelection();
            return;
          }

          this._lassoPoints.push({ x: p.x, y: p.y });
          this._emitSelectionPreview({ type: 'poly', points: this._lassoPoints });
          return;
        }

        // Rect, Ellipse, or Freehand Lasso
        if (mode === 'replace' && isPointInSelection(currentSel, p.x, p.y)) {
          this._isMovingSelection = true;
          this._moveSelectionInitial = currentSel;
          this._moveSelectionStartPoint = { x: p.x, y: p.y };
          return;
        }

        this._isSelecting = true;
        this._selectionMode = mode;
        this._selectStartPoint = { x: p.x, y: p.y };
        this._lassoPoints = [{ x: p.x, y: p.y }];
        return;
      }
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

      // 2b. Gradient Tool (G toggle)
      if (this._activeTool === 'gradient') {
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
        this._isDrawingGradient = true;
        this._gradientStartPoint = { x: p.x, y: p.y };
        this._gradientLayer = selLayer;
        this._emitGradientPreview({
          start: this._gradientStartPoint,
          end: this._gradientStartPoint,
          color: this._paintEngine.brush.color || '#d4af37',
        });
        return;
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
        const selection = this._store.getState().selection;
        floodFill(ctx, lx, ly, fillColor, {
          ...this._bucketSettings,
          selection,
          layerX: selLayer.x || 0,
          layerY: selLayer.y || 0,
        });

        let obj = this._objectMap.get(selLayer.id);
        if (obj) {
          obj.setElement(canvas);
          this._canvas.requestRenderAll();
        }

        if (typeof canvas.toBlob === 'function') {
          canvas.toBlob((blob) => {
            if (!blob) return;
            const { assetId } = commitPixelEdit(this._store, this._assetStore, selLayer.id, blob, {
              label: 'Bucket fill',
            });
            if (obj) {
              obj._currentAssetId = assetId;
            }
          }, 'image/png');
        }
        return;
      }

      if (this._activeTool === 'brush' || this._activeTool === 'eraser') {
        const state = this._store.getState();
        const selId = state.selectedLayerId;
        const doc = state.document;
        const selLayer = doc.layers.find((l) => l.id === selId);

        // Editing layer mask with brush or eraser (works on any layer type!)
        if (
          selLayer &&
          selLayer.mask &&
          state.editingMaskLayerId === selLayer.id
        ) {
          if (selLayer.locked) return;
          const p = e.scenePoint || this._canvas.getScenePoint(e.e);
          const mx = Math.round((p.x - (selLayer.mask.x || 0)) / (selLayer.mask.scaleX || 1));
          const my = Math.round((p.y - (selLayer.mask.y || 0)) / (selLayer.mask.scaleY || 1));
          const pressure = e.e?.pressure ?? (e.e?.pointerType === 'mouse' ? 1 : 0.5);
          this._startMaskStroke(selLayer, mx, my, pressure);
          return;
        }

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

    // Esc to finish editing text or cancel polygonal lasso; Enter to finish polygonal lasso
    this._handleWindowKeyDown = (e) => {
      if (e.key === 'Enter' && this._isDrawingPoly) {
        e.preventDefault();
        e.stopPropagation();
        this._finishPolySelection();
        return;
      }
      if (e.key === 'Escape') {
        if (this._isDrawingPoly) {
          e.preventDefault();
          e.stopPropagation();
          this._isDrawingPoly = false;
          this._lassoPoints = [];
          this._emitSelectionPreview(null);
          return;
        }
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

  _ensureGesture(label = null) {
    if (!this._isUserTransforming) {
      this._isUserTransforming = true;
      this._store.getState().beginGesture(label);
    }
  }

  _emitSnapGuides(guides) {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('pixabel:snap-guides', { detail: guides || [] }));
    }
  }

  _emitGradientPreview(preview) {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('pixabel:gradient-preview', { detail: preview }));
    }
  }

  _finishGradientFill(layer, start, end) {
    const doc = this._store.getState().document;
    let canvas = this._paintWorkingCanvases.get(layer.id);
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.width = Math.max(1, layer.width || doc.width);
      canvas.height = Math.max(1, layer.height || doc.height);
      this._paintWorkingCanvases.set(layer.id, canvas);
    }

    const sx = (start.x - (layer.x || 0)) / (layer.scaleX || 1);
    const sy = (start.y - (layer.y || 0)) / (layer.scaleY || 1);
    let ex = (end.x - (layer.x || 0)) / (layer.scaleX || 1);
    let ey = (end.y - (layer.y || 0)) / (layer.scaleY || 1);
    if (Math.hypot(ex - sx, ey - sy) < 4) {
      ex = canvas.width;
      ey = canvas.height;
    }

    const pre = document.createElement('canvas');
    pre.width = canvas.width;
    pre.height = canvas.height;
    const preCtx = pre.getContext('2d');
    preCtx?.drawImage(canvas, 0, 0);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const baseColor = this._paintEngine.brush.color || '#d4af37';
    const grad = ctx.createLinearGradient(sx, sy, ex, ey);
    grad.addColorStop(0, baseColor);
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.save();
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.restore();

    const sel = this._store.getState().selection;
    if (sel && sel.mask) {
      const preImg = preCtx.getImageData(0, 0, canvas.width, canvas.height);
      const curImg = ctx.getImageData(0, 0, canvas.width, canvas.height);
      blendMaskedPixels(
        preImg.data,
        curImg.data,
        canvas.width,
        canvas.height,
        sel,
        layer.x || 0,
        layer.y || 0,
      );
      ctx.putImageData(curImg, 0, 0);
    }

    const obj = this._objectMap.get(layer.id);
    if (obj) {
      obj.setElement(canvas);
      this._canvas.requestRenderAll();
    }

    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob((blob) => {
        if (!blob) return;
        const { assetId } = commitPixelEdit(this._store, this._assetStore, layer.id, blob, {
          label: 'Gradient fill',
        });
        if (obj) obj._currentAssetId = assetId;
      }, 'image/png');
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

    const activeSel = this._store.getState().selection;
    if (activeSel && activeSel.mask) {
      const pre = document.createElement('canvas');
      pre.width = canvas.width;
      pre.height = canvas.height;
      pre.getContext('2d')?.drawImage(canvas, 0, 0);
      this._preStrokeCanvas = pre;
    } else {
      this._preStrokeCanvas = null;
    }

    this._isPainting = true;
    this._currentPaintLayer = layer;
    this._paintEngine.startStroke(canvas, { x: lx, y: ly, pressure }, { tool: this._activeTool });
    if (this._preStrokeCanvas && this._paintEngine._dirtyRect) {
      this._maskPaintCanvasToSelection(canvas, layer, this._paintEngine._dirtyRect);
    }
    this._canvas.requestRenderAll();
  }

  _finishPaintStroke() {
    if (!this._isPainting || !this._currentPaintLayer) return;

    const layer = this._currentPaintLayer;
    const strokeTool = this._activeTool;
    const { points, dirtyRect } = this._paintEngine.endStroke();
    this._isPainting = false;
    const layerId = layer.id;
    const canvas = this._paintWorkingCanvases.get(layerId);
    if (canvas && this._preStrokeCanvas && dirtyRect) {
      this._maskPaintCanvasToSelection(canvas, layer, dirtyRect);
    }
    this._preStrokeCanvas = null;
    this._currentPaintLayer = null;

    if (!points || !points.length || !canvas) return;

    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob(async (blob) => {
        if (!blob) return;
        const { assetId } = commitPixelEdit(this._store, this._assetStore, layerId, blob, {
          label: strokeTool === 'eraser' ? 'Eraser stroke' : 'Brush stroke',
        });
        const obj = this._objectMap.get(layerId);
        if (obj) {
          obj._currentAssetId = assetId;
        }
      }, 'image/png');
    }
  }

  // ── Mask working canvas & painting ───────────────────────

  _ensureMaskCanvas(layer) {
    if (!layer?.mask?.assetId) return null;
    const doc = this._store.getState().document;
    const cached = this._maskWorkingCanvases.get(layer.id);
    if (cached && cached.assetId === layer.mask.assetId) {
      return cached.canvas;
    }

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, doc.width);
    canvas.height = Math.max(1, doc.height);
    const entry = { canvas, assetId: layer.mask.assetId, loaded: false };
    this._maskWorkingCanvases.set(layer.id, entry);

    const url = this._assetStore.getUrl(layer.mask.assetId);
    if (url) {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (this._maskWorkingCanvases.get(layer.id) !== entry) return;
        canvas.width = Math.max(1, img.naturalWidth || img.width || doc.width);
        canvas.height = Math.max(1, img.naturalHeight || img.height || doc.height);
        const ctx = canvas.getContext('2d');
        ctx?.clearRect(0, 0, canvas.width, canvas.height);
        ctx?.drawImage(img, 0, 0);
        entry.loaded = true;
        this._canvas.requestRenderAll();
      };
      img.src = url;
    }
    return canvas;
  }

  _startMaskStroke(layer, mx, my, pressure) {
    const maskCanvas = this._ensureMaskCanvas(layer);
    if (!maskCanvas) return;

    this._isPaintingMask = true;
    this._currentMaskLayer = layer;
    this._paintEngine.startStroke(
      maskCanvas,
      { x: mx, y: my, pressure },
      { tool: this._activeTool }
    );
    this._canvas.requestRenderAll();
  }

  _finishMaskStroke() {
    if (!this._isPaintingMask || !this._currentMaskLayer) return;
    const layer = this._currentMaskLayer;
    const { points } = this._paintEngine.endStroke();
    this._isPaintingMask = false;
    this._currentMaskLayer = null;

    const cached = this._maskWorkingCanvases.get(layer.id);
    if (!points || !points.length || !cached?.canvas) return;

    canvasToPngBlob(cached.canvas).then((blob) => {
      if (!blob) return;
      const res = commitMaskEdit(this._store, this._assetStore, layer.id, blob, {
        label: 'Paint layer mask',
      });
      if (res?.assetId) {
        cached.assetId = res.assetId;
      }
    });
  }

  _renderObjectToOffscreen(obj, layer, docWidth, docHeight) {
    const off = document.createElement('canvas');
    off.width = Math.max(1, docWidth);
    off.height = Math.max(1, docHeight);
    const offCtx = off.getContext('2d');
    if (!offCtx) return off;

    if (layer.type === 'group') {
      const doc = this._store.getState().document;
      const children = doc.layers.filter((l) => l.visible && l.parentId === layer.id);
      let clipBaseCanvas = null;
      for (let i = 0; i < children.length; i++) {
        const child = children[i];
        const childObj = this._objectMap.get(child.id);
        if (!childObj) continue;
        const childOff = this._renderObjectToOffscreen(childObj, child, docWidth, docHeight);
        if (child.clipToBelow && clipBaseCanvas) {
          const cCtx = childOff.getContext('2d');
          if (cCtx) {
            cCtx.save();
            cCtx.globalCompositeOperation = 'destination-in';
            cCtx.drawImage(clipBaseCanvas, 0, 0);
            cCtx.restore();
          }
        }
        if (!child.clipToBelow) {
          clipBaseCanvas = childOff;
        }
        offCtx.save();
        offCtx.globalAlpha = child.opacity ?? 1;
        offCtx.globalCompositeOperation =
          child.blendMode === 'normal' || !child.blendMode ? 'source-over' : child.blendMode;
        offCtx.drawImage(childOff, 0, 0);
        offCtx.restore();
      }
    } else {
      const origRender = obj._origRender || obj.render.bind(obj);
      const prevOpacity = obj.opacity;
      const prevComp = obj.globalCompositeOperation;
      const prevVisible = obj.visible;

      obj.opacity = 1;
      obj.globalCompositeOperation = 'source-over';
      obj.visible = true;
      origRender.call(obj, offCtx);

      obj.opacity = prevOpacity;
      obj.globalCompositeOperation = prevComp;
      obj.visible = prevVisible;
    }

    if (layer?.mask?.enabled && layer.mask.assetId) {
      const maskCanvas = this._ensureMaskCanvas(layer);
      if (maskCanvas) {
        const alphaCanvas = buildAlphaMaskCanvas(maskCanvas, layer.mask, off.width, off.height);
        offCtx.save();
        offCtx.globalCompositeOperation = 'destination-in';
        offCtx.drawImage(alphaCanvas, 0, 0);
        offCtx.restore();
      }
    }

    return off;
  }

  _renderMaskedObject(obj, layer, ctx) {
    if (!layer.visible) return;
    const doc = this._store.getState().document;
    const w = Math.max(1, doc.width);
    const h = Math.max(1, doc.height);

    const off = this._renderObjectToOffscreen(obj, layer, w, h);
    const offCtx = off.getContext('2d');

    if (offCtx && obj._clipBaseObj && obj._clipBaseLayer) {
      const clipBaseCanvas = this._renderObjectToOffscreen(
        obj._clipBaseObj,
        obj._clipBaseLayer,
        w,
        h
      );
      offCtx.save();
      offCtx.globalCompositeOperation = 'destination-in';
      offCtx.drawImage(clipBaseCanvas, 0, 0);
      offCtx.restore();
    }

    ctx.save();
    ctx.globalAlpha = layer.opacity ?? 1;
    ctx.globalCompositeOperation =
      layer.blendMode === 'normal' || !layer.blendMode ? 'source-over' : layer.blendMode;
    ctx.drawImage(off, 0, 0);
    ctx.restore();

    if (obj._showRedOverlay && layer.mask?.assetId) {
      const maskCanvas = this._ensureMaskCanvas(layer);
      if (maskCanvas) {
        const redCanvas = buildRedOverlayCanvas(maskCanvas, layer.mask, w, h);
        ctx.save();
        ctx.drawImage(redCanvas, 0, 0);
        ctx.restore();
      }
    }
  }

  // ── Mask commands (Add, Invert, Apply) ───────────────────

  async addLayerMask(layerId, mode = 'reveal') {
    const state = this._store.getState();
    const doc = state.document;
    const layer = doc.layers.find((l) => l.id === layerId);
    if (!layer) return false;

    const maskCanvas = createMaskCanvas(doc.width, doc.height, mode, state.selection);
    const blob = await canvasToPngBlob(maskCanvas);
    if (!blob) return false;

    const assetId = `asset-mask-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    this._assetStore.add(assetId, blob);
    this._maskWorkingCanvases.set(layerId, { canvas: maskCanvas, assetId, loaded: true });

    state.dispatch({
      type: 'setLayerMask',
      layerId,
      mask: {
        assetId,
        enabled: true,
        inverted: false,
        x: 0,
        y: 0,
        scaleX: 1,
        scaleY: 1,
      },
      byteSize: blob.size,
    });
    state.setSelectedLayerId(layerId);
    state.setEditingMaskLayerId(layerId);
    return true;
  }

  async invertLayerMask(layerId) {
    const state = this._store.getState();
    const layer = state.document.layers.find((l) => l.id === layerId);
    if (!layer || !layer.mask?.assetId) return false;

    const maskCanvas = this._ensureMaskCanvas(layer);
    if (!maskCanvas) return false;

    invertMaskCanvas(maskCanvas);
    const blob = await canvasToPngBlob(maskCanvas);
    if (!blob) return false;

    const res = commitMaskEdit(this._store, this._assetStore, layerId, blob);
    if (res?.assetId) {
      this._maskWorkingCanvases.set(layerId, {
        canvas: maskCanvas,
        assetId: res.assetId,
        loaded: true,
      });
    }
    this._canvas.requestRenderAll();
    return true;
  }

  async applyLayerMask(layerId) {
    const state = this._store.getState();
    const doc = state.document;
    const layer = doc.layers.find((l) => l.id === layerId);
    const obj = this._objectMap.get(layerId);
    if (!layer || !layer.mask?.assetId || !obj) return false;

    const bakedCanvas = this._renderObjectToOffscreen(obj, layer, doc.width, doc.height);
    const blob = await canvasToPngBlob(bakedCanvas);
    if (!blob) return false;

    const assetId = `asset-baked-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    this._assetStore.add(assetId, blob);
    this._maskWorkingCanvases.delete(layerId);

    // Clear old Fabric object so _syncLayers rebuilds clean image/paint object
    this._canvas.remove(obj);
    this._objectMap.delete(layerId);

    state.dispatch({
      type: 'applyLayerMask',
      layerId,
      assetId,
      x: 0,
      y: 0,
      width: doc.width,
      height: doc.height,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      flipX: false,
      flipY: false,
      byteSize: blob.size,
    });
    state.setEditingMaskLayerId(null);
    return true;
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

    if (layer.type === 'group') {
      const doc = this._store.getState().document;
      const groupObj = new Rect({
        originX: 'left',
        originY: 'top',
        left: layer.x || 0,
        top: layer.y || 0,
        width: Math.max(1, doc.width),
        height: Math.max(1, doc.height),
        fill: 'transparent',
        stroke: null,
        strokeWidth: 0,
        objectCaching: false,
        selectable: false,
        evented: false,
      });
      groupObj._layerId = layer.id;
      groupObj._isGroup = true;
      this._objectMap.set(layer.id, groupObj);
      this._canvas.add(groupObj);
      groupObj.setCoords();
      return;
    }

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

      // Need to load a new layer image, text, shape, paint, fill, or group object
      if (!obj && (layer.assetId || layer.type === 'text' || layer.type === 'shape' || layer.type === 'paint' || layer.type === 'fill' || layer.type === 'group') && !this._loading.has(layer.id)) {
        this._ensureLayerObject(layer).then(() => {
          this._syncLayers(this._store.getState().document, this._store.getState().comparingLayerId);
        });
        continue;
      }
      if (!obj) continue;

      const isComparingSession = Boolean(this._store.getState().isComparingSession);
      const selectedId = this._store.getState().selectedLayerId;
      const effVisible = isLayerEffectivelyVisible(doc.layers, layer);
      const isInteractive =
        !isComparingSession &&
        !layer.locked &&
        this._activeTool !== 'zoom' &&
        this._activeTool !== 'hand' &&
        !this._isSelectionTool(this._activeTool) &&
        (layer.type !== 'group' || selectedId === layer.id);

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
        visible: effVisible,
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

    // Wire mask, clipping-mask & isolated group compositing identically to exportEngine
    const curState = this._store.getState();
    const showMaskOverlay = Boolean(curState.showMaskOverlay);
    const curSelectedId = curState.selectedLayerId;
    let currentClipBaseObj = null;
    let currentClipBaseLayer = null;

    for (let i = 0; i < doc.layers.length; i++) {
      const layer = doc.layers[i];
      const obj = this._objectMap.get(layer.id);
      if (!obj) continue;

      if (!obj._origRender) {
        obj._origRender = obj.render;
      }

      if (!isLayerEffectivelyVisible(doc.layers, layer)) {
        continue;
      }

      // Children inside a group are rendered by their root group's isolated offscreen composite
      if (layer.parentId) {
        obj.render = () => {};
        continue;
      }

      const hasActiveMask = Boolean(layer.mask && layer.mask.enabled && layer.mask.assetId);
      const isClipped = Boolean(layer.clipToBelow && currentClipBaseObj);
      const showRedOverlay = Boolean(
        showMaskOverlay && layer.id === curSelectedId && layer.mask?.assetId
      );

      if (hasActiveMask || showRedOverlay) {
        this._ensureMaskCanvas(layer);
      }

      obj._clipBaseObj = isClipped ? currentClipBaseObj : null;
      obj._clipBaseLayer = isClipped ? currentClipBaseLayer : null;
      obj._showRedOverlay = showRedOverlay;

      if (layer.type === 'group' || hasActiveMask || isClipped || showRedOverlay) {
        obj.render = (ctx) => this._renderMaskedObject(obj, layer, ctx);
      } else {
        obj.render = obj._origRender;
      }

      if (!layer.clipToBelow) {
        currentClipBaseObj = obj;
        currentClipBaseLayer = layer;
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
    if (this._isDrawingPoly && tool !== 'select-poly') {
      this._isDrawingPoly = false;
      this._lassoPoints = [];
      this._emitSelectionPreview(null);
    }
    if (tool === 'brush' || tool === 'eraser') {
      this._canvas.defaultCursor = 'crosshair';
      this._canvas.hoverCursor = 'crosshair';
      this._canvas.setCursor('crosshair');
      this._paintEngine.setBrush({ tool });
    } else if (tool === 'text') {
      this._canvas.defaultCursor = 'text';
      this._canvas.hoverCursor = 'text';
      this._canvas.setCursor('text');
    } else if (
      tool === 'shape' ||
      tool === 'bucket' ||
      tool === 'gradient' ||
      tool === 'eyedropper' ||
      this._isSelectionTool(tool)
    ) {
      this._canvas.defaultCursor = 'crosshair';
      this._canvas.hoverCursor = 'crosshair';
      this._canvas.setCursor('crosshair');
    } else if (tool === 'zoom') {
      this._canvas.defaultCursor = 'zoom-in';
      this._canvas.hoverCursor = 'zoom-in';
      this._canvas.setCursor('zoom-in');
    } else if (tool === 'move') {
      this._canvas.defaultCursor = 'default';
      this._canvas.hoverCursor = 'move';
      this._canvas.setCursor('default');
    }
    this._canvas.requestRenderAll();
  }

  _isSelectionTool(tool) {
    return (
      tool === 'select-rect' ||
      tool === 'select-ellipse' ||
      tool === 'select-lasso' ||
      tool === 'select-poly' ||
      tool === 'select-wand'
    );
  }

  _emitSelectionPreview(preview) {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('pixabel:selection-preview', { detail: preview })
      );
    }
  }

  _finishPolySelection() {
    this._isDrawingPoly = false;
    this._emitSelectionPreview(null);
    const pts = this._lassoPoints;
    this._lassoPoints = [];
    if (!pts || pts.length < 3) return;
    const doc = this._store.getState().document;
    const currentSel = this._store.getState().selection;
    const newMask = rasterizePolygonMask(doc.width, doc.height, pts);
    const nextSel = applySelectionOp(currentSel, newMask, this._selectionMode, doc.width, doc.height);
    this._store.getState().setSelection(nextSel, 'Polygonal lasso');
  }

  _maskPaintCanvasToSelection(canvas, layer, dirtyRect) {
    const sel = this._store.getState().selection;
    if (!sel || !sel.mask || !this._preStrokeCanvas) return;

    const minX = Math.max(0, Math.floor(dirtyRect.minX));
    const minY = Math.max(0, Math.floor(dirtyRect.minY));
    const maxX = Math.min(canvas.width - 1, Math.ceil(dirtyRect.maxX));
    const maxY = Math.min(canvas.height - 1, Math.ceil(dirtyRect.maxY));
    const rw = maxX - minX + 1;
    const rh = maxY - minY + 1;
    if (rw <= 0 || rh <= 0) return;

    const preCtx = this._preStrokeCanvas.getContext('2d');
    const curCtx = canvas.getContext('2d');
    if (!preCtx || !curCtx) return;

    const preImg = preCtx.getImageData(minX, minY, rw, rh);
    const curImg = curCtx.getImageData(minX, minY, rw, rh);
    blendMaskedPixels(
      preImg.data,
      curImg.data,
      rw,
      rh,
      sel,
      (layer.x || 0) + minX,
      (layer.y || 0) + minY
    );
    curCtx.putImageData(curImg, minX, minY);
  }

  /**
   * Fill the active selection (or whole paint layer) with solid color or gradient.
   */
  fillSelection(fill) {
    const state = this._store.getState();
    const selId = state.selectedLayerId;
    const doc = state.document;
    const selLayer = doc.layers.find((l) => l.id === selId);
    if (!selLayer || selLayer.type !== 'paint') {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('pixabel:offer-paint-layer', {
            detail: { selectedLayer: selLayer || null },
          })
        );
      }
      return false;
    }
    if (selLayer.locked) return false;

    let canvas = this._paintWorkingCanvases.get(selLayer.id);
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.width = Math.max(1, selLayer.width || doc.width);
      canvas.height = Math.max(1, selLayer.height || doc.height);
      this._paintWorkingCanvases.set(selLayer.id, canvas);
    }

    fillSelectionOnCanvas(canvas, state.selection, fill, selLayer.x || 0, selLayer.y || 0);
    const obj = this._objectMap.get(selLayer.id);
    if (obj) {
      obj.setElement(canvas);
      this._canvas.requestRenderAll();
    }

    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob((blob) => {
        if (!blob) return;
        const { assetId } = commitPixelEdit(this._store, this._assetStore, selLayer.id, blob, {
          label: 'Fill selection',
        });
        if (obj) obj._currentAssetId = assetId;
      }, 'image/png');
    }
    return true;
  }

  /**
   * Clear (delete) the selected pixels on the active paint layer.
   */
  clearSelection(label = 'Clear selection') {
    const state = this._store.getState();
    const selId = state.selectedLayerId;
    const doc = state.document;
    const selLayer = doc.layers.find((l) => l.id === selId);
    if (!selLayer || selLayer.type !== 'paint' || selLayer.locked) return false;

    const canvas = this._paintWorkingCanvases.get(selLayer.id);
    if (!canvas) return false;

    clearSelectionOnCanvas(canvas, state.selection, selLayer.x || 0, selLayer.y || 0);
    const obj = this._objectMap.get(selLayer.id);
    if (obj) {
      obj.setElement(canvas);
      this._canvas.requestRenderAll();
    }

    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob((blob) => {
        if (!blob) return;
        const { assetId } = commitPixelEdit(this._store, this._assetStore, selLayer.id, blob, {
          label,
        });
        if (obj) obj._currentAssetId = assetId;
      }, 'image/png');
    }
    return true;
  }

  /**
   * Extract the active selection pixels of the currently selected layer as a PNG Blob.
   * Returns `{ blob, bounds, layerName }` or `null`.
   */
  async extractSelectionPixels() {
    const state = this._store.getState();
    const sel = state.selection;
    const selId = state.selectedLayerId;
    const doc = state.document;
    const selLayer = doc.layers.find((l) => l.id === selId);
    if (!selLayer || !sel || !sel.bounds) return null;

    const { x: bx, y: by, width: bw, height: bh } = sel.bounds;
    if (bw <= 0 || bh <= 0) return null;

    const obj = this._objectMap.get(selLayer.id);
    if (!obj) return null;

    const off = document.createElement('canvas');
    off.width = bw;
    off.height = bh;
    const ctx = off.getContext('2d');
    if (!ctx) return null;

    ctx.save();
    ctx.translate(-bx, -by);
    const prevOpacity = obj.opacity;
    const prevVisible = obj.visible;
    obj.opacity = 1;
    obj.visible = true;
    obj.render(ctx);
    obj.opacity = prevOpacity;
    obj.visible = prevVisible;
    ctx.restore();

    const imgData = ctx.getImageData(0, 0, bw, bh);
    const data = imgData.data;
    for (let row = 0; row < bh; row++) {
      const selRow = (by + row) * sel.width;
      const dstRow = row * bw;
      for (let col = 0; col < bw; col++) {
        const m = sel.mask[selRow + (bx + col)];
        const idx = (dstRow + col) * 4;
        data[idx + 3] = Math.round((data[idx + 3] * m) / 255);
      }
    }
    ctx.putImageData(imgData, 0, 0);

    return new Promise((resolve) => {
      if (typeof off.toBlob !== 'function') {
        resolve(null);
        return;
      }
      off.toBlob((blob) => {
        if (!blob) {
          resolve(null);
          return;
        }
        resolve({
          blob,
          bounds: { x: bx, y: by, width: bw, height: bh },
          layerName: selLayer.name || 'Layer',
        });
      }, 'image/png');
    });
  }

  /**
   * Layer via Copy (Ctrl+J): copy the selected pixels of the selected layer into a new layer.
   */
  async layerViaCopy() {
    const state = this._store.getState();
    const sel = state.selection;
    const selId = state.selectedLayerId;
    const doc = state.document;
    const selLayer = doc.layers.find((l) => l.id === selId);
    if (!selLayer) return false;

    if (!sel || !sel.bounds) {
      state.dispatch({ type: 'duplicateLayer', layerId: selLayer.id });
      return true;
    }

    const { x: bx, y: by, width: bw, height: bh } = sel.bounds;
    const obj = this._objectMap.get(selLayer.id);
    if (!obj) return false;

    // Render layer in artboard space onto an offscreen canvas cropped to selection bounds
    const off = document.createElement('canvas');
    off.width = bw;
    off.height = bh;
    const ctx = off.getContext('2d');
    if (!ctx) return false;

    ctx.save();
    ctx.translate(-bx, -by);
    const prevOpacity = obj.opacity;
    const prevVisible = obj.visible;
    obj.opacity = 1;
    obj.visible = true;
    obj.render(ctx);
    obj.opacity = prevOpacity;
    obj.visible = prevVisible;
    ctx.restore();

    // Apply selection mask to copied pixels
    const imgData = ctx.getImageData(0, 0, bw, bh);
    const data = imgData.data;
    for (let row = 0; row < bh; row++) {
      const selRow = (by + row) * sel.width;
      const dstRow = row * bw;
      for (let col = 0; col < bw; col++) {
        const m = sel.mask[selRow + (bx + col)];
        const idx = (dstRow + col) * 4;
        data[idx + 3] = Math.round((data[idx + 3] * m) / 255);
      }
    }
    ctx.putImageData(imgData, 0, 0);

    return new Promise((resolve) => {
      if (typeof off.toBlob !== 'function') {
        resolve(false);
        return;
      }
      off.toBlob((blob) => {
        if (!blob) {
          resolve(false);
          return;
        }
        const assetId = `copy-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        this._assetStore.add(assetId, blob);
        const idx = doc.layers.findIndex((l) => l.id === selLayer.id);
        const newLayer = createDefaultLayer({
          type: 'image',
          name: `${selLayer.name} (Copy)`,
          assetId,
          x: bx,
          y: by,
          width: bw,
          height: bh,
        });
        state.dispatch({
          type: 'addLayer',
          payload: newLayer,
          index: idx !== -1 ? idx + 1 : doc.layers.length,
        });
        state.setSelectedLayerId(newLayer.id);
        resolve(true);
      }, 'image/png');
    });
  }

  setBucketSettings(settings) {
    this._bucketSettings = { ...this._bucketSettings, ...settings };
  }

  getBucketSettings() {
    return { ...this._bucketSettings };
  }

  setWandSettings(settings) {
    this._wandSettings = { ...this._wandSettings, ...settings };
  }

  getWandSettings() {
    return { ...this._wandSettings };
  }

  /**
   * Sample artboard pixels (either all visible layers or only the active layer)
   * at 1:1 document resolution for Magic Wand and Color Range.
   */
  sampleArtboardPixels(sampleAllLayers = true) {
    const state = this._store.getState();
    const doc = state.document;
    const w = Math.max(1, doc.width);
    const h = Math.max(1, doc.height);
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const ctx = off.getContext('2d');
    if (!ctx) return null;

    if (sampleAllLayers && doc.background && doc.background !== 'transparent') {
      ctx.fillStyle = doc.background;
      ctx.fillRect(0, 0, w, h);
    }

    const selId = state.selectedLayerId;
    for (const layer of doc.layers) {
      if (!layer.visible) continue;
      if (!sampleAllLayers && layer.id !== selId) continue;
      const obj = this._objectMap.get(layer.id);
      if (obj) {
        obj.render(ctx);
      }
    }

    return {
      data: ctx.getImageData(0, 0, w, h).data,
      width: w,
      height: h,
    };
  }

  async _runMagicWandAt(x, y, mode = 'replace') {
    const doc = this._store.getState().document;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (ix < 0 || ix >= doc.width || iy < 0 || iy >= doc.height) return;

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('pixabel:wand-busy', { detail: true }));
    }

    try {
      const sampled = this.sampleArtboardPixels(this._wandSettings.sampleAllLayers);
      if (!sampled) return;
      const mask = await runMagicWandAsync(
        sampled.data,
        sampled.width,
        sampled.height,
        ix,
        iy,
        this._wandSettings
      );
      const currentSel = this._store.getState().selection;
      const nextSel = applySelectionOp(currentSel, mask, mode, doc.width, doc.height);
      this._store.getState().setSelection(nextSel, 'Magic wand');
    } finally {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('pixabel:wand-busy', { detail: false }));
      }
    }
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

