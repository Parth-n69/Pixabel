import { describe, it, expect, beforeEach } from 'vitest';
import { createEditorStore } from '../document/store.js';
import { createDefaultDocument, createDefaultLayer } from '../document/schema.js';
import { serializeDocument } from '../document/serialize.js';
import {
  selectAllMask,
  invertSelectionMask,
  moveSelectionMask,
  applySelectionOp,
  rasterizeRectMask,
  rasterizeEllipseMask,
  rasterizePolygonMask,
  extractSelectionContourSegments,
  blendMaskedPixels,
  clearSelectionOnCanvas,
  isPointInSelection,
} from '../engine/selectionEngine.js';
import { floodFill } from '../engine/floodFill.js';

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
      return { width: w, height: h, data: out };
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
  };
  canvas.getContext = () => ctx;
  return { canvas, ctx };
}

describe('Part 8: Selection Tools & Mask Operations', () => {
  const W = 20;
  const H = 20;

  describe('Mask Add, Subtract, Intersect, and Invert', () => {
    it('adds two rectangular masks (union)', () => {
      const rectA = rasterizeRectMask(W, H, { x: 2, y: 2, width: 6, height: 6 });
      const selA = applySelectionOp(null, rectA, 'replace', W, H);

      const rectB = rasterizeRectMask(W, H, { x: 10, y: 2, width: 6, height: 6 });
      const selAdded = applySelectionOp(selA, rectB, 'add', W, H);

      expect(selAdded.bounds).toEqual({ x: 2, y: 2, width: 14, height: 6 });
      expect(selAdded.mask[4 * W + 4]).toBe(255); // inside A
      expect(selAdded.mask[4 * W + 12]).toBe(255); // inside B
      expect(selAdded.mask[4 * W + 9]).toBe(0); // gap between A and B
    });

    it('subtracts a mask from an existing selection', () => {
      const rectA = rasterizeRectMask(W, H, { x: 2, y: 2, width: 10, height: 10 });
      const selA = applySelectionOp(null, rectA, 'replace', W, H);

      const rectCut = rasterizeRectMask(W, H, { x: 2, y: 2, width: 5, height: 10 });
      const selSub = applySelectionOp(selA, rectCut, 'subtract', W, H);

      expect(selSub.bounds).toEqual({ x: 7, y: 2, width: 5, height: 10 });
      expect(selSub.mask[5 * W + 4]).toBe(0); // subtracted
      expect(selSub.mask[5 * W + 9]).toBe(255); // remaining
    });

    it('intersects two overlapping masks', () => {
      const rectA = rasterizeRectMask(W, H, { x: 2, y: 2, width: 8, height: 8 });
      const selA = applySelectionOp(null, rectA, 'replace', W, H);

      const rectB = rasterizeRectMask(W, H, { x: 6, y: 6, width: 8, height: 8 });
      const selInt = applySelectionOp(selA, rectB, 'intersect', W, H);

      expect(selInt.bounds).toEqual({ x: 6, y: 6, width: 4, height: 4 });
      expect(selInt.mask[7 * W + 7]).toBe(255);
      expect(selInt.mask[3 * W + 3]).toBe(0);
      expect(selInt.mask[12 * W + 12]).toBe(0);
    });

    it('inverts a selection mask (and Select All when null, Deselect when full)', () => {
      // Inverting null selects all
      const all = invertSelectionMask(null, W, H);
      expect(all.bounds).toEqual({ x: 0, y: 0, width: W, height: H });
      expect(all.mask[0]).toBe(255);

      // Inverting full returns null (empty)
      expect(invertSelectionMask(all, W, H)).toBeNull();

      // Inverting a partial rect
      const rect = rasterizeRectMask(W, H, { x: 5, y: 5, width: 4, height: 4 });
      const sel = applySelectionOp(null, rect, 'replace', W, H);
      const inv = invertSelectionMask(sel, W, H);

      expect(inv.mask[6 * W + 6]).toBe(0);
      expect(inv.mask[0]).toBe(255);
    });
  });

  describe('Rasterizers, Edge Anti-Aliasing, Move & Contours', () => {
    it('rasterizes an ellipse with anti-aliased edges', () => {
      const mask = rasterizeEllipseMask(40, 40, { x: 5, y: 5, width: 30, height: 30 });
      const sel = applySelectionOp(null, mask, 'replace', 40, 40);

      // Center is 255
      expect(sel.mask[20 * 40 + 20]).toBe(255);
      // Corner outside ellipse is 0
      expect(sel.mask[5 * 40 + 5]).toBe(0);
      // Edge has soft anti-aliased values (0 < val < 255)
      let hasSoftEdge = false;
      for (let i = 0; i < sel.mask.length; i++) {
        if (sel.mask[i] > 0 && sel.mask[i] < 255) {
          hasSoftEdge = true;
          break;
        }
      }
      expect(hasSoftEdge).toBe(true);
    });

    it('rasterizes a lasso/polygon with anti-aliased edges', () => {
      const triangle = [
        { x: 10, y: 2 },
        { x: 18, y: 18 },
        { x: 2, y: 18 },
      ];
      const mask = rasterizePolygonMask(W, H, triangle);
      const sel = applySelectionOp(null, mask, 'replace', W, H);

      expect(sel).not.toBeNull();
      expect(sel.mask[14 * W + 10]).toBe(255); // inside triangle
      expect(sel.mask[2 * W + 2]).toBe(0); // outside triangle
    });

    it('moves selection mask and updates bounding box', () => {
      const rect = rasterizeRectMask(W, H, { x: 2, y: 2, width: 4, height: 4 });
      const sel = applySelectionOp(null, rect, 'replace', W, H);
      const moved = moveSelectionMask(sel, 5, 3);

      expect(moved.bounds).toEqual({ x: 7, y: 5, width: 4, height: 4 });
      expect(isPointInSelection(moved, 8, 6)).toBe(true);
      expect(isPointInSelection(moved, 3, 3)).toBe(false);
    });

    it('extracts marching-ants contour segments around selection boundary', () => {
      const rect = rasterizeRectMask(W, H, { x: 4, y: 4, width: 5, height: 5 });
      const sel = applySelectionOp(null, rect, 'replace', W, H);
      const segments = extractSelectionContourSegments(sel);

      // 4 sides * 4 coords = 16 floats for a simple axis-aligned rectangle
      expect(segments.length).toBe(16);
    });
  });

  describe('Selection-Constrained Pixel Editing', () => {
    it('constrains brush/paint edits to the active selection with soft edge blending', () => {
      const preData = new Uint8ClampedArray(4 * 1 * 4); // 4 pixels wide, all transparent
      const rawData = new Uint8ClampedArray([
        255, 0, 0, 255,
        255, 0, 0, 255,
        255, 0, 0, 255,
        255, 0, 0, 255,
      ]);
      const sel = {
        width: 4,
        height: 1,
        mask: new Uint8Array([0, 128, 255, 0]),
        bounds: { x: 1, y: 0, width: 2, height: 1 },
      };

      blendMaskedPixels(preData, rawData, 4, 1, sel, 0, 0);

      // Pixel 0 (outside): untouched (0)
      expect(rawData[3]).toBe(0);
      // Pixel 1 (50% soft edge): ~128
      expect(rawData[7]).toBeGreaterThan(120);
      expect(rawData[7]).toBeLessThan(136);
      // Pixel 2 (inside): 255
      expect(rawData[8]).toBe(255);
      expect(rawData[11]).toBe(255);
      // Pixel 3 (outside): untouched (0)
      expect(rawData[15]).toBe(0);
    });

    it('constrains floodFill to active selection', () => {
      const { ctx } = createMockCanvas(10, 10, [255, 255, 255, 255]);
      const mask = rasterizeRectMask(10, 10, { x: 2, y: 2, width: 4, height: 4 });
      const sel = applySelectionOp(null, mask, 'replace', 10, 10);

      const res = floodFill(ctx, 3, 3, '#FF0000', { tolerance: 10, contiguous: true, selection: sel });
      expect(res.pixelsChanged).toBe(16);

      // Inside selection is red
      expect(ctx.getPixel(3, 3)).toEqual([255, 0, 0, 255]);
      // Outside selection remains white
      expect(ctx.getPixel(0, 0)).toEqual([255, 255, 255, 255]);
      expect(ctx.getPixel(7, 7)).toEqual([255, 255, 255, 255]);
    });

    it('clears only selected pixels via clearSelectionOnCanvas', () => {
      const { canvas, ctx } = createMockCanvas(6, 6, [10, 20, 30, 255]);
      const mask = rasterizeRectMask(6, 6, { x: 1, y: 1, width: 2, height: 2 });
      const sel = applySelectionOp(null, mask, 'replace', 6, 6);

      clearSelectionOnCanvas(canvas, sel);

      expect(ctx.getPixel(1, 1)[3]).toBe(0);
      expect(ctx.getPixel(2, 2)[3]).toBe(0);
      expect(ctx.getPixel(0, 0)[3]).toBe(255);
      expect(ctx.getPixel(4, 4)[3]).toBe(255);
    });
  });

  describe('Store History & Project JSON Exclusion', () => {
    let store;

    beforeEach(() => {
      const layer = createDefaultLayer({ type: 'paint', name: 'Paint 1' });
      const doc = createDefaultDocument({ width: 100, height: 100, layers: [layer] });
      store = createEditorStore(doc);
    });

    it('records selection changes in undo history without saving selection in project JSON', () => {
      const selAll = selectAllMask(100, 100);
      store.getState().setSelection(selAll);

      expect(store.getState().selection).toBe(selAll);
      expect(store.getState().canUndo()).toBe(true);

      // Verify project JSON does NOT contain selection
      const savedJson = serializeDocument(store.getState().document);
      expect(savedJson.selection).toBeUndefined();

      // Invert selection -> second undo step
      const rect = rasterizeRectMask(100, 100, { x: 10, y: 10, width: 20, height: 20 });
      const partial = applySelectionOp(null, rect, 'replace', 100, 100);
      store.getState().setSelection(partial);
      const inverted = invertSelectionMask(partial, 100, 100);
      store.getState().setSelection(inverted);

      expect(store.getState().selection.mask[0]).toBe(255);
      expect(store.getState().selection.mask[15 * 100 + 15]).toBe(0);

      // Undo invert -> back to partial
      store.getState().undo();
      expect(store.getState().selection).toBe(partial);

      // Undo partial -> back to selAll
      store.getState().undo();
      expect(store.getState().selection).toBe(selAll);

      // Undo selAll -> back to null
      store.getState().undo();
      expect(store.getState().selection).toBeNull();

      // Redo restores selAll
      store.getState().redo();
      expect(store.getState().selection).toBe(selAll);
    });
  });
});
