import { useEffect, useRef, useState } from 'react';
import { DEFAULT_CURVES } from '../document/schema.js';
import { sampleCurveForDisplay, normalizeCurvePoints } from '../engine/lutEngine.js';
import './CurvesLevels.css';

const CHANNELS = [
  { id: 'rgb', label: 'RGB', color: '#f4f4f5' },
  { id: 'r', label: 'R', color: '#ef4444' },
  { id: 'g', label: 'G', color: '#10b981' },
  { id: 'b', label: 'B', color: '#3b82f6' },
];

const CANVAS_SIZE = 256;

/**
 * CurvesEditor — Interactive monotone cubic spline editor with draggable control points.
 * - Click to add a point
 * - Drag to move
 * - Double-click or drag out of bounds to remove interior points
 * - Channels: RGB, Red, Green, Blue, plus Reset
 */
export function CurvesEditor({
  curves,
  histogram,
  disabled = false,
  onChange,
  onGestureStart,
  onGestureEnd,
}) {
  const [channel, setChannel] = useState('rgb');
  const [hoverIdx, setHoverIdx] = useState(-1);
  const canvasRef = useRef(null);
  const dragRef = useRef({
    active: false,
    pointIndex: -1,
    points: null,
    draggedOut: false,
  });

  const safeCurves = {
    rgb: normalizeCurvePoints(curves?.rgb || DEFAULT_CURVES.rgb),
    r: normalizeCurvePoints(curves?.r || DEFAULT_CURVES.r),
    g: normalizeCurvePoints(curves?.g || DEFAULT_CURVES.g),
    b: normalizeCurvePoints(curves?.b || DEFAULT_CURVES.b),
  };

  const activePoints = safeCurves[channel];
  const activeChannelMeta = CHANNELS.find((c) => c.id === channel) || CHANNELS[0];

  // Draw curve canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = CANVAS_SIZE;
    ctx.clearRect(0, 0, size, size);

    // 1. Subtle background histogram for active channel
    if (histogram && histogram.totalPixels > 0) {
      const bins = channel === 'rgb' ? histogram.lum : histogram[channel];
      if (bins) {
        let maxBin = 1;
        for (let i = 0; i < 256; i++) {
          if (bins[i] > maxBin) maxBin = bins[i];
        }
        ctx.beginPath();
        ctx.moveTo(0, size);
        for (let i = 0; i < 256; i++) {
          const y = size - (bins[i] / maxBin) * (size * 0.55);
          ctx.lineTo(i, y);
        }
        ctx.lineTo(size, size);
        ctx.closePath();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
        ctx.fill();
      }
    }

    // 2. Grid lines (quarters)
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
    ctx.lineWidth = 1;
    for (let q = 1; q < 4; q++) {
      const pos = (size * q) / 4;
      ctx.beginPath();
      ctx.moveTo(pos, 0);
      ctx.lineTo(pos, size);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(0, pos);
      ctx.lineTo(size, pos);
      ctx.stroke();
    }

    // 3. Diagonal identity line
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
    ctx.beginPath();
    ctx.moveTo(0, size);
    ctx.lineTo(size, 0);
    ctx.stroke();
    ctx.restore();

    // 4. Monotone cubic spline curve
    const ptsToDraw =
      dragRef.current.active && dragRef.current.draggedOut && dragRef.current.points
        ? dragRef.current.points.filter((_, idx) => idx !== dragRef.current.pointIndex)
        : activePoints;

    const samples = sampleCurveForDisplay(ptsToDraw);
    ctx.beginPath();
    for (let x = 0; x < 256; x++) {
      const cy = size - 1 - samples[x];
      if (x === 0) ctx.moveTo(x, cy);
      else ctx.lineTo(x, cy);
    }
    ctx.strokeStyle = activeChannelMeta.color;
    ctx.lineWidth = 2;
    ctx.stroke();

    // 5. Control points
    ptsToDraw.forEach((pt, idx) => {
      const cx = pt.x;
      const cy = size - 1 - pt.y;
      const isHovered = idx === hoverIdx || (dragRef.current.active && idx === dragRef.current.pointIndex);
      ctx.beginPath();
      ctx.arc(cx, cy, isHovered ? 5.5 : 4.5, 0, Math.PI * 2);
      ctx.fillStyle = isHovered ? '#d4af37' : '#18181b';
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = activeChannelMeta.color;
      ctx.stroke();
    });
  }, [activePoints, activeChannelMeta, channel, histogram, hoverIdx]);

  const clientToCurve = (clientX, clientY) => {
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const rawX = ((clientX - rect.left) / (rect.width || 1)) * 255;
    const rawY = 255 - ((clientY - rect.top) / (rect.height || 1)) * 255;
    return { rawX, rawY };
  };

  const findHitPoint = (rawX, rawY, pts) => {
    let bestIdx = -1;
    let bestDist = 14; // hit radius in 0..255 space
    for (let i = 0; i < pts.length; i++) {
      const dx = pts[i].x - rawX;
      const dy = pts[i].y - rawY;
      const d = Math.hypot(dx, dy);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  };

  const commitPoints = (nextPts) => {
    onChange?.({
      ...safeCurves,
      [channel]: normalizeCurvePoints(nextPts),
    });
  };

  const handlePointerDown = (e) => {
    if (disabled) return;
    e.preventDefault();
    const canvas = canvasRef.current;
    canvas?.setPointerCapture?.(e.pointerId);

    const { rawX, rawY } = clientToCurve(e.clientX, e.clientY);
    const x = Math.max(0, Math.min(255, Math.round(rawX)));
    const y = Math.max(0, Math.min(255, Math.round(rawY)));

    const hitIdx = findHitPoint(rawX, rawY, activePoints);
    onGestureStart?.();

    if (hitIdx !== -1) {
      dragRef.current = {
        active: true,
        pointIndex: hitIdx,
        points: activePoints.map((p) => ({ ...p })),
        draggedOut: false,
      };
      setHoverIdx(hitIdx);
    } else {
      // Add new control point
      const nextPts = normalizeCurvePoints([...activePoints, { x, y }]);
      const newIdx = nextPts.findIndex((p) => p.x === x && p.y === y);
      dragRef.current = {
        active: true,
        pointIndex: newIdx !== -1 ? newIdx : 0,
        points: nextPts,
        draggedOut: false,
      };
      setHoverIdx(dragRef.current.pointIndex);
      commitPoints(nextPts);
    }
  };

  const handlePointerMove = (e) => {
    const { rawX, rawY } = clientToCurve(e.clientX, e.clientY);

    if (!dragRef.current.active) {
      const hitIdx = findHitPoint(rawX, rawY, activePoints);
      if (hitIdx !== hoverIdx) setHoverIdx(hitIdx);
      return;
    }

    const pts = dragRef.current.points;
    const idx = dragRef.current.pointIndex;
    if (!pts || idx < 0 || idx >= pts.length) return;

    // Check drag-out deletion for interior points
    const isInterior = idx > 0 && idx < pts.length - 1;
    const isOut =
      isInterior && (rawX < -20 || rawX > 275 || rawY < -20 || rawY > 275);

    if (isOut) {
      dragRef.current.draggedOut = true;
      const filtered = pts.filter((_, i) => i !== idx);
      commitPoints(filtered);
      return;
    }

    dragRef.current.draggedOut = false;

    const minX = idx === 0 ? 0 : pts[idx - 1].x + 2;
    const maxX = idx === pts.length - 1 ? 255 : pts[idx + 1].x - 2;
    const nx = Math.max(minX, Math.min(maxX, Math.round(rawX)));
    const ny = Math.max(0, Math.min(255, Math.round(rawY)));

    const nextPts = pts.map((p, i) => (i === idx ? { x: nx, y: ny } : p));
    dragRef.current.points = nextPts;
    commitPoints(nextPts);
  };

  const handlePointerUp = (e) => {
    if (!dragRef.current.active) return;
    canvasRef.current?.releasePointerCapture?.(e.pointerId);
    dragRef.current = { active: false, pointIndex: -1, points: null, draggedOut: false };
    onGestureEnd?.();
  };

  const handleDoubleClick = (e) => {
    if (disabled) return;
    const { rawX, rawY } = clientToCurve(e.clientX, e.clientY);
    const hitIdx = findHitPoint(rawX, rawY, activePoints);
    if (hitIdx > 0 && hitIdx < activePoints.length - 1 && activePoints.length > 2) {
      const nextPts = activePoints.filter((_, i) => i !== hitIdx);
      commitPoints(nextPts);
      setHoverIdx(-1);
    }
  };

  const handleReset = () => {
    if (disabled) return;
    onChange?.({
      rgb: DEFAULT_CURVES.rgb.map((p) => ({ ...p })),
      r: DEFAULT_CURVES.r.map((p) => ({ ...p })),
      g: DEFAULT_CURVES.g.map((p) => ({ ...p })),
      b: DEFAULT_CURVES.b.map((p) => ({ ...p })),
    });
  };

  return (
    <div className="cl-box" aria-label="Curves adjustment">
      <div className="cl-header-row">
        <div className="cl-channels" role="tablist" aria-label="Curves channel">
          {CHANNELS.map((c) => (
            <button
              key={c.id}
              type="button"
              role="tab"
              aria-selected={channel === c.id}
              className={`cl-ch-btn ${c.id !== 'rgb' ? `cl-ch-btn--${c.id}` : ''} ${
                channel === c.id ? 'cl-ch-btn--active' : ''
              }`}
              onClick={() => setChannel(c.id)}
            >
              {c.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          className="editor-btn props-panel__tiny-btn"
          disabled={disabled}
          onClick={handleReset}
          title="Reset all curves channels"
        >
          Reset
        </button>
      </div>

      <div className="cl-curves-canvas-wrap">
        <canvas
          ref={canvasRef}
          width={CANVAS_SIZE}
          height={CANVAS_SIZE}
          className="cl-curves-canvas"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onDoubleClick={handleDoubleClick}
        />
      </div>

      <div className="cl-curves-hint">
        Click to add point · Drag to adjust · Double-click or drag out to remove
      </div>
    </div>
  );
}
