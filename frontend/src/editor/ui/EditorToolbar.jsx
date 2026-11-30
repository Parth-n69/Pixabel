import { useEffect, useState, useRef } from 'react';
import { Link } from 'react-router-dom';
import { loadImageIntoEditor } from '../engine/imageLoader.js';

const PRESETS = [
  { label: 'Square (1024 × 1024)', width: 1024, height: 1024 },
  { label: 'Portrait (1024 × 1536)', width: 1024, height: 1536 },
  { label: 'Landscape (1536 × 1024)', width: 1536, height: 1024 },
];

const SHAPE_KINDS = [
  {
    id: 'rectangle',
    label: 'Rectangle',
    icon: (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="3" y="3" width="18" height="18" rx="2" />
      </svg>
    ),
  },
  {
    id: 'ellipse',
    label: 'Ellipse / Circle',
    icon: (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="12" cy="12" r="9" />
      </svg>
    ),
  },
  {
    id: 'triangle',
    label: 'Triangle',
    icon: (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M12 3l10 18H2L12 3z" />
      </svg>
    ),
  },
  {
    id: 'line',
    label: 'Line',
    icon: (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <line x1="4" y1="20" x2="20" y2="4" />
      </svg>
    ),
  },
  {
    id: 'arrow',
    label: 'Arrow',
    icon: (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <line x1="5" y1="12" x2="19" y2="12" />
        <polyline points="12 5 19 12 12 19" />
      </svg>
    ),
  },
  {
    id: 'star',
    label: 'Star',
    icon: (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
      </svg>
    ),
  },
  {
    id: 'polygon',
    label: 'Polygon',
    icon: (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M12 2l8.5 6.18v9.64L12 22l-8.5-4.18V8.18L12 2z" />
      </svg>
    ),
  },
];

/**
 * EditorToolbar — Undo / Redo, Add Image, Document Presets, and Studio link.
 */
