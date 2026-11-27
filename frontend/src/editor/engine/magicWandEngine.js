/**
 * @module magicWandEngine.js
 * Typed-array Scanline Flood Fill (Magic Wand), Global Color Range,
 * and Selection Mask Refinement (Grow, Shrink, Smooth, Feather, Shift Edge).
 */

import { computeMaskBounds } from './selectionEngine.js';

/**
 * Compute Magic Wand selection mask using a fast scanline flood fill
 * on typed arrays (safe and responsive up to 4096x4096).
 *
 * @param {Uint8ClampedArray|Uint8Array} rgbaData - Length width * height * 4
 * @param {number} width
 * @param {number} height
 * @param {number} startX
 * @param {number} startY
 * @param {object} [options]
 * @param {number} [options.tolerance=32] - 0 to 100
 * @param {boolean} [options.contiguous=true]
 * @param {boolean} [options.antiAlias=true]
 * @returns {Uint8Array} 8-bit alpha mask (width * height)
 */
export function computeMagicWandMask(
  rgbaData,
  width,
  height,
  startX,
  startY,
  options = {}
) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const mask = new Uint8Array(w * h);

  if (!rgbaData || rgbaData.length < w * h * 4) return mask;

  const sx = Math.floor(startX);
  const sy = Math.floor(startY);
  if (sx < 0 || sx >= w || sy < 0 || sy >= h) return mask;

  const tolerance = Math.max(0, Math.min(100, options.tolerance ?? 32));
  const contiguous = options.contiguous ?? true;
  const antiAlias = options.antiAlias ?? true;

  // Max Euclidean RGBA distance is sqrt(255^2 * 4) = 510
  const threshold = (tolerance / 100) * 510;
  const aaOuter = antiAlias ? threshold + Math.max(12, threshold * 0.25) : threshold;

  const startIdx = (sy * w + sx) * 4;
  const sr = rgbaData[startIdx];
  const sg = rgbaData[startIdx + 1];
  const sb = rgbaData[startIdx + 2];
  const sa = rgbaData[startIdx + 3];

  const colorDist = (p) => {
    const idx = p * 4;
    const dr = rgbaData[idx] - sr;
    const dg = rgbaData[idx + 1] - sg;
    const db = rgbaData[idx + 2] - sb;
    const da = rgbaData[idx + 3] - sa;
    return Math.sqrt(dr * dr + dg * dg + db * db + da * da);
  };

  if (!contiguous) {
    const total = w * h;
    for (let p = 0; p < total; p++) {
      const d = colorDist(p);
      if (d <= threshold) {
        mask[p] = 255;
      } else if (antiAlias && d < aaOuter) {
        const t = 1 - (d - threshold) / (aaOuter - threshold);
        mask[p] = Math.max(1, Math.min(254, Math.round(t * 255)));
      }
    }
    return mask;
  }

  // Contiguous Scanline Flood Fill using typed Int32Array stack
  const visited = new Uint8Array(w * h);
  // Stack holds [x, y] pairs; max size bounded safely
  let stackCap = Math.min(w * h * 2, 1 << 20);
  let stack = new Int32Array(stackCap);
  let sp = 0;

  const push = (x, y) => {
    if (sp + 2 > stackCap) {
      const next = new Int32Array(stackCap * 2);
      next.set(stack);
      stack = next;
      stackCap *= 2;
    }
    stack[sp++] = x;
    stack[sp++] = y;
  };

  const matchesCore = (p) => colorDist(p) <= threshold;

  push(sx, sy);

  while (sp > 0) {
    const cy = stack[--sp];
    const cx = stack[--sp];
    const rowOffset = cy * w;

    if (visited[rowOffset + cx] || !matchesCore(rowOffset + cx)) continue;

    // Scan left
    let x0 = cx;
    while (x0 > 0 && !visited[rowOffset + x0 - 1] && matchesCore(rowOffset + x0 - 1)) {
      x0--;
    }

    // Scan right
    let x1 = cx;
    while (x1 < w - 1 && !visited[rowOffset + x1 + 1] && matchesCore(rowOffset + x1 + 1)) {
      x1++;
    }

    // Fill span [x0..x1]
    for (let x = x0; x <= x1; x++) {
      const p = rowOffset + x;
      visited[p] = 1;
      mask[p] = 255;
    }

    // Check row above and row below for new spans
    for (let dir = -1; dir <= 1; dir += 2) {
      const ny = cy + dir;
      if (ny < 0 || ny >= h) continue;
      const nRow = ny * w;
      let inSpan = false;
      for (let x = x0; x <= x1; x++) {
        const np = nRow + x;
        const match = !visited[np] && matchesCore(np);
        if (match && !inSpan) {
          inSpan = true;
        } else if (!match && inSpan) {
          push(x - 1, ny);
          inSpan = false;
        }
      }
      if (inSpan) {
        push(x1, ny);
      }
    }
  }

  // Optional anti-aliasing pass on immediate 4-connected boundary pixels
  if (antiAlias && aaOuter > threshold) {
    const aaRange = aaOuter - threshold;
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const p = row + x;
        if (mask[p] !== 0) continue;
        const hasSelectedNeighbor =
          (x > 0 && mask[p - 1] === 255) ||
          (x < w - 1 && mask[p + 1] === 255) ||
          (y > 0 && mask[p - w] === 255) ||
          (y < h - 1 && mask[p + w] === 255);
        if (!hasSelectedNeighbor) continue;
        const d = colorDist(p);
        if (d < aaOuter) {
          const t = 1 - (d - threshold) / aaRange;
          mask[p] = Math.max(1, Math.min(254, Math.round(t * 255)));
        }
      }
    }
  }

  return mask;
}

