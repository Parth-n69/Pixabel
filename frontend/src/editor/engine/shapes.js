/**
 * @module shapes.js
 * Mathematical geometry, Fabric object factories, and Canvas 2D vector renderers
 * for all shape kinds in the Pixabel image editor:
 * - rectangle (with corner radius)
 * - ellipse
 * - triangle
 * - line
 * - arrow (with customizable arrowhead)
 * - star (with points and inner radius ratio)
 * - polygon (with customizable sides)
 * - sticker (vector SVG paths)
 */

import { Rect, Ellipse, Triangle, Line, Polygon, Path } from 'fabric';
import { createFabricGradient, create2DGradient, isGradient } from './gradients.js';

/**
 * Generate points for a regular polygon inscribed in a bounding box (0, 0, width, height).
 *
 * @param {number} width
 * @param {number} height
 * @param {number} sides
 * @returns {Array<{x: number, y: number}>}
 */
export function generatePolygonPoints(width, height, sides = 5) {
  const n = Math.max(3, Math.min(32, Math.round(sides) || 5));
  const rx = Math.max(0.1, width / 2);
  const ry = Math.max(0.1, height / 2);
  const cx = rx;
  const cy = ry;

  const points = [];
  const startAngle = -Math.PI / 2; // Start pointing straight up
  const step = (Math.PI * 2) / n;

  for (let i = 0; i < n; i++) {
    const angle = startAngle + i * step;
    points.push({
      x: Math.round((cx + rx * Math.cos(angle)) * 100) / 100,
      y: Math.round((cy + ry * Math.sin(angle)) * 100) / 100,
    });
  }

  return points;
}

/**
 * Generate SVG path string for a regular polygon.
 *
 * @param {number} width
 * @param {number} height
 * @param {number} sides
 * @returns {string}
 */
export function generatePolygonSvgPath(width, height, sides = 5) {
  const pts = generatePolygonPoints(width, height, sides);
  if (!pts.length) return '';
  return `M ${pts[0].x} ${pts[0].y} ` + pts.slice(1).map((p) => `L ${p.x} ${p.y}`).join(' ') + ' Z';
}

/**
 * Generate points for a star with outer and inner radius inscribed in (0, 0, width, height).
 *
 * @param {number} width
 * @param {number} height
 * @param {number} points - Number of outer spikes (default: 5)
 * @param {number} innerRatio - Ratio of inner radius to outer radius (default: 0.4)
 * @returns {Array<{x: number, y: number}>}
 */
export function generateStarPoints(width, height, points = 5, innerRatio = 0.4) {
  const p = Math.max(3, Math.min(32, Math.round(points) || 5));
  const ratio = Math.max(0.05, Math.min(0.95, innerRatio ?? 0.4));
  const rx = Math.max(0.1, width / 2);
  const ry = Math.max(0.1, height / 2);
  const irx = rx * ratio;
  const iry = ry * ratio;
  const cx = rx;
  const cy = ry;

  const totalPoints = p * 2;
  const startAngle = -Math.PI / 2; // Top spike points up
  const step = Math.PI / p;

  const result = [];
  for (let i = 0; i < totalPoints; i++) {
    const angle = startAngle + i * step;
    const currentRx = i % 2 === 0 ? rx : irx;
    const currentRy = i % 2 === 0 ? ry : iry;
    result.push({
      x: Math.round((cx + currentRx * Math.cos(angle)) * 100) / 100,
      y: Math.round((cy + currentRy * Math.sin(angle)) * 100) / 100,
    });
  }

  return result;
}

/**
 * Generate SVG path string for a star.
 *
 * @param {number} width
 * @param {number} height
 * @param {number} points
 * @param {number} innerRatio
 * @returns {string}
 */
export function generateStarSvgPath(width, height, points = 5, innerRatio = 0.4) {
  const pts = generateStarPoints(width, height, points, innerRatio);
  if (!pts.length) return '';
  return `M ${pts[0].x} ${pts[0].y} ` + pts.slice(1).map((p) => `L ${p.x} ${p.y}`).join(' ') + ' Z';
}

