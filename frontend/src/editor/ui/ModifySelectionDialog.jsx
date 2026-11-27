import { useState } from 'react';
import {
  growMask,
  shrinkMask,
  smoothMask,
  featherMask,
} from '../engine/magicWandEngine.js';
import { createSelectionFromMask } from '../engine/selectionEngine.js';

const LABELS = {
  grow: 'Grow Selection',
  shrink: 'Shrink Selection',
  smooth: 'Smooth Selection',
  feather: 'Feather Selection',
};

/**
 * ModifySelectionDialog — Grow, Shrink, Smooth, or Feather active selection
 * by a radius in pixels. Apply records ONE undoable history step.
 */
export function ModifySelectionDialog({ mode, onClose, store }) {
  const [radius, setRadius] = useState(mode === 'feather' ? 6 : 4);

  if (!mode) return null;

  const handleApply = () => {
    const sel = store?.getState().selection;
    if (!sel) {
      onClose?.();
      return;
    }

    const r = Math.max(1, Math.min(100, Math.round(radius)));
    let nextMask = sel.mask;
    if (mode === 'grow') nextMask = growMask(sel.mask, sel.width, sel.height, r);
    else if (mode === 'shrink') nextMask = shrinkMask(sel.mask, sel.width, sel.height, r);
    else if (mode === 'smooth') nextMask = smoothMask(sel.mask, sel.width, sel.height, r);
    else if (mode === 'feather') nextMask = featherMask(sel.mask, sel.width, sel.height, r);

    const nextSel = createSelectionFromMask(nextMask, sel.width, sel.height);
    store.getState().setSelection(nextSel);
    onClose?.();
  };

  return (
    <div
      className="shortcuts-modal-overlay"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="modify-sel-title"
    >
      <div
        className="shortcuts-modal-card"
        style={{ maxWidth: '360px' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shortcuts-modal-header">
          <h2 id="modify-sel-title" style={{ fontSize: '16px', fontWeight: 600 }}>
            {LABELS[mode] || 'Modify Selection'}
          </h2>
          <button
            type="button"
            className="editor-btn editor-btn--icon editor-btn--ghost"
            onClick={onClose}
            aria-label="Close Modify Selection dialog"
          >
            ✕
          </button>
        </div>

        <div className="shortcuts-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div className="cl-levels-row">
            <div className="cl-levels-label-row">
              <label htmlFor="ms-radius">Radius (px)</label>
              <input
                type="number"
                min="1"
                max="100"
                value={radius}
                onChange={(e) => setRadius(Math.max(1, Math.min(100, parseInt(e.target.value, 10) || 1)))}
                className="cl-levels-num"
              />
            </div>
            <input
              id="ms-radius"
              type="range"
              min="1"
              max="50"
              step="1"
              value={Math.min(50, radius)}
              onChange={(e) => setRadius(Number(e.target.value))}
              className="props-panel__slider"
            />
          </div>
        </div>

        <div className="shortcuts-modal-footer">
          <button type="button" className="editor-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="editor-btn editor-btn--gold" onClick={handleApply}>
            Apply
          </button>
        </div>
      </div>
    </div>
  );
}
