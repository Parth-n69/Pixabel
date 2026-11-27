import { describe, it, expect, beforeEach } from 'vitest';
import { createEditorStore } from '../document/store.js';
import { createDefaultDocument, createDefaultLayer } from '../document/schema.js';
import {
  computeMagicWandMask,
  computeColorRangeMask,
  growMask,
  shrinkMask,
  smoothMask,
  featherMask,
  refineSelectionMask,
} from '../engine/magicWandEngine.js';
import { runMagicWandAsync, runColorRangeAsync } from '../engine/magicWandClient.js';
import {
  applySelectionOp,
  createSelectionFromMask,
  rasterizeRectMask,
} from '../engine/selectionEngine.js';

function makeSyntheticRgba(width, height, fill = [0, 0, 0, 255]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = fill[0];
    data[i * 4 + 1] = fill[1];
    data[i * 4 + 2] = fill[2];
    data[i * 4 + 3] = fill[3];
  }
  return {
    data,
    setPixel(x, y, rgba) {
      const idx = (y * width + x) * 4;
      data[idx] = rgba[0];
      data[idx + 1] = rgba[1];
      data[idx + 2] = rgba[2];
      data[idx + 3] = rgba[3];
    },
    fillRect(rx, ry, rw, rh, rgba) {
      for (let y = ry; y < ry + rh; y++) {
        for (let x = rx; x < rx + rw; x++) {
          this.setPixel(x, y, rgba);
        }
      }
    },
  };
}

