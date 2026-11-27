import { useState } from 'react';
import { DEFAULT_LEVELS, DEFAULT_LEVELS_CHANNEL } from '../document/schema.js';
import { computeAutoLevels } from '../engine/lutEngine.js';
import './CurvesLevels.css';

const CHANNELS = [
  { id: 'rgb', label: 'RGB' },
  { id: 'r', label: 'R' },
  { id: 'g', label: 'G' },
  { id: 'b', label: 'B' },
];

/**
 * LevelsEditor — Black point, Gamma, White point per channel (RGB, R, G, B)
 * with Auto Levels and Reset.
 */
export function LevelsEditor({
  levels,
  originalHistogram,
  disabled = false,
  onChange,
  onGestureStart,
  onGestureEnd,
}) {
  const [channel, setChannel] = useState('rgb');

  const safeLevels = {
    rgb: { ...DEFAULT_LEVELS_CHANNEL, ...(levels?.rgb || {}) },
    r: { ...DEFAULT_LEVELS_CHANNEL, ...(levels?.r || {}) },
    g: { ...DEFAULT_LEVELS_CHANNEL, ...(levels?.g || {}) },
    b: { ...DEFAULT_LEVELS_CHANNEL, ...(levels?.b || {}) },
  };

  const current = safeLevels[channel];

  const updateChannel = (updates) => {
    const nextCh = { ...current, ...updates };
    // Enforce black < white
    if (nextCh.black >= nextCh.white) {
      if (updates.black !== undefined) {
        nextCh.black = Math.max(0, Math.min(254, nextCh.black));
        nextCh.white = Math.min(255, Math.max(nextCh.black + 1, nextCh.white));
      } else {
        nextCh.white = Math.min(255, Math.max(1, nextCh.white));
        nextCh.black = Math.max(0, Math.min(nextCh.white - 1, nextCh.black));
      }
    }
    nextCh.gamma = Math.max(0.1, Math.min(9.99, Number(nextCh.gamma) || 1));

    onChange?.({
      ...safeLevels,
      [channel]: nextCh,
    });
  };

  const handleAuto = () => {
    if (disabled || !originalHistogram) return;
    const auto = computeAutoLevels(originalHistogram);
    onChange?.(auto);
  };

  const handleReset = () => {
    if (disabled) return;
    onChange?.({
      ...DEFAULT_LEVELS,
      rgb: { ...DEFAULT_LEVELS_CHANNEL },
      r: { ...DEFAULT_LEVELS_CHANNEL },
      g: { ...DEFAULT_LEVELS_CHANNEL },
      b: { ...DEFAULT_LEVELS_CHANNEL },
    });
  };

  return (
    <div className="cl-box" aria-label="Levels adjustment">
      <div className="cl-header-row">
        <div className="cl-channels" role="tablist" aria-label="Levels channel">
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

        <div style={{ display: 'flex', gap: '4px' }}>
          <button
            type="button"
            className="editor-btn props-panel__tiny-btn"
            disabled={disabled || !originalHistogram?.totalPixels}
            onClick={handleAuto}
            title="Auto-stretch contrast per channel"
          >
            Auto
          </button>
          <button
            type="button"
            className="editor-btn props-panel__tiny-btn"
            disabled={disabled}
            onClick={handleReset}
            title="Reset all levels channels"
          >
            Reset
          </button>
        </div>
      </div>

      <div className="cl-levels-gradient-bar" aria-hidden="true" />

      {/* Black Point */}
      <div className="cl-levels-row">
        <div className="cl-levels-label-row">
          <label htmlFor="pp-levels-black">Black Point</label>
          <input
            type="number"
            min="0"
            max="254"
            value={current.black}
            disabled={disabled}
            className="cl-levels-num"
            aria-label="Levels black point value"
            onChange={(e) => updateChannel({ black: parseInt(e.target.value, 10) || 0 })}
          />
        </div>
        <input
          id="pp-levels-black"
          type="range"
          min="0"
          max="254"
          step="1"
          value={current.black}
          disabled={disabled}
          className="props-panel__slider"
          onPointerDown={onGestureStart}
          onPointerUp={onGestureEnd}
          onChange={(e) => updateChannel({ black: parseInt(e.target.value, 10) })}
        />
      </div>

      {/* Gamma */}
      <div className="cl-levels-row">
        <div className="cl-levels-label-row">
          <label htmlFor="pp-levels-gamma">Gamma</label>
          <input
            type="number"
            min="0.1"
            max="9.99"
            step="0.05"
            value={Number(current.gamma).toFixed(2)}
            disabled={disabled}
            className="cl-levels-num"
            aria-label="Levels gamma value"
            onChange={(e) => updateChannel({ gamma: parseFloat(e.target.value) || 1 })}
          />
        </div>
        <input
          id="pp-levels-gamma"
          type="range"
          min="0.1"
          max="3.0"
          step="0.01"
          value={Math.min(3.0, current.gamma)}
          disabled={disabled}
          className="props-panel__slider"
          onPointerDown={onGestureStart}
          onPointerUp={onGestureEnd}
          onChange={(e) => updateChannel({ gamma: parseFloat(e.target.value) })}
        />
      </div>

      {/* White Point */}
      <div className="cl-levels-row">
        <div className="cl-levels-label-row">
          <label htmlFor="pp-levels-white">White Point</label>
          <input
            type="number"
            min="1"
            max="255"
            value={current.white}
            disabled={disabled}
            className="cl-levels-num"
            aria-label="Levels white point value"
            onChange={(e) => updateChannel({ white: parseInt(e.target.value, 10) || 255 })}
          />
        </div>
        <input
          id="pp-levels-white"
          type="range"
          min="1"
          max="255"
          step="1"
          value={current.white}
          disabled={disabled}
          className="props-panel__slider"
          onPointerDown={onGestureStart}
          onPointerUp={onGestureEnd}
          onChange={(e) => updateChannel({ white: parseInt(e.target.value, 10) })}
        />
      </div>
    </div>
  );
}
