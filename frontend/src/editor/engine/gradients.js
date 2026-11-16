/**
 * @module gradients.js
 * Linear and Radial Gradient engine for Pixabel:
 * - 2 to 5 color stops with position (0 to 1) and alpha
 * - Angle control for linear gradients (0° to 360°)
 * - Fabric.js Gradient conversion
 * - HTML5 Canvas 2D Gradient conversion
 * - CSS gradient strings for live UI preview
 * - Curated luxury presets
 */

import { Gradient } from 'fabric';

export const GRADIENT_PRESETS = Object.freeze([
  {
    name: 'Sunset Gold',
    gradient: {
      type: 'linear',
      angle: 90,
      colorStops: [
        { offset: 0, color: '#F59E0B' },
        { offset: 0.5, color: '#D4AF37' },
        { offset: 1, color: '#1A1A1E' },
      ],
    },
  },
  {
    name: 'Midnight Luxe',
    gradient: {
      type: 'linear',
      angle: 135,
      colorStops: [
        { offset: 0, color: '#2A2A32' },
        { offset: 1, color: '#0D0D11' },
      ],
    },
  },
  {
    name: 'Rose Gold',
    gradient: {
      type: 'linear',
      angle: 45,
      colorStops: [
        { offset: 0, color: '#E8B4B8' },
        { offset: 0.6, color: '#B76E79' },
        { offset: 1, color: '#3A1E24' },
      ],
    },
  },
  {
    name: 'Cyber Neon',
    gradient: {
      type: 'radial',
      angle: 0,
      colorStops: [
        { offset: 0, color: '#3B82F6' },
        { offset: 0.7, color: '#1D4ED8' },
        { offset: 1, color: '#090D16' },
      ],
    },
  },
  {
    name: 'Emerald Aurora',
    gradient: {
      type: 'linear',
      angle: 90,
      colorStops: [
        { offset: 0, color: '#34D399' },
        { offset: 0.5, color: '#10B981' },
        { offset: 1, color: '#064E3B' },
      ],
    },
  },
  {
    name: 'Radial Spotlight',
    gradient: {
      type: 'radial',
      angle: 0,
      colorStops: [
        { offset: 0, color: '#FFFFFF' },
        { offset: 0.4, color: '#D4AF37' },
        { offset: 1, color: '#1A1A1E' },
      ],
    },
  },
]);

/**
 * Check whether a value is a valid Gradient object.
 *
 * @param {*} val
 * @returns {boolean}
 */
export function isGradient(val) {
  return Boolean(
    val &&
      typeof val === 'object' &&
      (val.type === 'linear' || val.type === 'radial') &&
      Array.isArray(val.colorStops) &&
      val.colorStops.length >= 2
  );
}

/**
 * Create a default linear gradient.
 *
 * @returns {object}
 */
export function createDefaultLinearGradient() {
  return {
    type: 'linear',
    angle: 90,
    colorStops: [
      { offset: 0, color: '#D4AF37' },
      { offset: 1, color: '#1A1A1E' },
    ],
  };
}

/**
 * Create a default radial gradient.
 *
 * @returns {object}
 */
export function createDefaultRadialGradient() {
  return {
    type: 'radial',
    angle: 0,
    colorStops: [
      { offset: 0, color: '#F3E5AB' },
      { offset: 1, color: '#1A1A1E' },
    ],
  };
}

/**
 * Normalize and constrain gradient stops to 2–5 stops and sorted offsets.
 *
 * @param {object} grad
 * @returns {object}
 */
export function normalizeGradient(grad) {
  if (!isGradient(grad)) {
    return createDefaultLinearGradient();
  }

  const type = grad.type === 'radial' ? 'radial' : 'linear';
  const angle = typeof grad.angle === 'number' ? ((Math.round(grad.angle) % 360) + 360) % 360 : 90;

  let stops = [...grad.colorStops]
    .map((s) => ({
      offset: Math.max(0, Math.min(1, Math.round((Number(s.offset) || 0) * 100) / 100)),
      color: s.color || '#D4AF37',
    }))
    .sort((a, b) => a.offset - b.offset);

  if (stops.length < 2) {
    stops = [
      { offset: 0, color: stops[0]?.color || '#D4AF37' },
      { offset: 1, color: '#1A1A1E' },
    ];
  } else if (stops.length > 5) {
    stops = stops.slice(0, 5);
  }

  return {
    type,
    angle,
    colorStops: stops,
  };
}