/**
 * Generate SVG path string for an arrow pointing horizontally from left to right.
 *
 * @param {number} width
 * @param {number} height
 * @param {'end'|'start'|'both'|'none'} [arrowhead='end']
 * @returns {string}
 */
export function generateArrowSvgPath(width, height, arrowhead = 'end') {
  const w = Math.max(10, width);
  const h = Math.max(10, height);
  const headLen = Math.min(w * 0.45, Math.max(h * 0.8, 20));
  const shaftH = Math.max(2, h * 0.35);
  const topShaft = (h - shaftH) / 2;
  const botShaft = (h + shaftH) / 2;

  if (arrowhead === 'both') {
    return [
      `M ${headLen} ${topShaft}`,
      `L ${w - headLen} ${topShaft}`,
      `L ${w - headLen} 0`,
      `L ${w} ${h / 2}`,
      `L ${w - headLen} ${h}`,
      `L ${w - headLen} ${botShaft}`,
      `L ${headLen} ${botShaft}`,
      `L ${headLen} ${h}`,
      `L 0 ${h / 2}`,
      `L ${headLen} 0`,
      'Z',
    ].join(' ');
  }

  if (arrowhead === 'start') {
    return [
      `M ${headLen} ${topShaft}`,
      `L ${w} ${topShaft}`,
      `L ${w} ${botShaft}`,
      `L ${headLen} ${botShaft}`,
      `L ${headLen} ${h}`,
      `L 0 ${h / 2}`,
      `L ${headLen} 0`,
      'Z',
    ].join(' ');
  }

  if (arrowhead === 'none') {
    return `M 0 ${topShaft} L ${w} ${topShaft} L ${w} ${botShaft} L 0 ${botShaft} Z`;
  }

  // Default: 'end'
  return [
    `M 0 ${topShaft}`,
    `L ${w - headLen} ${topShaft}`,
    `L ${w - headLen} 0`,
    `L ${w} ${h / 2}`,
    `L ${w - headLen} ${h}`,
    `L ${w - headLen} ${botShaft}`,
    `L 0 ${botShaft}`,
    'Z',
  ].join(' ');
}

/**
 * Compute geometry fingerprint string to identify when a Fabric shape must be reconstructed.
 *
 * @param {object} layer
 * @returns {string}
 */
export function getShapeGeometryKey(layer) {
  const kind = layer.shapeKind || layer.shape || 'rectangle';
  return [
    kind,
    layer.width || 0,
    layer.height || 0,
    layer.cornerRadius || 0,
    layer.points || 5,
    layer.sides || 5,
    layer.innerRatio ?? 0.4,
    layer.arrowhead || 'end',
    layer.svgPath || '',
    layer.viewBox || '',
  ].join('::');
}

/**
 * Create a Fabric.js object for a shape or sticker layer.
 *
 * @param {object} layer
 * @returns {import('fabric').FabricObject}
 */
