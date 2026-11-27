/**
 * @module selectionEngine.js
 * 8-bit alpha selection mask engine (artboard-sized Uint8Array + bounding box):
 * - Anti-aliased rasterizers for Rectangle, Ellipse, Lasso, and Polygonal Lasso
 * - Boolean mask operations: replace, add (Shift), subtract (Alt), intersect (Shift+Alt)
 * - Select All, Deselect, Invert, Move Selection
 * - Fast collinear-merged contour segment extraction for crisp marching ants at any zoom
 * - Selection-masked blending, fill (solid or gradient), and clear helpers
 */

import { create2DGradient, isGradient } from './gradients.js';

/**
 * Compute tight bounding box of non-zero pixels in an 8-bit mask.
 * Returns null if the mask is completely empty.
 *
 * @param {Uint8Array} mask
 * @param {number} width
 * @param {number} height
 * @returns {{ x: number, y: number, width: number, height: number } | null}
 */
export function computeMaskBounds(mask, width, height) {
  if (!mask || width <= 0 || height <= 0) return null;

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      if (mask[rowOffset + x] > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;
  return {
    x: minX,
    y: minY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
  };
}

/**
 * Wrap a raw Uint8Array mask into a normalized selection object, or null if empty.
 *
 * @param {Uint8Array} mask
 * @param {number} width
 * @param {number} height
 * @returns {{ width: number, height: number, mask: Uint8Array, bounds: { x: number, y: number, width: number, height: number } } | null}
 */
export function createSelectionFromMask(mask, width, height) {
  const bounds = computeMaskBounds(mask, width, height);
  if (!bounds) return null;
  return { width, height, mask, bounds };
}

/**
 * Select the entire artboard.
 */
export function selectAllMask(width, height) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const mask = new Uint8Array(w * h);
  mask.fill(255);
  return {
    width: w,
    height: h,
    mask,
    bounds: { x: 0, y: 0, width: w, height: h },
  };
}

/**
 * Invert the current selection mask (or Select All if selection is null).
 */
export function invertSelectionMask(selection, width, height) {
  if (!selection || !selection.mask) {
    return selectAllMask(width, height);
  }
  const w = selection.width;
  const h = selection.height;
  const src = selection.mask;
  const out = new Uint8Array(w * h);
  for (let i = 0; i < src.length; i++) {
    out[i] = 255 - src[i];
  }
  return createSelectionFromMask(out, w, h);
}

/**
 * Move/translate a selection mask by (dx, dy) within artboard bounds.
 */
export function moveSelectionMask(selection, dx, dy) {
  if (!selection || !selection.mask || !selection.bounds) return selection;
  const ix = Math.round(dx);
  const iy = Math.round(dy);
  if (ix === 0 && iy === 0) return selection;

  const { width, height, mask, bounds } = selection;
  const out = new Uint8Array(width * height);

  const srcX0 = bounds.x;
  const srcY0 = bounds.y;
  const srcX1 = bounds.x + bounds.width;
  const srcY1 = bounds.y + bounds.height;

  for (let sy = srcY0; sy < srcY1; sy++) {
    const dyPos = sy + iy;
    if (dyPos < 0 || dyPos >= height) continue;
    const srcRow = sy * width;
    const dstRow = dyPos * width;
    for (let sx = srcX0; sx < srcX1; sx++) {
      const dxPos = sx + ix;
      if (dxPos < 0 || dxPos >= width) continue;
      out[dstRow + dxPos] = mask[srcRow + sx];
    }
  }

  return createSelectionFromMask(out, width, height);
}

/**
 * Combine two 8-bit masks using a boolean selection mode:
 * - 'replace': newMask
 * - 'add': union (max)
 * - 'subtract': difference (clamp(base - new))
 * - 'intersect': product ((base * new) / 255)
 *
 * @param {Uint8Array|null} baseMask
 * @param {Uint8Array} newMask
 * @param {'replace'|'add'|'subtract'|'intersect'} [mode='replace']
 * @returns {Uint8Array}
 */
