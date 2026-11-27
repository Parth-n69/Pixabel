import { useState } from 'react';
import { ColorPicker, parseColor } from './ColorPicker.jsx';
import { runColorRangeAsync } from '../engine/magicWandClient.js';
import { createSelectionFromMask } from '../engine/selectionEngine.js';

/**
 * ColorRangeDialog — Non-contiguous global Color Range selection.
 * Apply runs in the Web Worker and records ONE undoable history step.
 */
export function ColorRangeDialog({
  isOpen,
  onClose,
  store,
  viewportRef,
  defaultColor = '#d4af37',
}) {
  const [targetColor, setTargetColor] = useState(defaultColor);
  const [tolerance, setTolerance] = useState(32);
  const [isApplying, setIsApplying] = useState(false);

  if (!isOpen) return null;

  const handleApply = async () => {
    if (!store || isApplying) return;
    setIsApplying(true);
    try {
      const adapter = viewportRef?.current?.adapter;
      const sampled = adapter?.sampleArtboardPixels(true);
      if (sampled) {
        const parsed = parseColor(targetColor);
        const mask = await runColorRangeAsync(
          sampled.data,
          sampled.width,
          sampled.height,
          parsed,
          tolerance
        );
        const nextSel = createSelectionFromMask(mask, sampled.width, sampled.height);
        store.getState().setSelection(nextSel);
      }
      onClose?.();
    } finally {
      setIsApplying(false);
    }
  };

  return (
    <div
      className="shortcuts-modal-overlay"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="color-range-title"
    >
      <div
        className="shortcuts-modal-card"
        style={{ maxWidth: '400px' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shortcuts-modal-header">
          <h2 id="color-range-title" style={{ fontSize: '16px', fontWeight: 600 }}>
            Select Color Range
          </h2>
          <button
            type="button"
            className="editor-btn editor-btn--icon editor-btn--ghost"
            onClick={onClose}
            aria-label="Close Color Range dialog"
          >
            ✕
          </button>
        </div>

        <div className="shortcuts-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Sampled Color</span>
            <ColorPicker
              value={targetColor}
              label="Target Color"
              onChange={(c) => setTargetColor(c)}
            />
          </div>

          <div className="cl-levels-row">
            <div className="cl-levels-label-row">
              <label htmlFor="cr-tolerance">Fuzziness / Tolerance</label>
              <span className="props-panel__pct">{tolerance}</span>
            </div>
            <input
              id="cr-tolerance"
              type="range"
              min="0"
              max="100"
              step="1"
              value={tolerance}
              onChange={(e) => setTolerance(Number(e.target.value))}
              className="props-panel__slider"
            />
          </div>

          <p style={{ fontSize: '11px', color: 'var(--text-muted)', margin: 0 }}>
            Selects all matching pixels globally across the entire artboard.
          </p>
        </div>

        <div className="shortcuts-modal-footer">
          <button type="button" className="editor-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="editor-btn editor-btn--gold"
            disabled={isApplying}
            onClick={handleApply}
          >
            {isApplying ? 'Selecting…' : 'Select Range'}
          </button>
        </div>
      </div>
    </div>
  );
}
