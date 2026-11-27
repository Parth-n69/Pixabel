/**
 * @module lutEngine.js
 * 256-entry per-channel Lookup Table (LUT) engine for Levels, Curves,
 * Monotone Cubic Spline interpolation, Auto Levels, and Histograms.
 */

/**
 * Create an identity 256-entry LUT where lut[i] === i.
 * @returns {Uint8Array}
 */
export function createIdentityLut() {
  const lut = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    lut[i] = i;
  }
  return lut;
}

/**
 * Check whether a 256-entry LUT is an exact identity mapping.
 * @param {Uint8Array} lut
 * @returns {boolean}
 */
export function isIdentityLut(lut) {
  if (!lut || lut.length !== 256) return true;
  for (let i = 0; i < 256; i++) {
    if (lut[i] !== i) return false;
  }
  return true;
}

/**
 * Compute a 256-entry LUT for Levels parameters.
 * Maps [0..black] -> 0, [white..255] -> 255, and applies gamma in between.
 *
 * @param {number} [black=0] - Input black point [0..254]
 * @param {number} [gamma=1] - Midtone gamma [0.1..10]
 * @param {number} [white=255] - Input white point [1..255]
 * @returns {Uint8Array}
 */
export function computeLevelsLut(black = 0, gamma = 1, white = 255) {
  const b = Math.max(0, Math.min(254, Number(black) || 0));
  const w = Math.max(b + 1, Math.min(255, white === undefined || white === null ? 255 : Number(white)));
  const g = Math.max(0.1, Math.min(10, Number(gamma) || 1));

  if (b === 0 && w === 255 && Math.abs(g - 1) < 1e-6) {
    return createIdentityLut();
  }

  const lut = new Uint8Array(256);
  const invGamma = 1 / g;
  const range = w - b;

  for (let i = 0; i < 256; i++) {
    if (i <= b) {
      lut[i] = 0;
    } else if (i >= w) {
      lut[i] = 255;
    } else {
      const t = (i - b) / range;
      const val = Math.round(255 * Math.pow(t, invGamma));
      lut[i] = val < 0 ? 0 : val > 255 ? 255 : val;
    }
  }
  return lut;
}

/**
 * Sort and deduplicate curve control points by x coordinate.
 * @param {Array<{x: number, y: number}>} points
 * @returns {Array<{x: number, y: number}>}
 */
export function normalizeCurvePoints(points) {
  if (!Array.isArray(points) || points.length === 0) {
    return [
      { x: 0, y: 0 },
      { x: 255, y: 255 },
    ];
  }
  const clamped = points.map((p) => ({
    x: Math.max(0, Math.min(255, Number(p.x) || 0)),
    y: Math.max(0, Math.min(255, Number(p.y) || 0)),
  }));
  clamped.sort((a, b) => a.x - b.x);

  const deduped = [];
  for (const pt of clamped) {
    if (deduped.length > 0 && Math.abs(deduped[deduped.length - 1].x - pt.x) < 0.5) {
      deduped[deduped.length - 1] = pt;
    } else {
      deduped.push(pt);
    }
  }
  return deduped;
}

/**
 * Compute Fritsch–Carlson monotone cubic Hermite spline coefficients for control points.
 * @param {Array<{x: number, y: number}>} pts - Sorted, deduplicated points
 */
function buildMonotoneSpline(pts) {
  const n = pts.length;
  const dxs = new Float64Array(n - 1);
  const dys = new Float64Array(n - 1);
  const slopes = new Float64Array(n - 1);

  for (let i = 0; i < n - 1; i++) {
    dxs[i] = pts[i + 1].x - pts[i].x;
    dys[i] = pts[i + 1].y - pts[i].y;
    slopes[i] = dxs[i] > 0 ? dys[i] / dxs[i] : 0;
  }

  const tangents = new Float64Array(n);
  tangents[0] = slopes[0];
  tangents[n - 1] = slopes[n - 2];

  for (let i = 1; i < n - 1; i++) {
    const s0 = slopes[i - 1];
    const s1 = slopes[i];
    if (s0 * s1 <= 0) {
      tangents[i] = 0;
    } else {
      tangents[i] = (s0 + s1) * 0.5;
    }
  }

  // Enforce monotonicity (Fritsch–Carlson)
  for (let i = 0; i < n - 1; i++) {
    const s = slopes[i];
    if (Math.abs(s) < 1e-9) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
    } else {
      const alpha = tangents[i] / s;
      const beta = tangents[i + 1] / s;
      const magSq = alpha * alpha + beta * beta;
      if (magSq > 9) {
        const tau = 3 / Math.sqrt(magSq);
        tangents[i] = tau * alpha * s;
        tangents[i + 1] = tau * beta * s;
      }
    }
  }

  return { pts, dxs, tangents };
}