/**
 * Global non-contiguous Color Range selection mask.
 *
 * @param {Uint8ClampedArray|Uint8Array} rgbaData
 * @param {number} width
 * @param {number} height
 * @param {{ r: number, g: number, b: number, a?: number }} targetColor
 * @param {number} [tolerance=32] - 0 to 100
 * @returns {Uint8Array}
 */
export function computeColorRangeMask(
  rgbaData,
  width,
  height,
  targetColor,
  tolerance = 32
) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const mask = new Uint8Array(w * h);
  if (!rgbaData || rgbaData.length < w * h * 4) return mask;

  const tr = targetColor?.r ?? 0;
  const tg = targetColor?.g ?? 0;
  const tb = targetColor?.b ?? 0;
  const ta = targetColor?.a !== undefined ? Math.round(targetColor.a * 255) : 255;

  const tol = Math.max(0, Math.min(100, tolerance));
  const threshold = (tol / 100) * 510;
  const softOuter = threshold + Math.max(16, threshold * 0.25);
  const range = softOuter - threshold;

  const total = w * h;
  for (let p = 0; p < total; p++) {
    const idx = p * 4;
    const dr = rgbaData[idx] - tr;
    const dg = rgbaData[idx + 1] - tg;
    const db = rgbaData[idx + 2] - tb;
    const da = rgbaData[idx + 3] - ta;
    const d = Math.sqrt(dr * dr + dg * dg + db * db + da * da);
    if (d <= threshold) {
      mask[p] = 255;
    } else if (d < softOuter) {
      const t = 1 - (d - threshold) / range;
      mask[p] = Math.max(1, Math.min(254, Math.round(t * 255)));
    }
  }

  return mask;
}

/**
 * Build circular offset list [(dx, dy), ...] for morphological grow/shrink.
 */
function buildCircleOffsets(radius) {
  const r = Math.max(1, Math.round(radius));
  const rSq = r * r + 0.25;
  const offsets = [];
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy <= rSq) {
        offsets.push(dx, dy);
      }
    }
  }
  return offsets;
}

/**
 * Grow (dilate) an 8-bit selection mask by `radius` pixels.
 */
export function growMask(mask, width, height, radius = 1) {
  const r = Math.max(0, Math.round(radius));
  if (r === 0 || !mask) return mask ? new Uint8Array(mask) : new Uint8Array(width * height);

  const bounds = computeMaskBounds(mask, width, height);
  if (!bounds) return new Uint8Array(width * height);

  const out = new Uint8Array(width * height);
  const offsets = buildCircleOffsets(r);

  const x0 = Math.max(0, bounds.x - r);
  const y0 = Math.max(0, bounds.y - r);
  const x1 = Math.min(width - 1, bounds.x + bounds.width - 1 + r);
  const y1 = Math.min(height - 1, bounds.y + bounds.height - 1 + r);

  for (let y = y0; y <= y1; y++) {
    const row = y * width;
    for (let x = x0; x <= x1; x++) {
      // Fast skip if already 255
      if (mask[row + x] === 255) {
        out[row + x] = 255;
        continue;
      }
      let maxVal = 0;
      for (let k = 0; k < offsets.length; k += 2) {
        const nx = x + offsets[k];
        const ny = y + offsets[k + 1];
        if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
          const v = mask[ny * width + nx];
          if (v > maxVal) {
            maxVal = v;
            if (maxVal === 255) break;
          }
        }
      }
      out[row + x] = maxVal;
    }
  }

  return out;
}

/**
 * Shrink (erode) an 8-bit selection mask by `radius` pixels.
 */
