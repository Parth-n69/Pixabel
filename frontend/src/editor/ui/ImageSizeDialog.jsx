import { useState, useEffect, useCallback } from 'react';
import './ImageSizeDialog.css';

const MAX_DIM = 4096;

/**
 * ImageSizeDialog — scales the entire document (artboard and all layers)
 * with proportional aspect ratio lock and live size preview.
 */
export function ImageSizeDialog({ isOpen, onClose, store, viewportRef }) {
  const [docSize, setDocSize] = useState({ width: 1920, height: 1080 });
  const [width, setWidth] = useState(1920);
  const [height, setHeight] = useState(1080);
  const [lockAspect, setLockAspect] = useState(true);

  useEffect(() => {
    if (!isOpen || !store) return;
    const doc = store.getState().document;
    const w = doc.width || 1920;
    const h = doc.height || 1080;
    setDocSize({ width: w, height: h });
    setWidth(w);
    setHeight(h);
    setLockAspect(true);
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
        type: 'resizeImage',
        width: finalW,
        height: finalH,
      });
      setTimeout(() => {
        viewportRef?.current?.zoomToFit(finalW, finalH);
      }, 50);
    }
    onClose();
  }, [height, onClose, store, viewportRef, width]);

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

  const currentRatio = docSize.width / (docSize.height || 1);

  const handleWidthChange = (val) => {
    const num = Math.max(1, parseInt(val, 10) || 0);
    setWidth(num);
    if (lockAspect && num > 0) {
      setHeight(Math.max(1, Math.round(num / currentRatio)));
    }
  };

  const handleHeightChange = (val) => {
    const num = Math.max(1, parseInt(val, 10) || 0);
    setHeight(num);
    if (lockAspect && num > 0) {
      setWidth(Math.max(1, Math.round(num * currentRatio)));
    }
  };

  const handlePresetScale = (factor) => {
    const w = Math.round(docSize.width * factor);
    const h = Math.round(docSize.height * factor);
    setWidth(w);
    setHeight(h);
  };

  const isExceeding = width > MAX_DIM || height > MAX_DIM;

  const mp = ((width * height) / 1000000).toFixed(2);

  return (
    <div
      className="size-modal-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="image-size-title"
    >
      <div className="size-modal" onClick={(e) => e.stopPropagation()}>
        <div className="size-modal__header">
          <div className="size-modal__title-group">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <polyline points="9 3 9 21" />
              <polyline points="15 3 15 21" />
            </svg>
            <h2 id="image-size-title" className="size-modal__title">
              Image Size (Scale Artwork)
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
            <span>Current Dimensions:</span>
            <span className="size-modal__meta-val">
              {docSize.width} × {docSize.height} px
            </span>
          </div>

          <div className="size-modal__fields-row">
            <div className="size-modal__field">
              <label htmlFor="img-size-w">Width</label>
              <div className="size-modal__input-wrap">
                <input
                  id="img-size-w"
                  type="number"
                  min="1"
                  max="8192"
                  value={width}
                  onChange={(e) => handleWidthChange(e.target.value)}
                  className="size-modal__input"
                  autoFocus
                />
                <span className="size-modal__unit">px</span>
              </div>
            </div>

            <button
              type="button"
              className={`size-modal__lock-btn ${lockAspect ? 'size-modal__lock-btn--active' : ''}`}
              onClick={() => setLockAspect(!lockAspect)}
              title={lockAspect ? 'Unlock aspect ratio' : 'Lock aspect ratio'}
              aria-label={lockAspect ? 'Unlock aspect ratio' : 'Lock aspect ratio'}
            >
              {lockAspect ? (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                  <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                </svg>
              ) : (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                  <path d="M7 11V7a5 5 0 0 1 9.9-1" />
                </svg>
              )}
            </button>

            <div className="size-modal__field">
              <label htmlFor="img-size-h">Height</label>
              <div className="size-modal__input-wrap">
                <input
                  id="img-size-h"
                  type="number"
                  min="1"
                  max="8192"
                  value={height}
                  onChange={(e) => handleHeightChange(e.target.value)}
                  className="size-modal__input"
                />
                <span className="size-modal__unit">px</span>
              </div>
            </div>
          </div>

          <div className="size-modal__presets" role="group" aria-label="Scale presets">
            <button type="button" className="size-modal__chip" onClick={() => handlePresetScale(0.5)}>
              50%
            </button>
            <button type="button" className="size-modal__chip" onClick={() => handlePresetScale(0.75)}>
              75%
            </button>
            <button type="button" className="size-modal__chip" onClick={() => handlePresetScale(1)}>
              100%
            </button>
            <button type="button" className="size-modal__chip" onClick={() => handlePresetScale(1.5)}>
              150%
            </button>
            <button type="button" className="size-modal__chip" onClick={() => handlePresetScale(2)}>
              200%
            </button>
          </div>

          <div className="size-modal__meta">
            <span>Resulting Resolution:</span>
            <span className="size-modal__meta-val">
              {width} × {height} px ({mp} MP)
            </span>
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
            Apply Scale
          </button>
        </div>
      </div>
    </div>
  );
}
