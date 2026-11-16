/**
 * @module paintEngine.js
 * Hardware-accelerated 2D canvas paint engine with:
 * - Quadratic Bézier curve smoothing for butter-smooth strokes
 * - Hardness simulation via radial gradient stamps (0% airbrush to 100% crisp marker)
 * - Pen pressure modulation (size & opacity)
 * - Brush (B) and Eraser (E) modes with destination-out blending
 * - Responsive dirty-rectangle tracking for 4096px artboards
 */

export const DEFAULT_BRUSH_SETTINGS = Object.freeze({
  size: 20,
  hardness: 0.8,
  opacity: 1,
  color: '#d4af37',
  tool: 'brush', // 'brush' | 'eraser'
});

/**
 * Convert any hex or color string to "r, g, b".
 *
 * @param {string} color
 * @returns {string} e.g. "212, 175, 55"
 */
export function colorToRgbTriple(color) {
  if (!color || typeof color !== 'string') return '212, 175, 55';
  const c = color.trim();
  if (c.startsWith('#')) {
    let hex = c.slice(1);
    if (hex.length === 3) {
      hex = hex.split('').map((char) => char + char).join('');
    }
    const num = parseInt(hex.slice(0, 6), 16);
    if (!isNaN(num)) {
      const r = (num >> 16) & 255;
      const g = (num >> 8) & 255;
      const b = num & 255;
      return `${r}, ${g}, ${b}`;
    }
  }
  const rgbMatch = c.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
  if (rgbMatch) {
    return `${rgbMatch[1]}, ${rgbMatch[2]}, ${rgbMatch[3]}`;
  }
  return '212, 175, 55';
}

export class PaintEngine {
  constructor(initialSettings = {}) {
    this._brush = {
      ...DEFAULT_BRUSH_SETTINGS,
      ...initialSettings,
    };
    this._stampCache = new Map();
    this._isPainting = false;
    this._points = [];
    this._dirtyRect = null;
    this._targetCanvas = null;
    this._targetCtx = null;
    this._stepDirtyRect = null;
  }

  get brush() {
    return { ...this._brush };
  }

  setBrush(settings) {
    this._brush = {
      ...this._brush,
      ...settings,
    };
  }

  adjustSize(delta) {
    let s = this._brush.size;
    if (delta > 0) {
      if (s < 10) s += 1;
      else if (s < 50) s += 5;
      else s += 10;
    } else {
      if (s <= 10) s -= 1;
      else if (s <= 50) s -= 5;
      else s -= 10;
    }
    this._brush.size = Math.max(1, Math.min(500, Math.round(s)));
    return this._brush.size;
  }

  adjustHardness(delta) {
    const next = Math.max(0, Math.min(1, Math.round((this._brush.hardness + delta) * 10) / 10));
    this._brush.hardness = next;
    return this._brush.hardness;
  }

  /**
   * Get or generate a cached brush stamp canvas with radial gradient.
   *
   * @param {number} size
   * @param {number} hardness
   * @param {string} color
   * @param {number} opacity
   * @param {boolean} isEraser
   * @returns {HTMLCanvasElement}
   */
  getStamp(size, hardness, color, opacity, isEraser) {
    const d = Math.max(2, Math.round(size));
    const h = Math.max(0, Math.min(0.99, hardness));
    const op = Math.max(0.01, Math.min(1, opacity));
    const rgb = isEraser ? '255, 255, 255' : colorToRgbTriple(color);
    const key = `${d}|${Math.round(h * 100)}|${rgb}|${Math.round(op * 100)}|${isEraser}`;

    if (this._stampCache.has(key)) {
      return this._stampCache.get(key);
    }

    if (typeof document === 'undefined') {
      // Mock for Node tests if document not present
      const mockStamp = { width: d, height: d };
      this._stampCache.set(key, mockStamp);
      return mockStamp;
    }

    const stamp = document.createElement('canvas');
    stamp.width = d;
    stamp.height = d;
    const ctx = stamp.getContext('2d');
    if (!ctx) return stamp;

    const r = d / 2;
    const innerRadius = r * h;
    const grad = ctx.createRadialGradient(r, r, innerRadius, r, r, r);
    grad.addColorStop(0, `rgba(${rgb}, ${op})`);
    grad.addColorStop(1, `rgba(${rgb}, 0)`);

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(r, r, r, 0, Math.PI * 2);
    ctx.fill();

    if (this._stampCache.size > 50) {
      const firstKey = this._stampCache.keys().next().value;
      this._stampCache.delete(firstKey);
    }
    this._stampCache.set(key, stamp);
    return stamp;
  }