export function combineMasks(baseMask, newMask, mode = 'replace') {
  const len = newMask.length;
  if (!baseMask || mode === 'replace') {
    return new Uint8Array(newMask);
  }

  const out = new Uint8Array(len);
  if (mode === 'add') {
    for (let i = 0; i < len; i++) {
      const a = baseMask[i];
      const b = newMask[i];
      out[i] = a > b ? a : b;
    }
  } else if (mode === 'subtract') {
    for (let i = 0; i < len; i++) {
      const v = baseMask[i] - newMask[i];
      out[i] = v > 0 ? v : 0;
    }
  } else if (mode === 'intersect') {
    for (let i = 0; i < len; i++) {
      out[i] = Math.round((baseMask[i] * newMask[i]) / 255);
    }
  } else {
    return new Uint8Array(newMask);
  }
  return out;
}

/**
 * Apply a boolean selection operation against an existing selection object.
 */
export function applySelectionOp(baseSelection, newMask, mode, width, height) {
  const combined = combineMasks(baseSelection?.mask || null, newMask, mode);
  return createSelectionFromMask(combined, width, height);
}

/**
 * Check if a point in artboard coordinates lies inside the selection (alpha >= 128).
 */
export function isPointInSelection(selection, x, y) {
  if (!selection || !selection.mask) return false;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  if (ix < 0 || ix >= selection.width || iy < 0 || iy >= selection.height) {
    return false;
  }
  return selection.mask[iy * selection.width + ix] >= 128;
}

/**
 * Rasterize a rectangle with sub-pixel edge anti-aliasing into an artboard-sized 8-bit mask.
 */
export function rasterizeRectMask(width, height, rect) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const mask = new Uint8Array(w * h);

  const rx0 = rect.x;
  const ry0 = rect.y;
  const rx1 = rect.x + rect.width;
  const ry1 = rect.y + rect.height;

  const minX = Math.max(0, Math.floor(rx0));
  const minY = Math.max(0, Math.floor(ry0));
  const maxX = Math.min(w - 1, Math.ceil(rx1) - 1);
  const maxY = Math.min(h - 1, Math.ceil(ry1) - 1);

  for (let y = minY; y <= maxY; y++) {
    const cy = Math.max(0, Math.min(1, Math.min(y + 1, ry1) - Math.max(y, ry0)));
    if (cy <= 0) continue;
    const row = y * w;
    for (let x = minX; x <= maxX; x++) {
      const cx = Math.max(0, Math.min(1, Math.min(x + 1, rx1) - Math.max(x, rx0)));
      if (cx > 0) {
        mask[row + x] = Math.round(cx * cy * 255);
      }
    }
  }
  return mask;
}

/**
 * Rasterize an ellipse with analytical SDF edge anti-aliasing into an artboard-sized 8-bit mask.
 */
export function rasterizeEllipseMask(width, height, rect) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const mask = new Uint8Array(w * h);

  const rx = rect.width / 2;
  const ry = rect.height / 2;
  if (rx <= 0 || ry <= 0) return mask;

  const cx = rect.x + rx;
  const cy = rect.y + ry;

  const minX = Math.max(0, Math.floor(rect.x - 1));
  const minY = Math.max(0, Math.floor(rect.y - 1));
  const maxX = Math.min(w - 1, Math.ceil(rect.x + rect.width + 1));
  const maxY = Math.min(h - 1, Math.ceil(rect.y + rect.height + 1));

  for (let y = minY; y <= maxY; y++) {
    const dy = (y + 0.5 - cy) / ry;
    const row = y * w;
    for (let x = minX; x <= maxX; x++) {
      const dx = (x + 0.5 - cx) / rx;
      const d = Math.hypot(dx, dy);
      if (d === 0) {
        mask[row + x] = 255;
        continue;
      }
      // Approximate signed pixel distance to ellipse boundary via gradient magnitude
      const gx = dx / rx;
      const gy = dy / ry;
      const gradLen = Math.hypot(gx, gy) || 1;
      const signedDistPx = (1 - d) * (d / gradLen);
      const alpha = Math.max(0, Math.min(1, 0.5 + signedDistPx));
      if (alpha > 0) {
        mask[row + x] = Math.round(alpha * 255);
      }
    }
  }
  return mask;
}

/**
 * Point-in-polygon even-odd rule test.
 */
