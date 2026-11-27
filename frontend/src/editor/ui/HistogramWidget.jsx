import { useEffect, useRef, useState } from 'react';
import './CurvesLevels.css';

const CHANNELS = [
  { id: 'rgb', label: 'RGB' },
  { id: 'r', label: 'R' },
  { id: 'g', label: 'G' },
  { id: 'b', label: 'B' },
];

/**
 * HistogramWidget — renders RGB + per-channel histogram for the selected layer,
 * updating live after adjustments.
 */
export function HistogramWidget({ histogram }) {
  const [channel, setChannel] = useState('rgb');
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Subtle quarter grid lines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
    ctx.lineWidth = 1;
    for (let q = 1; q < 4; q++) {
      const gx = (w * q) / 4;
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
      ctx.stroke();
    }

    if (!histogram || !histogram.totalPixels) return;

    const drawChannel = (bins, fillStyle, strokeStyle) => {
      let maxBin = 1;
      // Ignore extreme spikes at 0/255 slightly if needed, or use true max
      for (let i = 0; i < 256; i++) {
        if (bins[i] > maxBin) maxBin = bins[i];
      }

      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let i = 0; i < 256; i++) {
        const x = (i / 255) * w;
        const norm = bins[i] / maxBin;
        const y = h - norm * (h - 4);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fillStyle = fillStyle;
      ctx.fill();

      ctx.beginPath();
      for (let i = 0; i < 256; i++) {
        const x = (i / 255) * w;
        const norm = bins[i] / maxBin;
        const y = h - norm * (h - 4);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = 1;
      ctx.stroke();
    };

    if (channel === 'rgb') {
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      drawChannel(histogram.r, 'rgba(239, 68, 68, 0.35)', 'rgba(239, 68, 68, 0.7)');
      drawChannel(histogram.g, 'rgba(16, 185, 129, 0.35)', 'rgba(16, 185, 129, 0.7)');
      drawChannel(histogram.b, 'rgba(59, 130, 246, 0.35)', 'rgba(59, 130, 246, 0.7)');
      ctx.restore();
      drawChannel(histogram.lum, 'rgba(255, 255, 255, 0.14)', 'rgba(255, 255, 255, 0.65)');
    } else if (channel === 'r') {
      drawChannel(histogram.r, 'rgba(239, 68, 68, 0.45)', '#ef4444');
    } else if (channel === 'g') {
      drawChannel(histogram.g, 'rgba(16, 185, 129, 0.45)', '#10b981');
    } else if (channel === 'b') {
      drawChannel(histogram.b, 'rgba(59, 130, 246, 0.45)', '#3b82f6');
    }
  }, [histogram, channel]);

  return (
    <div className="cl-box" aria-label="Layer histogram">
      <div className="cl-header-row">
        <span className="props-panel__adj-label" style={{ fontWeight: 600 }}>
          Histogram
        </span>
        <div className="cl-channels" role="tablist" aria-label="Histogram channel">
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
      </div>

      <canvas
        ref={canvasRef}
        width={256}
        height={84}
        className="cl-histogram-canvas"
      />
    </div>
  );
}
