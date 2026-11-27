import { useEffect, useRef, useState } from 'react';
import { refineSelectionMask } from '../engine/magicWandEngine.js';

const OVERLAY_MODES = [
  { id: 'black', label: 'Black', bg: '#09090b' },
  { id: 'white', label: 'White', bg: '#ffffff' },
  { id: 'red', label: 'Red Overlay', bg: 'red-overlay' },
];

/**
 * RefineEdgeDialog — Smooth, Feather, and Shift Edge with live preview
 * over Black, White, or Red (Rubylith) overlay. Apply is ONE history step.
 */
export function RefineEdgeDialog({ isOpen, onClose, store, viewportRef }) {
  const [smooth, setSmooth] = useState(0);
  const [feather, setFeather] = useState(0);
  const [shiftEdge, setShiftEdge] = useState(0);
  const [overlay, setOverlay] = useState('black');
  const previewCanvasRef = useRef(null);
  const downscaledRef = useRef(null);

  // Reset controls and capture a fast downscaled preview snapshot when opened
  useEffect(() => {
    if (!isOpen || !store) return;
    const sel = store.getState().selection;
    if (!sel) return;

    const adapter = viewportRef?.current?.adapter;
    const sampled = adapter?.sampleArtboardPixels(true);
    const maxPreview = 280;
    const scale = Math.min(1, maxPreview / Math.max(sel.width, sel.height));
    const pw = Math.max(1, Math.round(sel.width * scale));
    const ph = Math.max(1, Math.round(sel.height * scale));

    const pPixels = new Uint8ClampedArray(pw * ph * 4);
    const pMask = new Uint8Array(pw * ph);

    for (let y = 0; y < ph; y++) {
      const sy = Math.min(sel.height - 1, Math.floor(y / scale));
      for (let x = 0; x < pw; x++) {
        const sx = Math.min(sel.width - 1, Math.floor(x / scale));
        const di = y * pw + x;
        const si = sy * sel.width + sx;
        pMask[di] = sel.mask[si];
        if (sampled?.data) {
          pPixels[di * 4] = sampled.data[si * 4];
          pPixels[di * 4 + 1] = sampled.data[si * 4 + 1];
          pPixels[di * 4 + 2] = sampled.data[si * 4 + 2];
          pPixels[di * 4 + 3] = sampled.data[si * 4 + 3];
        }
      }
    }

    downscaledRef.current = {
      width: pw,
      height: ph,
      scale,
      pixels: pPixels,
      selection: {
        width: pw,
        height: ph,
        mask: pMask,
        bounds: { x: 0, y: 0, width: pw, height: ph },
      },
    };
  }, [isOpen, store, viewportRef]);

  // Render live preview whenever sliders or overlay change
  useEffect(() => {
    if (!isOpen || !downscaledRef.current) return;
    const canvas = previewCanvasRef.current;
    if (!canvas) return;

    const { width: pw, height: ph, scale, pixels, selection } = downscaledRef.current;
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const refined = refineSelectionMask(selection, {
      smooth: Math.round(smooth * scale),
      feather: Math.round(feather * scale),
      shiftEdge: Math.round(shiftEdge * scale),
    });

    const out = ctx.createImageData(pw, ph);
    const d = out.data;
    const rMask = refined?.mask || null;

    for (let i = 0; i < pw * ph; i++) {
      const m = rMask ? rMask[i] / 255 : 0;
      const idx = i * 4;
      const sr = pixels[idx];
      const sg = pixels[idx + 1];
      const sb = pixels[idx + 2];
      const sa = pixels[idx + 3] / 255;

      if (overlay === 'red') {
        // Red rubylith overlay over unselected areas
        const rubAlpha = (1 - m) * 0.65;
        d[idx] = Math.round(sr * sa * (1 - rubAlpha) + 220 * rubAlpha);
        d[idx + 1] = Math.round(sg * sa * (1 - rubAlpha) + 38 * rubAlpha);
        d[idx + 2] = Math.round(sb * sa * (1 - rubAlpha) + 38 * rubAlpha);
        d[idx + 3] = 255;
      } else {
        const bgVal = overlay === 'white' ? 255 : 10;
        const alpha = sa * m;
        d[idx] = Math.round(sr * alpha + bgVal * (1 - alpha));
        d[idx + 1] = Math.round(sg * alpha + bgVal * (1 - alpha));
        d[idx + 2] = Math.round(sb * alpha + bgVal * (1 - alpha));
        d[idx + 3] = 255;
      }
    }

    ctx.putImageData(out, 0, 0);
  }, [isOpen, smooth, feather, shiftEdge, overlay]);

  if (!isOpen) return null;

  const handleApply = () => {
    const sel = store?.getState().selection;
    if (sel) {
      const nextSel = refineSelectionMask(sel, { smooth, feather, shiftEdge });
      store.getState().setSelection(nextSel);
    }
    onClose?.();
  };

  return (
    <div
      className="shortcuts-modal-overlay"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="refine-edge-title"
    >
      <div
        className="shortcuts-modal-card"
        style={{ maxWidth: '480px' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shortcuts-modal-header">
          <h2 id="refine-edge-title" style={{ fontSize: '16px', fontWeight: 600 }}>
            Refine Edge
          </h2>
          <button
            type="button"
            className="editor-btn editor-btn--icon editor-btn--ghost"
            onClick={onClose}
            aria-label="Close Refine Edge dialog"
          >
            ✕
          </button>
        </div>

        <div className="shortcuts-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div style={{ display: 'flex', justifyContent: 'center', background: '#09090b', borderRadius: '8px', padding: '10px', border: '1px solid var(--border)' }}>
            <canvas
              ref={previewCanvasRef}
              style={{ maxWidth: '100%', maxHeight: '220px', objectFit: 'contain', borderRadius: '4px' }}
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>View Mode</span>
            <div style={{ display: 'flex', gap: '6px' }}>
              {OVERLAY_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`editor-btn props-panel__tiny-btn ${overlay === m.id ? 'editor-btn--active' : ''}`}
                  onClick={() => setOverlay(m.id)}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div className="cl-levels-row">
            <div className="cl-levels-label-row">
              <label htmlFor="re-smooth">Smooth</label>
              <span className="props-panel__pct">{smooth}px</span>
            </div>
            <input
              id="re-smooth"
              type="range"
              min="0"
              max="20"
              step="1"
              value={smooth}
              onChange={(e) => setSmooth(Number(e.target.value))}
              className="props-panel__slider"
            />
          </div>

          <div className="cl-levels-row">
            <div className="cl-levels-label-row">
              <label htmlFor="re-feather">Feather</label>
              <span className="props-panel__pct">{feather}px</span>
            </div>
            <input
              id="re-feather"
              type="range"
              min="0"
              max="40"
              step="1"
              value={feather}
              onChange={(e) => setFeather(Number(e.target.value))}
              className="props-panel__slider"
            />
          </div>

          <div className="cl-levels-row">
            <div className="cl-levels-label-row">
              <label htmlFor="re-shift">Shift Edge</label>
              <span className="props-panel__pct">{shiftEdge > 0 ? `+${shiftEdge}px` : `${shiftEdge}px`}</span>
            </div>
            <input
              id="re-shift"
              type="range"
              min="-20"
              max="20"
              step="1"
              value={shiftEdge}
              onChange={(e) => setShiftEdge(Number(e.target.value))}
              className="props-panel__slider"
            />
          </div>
        </div>

        <div className="shortcuts-modal-footer">
          <button
            type="button"
            className="editor-btn editor-btn--ghost"
            onClick={() => {
              setSmooth(0);
              setFeather(0);
              setShiftEdge(0);
            }}
          >
            Reset
          </button>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button type="button" className="editor-btn" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="editor-btn editor-btn--gold" onClick={handleApply}>
              Apply
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