function pointInPoly(px, py, points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const xi = points[i].x;
    const yi = points[i].y;
    const xj = points[j].x;
    const yj = points[j].y;
    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Rasterize a polygon / lasso path with edge anti-aliasing.
 * Uses native Canvas 2D anti-aliasing when available in browser,
 * and 4x4 supersampled scanline rasterization in headless/Node environments.
 */
export function rasterizePolygonMask(width, height, points) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const mask = new Uint8Array(w * h);

  if (!Array.isArray(points) || points.length < 3) return mask;

  // Browser path: fast native Canvas 2D anti-aliased rasterization
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (ctx && typeof ctx.getImageData === 'function') {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i++) {
        ctx.lineTo(points[i].x, points[i].y);
      }
      ctx.closePath();
      ctx.fill();
      const data = ctx.getImageData(0, 0, w, h).data;
      for (let i = 0; i < w * h; i++) {
        mask[i] = data[i * 4 + 3];
      }
      return mask;
    }
  }

  // Headless / Node fallback: 4x4 supersampled polygon fill within bounding box
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (const pt of points) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }

  const ix0 = Math.max(0, Math.floor(minX) - 1);
  const iy0 = Math.max(0, Math.floor(minY) - 1);
  const ix1 = Math.min(w - 1, Math.ceil(maxX) + 1);
  const iy1 = Math.min(h - 1, Math.ceil(maxY) + 1);

  const offsets = [0.125, 0.375, 0.625, 0.875];
  for (let y = iy0; y <= iy1; y++) {
    const row = y * w;
    for (let x = ix0; x <= ix1; x++) {
      let hits = 0;
      for (let sy = 0; sy < 4; sy++) {
        const py = y + offsets[sy];
        for (let sx = 0; sx < 4; sx++) {
          if (pointInPoly(x + offsets[sx], py, points)) {
            hits++;
          }
        }
      }
      if (hits > 0) {
        mask[row + x] = Math.round((hits / 16) * 255);
      }
    }
  }

  return mask;
}

/**
 * Extract merged horizontal & vertical boundary segments [x1, y1, x2, y2, ...]
 * for crisp marching-ants rendering at any zoom level.
 *
 * @param {object} selection
 * @returns {Float32Array}
 */
export function extractSelectionContourSegments(selection) {
  if (!selection || !selection.mask || !selection.bounds) {
    return new Float32Array(0);
  }
  const { width, height, mask, bounds } = selection;
  const x0 = Math.max(0, bounds.x);
  const y0 = Math.max(0, bounds.y);
  const x1 = Math.min(width - 1, bounds.x + bounds.width - 1);
  const y1 = Math.min(height - 1, bounds.y + bounds.height - 1);

  const isSelected = (x, y) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return false;
    return mask[y * width + x] >= 128;
  };

  const segments = [];

  // Horizontal edges (top and bottom of selected runs)
  for (let y = y0; y <= y1 + 1; y++) {
    let runStart = -1;
    for (let x = x0; x <= x1; x++) {
      const above = isSelected(x, y - 1);
      const below = isSelected(x, y);
      const hasEdge = above !== below;
      if (hasEdge && runStart === -1) {
        runStart = x;
      } else if (!hasEdge && runStart !== -1) {
        segments.push(runStart, y, x, y);
        runStart = -1;
      }
    }
    if (runStart !== -1) {
      segments.push(runStart, y, x1 + 1, y);
    }
  }

  // Vertical edges (left and right of selected runs)
  for (let x = x0; x <= x1 + 1; x++) {
    let runStart = -1;
    for (let y = y0; y <= y1; y++) {
      const left = isSelected(x - 1, y);
      const right = isSelected(x, y);
      const hasEdge = left !== right;
      if (hasEdge && runStart === -1) {
        runStart = y;
      } else if (!hasEdge && runStart !== -1) {
        segments.push(x, runStart, x, y);
        runStart = -1;
      }
    }
    if (runStart !== -1) {
      segments.push(x, runStart, x, y1 + 1);
    }
  }

  return new Float32Array(segments);
}

/**
 * Blend `rawData` (after paint/edit) over `preData` (before paint/edit)
 * using the 8-bit `selection` mask so only selected pixels (with soft AA edges)
 * are modified. Operates only within `dirtyRect` if provided.
 */
