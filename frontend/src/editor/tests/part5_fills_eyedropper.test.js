import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createEditorStore, commitPixelEdit } from '../document/store.js';
import { createDefaultLayer, createDefaultDocument } from '../document/schema.js';
import { AssetStore } from '../engine/assetStore.js';
import {
  getRecentColors,
  addRecentColor,
  subscribeRecentColors,
  RECENT_COLORS_KEY,
} from '../engine/colorManager.js';
import {
  isGradient,
  createDefaultLinearGradient,
  createDefaultRadialGradient,
  normalizeGradient,
  gradientToCss,
  createFabricGradient,
  create2DGradient,
  GRADIENT_PRESETS,
} from '../engine/gradients.js';
import { floodFill } from '../engine/floodFill.js';
import { drawFillLayerToCtx, drawLayerToCtx } from '../engine/imageLoader.js';
import { createFabricShape, drawShapeLayerToCtx } from '../engine/shapes.js';

// Helper to create a mock canvas context backed by a real Uint8ClampedArray
function createMockCanvas(width, height, initialRgba = [0, 0, 0, 0]) {
  const buffer = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    buffer[i * 4] = initialRgba[0];
    buffer[i * 4 + 1] = initialRgba[1];
    buffer[i * 4 + 2] = initialRgba[2];
    buffer[i * 4 + 3] = initialRgba[3];
  }

  const canvas = { width, height };
  const ctx = {
    canvas,
    getImageData: (x, y, w, h) => {
      const out = new Uint8ClampedArray(w * h * 4);
      for (let row = 0; row < h; row++) {
        for (let col = 0; col < w; col++) {
          const srcIdx = ((y + row) * width + (x + col)) * 4;
          const dstIdx = (row * w + col) * 4;
          out[dstIdx] = buffer[srcIdx];
          out[dstIdx + 1] = buffer[srcIdx + 1];
          out[dstIdx + 2] = buffer[srcIdx + 2];
          out[dstIdx + 3] = buffer[srcIdx + 3];
        }
      }
      return {
        width: w,
        height: h,
        data: out,
      };
    },
    putImageData: (imgData, dx = 0, dy = 0) => {
      const srcW = imgData.width || width;
      const srcH = imgData.height || height;
      for (let row = 0; row < srcH; row++) {
        for (let col = 0; col < srcW; col++) {
          const dstIdx = ((dy + row) * width + (dx + col)) * 4;
          const srcIdx = (row * srcW + col) * 4;
          buffer[dstIdx] = imgData.data[srcIdx];
          buffer[dstIdx + 1] = imgData.data[srcIdx + 1];
          buffer[dstIdx + 2] = imgData.data[srcIdx + 2];
          buffer[dstIdx + 3] = imgData.data[srcIdx + 3];
        }
      }
    },
    getPixel: (x, y) => {
      const idx = (y * width + x) * 4;
      return [buffer[idx], buffer[idx + 1], buffer[idx + 2], buffer[idx + 3]];
    },
    setPixel: (x, y, rgba) => {
      const idx = (y * width + x) * 4;
      buffer[idx] = rgba[0];
      buffer[idx + 1] = rgba[1];
      buffer[idx + 2] = rgba[2];
      buffer[idx + 3] = rgba[3];
    },
  };
  canvas.getContext = () => ctx;
  return { canvas, ctx };
}

