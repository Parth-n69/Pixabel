import { useEffect, useRef, useState, useCallback } from 'react';
import { FabricAdapter } from '../engine/adapter.js';
import { ViewportController } from '../engine/viewport.js';
import { loadImageIntoEditor } from '../engine/imageLoader.js';
import { extractSelectionContourSegments } from '../engine/selectionEngine.js';
import { CropOverlay } from './CropOverlay.jsx';

const PRESETS = [
  { label: 'Square (1024 × 1024)', width: 1024, height: 1024 },
  { label: 'Portrait (1024 × 1536)', width: 1024, height: 1536 },
  { label: 'Landscape (1536 × 1024)', width: 1536, height: 1024 },
];

/**
 * EditorCanvas — mounts a Fabric canvas, wires the adapter and viewport,
 * handles drag & drop and paste onto the canvas, and displays the empty state
 * when no layers are present.
 */
export function EditorCanvas({
  store,
  assetStore,
  viewportRef,
  onZoomChange,
  activeTool = 'move',
  activeShapeKind = 'rectangle',
  onSelectTool,
  brushSettings,
  bucketSettings,
  zoom = 1,
  onNewFillLayer,
  onNewPaintLayer,
}) {
  const containerRef = useRef(null);
  const fileInputRef = useRef(null);
  const adapterRef = useRef(null);
  const antsCanvasRef = useRef(null);
  const contourSegmentsRef = useRef(new Float32Array(0));
  const selectionPreviewRef = useRef(null);
  const snapGuidesRef = useRef([]);
  const gradientPreviewRef = useRef(null);
  const gridSettingsRef = useRef(store.getState().gridSettings || { enabled: false, size: 32, color: '#d4af37' });
  const docSizeRef = useRef({
    width: store.getState().document.width || 1024,
    height: store.getState().document.height || 1024,
  });
  const [isDragOver, setIsDragOver] = useState(false);
  const [isComparingSession, setIsComparingSession] = useState(false);
  const [cursorPos, setCursorPos] = useState({ x: 0, y: 0, visible: false });
  const [layerCount, setLayerCount] = useState(
    store.getState().document.layers.length
  );
  const [docDimensions, setDocDimensions] = useState({
    width: store.getState().document.width,
    height: store.getState().document.height,
  });

  // Track layer count and document size (skip state updates if unchanged to prevent re-renders)
  useEffect(() => {
    const unsub = store.subscribe((state) => {
      setLayerCount((prev) => (prev === state.document.layers.length ? prev : state.document.layers.length));
      setIsComparingSession((prev) => (prev === state.isComparingSession ? prev : state.isComparingSession));
      setDocDimensions((prev) => {
        if (prev.width === state.document.width && prev.height === state.document.height) {
          return prev;
        }
        return { width: state.document.width, height: state.document.height };
      });
    });
    return unsub;
  }, [store]);

  // Boot canvas & FabricAdapter
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const el = document.createElement('canvas');
    container.appendChild(el);

    const rect = container.getBoundingClientRect();
    const adapter = new FabricAdapter(el, store, assetStore);
    adapterRef.current = adapter;
    adapter.resize(rect.width, rect.height);
    adapter.setActiveTool(activeTool);
    adapter.setActiveShapeKind(activeShapeKind);

    const viewport = new ViewportController(adapter.canvas, onZoomChange);
    viewport.adapter = adapter;
    if (viewportRef) viewportRef.current = viewport;

    const doc = store.getState().document;
    viewport.zoomToFit(doc.width, doc.height);

    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) {
        adapter.resize(width, height);
      }
    });
    ro.observe(container);

    return () => {
      adapterRef.current = null;
      ro.disconnect();
      viewport.dispose();
      adapter.dispose();
      if (el.parentNode) el.parentNode.removeChild(el);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (adapterRef.current) {
      adapterRef.current.setActiveTool(activeTool);
    }
  }, [activeTool]);

  useEffect(() => {
    if (adapterRef.current) {
      adapterRef.current.setActiveShapeKind(activeShapeKind);
    }
  }, [activeShapeKind]);

  useEffect(() => {
    if (adapterRef.current && brushSettings) {
      adapterRef.current.setBrushSettings(brushSettings);
    }
  }, [brushSettings]);

  useEffect(() => {
    if (adapterRef.current && bucketSettings) {
      adapterRef.current.setBucketSettings(bucketSettings);
    }
  }, [bucketSettings]);

  // ── Marching-Ants, Grid, Snap Guides & Gradient Overlay ──
  useEffect(() => {
    let lastSelection = store.getState().selection;
    contourSegmentsRef.current = extractSelectionContourSegments(lastSelection);
    gridSettingsRef.current = store.getState().gridSettings || gridSettingsRef.current;
    docSizeRef.current = {
      width: store.getState().document.width || 1024,
      height: store.getState().document.height || 1024,
    };

    const unsub = store.subscribe((state) => {
      if (state.selection !== lastSelection) {
        lastSelection = state.selection;
        contourSegmentsRef.current = extractSelectionContourSegments(lastSelection);
      }
      gridSettingsRef.current = state.gridSettings || gridSettingsRef.current;
      docSizeRef.current = {
        width: state.document.width || 1024,
        height: state.document.height || 1024,
      };
    });

    const handlePreview = (e) => {
      selectionPreviewRef.current = e.detail || null;
    };
    const handleSnapGuides = (e) => {
      snapGuidesRef.current = Array.isArray(e.detail) ? e.detail : [];
    };
    const handleGradientPreview = (e) => {
      gradientPreviewRef.current = e.detail || null;
    };
    window.addEventListener('pixabel:selection-preview', handlePreview);
    window.addEventListener('pixabel:snap-guides', handleSnapGuides);
    window.addEventListener('pixabel:gradient-preview', handleGradientPreview);

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

    let rafId = null;
    let dashOffset = 0;

    const renderAnts = () => {
      const overlay = antsCanvasRef.current;
      const container = containerRef.current;
      const fabricCanvas = adapterRef.current?.canvas;

      if (overlay && container && fabricCanvas) {
        const w = Math.max(1, container.clientWidth);
        const h = Math.max(1, container.clientHeight);
        if (overlay.width !== w || overlay.height !== h) {
          overlay.width = w;
          overlay.height = h;
        }
        const ctx = overlay.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, w, h);
          const segments = contourSegmentsRef.current;
          const preview = selectionPreviewRef.current;
          const grid = gridSettingsRef.current;
          const guides = snapGuidesRef.current;
          const gradPrev = gradientPreviewRef.current;
          const { width: docW, height: docH } = docSizeRef.current;

          const hasOverlayWork =
            grid?.enabled ||
            (guides && guides.length > 0) ||
            gradPrev ||
            (segments && segments.length > 0) ||
            preview;

          if (hasOverlayWork) {
            const vpt = fabricCanvas.viewportTransform || [1, 0, 0, 1, 0, 0];
            const z = fabricCanvas.getZoom() || 1;
            const lw = 1 / z;
            const dash = [4 / z, 4 / z];

            ctx.save();
            ctx.setTransform(vpt[0], vpt[1], vpt[2], vpt[3], vpt[4], vpt[5]);

            // 1. Document Grid (only visible viewport range for 4096px smoothness)
            if (grid?.enabled && grid.size >= 4) {
              const step = grid.size;
              const viewMinX = Math.max(0, Math.floor((-vpt[4] / z) / step) * step);
              const viewMaxX = Math.min(docW, Math.ceil(((w - vpt[4]) / z) / step) * step);
              const viewMinY = Math.max(0, Math.floor((-vpt[5] / z) / step) * step);
              const viewMaxY = Math.min(docH, Math.ceil(((h - vpt[5]) / z) / step) * step);

              ctx.save();
              ctx.beginPath();
              ctx.rect(0, 0, docW, docH);
              ctx.clip();

              ctx.beginPath();
              for (let gx = viewMinX; gx <= viewMaxX; gx += step) {
                if (gx <= 0 || gx >= docW) continue;
                ctx.moveTo(gx, viewMinY);
                ctx.lineTo(gx, viewMaxY);
              }
              for (let gy = viewMinY; gy <= viewMaxY; gy += step) {
                if (gy <= 0 || gy >= docH) continue;
                ctx.moveTo(viewMinX, gy);
                ctx.lineTo(viewMaxX, gy);
              }
              ctx.lineWidth = lw;
              ctx.globalAlpha = 0.45;
              ctx.strokeStyle = grid.color || '#d4af37';
              ctx.setLineDash([]);
              ctx.stroke();
              ctx.restore();
            }

            // 2. Smart Snap Alignment Guides
            if (guides && guides.length > 0) {
              ctx.save();
              ctx.lineWidth = lw;
              ctx.setLineDash([5 / z, 3 / z]);
              for (const g of guides) {
                ctx.strokeStyle = g.kind === 'artboard' ? '#38bdf8' : '#ec4899';
                ctx.beginPath();
                if (g.axis === 'x') {
                  ctx.moveTo(g.pos, -docH * 0.1);
                  ctx.lineTo(g.pos, docH * 1.1);
                } else {
                  ctx.moveTo(-docW * 0.1, g.pos);
                  ctx.lineTo(docW * 1.1, g.pos);
                }
                ctx.stroke();
              }
              ctx.restore();
            }

            // 3. Gradient drag vector preview
            if (gradPrev && gradPrev.start && gradPrev.end) {
              ctx.save();
              ctx.beginPath();
              ctx.moveTo(gradPrev.start.x, gradPrev.start.y);
              ctx.lineTo(gradPrev.end.x, gradPrev.end.y);
              ctx.lineWidth = 2 / z;
              ctx.strokeStyle = gradPrev.color || '#d4af37';
              ctx.setLineDash([]);
              ctx.stroke();
              for (const pt of [gradPrev.start, gradPrev.end]) {
                ctx.beginPath();
                ctx.arc(pt.x, pt.y, 4 / z, 0, Math.PI * 2);
                ctx.fillStyle = '#ffffff';
                ctx.fill();
                ctx.strokeStyle = '#000000';
                ctx.lineWidth = 1 / z;
                ctx.stroke();
              }
              ctx.restore();
            }

            // 4. Marching Ants Selection
            if (segments && segments.length > 0) {
              ctx.beginPath();
              for (let i = 0; i < segments.length; i += 4) {
                ctx.moveTo(segments[i], segments[i + 1]);
                ctx.lineTo(segments[i + 2], segments[i + 3]);
              }
              ctx.lineWidth = lw;
              ctx.strokeStyle = '#ffffff';
              ctx.setLineDash([]);
              ctx.stroke();

              ctx.strokeStyle = '#000000';
              ctx.setLineDash(dash);
              ctx.lineDashOffset = reducedMotion ? 0 : -(dashOffset / z);
              ctx.stroke();
            }

            if (preview) {
              ctx.beginPath();
              if (preview.type === 'rect' && preview.rect) {
                const r = preview.rect;
                ctx.rect(r.x, r.y, r.width, r.height);
              } else if (preview.type === 'ellipse' && preview.rect) {
                const r = preview.rect;
                ctx.ellipse(
                  r.x + r.width / 2,
                  r.y + r.height / 2,
                  Math.max(0.5, r.width / 2),
                  Math.max(0.5, r.height / 2),
                  0,
                  0,
                  Math.PI * 2
                );
              } else if (
                (preview.type === 'lasso' || preview.type === 'poly') &&
                Array.isArray(preview.points) &&
                preview.points.length >= 2
              ) {
                const pts = preview.points;
                ctx.moveTo(pts[0].x, pts[0].y);
                for (let i = 1; i < pts.length; i++) {
                  ctx.lineTo(pts[i].x, pts[i].y);
                }
                if (preview.type === 'lasso') {
                  ctx.closePath();
                }
              }
              ctx.lineWidth = lw;
              ctx.strokeStyle = '#ffffff';
              ctx.setLineDash([]);
              ctx.stroke();

              ctx.strokeStyle = '#d4af37';
              ctx.setLineDash(dash);
              ctx.lineDashOffset = reducedMotion ? 0 : -(dashOffset / z);
              ctx.stroke();
            }

            ctx.restore();
          }
        }
      }

      if (!reducedMotion) {
        dashOffset = (dashOffset + 0.35) % 8;
      }
      rafId = requestAnimationFrame(renderAnts);
    };

    rafId = requestAnimationFrame(renderAnts);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      unsub();
      window.removeEventListener('pixabel:selection-preview', handlePreview);
      window.removeEventListener('pixabel:snap-guides', handleSnapGuides);
      window.removeEventListener('pixabel:gradient-preview', handleGradientPreview);
    };
  }, [store]);

  const handlePointerMove = (e) => {
    if (activeTool === 'brush' || activeTool === 'eraser') {
      const rect = containerRef.current?.getBoundingClientRect();
      if (rect) {
        setCursorPos({
          x: e.clientX - rect.left,
          y: e.clientY - rect.top,
          visible: true,
        });
      }
    }
  };

  const handlePointerLeave = () => {
    if (cursorPos.visible) {
      setCursorPos((prev) => ({ ...prev, visible: false }));
    }
  };

  // Handle files (from input, drop, or paste)
  const handleFiles = useCallback(
    async (files) => {
      if (!files || files.length === 0) return;
      for (const file of files) {
        if (file.type.startsWith('image/')) {
          await loadImageIntoEditor(file, assetStore, store);
        }
      }
      // Re-fit canvas after adding first image
      const doc = store.getState().document;
      viewportRef.current?.zoomToFit(doc.width, doc.height);
    },
    [assetStore, store, viewportRef]
  );

  // Drag and Drop
  const handleDragOver = (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    setIsDragOver(true);
  };

  const handleDragLeave = (e) => {
    if (e.currentTarget.contains(e.relatedTarget)) return;
    setIsDragOver(false);
  };

  const handleDrop = async (e) => {
    e.preventDefault();
    setIsDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      await handleFiles(e.dataTransfer.files);
    }
  };

  // Set document preset
  const handleSetPreset = (w, h) => {
    store.getState().dispatch({
      type: 'setDocumentSize',
      width: w,
      height: h,
    });
    setTimeout(() => {
      viewportRef.current?.zoomToFit(w, h);
    }, 50);
  };

  return (
    <div
      ref={containerRef}
      className={`editor-canvas-wrap ${isDragOver ? 'editor-canvas-wrap--dragover' : ''}`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/png,image/jpeg,image/webp"
        style={{ display: 'none' }}
        onChange={(e) => {
          if (e.target.files) handleFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Drag & drop overlay indicator */}
      {isDragOver && (
        <div className="editor-canvas-drop-hint">
          <div className="editor-canvas-drop-hint__box">
            <span>Drop images to add as layers</span>
          </div>
        </div>
      )}

      {/* Empty State when there are no layers */}
      {layerCount === 0 && (
        <div className="editor-canvas-empty-state">
          <div className="editor-canvas-empty-card">
            <div className="editor-canvas-empty-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" width="40" height="40">
                <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M17 8l-5-5-5 5M12 3v12" />
              </svg>
            </div>
            <h2>No layers in document</h2>
            <p className="editor-canvas-empty-sub">
              Drag and drop images here, paste with <kbd>Ctrl+V</kbd>, or choose an image file.
            </p>

            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', justifyContent: 'center' }}>
              <button
                type="button"
                className="editor-btn editor-btn--gold editor-btn--lg"
                onClick={() => fileInputRef.current?.click()}
              >
                Browse Image Files
              </button>
              {onNewFillLayer && (
                <button
                  type="button"
                  className="editor-btn editor-btn--lg"
                  onClick={() => onNewFillLayer('gradient')}
                >
                  + Fill Background
                </button>
              )}
              {onNewPaintLayer && (
                <button
                  type="button"
                  className="editor-btn editor-btn--lg"
                  onClick={() => onNewPaintLayer()}
                >
                  + Paint Layer
                </button>
              )}
            </div>

            <div className="editor-canvas-empty-presets">
              <span className="editor-canvas-empty-presets-label">Document Presets:</span>
              <div className="editor-canvas-empty-presets-btns">
                {PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    className={`editor-btn ${
                      docDimensions.width === p.width && docDimensions.height === p.height
                        ? 'editor-btn--active'
                        : ''
                    }`}
                    onClick={() => handleSetPreset(p.width, p.height)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Crop Tool Overlay */}
      {activeTool === 'crop' && (
        <CropOverlay
          store={store}
          viewportRef={viewportRef}
          onClose={() => onSelectTool?.('move')}
        />
      )}

      {/* Marching-Ants Selection Overlay (scales cleanly at every zoom level) */}
      <canvas
        ref={antsCanvasRef}
        className="editor-ants-overlay"
        style={{
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
          zIndex: 50,
        }}
        aria-hidden="true"
      />

      {isComparingSession && (
        <div className="editor-compare-banner" role="status" aria-live="polite">
          <span className="editor-compare-pill">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" width="12" height="12">
              <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
            Session Start Baseline (Holding)
          </span>
        </div>
      )}

      {/* Circle cursor showing real brush/eraser size scaled by zoom */}
      {(activeTool === 'brush' || activeTool === 'eraser') && cursorPos.visible && (
        <div
          className="editor-brush-cursor"
          style={{
            position: 'absolute',
            left: cursorPos.x,
            top: cursorPos.y,
            width: Math.max(4, (brushSettings?.size || 20) * (zoom || 1)),
            height: Math.max(4, (brushSettings?.size || 20) * (zoom || 1)),
            transform: 'translate(-50%, -50%)',
            borderRadius: '50%',
            border: '1px solid rgba(255, 255, 255, 0.95)',
            boxShadow: '0 0 0 1px rgba(0, 0, 0, 0.75)',
            pointerEvents: 'none',
            zIndex: 99,
          }}
          aria-hidden="true"
        />
      )}
    </div>
  );
}