/**
 * Evaluate a monotone cubic spline at coordinate x (in [0..255]).
 * @param {ReturnType<typeof buildMonotoneSpline>} spline
 * @param {number} x
 * @returns {number}
 */
function evalSpline(spline, x) {
  const { pts, dxs, tangents } = spline;
  const n = pts.length;

  if (x <= pts[0].x) return pts[0].y;
  if (x >= pts[n - 1].x) return pts[n - 1].y;

  // Binary search or linear scan (n is typically 2..16)
  let k = 0;
  for (let i = 0; i < n - 1; i++) {
    if (x >= pts[i].x && x <= pts[i + 1].x) {
      k = i;
      break;
    }
  }

  const h = dxs[k];
  if (h <= 0) return pts[k].y;

  const t = (x - pts[k].x) / h;
  const t2 = t * t;
  const t3 = t2 * t;

  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;

  return (
    h00 * pts[k].y +
    h10 * h * tangents[k] +
    h01 * pts[k + 1].y +
    h11 * h * tangents[k + 1]
  );
}

/**
 * Compute a 256-entry LUT from curve control points using a monotone cubic spline.
 *
 * @param {Array<{x: number, y: number}>} points
 * @returns {Uint8Array}
 */
export function computeCurveLut(points) {
  const pts = normalizeCurvePoints(points);
  if (
    pts.length === 2 &&
    pts[0].x === 0 &&
    pts[0].y === 0 &&
    pts[1].x === 255 &&
    pts[1].y === 255
  ) {
    return createIdentityLut();
  }

  if (pts.length === 1) {
    const val = Math.max(0, Math.min(255, Math.round(pts[0].y)));
    return new Uint8Array(256).fill(val);
  }

  const spline = buildMonotoneSpline(pts);
  const lut = new Uint8Array(256);

  for (let x = 0; x < 256; x++) {
    const y = Math.round(evalSpline(spline, x));
    lut[x] = y < 0 ? 0 : y > 255 ? 255 : y;
  }

  return lut;
}

/**
 * Evaluate curve control points at all 256 integer positions as a float array
 * for smooth canvas curve rendering.
 *
 * @param {Array<{x: number, y: number}>} points
 * @returns {Float32Array}
 */
export function sampleCurveForDisplay(points) {
  const pts = normalizeCurvePoints(points);
  const samples = new Float32Array(256);
  if (pts.length === 1) {
    samples.fill(pts[0].y);
    return samples;
  }
  const spline = buildMonotoneSpline(pts);
  for (let x = 0; x < 256; x++) {
    const y = evalSpline(spline, x);
    samples[x] = y < 0 ? 0 : y > 255 ? 255 : y;
  }
  return samples;
}

/**
 * Compile layer adjustments (`levels` and `curves`) into combined 256-entry
 * per-channel LUTs (`r`, `g`, `b`).
 *
 * Order of composition per channel `c`:
 *   per-channel Levels -> master RGB Levels -> per-channel Curve -> master RGB Curve
 *
 * @param {object} [adjustments]
 * @returns {{ r: Uint8Array, g: Uint8Array, b: Uint8Array, isIdentity: boolean }}
 */
export function compileAdjustmentsLuts(adjustments) {
  if (!adjustments) {
    const id = createIdentityLut();
    return { r: id, g: new Uint8Array(id), b: new Uint8Array(id), isIdentity: true };
  }

  const levels = adjustments.levels || {};
  const curves = adjustments.curves || {};

  const lvlRgb = levels.rgb
    ? computeLevelsLut(levels.rgb.black, levels.rgb.gamma, levels.rgb.white)
    : createIdentityLut();
  const crvRgb = curves.rgb ? computeCurveLut(curves.rgb) : createIdentityLut();

  const compileChannel = (ch) => {
    const lvlC = levels[ch]
      ? computeLevelsLut(levels[ch].black, levels[ch].gamma, levels[ch].white)
      : createIdentityLut();
    const crvC = curves[ch] ? computeCurveLut(curves[ch]) : createIdentityLut();

    const out = new Uint8Array(256);
    for (let i = 0; i < 256; i++) {
      out[i] = crvRgb[crvC[lvlRgb[lvlC[i]]]];
    }
    return out;
  };

  const r = compileChannel('r');
  const g = compileChannel('g');
  const b = compileChannel('b');

  const isIdentity = isIdentityLut(r) && isIdentityLut(g) && isIdentityLut(b);
  return { r, g, b, isIdentity };
}

/**
 * Compute per-channel and luminance histograms from an RGBA pixel buffer.
 * Ignores fully transparent pixels (alpha === 0).
 *
 * @param {Uint8ClampedArray|Uint8Array|{ data: Uint8ClampedArray }} source
 * @returns {{ r: Uint32Array, g: Uint32Array, b: Uint32Array, lum: Uint32Array, totalPixels: number }}
 */