describe('Part 5: Fill Layers, Gradients, and Eyedropper', () => {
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
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(RECENT_COLORS_KEY);
    }
  });

  afterEach(() => {
    assetStore.dispose();
  });

  // ── 1. RECENT COLORS & COLOR MANAGER ────────────────────────
  describe('Shared Color Management (colorManager.js)', () => {
    it('returns default recent colors when storage is empty', () => {
      const colors = getRecentColors();
      expect(Array.isArray(colors)).toBe(true);
      expect(colors.length).toBeGreaterThanOrEqual(6);
      expect(colors).toContain('#D4AF37');
    });

    it('adds new color to index 0 and persists in uppercase', () => {
      const updated = addRecentColor('#ff5733');
      expect(updated[0]).toBe('#FF5733');
      expect(getRecentColors()[0]).toBe('#FF5733');
    });

    it('deduplicates existing colors and moves them to top', () => {
      addRecentColor('#112233');
      addRecentColor('#445566');
      const updated = addRecentColor('#112233');
      expect(updated[0]).toBe('#112233');
      expect(updated.filter((c) => c === '#112233')).toHaveLength(1);
    });

    it('caps the recent colors list at 12 items', () => {
      for (let i = 0; i < 20; i++) {
        addRecentColor(`#${i.toString(16).padStart(6, '0')}`);
      }
      const colors = getRecentColors();
      expect(colors.length).toBe(12);
    });

    it('ignores invalid, transparent, or none values', () => {
      const initialLen = getRecentColors().length;
      addRecentColor('transparent');
      addRecentColor('none');
      addRecentColor('');
      addRecentColor(null);
      expect(getRecentColors().length).toBe(initialLen);
    });

    it('notifies subscribers when a color is added', () => {
      const spy = vi.fn();
      const unsub = subscribeRecentColors(spy);
      addRecentColor('#00FFCC');
      expect(spy).toHaveBeenCalledWith(expect.arrayContaining(['#00FFCC']));
      unsub();
      addRecentColor('#AABBCC');
      expect(spy).toHaveBeenCalledTimes(1);
    });
  });

  // ── 2. GRADIENTS ENGINE ──────────────────────────────────────
  describe('Gradients Engine (gradients.js)', () => {
    it('accurately identifies gradient objects with isGradient', () => {
      expect(isGradient(null)).toBe(false);
      expect(isGradient('#ff0000')).toBe(false);
      expect(isGradient({ type: 'linear' })).toBe(false);
      expect(isGradient({ type: 'linear', colorStops: [] })).toBe(false);
      expect(isGradient({ type: 'linear', colorStops: [{ offset: 0, color: '#fff' }] })).toBe(false);

      expect(
        isGradient({
          type: 'linear',
          colorStops: [
            { offset: 0, color: '#000' },
            { offset: 1, color: '#fff' },
          ],
        })
      ).toBe(true);

      expect(
        isGradient({
          type: 'radial',
          colorStops: [
            { offset: 0, color: '#000' },
            { offset: 1, color: '#fff' },
          ],
        })
      ).toBe(true);
    });

    it('creates default linear and radial gradients with 2 color stops', () => {
      const lin = createDefaultLinearGradient();
      expect(lin.type).toBe('linear');
      expect(lin.angle).toBe(90);
      expect(lin.colorStops).toHaveLength(2);

      const rad = createDefaultRadialGradient();
      expect(rad.type).toBe('radial');
      expect(rad.colorStops).toHaveLength(2);
    });

    it('normalizes gradient stops: clamps to 2–5 stops, sorts by offset, and clamps angle', () => {
      const unnormalized = {
        type: 'linear',
        angle: 450, // 450 % 360 = 90
        colorStops: [
          { offset: 1.5, color: '#111' }, // clamped to 1
          { offset: 0.8, color: '#222' },
          { offset: -0.2, color: '#000' }, // clamped to 0
          { offset: 0.4, color: '#333' },
          { offset: 0.6, color: '#444' },
          { offset: 0.9, color: '#555' }, // 6th stop dropped (max 5)
        ],
      };

      const norm = normalizeGradient(unnormalized);
      expect(norm.angle).toBe(90);
      expect(norm.colorStops.length).toBe(5);
      // Sorted in ascending order of offset
      for (let i = 0; i < norm.colorStops.length - 1; i++) {
        expect(norm.colorStops[i].offset).toBeLessThanOrEqual(norm.colorStops[i + 1].offset);
      }
      expect(norm.colorStops[0].offset).toBe(0);
      expect(norm.colorStops[norm.colorStops.length - 1].offset).toBe(0.9);
    });

    it('converts gradients to valid CSS strings for live UI preview', () => {
      const lin = {
        type: 'linear',
        angle: 45,
        colorStops: [
          { offset: 0, color: '#D4AF37' },
          { offset: 1, color: '#1A1A1E' },
        ],
      };
      const cssLin = gradientToCss(lin);
      expect(cssLin).toContain('linear-gradient(45deg');
      expect(cssLin).toContain('#D4AF37 0%');
      expect(cssLin).toContain('#1A1A1E 100%');

      const rad = {
        type: 'radial',
        colorStops: [
          { offset: 0, color: '#FFFFFF' },
          { offset: 1, color: '#000000' },
        ],
      };
      const cssRad = gradientToCss(rad);
      expect(cssRad).toContain('radial-gradient(circle');
      expect(cssRad).toContain('#FFFFFF 0%');
      expect(cssRad).toContain('#000000 100%');
    });

    it('creates Fabric.js Gradient instances with geometric vectors', () => {
      const lin = {
        type: 'linear',
        angle: 90,
        colorStops: [
          { offset: 0, color: '#FFF' },
          { offset: 1, color: '#000' },
        ],
      };
      const fGrad = createFabricGradient(lin, 200, 100);
      expect(fGrad.type).toBe('linear');
      expect(fGrad.coords).toBeDefined();
      expect(fGrad.colorStops).toHaveLength(2);

      const rad = {
        type: 'radial',
        colorStops: [
          { offset: 0, color: '#FFF' },
          { offset: 1, color: '#000' },
        ],
      };
      const fRad = createFabricGradient(rad, 200, 200);
      expect(fRad.type).toBe('radial');
      expect(fRad.coords.r2).toBe(100);
    });

    it('creates HTML5 Canvas 2D gradients for context rendering and export', () => {
      const addColorStopMock = vi.fn();
      const mockCtx = {
        createLinearGradient: vi.fn(() => ({ addColorStop: addColorStopMock })),
        createRadialGradient: vi.fn(() => ({ addColorStop: addColorStopMock })),
      };

      const lin = createDefaultLinearGradient();
      create2DGradient(mockCtx, lin, 400, 300);
      expect(mockCtx.createLinearGradient).toHaveBeenCalled();
      expect(addColorStopMock).toHaveBeenCalledTimes(2);

      const rad = createDefaultRadialGradient();
      create2DGradient(mockCtx, rad, 400, 300);
      expect(mockCtx.createRadialGradient).toHaveBeenCalled();
    });

    it('verifies all curated presets are valid gradients', () => {
      expect(GRADIENT_PRESETS.length).toBeGreaterThanOrEqual(6);
      for (const preset of GRADIENT_PRESETS) {
        expect(preset.name).toBeDefined();
        expect(isGradient(preset.gradient)).toBe(true);
        expect(preset.gradient.colorStops.length).toBeGreaterThanOrEqual(2);
        expect(preset.gradient.colorStops.length).toBeLessThanOrEqual(5);
      }
    });
  });

  // ── 3. FLOOD FILL / PAINT BUCKET ALGORITHM ──────────────────
  describe('Flood Fill Engine (floodFill.js)', () => {
    it('performs contiguous 4-connected flood fill bounded by edges and barriers', () => {
      // 10x10 canvas initialized to white (255, 255, 255, 255)
      const { ctx } = createMockCanvas(10, 10, [255, 255, 255, 255]);

      // Draw a vertical black wall down column 5 (x = 5)
      for (let y = 0; y < 10; y++) {
        ctx.setPixel(5, y, [0, 0, 0, 255]);
      }

      // Flood fill at (2, 2) with red '#FF0000'
      const result = floodFill(ctx, 2, 2, '#FF0000', { tolerance: 10, contiguous: true });

      expect(result).not.toBeNull();
      expect(result.pixelsChanged).toBe(50); // Left half 5 cols x 10 rows = 50 pixels

      // Verify pixel on left is red
      const leftPixel = ctx.getPixel(2, 2);
      expect(leftPixel[0]).toBe(255);
      expect(leftPixel[1]).toBe(0);
      expect(leftPixel[2]).toBe(0);

      // Verify wall remains black
      const wallPixel = ctx.getPixel(5, 5);
      expect(wallPixel[0]).toBe(0);

      // Verify right side remained white (unfilled due to wall barrier)
      const rightPixel = ctx.getPixel(7, 5);
      expect(rightPixel[0]).toBe(255);
      expect(rightPixel[1]).toBe(255);
      expect(rightPixel[2]).toBe(255);
    });

    it('performs non-contiguous global replacement across barriers when contiguous is false', () => {
      const { ctx } = createMockCanvas(10, 10, [255, 255, 255, 255]);

      // Draw a vertical black wall down column 5
      for (let y = 0; y < 10; y++) {
        ctx.setPixel(5, y, [0, 0, 0, 255]);
      }

      // Non-contiguous fill: replaces all matching pixels everywhere
      const result = floodFill(ctx, 2, 2, '#0000FF', { tolerance: 10, contiguous: false });

      expect(result.pixelsChanged).toBe(90); // All 90 non-wall white pixels replaced

      // Both sides are now blue
      expect(ctx.getPixel(2, 2)[2]).toBe(255);
      expect(ctx.getPixel(7, 5)[2]).toBe(255);
      // Wall remains black
      expect(ctx.getPixel(5, 5)[0]).toBe(0);
    });

    it('respects color tolerance threshold', () => {
      const { ctx } = createMockCanvas(6, 6, [100, 100, 100, 255]);

      // Slightly lighter pixel (110, 110, 110)
      ctx.setPixel(1, 1, [110, 110, 110, 255]);
      // Much lighter pixel (200, 200, 200)
      ctx.setPixel(2, 2, [200, 200, 200, 255]);

      // Low tolerance: doesn't fill the 200,200,200 pixel
      floodFill(ctx, 0, 0, '#00FF00', { tolerance: 5, contiguous: false });
      expect(ctx.getPixel(2, 2)[0]).toBe(200); // unreached
      expect(ctx.getPixel(0, 0)[1]).toBe(255); // filled green
    });

    it('returns 0 pixelsChanged when fill color matches start color', () => {
      const { ctx } = createMockCanvas(4, 4, [255, 255, 255, 255]);
      const result = floodFill(ctx, 0, 0, '#FFFFFF');
      expect(result.pixelsChanged).toBe(0);
    });

    it('safely handles out of bounds click coordinates', () => {
      const { ctx } = createMockCanvas(4, 4, [0, 0, 0, 0]);
      expect(floodFill(ctx, -1, 2, '#FFF')).toBeNull();
      expect(floodFill(ctx, 5, 2, '#FFF')).toBeNull();
      expect(floodFill(ctx, 2, -1, '#FFF')).toBeNull();
      expect(floodFill(ctx, 2, 5, '#FFF')).toBeNull();
    });

    it('tracks the exact bounding dirty rectangle of modified pixels', () => {
      const { ctx } = createMockCanvas(20, 20, [0, 0, 0, 0]);
      // Small 3x3 square at x: [5..7], y: [10..12]
      for (let y = 10; y <= 12; y++) {
        for (let x = 5; x <= 7; x++) {
          ctx.setPixel(x, y, [50, 50, 50, 255]);
        }
      }

      const result = floodFill(ctx, 6, 11, '#FFCC00', { tolerance: 10, contiguous: true });
      expect(result.minX).toBe(5);
      expect(result.maxX).toBe(7);
      expect(result.minY).toBe(10);
      expect(result.maxY).toBe(12);
      expect(result.pixelsChanged).toBe(9);
    });
  });

  // ── 4. PAINT BUCKET HISTORY & PIXEL RULE ────────────────────
  describe('Paint Bucket History & Undo Rule', () => {
    it('creates ONE undo step via commitPixelEdit on paint layer', () => {
      const paintLayer = createDefaultLayer({
        type: 'paint',
        name: 'Paint 1',
        width: 800,
        height: 600,
      });

      store.getState().dispatch({ type: 'addLayer', payload: paintLayer });
      store.getState().setSelectedLayerId(paintLayer.id);

      // Baseline state
      const initialAsset = paintLayer.assetId;
      const initialUndoLen = store.getState()._undoStack.length;

      // Simulate bucket fill committing new blob asset
      const filledBlob = new Blob(['filled-pixels-data'], { type: 'image/png' });
      const { assetId: newAssetId } = commitPixelEdit(
        store,
        assetStore,
        paintLayer.id,
        filledBlob
      );

      expect(newAssetId).toBeDefined();
      expect(newAssetId).not.toBe(initialAsset);
      expect(store.getState()._undoStack.length).toBe(initialUndoLen + 1);

      // Undo restores the original assetId
      store.getState().undo();
      const restoredLayer = store.getState().document.layers.find((l) => l.id === paintLayer.id);
      expect(restoredLayer.assetId).toBe(initialAsset);

      // Redo restores the filled assetId
      store.getState().redo();
      const redoneLayer = store.getState().document.layers.find((l) => l.id === paintLayer.id);
      expect(redoneLayer.assetId).toBe(newAssetId);
    });
  });

  // ── 5. FILL LAYERS ──────────────────────────────────────────
  describe('Fill Layers (Background Maker)', () => {
    it('creates a fill layer with document dimensions by default', () => {
      const doc = store.getState().document;
      const fillLayer = createDefaultLayer({
        type: 'fill',
        name: 'Background Fill',
        width: doc.width,
        height: doc.height,
        fill: createDefaultLinearGradient(),
      });

      expect(fillLayer.type).toBe('fill');
      expect(fillLayer.x).toBe(0);
      expect(fillLayer.y).toBe(0);
      expect(fillLayer.width).toBe(1920);
      expect(fillLayer.height).toBe(1080);
      expect(isGradient(fillLayer.fill)).toBe(true);
    });

    it('can be reordered and moved like any standard layer', () => {
      const fillLayer = createDefaultLayer({
        type: 'fill',
        name: 'Background',
        fill: '#1A1A1E',
      });
      const textLayer = createDefaultLayer({
        type: 'text',
        name: 'Title',
        text: 'Hello',
      });

      store.getState().dispatch({ type: 'addLayer', payload: fillLayer });
      store.getState().dispatch({ type: 'addLayer', payload: textLayer });

      expect(store.getState().document.layers[0].id).toBe(fillLayer.id);
      expect(store.getState().document.layers[1].id).toBe(textLayer.id);

      // Move fill layer to index 1 (above text)
      store.getState().dispatch({
        type: 'reorderLayer',
        layerId: fillLayer.id,
        toIndex: 1,
      });

      expect(store.getState().document.layers[0].id).toBe(textLayer.id);
      expect(store.getState().document.layers[1].id).toBe(fillLayer.id);
    });

    it('renders fill layer to 2D context during export via drawFillLayerToCtx', () => {
      const fillRectMock = vi.fn();
      const mockCtx = {
        save: vi.fn(),
        restore: vi.fn(),
        translate: vi.fn(),
        rotate: vi.fn(),
        scale: vi.fn(),
        fillRect: fillRectMock,
        createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      };

      const fillLayer = createDefaultLayer({
        type: 'fill',
        width: 800,
        height: 600,
        fill: '#FF5500',
        opacity: 0.9,
      });

      drawFillLayerToCtx(mockCtx, fillLayer);

      expect(mockCtx.save).toHaveBeenCalled();
      expect(mockCtx.restore).toHaveBeenCalled();
      expect(mockCtx.globalAlpha).toBe(0.9);
      expect(mockCtx.fillStyle).toBe('#FF5500');
      expect(fillRectMock).toHaveBeenCalledWith(0, 0, 800, 600);
    });

    it('drawLayerToCtx delegates fill layer rendering', async () => {
      const fillRectMock = vi.fn();
      const mockCtx = {
        save: vi.fn(),
        restore: vi.fn(),
        translate: vi.fn(),
        scale: vi.fn(),
        fillRect: fillRectMock,
      };

      const fillLayer = createDefaultLayer({
        type: 'fill',
        width: 1000,
        height: 500,
        fill: '#3B82F6',
      });

      await drawLayerToCtx(mockCtx, fillLayer, assetStore);
      expect(fillRectMock).toHaveBeenCalledWith(0, 0, 1000, 500);
    });
  });

  // ── 6. SHAPE GRADIENT FILLS ─────────────────────────────────
  describe('Shape Gradient Fills', () => {
    it('creates Fabric shape object with gradient fill', () => {
      const shapeLayer = createDefaultLayer({
        type: 'shape',
        shape: 'rectangle',
        width: 300,
        height: 200,
        fill: createDefaultLinearGradient(),
      });

      const fabricObj = createFabricShape(shapeLayer);
      expect(fabricObj).toBeDefined();
      expect(fabricObj.fill).toBeDefined();
      expect(fabricObj.fill.type).toBe('linear');
    });

    it('renders shape gradient fill to 2D canvas context', () => {
      const fillMock = vi.fn();
      const mockCtx = {
        save: vi.fn(),
        restore: vi.fn(),
        translate: vi.fn(),
        scale: vi.fn(),
        beginPath: vi.fn(),
        roundRect: vi.fn(),
        rect: vi.fn(),
        fill: fillMock,
        stroke: vi.fn(),
        createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      };

      const shapeLayer = createDefaultLayer({
        type: 'shape',
        shape: 'rectangle',
        width: 200,
        height: 100,
        fill: createDefaultLinearGradient(),
      });

      drawShapeLayerToCtx(mockCtx, shapeLayer);
      expect(mockCtx.createLinearGradient).toHaveBeenCalled();
      expect(fillMock).toHaveBeenCalled();
    });
  });

  // ── 7. EYEDROPPER COLOR SAMPLING ────────────────────────────
  describe('Eyedropper Sampling', () => {
    it('samples composited RGB pixel and formats as hex color', () => {
      const { ctx } = createMockCanvas(10, 10);
      ctx.setPixel(3, 4, [212, 175, 55, 255]); // Champagne Gold #D4AF37

      const pixel = ctx.getImageData(3, 4, 1, 1).data;
      const hex =
        `#${((1 << 24) + (pixel[0] << 16) + (pixel[1] << 8) + pixel[2]).toString(16).slice(1).toUpperCase()}`;

      expect(hex).toBe('#D4AF37');

      // Adding to recent colors
      addRecentColor(hex);
      expect(getRecentColors()[0]).toBe('#D4AF37');
    });

    it('samples semi-transparent pixel and formats as rgba color', () => {
      const { ctx } = createMockCanvas(10, 10);
      ctx.setPixel(2, 2, [59, 130, 246, 128]); // Blue with ~0.5 alpha

      const pixel = ctx.getImageData(2, 2, 1, 1).data;
      const alpha = Math.round((pixel[3] / 255) * 100) / 100;
      const rgba = `rgba(${pixel[0]}, ${pixel[1]}, ${pixel[2]}, ${alpha})`;

      expect(rgba).toBe('rgba(59, 130, 246, 0.5)');

      addRecentColor(rgba);
      expect(getRecentColors()[0]).toBe('rgba(59, 130, 246, 0.5)');
    });
  });
});