/**
 * Convert a gradient object to a CSS gradient string for live preview.
 *
 * @param {object} grad
 * @returns {string} e.g. "linear-gradient(90deg, #D4AF37 0%, #1A1A1E 100%)"
 */
export function gradientToCss(grad) {
  if (!isGradient(grad)) {
    return typeof grad === 'string' ? grad : '#D4AF37';
  }

  const g = normalizeGradient(grad);
  const stopStr = g.colorStops
    .map((s) => `${s.color} ${Math.round(s.offset * 100)}%`)
    .join(', ');

  if (g.type === 'radial') {
    return `radial-gradient(circle, ${stopStr})`;
  }

  return `linear-gradient(${g.angle}deg, ${stopStr})`;
}

/**
 * Create a Fabric.js Gradient instance.
 *
 * @param {object} grad
 * @param {number} width
 * @param {number} height
 * @returns {import('fabric').Gradient}
 */
export function createFabricGradient(grad, width = 100, height = 100) {
  const g = normalizeGradient(grad);
  const w = Math.max(1, width);
  const h = Math.max(1, height);

  if (g.type === 'radial') {
    const cx = w / 2;
    const cy = h / 2;
    const r = Math.max(w, h) / 2;
    return new Gradient({
      type: 'radial',
      coords: {
        x1: cx,
        y1: cy,
        r1: 0,
        x2: cx,
        y2: cy,
        r2: r,
      },
      colorStops: g.colorStops.map((s) => ({
        offset: s.offset,
        color: s.color,
      })),
    });
  }

  // Linear gradient: angle converted to bounding vector
  const rad = (g.angle * Math.PI) / 180;
  const cx = w / 2;
  const cy = h / 2;
  const halfLen = Math.max(w, h) / 2;

  const dx = Math.sin(rad) * halfLen;
  const dy = -Math.cos(rad) * halfLen;

  return new Gradient({
    type: 'linear',
    coords: {
      x1: Math.round(cx - dx),
      y1: Math.round(cy - dy),
      x2: Math.round(cx + dx),
      y2: Math.round(cy + dy),
    },
    colorStops: g.colorStops.map((s) => ({
      offset: s.offset,
      color: s.color,
    })),
  });
}

/**
 * Create a standard HTML5 Canvas 2D Gradient (for Canvas 2D contexts and export).
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} grad
 * @param {number} width
 * @param {number} height
 * @returns {CanvasGradient|string}
 */
export function create2DGradient(ctx, grad, width = 100, height = 100) {
  if (!isGradient(grad)) {
    return typeof grad === 'string' ? grad : '#D4AF37';
  }
  if (!ctx || typeof ctx.createLinearGradient !== 'function') {
    return grad.colorStops?.[0]?.color || '#D4AF37';
  }

  const g = normalizeGradient(grad);
  const w = Math.max(1, width);
  const h = Math.max(1, height);

  let canvasGrad;
  if (g.type === 'radial') {
    const cx = w / 2;
    const cy = h / 2;
    const r = Math.max(w, h) / 2;
    canvasGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
  } else {
    const rad = (g.angle * Math.PI) / 180;
    const cx = w / 2;
    const cy = h / 2;
    const halfLen = Math.max(w, h) / 2;

    const dx = Math.sin(rad) * halfLen;
    const dy = -Math.cos(rad) * halfLen;

    canvasGrad = ctx.createLinearGradient(
      Math.round(cx - dx),
      Math.round(cy - dy),
      Math.round(cx + dx),
      Math.round(cy + dy)
    );
  }

  for (const stop of g.colorStops) {
    try {
      canvasGrad.addColorStop(stop.offset, stop.color);
    } catch {
      // fallback if color string unparseable
      canvasGrad.addColorStop(stop.offset, '#D4AF37');
    }
  }

  return canvasGrad;
}
