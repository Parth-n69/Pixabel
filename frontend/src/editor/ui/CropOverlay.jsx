import { useState, useEffect, useRef, useCallback } from 'react';
import './CropOverlay.css';

const RATIO_PRESETS = [
  { id: 'free', label: 'Free', ratio: null },
  { id: 'original', label: 'Original', ratio: 'original' },
  { id: '1:1', label: '1:1 Square', ratio: 1 },
  { id: '4:5', label: '4:5 Portrait', ratio: 4 / 5 },
  { id: '3:4', label: '3:4 Standard', ratio: 3 / 4 },
  { id: '16:9', label: '16:9 Landscape', ratio: 16 / 9 },
  { id: '9:16', label: '9:16 Story', ratio: 9 / 16 },
];

const MIN_CROP = 20;
const MAX_DIM = 4096;

/**
 * CropOverlay — interactive artboard crop tool with ratio presets,
 * drag handles, numeric inputs, and non-destructive layer offset.
 */
export function CropOverlay({ store, viewportRef, onClose }) {
  const doc = store.getState().document;
  const docW = doc.width || 1920;
  const docH = doc.height || 1080;

  // Crop rectangle in artboard coordinates
  const [cropRect, setCropRect] = useState({
    x: 0,
    y: 0,
    width: docW,
    height: docH,
  });

  const [activeRatioId, setActiveRatioId] = useState('free');
  const [screenBox, setScreenBox] = useState({ left: 0, top: 0, width: 0, height: 0 });

  const isDraggingRef = useRef(null); // null | 'move' | handleId
  const dragStartRef = useRef({ mouseX: 0, mouseY: 0, rect: null });

  // ── Sync artboard coords to screen coords ─────────────────
  const updateScreenCoords = useCallback(() => {
    const canvas = viewportRef.current?.canvas;
    if (!canvas) return;
    const vpt = canvas.viewportTransform;
    if (!vpt) return;

    const zoom = vpt[0];
    const panX = vpt[4];
    const panY = vpt[5];

    setScreenBox({
      left: cropRect.x * zoom + panX,
      top: cropRect.y * zoom + panY,
      width: cropRect.width * zoom,
      height: cropRect.height * zoom,
    });
  }, [cropRect, viewportRef]);

  // Keep screen coordinates updated on canvas transforms or window resize
  useEffect(() => {
    updateScreenCoords();
    const canvas = viewportRef.current?.canvas;
    if (canvas) {
      canvas.on('after:render', updateScreenCoords);
      return () => {
        canvas.off('after:render', updateScreenCoords);
      };
    }
  }, [updateScreenCoords, viewportRef]);

  // ── Apply Ratio Preset ────────────────────────────────────
  const setPresetRatio = (presetId) => {
    setActiveRatioId(presetId);
    const preset = RATIO_PRESETS.find((p) => p.id === presetId);
    if (!preset || preset.ratio === null) return;

    let targetRatio = preset.ratio;
    if (targetRatio === 'original') {
      targetRatio = docW / docH;
    }

    let newW = docW;
    let newH = Math.round(newW / targetRatio);

    if (newH > docH) {
      newH = docH;
      newW = Math.round(newH * targetRatio);
    }

    newW = Math.min(newW, docW);
    newH = Math.min(newH, docH);

    const newX = Math.round((docW - newW) / 2);
    const newY = Math.round((docH - newH) / 2);

    setCropRect({
      x: Math.max(0, newX),
      y: Math.max(0, newY),
      width: newW,
      height: newH,
    });
  };

  // ── Numeric Input Handlers ────────────────────────────────
  const handleNumericWidth = (val) => {
    const num = Math.max(MIN_CROP, Math.min(docW, parseInt(val, 10) || MIN_CROP));
    const preset = RATIO_PRESETS.find((p) => p.id === activeRatioId);
    let newH = cropRect.height;
    if (preset && preset.ratio !== null) {
      const r = preset.ratio === 'original' ? docW / docH : preset.ratio;
      newH = Math.min(docH, Math.max(MIN_CROP, Math.round(num / r)));
    }
    const newX = Math.min(cropRect.x, docW - num);
    const newY = Math.min(cropRect.y, docH - newH);
    setCropRect({ x: Math.max(0, newX), y: Math.max(0, newY), width: num, height: newH });
  };

  const handleNumericHeight = (val) => {
    const num = Math.max(MIN_CROP, Math.min(docH, parseInt(val, 10) || MIN_CROP));
    const preset = RATIO_PRESETS.find((p) => p.id === activeRatioId);
    let newW = cropRect.width;
    if (preset && preset.ratio !== null) {
      const r = preset.ratio === 'original' ? docW / docH : preset.ratio;
      newW = Math.min(docW, Math.max(MIN_CROP, Math.round(num * r)));
    }
    const newX = Math.min(cropRect.x, docW - newW);
    const newY = Math.min(cropRect.y, docH - num);
    setCropRect({ x: Math.max(0, newX), y: Math.max(0, newY), width: newW, height: num });
  };

  // ── Drag & Resize Interaction ─────────────────────────────
  const handlePointerDown = (type, e) => {
    e.preventDefault();
    e.stopPropagation();
    isDraggingRef.current = type;
    dragStartRef.current = {
      mouseX: e.clientX,
      mouseY: e.clientY,
      rect: { ...cropRect },
    };
  };

  useEffect(() => {
    const handlePointerMove = (e) => {
      const type = isDraggingRef.current;
      if (!type) return;

      const canvas = viewportRef.current?.canvas;
      const zoom = canvas?.viewportTransform?.[0] || 1;

      const dx = (e.clientX - dragStartRef.current.mouseX) / zoom;
      const dy = (e.clientY - dragStartRef.current.mouseY) / zoom;
      const start = dragStartRef.current.rect;

      const preset = RATIO_PRESETS.find((p) => p.id === activeRatioId);
      const ratio =
        preset && preset.ratio !== null
          ? preset.ratio === 'original'
            ? docW / docH
            : preset.ratio
          : null;

      let { x, y, width, height } = start;

      if (type === 'move') {
        x = Math.max(0, Math.min(docW - width, start.x + dx));
        y = Math.max(0, Math.min(docH - height, start.y + dy));
      } else {
        // Handle resizing
        if (type.includes('e')) {
          width = Math.max(MIN_CROP, Math.min(docW - start.x, start.width + dx));
          if (ratio) height = Math.max(MIN_CROP, Math.min(docH - start.y, Math.round(width / ratio)));
        }
        if (type.includes('s')) {
          height = Math.max(MIN_CROP, Math.min(docH - start.y, start.height + dy));
          if (ratio) width = Math.max(MIN_CROP, Math.min(docW - start.x, Math.round(height * ratio)));
        }
        if (type.includes('w')) {
          const maxLeft = start.x + start.width - MIN_CROP;
          const newX = Math.max(0, Math.min(maxLeft, start.x + dx));
          width = start.width + (start.x - newX);
          x = newX;
          if (ratio) height = Math.max(MIN_CROP, Math.min(docH - y, Math.round(width / ratio)));
        }
        if (type.includes('n')) {
          const maxTop = start.y + start.height - MIN_CROP;
          const newY = Math.max(0, Math.min(maxTop, start.y + dy));
          height = start.height + (start.y - newY);
          y = newY;
          if (ratio) width = Math.max(MIN_CROP, Math.min(docW - x, Math.round(height * ratio)));
        }
      }

      setCropRect({
        x: Math.round(x),
        y: Math.round(y),
        width: Math.round(width),
        height: Math.round(height),
      });
    };

    const handlePointerUp = () => {
      isDraggingRef.current = null;
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [activeRatioId, docH, docW, viewportRef]);

  // ── Apply & Cancel ────────────────────────────────────────
  const handleApply = useCallback(() => {
    let finalW = Math.round(cropRect.width);
    let finalH = Math.round(cropRect.height);

    if (finalW > MAX_DIM || finalH > MAX_DIM) {
      const scale = MAX_DIM / Math.max(finalW, finalH);
      finalW = Math.round(finalW * scale);
      finalH = Math.round(finalH * scale);
    }

    store.getState().dispatch({
      type: 'applyCrop',
      x: Math.round(cropRect.x),
      y: Math.round(cropRect.y),
      width: finalW,
      height: finalH,
    });

    onClose();
    setTimeout(() => {
      viewportRef?.current?.zoomToFit(finalW, finalH);
    }, 50);
  }, [cropRect, onClose, store, viewportRef]);

  const handleCancel = useCallback(() => {
    onClose();
  }, [onClose]);

  // ── Keyboard shortcuts (Enter / Esc) ─────────────────────
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleCancel();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        handleApply();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleApply, handleCancel]);

  return (
    <div className="crop-overlay-container">
      {/* ── Top Floating Toolbar ── */}
      <div className="crop-toolbar" role="toolbar" aria-label="Crop controls">
        <div className="crop-toolbar__group">
          <label htmlFor="crop-ratio-select" className="crop-toolbar__label">
            Aspect
          </label>
          <select
            id="crop-ratio-select"
            className="crop-toolbar__select"
            value={activeRatioId}
            onChange={(e) => setPresetRatio(e.target.value)}
          >
            {RATIO_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </div>

        <div className="crop-toolbar__sep" />

        <div className="crop-toolbar__group">
          <div className="crop-toolbar__inputs">
            <input
              type="number"
              min={MIN_CROP}
              max={docW}
              value={cropRect.width}
              onChange={(e) => handleNumericWidth(e.target.value)}
              className="crop-toolbar__input"
              aria-label="Crop width in pixels"
              title="Crop width (px)"
            />
            <span style={{ color: 'var(--text-muted)' }}>×</span>
            <input
              type="number"
              min={MIN_CROP}
              max={docH}
              value={cropRect.height}
              onChange={(e) => handleNumericHeight(e.target.value)}
              className="crop-toolbar__input"
              aria-label="Crop height in pixels"
              title="Crop height (px)"
            />
          </div>
        </div>

        <div className="crop-toolbar__sep" />

        <div className="crop-toolbar__group">
          <button
            type="button"
            className="crop-toolbar__btn"
            onClick={() => {
              setActiveRatioId('free');
              setCropRect({ x: 0, y: 0, width: docW, height: docH });
            }}
            title="Reset crop selection to full canvas"
          >
            Reset
          </button>
          <button
            type="button"
            className="crop-toolbar__btn"
            onClick={handleCancel}
            title="Cancel crop (Esc)"
          >
            Cancel <kbd className="crop-toolbar__kbd">Esc</kbd>
          </button>
          <button
            type="button"
            className="crop-toolbar__btn crop-toolbar__btn--gold"
            onClick={handleApply}
            title="Apply crop to canvas (Enter)"
          >
            Apply <kbd className="crop-toolbar__kbd">↵</kbd>
          </button>
        </div>
      </div>

      {/* ── Interactive Crop Bounding Box ── */}
      <div
        className="crop-box"
        style={{
          left: `${screenBox.left}px`,
          top: `${screenBox.top}px`,
          width: `${screenBox.width}px`,
          height: `${screenBox.height}px`,
        }}
        onPointerDown={(e) => handlePointerDown('move', e)}
      >
        {/* Rule-of-thirds grid */}
        <div className="crop-grid" aria-hidden="true">
          <div className="crop-grid__h1" />
          <div className="crop-grid__h2" />
          <div className="crop-grid__v1" />
          <div className="crop-grid__v2" />
        </div>

        {/* Dimension badge */}
        <div className="crop-badge">
          {cropRect.width} × {cropRect.height} px
        </div>

        {/* 8 Drag Handles */}
        <div className="crop-handle crop-handle--nw" onPointerDown={(e) => handlePointerDown('nw', e)} />
        <div className="crop-handle crop-handle--n" onPointerDown={(e) => handlePointerDown('n', e)} />
        <div className="crop-handle crop-handle--ne" onPointerDown={(e) => handlePointerDown('ne', e)} />
        <div className="crop-handle crop-handle--e" onPointerDown={(e) => handlePointerDown('e', e)} />
        <div className="crop-handle crop-handle--se" onPointerDown={(e) => handlePointerDown('se', e)} />
        <div className="crop-handle crop-handle--s" onPointerDown={(e) => handlePointerDown('s', e)} />
        <div className="crop-handle crop-handle--sw" onPointerDown={(e) => handlePointerDown('sw', e)} />
        <div className="crop-handle crop-handle--w" onPointerDown={(e) => handlePointerDown('w', e)} />
      </div>
    </div>
  );
}