export function shrinkMask(mask, width, height, radius = 1) {
  const r = Math.max(0, Math.round(radius));
  if (r === 0 || !mask) return mask ? new Uint8Array(mask) : new Uint8Array(width * height);

  const bounds = computeMaskBounds(mask, width, height);
  if (!bounds) return new Uint8Array(width * height);

  const out = new Uint8Array(width * height);
  const offsets = buildCircleOffsets(r);

  const x0 = Math.max(0, bounds.x);
  const y0 = Math.max(0, bounds.y);
  const x1 = Math.min(width - 1, bounds.x + bounds.width - 1);
  const y1 = Math.min(height - 1, bounds.y + bounds.height - 1);

  for (let y = y0; y <= y1; y++) {
    const row = y * width;
    for (let x = x0; x <= x1; x++) {
      if (mask[row + x] === 0) continue;
      let minVal = 255;
      for (let k = 0; k < offsets.length; k += 2) {
        const nx = x + offsets[k];
        const ny = y + offsets[k + 1];
        const v = nx >= 0 && nx < width && ny >= 0 && ny < height ? mask[ny * width + nx] : 0;
        if (v < minVal) {
          minVal = v;
          if (minVal === 0) break;
        }
      }
      out[row + x] = minVal;
    }
  }

  return out;
}

/**
 * Fast separable box blur pass (horizontal + vertical) on an 8-bit mask.
 */
function boxBlurPass(src, dst, width, height, r) {
  const temp = new Float32Array(width * height);
  const win = r * 2 + 1;

  // Horizontal
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0;
    for (let dx = -r; dx <= r; dx++) {
      const cx = Math.max(0, Math.min(width - 1, dx));
      sum += src[row + cx];
    }
    for (let x = 0; x < width; x++) {
      temp[row + x] = sum / win;
      const removeX = Math.max(0, Math.min(width - 1, x - r));
      const addX = Math.max(0, Math.min(width - 1, x + r + 1));
      sum += src[row + addX] - src[row + removeX];
    }
  }

  // Vertical
  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let dy = -r; dy <= r; dy++) {
      const cy = Math.max(0, Math.min(height - 1, dy));
      sum += temp[cy * width + x];
    }
    for (let y = 0; y < height; y++) {
      dst[y * width + x] = Math.max(0, Math.min(255, Math.round(sum / win)));
      const removeY = Math.max(0, Math.min(height - 1, y - r));
      const addY = Math.max(0, Math.min(height - 1, y + r + 1));
      sum += temp[addY * width + x] - temp[removeY * width + x];
    }
  }
}

/**
 * Feather an 8-bit selection mask using a 2-pass separable blur (approximating Gaussian).
 */
export function featherMask(mask, width, height, radius = 4) {
  const r = Math.max(0, Math.round(radius));
  if (r === 0 || !mask) return mask ? new Uint8Array(mask) : new Uint8Array(width * height);

  const bufA = new Uint8Array(mask);
  const bufB = new Uint8Array(width * height);
  const passR = Math.max(1, Math.round(r * 0.65));

  boxBlurPass(bufA, bufB, width, height, passR);
  boxBlurPass(bufB, bufA, width, height, passR);
  return bufA;
}

/**
 * Smooth jagged selection edges/corners by blurring and applying a crisp S-curve threshold.
 */
export function smoothMask(mask, width, height, radius = 3) {
  const r = Math.max(0, Math.round(radius));
  if (r === 0 || !mask) return mask ? new Uint8Array(mask) : new Uint8Array(width * height);

  const blurred = featherMask(mask, width, height, r);
  const out = new Uint8Array(width * height);
  for (let i = 0; i < blurred.length; i++) {
    const v = blurred[i];
    if (v <= 96) out[i] = 0;
    else if (v >= 160) out[i] = 255;
    else out[i] = Math.round(((v - 96) / 64) * 255);
  }
  return out;
}

/**
 * Shift selection edge outward (> 0) or inward (< 0) in pixels.
 */
export function shiftEdgeMask(mask, width, height, shiftPx = 0) {
  const s = Math.round(shiftPx);
  if (s > 0) return growMask(mask, width, height, s);
  if (s < 0) return shrinkMask(mask, width, height, -s);
  return new Uint8Array(mask);
}

/**
 * Apply combined Refine Edge parameters (smooth, shiftEdge, feather) to a selection.
 */
export function refineSelectionMask(selection, { smooth = 0, feather = 0, shiftEdge = 0 } = {}) {
  if (!selection || !selection.mask) return null;
  const { width, height } = selection;
  let nextMask = new Uint8Array(selection.mask);

  if (smooth > 0) {
    nextMask = smoothMask(nextMask, width, height, smooth);
  }
  if (shiftEdge !== 0) {
    nextMask = shiftEdgeMask(nextMask, width, height, shiftEdge);
  }
  if (feather > 0) {
    nextMask = featherMask(nextMask, width, height, feather);
  }

  const bounds = computeMaskBounds(nextMask, width, height);
  if (!bounds) return null;
  return { width, height, mask: nextMask, bounds };
}