  /**
   * Start a brush stroke on the target offscreen canvas.
   *
   * @param {HTMLCanvasElement} targetCanvas
   * @param {{ x: number, y: number, pressure?: number }} startPoint
   * @param {object} [brushOverrides]
   */
  startStroke(targetCanvas, startPoint, brushOverrides = {}) {
    if (!targetCanvas) return;
    this._targetCanvas = targetCanvas;
    this._targetCtx = targetCanvas.getContext('2d');
    if (!this._targetCtx) return;

    if (brushOverrides) {
      this.setBrush(brushOverrides);
    }

    this._isPainting = true;
    const initialPressure = typeof startPoint.pressure === 'number' && startPoint.pressure > 0
      ? startPoint.pressure
      : 1;

    const pt = {
      x: startPoint.x,
      y: startPoint.y,
      pressure: initialPressure,
    };
    this._points = [pt];

    const r = this._computeRadius(pt.pressure);
    this._dirtyRect = {
      minX: Math.floor(pt.x - r),
      minY: Math.floor(pt.y - r),
      maxX: Math.ceil(pt.x + r),
      maxY: Math.ceil(pt.y + r),
    };
    this._stepDirtyRect = { ...this._dirtyRect };

    // Render single initial dab
    this._stampDab(pt.x, pt.y, pt.pressure);
  }

  /**
   * Continue the stroke to the next point using quadratic Bézier curve smoothing.
   *
   * @param {{ x: number, y: number, pressure?: number }} nextPoint
   * @returns {{ minX: number, minY: number, maxX: number, maxY: number } | null} Step dirty rectangle
   */
  strokeTo(nextPoint) {
    if (!this._isPainting || !this._targetCtx) return null;

    const pressure = typeof nextPoint.pressure === 'number' && nextPoint.pressure > 0
      ? nextPoint.pressure
      : 1;

    const pt = {
      x: nextPoint.x,
      y: nextPoint.y,
      pressure,
    };
    this._points.push(pt);

    const len = this._points.length;
    let stepMinX = Infinity;
    let stepMinY = Infinity;
    let stepMaxX = -Infinity;
    let stepMaxY = -Infinity;

    const updateStepBounds = (x, y, r) => {
      if (x - r < stepMinX) stepMinX = x - r;
      if (y - r < stepMinY) stepMinY = y - r;
      if (x + r > stepMaxX) stepMaxX = x + r;
      if (y + r > stepMaxY) stepMaxY = y + r;
    };

    if (len === 2) {
      // Linear stroke between points 0 and 1
      const p0 = this._points[0];
      const p1 = this._points[1];
      const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
      const avgR = (this._computeRadius(p0.pressure) + this._computeRadius(p1.pressure)) / 2;
      const step = Math.max(1, avgR * 0.2);
      const numSteps = Math.max(1, Math.ceil(dist / step));

      for (let i = 1; i <= numSteps; i++) {
        const t = i / numSteps;
        const x = p0.x + (p1.x - p0.x) * t;
        const y = p0.y + (p1.y - p0.y) * t;
        const pr = p0.pressure + (p1.pressure - p0.pressure) * t;
        const r = this._stampDab(x, y, pr);
        updateStepBounds(x, y, r);
      }
    } else {
      // Quadratic Bézier curve smoothing across points len-3, len-2, len-1
      const p0 = this._points[len - 3];
      const p1 = this._points[len - 2];
      const p2 = this._points[len - 1];

      // Midpoints between successive segments
      const m0 = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
      const m1 = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };

      const dist = Math.hypot(m1.x - m0.x, m1.y - m0.y);
      const avgR = (this._computeRadius(p1.pressure) + this._computeRadius(p2.pressure)) / 2;
      const step = Math.max(1, avgR * 0.2);
      const numSteps = Math.max(2, Math.ceil(dist / step));

      for (let i = 1; i <= numSteps; i++) {
        const t = i / numSteps;
        const u = 1 - t;
        // Quadratic Bézier: B(t) = (1-t)^2 * m0 + 2(1-t)t * p1 + t^2 * m1
        const x = u * u * m0.x + 2 * u * t * p1.x + t * t * m1.x;
        const y = u * u * m0.y + 2 * u * t * p1.y + t * t * m1.y;
        const pr = p1.pressure + (p2.pressure - p1.pressure) * t;
        const r = this._stampDab(x, y, pr);
        updateStepBounds(x, y, r);
      }
    }

