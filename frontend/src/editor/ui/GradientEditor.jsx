import { useState, useEffect } from 'react';
import {
  normalizeGradient,
  gradientToCss,
  createDefaultLinearGradient,
  createDefaultRadialGradient,
  GRADIENT_PRESETS,
} from '../engine/gradients.js';
import { ColorPicker } from './ColorPicker.jsx';
import './GradientEditor.css';

/**
 * GradientEditor Component:
 * - Linear and radial modes
 * - 2 to 5 color stops with positions (0 to 1) and alpha
 * - Angle control for linear gradients (0° to 360°)
 * - Live preview bar
 * - Preset chips
 */
export function GradientEditor({
  value,
  onChange,
  disabled = false,
}) {
  const [grad, setGrad] = useState(() => normalizeGradient(value));

  useEffect(() => {
    if (value) {
      setGrad(normalizeGradient(value));
    }
  }, [value]);

  const update = (updates) => {
    const next = normalizeGradient({ ...grad, ...updates });
    setGrad(next);
    onChange?.(next);
  };

  const setType = (type) => {
    if (type === grad.type) return;
    update({ type });
  };

  const setAngle = (angle) => {
    update({ angle: Number(angle) || 0 });
  };

  const handleStopChange = (index, updates) => {
    const stops = [...grad.colorStops];
    stops[index] = { ...stops[index], ...updates };
    update({ colorStops: stops });
  };

  const handleAddStop = () => {
    if (grad.colorStops.length >= 5) return;
    const stops = [...grad.colorStops];
    // Find midpoint gap
    let newOffset = 0.5;
    if (stops.length >= 2) {
      newOffset = Math.round(((stops[0].offset + stops[stops.length - 1].offset) / 2) * 100) / 100;
    }
    stops.push({
      offset: newOffset,
      color: '#D4AF37',
    });
    update({ colorStops: stops });
  };

  const handleRemoveStop = (index) => {
    if (grad.colorStops.length <= 2) return;
    const stops = grad.colorStops.filter((_, i) => i !== index);
    update({ colorStops: stops });
  };

  const handleApplyPreset = (preset) => {
    const next = normalizeGradient(preset.gradient);
    setGrad(next);
    onChange?.(next);
  };

  const cssPreview = gradientToCss(grad);

  return (
    <div className="gradient-editor">
      {/* ── Live Gradient Preview ── */}
      <div className="gradient-editor__preview-wrap">
        <div
          className="gradient-editor__preview-bar"
          style={{ background: cssPreview }}
          title={cssPreview}
        />
      </div>

      {/* ── Type Selector (Linear / Radial) ── */}
      <div className="gradient-editor__type-row">
        <div className="gradient-editor__type-tabs" role="radiogroup" aria-label="Gradient type">
          <button
            type="button"
            role="radio"
            aria-checked={grad.type === 'linear'}
            className={`editor-btn ${grad.type === 'linear' ? 'editor-btn--active' : ''}`}
            disabled={disabled}
            onClick={() => setType('linear')}
          >
            Linear
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={grad.type === 'radial'}
            className={`editor-btn ${grad.type === 'radial' ? 'editor-btn--active' : ''}`}
            disabled={disabled}
            onClick={() => setType('radial')}
          >
            Radial
          </button>
        </div>

        {/* ── Angle Control (Linear only) ── */}
        {grad.type === 'linear' && (
          <div className="gradient-editor__angle-ctrl">
            <span className="gradient-editor__label">Angle</span>
            <input
              type="range"
              min="0"
              max="360"
              value={grad.angle}
              disabled={disabled}
              onChange={(e) => setAngle(e.target.value)}
              className="props-panel__slider gradient-editor__angle-slider"
              aria-label="Gradient angle degrees"
            />
            <span className="gradient-editor__angle-val">{grad.angle}°</span>
          </div>
        )}
      </div>

      {/* ── Color Stops Header ── */}
      <div className="gradient-editor__sec-header">
        <span className="gradient-editor__sec-title">
          Color Stops ({grad.colorStops.length}/5)
        </span>
        <button
          type="button"
          className="editor-btn props-panel__tiny-btn"
          disabled={disabled || grad.colorStops.length >= 5}
          onClick={handleAddStop}
          title="Add a color stop (up to 5)"
        >
          + Add Stop
        </button>
      </div>

      {/* ── Color Stops List ── */}
      <div className="gradient-editor__stops-list">
        {grad.colorStops.map((stop, idx) => (
          <div key={idx} className="gradient-editor__stop-item">
            <span className="gradient-editor__stop-badge">#{idx + 1}</span>

            {/* Position slider */}
            <div className="gradient-editor__stop-pos">
              <span className="gradient-editor__pos-label">{Math.round(stop.offset * 100)}%</span>
              <input
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={stop.offset}
                disabled={disabled}
                onChange={(e) => handleStopChange(idx, { offset: parseFloat(e.target.value) })}
                className="props-panel__slider"
                aria-label={`Color stop ${idx + 1} position`}
              />
            </div>

            {/* ColorPicker for stop */}
            <div className="gradient-editor__stop-color">
              <ColorPicker
                value={stop.color}
                disabled={disabled}
                label={`Stop ${idx + 1} color`}
                onChange={(color) => handleStopChange(idx, { color })}
              />
            </div>

            {/* Delete Stop button */}
            <button
              type="button"
              className="gradient-editor__del-btn"
              disabled={disabled || grad.colorStops.length <= 2}
              onClick={() => handleRemoveStop(idx)}
              title={grad.colorStops.length <= 2 ? 'Requires at least 2 stops' : 'Delete stop'}
              aria-label={`Delete color stop ${idx + 1}`}
            >
              ✕
            </button>
          </div>
        ))}
      </div>

      {/* ── Presets ── */}
      <div className="gradient-editor__presets-wrap">
        <span className="gradient-editor__sec-title" style={{ fontSize: '11px', marginBottom: '4px', display: 'block' }}>
          Gradient Presets
        </span>
        <div className="gradient-editor__presets-chips">
          {GRADIENT_PRESETS.map((p) => (
            <button
              key={p.name}
              type="button"
              className="gradient-editor__preset-chip"
              disabled={disabled}
              onClick={() => handleApplyPreset(p)}
              title={p.name}
            >
              <div
                className="gradient-editor__preset-dot"
                style={{ background: gradientToCss(p.gradient) }}
              />
              <span>{p.name}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