export function createFabricShape(layer) {
  const kind = layer.shapeKind || layer.shape || 'rectangle';
  const width = Math.max(1, layer.width || 100);
  const height = Math.max(1, layer.height || 100);

  const fill = isGradient(layer.fill)
    ? createFabricGradient(layer.fill, width, height)
    : (!layer.fill || layer.fill === 'none' ? 'transparent' : layer.fill);
  const hasStroke = Boolean(layer.stroke) && layer.stroke !== 'none' && layer.stroke !== 'transparent';
  const strokeWidth = layer.strokeWidth || 0;
  const stroke = hasStroke && strokeWidth > 0 ? layer.stroke : null;

  const baseOpts = {
    originX: 'left',
    originY: 'top',
    left: layer.x || 0,
    top: layer.y || 0,
    scaleX: layer.scaleX ?? 1,
    scaleY: layer.scaleY ?? 1,
    angle: layer.rotation || 0,
    flipX: Boolean(layer.flipX),
    flipY: Boolean(layer.flipY),
    opacity: layer.opacity ?? 1,
    visible: layer.visible ?? true,
    fill,
    stroke,
    strokeWidth,
    strokeUniform: true,
    objectCaching: false,
    selectable: !layer.locked,
    evented: !layer.locked,
  };

  let obj;

  switch (kind) {
    case 'rectangle': {
      const cr = Math.min(layer.cornerRadius || 0, Math.min(width, height) / 2);
      obj = new Rect({
        ...baseOpts,
        width,
        height,
        rx: cr,
        ry: cr,
      });
      break;
    }

    case 'ellipse':
    case 'circle': {
      obj = new Ellipse({
        ...baseOpts,
        rx: Math.max(0.5, width / 2),
        ry: Math.max(0.5, height / 2),
      });
      break;
    }

    case 'triangle': {
      obj = new Triangle({
        ...baseOpts,
        width,
        height,
      });
      break;
    }

    case 'line': {
      obj = new Line([0, 0, width, height], {
        ...baseOpts,
        stroke: stroke || fill || '#d4af37',
        strokeWidth: Math.max(1, strokeWidth || 3),
        fill: 'transparent',
      });
      break;
    }

    case 'star': {
      const pts = generateStarPoints(width, height, layer.points || 5, layer.innerRatio ?? 0.4);
      obj = new Polygon(pts, {
        ...baseOpts,
      });
      break;
    }

    case 'polygon': {
      const pts = generatePolygonPoints(width, height, layer.sides || layer.points || 5);
      obj = new Polygon(pts, {
        ...baseOpts,
      });
      break;
    }

    case 'arrow': {
      const arrowPath = generateArrowSvgPath(width, height, layer.arrowhead || 'end');
      obj = new Path(arrowPath, {
        ...baseOpts,
      });
      break;
    }

    case 'sticker':
    default: {
      const svgPath = layer.svgPath || 'M 0,0 L 100,0 L 100,100 L 0,100 Z';
      obj = new Path(svgPath, {
        ...baseOpts,
      });

      // Scale sticker to match requested width and height based on its native bounds
      const nativeW = Math.max(0.1, obj.width || 100);
      const nativeH = Math.max(0.1, obj.height || 100);
      obj._scaleFactorX = width / nativeW;
      obj._scaleFactorY = height / nativeH;

      obj.set({
        scaleX: (layer.scaleX ?? 1) * obj._scaleFactorX,
        scaleY: (layer.scaleY ?? 1) * obj._scaleFactorY,
      });
      break;
    }
  }

  if (!obj._scaleFactorX) {
    obj._scaleFactorX = 1;
    obj._scaleFactorY = 1;
  }

  obj._layerId = layer.id;
  obj._isShape = true;
  obj._shapeKind = kind;
  obj._shapeGeomKey = getShapeGeometryKey(layer);

  return obj;
}

/**
 * Draw a shape or sticker layer directly to a Canvas 2D context using true vector paths.
 * Renders crisp and sharp at any scale or export resolution (1x, 2x, 4096px).
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} layer
 */
