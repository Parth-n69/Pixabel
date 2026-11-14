import { useState, useEffect, useCallback } from 'react';
import './ImageSizeDialog.css';
import './CanvasSizeDialog.css';

const MAX_DIM = 4096;

const ANCHORS = [
  { id: 'top-left', label: 'Top Left', arrow: '↖' },
  { id: 'top-center', label: 'Top Center', arrow: '↑' },
  { id: 'top-right', label: 'Top Right', arrow: '↗' },
  { id: 'middle-left', label: 'Middle Left', arrow: '←' },
  { id: 'middle-center', label: 'Center', arrow: '•' },
  { id: 'middle-right', label: 'Middle Right', arrow: '→' },
  { id: 'bottom-left', label: 'Bottom Left', arrow: '↙' },
  { id: 'bottom-center', label: 'Bottom Center', arrow: '↓' },
  { id: 'bottom-right', label: 'Bottom Right', arrow: '↘' },
];

/**
 * CanvasSizeDialog — changes the artboard boundary with a 3x3 anchor grid.
 * Layers maintain their coordinates relative to the selected anchor.
 */
export function CanvasSizeDialog({ isOpen, onClose, store, viewportRef }) {
  const [docSize, setDocSize] = useState({ width: 1920, height: 1080 });
  const [width, setWidth] = useState(1920);
  const [height, setHeight] = useState(1080);
  const [anchor, setAnchor] = useState('middle-center');

  useEffect(() => {
    if (!isOpen || !store) return;
    const doc = store.getState().document;
    const w = doc.width || 1920;
    const h = doc.height || 1080;
    setDocSize({ width: w, height: h });
    setWidth(w);
    setHeight(h);
    setAnchor('middle-center');
  }, [isOpen, store]);

  const handleApply = useCallback(() => {
    let finalW = width;
    let finalH = height;
    if (finalW > MAX_DIM || finalH > MAX_DIM) {
      const ratio = MAX_DIM / Math.max(finalW, finalH);
      finalW = Math.round(finalW * ratio);
      finalH = Math.round(finalH * ratio);
    }
    if (finalW > 0 && finalH > 0) {
      store.getState().dispatch({
        type: 'resizeCanvas',
        width: finalW,
        height: finalH,
        anchor,
      });
      setTimeout(() => {
        viewportRef?.current?.zoomToFit(finalW, finalH);
      }, 50);
    }
    onClose();
  }, [anchor, height, onClose, store, viewportRef, width]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        handleApply();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleApply, isOpen, onClose]);

  if (!isOpen) return null;

  const dx = width - docSize.width;
  const dy = height - docSize.height;
  const isExceeding = width > MAX_DIM || height > MAX_DIM;

  const selectedAnchorObj = ANCHORS.find((a) => a.id === anchor);

  return (
    <div
      className="size-modal-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="canvas-size-title"
    >
      <div className="size-modal" onClick={(e) => e.stopPropagation()}>
        <div className="size-modal__header">
          <div className="size-modal__title-group">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
            </svg>
            <h2 id="canvas-size-title" className="size-modal__title">
              Canvas Size (Artboard Bounds)
            </h2>
          </div>
          <button
            type="button"
            className="editor-btn editor-btn--icon editor-btn--ghost"
            onClick={onClose}
            aria-label="Close dialog"
          >
            ✕
          </button>
        </div>

        <div className="size-modal__body">
          <div className="size-modal__meta">
            <span>Current Canvas:</span>
            <span className="size-modal__meta-val">
              {docSize.width} × {docSize.height} px
            </span>
          </div>

          <div className="size-modal__fields-row">
            <div className="size-modal__field">
              <label htmlFor="canvas-size-w">
                Width
                {dx !== 0 && (
                  <span
                    className={`canvas-size__diff-badge ${
                      dx > 0 ? 'canvas-size__diff-badge--plus' : 'canvas-size__diff-badge--minus'
                    }`}
                  >
                    {dx > 0 ? `+${dx}` : dx}px
                  </span>
                )}
              </label>
              <div className="size-modal__input-wrap">
                <input
                  id="canvas-size-w"
                  type="number"
                  min="1"
                  max="8192"
                  value={width}
                  onChange={(e) => setWidth(Math.max(1, parseInt(e.target.value, 10) || 0))}
                  className="size-modal__input"
                  autoFocus
                />
                <span className="size-modal__unit">px</span>
              </div>
            </div>

            <div className="size-modal__field">
              <label htmlFor="canvas-size-h">
                Height
                {dy !== 0 && (
                  <span
                    className={`canvas-size__diff-badge ${
                      dy > 0 ? 'canvas-size__diff-badge--plus' : 'canvas-size__diff-badge--minus'
                    }`}
                  >
                    {dy > 0 ? `+${dy}` : dy}px
                  </span>
                )}
              </label>
              <div className="size-modal__input-wrap">
                <input
                  id="canvas-size-h"
                  type="number"
                  min="1"
                  max="8192"
                  value={height}
                  onChange={(e) => setHeight(Math.max(1, parseInt(e.target.value, 10) || 0))}
                  className="size-modal__input"
                />
                <span className="size-modal__unit">px</span>
              </div>
            </div>
          </div>

          {/* 3x3 Anchor Grid */}
          <div className="canvas-size__anchor-section">
            <span className="canvas-size__anchor-label">
              Anchor position: <strong>{selectedAnchorObj?.label}</strong>
            </span>
            <div className="anchor-grid" role="radiogroup" aria-label="Canvas anchor point">
              {ANCHORS.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  role="radio"
                  aria-checked={anchor === a.id}
                  aria-label={`Anchor: ${a.label}`}
                  title={`Anchor: ${a.label}`}
                  className={`anchor-grid__cell ${anchor === a.id ? 'anchor-grid__cell--active' : ''}`}
                  onClick={() => setAnchor(a.id)}
                >
                  {a.arrow}
                </button>
              ))}
            </div>
          </div>

          {isExceeding && (
            <div className="size-modal__warn" role="alert">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                <line x1="12" y1="9" x2="12" y2="13" />
                <line x1="12" y1="17" x2="12.01" y2="17" />
              </svg>
              <span>Exceeds maximum dimension ({MAX_DIM}px). Will be automatically clamped on apply.</span>
            </div>
          )}
        </div>

        <div className="size-modal__footer">
          <button type="button" className="editor-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="editor-btn editor-btn--gold" onClick={handleApply}>
            Apply Resize
          </button>
        </div>
      </div>
    </div>
  );
}