describe('Part 9: Magic Wand and Selection Refinement', () => {
  describe('Magic Wand Tolerance & Contiguous vs Global', () => {
    it('respects tolerance on synthetic color gradients/patches', () => {
      const W = 10;
      const H = 10;
      const img = makeSyntheticRgba(W, H, [100, 100, 100, 255]);
      // Slightly different patch (distance ~ 35)
      img.fillRect(5, 0, 5, 10, [120, 120, 120, 255]);

      // Low tolerance (0): selects only exact [100,100,100] left half
      const lowMask = computeMagicWandMask(img.data, W, H, 2, 5, {
        tolerance: 0,
        contiguous: true,
        antiAlias: false,
      });
      expect(lowMask[5 * W + 2]).toBe(255);
      expect(lowMask[5 * W + 7]).toBe(0);

      // Higher tolerance (15 -> threshold 76.5): includes [120,120,120] right half
      const highMask = computeMagicWandMask(img.data, W, H, 2, 5, {
        tolerance: 15,
        contiguous: true,
        antiAlias: false,
      });
      expect(highMask[5 * W + 2]).toBe(255);
      expect(highMask[5 * W + 7]).toBe(255);
    });

    it('separates contiguous scanline flood fill from non-contiguous global match', () => {
      const W = 12;
      const H = 12;
      // Background black
      const img = makeSyntheticRgba(W, H, [0, 0, 0, 255]);
      // Island A (red) on left
      img.fillRect(1, 1, 3, 10, [255, 0, 0, 255]);
      // Island B (red) on right, separated by black barrier
      img.fillRect(8, 1, 3, 10, [255, 0, 0, 255]);

      // Contiguous from (2, 5) selects ONLY Island A
      const contigMask = computeMagicWandMask(img.data, W, H, 2, 5, {
        tolerance: 5,
        contiguous: true,
        antiAlias: false,
      });
      expect(contigMask[5 * W + 2]).toBe(255); // Island A
      expect(contigMask[5 * W + 9]).toBe(0); // Island B untouched

      // Non-contiguous global from (2, 5) selects BOTH Island A and Island B
      const globalMask = computeMagicWandMask(img.data, W, H, 2, 5, {
        tolerance: 5,
        contiguous: false,
        antiAlias: false,
      });
      expect(globalMask[5 * W + 2]).toBe(255); // Island A
      expect(globalMask[5 * W + 9]).toBe(255); // Island B
      expect(globalMask[5 * W + 5]).toBe(0); // Barrier untouched
    });

    it('computeColorRangeMask selects matching color globally', () => {
      const W = 10;
      const H = 10;
      const img = makeSyntheticRgba(W, H, [0, 0, 0, 255]);
      img.setPixel(1, 1, [0, 255, 0, 255]);
      img.setPixel(8, 8, [0, 255, 0, 255]);

      const mask = computeColorRangeMask(img.data, W, H, { r: 0, g: 255, b: 0, a: 1 }, 5);
      expect(mask[1 * W + 1]).toBe(255);
      expect(mask[8 * W + 8]).toBe(255);
      expect(mask[5 * W + 5]).toBe(0);
    });

    it('runs async wand & color range helpers cleanly', async () => {
      const W = 8;
      const H = 8;
      const img = makeSyntheticRgba(W, H, [50, 100, 150, 255]);
      const wandMask = await runMagicWandAsync(img.data, W, H, 4, 4, { tolerance: 10 });
      expect(wandMask[4 * W + 4]).toBe(255);

      const crMask = await runColorRangeAsync(img.data, W, H, { r: 50, g: 100, b: 150, a: 1 }, 10);
      expect(crMask[0]).toBe(255);
    });
  });

  describe('Modify & Refine Edge (Grow, Shrink, Smooth, Feather)', () => {
    it('grows a selection mask outward by radius pixels', () => {
      const W = 20;
      const H = 20;
      const base = rasterizeRectMask(W, H, { x: 8, y: 8, width: 4, height: 4 });
      const grown = growMask(base, W, H, 2);
      const sel = createSelectionFromMask(grown, W, H);

      expect(sel.bounds).toEqual({ x: 6, y: 6, width: 8, height: 8 });
      expect(grown[6 * W + 8]).toBe(255);
      expect(grown[5 * W + 8]).toBe(0);
    });

    it('shrinks a selection mask inward by radius pixels', () => {
      const W = 20;
      const H = 20;
      const base = rasterizeRectMask(W, H, { x: 6, y: 6, width: 8, height: 8 });
      const shrunk = shrinkMask(base, W, H, 2);
      const sel = createSelectionFromMask(shrunk, W, H);

      expect(sel.bounds).toEqual({ x: 8, y: 8, width: 4, height: 4 });
      expect(shrunk[9 * W + 9]).toBe(255);
      expect(shrunk[6 * W + 6]).toBe(0);
    });

    it('feathers a selection mask producing soft gradient edges', () => {
      const W = 20;
      const H = 20;
      const base = rasterizeRectMask(W, H, { x: 6, y: 6, width: 8, height: 8 });
      const feathered = featherMask(base, W, H, 3);

      // Center stays bright
      expect(feathered[10 * W + 10]).toBeGreaterThan(200);
      // Edge has soft intermediate values
      const edgeVal = feathered[6 * W + 5];
      expect(edgeVal).toBeGreaterThan(0);
      expect(edgeVal).toBeLessThan(255);
    });

    it('smoothMask and refineSelectionMask produce valid refined selection', () => {
      const W = 24;
      const H = 24;
      const base = rasterizeRectMask(W, H, { x: 6, y: 6, width: 12, height: 12 });
      const smoothed = smoothMask(base, W, H, 2);
      expect(smoothed[12 * W + 12]).toBe(255);

      const sel = createSelectionFromMask(base, W, H);
      const refined = refineSelectionMask(sel, { smooth: 2, shiftEdge: 1, feather: 2 });
      expect(refined).not.toBeNull();
      expect(refined.bounds.width).toBeGreaterThan(12);
    });
  });

  describe('Store Undo Integration for Wand & Refine', () => {
    let store;

    beforeEach(() => {
      const layer = createDefaultLayer({ type: 'image', name: 'Photo', assetId: 'a1' });
      const doc = createDefaultDocument({ width: 20, height: 20, layers: [layer] });
      store = createEditorStore(doc);
    });

    it('undoes wand selection and refine edge each in one step', () => {
      const img = makeSyntheticRgba(20, 20, [0, 0, 0, 255]);
      img.fillRect(5, 5, 10, 10, [255, 255, 255, 255]);

      const mask = computeMagicWandMask(img.data, 20, 20, 8, 8, { tolerance: 10 });
      const sel1 = applySelectionOp(null, mask, 'replace', 20, 20);
      store.getState().setSelection(sel1);
      expect(store.getState().selection.bounds).toEqual({ x: 5, y: 5, width: 10, height: 10 });

      const refined = refineSelectionMask(sel1, { smooth: 0, shiftEdge: 2, feather: 0 });
      store.getState().setSelection(refined);
      expect(store.getState().selection.bounds).toEqual({ x: 3, y: 3, width: 14, height: 14 });

      // Undo refine -> back to sel1
      store.getState().undo();
      expect(store.getState().selection).toBe(sel1);

      // Undo wand -> back to null
      store.getState().undo();
      expect(store.getState().selection).toBeNull();
    });
  });
});