export function EditorToolbar({
  store,
  assetStore,
  viewportRef,
  onOpenExport,
  onOpenImageSize,
  onOpenCanvasSize,
  onResetSize,
  activeTool = 'move',
  activeShapeKind = 'rectangle',
  onSelectTool,
  onSelectShapeKind,
  onOpenStickers,
  onOpenShortcuts,
  onUndo,
  onRedo,
  brushSettings,
  onUpdateBrushSettings,
  bucketSettings,
  onUpdateBucketSettings,
  onNewPaintLayer,
  onNewFillLayer,
  onSelectAll,
  onDeselect,
  onInvertSelection,
  onFillSelection,
  onClearSelection,
  onLayerViaCopy,
  wandSettings,
  onUpdateWandSettings,
  isWandBusy = false,
  onOpenColorRange,
  onOpenModifySelection,
  onOpenRefineEdge,
}) {
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [hasSelection, setHasSelection] = useState(false);
  const [isComparingSession, setIsComparingSession] = useState(false);
  const [isShapeMenuOpen, setIsShapeMenuOpen] = useState(false);
  const [isSelectMenuOpen, setIsSelectMenuOpen] = useState(false);
  const [isLassoMenuOpen, setIsLassoMenuOpen] = useState(false);
  const [isFillMenuOpen, setIsFillMenuOpen] = useState(false);
  const [isModifyMenuOpen, setIsModifyMenuOpen] = useState(false);
  const [isGridMenuOpen, setIsGridMenuOpen] = useState(false);
  const [gridSettings, setGridSettings] = useState(() => store.getState().gridSettings || { enabled: false, size: 32, color: '#d4af37' });
  const [snapEnabled, setSnapEnabled] = useState(() => store.getState().snapEnabled !== false);
  const shapeMenuRef = useRef(null);
  const selectMenuRef = useRef(null);
  const lassoMenuRef = useRef(null);
  const fillMenuRef = useRef(null);
  const modifyMenuRef = useRef(null);
  const gridMenuRef = useRef(null);
  const [docSize, setDocSize] = useState({
    width: store.getState().document.width,
    height: store.getState().document.height,
  });
  const fileInputRef = useRef(null);

  useEffect(() => {
    if (!isShapeMenuOpen && !isSelectMenuOpen && !isLassoMenuOpen && !isFillMenuOpen && !isModifyMenuOpen && !isGridMenuOpen) return;
    const handleClickOutside = (e) => {
      if (shapeMenuRef.current && !shapeMenuRef.current.contains(e.target)) {
        setIsShapeMenuOpen(false);
      }
      if (selectMenuRef.current && !selectMenuRef.current.contains(e.target)) {
        setIsSelectMenuOpen(false);
      }
      if (lassoMenuRef.current && !lassoMenuRef.current.contains(e.target)) {
        setIsLassoMenuOpen(false);
      }
      if (fillMenuRef.current && !fillMenuRef.current.contains(e.target)) {
        setIsFillMenuOpen(false);
      }
      if (modifyMenuRef.current && !modifyMenuRef.current.contains(e.target)) {
        setIsModifyMenuOpen(false);
      }
      if (gridMenuRef.current && !gridMenuRef.current.contains(e.target)) {
        setIsGridMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handleClickOutside);
    return () => window.removeEventListener('mousedown', handleClickOutside);
  }, [isShapeMenuOpen, isSelectMenuOpen, isLassoMenuOpen, isFillMenuOpen, isModifyMenuOpen, isGridMenuOpen]);

  useEffect(() => {
    const update = (state) => {
      const nextCanUndo = state._undoStack.length > 0;
      const nextCanRedo = state._redoStack.length > 0;
      const nextHasSel = Boolean(state.selection);
      setCanUndo((prev) => (prev === nextCanUndo ? prev : nextCanUndo));
      setCanRedo((prev) => (prev === nextCanRedo ? prev : nextCanRedo));
      setHasSelection((prev) => (prev === nextHasSel ? prev : nextHasSel));
      setIsComparingSession((prev) => (prev === state.isComparingSession ? prev : state.isComparingSession));
      setGridSettings((prev) => (prev === state.gridSettings ? prev : state.gridSettings));
      setSnapEnabled((prev) => (prev === state.snapEnabled ? prev : state.snapEnabled));
      setDocSize((prev) => {
        if (prev.width === state.document.width && prev.height === state.document.height) {
          return prev;
        }
        return { width: state.document.width, height: state.document.height };
      });
    };
    update(store.getState());
    const unsub = store.subscribe(update);
    return unsub;
  }, [store]);

  const handleFileChange = async (e) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    for (const file of files) {
      if (file.type.startsWith('image/')) {
        await loadImageIntoEditor(file, assetStore, store);
      }
    }
    e.target.value = '';
    const doc = store.getState().document;
    viewportRef?.current?.zoomToFit(doc.width, doc.height);
  };

  const handlePresetSelect = (e) => {
    const val = e.target.value;
    if (!val) return;
    const [w, h] = val.split('x').map(Number);
    if (w && h) {
      store.getState().dispatch({
        type: 'setDocumentSize',
        width: w,
        height: h,
      });
      setTimeout(() => {
        viewportRef?.current?.zoomToFit(w, h);
      }, 50);
    }
  };

  return (
    <div className="editor-toolbar" role="toolbar" aria-label="Editor toolbar">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/png,image/jpeg,image/webp"
        style={{ display: 'none' }}
        onChange={handleFileChange}
      />

      <div className="editor-toolbar__group">
        <Link
          to="/"
          className="editor-btn editor-btn--ghost"
          title="Back to Pixabel Studio"
          onClick={(e) => {
            if (canUndo && !window.confirm('You have unsaved changes. Return to Pixabel Studio?')) {
              e.preventDefault();
            }
          }}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14">
            <path d="M19 12H5M12 19l-7-7 7-7" />
          </svg>
          <span>Studio</span>
        </Link>
      </div>

      <div className="editor-toolbar__separator" />

      {/* ── Tool selection (Move vs Hand) ── */}
      <div className="editor-toolbar__group" role="radiogroup" aria-label="Tool selection">
        <button
          type="button"
          role="radio"
          aria-checked={activeTool === 'move'}
          className={`editor-btn editor-btn--icon ${activeTool === 'move' ? 'editor-btn--active' : ''}`}
          onClick={() => onSelectTool?.('move')}
          title="Move tool (V)"
          aria-label="Move / Selection tool (V)"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14">
            <path d="M5 3l14 9-7 2-3 7L5 3z" />
          </svg>
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={activeTool === 'hand'}
          className={`editor-btn editor-btn--icon ${activeTool === 'hand' ? 'editor-btn--active' : ''}`}
          onClick={() => onSelectTool?.('hand')}
          title="Hand tool (H) — click & drag to pan"
          aria-label="Hand tool (H)"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14">
            <path d="M18 11V6a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v3M14 9V4a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v7M10 11V6a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v8M6 14v-2a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v6a7 7 0 0 0 7 7h4a7 7 0 0 0 7-7v-6a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2" />
          </svg>
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={activeTool === 'zoom'}
          className={`editor-btn editor-btn--icon ${activeTool === 'zoom' ? 'editor-btn--active' : ''}`}
          onClick={() => onSelectTool?.('zoom')}
          title="Zoom tool (Z) — Click to zoom in, Alt+Click to zoom out, drag box to zoom"
          aria-label="Zoom tool (Z)"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14">
            <circle cx="11" cy="11" r="7" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
            <line x1="11" y1="8" x2="11" y2="14" />
            <line x1="8" y1="11" x2="14" y2="11" />
          </svg>
        </button>
        {/* Marquee Selection (M): Rectangle / Ellipse */}
        <div className="editor-toolbar__menu-wrapper" ref={selectMenuRef}>
          <button
            type="button"
            role="radio"
            aria-checked={activeTool === 'select-rect' || activeTool === 'select-ellipse'}
            className={`editor-btn editor-btn--icon ${
              activeTool === 'select-rect' || activeTool === 'select-ellipse' ? 'editor-btn--active' : ''
            }`}
            onClick={() => {
              if (activeTool === 'select-rect' || activeTool === 'select-ellipse') {
                setIsSelectMenuOpen((prev) => !prev);
              } else {
                onSelectTool?.('select-rect');
              }
            }}
            title="Marquee Selection (M) — Shift adds, Alt subtracts, Shift+Alt intersects"
            aria-label="Marquee Selection (M)"
          >
            {activeTool === 'select-ellipse' ? (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="3 3" width="14" height="14">
                <circle cx="12" cy="12" r="9" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="3 3" width="14" height="14">
                <rect x="3" y="4" width="18" height="16" rx="1" />
              </svg>
            )}
          </button>
          <button
            type="button"
            className="editor-btn props-panel__tiny-btn"
            style={{ padding: '0 4px', height: '28px', minWidth: '14px', marginLeft: '-2px' }}
            onClick={() => setIsSelectMenuOpen((prev) => !prev)}
            title="Choose marquee shape"
            aria-label="Choose marquee shape"
            aria-expanded={isSelectMenuOpen}
          >
            <svg width="8" height="8" viewBox="0 0 24 24" fill="currentColor">
              <path d="M7 10l5 5 5-5z" />
            </svg>
          </button>
          {isSelectMenuOpen && (
            <div className="editor-toolbar__shape-menu" role="menu">
              <button
                type="button"
                role="menuitem"
                className={`editor-toolbar__shape-item ${
                  activeTool === 'select-rect' ? 'editor-toolbar__shape-item--active' : ''
                }`}
                onClick={() => {
                  onSelectTool?.('select-rect');
                  setIsSelectMenuOpen(false);
                }}
              >
                <span>Rectangle Marquee (M)</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className={`editor-toolbar__shape-item ${
                  activeTool === 'select-ellipse' ? 'editor-toolbar__shape-item--active' : ''
                }`}
                onClick={() => {
                  onSelectTool?.('select-ellipse');
                  setIsSelectMenuOpen(false);
                }}
              >
                <span>Elliptical Marquee</span>
              </button>
            </div>
          )}
        </div>

        {/* Lasso Selection (L): Freehand / Polygonal */}
        <div className="editor-toolbar__menu-wrapper" ref={lassoMenuRef}>
          <button
            type="button"
            role="radio"
            aria-checked={activeTool === 'select-lasso' || activeTool === 'select-poly'}
            className={`editor-btn editor-btn--icon ${
              activeTool === 'select-lasso' || activeTool === 'select-poly' ? 'editor-btn--active' : ''
            }`}
            onClick={() => {
              if (activeTool === 'select-lasso' || activeTool === 'select-poly') {
                setIsLassoMenuOpen((prev) => !prev);
              } else {
                onSelectTool?.('select-lasso');
              }
            }}
            title="Lasso Selection (L) — Freehand or Polygonal"
            aria-label="Lasso Selection (L)"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14">
              <path d="M7 22a5 5 0 0 1-2-4" />
              <path d="M3.3 14A6.8 6.8 0 0 1 2 10c0-4.4 4.5-8 10-8s10 3.6 10 8-4.5 8-10 8a12 12 0 0 1-5-1" />
              <circle cx="5" cy="18" r="2" />
            </svg>
          </button>
          <button
            type="button"
            className="editor-btn props-panel__tiny-btn"
            style={{ padding: '0 4px', height: '28px', minWidth: '14px', marginLeft: '-2px' }}
            onClick={() => setIsLassoMenuOpen((prev) => !prev)}
            title="Choose lasso mode"
            aria-label="Choose lasso mode"
            aria-expanded={isLassoMenuOpen}
          >
            <svg width="8" height="8" viewBox="0 0 24 24" fill="currentColor">
              <path d="M7 10l5 5 5-5z" />
            </svg>
          </button>
          {isLassoMenuOpen && (
            <div className="editor-toolbar__shape-menu" role="menu">
              <button
                type="button"
                role="menuitem"
                className={`editor-toolbar__shape-item ${
                  activeTool === 'select-lasso' ? 'editor-toolbar__shape-item--active' : ''
                }`}
                onClick={() => {
                  onSelectTool?.('select-lasso');
                  setIsLassoMenuOpen(false);
                }}
              >
                <span>Freehand Lasso (L)</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className={`editor-toolbar__shape-item ${
                  activeTool === 'select-poly' ? 'editor-toolbar__shape-item--active' : ''
                }`}
                onClick={() => {
                  onSelectTool?.('select-poly');
                  setIsLassoMenuOpen(false);
                }}
              >
                <span>Polygonal Lasso</span>
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          role="radio"
          aria-checked={activeTool === 'select-wand'}
          className={`editor-btn editor-btn--icon ${activeTool === 'select-wand' ? 'editor-btn--active' : ''}`}
          onClick={() => onSelectTool?.('select-wand')}
          title="Magic Wand (W) — click to select matching colors"
          aria-label="Magic Wand (W)"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14">
            <path d="M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 11.8L19 13M17.8 6.2L19 5M3 21l9-9M12.2 6.2L11 5" />
          </svg>
        </button>

        <button
          type="button"
          role="radio"
          aria-checked={activeTool === 'crop'}
          className={`editor-btn editor-btn--icon ${activeTool === 'crop' ? 'editor-btn--active' : ''}`}
          onClick={() => onSelectTool?.('crop')}
          title="Crop tool (C)"
          aria-label="Crop tool (C)"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14">
            <path d="M6 2v14a2 2 0 0 0 2 2h14" />
            <path d="M18 22V8a2 2 0 0 0-2-2H2" />
          </svg>
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={activeTool === 'brush'}
          className={`editor-btn editor-btn--icon ${activeTool === 'brush' ? 'editor-btn--active' : ''}`}
          onClick={() => onSelectTool?.('brush')}
          title="Brush tool (B) — smooth freehand painting on paint layers"
          aria-label="Brush tool (B)"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14">
            <path d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z" />
            <path d="M17.5 4.5l2 2" />
            <path d="M9 15c-3 1-5 3.5-5 5.5a2.5 2.5 0 0 0 4.5 1.5c1.5-1.5 2-3.5 2-5" />
          </svg>
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={activeTool === 'eraser'}
          className={`editor-btn editor-btn--icon ${activeTool === 'eraser' ? 'editor-btn--active' : ''}`}
          onClick={() => onSelectTool?.('eraser')}
          title="Eraser tool (E) — erase pixels on paint layers"
          aria-label="Eraser tool (E)"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14">
            <path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21" />
            <path d="M22 21H7" />
            <path d="m5 11 9 9" />
          </svg>
        </button>
        {/* Paint Bucket & Gradient Tool (G) */}
        <div className="editor-toolbar__menu-wrapper" ref={fillMenuRef}>
          <button
            type="button"
            role="radio"
            aria-checked={activeTool === 'bucket' || activeTool === 'gradient'}
            className={`editor-btn editor-btn--icon ${
              activeTool === 'bucket' || activeTool === 'gradient' ? 'editor-btn--active' : ''
            }`}
            onClick={() => {
              if (activeTool === 'bucket' || activeTool === 'gradient') {
                setIsFillMenuOpen((prev) => !prev);
              } else {
                onSelectTool?.('bucket');
              }
            }}
            title={
              activeTool === 'gradient'
                ? 'Gradient tool (G) — drag on paint layer'
                : 'Paint bucket tool (G) — flood fill on paint layers'
            }
            aria-label="Bucket / Gradient tool (G)"
          >
            {activeTool === 'gradient' ? (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14">
                <rect x="3" y="4" width="18" height="16" rx="2" />
                <line x1="7" y1="8" x2="17" y2="16" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14">
                <path d="M19 11l-8-8-8.5 8.5a2.12 2.12 0 0 0 0 3l5 5a2.12 2.12 0 0 0 3 0L19 11z" />
                <path d="M5 2l5 5" />
                <path d="M2 13h15" />
                <path d="M22 20a2 2 0 1 1-4 0c0-1.6 2-3 2-3s2 1.4 2 3z" />
              </svg>
            )}
          </button>
          <button
            type="button"
            className="editor-btn props-panel__tiny-btn"
            style={{ padding: '0 4px', height: '28px', minWidth: '14px', marginLeft: '-2px' }}
            onClick={() => setIsFillMenuOpen((prev) => !prev)}
            title="Choose Bucket or Gradient tool"
            aria-label="Choose Bucket or Gradient tool"
            aria-expanded={isFillMenuOpen}
          >
            <svg width="8" height="8" viewBox="0 0 24 24" fill="currentColor">
              <path d="M7 10l5 5 5-5z" />
            </svg>
          </button>
          {isFillMenuOpen && (
            <div className="editor-toolbar__shape-menu" role="menu">
              <button
                type="button"
                role="menuitem"
                className={`editor-toolbar__shape-item ${
                  activeTool === 'bucket' ? 'editor-toolbar__shape-item--active' : ''
                }`}
                onClick={() => {
                  onSelectTool?.('bucket');
                  setIsFillMenuOpen(false);
                }}
              >
                <span>Paint Bucket (G)</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className={`editor-toolbar__shape-item ${
                  activeTool === 'gradient' ? 'editor-toolbar__shape-item--active' : ''
                }`}
                onClick={() => {
                  onSelectTool?.('gradient');
                  setIsFillMenuOpen(false);
                }}
              >
                <span>Gradient Fill (G)</span>
              </button>
            </div>
          )}
        </div>
        <button
          type="button"
          role="radio"
          aria-checked={activeTool === 'eyedropper'}
          className={`editor-btn editor-btn--icon ${activeTool === 'eyedropper' ? 'editor-btn--active' : ''}`}
          onClick={() => onSelectTool?.('eyedropper')}
          title="Eyedropper tool (I) — sample canvas color (or Alt+Click with Brush)"
          aria-label="Eyedropper tool (I)"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14">
            <path d="m14 7 3 3" />
            <path d="m2 22 5.5-1.5L21.1 6.9a2.1 2.1 0 0 0 0-3v0a2.1 2.1 0 0 0-3 0L4.5 17.5 3 23z" />
          </svg>
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={activeTool === 'text'}
          className={`editor-btn editor-btn--icon ${activeTool === 'text' ? 'editor-btn--active' : ''}`}
          onClick={() => onSelectTool?.('text')}
          title="Text tool (T) — click to place text, Esc to finish"
          aria-label="Text tool (T)"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14">
            <polyline points="4 7 4 4 20 4 20 7" />
            <line x1="9" y1="20" x2="15" y2="20" />
            <line x1="12" y1="4" x2="12" y2="20" />
          </svg>
        </button>

        {/* Shape Tool (U) with Dropdown */}
        <div className="editor-toolbar__menu-wrapper" ref={shapeMenuRef}>
          <button
            type="button"
            role="radio"
            aria-checked={activeTool === 'shape'}
            className={`editor-btn editor-btn--icon ${activeTool === 'shape' ? 'editor-btn--active' : ''}`}
            onClick={() => {
              if (activeTool === 'shape') {
                setIsShapeMenuOpen((prev) => !prev);
              } else {
                onSelectTool?.('shape');
              }
            }}
            title={`Shape tool: ${(SHAPE_KINDS.find((s) => s.id === activeShapeKind) || SHAPE_KINDS[0]).label} (U) — drag to draw, Shift constrains proportions`}
            aria-label={`Shape tool (U) — ${(SHAPE_KINDS.find((s) => s.id === activeShapeKind) || SHAPE_KINDS[0]).label}`}
          >
            {(SHAPE_KINDS.find((s) => s.id === activeShapeKind) || SHAPE_KINDS[0]).icon}
          </button>
          <button
            type="button"
            className="editor-btn props-panel__tiny-btn"
            style={{ padding: '0 4px', height: '28px', minWidth: '14px', marginLeft: '-2px' }}
            onClick={() => setIsShapeMenuOpen((prev) => !prev)}
            title="Choose shape kind"
            aria-label="Choose shape kind"
            aria-expanded={isShapeMenuOpen}
          >
            <svg width="8" height="8" viewBox="0 0 24 24" fill="currentColor">
              <path d="M7 10l5 5 5-5z" />
            </svg>
          </button>

          {isShapeMenuOpen && (
            <div className="editor-toolbar__shape-menu" role="menu">
              {SHAPE_KINDS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  className={`editor-toolbar__shape-item ${
                    activeShapeKind === item.id ? 'editor-toolbar__shape-item--active' : ''
                  }`}
                  onClick={() => {
                    onSelectShapeKind?.(item.id);
                    onSelectTool?.('shape');
                    setIsShapeMenuOpen(false);
                  }}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Stickers Button */}
        <button
          type="button"
          className="editor-btn editor-btn--icon"
          onClick={() => onOpenStickers?.()}
          title="Stickers — handcrafted vector stickers"
          aria-label="Open Stickers panel"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14">
            <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
          </svg>
        </button>
      </div>

      {/* ── Quick Brush / Eraser Bar (When active) ── */}
      {(activeTool === 'brush' || activeTool === 'eraser') && brushSettings && (
        <>
          <div className="editor-toolbar__separator" />
          <div className="editor-toolbar__group" title="Quick brush adjustments">
            <span style={{ fontSize: '12px', color: 'var(--text-secondary, #a1a1aa)', fontWeight: 500 }}>
              {activeTool === 'brush' ? 'Brush' : 'Eraser'}:
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
              <span style={{ fontSize: '11px', color: 'var(--text-secondary, #a1a1aa)' }}>Size</span>
              <input
                type="range"
                min="1"
                max="500"
                value={brushSettings.size || 20}
                onChange={(e) => onUpdateBrushSettings?.({ size: Number(e.target.value) })}
                style={{ width: '65px', accentColor: 'var(--accent-gold, #d4af37)', cursor: 'pointer' }}
                title={`Brush size: ${brushSettings.size}px ([ and ])`}
              />
              <span style={{ fontSize: '11px', minWidth: '24px', fontFamily: 'monospace' }}>
                {brushSettings.size}
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', marginLeft: '6px' }}>
              <span style={{ fontSize: '11px', color: 'var(--text-secondary, #a1a1aa)' }}>Hardness</span>
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={brushSettings.hardness ?? 0.8}
                onChange={(e) => onUpdateBrushSettings?.({ hardness: Number(e.target.value) })}
                style={{ width: '55px', accentColor: 'var(--accent-gold, #d4af37)', cursor: 'pointer' }}
                title={`Brush hardness: ${Math.round((brushSettings.hardness ?? 0.8) * 100)}% (Shift+[ and Shift+])`}
              />
              <span style={{ fontSize: '11px', minWidth: '28px', fontFamily: 'monospace' }}>
                {Math.round((brushSettings.hardness ?? 0.8) * 100)}%
              </span>
            </div>

            {activeTool === 'brush' && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px', marginLeft: '6px' }}>
                <input
                  type="color"
                  value={brushSettings.color || '#d4af37'}
                  onChange={(e) => onUpdateBrushSettings?.({ color: e.target.value })}
                  style={{
                    width: '20px',
                    height: '20px',
                    padding: 0,
                    border: '1px solid rgba(255,255,255,0.3)',
                    borderRadius: '50%',
                    background: 'none',
                    cursor: 'pointer',
                  }}
                  title={`Brush Color: ${brushSettings.color}`}
                />
              </div>
            )}
          </div>
        </>
      )}

      {/* ── Quick Bucket / Gradient Options Bar (When active) ── */}
      {(activeTool === 'bucket' || activeTool === 'gradient') && bucketSettings && (
        <>
          <div className="editor-toolbar__separator" />
          <div className="editor-toolbar__group" title="Fill tool options">
            <span style={{ fontSize: '12px', color: 'var(--text-secondary, #a1a1aa)', fontWeight: 500 }}>
              {activeTool === 'gradient' ? 'Gradient:' : 'Bucket:'}
            </span>
            {activeTool === 'bucket' && (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <span style={{ fontSize: '11px', color: 'var(--text-secondary, #a1a1aa)' }}>Tolerance</span>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    value={bucketSettings.tolerance ?? 32}
                    onChange={(e) => onUpdateBucketSettings?.({ tolerance: Number(e.target.value) })}
                    style={{ width: '65px', accentColor: 'var(--accent-gold, #d4af37)', cursor: 'pointer' }}
                    title={`Tolerance: ${bucketSettings.tolerance ?? 32}`}
                  />
                  <span style={{ fontSize: '11px', minWidth: '24px', fontFamily: 'monospace' }}>
                    {bucketSettings.tolerance ?? 32}
                  </span>
                </div>

                <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11px', color: 'var(--text-secondary, #a1a1aa)', cursor: 'pointer', marginLeft: '6px' }}>
                  <input
                    type="checkbox"
                    checked={bucketSettings.contiguous ?? true}
                    onChange={(e) => onUpdateBucketSettings?.({ contiguous: e.target.checked })}
                    style={{ accentColor: 'var(--accent-gold, #d4af37)' }}
                  />
                  <span>Contiguous</span>
                </label>
              </>
            )}

            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', marginLeft: '6px' }}>
              <input
                type="color"
                value={brushSettings?.color || '#d4af37'}
                onChange={(e) => onUpdateBrushSettings?.({ color: e.target.value })}
                style={{
                  width: '20px',
                  height: '20px',
                  padding: 0,
                  border: '1px solid rgba(255,255,255,0.3)',
                  borderRadius: '50%',
                  background: 'none',
                  cursor: 'pointer',
                }}
                title={`Fill Color: ${brushSettings?.color || '#d4af37'}`}
              />
              {activeTool === 'gradient' && (
                <span style={{ fontSize: '10px', color: 'var(--text-secondary, #71717a)' }}>
                  (Drag across paint layer)
                </span>
              )}
            </div>
          </div>
        </>
      )}

      {/* ── Quick Eyedropper Status (When active) ── */}
      {activeTool === 'eyedropper' && (
        <>
          <div className="editor-toolbar__separator" />
          <div className="editor-toolbar__group" title="Eyedropper tool">
            <span style={{ fontSize: '12px', color: 'var(--text-secondary, #a1a1aa)', fontWeight: 500 }}>
              Sampled:
            </span>
            <div
              style={{
                width: '18px',
                height: '18px',
                borderRadius: '50%',
                background: brushSettings?.color || '#d4af37',
                border: '1px solid rgba(255,255,255,0.4)',
                boxShadow: '0 0 4px rgba(0,0,0,0.5)',
              }}
              title={`Active sampled color: ${brushSettings?.color || '#d4af37'}`}
            />
            <span style={{ fontSize: '11px', fontFamily: 'monospace', color: 'var(--accent-gold, #d4af37)' }}>
              {brushSettings?.color || '#d4af37'}
            </span>
            <span style={{ fontSize: '10px', color: 'var(--text-secondary, #71717a)', marginLeft: '4px' }}>
              (Click canvas to sample)
            </span>
          </div>
        </>
      )}

      {/* ── Quick Magic Wand Options Bar (When active) ── */}
      {activeTool === 'select-wand' && wandSettings && (
        <>
          <div className="editor-toolbar__separator" />
          <div className="editor-toolbar__group" title="Magic Wand options">
            <span style={{ fontSize: '12px', color: 'var(--text-secondary, #a1a1aa)', fontWeight: 500 }}>
              Wand:
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
              <span style={{ fontSize: '11px', color: 'var(--text-secondary, #a1a1aa)' }}>Tolerance</span>
              <input
                type="range"
                min="0"
                max="100"
                value={wandSettings.tolerance ?? 32}
                onChange={(e) => onUpdateWandSettings?.({ tolerance: Number(e.target.value) })}
                style={{ width: '65px', accentColor: 'var(--accent-gold, #d4af37)', cursor: 'pointer' }}
                title={`Tolerance: ${wandSettings.tolerance ?? 32}`}
              />
              <span style={{ fontSize: '11px', minWidth: '22px', fontFamily: 'monospace' }}>
                {wandSettings.tolerance ?? 32}
              </span>
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11px', color: 'var(--text-secondary, #a1a1aa)', cursor: 'pointer', marginLeft: '4px' }}>
              <input
                type="checkbox"
                checked={wandSettings.contiguous ?? true}
                onChange={(e) => onUpdateWandSettings?.({ contiguous: e.target.checked })}
                style={{ accentColor: 'var(--accent-gold, #d4af37)' }}
              />
              <span>Contiguous</span>
            </label>

            <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11px', color: 'var(--text-secondary, #a1a1aa)', cursor: 'pointer', marginLeft: '4px' }}>
              <input
                type="checkbox"
                checked={wandSettings.antiAlias ?? true}
                onChange={(e) => onUpdateWandSettings?.({ antiAlias: e.target.checked })}
                style={{ accentColor: 'var(--accent-gold, #d4af37)' }}
              />
              <span>Anti-alias</span>
            </label>

            <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11px', color: 'var(--text-secondary, #a1a1aa)', cursor: 'pointer', marginLeft: '4px' }}>
              <input
                type="checkbox"
                checked={wandSettings.sampleAllLayers ?? true}
                onChange={(e) => onUpdateWandSettings?.({ sampleAllLayers: e.target.checked })}
                style={{ accentColor: 'var(--accent-gold, #d4af37)' }}
              />
              <span>All Layers</span>
            </label>

            {isWandBusy && (
              <span
                role="status"
                style={{
                  fontSize: '11px',
                  color: 'var(--accent-gold, #d4af37)',
                  fontWeight: 600,
                  marginLeft: '6px',
                }}
              >
                Selecting…
              </span>
            )}
          </div>
        </>
      )}

      {/* ── Selection Actions Bar (when selection active or selection tool active) ── */}
      {(hasSelection ||
        activeTool === 'select-rect' ||
        activeTool === 'select-ellipse' ||
        activeTool === 'select-lasso' ||
        activeTool === 'select-poly' ||
        activeTool === 'select-wand') && (
        <>
          <div className="editor-toolbar__separator" />
          <div className="editor-toolbar__group" title="Selection commands">
            <button
              type="button"
              className="editor-btn"
              onClick={() => onSelectAll?.()}
              title="Select All (Ctrl+A)"
            >
              All
            </button>
            <button
              type="button"
              className="editor-btn"
              disabled={!hasSelection}
              onClick={() => onDeselect?.()}
              title="Deselect (Ctrl+Shift+A or Esc)"
            >
              Deselect
            </button>
            <button
              type="button"
              className="editor-btn"
              onClick={() => onInvertSelection?.()}
              title="Invert Selection (Ctrl+Shift+I)"
            >
              Invert
            </button>
            <button
              type="button"
              className="editor-btn"
              onClick={() => onOpenColorRange?.()}
              title="Select Color Range (non-contiguous global match)"
            >
              Color Range…
            </button>

            <div className="editor-toolbar__menu-wrapper" ref={modifyMenuRef}>
              <button
                type="button"
                className="editor-btn"
                disabled={!hasSelection}
                onClick={() => setIsModifyMenuOpen((prev) => !prev)}
                title="Modify selection (Grow, Shrink, Smooth, Feather)"
              >
                Modify ▾
              </button>
              {isModifyMenuOpen && (
                <div className="editor-toolbar__shape-menu" role="menu">
                  {['grow', 'shrink', 'smooth', 'feather'].map((m) => (
                    <button
                      key={m}
                      type="button"
                      role="menuitem"
                      className="editor-toolbar__shape-item"
                      style={{ textTransform: 'capitalize' }}
                      onClick={() => {
                        setIsModifyMenuOpen(false);
                        onOpenModifySelection?.(m);
                      }}
                    >
                      <span>{m}…</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              className="editor-btn"
              disabled={!hasSelection}
              onClick={() => onOpenRefineEdge?.()}
              title="Refine Edge (Smooth, Feather, Shift Edge with overlay preview)"
            >
              Refine Edge…
            </button>
            <button
              type="button"
              className="editor-btn"
              disabled={!hasSelection}
              onClick={() => onFillSelection?.()}
              title="Fill selection on paint layer with active color"
            >
              Fill
            </button>
            <button
              type="button"
              className="editor-btn"
              disabled={!hasSelection}
              onClick={() => onClearSelection?.()}
              title="Clear selected pixels on paint layer (Delete)"
            >
              Clear
            </button>
            <button
              type="button"
              className="editor-btn"
              disabled={!hasSelection}
              onClick={() => onLayerViaCopy?.()}
              title="Copy selected pixels into a new layer (Ctrl+J)"
            >
              Copy Layer
            </button>
          </div>
        </>
      )}

      <div className="editor-toolbar__separator" />

      <div className="editor-toolbar__group">
        <button
          className="editor-btn"
          disabled={!canUndo}
          onClick={() => (onUndo ? onUndo() : store.getState().undo())}
          aria-label="Undo"
          title="Undo (Ctrl+Z)"
        >
          ↩ Undo
        </button>
        <button
          className="editor-btn"
          disabled={!canRedo}
          onClick={() => (onRedo ? onRedo() : store.getState().redo())}
          aria-label="Redo"
          title="Redo (Ctrl+Shift+Z or Ctrl+Y)"
        >
          ↪ Redo
        </button>
        <button
          type="button"
          className={`editor-btn ${isComparingSession ? 'editor-btn--active' : ''}`}
          onPointerDown={() => store.getState().setIsComparingSession(true)}
          onPointerUp={() => store.getState().setIsComparingSession(false)}
          onPointerLeave={() => store.getState().setIsComparingSession(false)}
          onTouchStart={() => store.getState().setIsComparingSession(true)}
          onTouchEnd={() => store.getState().setIsComparingSession(false)}
          aria-label="Hold to compare against session start"
          title="Hold to preview document when editing session started"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14">
            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
          <span>{isComparingSession ? 'Viewing Original…' : 'Hold to Compare'}</span>
        </button>
      </div>

      <div className="editor-toolbar__separator" />

      <div className="editor-toolbar__group">
        <button
          type="button"
          className="editor-btn"
          onClick={() => fileInputRef.current?.click()}
          title="Add image layer from your device"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14">
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          <span>Add Image</span>
        </button>
        <button
          type="button"
          className="editor-btn"
          onClick={() => onNewPaintLayer?.()}
          title="Create a transparent paint layer the size of the artboard"
          aria-label="New Paint Layer"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14">
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          <span>+ Paint Layer</span>
        </button>
        <button
          type="button"
          className="editor-btn"
          onClick={() => onNewFillLayer?.('gradient')}
          title="Create a gradient or solid background fill layer covering the artboard"
          aria-label="New Fill Layer"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14">
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          <span>+ Fill Layer</span>
        </button>
      </div>

      <div className="editor-toolbar__separator" />

      <div className="editor-toolbar__group">
        <button
          type="button"
          className="editor-btn editor-btn--gold"
          onClick={onOpenExport}
          title="Export image or save to gallery"
          aria-label="Export image"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14">
            <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3" />
          </svg>
          <span>Export</span>
        </button>
      </div>

      <div className="editor-toolbar__separator" />

      <div className="editor-toolbar__group">
        <label htmlFor="editor-preset-select" className="sr-only">
          Document Preset
        </label>
        <select
          id="editor-preset-select"
          className="editor-select"
          value={`${docSize.width}x${docSize.height}`}
          onChange={handlePresetSelect}
          aria-label="Document size preset"
        >
          {PRESETS.map((p) => (
            <option key={p.label} value={`${p.width}x${p.height}`}>
              {p.label}
            </option>
          ))}
          {!PRESETS.some((p) => p.width === docSize.width && p.height === docSize.height) && (
            <option value={`${docSize.width}x${docSize.height}`}>
              Custom ({docSize.width} × {docSize.height})
            </option>
          )}
        </select>
        <span className="editor-toolbar__dim" title="Current document dimensions">
          {docSize.width} × {docSize.height}
        </span>
        <button
          type="button"
          className="editor-btn"
          onClick={onOpenImageSize}
          title="Scale entire artwork and layers proportionally"
        >
          Image Size…
        </button>
        <button
          type="button"
          className="editor-btn"
          onClick={onOpenCanvasSize}
          title="Resize canvas bounds with anchor grid"
        >
          Canvas Size…
        </button>
        <button
          type="button"
          className="editor-btn"
          onClick={onResetSize}
          title="Reset canvas size and layers to session start baseline"
        >
          Reset Size
        </button>
      </div>

      <div className="editor-toolbar__separator" />

      {/* ── Grid & Snap Controls ── */}
      <div className="editor-toolbar__group" title="Grid overlay and smart snap guides">
        <div className="editor-toolbar__menu-wrapper" ref={gridMenuRef}>
          <button
            type="button"
            className={`editor-btn ${gridSettings.enabled ? 'editor-btn--active' : ''}`}
            onClick={() => store.getState().setGridSettings({ enabled: !gridSettings.enabled })}
            title="Toggle artboard grid overlay"
            aria-pressed={gridSettings.enabled}
          >
            # Grid
          </button>
          <button
            type="button"
            className="editor-btn props-panel__tiny-btn"
            style={{ padding: '0 4px', height: '28px', minWidth: '14px', marginLeft: '-2px' }}
            onClick={() => setIsGridMenuOpen((prev) => !prev)}
            title="Grid size & color settings"
            aria-label="Grid settings"
            aria-expanded={isGridMenuOpen}
          >
            <svg width="8" height="8" viewBox="0 0 24 24" fill="currentColor">
              <path d="M7 10l5 5 5-5z" />
            </svg>
          </button>
          {isGridMenuOpen && (
            <div className="editor-toolbar__shape-menu" style={{ padding: '8px 10px', minWidth: '185px', gap: '8px' }}>
              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11px' }}>
                <span>Show Grid</span>
                <input
                  type="checkbox"
                  checked={Boolean(gridSettings.enabled)}
                  onChange={(e) => store.getState().setGridSettings({ enabled: e.target.checked })}
                />
              </label>
              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11px' }}>
                <span>Size (px)</span>
                <input
                  type="number"
                  min={4}
                  max={512}
                  step={4}
                  value={gridSettings.size || 32}
                  onChange={(e) => store.getState().setGridSettings({ size: Number(e.target.value) })}
                  style={{ width: '64px', background: 'var(--surface-2)', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: '4px', padding: '2px 4px', fontSize: '11px' }}
                />
              </label>
              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11px' }}>
                <span>Color</span>
                <input
                  type="color"
                  value={gridSettings.color || '#d4af37'}
                  onChange={(e) => store.getState().setGridSettings({ color: e.target.value })}
                  style={{ width: '28px', height: '20px', border: 'none', background: 'transparent', cursor: 'pointer' }}
                />
              </label>
            </div>
          )}
        </div>

        <button
          type="button"
          className={`editor-btn ${snapEnabled ? 'editor-btn--active' : ''}`}
          onClick={() => store.getState().setSnapEnabled(!snapEnabled)}
          title="Snap guides to artboard & layers (Hold Alt while dragging to disable temporarily)"
          aria-pressed={snapEnabled}
        >
          🧲 Snap
        </button>
      </div>

      <div className="editor-toolbar__separator" />

      <div className="editor-toolbar__group">
        <button
          type="button"
          className="editor-btn editor-btn--icon"
          onClick={onOpenShortcuts}
          title="Keyboard shortcuts (?)"
          aria-label="Keyboard shortcuts"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14">
            <circle cx="12" cy="12" r="10" />
            <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3M12 17h.01" />
          </svg>
        </button>
      </div>
    </div>
  );
}
