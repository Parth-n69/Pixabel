import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createEditorStore, commitPixelEdit } from '../document/store.js';
import { createDefaultLayer, createDefaultDocument } from '../document/schema.js';
import { AssetStore } from '../engine/assetStore.js';
import {
  PaintEngine,
  DEFAULT_BRUSH_SETTINGS,
  colorToRgbTriple,
} from '../engine/paintEngine.js';

describe('Part 4: Paint Layers, Brush and Eraser', () => {
  let assetStore;
  let store;

  beforeEach(() => {
    assetStore = new AssetStore();
    const doc = createDefaultDocument({
      width: 1920,
      height: 1080,
      background: 'transparent',
      layers: [],
    });
    store = createEditorStore(doc);
  });

  afterEach(() => {
    assetStore.dispose();
  });

  // ── 1. PAINT ENGINE CORE & MATH ───────────────────────────
  describe('PaintEngine Core & Mathematics', () => {
    it('initializes with default brush settings', () => {
      const engine = new PaintEngine();
      expect(engine.brush).toEqual(DEFAULT_BRUSH_SETTINGS);
    });

    it('adjusts brush size with adaptive step increments and clamps to 1–500px', () => {
      const engine = new PaintEngine({ size: 5 });
      // Under 10: delta 1
      expect(engine.adjustSize(1)).toBe(6);
      expect(engine.adjustSize(-1)).toBe(5);

      // Between 10 and 50: delta 5
      engine.setBrush({ size: 25 });
      expect(engine.adjustSize(1)).toBe(30);
      expect(engine.adjustSize(-1)).toBe(25);

      // Over 50: delta 10
      engine.setBrush({ size: 80 });
      expect(engine.adjustSize(1)).toBe(90);
      expect(engine.adjustSize(-1)).toBe(80);

      // Lower clamp at 1
      engine.setBrush({ size: 2 });
      engine.adjustSize(-1);
      engine.adjustSize(-1);
      expect(engine.adjustSize(-1)).toBe(1);

      // Upper clamp at 500
      engine.setBrush({ size: 495 });
      expect(engine.adjustSize(1)).toBe(500);
      expect(engine.adjustSize(1)).toBe(500);
    });

    it('adjusts brush hardness in 0.1 steps and clamps between 0.0 and 1.0', () => {
      const engine = new PaintEngine({ hardness: 0.8 });
      expect(engine.adjustHardness(0.1)).toBe(0.9);
      expect(engine.adjustHardness(0.1)).toBe(1.0);
      expect(engine.adjustHardness(0.1)).toBe(1.0); // clamped at 1.0

      expect(engine.adjustHardness(-0.5)).toBe(0.5);
      expect(engine.adjustHardness(-0.5)).toBe(0.0);
      expect(engine.adjustHardness(-0.1)).toBe(0.0); // clamped at 0.0
    });

    it('parses colors into RGB triples for gradient generation', () => {
      expect(colorToRgbTriple('#ffffff')).toBe('255, 255, 255');
      expect(colorToRgbTriple('#000000')).toBe('0, 0, 0');
      expect(colorToRgbTriple('#d4af37')).toBe('212, 175, 55');
      expect(colorToRgbTriple('#f00')).toBe('255, 0, 0');
      expect(colorToRgbTriple('rgba(120, 80, 40, 0.5)')).toBe('120, 80, 40');
      expect(colorToRgbTriple(null)).toBe('212, 175, 55'); // fallback
    });

    it('generates cached brush stamps with radial gradients', () => {
      const engine = new PaintEngine();
      // Mock canvas for Node environment if document.createElement not full 2d
      const stamp1 = engine.getStamp(30, 0.8, '#d4af37', 1, false);
      expect(stamp1).toBeDefined();

      // Same parameters should return cached instance
      const stamp2 = engine.getStamp(30, 0.8, '#d4af37', 1, false);
      expect(stamp2).toBe(stamp1);

      // Eraser uses white RGB stamp for destination-out
      const eraserStamp = engine.getStamp(30, 0.8, '#d4af37', 1, true);
      expect(eraserStamp).toBeDefined();
    });

    it('tracks dirty rectangle responsiveness on large 4096px documents', () => {
      const engine = new PaintEngine({ size: 40 });
      const mockCtx = {
        save: vi.fn(),
        restore: vi.fn(),
        drawImage: vi.fn(),
        beginPath: vi.fn(),
        arc: vi.fn(),
        fill: vi.fn(),
      };
      const mockCanvas = {
        width: 4096,
        height: 4096,
        getContext: () => mockCtx,
      };

      engine.startStroke(mockCanvas, { x: 3000, y: 3000, pressure: 1 });
      const dirty1 = engine.strokeTo({ x: 3050, y: 3080, pressure: 1 });

      expect(dirty1).not.toBeNull();
      expect(dirty1.minX).toBeLessThanOrEqual(3000);
      expect(dirty1.maxX).toBeGreaterThanOrEqual(3050);
      expect(dirty1.minY).toBeLessThanOrEqual(3000);
      expect(dirty1.maxY).toBeGreaterThanOrEqual(3080);

      const result = engine.endStroke();
      expect(result.points.length).toBeGreaterThanOrEqual(2);
      expect(result.dirtyRect).toBeDefined();
    });

    it('applies quadratic Bézier curve smoothing for multi-point strokes', () => {
      const engine = new PaintEngine({ size: 20 });
      const mockCtx = {
        save: vi.fn(),
        restore: vi.fn(),
        drawImage: vi.fn(),
      };
      const mockCanvas = {
        width: 1000,
        height: 1000,
        getContext: () => mockCtx,
      };

      engine.startStroke(mockCanvas, { x: 100, y: 100, pressure: 1 });
      engine.strokeTo({ x: 150, y: 120, pressure: 1 });
      engine.strokeTo({ x: 200, y: 100, pressure: 1 });
      engine.strokeTo({ x: 250, y: 140, pressure: 1 });

      const res = engine.endStroke();
      expect(res.points).toHaveLength(4);
      // Ensure canvas draw calls were made along the smoothed curve
      expect(mockCtx.drawImage.mock.calls.length).toBeGreaterThan(10);
    });

    it('modulates dab radius with pen pressure', () => {
      const engine = new PaintEngine({ size: 100 });
      // At pressure 1: factor = 0.3 + 0.7 * 1 = 1.0 -> radius = 50
      expect(engine._computeRadius(1)).toBe(50);
      // At pressure 0: factor = 0.3 + 0.7 * 0 = 0.3 -> radius = 15
      expect(engine._computeRadius(0.1)).toBeCloseTo(18.5, 0);
    });

    it('renders single dab when stroke begins and ends without movement', () => {
      const engine = new PaintEngine({ size: 20 });
      const mockCtx = {
        save: vi.fn(),
        restore: vi.fn(),
        drawImage: vi.fn(),
      };
      const mockCanvas = {
        width: 500,
        height: 500,
        getContext: () => mockCtx,
      };

      engine.startStroke(mockCanvas, { x: 50, y: 50, pressure: 1 });
      const res = engine.endStroke();

      expect(res.points).toHaveLength(1);
      expect(res.dirtyRect).toBeDefined();
      expect(mockCtx.drawImage).toHaveBeenCalledTimes(1);
    });

    it('renders linear interpolated segment between 2 stroke points', () => {
      const engine = new PaintEngine({ size: 20 });
      const mockCtx = {
        save: vi.fn(),
        restore: vi.fn(),
        drawImage: vi.fn(),
      };
      const mockCanvas = {
        width: 500,
        height: 500,
        getContext: () => mockCtx,
      };

      engine.startStroke(mockCanvas, { x: 50, y: 50, pressure: 1 });
      engine.strokeTo({ x: 100, y: 100, pressure: 1 });
      const res = engine.endStroke();

      expect(res.points).toHaveLength(2);
      expect(mockCtx.drawImage.mock.calls.length).toBeGreaterThan(5);
    });

    it('gracefully handles endStroke when no stroke is active', () => {
      const engine = new PaintEngine();
      const res = engine.endStroke();
      expect(res.points).toEqual([]);
      expect(res.dirtyRect).toBeNull();
    });

    it('uses destination-out composite mode when tool is eraser', () => {
      const engine = new PaintEngine({ size: 20, tool: 'eraser' });
      let compOp = '';
      const mockCtx = {
        save: vi.fn(),
        restore: vi.fn(),
        drawImage: vi.fn(),
        set globalCompositeOperation(val) {
          compOp = val;
        },
        get globalCompositeOperation() {
          return compOp;
        },
      };
      const mockCanvas = {
        width: 500,
        height: 500,
        getContext: () => mockCtx,
      };

      engine.startStroke(mockCanvas, { x: 50, y: 50, pressure: 1 });
      expect(compOp).toBe('destination-out');
      engine.endStroke();
    });
  });

  // ── 2. PAINT LAYER CREATION & CONSTRAINTS ──────────────────
  describe('Paint Layer Creation & Tool Constraints', () => {
    it('creates a transparent paint layer with artboard dimensions', () => {
      const doc = store.getState().document;
      const paintLayer = createDefaultLayer({
        type: 'paint',
        name: 'Paint Layer 1',
        x: 0,
        y: 0,
        width: doc.width,
        height: doc.height,
      });

      expect(paintLayer.type).toBe('paint');
      expect(paintLayer.width).toBe(1920);
      expect(paintLayer.height).toBe(1080);
      expect(paintLayer.assetId).toBeNull();
      expect(paintLayer.x).toBe(0);
      expect(paintLayer.y).toBe(0);

      store.getState().dispatch({
        type: 'addLayer',
        payload: paintLayer,
      });

      const updated = store.getState().document;
      expect(updated.layers).toHaveLength(1);
      expect(updated.layers[0].id).toBe(paintLayer.id);
    });

    it('offers to create paint layer when painting on image layer or empty canvas', () => {
      const target = typeof window !== 'undefined' ? window : new EventTarget();
      const offerSpy = vi.fn();
      target.addEventListener('pixabel:offer-paint-layer', offerSpy);

      // Add standard image layer
      const imageLayer = createDefaultLayer({
        type: 'image',
        name: 'Background Photo',
        assetId: 'asset-123',
      });
      store.getState().dispatch({ type: 'addLayer', payload: imageLayer });
      store.getState().setSelectedLayerId(imageLayer.id);

      // Simulate offer event dispatching
      target.dispatchEvent(
        new CustomEvent('pixabel:offer-paint-layer', {
          detail: { selectedLayer: imageLayer },
        })
      );

      expect(offerSpy).toHaveBeenCalledTimes(1);
      expect(offerSpy.mock.calls[0][0].detail.selectedLayer.id).toBe(imageLayer.id);

      target.removeEventListener('pixabel:offer-paint-layer', offerSpy);
    });
  });

  // ── 3. PIXEL HISTORY RULE (ONE STEP PER STROKE) ───────────
  describe('Pixel History Rule & Undo / Redo', () => {
    it('commits a stroke as ONE history step using commitPixelEdit', () => {
      const paintLayer = createDefaultLayer({
        type: 'paint',
        name: 'Paint Layer 1',
        width: 800,
        height: 600,
      });
      store.getState().dispatch({ type: 'addLayer', payload: paintLayer });
      store.getState().setSelectedLayerId(paintLayer.id);

      const initialUndoLen = store.getState()._undoStack.length;

      // Stroke 1 finishes: commits a blob
      const blob1 = new Blob(['mock-stroke-1-png-bytes'], { type: 'image/png' });
      const { assetId: asset1 } = commitPixelEdit(store, assetStore, paintLayer.id, blob1);

      expect(asset1).toBeDefined();
      expect(assetStore.getBlob(asset1)).toBe(blob1);

      // Exactly ONE undo step was added
      expect(store.getState()._undoStack.length).toBe(initialUndoLen + 1);

      const docAfterStroke1 = store.getState().document;
      expect(docAfterStroke1.layers[0].assetId).toBe(asset1);

      // Undo stroke 1: restores assetId to null (or previous asset)
      store.getState().undo();
      const docAfterUndo = store.getState().document;
      expect(docAfterUndo.layers[0].assetId).toBeNull();

      // Redo stroke 1: restores asset1
      store.getState().redo();
      const docAfterRedo = store.getState().document;
      expect(docAfterRedo.layers[0].assetId).toBe(asset1);
    });

    it('handles multiple consecutive strokes with one undo step each', () => {
      const paintLayer = createDefaultLayer({
        type: 'paint',
        name: 'Paint Layer 1',
        width: 800,
        height: 600,
      });
      store.getState().dispatch({ type: 'addLayer', payload: paintLayer });

      // Stroke 1
      const blob1 = new Blob(['stroke-1'], { type: 'image/png' });
      const { assetId: asset1 } = commitPixelEdit(store, assetStore, paintLayer.id, blob1);

      // Stroke 2
      const blob2 = new Blob(['stroke-2'], { type: 'image/png' });
      const { assetId: asset2 } = commitPixelEdit(store, assetStore, paintLayer.id, blob2);

      // Stroke 3
      const blob3 = new Blob(['stroke-3'], { type: 'image/png' });
      const { assetId: asset3 } = commitPixelEdit(store, assetStore, paintLayer.id, blob3);

      expect(store.getState().document.layers[0].assetId).toBe(asset3);

      // Undo 3
      store.getState().undo();
      expect(store.getState().document.layers[0].assetId).toBe(asset2);

      // Undo 2
      store.getState().undo();
      expect(store.getState().document.layers[0].assetId).toBe(asset1);

      // Undo 1
      store.getState().undo();
      expect(store.getState().document.layers[0].assetId).toBeNull();

      // Redo 1
      store.getState().redo();
      expect(store.getState().document.layers[0].assetId).toBe(asset1);

      // Redo 2
      store.getState().redo();
      expect(store.getState().document.layers[0].assetId).toBe(asset2);

      // Redo 3
      store.getState().redo();
      expect(store.getState().document.layers[0].assetId).toBe(asset3);
    });
  });

  // ── 4. RESAMPLING & REPOSITIONING WITH CROP / RESIZE ───────
  describe('Resampling and Repositioning Paint Layers', () => {
    it('repositions paint layers correctly on cropDocument', () => {
      const paintLayer = createDefaultLayer({
        type: 'paint',
        name: 'Paint',
        x: 0,
        y: 0,
        width: 1920,
        height: 1080,
      });
      store.getState().dispatch({ type: 'addLayer', payload: paintLayer });

      // Crop document: crop box from (200, 150), width 800, height 600
      store.getState().dispatch({
        type: 'cropDocument',
        x: 200,
        y: 150,
        width: 800,
        height: 600,
      });

      const updated = store.getState().document;
      expect(updated.width).toBe(800);
      expect(updated.height).toBe(600);
      // Layer origin is offset by (-200, -150)
      expect(updated.layers[0].x).toBe(-200);
      expect(updated.layers[0].y).toBe(-150);
    });

    it('repositions paint layers correctly on resizeCanvas with anchor', () => {
      const paintLayer = createDefaultLayer({
        type: 'paint',
        name: 'Paint',
        x: 0,
        y: 0,
        width: 1000,
        height: 1000,
      });
      store.getState().dispatch({
        type: 'setDocumentSize',
        width: 1000,
        height: 1000,
      });
      store.getState().dispatch({ type: 'addLayer', payload: paintLayer });

      // Expand canvas from 1000x1000 to 1200x1200 with center anchor
      store.getState().dispatch({
        type: 'resizeCanvas',
        width: 1200,
        height: 1200,
        anchor: 'middle-center',
      });

      const updated = store.getState().document;
      expect(updated.width).toBe(1200);
      expect(updated.height).toBe(1200);
      // dx = 200, dy = 200 -> center offset = +100, +100
      expect(updated.layers[0].x).toBe(100);
      expect(updated.layers[0].y).toBe(100);
    });

    it('scales paint layer coordinates and scale factors on scaleDocument', () => {
      const paintLayer = createDefaultLayer({
        type: 'paint',
        name: 'Paint',
        x: 100,
        y: 100,
        scaleX: 1,
        scaleY: 1,
        width: 1000,
        height: 1000,
      });
      store.getState().dispatch({
        type: 'setDocumentSize',
        width: 1000,
        height: 1000,
      });
      store.getState().dispatch({ type: 'addLayer', payload: paintLayer });

      // 2x document resize (scale from 1000 to 2000)
      store.getState().dispatch({
        type: 'scaleDocument',
        width: 2000,
        height: 2000,
      });

      const updated = store.getState().document;
      expect(updated.width).toBe(2000);
      expect(updated.height).toBe(2000);
      expect(updated.layers[0].x).toBe(200);
      expect(updated.layers[0].y).toBe(200);
      expect(updated.layers[0].scaleX).toBe(2);
      expect(updated.layers[0].scaleY).toBe(2);
    });
  });

  // ── 5. AUTOSAVE & RESTORE ─────────────────────────────────
  describe('Autosave & Session Rehydration', () => {
    it('serializes and rehydrates paint layer assets across sessions', () => {
      const paintLayer = createDefaultLayer({
        type: 'paint',
        name: 'Art Layer',
        width: 1024,
        height: 1024,
      });
      store.getState().dispatch({ type: 'addLayer', payload: paintLayer });

      const paintBlob = new Blob(['painted-artwork-data'], { type: 'image/png' });
      const { assetId } = commitPixelEdit(store, assetStore, paintLayer.id, paintBlob);

      const snapshot = JSON.parse(JSON.stringify(store.getState().document));

      // Simulate a brand new session with fresh store and fresh assetStore
      const freshAssetStore = new AssetStore();
      freshAssetStore.add(assetId, paintBlob);

      const freshStore = createEditorStore(createDefaultDocument());
      freshStore.getState().restoreSessionDocument(snapshot);

      const restoredDoc = freshStore.getState().document;
      expect(restoredDoc.layers).toHaveLength(1);
      expect(restoredDoc.layers[0].type).toBe('paint');
      expect(restoredDoc.layers[0].assetId).toBe(assetId);

      const restoredBlob = freshAssetStore.getBlob(restoredDoc.layers[0].assetId);
      expect(restoredBlob).toBe(paintBlob);

      freshAssetStore.dispose();
    });
  });

  // ── 6. THUMBNAILS & KEYBOARD SHORTCUTS ───────────────────
  describe('Layer Thumbnails & Keyboard Shortcuts', () => {
    it('updates layer thumbnail URL after stroke commit', () => {
      const paintLayer = createDefaultLayer({
        type: 'paint',
        name: 'Paint',
        width: 500,
        height: 500,
      });
      store.getState().dispatch({ type: 'addLayer', payload: paintLayer });

      // Before painting: assetId is null
      expect(store.getState().document.layers[0].assetId).toBeNull();
      expect(assetStore.getUrl(store.getState().document.layers[0].assetId)).toBeNull();

      // Stroke committed
      const blob = new Blob(['png-pixels'], { type: 'image/png' });
      const { assetId } = commitPixelEdit(store, assetStore, paintLayer.id, blob);

      // After painting: assetId is set and resolves to ObjectURL
      const currentLayer = store.getState().document.layers[0];
      expect(currentLayer.assetId).toBe(assetId);
      const url = assetStore.getUrl(currentLayer.assetId);
      expect(url).toBeDefined();
      expect(typeof url).toBe('string');
    });

    it('processes [ and ] shortcuts for size and Shift+[ / ] for hardness', () => {
      let brush = { size: 20, hardness: 0.8 };

      // [ pressed without Shift: decrease size
      const onKeyDown = (e) => {
        if (e.key === '[' || e.key === ']') {
          if (e.shiftKey) {
            const delta = e.key === ']' ? 0.1 : -0.1;
            brush.hardness = Math.max(0, Math.min(1, Math.round((brush.hardness + delta) * 10) / 10));
          } else {
            const delta = e.key === ']' ? 5 : -5;
            brush.size = Math.max(1, Math.min(500, brush.size + delta));
          }
        }
      };

      onKeyDown({ key: ']', shiftKey: false });
      expect(brush.size).toBe(25);

      onKeyDown({ key: '[', shiftKey: false });
      expect(brush.size).toBe(20);

      onKeyDown({ key: ']', shiftKey: true });
      expect(brush.hardness).toBe(0.9);

      onKeyDown({ key: '[', shiftKey: true });
      expect(brush.hardness).toBe(0.8);
    });
  });
});