export function computeHistogram(source) {
  const data = source?.data || source;
  const r = new Uint32Array(256);
  const g = new Uint32Array(256);
  const b = new Uint32Array(256);
  const lum = new Uint32Array(256);
  let totalPixels = 0;

  if (!data || !data.length) {
    return { r, g, b, lum, totalPixels };
  }

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const rv = data[i];
    const gv = data[i + 1];
    const bv = data[i + 2];
    const lv = Math.min(255, Math.round(0.299 * rv + 0.587 * gv + 0.114 * bv));
    r[rv]++;
    g[gv]++;
    b[bv]++;
    lum[lv]++;
    totalPixels++;
  }

  return { r, g, b, lum, totalPixels };
}

/**
 * Compute an adjusted histogram by passing original RGBA pixels through compiled LUTs.
 *
 * @param {Uint8ClampedArray|Uint8Array|{ data: Uint8ClampedArray }} source
 * @param {{ r: Uint8Array, g: Uint8Array, b: Uint8Array }} luts
 * @returns {{ r: Uint32Array, g: Uint32Array, b: Uint32Array, lum: Uint32Array, totalPixels: number }}
 */
export function computeAdjustedHistogram(source, luts) {
  if (!luts || luts.isIdentity) {
    return computeHistogram(source);
  }
  const data = source?.data || source;
  const r = new Uint32Array(256);
  const g = new Uint32Array(256);
  const b = new Uint32Array(256);
  const lum = new Uint32Array(256);
  let totalPixels = 0;

  if (!data || !data.length) {
    return { r, g, b, lum, totalPixels };
  }

  const rLut = luts.r;
  const gLut = luts.g;
  const bLut = luts.b;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const rv = rLut[data[i]];
    const gv = gLut[data[i + 1]];
    const bv = bLut[data[i + 2]];
    const lv = Math.min(255, Math.round(0.299 * rv + 0.587 * gv + 0.114 * bv));
    r[rv]++;
    g[gv]++;
    b[bv]++;
    lum[lv]++;
    totalPixels++;
  }

  return { r, g, b, lum, totalPixels };
}

/**
 * Compute Auto Levels (black and white points clipping ~0.5% tails per channel).
 *
 * @param {{ r: Uint32Array, g: Uint32Array, b: Uint32Array, lum: Uint32Array, totalPixels: number }} histogram
 * @param {number} [clipFraction=0.005]
 * @returns {{ rgb: {black: number, gamma: number, white: number}, r: {black: number, gamma: number, white: number}, g: {black: number, gamma: number, white: number}, b: {black: number, gamma: number, white: number} }}
 */
export function computeAutoLevels(histogram, clipFraction = 0.005) {
  const total = histogram?.totalPixels || 0;
  if (total === 0) {
    return {
      rgb: { black: 0, gamma: 1, white: 255 },
      r: { black: 0, gamma: 1, white: 255 },
      g: { black: 0, gamma: 1, white: 255 },
      b: { black: 0, gamma: 1, white: 255 },
    };
  }

  const clipCount = Math.floor(total * clipFraction);

  const findEndpoints = (bins) => {
    let black = 0;
    let sumLow = 0;
    for (let i = 0; i < 256; i++) {
      sumLow += bins[i];
      if (sumLow > clipCount) {
        black = i;
        break;
      }
    }

    let white = 255;
    let sumHigh = 0;
    for (let i = 255; i >= 0; i--) {
      sumHigh += bins[i];
      if (sumHigh > clipCount) {
        white = i;
        break;
      }
    }

    if (white <= black) {
      white = Math.min(255, black + 1);
      if (white <= black) black = Math.max(0, white - 1);
    }

    return { black, gamma: 1, white };
  };

  return {
    rgb: { black: 0, gamma: 1, white: 255 },
    r: findEndpoints(histogram.r),
    g: findEndpoints(histogram.g),
    b: findEndpoints(histogram.b),
  };
}

/**
 * Apply compiled 256-entry LUTs directly to an ImageData object in place.
 *
 * @param {ImageData|{ data: Uint8ClampedArray }} imageData
 * @param {{ r: Uint8Array, g: Uint8Array, b: Uint8Array, isIdentity?: boolean }} luts
 * @returns {ImageData}
 */
export function applyLutsToImageData(imageData, luts) {
  if (!imageData?.data || !luts || luts.isIdentity) return imageData;
  const data = imageData.data;
  const { r, g, b } = luts;

  for (let i = 0; i < data.length; i += 4) {
    data[i] = r[data[i]];
    data[i + 1] = g[data[i + 1]];
    data[i + 2] = b[data[i + 2]];
  }
  return imageData;
}