export function drawShapeLayerToCtx(ctx, layer) {
  if (!layer || layer.type !== 'shape') return;

  ctx.save();
  ctx.globalAlpha = layer.opacity ?? 1;
  ctx.globalCompositeOperation =
    layer.blendMode === 'normal' || !layer.blendMode ? 'source-over' : layer.blendMode;

  ctx.translate(layer.x || 0, layer.y || 0);
  if (layer.rotation) {
    ctx.rotate((layer.rotation * Math.PI) / 180);
  }
  const sx = (layer.scaleX ?? 1) * (layer.flipX ? -1 : 1);
  const sy = (layer.scaleY ?? 1) * (layer.flipY ? -1 : 1);
  ctx.scale(sx, sy);

  const kind = layer.shapeKind || layer.shape || 'rectangle';
  const w = Math.max(0.1, layer.width || 100);
  const h = Math.max(0.1, layer.height || 100);

  const fill = layer.fill;
  const hasFill = Boolean(fill) && fill !== 'transparent' && fill !== 'none';
  const stroke = layer.stroke;
  const strokeWidth = layer.strokeWidth || 0;
  const hasStroke = Boolean(stroke) && strokeWidth > 0 && stroke !== 'transparent' && stroke !== 'none';

  if (hasFill) {
    ctx.fillStyle = create2DGradient(ctx, fill, w, h);
  }
  if (hasStroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = strokeWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }

  if (kind === 'sticker' || (kind !== 'arrow' && layer.svgPath)) {
    const svgPath = layer.svgPath || '';
    if (svgPath && typeof Path2D !== 'undefined') {
      const p2d = new Path2D(svgPath);
      const [vbX, vbY, vbW, vbH] = (layer.viewBox || '0 0 100 100').split(' ').map(Number);
      ctx.scale(w / (vbW || 100), h / (vbH || 100));
      ctx.translate(-(vbX || 0), -(vbY || 0));
      if (hasFill) ctx.fill(p2d);
      if (hasStroke) ctx.stroke(p2d);
      ctx.restore();
      return;
    }
  }

  if (kind === 'arrow') {
    const arrowPath = generateArrowSvgPath(w, h, layer.arrowhead || 'end');
    if (typeof Path2D !== 'undefined') {
      const p2d = new Path2D(arrowPath);
      if (hasFill) ctx.fill(p2d);
      if (hasStroke) ctx.stroke(p2d);
      ctx.restore();
      return;
    }
  }

  ctx.beginPath();

  if (kind === 'rectangle') {
    const cr = Math.min(layer.cornerRadius || 0, Math.min(w, h) / 2);
    if (cr > 0 && typeof ctx.roundRect === 'function') {
      ctx.roundRect(0, 0, w, h, [cr]);
    } else if (cr > 0) {
      ctx.moveTo(cr, 0);
      ctx.lineTo(w - cr, 0);
      ctx.quadraticCurveTo(w, 0, w, cr);
      ctx.lineTo(w, h - cr);
      ctx.quadraticCurveTo(w, h, w - cr, h);
      ctx.lineTo(cr, h);
      ctx.quadraticCurveTo(0, h, 0, h - cr);
      ctx.lineTo(0, cr);
      ctx.quadraticCurveTo(0, 0, cr, 0);
      ctx.closePath();
    } else {
      ctx.rect(0, 0, w, h);
    }
  } else if (kind === 'ellipse' || kind === 'circle') {
    const rx = w / 2;
    const ry = h / 2;
    if (typeof ctx.ellipse === 'function') {
      ctx.ellipse(rx, ry, rx, ry, 0, 0, Math.PI * 2);
    } else {
      ctx.arc(rx, ry, Math.min(rx, ry), 0, Math.PI * 2);
    }
  } else if (kind === 'triangle') {
    ctx.moveTo(w / 2, 0);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
  } else if (kind === 'line') {
    ctx.moveTo(0, 0);
    ctx.lineTo(w, h);
  } else if (kind === 'star') {
    const pts = generateStarPoints(w, h, layer.points || 5, layer.innerRatio ?? 0.4);
    if (pts.length > 0) {
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x, pts[i].y);
      }
      ctx.closePath();
    }
  } else if (kind === 'polygon') {
    const pts = generatePolygonPoints(w, h, layer.sides || layer.points || 5);
    if (pts.length > 0) {
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x, pts[i].y);
      }
      ctx.closePath();
    }
  } else {
    // Generic fallback: rect
    ctx.rect(0, 0, w, h);
  }

  if (kind !== 'line') {
    if (hasFill) ctx.fill();
  }
  if (hasStroke || kind === 'line') {
    ctx.stroke();
  }

  ctx.restore();
}