    if (stepMinX !== Infinity) {
      this._stepDirtyRect = {
        minX: Math.floor(stepMinX),
        minY: Math.floor(stepMinY),
        maxX: Math.ceil(stepMaxX),
        maxY: Math.ceil(stepMaxY),
      };
      this._expandDirtyRect(this._stepDirtyRect);
      return this._stepDirtyRect;
    }

    return null;
  }

  /**
   * Finalize and end the stroke.
   *
   * @returns {{ points: Array, dirtyRect: { minX: number, minY: number, maxX: number, maxY: number } | null }}
   */
  endStroke() {
    if (!this._isPainting) {
      return { points: [], dirtyRect: null };
    }

    // Flush final tail segment if more than 2 points
    const len = this._points.length;
    if (len >= 3) {
      const p1 = this._points[len - 2];
      const p2 = this._points[len - 1];
      const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
      const dist = Math.hypot(p2.x - mid.x, p2.y - mid.y);
      const r = this._computeRadius(p2.pressure);
      const step = Math.max(1, r * 0.2);
      const numSteps = Math.max(1, Math.ceil(dist / step));

      for (let i = 1; i <= numSteps; i++) {
        const t = i / numSteps;
        const x = mid.x + (p2.x - mid.x) * t;
        const y = mid.y + (p2.y - mid.y) * t;
        this._stampDab(x, y, p2.pressure);
      }
    }

    this._isPainting = false;
    const finalResult = {
      points: [...this._points],
      dirtyRect: this._dirtyRect ? { ...this._dirtyRect } : null,
    };

    this._points = [];
    this._targetCanvas = null;
    this._targetCtx = null;
    return finalResult;
  }

  _computeRadius(pressure) {
    const baseSize = this._brush.size;
    // Stylus pressure scale (0.3 to 1.0)
    const factor = pressure > 0 ? 0.3 + 0.7 * Math.min(1, Math.max(0, pressure)) : 1;
    return Math.max(1, (baseSize * factor) / 2);
  }

  _stampDab(x, y, pressure) {
    if (!this._targetCtx) return 1;

    const r = this._computeRadius(pressure);
    const d = r * 2;
    const isEraser = this._brush.tool === 'eraser';

    const stamp = this.getStamp(
      d,
      this._brush.hardness,
      this._brush.color,
      this._brush.opacity,
      isEraser
    );

    this._targetCtx.save();
    if (isEraser) {
      this._targetCtx.globalCompositeOperation = 'destination-out';
    } else {
      this._targetCtx.globalCompositeOperation = 'source-over';
    }

    if (stamp && typeof this._targetCtx.drawImage === 'function') {
      this._targetCtx.drawImage(stamp, x - r, y - r, d, d);
    } else {
      // Fallback for mock environments without real 2D context
      this._targetCtx.beginPath?.();
      this._targetCtx.arc?.(x, y, r, 0, Math.PI * 2);
      this._targetCtx.fill?.();
    }

    this._targetCtx.restore();
    return r;
  }

  _expandDirtyRect(bounds) {
    if (!bounds) return;
    if (!this._dirtyRect) {
      this._dirtyRect = { ...bounds };
      return;
    }
    this._dirtyRect.minX = Math.min(this._dirtyRect.minX, bounds.minX);
    this._dirtyRect.minY = Math.min(this._dirtyRect.minY, bounds.minY);
    this._dirtyRect.maxX = Math.max(this._dirtyRect.maxX, bounds.maxX);
    this._dirtyRect.maxY = Math.max(this._dirtyRect.maxY, bounds.maxY);
  }
}