export function blendMaskedPixels(
  preData,
  rawData,
  layerWidth,
  layerHeight,
  selection,
  layerX = 0,
  layerY = 0,
  dirtyRect = null
) {
  if (!selection || !selection.mask) return;

  const minX = dirtyRect ? Math.max(0, Math.floor(dirtyRect.minX)) : 0;
  const minY = dirtyRect ? Math.max(0, Math.floor(dirtyRect.minY)) : 0;
  const maxX = dirtyRect ? Math.min(layerWidth - 1, Math.ceil(dirtyRect.maxX)) : layerWidth - 1;
  const maxY = dirtyRect ? Math.min(layerHeight - 1, Math.ceil(dirtyRect.maxY)) : layerHeight - 1;

  const selW = selection.width;
  const selH = selection.height;
  const mask = selection.mask;
  const ox = Math.round(layerX);
  const oy = Math.round(layerY);

  for (let y = minY; y <= maxY; y++) {
    const sy = y + oy;
    const inY = sy >= 0 && sy < selH;
    const row = y * layerWidth;
    const selRow = sy * selW;

    for (let x = minX; x <= maxX; x++) {
      const sx = x + ox;
      const m = inY && sx >= 0 && sx < selW ? mask[selRow + sx] : 0;
      const idx = (row + x) * 4;

      if (m === 0) {
        rawData[idx] = preData[idx];
        rawData[idx + 1] = preData[idx + 1];
        rawData[idx + 2] = preData[idx + 2];
        rawData[idx + 3] = preData[idx + 3];
      } else if (m < 255) {
        const a = m / 255;
        const inv = 1 - a;
        rawData[idx] = Math.round(preData[idx] * inv + rawData[idx] * a);
        rawData[idx + 1] = Math.round(preData[idx + 1] * inv + rawData[idx + 1] * a);
        rawData[idx + 2] = Math.round(preData[idx + 2] * inv + rawData[idx + 2] * a);
        rawData[idx + 3] = Math.round(preData[idx + 3] * inv + rawData[idx + 3] * a);
      }
    }
  }
}

/**
 * Fill the active selection (or entire canvas if no selection) on a paint layer canvas
 * with a solid color or gradient, respecting soft selection mask edges.
 */
export function fillSelectionOnCanvas(canvas, selection, fill, layerX = 0, layerY = 0) {
  if (!canvas) return;
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const off = document.createElement('canvas');
  off.width = w;
  off.height = h;
  const offCtx = off.getContext('2d');
  if (!offCtx) return;

  offCtx.fillStyle = isGradient(fill) ? create2DGradient(offCtx, fill, w, h) : (fill || '#d4af37');
  offCtx.fillRect(0, 0, w, h);

  if (!selection || !selection.mask) {
    ctx.drawImage(off, 0, 0);
    return;
  }

  // Alpha-mask the fill canvas by selection
  const fillImg = offCtx.getImageData(0, 0, w, h);
  const fData = fillImg.data;
  const selW = selection.width;
  const selH = selection.height;
  const mask = selection.mask;
  const ox = Math.round(layerX);
  const oy = Math.round(layerY);

  for (let y = 0; y < h; y++) {
    const sy = y + oy;
    const inY = sy >= 0 && sy < selH;
    const row = y * w;
    const selRow = sy * selW;
    for (let x = 0; x < w; x++) {
      const sx = x + ox;
      const m = inY && sx >= 0 && sx < selW ? mask[selRow + sx] : 0;
      const idx = (row + x) * 4;
      fData[idx + 3] = Math.round((fData[idx + 3] * m) / 255);
    }
  }
  offCtx.putImageData(fillImg, 0, 0);
  ctx.drawImage(off, 0, 0);
}

/**
 * Clear (erase) the selected pixels on a paint layer canvas, respecting soft mask edges.
 */
export function clearSelectionOnCanvas(canvas, selection, layerX = 0, layerY = 0) {
  if (!canvas) return;
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  if (!selection || !selection.mask) {
    ctx.clearRect(0, 0, w, h);
    return;
  }

  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;
  const selW = selection.width;
  const selH = selection.height;
  const mask = selection.mask;
  const ox = Math.round(layerX);
  const oy = Math.round(layerY);

  for (let y = 0; y < h; y++) {
    const sy = y + oy;
    if (sy < 0 || sy >= selH) continue;
    const row = y * w;
    const selRow = sy * selW;
    for (let x = 0; x < w; x++) {
      const sx = x + ox;
      if (sx < 0 || sx >= selW) continue;
      const m = mask[selRow + sx];
      if (m === 0) continue;
      const idx = (row + x) * 4;
      if (m === 255) {
        data[idx + 3] = 0;
      } else {
        data[idx + 3] = Math.round(data[idx + 3] * (1 - m / 255));
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
}
