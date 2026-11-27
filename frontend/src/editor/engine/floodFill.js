/**
 * @module floodFill.js
 * Hardware-accelerated pixel flood fill (Paint Bucket) engine for Pixabel:
 * - Contiguous 4-connected scanline/queue flood fill
 * - Non-contiguous global color replacement
 * - Tolerance threshold (0 to 100)
 * - Alpha and RGB distance metrics
 * - Bounding dirty rectangle tracking
 */

import { parseColor } from '../ui/ColorPicker.jsx';

/**
 * Perform a flood fill on a 2D canvas context.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} startX
 * @param {number} startY
 * @param {string} fillColor - hex or rgba string
 * @param {object} [options]
 * @param {number} [options.tolerance=32] - 0 to 100
 * @param {boolean} [options.contiguous=true]
 * @returns {{ minX: number, minY: number, maxX: number, maxY: number, pixelsChanged: number } | null}
 */
export function floodFill(ctx, startX, startY, fillColor, options = {}) {
  if (!ctx || !ctx.canvas) return null;

  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const sx = Math.floor(startX);
  const sy = Math.floor(startY);

  if (sx < 0 || sx >= w || sy < 0 || sy >= h) {
    return null;
  }

  const tolerance = Math.max(0, Math.min(100, options.tolerance ?? 32));
  const contiguous = options.contiguous ?? true;
  const selection = options.selection || null;
  const ox = Math.round(options.layerX || 0);
  const oy = Math.round(options.layerY || 0);

  const getSelAlpha = (x, y) => {
    if (!selection || !selection.mask) return 255;
    const ax = x + ox;
    const ay = y + oy;
    if (ax < 0 || ax >= selection.width || ay < 0 || ay >= selection.height) return 0;
    return selection.mask[ay * selection.width + ax];
  };

  if (getSelAlpha(sx, sy) === 0) {
    return { minX: sx, minY: sy, maxX: sx, maxY: sy, pixelsChanged: 0 };
  }

  // Max Euclidean distance is sqrt(255^2 * 4) = 510
  const threshold = (tolerance / 100) * 510;

  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  // Parse fill color into [r, g, b, a]
  const parsed = parseColor(fillColor);
  const fr = parsed.r;
  const fg = parsed.g;
  const fb = parsed.b;
  const fa = Math.round(parsed.a * 255);

  const startIdx = (sy * w + sx) * 4;
  const sr = data[startIdx];
  const sg = data[startIdx + 1];
  const sb = data[startIdx + 2];
  const sa = data[startIdx + 3];

  // If start color already equals fill color, nothing to do
  if (sr === fr && sg === fg && sb === fb && sa === fa) {
    return { minX: sx, minY: sy, maxX: sx, maxY: sy, pixelsChanged: 0 };
  }

  function matches(r, g, b, a) {
    const dr = r - sr;
    const dg = g - sg;
    const db = b - sb;
    const da = a - sa;
    return Math.sqrt(dr * dr + dg * dg + db * db + da * da) <= threshold;
  }

  function writePixel(idx, selAlpha) {
    if (selAlpha >= 255) {
      data[idx] = fr;
      data[idx + 1] = fg;
      data[idx + 2] = fb;
      data[idx + 3] = fa;
    } else if (selAlpha > 0) {
      const a = selAlpha / 255;
      const inv = 1 - a;
      data[idx] = Math.round(data[idx] * inv + fr * a);
      data[idx + 1] = Math.round(data[idx + 1] * inv + fg * a);
      data[idx + 2] = Math.round(data[idx + 2] * inv + fb * a);
      data[idx + 3] = Math.round(data[idx + 3] * inv + fa * a);
    }
  }

  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  let pixelsChanged = 0;

  if (!contiguous) {
    // Non-contiguous mode: replace ALL matching pixels across canvas (within selection)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const m = getSelAlpha(x, y);
        if (m === 0) continue;
        const idx = (y * w + x) * 4;
        if (matches(data[idx], data[idx + 1], data[idx + 2], data[idx + 3])) {
          writePixel(idx, m);
          pixelsChanged++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
  } else {
    // Contiguous mode: 4-connected BFS flood fill
    const visited = new Uint8Array(w * h);
    // Queue buffer for x, y coordinates
    const queue = new Int32Array(w * h * 2);
    let head = 0;
    let tail = 0;

    queue[tail++] = sx;
    queue[tail++] = sy;
    visited[sy * w + sx] = 1;

    while (head < tail) {
      const cx = queue[head++];
      const cy = queue[head++];
      const idx = (cy * w + cx) * 4;
      const m = getSelAlpha(cx, cy);

      writePixel(idx, m);
      pixelsChanged++;

      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;

      // 4 neighbors: Left, Right, Up, Down
      const nLeft = cx - 1;
      const nRight = cx + 1;
      const nUp = cy - 1;
      const nDown = cy + 1;

      // Left
      if (nLeft >= 0 && getSelAlpha(nLeft, cy) > 0) {
        const p = cy * w + nLeft;
        if (!visited[p]) {
          visited[p] = 1;
          const i = p * 4;
          if (matches(data[i], data[i + 1], data[i + 2], data[i + 3])) {
            queue[tail++] = nLeft;
            queue[tail++] = cy;
          }
        }
      }

      // Right
      if (nRight < w && getSelAlpha(nRight, cy) > 0) {
        const p = cy * w + nRight;
        if (!visited[p]) {
          visited[p] = 1;
          const i = p * 4;
          if (matches(data[i], data[i + 1], data[i + 2], data[i + 3])) {
            queue[tail++] = nRight;
            queue[tail++] = cy;
          }
        }
      }

      // Up
      if (nUp >= 0 && getSelAlpha(cx, nUp) > 0) {
        const p = nUp * w + cx;
        if (!visited[p]) {
          visited[p] = 1;
          const i = p * 4;
          if (matches(data[i], data[i + 1], data[i + 2], data[i + 3])) {
            queue[tail++] = cx;
            queue[tail++] = nUp;
          }
        }
      }

      // Down
      if (nDown < h && getSelAlpha(cx, nDown) > 0) {
        const p = nDown * w + cx;
        if (!visited[p]) {
          visited[p] = 1;
          const i = p * 4;
          if (matches(data[i], data[i + 1], data[i + 2], data[i + 3])) {
            queue[tail++] = cx;
            queue[tail++] = nDown;
          }
        }
      }
    }
  }

  if (pixelsChanged > 0) {
    ctx.putImageData(imgData, 0, 0);
    return {
      minX,
      minY,
      maxX,
      maxY,
      pixelsChanged,
    };
  }

  return { minX: sx, minY: sy, maxX: sx, maxY: sy, pixelsChanged: 0 };
}
