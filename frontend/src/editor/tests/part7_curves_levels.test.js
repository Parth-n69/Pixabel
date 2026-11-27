import { describe, it, expect, beforeEach } from 'vitest';
import { createEditorStore } from '../document/store.js';
import {
  createDefaultDocument,
  createDefaultLayer,
  DEFAULT_LEVELS,
  DEFAULT_CURVES,
} from '../document/schema.js';
import {
  createIdentityLut,
  isIdentityLut,
  computeLevelsLut,
  computeCurveLut,
  compileAdjustmentsLuts,
  computeHistogram,
  computeAdjustedHistogram,
  computeAutoLevels,
  applyLutsToImageData,
} from '../engine/lutEngine.js';
import { CurvesLevelsLutFilter } from '../engine/lutFilter.js';

describe('Part 7: Curves and Levels', () => {
  describe('Identity Curve & LUT', () => {
    it('identity curve changes nothing (lut[i] === i for all 0..255)', () => {
      const lut = computeCurveLut([
        { x: 0, y: 0 },
        { x: 255, y: 255 },
      ]);
      expect(lut).toHaveLength(256);
      expect(isIdentityLut(lut)).toBe(true);
      for (let i = 0; i < 256; i++) {
        expect(lut[i]).toBe(i);
      }
    });

    it('identity curve + default levels leaves ImageData pixels unchanged', () => {
      const luts = compileAdjustmentsLuts({
        levels: DEFAULT_LEVELS,
        curves: DEFAULT_CURVES,
      });
      expect(luts.isIdentity).toBe(true);

      const original = new Uint8ClampedArray([
        10, 20, 30, 255,
        128, 200, 64, 180,
        255, 0, 255, 255,
      ]);
      const imageData = { data: new Uint8ClampedArray(original) };
      applyLutsToImageData(imageData, luts);

      expect(Array.from(imageData.data)).toEqual(Array.from(original));
    });
  });

  describe('Monotone Cubic Spline Curves', () => {
    it('produces a strictly monotone non-decreasing LUT for monotone S-curve points', () => {
      const sCurve = [
        { x: 0, y: 0 },
        { x: 64, y: 30 },
        { x: 128, y: 128 },
        { x: 192, y: 225 },
        { x: 255, y: 255 },
      ];
      const lut = computeCurveLut(sCurve);
      expect(lut).toHaveLength(256);
      expect(lut[0]).toBe(0);
      expect(lut[64]).toBe(30);
      expect(lut[128]).toBe(128);
      expect(lut[192]).toBe(225);
      expect(lut[255]).toBe(255);

      for (let i = 0; i < 255; i++) {
        expect(lut[i]).toBeLessThanOrEqual(lut[i + 1]);
      }
    });

    it('prevents overshoot on flat-to-steep monotone control points', () => {
      const steepMonotone = [
        { x: 0, y: 0 },
        { x: 100, y: 10 },
        { x: 120, y: 245 },
        { x: 255, y: 255 },
      ];
      const lut = computeCurveLut(steepMonotone);
      for (let i = 0; i < 255; i++) {
        expect(lut[i]).toBeLessThanOrEqual(lut[i + 1]);
        expect(lut[i]).toBeGreaterThanOrEqual(0);
        expect(lut[i]).toBeLessThanOrEqual(255);
      }
    });
  });

  describe('Levels Mapping & Auto Levels', () => {
    it('maps black point, gamma, and white point endpoints correctly', () => {
      const lut = computeLevelsLut(40, 1.0, 200);
      // Inputs <= black map to 0
      expect(lut[0]).toBe(0);
      expect(lut[25]).toBe(0);
      expect(lut[40]).toBe(0);

      // Inputs >= white map to 255
      expect(lut[200]).toBe(255);
      expect(lut[220]).toBe(255);
      expect(lut[255]).toBe(255);

      // Midpoint 120 between 40 and 200 -> 0.5 * 255 = 128
      expect(lut[120]).toBe(128);

      // Monotone everywhere
      for (let i = 0; i < 255; i++) {
        expect(lut[i]).toBeLessThanOrEqual(lut[i + 1]);
      }
    });

    it('applies gamma > 1 to brighten midtones and gamma < 1 to darken midtones', () => {
      const brightLut = computeLevelsLut(0, 2.0, 255);
      const darkLut = computeLevelsLut(0, 0.5, 255);
      expect(brightLut[128]).toBeGreaterThan(128);
      expect(darkLut[128]).toBeLessThan(128);
    });

    it('computes Auto Levels endpoints from a narrow-range histogram', () => {
      // Create 1000 pixels all between 50 and 180
      const pixels = new Uint8ClampedArray(1000 * 4);
      for (let i = 0; i < 1000; i++) {
        const v = 50 + (i % 131); // 50..180
        pixels[i * 4] = v;
        pixels[i * 4 + 1] = v;
        pixels[i * 4 + 2] = v;
        pixels[i * 4 + 3] = 255;
      }
      const hist = computeHistogram(pixels);
      const auto = computeAutoLevels(hist, 0.005);
      expect(auto.r.black).toBeGreaterThanOrEqual(50);
      expect(auto.r.black).toBeLessThanOrEqual(55);
      expect(auto.r.white).toBeLessThanOrEqual(180);
      expect(auto.r.white).toBeGreaterThanOrEqual(175);
      expect(auto.r.gamma).toBe(1);
    });
  });

  describe('Custom LUT Filter & Histogram Updates', () => {
    it('CurvesLevelsLutFilter applies 2D LUT per channel and preserves alpha', () => {
      const rLut = computeLevelsLut(50, 1, 200);
      const gLut = createIdentityLut();
      const bLut = computeCurveLut([
        { x: 0, y: 20 },
        { x: 255, y: 235 },
      ]);

      const filter = new CurvesLevelsLutFilter({ rLut, gLut, bLut });
      expect(filter.isNeutralState()).toBe(false);

      const imageData = {
        data: new Uint8ClampedArray([
          50, 100, 0, 123,
          200, 150, 255, 255,
        ]),
      };
      filter.applyTo2d({ imageData });

      expect(imageData.data[0]).toBe(0); // r=50 <= black(50) -> 0
      expect(imageData.data[1]).toBe(100); // g identity
      expect(imageData.data[2]).toBe(20); // b=0 -> 20
      expect(imageData.data[3]).toBe(123); // alpha preserved

      expect(imageData.data[4]).toBe(255); // r=200 >= white(200) -> 255
      expect(imageData.data[5]).toBe(150);
      expect(imageData.data[6]).toBe(235);
      expect(imageData.data[7]).toBe(255);
    });

    it('updates histogram accurately after LUT adjustments and ignores transparent pixels', () => {
      const pixels = new Uint8ClampedArray([
        0, 0, 0, 0, // transparent - ignored
        100, 100, 100, 255,
        100, 100, 100, 255,
      ]);
      const origHist = computeHistogram(pixels);
      expect(origHist.totalPixels).toBe(2);
      expect(origHist.r[0]).toBe(0);
      expect(origHist.r[100]).toBe(2);

      const luts = compileAdjustmentsLuts({
        levels: {
          ...DEFAULT_LEVELS,
          rgb: { black: 50, gamma: 1, white: 150 },
        },
        curves: DEFAULT_CURVES,
      });
      const adjHist = computeAdjustedHistogram(pixels, luts);
      expect(adjHist.totalPixels).toBe(2);
      // 100 is midpoint of [50, 150] -> maps to 128
      expect(adjHist.r[128]).toBe(2);
    });
  });

  describe('Store Undo/Redo Integration', () => {
    let store;

    beforeEach(() => {
      const layer = createDefaultLayer({ type: 'image', name: 'Photo', assetId: 'a1' });
      const doc = createDefaultDocument({ layers: [layer] });
      store = createEditorStore(doc);
    });

    it('coalesces Curves/Levels drag gesture into ONE undo step', () => {
      const layerId = store.getState().document.layers[0].id;
      const undoBefore = store.getState()._undoStack.length;

      store.getState().beginGesture();
      store.getState().dispatch({
        type: 'setAdjustments',
        layerId,
        adjustments: {
          levels: {
            ...DEFAULT_LEVELS,
            rgb: { black: 10, gamma: 1.2, white: 240 },
          },
        },
      });
      store.getState().dispatch({
        type: 'setAdjustments',
        layerId,
        adjustments: {
          levels: {
            ...DEFAULT_LEVELS,
            rgb: { black: 25, gamma: 1.4, white: 220 },
          },
        },
      });
      store.getState().endGesture();

      expect(store.getState()._undoStack.length).toBe(undoBefore + 1);
      expect(store.getState().document.layers[0].adjustments.levels.rgb.black).toBe(25);

      // Undo in one step
      store.getState().undo();
      expect(store.getState().document.layers[0].adjustments.levels.rgb.black).toBe(0);
      expect(store.getState().document.layers[0].adjustments.levels.rgb.white).toBe(255);

      // Redo in one step
      store.getState().redo();
      expect(store.getState().document.layers[0].adjustments.levels.rgb.black).toBe(25);
    });
  });
});
