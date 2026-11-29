import { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { DEFAULT_ADJUSTMENTS, createLayerId } from '../document/schema.js';
import { editImage } from '../../lib/api.js';
import { getLayerDataUrl } from '../engine/imageLoader.js';
import { AVAILABLE_FONTS, loadFont } from '../engine/fonts.js';
import { ColorPicker } from './ColorPicker.jsx';
import { isGradient, createDefaultLinearGradient } from '../engine/gradients.js';
import { GradientEditor } from './GradientEditor.jsx';
import {
  compileAdjustmentsLuts,
  computeHistogram,
  computeAdjustedHistogram,
} from '../engine/lutEngine.js';
import { HistogramWidget } from './HistogramWidget.jsx';
import { LevelsEditor } from './LevelsEditor.jsx';
import { CurvesEditor } from './CurvesEditor.jsx';

const BLEND_MODES = [
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'soft-light',
  'hard-light',
  'difference',
];

const AI_EDIT_PRESETS = [
  'Oil painting style',
  'Watercolor wash',
  'Cyberpunk neon',
  'Studio Ghibli anime',
  'Pencil sketch',
  'Vintage film photo',
  'Anime style',
  'Make it nighttime',
  'Golden hour glow',
];

/**
 * PropertiesPanel — shows opacity, blend mode, transforms, adjustments,
 * and AI Edit (SDXL Lightning img2img) for the currently selected layer.
 */
export function PropertiesPanel({
  store,
  assetStore,
  brushSettings,
  onUpdateBrushSettings,
  activeTool,
  bucketSettings,
  onUpdateBucketSettings,
}) {
  const [layer, setLayer] = useState(null);
  const [locked, setLocked] = useState(false);
  const [isComparing, setIsComparing] = useState(false);
  const [isComparingSession, setIsComparingSession] = useState(false);
  const [aspectLocked, setAspectLocked] = useState(true);

  // AI Edit state
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiStrength, setAiStrength] = useState(75);
  const [isAiLoading, setIsAiLoading] = useState(false);
  const [aiError, setAiError] = useState(null);

  // Gesture coalescing & INP-optimized throttling refs & states
  const gestureActiveRef = useRef(false);
  const rafIdRef = useRef(null);
  const rafOpacityIdRef = useRef(null);
  const pendingAdjustmentRef = useRef(null);
  const pendingOpacityRef = useRef(null);
  const [draggingOpacity, setDraggingOpacity] = useState(null);
  const [draggingAdjustments, setDraggingAdjustments] = useState({});
  const [adjTab, setAdjTab] = useState('basic'); // 'basic' | 'levels' | 'curves'
  const [origPixels, setOrigPixels] = useState(null);

  // Subscribe to store: extract selected layer's relevant properties
  useEffect(() => {
    const update = (state) => {
      setIsComparingSession((prev) => (prev === state.isComparingSession ? prev : state.isComparingSession));

      const selId = state.selectedLayerId;
      if (!selId) {
        setLayer(null);
        setLocked(false);
        return;
      }
      const l = state.document.layers.find((ly) => ly.id === selId);
      if (!l) {
        setLayer(null);
        setLocked(false);
        return;
      }
      setLayer((prev) => {
        const adj = l.adjustments || DEFAULT_ADJUSTMENTS;
        const prevAdj = prev?.adjustments;
        const adjEqual =
          prevAdj &&
          prevAdj.brightness === adj.brightness &&
          prevAdj.contrast === adj.contrast &&
          prevAdj.saturation === adj.saturation &&
          prevAdj.blur === adj.blur &&
          prevAdj.grayscale === adj.grayscale &&
          prevAdj.sepia === adj.sepia &&
          prevAdj.invert === adj.invert &&
          prevAdj.levels === adj.levels &&
          prevAdj.curves === adj.curves;

        const textEqual =
          l.type !== 'text' ||
          (prev &&
            prev.text === l.text &&
            prev.fontFamily === l.fontFamily &&
            prev.fontSize === l.fontSize &&
            prev.fontWeight === l.fontWeight &&
            prev.fontStyle === l.fontStyle &&
            prev.fill === l.fill &&
            prev.align === l.align &&
            prev.lineHeight === l.lineHeight &&
            prev.letterSpacing === l.letterSpacing &&
            prev.stroke === l.stroke &&
            prev.strokeWidth === l.strokeWidth &&
            JSON.stringify(prev.shadow) === JSON.stringify(l.shadow));

        const fillEqual =
          l.type !== 'fill' ||
          (prev &&
            (isGradient(l.fill)
              ? JSON.stringify(prev.fill) === JSON.stringify(l.fill)
              : prev.fill === l.fill));

        const shapeEqual =
          l.type !== 'shape' ||
          (prev &&
            prev.shape === l.shape &&
            prev.shapeKind === l.shapeKind &&
            (isGradient(l.fill) ? JSON.stringify(prev.fill) === JSON.stringify(l.fill) : prev.fill === l.fill) &&
            prev.stroke === l.stroke &&
            prev.strokeWidth === l.strokeWidth &&
            prev.cornerRadius === l.cornerRadius &&
            prev.points === l.points &&
            prev.sides === l.sides &&
            prev.innerRatio === l.innerRatio &&
            prev.arrowhead === l.arrowhead &&
            prev.svgPath === l.svgPath &&
            prev.stickerId === l.stickerId);

        if (
          prev &&
          prev.id === l.id &&
          prev.x === l.x &&
          prev.y === l.y &&
          prev.scaleX === l.scaleX &&
          prev.scaleY === l.scaleY &&
          prev.width === l.width &&
          prev.height === l.height &&
          prev.opacity === l.opacity &&
          prev.blendMode === l.blendMode &&
          prev.rotation === l.rotation &&
          prev.flipX === l.flipX &&
          prev.flipY === l.flipY &&
          prev.locked === l.locked &&
          prev.name === l.name &&
          adjEqual &&
          textEqual &&
          shapeEqual &&
          fillEqual
        ) {
          return prev;
        }
        return {
          id: l.id,
          name: l.name,
          type: l.type,
          assetId: l.assetId,
          text: l.text,
          fontFamily: l.fontFamily,
          fontSize: l.fontSize,
          fontWeight: l.fontWeight,
          fontStyle: l.fontStyle,
          fill: l.fill,
          align: l.align,
          lineHeight: l.lineHeight,
          letterSpacing: l.letterSpacing,
          stroke: l.stroke,
          strokeWidth: l.strokeWidth,
          shadow: l.shadow ? { ...l.shadow } : null,
          shape: l.shape,
          shapeKind: l.shapeKind,
          cornerRadius: l.cornerRadius,
          points: l.points,
          sides: l.sides,
          innerRatio: l.innerRatio,
          arrowhead: l.arrowhead,
          svgPath: l.svgPath,
          viewBox: l.viewBox,
          stickerId: l.stickerId,
          width: l.width,
          height: l.height,
          x: l.x,
          y: l.y,
          scaleX: l.scaleX,
          scaleY: l.scaleY,
          opacity: l.opacity,
          blendMode: l.blendMode,
          rotation: l.rotation,
          flipX: l.flipX,
          flipY: l.flipY,
          locked: l.locked,
          adjustments: { ...adj },
        };
      });
      setLocked(l.locked);
    };
    update(store.getState());
    return store.subscribe(update);
  }, [store]);

  const dispatch = useCallback(
    (action) => store.getState().dispatch(action),
    [store],
  );

  // Sample downscaled original asset pixels for live Histogram & Auto Levels
  const activeAssetId = layer?.type === 'image' ? layer.assetId : null;
  useEffect(() => {
    if (!activeAssetId || !assetStore) {
      setOrigPixels(null);
      return;
    }
    const url = assetStore.getUrl(activeAssetId);
    if (!url) {
      setOrigPixels(null);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (cancelled) return;
      const w = img.naturalWidth || img.width || 1;
      const h = img.naturalHeight || img.height || 1;
      const scale = Math.min(1, 256 / Math.max(w, h));
      const sw = Math.max(1, Math.round(w * scale));
      const sh = Math.max(1, Math.round(h * scale));
      const off = document.createElement('canvas');
      off.width = sw;
      off.height = sh;
      const ctx = off.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, sw, sh);
        const data = ctx.getImageData(0, 0, sw, sh).data;
        setOrigPixels(data);
      }
    };
    img.src = url;
    return () => {
      cancelled = true;
    };
  }, [activeAssetId, assetStore]);

  const originalHistogram = useMemo(() => computeHistogram(origPixels), [origPixels]);
  const adjustedHistogram = useMemo(() => {
    const adjObj = layer?.adjustments;
    if (!origPixels || !adjObj) return originalHistogram;
    const luts = compileAdjustmentsLuts(adjObj);
    return computeAdjustedHistogram(origPixels, luts);
  }, [origPixels, originalHistogram, layer?.adjustments]);

  // ── Unified Slider Gesture Coalescing & rAF Throttling ──

  const handleSliderPointerDown = () => {
    if (locked) return;
    gestureActiveRef.current = true;
    store.getState().beginGesture();
  };

  const handleSliderPointerUp = useCallback(() => {
    if (rafIdRef.current) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    if (rafOpacityIdRef.current) {
      cancelAnimationFrame(rafOpacityIdRef.current);
      rafOpacityIdRef.current = null;
    }
    if (pendingOpacityRef.current !== null && layer) {
      dispatch({
        type: 'setOpacity',
        layerId: layer.id,
        opacity: pendingOpacityRef.current,
      });
      pendingOpacityRef.current = null;
    }
    if (pendingAdjustmentRef.current && layer) {
      dispatch({
        type: 'setAdjustments',
        layerId: layer.id,
        adjustments: pendingAdjustmentRef.current,
      });
      pendingAdjustmentRef.current = null;
    }
    setDraggingOpacity(null);
    setDraggingAdjustments({});
    if (gestureActiveRef.current) {
      gestureActiveRef.current = false;
      store.getState().endGesture();
    }
  }, [dispatch, layer, store]);

  // Global pointerup so releasing outside control always closes gesture cleanly
  useEffect(() => {
    window.addEventListener('pointerup', handleSliderPointerUp);
    return () => window.removeEventListener('pointerup', handleSliderPointerUp);
  }, [handleSliderPointerUp]);

  // ── Opacity (Throttled with rAF for <16ms INP) ───────────

  const handleOpacityChange = (e) => {
    if (!layer || locked) return;
    const val = parseFloat(e.target.value) / 100;
    setDraggingOpacity(Math.round(val * 100));
    pendingOpacityRef.current = val;

    if (!rafOpacityIdRef.current) {
      rafOpacityIdRef.current = requestAnimationFrame(() => {
        if (pendingOpacityRef.current !== null && layer) {
          dispatch({
            type: 'setOpacity',
            layerId: layer.id,
            opacity: pendingOpacityRef.current,
          });
          pendingOpacityRef.current = null;
        }
        rafOpacityIdRef.current = null;
      });
    }
  };

  // ── Adjustments Slider Changes (Throttled with rAF) ──────

  const handleAdjustmentChange = (key, rawVal) => {
    if (!layer || locked) return;
    const val = Number(rawVal);
    setDraggingAdjustments((prev) => ({ ...prev, [key]: val }));
    pendingAdjustmentRef.current = {
      ...(pendingAdjustmentRef.current || {}),
      [key]: val,
    };

    if (!rafIdRef.current) {
      rafIdRef.current = requestAnimationFrame(() => {
        if (pendingAdjustmentRef.current && layer) {
          dispatch({
            type: 'setAdjustments',
            layerId: layer.id,
            adjustments: pendingAdjustmentRef.current,
          });
          pendingAdjustmentRef.current = null;
        }
        rafIdRef.current = null;
      });
    }
  };

  // ── Filter Toggles ──────────────────────────────────────

  const handleToggleAdjustment = (key) => {
    if (!layer || locked) return;
    const current = Boolean(layer.adjustments?.[key]);
    dispatch({
      type: 'setAdjustments',
      layerId: layer.id,
      adjustments: { [key]: !current },
    });
  };

  // ── Reset Buttons ───────────────────────────────────────

  const handleResetLayer = () => {
    if (!layer || locked) return;
    dispatch({ type: 'resetAdjustments', layerId: layer.id });
  };

  const handleResetAll = () => {
    dispatch({ type: 'resetAllAdjustments' });
  };

  // ── Compare Layer Filters (Hold) ────────────────────────

  const startComparing = () => {
    if (!layer) return;
    setIsComparing(true);
    store.getState().setComparingLayerId(layer.id);
  };

  const stopComparing = () => {
    setIsComparing(false);
    store.getState().setComparingLayerId(null);
  };

  // ── AI Edit (SDXL Lightning img2img) ────────────────────

  const handleApplyAiEdit = async () => {
    const prompt = aiPrompt.trim();
    if (!prompt || !layer || !assetStore || isAiLoading || locked) return;

    setIsAiLoading(true);
    setAiError(null);

    try {
      // 1. Export the selected layer's image with adjustments to base64
      const dataUrl = await getLayerDataUrl(layer, assetStore);

      // 2. Call backend Flask /edit endpoint
      const res = await editImage({
        image: dataUrl,
        prompt,
        strength: aiStrength / 100,
      });

      // 3. Register resulting blob into assetStore
      const resBlob = await (await fetch(res.image)).blob();
      const newAssetId = `img-${createLayerId()}`;
      assetStore.add(newAssetId, resBlob);

      // 4. Insert result as a NEW layer right above the selected layer named "AI edit"
      const currentDoc = store.getState().document;
      const currentIdx = currentDoc.layers.findIndex((l) => l.id === layer.id);
      const insertIdx = currentIdx >= 0 ? currentIdx + 1 : currentDoc.layers.length;

      dispatch({
        type: 'addLayer',
        payload: {
          name: 'AI edit',
          assetId: newAssetId,
          x: layer.x,
          y: layer.y,
          scaleX: layer.scaleX,
          scaleY: layer.scaleY,
          rotation: layer.rotation,
          flipX: layer.flipX,
          flipY: layer.flipY,
          opacity: 1,
          blendMode: 'normal',
        },
        index: insertIdx,
      });

      // 5. Select the newly created AI edit layer
      const updatedDoc = store.getState().document;
      const createdLayer = updatedDoc.layers[insertIdx];
      if (createdLayer) {
        store.getState().setSelectedLayerId(createdLayer.id);
      }
    } catch (err) {
      if (err.code === 'CF_RATE_LIMIT') {
        setAiError(err.message || 'Rate limit reached for Cloudflare. Please wait 10 seconds.');
      } else if (err.code === 'LIMIT_REACHED') {
        setAiError(err.message || 'Your daily limit of generations is used up. Try again tomorrow.');
      } else if (err.code === 'CF_AUTH') {
        setAiError(err.message || 'Cloudflare credentials are not configured. AI edit is unavailable.');
      } else {
        setAiError(err.message || 'AI edit failed. Please check your connection and try again.');
      }
    } finally {
      setIsAiLoading(false);
    }
  };

  // ── Blend mode ──────────────────────────────────────────

  const handleBlendModeChange = (e) => {
    if (!layer || locked) return;
    dispatch({ type: 'setBlendMode', layerId: layer.id, blendMode: e.target.value });
  };

  // ── Rotate & Flip ───────────────────────────────────────

  const handleRotateCCW = () => {
    if (!layer || locked) return;
    dispatch({ type: 'rotateLayer90', layerId: layer.id, direction: 'ccw' });
  };

  const handleRotateCW = () => {
    if (!layer || locked) return;
    dispatch({ type: 'rotateLayer90', layerId: layer.id, direction: 'cw' });
  };

  const handleFlipH = () => {
    if (!layer || locked) return;
    dispatch({ type: 'flipLayer', layerId: layer.id, axis: 'x' });
  };

  const handleFlipV = () => {
    if (!layer || locked) return;
    dispatch({ type: 'flipLayer', layerId: layer.id, axis: 'y' });
  };

  const handleCenter = () => {
    if (!layer || locked) return;
    const doc = store.getState().document;
    const curScaleX = layer.scaleX ?? 1;
    const curScaleY = layer.scaleY ?? 1;
    const layerW = (layer.width || 1024) * curScaleX;
    const layerH = (layer.height || 1024) * curScaleY;
    const x = Math.round((doc.width - layerW) / 2);
    const y = Math.round((doc.height - layerH) / 2);
    dispatch({ type: 'transformLayer', layerId: layer.id, x, y });
  };

  const handleFit = () => {
    if (!layer || locked) return;
    const doc = store.getState().document;
    const rawW = layer.width || 1024;
    const rawH = layer.height || 1024;
    if (rawW <= 0 || rawH <= 0) return;
    const scale = Math.min(doc.width / rawW, doc.height / rawH);
    const layerW = rawW * scale;
    const layerH = rawH * scale;
    const x = Math.round((doc.width - layerW) / 2);
    const y = Math.round((doc.height - layerH) / 2);
    dispatch({
      type: 'transformLayer',
      layerId: layer.id,
      scaleX: scale,
      scaleY: scale,
      x,
      y,
    });
  };

  // ── Numeric Transform Handlers ───────────────────────────

  const handleXChange = (val) => {
    if (!layer || locked) return;
    const num = parseInt(val, 10);
    if (!isNaN(num)) {
      dispatch({ type: 'transformLayer', layerId: layer.id, x: num });
    }
  };

  const handleYChange = (val) => {
    if (!layer || locked) return;
    const num = parseInt(val, 10);
    if (!isNaN(num)) {
      dispatch({ type: 'transformLayer', layerId: layer.id, y: num });
    }
  };

  const handleWChange = (val, baseW, currentW, currentH, baseH) => {
    if (!layer || locked) return;
    const newW = Math.max(1, parseInt(val, 10) || 1);
    const signX = (layer.scaleX ?? 1) < 0 ? -1 : 1;
    const newScaleX = signX * (newW / baseW);

    if (aspectLocked && currentW > 0 && currentH > 0) {
      const ratio = currentW / currentH;
      const newH = Math.max(1, Math.round(newW / ratio));
      const signY = (layer.scaleY ?? 1) < 0 ? -1 : 1;
      const newScaleY = signY * (newH / baseH);
      dispatch({
        type: 'transformLayer',
        layerId: layer.id,
        scaleX: newScaleX,
        scaleY: newScaleY,
      });
    } else {
      dispatch({
        type: 'transformLayer',
        layerId: layer.id,
        scaleX: newScaleX,
      });
    }
  };

  const handleHChange = (val, baseW, currentW, currentH, baseH) => {
    if (!layer || locked) return;
    const newH = Math.max(1, parseInt(val, 10) || 1);
    const signY = (layer.scaleY ?? 1) < 0 ? -1 : 1;
    const newScaleY = signY * (newH / baseH);

    if (aspectLocked && currentW > 0 && currentH > 0) {
      const ratio = currentW / currentH;
      const newW = Math.max(1, Math.round(newH * ratio));
      const signX = (layer.scaleX ?? 1) < 0 ? -1 : 1;
      const newScaleX = signX * (newW / baseW);
      dispatch({
        type: 'transformLayer',
        layerId: layer.id,
        scaleX: newScaleX,
        scaleY: newScaleY,
      });
    } else {
      dispatch({
        type: 'transformLayer',
        layerId: layer.id,
        scaleY: newScaleY,
      });
    }
  };

  const handleRotChange = (val) => {
    if (!layer || locked) return;
    const rot = parseInt(val, 10);
    if (!isNaN(rot)) {
      dispatch({
        type: 'transformLayer',
        layerId: layer.id,
        rotation: ((rot % 360) + 360) % 360,
      });
    }
  };

  // ── Render ──────────────────────────────────────────────

  if (!layer) {
    return (
      <div className="props-panel" role="region" aria-label="Properties">
        <div className="props-panel__header">
          <span className="props-panel__title">Properties</span>
        </div>
        <div className="props-panel__empty">No layer selected</div>

        {/* Global session compare button even if no layer is currently selected */}
        <div className="props-panel__section" style={{ borderTop: '1px solid var(--border)' }}>
          <button
            type="button"
            className={`editor-btn props-panel__compare-btn${isComparingSession ? ' editor-btn--active' : ''}`}
            title="Hold to preview document as it was when the editing session started"
            onPointerDown={() => store.getState().setIsComparingSession(true)}
            onPointerUp={() => store.getState().setIsComparingSession(false)}
            onPointerLeave={() => store.getState().setIsComparingSession(false)}
            onTouchStart={() => store.getState().setIsComparingSession(true)}
            onTouchEnd={() => store.getState().setIsComparingSession(false)}
          >
            {isComparingSession ? '👁 Viewing Session Baseline…' : '👁 Hold to Compare (Session Start)'}
          </button>
        </div>
      </div>
    );
  }

  const opacityPct =
    draggingOpacity !== null ? draggingOpacity : Math.round(layer.opacity * 100);
  const adj = {
    ...(layer.adjustments || DEFAULT_ADJUSTMENTS),
    ...draggingAdjustments,
  };
  const isDisabled = locked;

  const formatPct = (val) => (val > 0 ? `+${val}%` : `${val}%`);

  const baseW = layer.width || 1024;
  const baseH = layer.height || 1024;
  const currentW = Math.round(baseW * Math.abs(layer.scaleX ?? 1));
  const currentH = Math.round(baseH * Math.abs(layer.scaleY ?? 1));
  const currentX = Math.round(layer.x || 0);
  const currentY = Math.round(layer.y || 0);
  const currentRot = Math.round(layer.rotation || 0);

  return (
    <div className="props-panel" role="region" aria-label="Properties">
      <div className="props-panel__header">
        <span className="props-panel__title">Properties</span>
        {locked && <span className="props-panel__lock-badge">🔒 Locked</span>}
      </div>

      <div className="props-panel__section">
        <label className="props-panel__label" htmlFor="pp-layer-name">
          Layer
        </label>
        <span className="props-panel__value" id="pp-layer-name" title={layer.name}>
          {layer.type === 'text' ? (layer.text || layer.name || 'Text') : layer.name}
        </span>
      </div>

      {/* ── Text Layer: Content & Typography ─────────────── */}
      {layer.type === 'text' && (
        <>
          {/* Text Content */}
          <div className="props-panel__section">
            <label className="props-panel__label" htmlFor="pp-text-input">
              Text Content
            </label>
            <textarea
              id="pp-text-input"
              className="props-panel__textarea"
              rows={2}
              value={layer.text ?? ''}
              disabled={isDisabled}
              onChange={(e) => {
                dispatch({
                  type: 'updateLayer',
                  layerId: layer.id,
                  properties: { text: e.target.value },
                });
              }}
              placeholder="Enter text…"
            />
          </div>

          {/* Typography */}
          <div className="props-panel__section">
            <span className="props-panel__label">Typography</span>

            {/* Font Family (8 bundled @fontsource fonts) */}
            <div className="props-panel__adj-item">
              <label className="props-panel__adj-label" htmlFor="pp-font-family">
                Font Family
              </label>
              <select
                id="pp-font-family"
                className="editor-select props-panel__select"
                value={layer.fontFamily || 'Inter'}
                disabled={isDisabled}
                onChange={async (e) => {
                  const newFont = e.target.value;
                  await loadFont(newFont, layer.fontWeight, layer.fontStyle);
                  dispatch({
                    type: 'updateLayer',
                    layerId: layer.id,
                    properties: { fontFamily: newFont },
                  });
                }}
              >
                {AVAILABLE_FONTS.map((f) => (
                  <option key={f.id} value={f.id} style={{ fontFamily: f.id }}>
                    {f.name} ({f.category})
                  </option>
                ))}
              </select>
            </div>

            {/* Font Size */}
            <div className="props-panel__adj-item" style={{ marginTop: '8px' }}>
              <div className="props-panel__adj-title-row">
                <label className="props-panel__adj-label" htmlFor="pp-font-size">
                  Font Size
                </label>
                <span className="props-panel__pct">{layer.fontSize || 48}px</span>
              </div>
              <div className="props-panel__row">
                <input
                  id="pp-font-size"
                  type="range"
                  min="8"
                  max="200"
                  step="1"
                  value={layer.fontSize || 48}
                  disabled={isDisabled}
                  className="props-panel__slider"
                  onPointerDown={handleSliderPointerDown}
                  onChange={(e) => {
                    dispatch({
                      type: 'updateLayer',
                      layerId: layer.id,
                      properties: { fontSize: parseInt(e.target.value, 10) },
                    });
                  }}
                  aria-label="Font size slider"
                />
                <input
                  type="number"
                  min="1"
                  max="500"
                  value={layer.fontSize || 48}
                  disabled={isDisabled}
                  onChange={(e) => {
                    const sz = Math.max(1, parseInt(e.target.value, 10) || 1);
                    dispatch({
                      type: 'updateLayer',
                      layerId: layer.id,
                      properties: { fontSize: sz },
                    });
                  }}
                  className="props-panel__num-input"
                  style={{ width: '56px', flex: 'none' }}
                  aria-label="Font size numeric"
                />
              </div>
            </div>

            {/* Bold, Italic & Alignment Buttons */}
            <div className="props-panel__format-row" style={{ marginTop: '10px' }}>
              <div className="props-panel__btn-group">
                <button
                  type="button"
                  className={`editor-btn editor-btn--icon props-panel__format-btn ${
                    layer.fontWeight === 'bold' ? 'editor-btn--active' : ''
                  }`}
                  title="Bold"
                  aria-label="Bold text"
                  aria-pressed={layer.fontWeight === 'bold'}
                  disabled={isDisabled}
                  onClick={async () => {
                    const nextWeight = layer.fontWeight === 'bold' ? 'normal' : 'bold';
                    await loadFont(layer.fontFamily, nextWeight, layer.fontStyle);
                    dispatch({
                      type: 'updateLayer',
                      layerId: layer.id,
                      properties: { fontWeight: nextWeight },
                    });
                  }}
                >
                  <strong>B</strong>
                </button>
                <button
                  type="button"
                  className={`editor-btn editor-btn--icon props-panel__format-btn ${
                    layer.fontStyle === 'italic' ? 'editor-btn--active' : ''
                  }`}
                  title="Italic"
                  aria-label="Italic text"
                  aria-pressed={layer.fontStyle === 'italic'}
                  disabled={isDisabled}
                  onClick={async () => {
                    const nextStyle = layer.fontStyle === 'italic' ? 'normal' : 'italic';
                    await loadFont(layer.fontFamily, layer.fontWeight, nextStyle);
                    dispatch({
                      type: 'updateLayer',
                      layerId: layer.id,
                      properties: { fontStyle: nextStyle },
                    });
                  }}
                >
                  <em>I</em>
                </button>
              </div>

              <div className="props-panel__btn-group">
                <button
                  type="button"
                  className={`editor-btn editor-btn--icon props-panel__format-btn ${
                    (!layer.align || layer.align === 'left') ? 'editor-btn--active' : ''
                  }`}
                  title="Align Left"
                  aria-label="Align text left"
                  aria-pressed={!layer.align || layer.align === 'left'}
                  disabled={isDisabled}
                  onClick={() => {
                    dispatch({
                      type: 'updateLayer',
                      layerId: layer.id,
                      properties: { align: 'left' },
                    });
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <line x1="3" y1="6" x2="21" y2="6" />
                    <line x1="3" y1="12" x2="15" y2="12" />
                    <line x1="3" y1="18" x2="18" y2="18" />
                  </svg>
                </button>
                <button
                  type="button"
                  className={`editor-btn editor-btn--icon props-panel__format-btn ${
                    layer.align === 'center' ? 'editor-btn--active' : ''
                  }`}
                  title="Align Center"
                  aria-label="Align text center"
                  aria-pressed={layer.align === 'center'}
                  disabled={isDisabled}
                  onClick={() => {
                    dispatch({
                      type: 'updateLayer',
                      layerId: layer.id,
                      properties: { align: 'center' },
                    });
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <line x1="3" y1="6" x2="21" y2="6" />
                    <line x1="6" y1="12" x2="18" y2="12" />
                    <line x1="4" y1="18" x2="20" y2="18" />
                  </svg>
                </button>
                <button
                  type="button"
                  className={`editor-btn editor-btn--icon props-panel__format-btn ${
                    layer.align === 'right' ? 'editor-btn--active' : ''
                  }`}
                  title="Align Right"
                  aria-label="Align text right"
                  aria-pressed={layer.align === 'right'}
                  disabled={isDisabled}
                  onClick={() => {
                    dispatch({
                      type: 'updateLayer',
                      layerId: layer.id,
                      properties: { align: 'right' },
                    });
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <line x1="3" y1="6" x2="21" y2="6" />
                    <line x1="9" y1="12" x2="21" y2="12" />
                    <line x1="6" y1="18" x2="21" y2="18" />
                  </svg>
                </button>
              </div>
            </div>

            {/* Line Height */}
            <div className="props-panel__adj-item" style={{ marginTop: '10px' }}>
              <div className="props-panel__adj-title-row">
                <label className="props-panel__adj-label" htmlFor="pp-line-height">
                  Line Height
                </label>
                <span className="props-panel__pct">{layer.lineHeight || 1.2}</span>
              </div>
              <input
                id="pp-line-height"
                type="range"
                min="0.8"
                max="2.5"
                step="0.05"
                value={layer.lineHeight || 1.2}
                disabled={isDisabled}
                className="props-panel__slider"
                onPointerDown={handleSliderPointerDown}
                onChange={(e) => {
                  dispatch({
                    type: 'updateLayer',
                    layerId: layer.id,
                    properties: { lineHeight: parseFloat(e.target.value) },
                  });
                }}
                aria-label="Line height"
              />
            </div>

            {/* Letter Spacing */}
            <div className="props-panel__adj-item" style={{ marginTop: '8px' }}>
              <div className="props-panel__adj-title-row">
                <label className="props-panel__adj-label" htmlFor="pp-letter-spacing">
                  Letter Spacing
                </label>
                <span className="props-panel__pct">{layer.letterSpacing || 0}px</span>
              </div>
              <input
                id="pp-letter-spacing"
                type="range"
                min="-2"
                max="20"
                step="1"
                value={layer.letterSpacing || 0}
                disabled={isDisabled}
                className="props-panel__slider"
                onPointerDown={handleSliderPointerDown}
                onChange={(e) => {
                  dispatch({
                    type: 'updateLayer',
                    layerId: layer.id,
                    properties: { letterSpacing: parseInt(e.target.value, 10) },
                  });
                }}
                aria-label="Letter spacing"
              />
            </div>
          </div>

          {/* Text Color (Fill) */}
          <div className="props-panel__section">
            <label className="props-panel__label">Text Color</label>
            <ColorPicker
              value={layer.fill || '#FFFFFF'}
              disabled={isDisabled}
              label="Text Color"
              onGestureStart={handleSliderPointerDown}
              onGestureEnd={handleSliderPointerUp}
              onChange={(color) => {
                dispatch({
                  type: 'updateLayer',
                  layerId: layer.id,
                  properties: { fill: color },
                });
              }}
            />
          </div>

          {/* Stroke (Outline) */}
          <div className="props-panel__section">
            <div className="props-panel__sec-header">
              <span className="props-panel__label" style={{ marginBottom: 0 }}>Stroke</span>
              <button
                type="button"
                className={`editor-btn props-panel__tiny-btn ${layer.strokeWidth > 0 ? 'editor-btn--active' : ''}`}
                disabled={isDisabled}
                onClick={() => {
                  if (layer.strokeWidth > 0) {
                    dispatch({
                      type: 'updateLayer',
                      layerId: layer.id,
                      properties: { strokeWidth: 0, stroke: null },
                    });
                  } else {
                    dispatch({
                      type: 'updateLayer',
                      layerId: layer.id,
                      properties: { strokeWidth: 2, stroke: layer.stroke || '#000000' },
                    });
                  }
                }}
              >
                {layer.strokeWidth > 0 ? 'Remove' : '+ Add'}
              </button>
            </div>

            {layer.strokeWidth > 0 && (
              <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span className="props-panel__adj-label">Stroke Color</span>
                  <ColorPicker
                    value={layer.stroke || '#000000'}
                    disabled={isDisabled}
                    label="Stroke Color"
                    onGestureStart={handleSliderPointerDown}
                    onGestureEnd={handleSliderPointerUp}
                    onChange={(color) => {
                      dispatch({
                        type: 'updateLayer',
                        layerId: layer.id,
                        properties: { stroke: color },
                      });
                    }}
                  />
                </div>

                <div className="props-panel__adj-item">
                  <div className="props-panel__adj-title-row">
                    <label className="props-panel__adj-label" htmlFor="pp-stroke-width">
                      Stroke Width
                    </label>
                    <span className="props-panel__pct">{layer.strokeWidth}px</span>
                  </div>
                  <input
                    id="pp-stroke-width"
                    type="range"
                    min="1"
                    max="20"
                    step="1"
                    value={layer.strokeWidth}
                    disabled={isDisabled}
                    className="props-panel__slider"
                    onPointerDown={handleSliderPointerDown}
                    onChange={(e) => {
                      dispatch({
                        type: 'updateLayer',
                        layerId: layer.id,
                        properties: { strokeWidth: parseInt(e.target.value, 10) },
                      });
                    }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Shadow */}
          <div className="props-panel__section">
            <div className="props-panel__sec-header">
              <span className="props-panel__label" style={{ marginBottom: 0 }}>Shadow</span>
              <button
                type="button"
                className={`editor-btn props-panel__tiny-btn ${layer.shadow ? 'editor-btn--active' : ''}`}
                disabled={isDisabled}
                onClick={() => {
                  if (layer.shadow) {
                    dispatch({
                      type: 'updateLayer',
                      layerId: layer.id,
                      properties: { shadow: null },
                    });
                  } else {
                    dispatch({
                      type: 'updateLayer',
                      layerId: layer.id,
                      properties: {
                        shadow: { color: 'rgba(0, 0, 0, 0.75)', blur: 6, offsetX: 3, offsetY: 3 },
                      },
                    });
                  }
                }}
              >
                {layer.shadow ? 'Remove' : '+ Add'}
              </button>
            </div>

            {layer.shadow && (
              <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span className="props-panel__adj-label">Shadow Color</span>
                  <ColorPicker
                    value={layer.shadow.color || '#000000'}
                    disabled={isDisabled}
                    label="Shadow Color"
                    onGestureStart={handleSliderPointerDown}
                    onGestureEnd={handleSliderPointerUp}
                    onChange={(color) => {
                      dispatch({
                        type: 'updateLayer',
                        layerId: layer.id,
                        properties: {
                          shadow: { ...layer.shadow, color },
                        },
                      });
                    }}
                  />
                </div>

                {/* Blur */}
                <div className="props-panel__adj-item">
                  <div className="props-panel__adj-title-row">
                    <label className="props-panel__adj-label" htmlFor="pp-shadow-blur">
                      Blur
                    </label>
                    <span className="props-panel__pct">{layer.shadow.blur ?? 4}px</span>
                  </div>
                  <input
                    id="pp-shadow-blur"
                    type="range"
                    min="0"
                    max="40"
                    step="1"
                    value={layer.shadow.blur ?? 4}
                    disabled={isDisabled}
                    className="props-panel__slider"
                    onPointerDown={handleSliderPointerDown}
                    onChange={(e) => {
                      dispatch({
                        type: 'updateLayer',
                        layerId: layer.id,
                        properties: {
                          shadow: { ...layer.shadow, blur: parseInt(e.target.value, 10) },
                        },
                      });
                    }}
                  />
                </div>

                {/* Offset X */}
                <div className="props-panel__adj-item">
                  <div className="props-panel__adj-title-row">
                    <label className="props-panel__adj-label" htmlFor="pp-shadow-offset-x">
                      Offset X
                    </label>
                    <span className="props-panel__pct">{layer.shadow.offsetX ?? 0}px</span>
                  </div>
                  <input
                    id="pp-shadow-offset-x"
                    type="range"
                    min="-30"
                    max="30"
                    step="1"
                    value={layer.shadow.offsetX ?? 0}
                    disabled={isDisabled}
                    className="props-panel__slider"
                    onPointerDown={handleSliderPointerDown}
                    onChange={(e) => {
                      dispatch({
                        type: 'updateLayer',
                        layerId: layer.id,
                        properties: {
                          shadow: { ...layer.shadow, offsetX: parseInt(e.target.value, 10) },
                        },
                      });
                    }}
                  />
                </div>

                {/* Offset Y */}
                <div className="props-panel__adj-item">
                  <div className="props-panel__adj-title-row">
                    <label className="props-panel__adj-label" htmlFor="pp-shadow-offset-y">
                      Offset Y
                    </label>
                    <span className="props-panel__pct">{layer.shadow.offsetY ?? 0}px</span>
                  </div>
                  <input
                    id="pp-shadow-offset-y"
                    type="range"
                    min="-30"
                    max="30"
                    step="1"
                    value={layer.shadow.offsetY ?? 0}
                    disabled={isDisabled}
                    className="props-panel__slider"
                    onPointerDown={handleSliderPointerDown}
                    onChange={(e) => {
                      dispatch({
                        type: 'updateLayer',
                        layerId: layer.id,
                        properties: {
                          shadow: { ...layer.shadow, offsetY: parseInt(e.target.value, 10) },
                        },
                      });
                    }}
                  />
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* ── Fill Layer Settings (Solid Color vs Gradient) ──── */}
      {layer.type === 'fill' && (
        <div className="props-panel__section">
          <div className="props-panel__sec-header">
            <span className="props-panel__label" style={{ marginBottom: 0 }}>
              Background Fill
            </span>
            <div className="props-panel__btn-group">
              <button
                type="button"
                className={`editor-btn props-panel__tiny-btn ${
                  !isGradient(layer.fill) ? 'editor-btn--active' : ''
                }`}
                disabled={isDisabled}
                onClick={() => {
                  const solidColor =
                    typeof layer.fill === 'string' && layer.fill !== 'transparent' && layer.fill !== 'none'
                      ? layer.fill
                      : '#1a1a1e';
                  dispatch({
                    type: 'updateLayer',
                    layerId: layer.id,
                    properties: { fill: solidColor },
                  });
                }}
              >
                Solid
              </button>
              <button
                type="button"
                className={`editor-btn props-panel__tiny-btn ${
                  isGradient(layer.fill) ? 'editor-btn--active' : ''
                }`}
                disabled={isDisabled}
                onClick={() => {
                  const grad = isGradient(layer.fill) ? layer.fill : createDefaultLinearGradient();
                  dispatch({
                    type: 'updateLayer',
                    layerId: layer.id,
                    properties: { fill: grad },
                  });
                }}
              >
                Gradient
              </button>
            </div>
          </div>

          <div style={{ marginTop: '8px' }}>
            {isGradient(layer.fill) ? (
              <GradientEditor
                value={layer.fill}
                disabled={isDisabled}
                onChange={(nextGrad) => {
                  dispatch({
                    type: 'updateLayer',
                    layerId: layer.id,
                    properties: { fill: nextGrad },
                  });
                }}
              />
            ) : (
              <ColorPicker
                value={typeof layer.fill === 'string' ? layer.fill : '#1a1a1e'}
                disabled={isDisabled}
                label="Fill Color"
                onGestureStart={handleSliderPointerDown}
                onGestureEnd={handleSliderPointerUp}
                onChange={(color) => {
                  dispatch({
                    type: 'updateLayer',
                    layerId: layer.id,
                    properties: { fill: color },
                  });
                }}
              />
            )}
          </div>
        </div>
      )}

      {/* ── Shape & Sticker Layer: Style & Geometry ─────────── */}
      {layer.type === 'shape' && (
        <>
          {/* Header & Shape Kind */}
          <div className="props-panel__section">
            <div className="props-panel__sec-header">
              <span className="props-panel__label" style={{ marginBottom: 0 }}>
                {layer.shapeKind === 'sticker' ? 'Sticker Properties' : 'Shape Geometry'}
              </span>
              <span className="props-panel__badge" style={{ textTransform: 'capitalize', fontSize: '11px', color: 'var(--accent-gold)' }}>
                {layer.shapeKind || layer.shape || 'Rectangle'}
              </span>
            </div>

            {/* Shape-specific Geometry Controls */}
            {layer.shapeKind === 'rectangle' && (
              <div className="props-panel__adj-item" style={{ marginTop: '10px' }}>
                <div className="props-panel__adj-title-row">
                  <label className="props-panel__adj-label" htmlFor="pp-corner-radius">
                    Corner Radius
                  </label>
                  <span className="props-panel__pct">{layer.cornerRadius || 0}px</span>
                </div>
                <input
                  id="pp-corner-radius"
                  type="range"
                  min="0"
                  max="100"
                  step="1"
                  value={layer.cornerRadius || 0}
                  disabled={isDisabled}
                  className="props-panel__slider"
                  onPointerDown={handleSliderPointerDown}
                  onPointerUp={handleSliderPointerUp}
                  onChange={(e) => {
                    dispatch({
                      type: 'updateLayer',
                      layerId: layer.id,
                      properties: { cornerRadius: parseInt(e.target.value, 10) },
                    });
                  }}
                  aria-label="Corner radius"
                />
              </div>
            )}

            {layer.shapeKind === 'star' && (
              <>
                <div className="props-panel__adj-item" style={{ marginTop: '10px' }}>
                  <div className="props-panel__adj-title-row">
                    <label className="props-panel__adj-label" htmlFor="pp-star-points">
                      Points
                    </label>
                    <span className="props-panel__pct">{layer.points || 5}</span>
                  </div>
                  <input
                    id="pp-star-points"
                    type="range"
                    min="3"
                    max="16"
                    step="1"
                    value={layer.points || 5}
                    disabled={isDisabled}
                    className="props-panel__slider"
                    onPointerDown={handleSliderPointerDown}
                    onPointerUp={handleSliderPointerUp}
                    onChange={(e) => {
                      const pts = parseInt(e.target.value, 10);
                      dispatch({
                        type: 'updateLayer',
                        layerId: layer.id,
                        properties: { points: pts, sides: pts },
                      });
                    }}
                    aria-label="Star points"
                  />
                </div>

                <div className="props-panel__adj-item" style={{ marginTop: '8px' }}>
                  <div className="props-panel__adj-title-row">
                    <label className="props-panel__adj-label" htmlFor="pp-star-ratio">
                      Inner Radius Ratio
                    </label>
                    <span className="props-panel__pct">{Math.round((layer.innerRatio ?? 0.4) * 100)}%</span>
                  </div>
                  <input
                    id="pp-star-ratio"
                    type="range"
                    min="0.1"
                    max="0.9"
                    step="0.05"
                    value={layer.innerRatio ?? 0.4}
                    disabled={isDisabled}
                    className="props-panel__slider"
                    onPointerDown={handleSliderPointerDown}
                    onPointerUp={handleSliderPointerUp}
                    onChange={(e) => {
                      dispatch({
                        type: 'updateLayer',
                        layerId: layer.id,
                        properties: { innerRatio: parseFloat(e.target.value) },
                      });
                    }}
                    aria-label="Star inner radius ratio"
                  />
                </div>
              </>
            )}

            {layer.shapeKind === 'polygon' && (
              <div className="props-panel__adj-item" style={{ marginTop: '10px' }}>
                <div className="props-panel__adj-title-row">
                  <label className="props-panel__adj-label" htmlFor="pp-polygon-sides">
                    Sides
                  </label>
                  <span className="props-panel__pct">{layer.sides || layer.points || 5}</span>
                </div>
                <input
                  id="pp-polygon-sides"
                  type="range"
                  min="3"
                  max="16"
                  step="1"
                  value={layer.sides || layer.points || 5}
                  disabled={isDisabled}
                  className="props-panel__slider"
                  onPointerDown={handleSliderPointerDown}
                  onPointerUp={handleSliderPointerUp}
                  onChange={(e) => {
                    const s = parseInt(e.target.value, 10);
                    dispatch({
                      type: 'updateLayer',
                      layerId: layer.id,
                      properties: { sides: s, points: s },
                    });
                  }}
                  aria-label="Polygon sides"
                />
              </div>
            )}

            {layer.shapeKind === 'arrow' && (
              <div className="props-panel__adj-item" style={{ marginTop: '10px' }}>
                <div className="props-panel__adj-title-row">
                  <label className="props-panel__adj-label">Arrowhead</label>
                </div>
                <div className="props-panel__btn-group" style={{ marginTop: '6px' }}>
                  {['end', 'start', 'both', 'none'].map((head) => (
                    <button
                      key={head}
                      type="button"
                      className={`editor-btn props-panel__format-btn ${
                        (layer.arrowhead || 'end') === head ? 'editor-btn--active' : ''
                      }`}
                      style={{ textTransform: 'capitalize', fontSize: '12px', flex: 1 }}
                      disabled={isDisabled}
                      onClick={() => {
                        dispatch({
                          type: 'updateLayer',
                          layerId: layer.id,
                          properties: { arrowhead: head },
                        });
                      }}
                    >
                      {head}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Fill Section (Solid / Gradient / None) */}
          {layer.shapeKind !== 'line' && (
            <div className="props-panel__section">
              <div className="props-panel__sec-header">
                <span className="props-panel__label" style={{ marginBottom: 0 }}>Fill</span>
                <div className="props-panel__btn-group">
                  <button
                    type="button"
                    className={`editor-btn props-panel__tiny-btn ${
                      !isGradient(layer.fill) && layer.fill && layer.fill !== 'none' && layer.fill !== 'transparent'
                        ? 'editor-btn--active'
                        : ''
                    }`}
                    disabled={isDisabled}
                    onClick={() => {
                      const solid =
                        typeof layer.fill === 'string' && layer.fill !== 'none' && layer.fill !== 'transparent'
                          ? layer.fill
                          : '#d4af37';
                      dispatch({
                        type: 'updateLayer',
                        layerId: layer.id,
                        properties: { fill: solid },
                      });
                    }}
                  >
                    Solid
                  </button>
                  <button
                    type="button"
                    className={`editor-btn props-panel__tiny-btn ${
                      isGradient(layer.fill) ? 'editor-btn--active' : ''
                    }`}
                    disabled={isDisabled}
                    onClick={() => {
                      dispatch({
                        type: 'updateLayer',
                        layerId: layer.id,
                        properties: { fill: isGradient(layer.fill) ? layer.fill : createDefaultLinearGradient() },
                      });
                    }}
                  >
                    Gradient
                  </button>
                  <button
                    type="button"
                    className={`editor-btn props-panel__tiny-btn ${
                      !layer.fill || layer.fill === 'none' || layer.fill === 'transparent'
                        ? 'editor-btn--active'
                        : ''
                    }`}
                    disabled={isDisabled}
                    onClick={() => {
                      dispatch({
                        type: 'updateLayer',
                        layerId: layer.id,
                        properties: { fill: 'transparent' },
                      });
                    }}
                  >
                    None
                  </button>
                </div>
              </div>

              {isGradient(layer.fill) ? (
                <div style={{ marginTop: '8px' }}>
                  <GradientEditor
                    value={layer.fill}
                    disabled={isDisabled}
                    onChange={(nextGrad) => {
                      dispatch({
                        type: 'updateLayer',
                        layerId: layer.id,
                        properties: { fill: nextGrad },
                      });
                    }}
                  />
                </div>
              ) : layer.fill && layer.fill !== 'none' && layer.fill !== 'transparent' ? (
                <div style={{ marginTop: '8px' }}>
                  <ColorPicker
                    value={typeof layer.fill === 'string' ? layer.fill : '#d4af37'}
                    disabled={isDisabled}
                    label="Fill Color"
                    onGestureStart={handleSliderPointerDown}
                    onGestureEnd={handleSliderPointerUp}
                    onChange={(color) => {
                      dispatch({
                        type: 'updateLayer',
                        layerId: layer.id,
                        properties: { fill: color },
                      });
                    }}
                  />
                </div>
              ) : null}
            </div>
          )}

          {/* Stroke Section */}
          <div className="props-panel__section">
            <div className="props-panel__sec-header">
              <span className="props-panel__label" style={{ marginBottom: 0 }}>Stroke</span>
              <button
                type="button"
                className={`editor-btn props-panel__tiny-btn ${layer.strokeWidth > 0 ? 'editor-btn--active' : ''}`}
                disabled={isDisabled}
                onClick={() => {
                  if (layer.strokeWidth > 0) {
                    dispatch({
                      type: 'updateLayer',
                      layerId: layer.id,
                      properties: { strokeWidth: 0, stroke: null },
                    });
                  } else {
                    dispatch({
                      type: 'updateLayer',
                      layerId: layer.id,
                      properties: { strokeWidth: 2, stroke: layer.stroke || '#000000' },
                    });
                  }
                }}
              >
                {layer.strokeWidth > 0 ? 'Remove' : '+ Add'}
              </button>
            </div>

            {layer.strokeWidth > 0 && (
              <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span className="props-panel__adj-label">Stroke Color</span>
                  <ColorPicker
                    value={layer.stroke || '#000000'}
                    disabled={isDisabled}
                    label="Stroke Color"
                    onGestureStart={handleSliderPointerDown}
                    onGestureEnd={handleSliderPointerUp}
                    onChange={(color) => {
                      dispatch({
                        type: 'updateLayer',
                        layerId: layer.id,
                        properties: { stroke: color },
                      });
                    }}
                  />
                </div>

                <div className="props-panel__adj-item">
                  <div className="props-panel__adj-title-row">
                    <label className="props-panel__adj-label" htmlFor="pp-shape-stroke-width">
                      Width
                    </label>
                    <span className="props-panel__pct">{layer.strokeWidth}px</span>
                  </div>
                  <input
                    id="pp-shape-stroke-width"
                    type="range"
                    min="1"
                    max="40"
                    step="1"
                    value={layer.strokeWidth || 1}
                    disabled={isDisabled}
                    className="props-panel__slider"
                    onPointerDown={handleSliderPointerDown}
                    onPointerUp={handleSliderPointerUp}
                    onChange={(e) => {
                      dispatch({
                        type: 'updateLayer',
                        layerId: layer.id,
                        properties: { strokeWidth: parseInt(e.target.value, 10) },
                      });
                    }}
                    aria-label="Stroke width"
                  />
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* ── Paint Layer: Brush & Eraser Tools ───────────────── */}
      {(layer.type === 'paint' || activeTool === 'brush' || activeTool === 'eraser') && brushSettings && (
        <div className="props-panel__section">
          <div className="props-panel__sec-header">
            <span className="props-panel__label" style={{ marginBottom: 0 }}>
              Brush & Painting
            </span>
            <span className="props-panel__badge" style={{ textTransform: 'capitalize', fontSize: '11px', color: 'var(--accent-gold)' }}>
              {brushSettings.tool === 'eraser' ? 'Eraser' : 'Brush'}
            </span>
          </div>

          {/* Tool mode toggle */}
          <div className="props-panel__btn-row" style={{ marginTop: '8px' }}>
            <button
              type="button"
              className={`editor-btn ${brushSettings.tool !== 'eraser' ? 'editor-btn--active' : ''}`}
              onClick={() => onUpdateBrushSettings?.({ tool: 'brush' })}
              title="Brush mode (B)"
            >
              🖌 Brush
            </button>
            <button
              type="button"
              className={`editor-btn ${brushSettings.tool === 'eraser' ? 'editor-btn--active' : ''}`}
              onClick={() => onUpdateBrushSettings?.({ tool: 'eraser' })}
              title="Eraser mode (E)"
            >
              ⌫ Eraser
            </button>
          </div>

          {/* Brush Size */}
          <div className="props-panel__adj-item" style={{ marginTop: '10px' }}>
            <div className="props-panel__adj-title-row">
              <label className="props-panel__adj-label" htmlFor="pp-brush-size">
                Size
              </label>
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <span className="props-panel__pct">{brushSettings.size}px</span>
                <span style={{ fontSize: '10px', color: 'var(--text-secondary)' }}>([ / ])</span>
              </div>
            </div>
            <input
              id="pp-brush-size"
              type="range"
              min="1"
              max="500"
              step="1"
              value={brushSettings.size}
              onChange={(e) => onUpdateBrushSettings?.({ size: parseInt(e.target.value, 10) })}
              className="props-panel__slider"
              aria-label="Brush size"
            />
          </div>

          {/* Brush Hardness */}
          <div className="props-panel__adj-item">
            <div className="props-panel__adj-title-row">
              <label className="props-panel__adj-label" htmlFor="pp-brush-hardness">
                Hardness
              </label>
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <span className="props-panel__pct">{Math.round((brushSettings.hardness ?? 0.8) * 100)}%</span>
                <span style={{ fontSize: '10px', color: 'var(--text-secondary)' }}>(Shift+[ / ])</span>
              </div>
            </div>
            <input
              id="pp-brush-hardness"
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={brushSettings.hardness ?? 0.8}
              onChange={(e) => onUpdateBrushSettings?.({ hardness: parseFloat(e.target.value) })}
              className="props-panel__slider"
              aria-label="Brush hardness"
            />
          </div>

          {/* Brush Opacity */}
          <div className="props-panel__adj-item">
            <div className="props-panel__adj-title-row">
              <label className="props-panel__adj-label" htmlFor="pp-brush-opacity">
                Flow / Opacity
              </label>
              <span className="props-panel__pct">{Math.round((brushSettings.opacity ?? 1) * 100)}%</span>
            </div>
            <input
              id="pp-brush-opacity"
              type="range"
              min="0.01"
              max="1"
              step="0.01"
              value={brushSettings.opacity ?? 1}
              onChange={(e) => onUpdateBrushSettings?.({ opacity: parseFloat(e.target.value) })}
              className="props-panel__slider"
              aria-label="Brush flow opacity"
            />
          </div>

          {/* Brush Color (only when tool is brush) */}
          {brushSettings.tool !== 'eraser' && (
            <div style={{ marginTop: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                <span className="props-panel__adj-label">Brush Color</span>
              </div>
              <ColorPicker
                value={brushSettings.color || '#d4af37'}
                label="Brush Color"
                onChange={(color) => onUpdateBrushSettings?.({ color })}
              />
            </div>
          )}
        </div>
      )}

      {/* ── Paint Bucket Settings ─────────────────────────── */}
      {activeTool === 'bucket' && bucketSettings && (
        <div className="props-panel__section">
          <div className="props-panel__sec-header">
            <span className="props-panel__label" style={{ marginBottom: 0 }}>
              Paint Bucket
            </span>
            <span className="props-panel__badge" style={{ fontSize: '11px', color: 'var(--accent-gold)' }}>
              Tool (G)
            </span>
          </div>

          <div className="props-panel__adj-item" style={{ marginTop: '10px' }}>
            <div className="props-panel__adj-title-row">
              <label className="props-panel__adj-label" htmlFor="pp-bucket-tolerance">
                Tolerance
              </label>
              <span className="props-panel__pct">{bucketSettings.tolerance ?? 32}</span>
            </div>
            <input
              id="pp-bucket-tolerance"
              type="range"
              min="0"
              max="100"
              step="1"
              value={bucketSettings.tolerance ?? 32}
              onChange={(e) => onUpdateBucketSettings?.({ tolerance: parseInt(e.target.value, 10) })}
              className="props-panel__slider"
              aria-label="Bucket tolerance"
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '10px' }}>
            <span className="props-panel__adj-label">Contiguous</span>
            <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={bucketSettings.contiguous ?? true}
                onChange={(e) => onUpdateBucketSettings?.({ contiguous: e.target.checked })}
                style={{ accentColor: 'var(--accent-gold)' }}
              />
              <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                {bucketSettings.contiguous ? 'Contiguous' : 'Global'}
              </span>
            </label>
          </div>

          <div style={{ marginTop: '10px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
              <span className="props-panel__adj-label">Fill Color</span>
            </div>
            <ColorPicker
              value={brushSettings?.color || '#d4af37'}
              label="Bucket Fill Color"
              onChange={(color) => onUpdateBrushSettings?.({ color })}
            />
          </div>
        </div>
      )}

      {/* ── Opacity ─────────────────────────────────────── */}
      <div className="props-panel__section">
        <label className="props-panel__label" htmlFor="pp-opacity">
          Opacity
        </label>
        <div className="props-panel__row">
          <input
            id="pp-opacity"
            type="range"
            min="0"
            max="100"
            step="1"
            value={opacityPct}
            disabled={isDisabled}
            className="props-panel__slider"
            onPointerDown={handleSliderPointerDown}
            onChange={handleOpacityChange}
            aria-valuetext={`${opacityPct}%`}
          />
          <span className="props-panel__pct">{opacityPct}%</span>
        </div>
      </div>

      {/* ── Blend mode ──────────────────────────────────── */}
      <div className="props-panel__section">
        <label className="props-panel__label" htmlFor="pp-blend">
          Blend
        </label>
        <select
          id="pp-blend"
          className="editor-select props-panel__select"
          value={layer.blendMode}
          disabled={isDisabled}
          onChange={handleBlendModeChange}
        >
          {BLEND_MODES.map((m) => (
            <option key={m} value={m}>
              {m.replace(/-/g, ' ')}
            </option>
          ))}
        </select>
      </div>

      {/* ── Transform Section ───────────────────────────── */}
      <div className="props-panel__section">
        <span className="props-panel__label">Transform</span>

        {/* Numeric X, Y, W, H, Rotation */}
        <div className="props-panel__num-grid">
          <div className="props-panel__num-row">
            <div className="props-panel__num-field" title="Position X (px)">
              <span className="props-panel__num-tag">X</span>
              <input
                type="number"
                value={currentX}
                disabled={isDisabled}
                onChange={(e) => handleXChange(e.target.value)}
                className="props-panel__num-input"
                aria-label="Layer X position"
              />
              <span className="props-panel__num-unit">px</span>
            </div>

            <div className="props-panel__num-field" title="Position Y (px)">
              <span className="props-panel__num-tag">Y</span>
              <input
                type="number"
                value={currentY}
                disabled={isDisabled}
                onChange={(e) => handleYChange(e.target.value)}
                className="props-panel__num-input"
                aria-label="Layer Y position"
              />
              <span className="props-panel__num-unit">px</span>
            </div>
          </div>

          <div className="props-panel__num-row">
            <div className="props-panel__num-field" title="Width (px)">
              <span className="props-panel__num-tag">W</span>
              <input
                type="number"
                min="1"
                value={currentW}
                disabled={isDisabled}
                onChange={(e) => handleWChange(e.target.value, baseW, currentW, currentH, baseH)}
                className="props-panel__num-input"
                aria-label="Layer width"
              />
              <span className="props-panel__num-unit">px</span>
            </div>

            <button
              type="button"
              className={`props-panel__aspect-btn ${aspectLocked ? 'props-panel__aspect-btn--active' : ''}`}
              onClick={() => setAspectLocked(!aspectLocked)}
              disabled={isDisabled}
              title={aspectLocked ? 'Constrain proportions (Locked)' : 'Independent scale (Unlocked)'}
              aria-label={aspectLocked ? 'Unlock aspect ratio' : 'Lock aspect ratio'}
            >
              {aspectLocked ? (
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                  <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                  <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                </svg>
              ) : (
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                  <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                  <path d="M7 11V7a5 5 0 0 1 9.9-1" />
                </svg>
              )}
            </button>

            <div className="props-panel__num-field" title="Height (px)">
              <span className="props-panel__num-tag">H</span>
              <input
                type="number"
                min="1"
                value={currentH}
                disabled={isDisabled}
                onChange={(e) => handleHChange(e.target.value, baseW, currentW, currentH, baseH)}
                className="props-panel__num-input"
                aria-label="Layer height"
              />
              <span className="props-panel__num-unit">px</span>
            </div>
          </div>

          <div className="props-panel__num-row">
            <div className="props-panel__num-field" style={{ flex: '0 0 calc(50% - 4px)' }} title="Rotation angle">
              <span className="props-panel__num-tag">∠</span>
              <input
                type="number"
                value={currentRot}
                disabled={isDisabled}
                onChange={(e) => handleRotChange(e.target.value)}
                className="props-panel__num-input"
                aria-label="Layer rotation degrees"
              />
              <span className="props-panel__num-unit">°</span>
            </div>
          </div>
        </div>

        <div className="props-panel__btn-row">
          <button
            className="editor-btn editor-btn--icon"
            title="Rotate 90° left"
            aria-label="Rotate 90 degrees counter-clockwise"
            disabled={isDisabled}
            onClick={handleRotateCCW}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="1 4 1 10 7 10" />
              <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
            </svg>
          </button>
          <button
            className="editor-btn editor-btn--icon"
            title="Rotate 90° right"
            aria-label="Rotate 90 degrees clockwise"
            disabled={isDisabled}
            onClick={handleRotateCW}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="23 4 23 10 17 10" />
              <path d="M20.49 15a9 9 0 1 1-2.13-9.36L23 10" />
            </svg>
          </button>
          <div className="props-panel__btn-sep" />
          <button
            className={`editor-btn editor-btn--icon${layer.flipX ? ' editor-btn--active' : ''}`}
            title="Flip horizontal"
            aria-label="Flip horizontal"
            aria-pressed={layer.flipX}
            disabled={isDisabled}
            onClick={handleFlipH}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="12" y1="2" x2="12" y2="22" strokeDasharray="2 2" />
              <polyline points="5 8 2 12 5 16" />
              <polyline points="19 8 22 12 19 16" />
            </svg>
          </button>
          <button
            className={`editor-btn editor-btn--icon${layer.flipY ? ' editor-btn--active' : ''}`}
            title="Flip vertical"
            aria-label="Flip vertical"
            aria-pressed={layer.flipY}
            disabled={isDisabled}
            onClick={handleFlipV}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="2" y1="12" x2="22" y2="12" strokeDasharray="2 2" />
              <polyline points="8 5 12 2 16 5" />
              <polyline points="8 19 12 22 16 19" />
            </svg>
          </button>
          <div className="props-panel__btn-sep" />
          <button
            className="editor-btn editor-btn--icon"
            title="Center on canvas"
            aria-label="Center layer on canvas"
            disabled={isDisabled}
            onClick={handleCenter}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <circle cx="12" cy="12" r="3" />
            </svg>
          </button>
          <button
            className="editor-btn editor-btn--icon"
            title="Fit to canvas"
            aria-label="Fit layer to canvas dimensions"
            disabled={isDisabled}
            onClick={handleFit}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="15 3 21 3 21 9" />
              <polyline points="9 21 3 21 3 15" />
              <line x1="21" y1="3" x2="14" y2="10" />
              <line x1="3" y1="21" x2="10" y2="14" />
            </svg>
          </button>
        </div>
      </div>

      {/* ── Adjustments Section ─────────────────────────── */}
      {layer.type !== 'text' && layer.type !== 'shape' && layer.type !== 'paint' && layer.type !== 'fill' && layer.type !== 'group' && (
        <div className="props-panel__section">
          <div className="props-panel__sec-header">
            <span className="props-panel__label" style={{ marginBottom: 0 }}>
              Adjustments
            </span>
            <div className="props-panel__actions-row">
              <button
                type="button"
                className="editor-btn props-panel__tiny-btn"
                title="Reset selected layer adjustments"
                disabled={isDisabled}
                onClick={handleResetLayer}
              >
                Reset
              </button>
              <button
                type="button"
                className="editor-btn props-panel__tiny-btn"
                title="Reset adjustments on all layers"
                onClick={handleResetAll}
              >
                Reset All
              </button>
            </div>
          </div>

          {/* Live Histogram */}
          <div style={{ marginTop: '8px', marginBottom: '10px' }}>
            <HistogramWidget histogram={adjustedHistogram} />
          </div>

          {/* Sub-tabs: Basic | Levels | Curves */}
          <div className="cl-subtabs" role="tablist" aria-label="Adjustment mode">
            <button
              type="button"
              role="tab"
              aria-selected={adjTab === 'basic'}
              className={`cl-subtab ${adjTab === 'basic' ? 'cl-subtab--active' : ''}`}
              onClick={() => setAdjTab('basic')}
            >
              Basic
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={adjTab === 'levels'}
              className={`cl-subtab ${adjTab === 'levels' ? 'cl-subtab--active' : ''}`}
              onClick={() => setAdjTab('levels')}
            >
              Levels
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={adjTab === 'curves'}
              className={`cl-subtab ${adjTab === 'curves' ? 'cl-subtab--active' : ''}`}
              onClick={() => setAdjTab('curves')}
            >
              Curves
            </button>
          </div>

          {adjTab === 'levels' && (
            <LevelsEditor
              levels={adj.levels}
              originalHistogram={originalHistogram}
              disabled={isDisabled}
              onGestureStart={handleSliderPointerDown}
              onGestureEnd={handleSliderPointerUp}
              onChange={(nextLevels) => {
                dispatch({
                  type: 'setAdjustments',
                  layerId: layer.id,
                  adjustments: { levels: nextLevels },
                });
              }}
            />
          )}

          {adjTab === 'curves' && (
            <CurvesEditor
              curves={adj.curves}
              histogram={adjustedHistogram}
              disabled={isDisabled}
              onGestureStart={handleSliderPointerDown}
              onGestureEnd={handleSliderPointerUp}
              onChange={(nextCurves) => {
                dispatch({
                  type: 'setAdjustments',
                  layerId: layer.id,
                  adjustments: { curves: nextCurves },
                });
              }}
            />
          )}

          {adjTab === 'basic' && (
            <>
              {/* Brightness */}
          <div className="props-panel__adj-item">
            <div className="props-panel__adj-title-row">
              <label className="props-panel__adj-label" htmlFor="pp-adj-brightness">
                Brightness
              </label>
              <span className="props-panel__pct">{formatPct(adj.brightness || 0)}</span>
            </div>
            <input
              id="pp-adj-brightness"
              type="range"
              min="-100"
              max="100"
              step="1"
              value={adj.brightness || 0}
              disabled={isDisabled}
              className="props-panel__slider"
              onPointerDown={handleSliderPointerDown}
              onChange={(e) => handleAdjustmentChange('brightness', e.target.value)}
              aria-valuetext={formatPct(adj.brightness || 0)}
            />
          </div>

          {/* Contrast */}
          <div className="props-panel__adj-item">
            <div className="props-panel__adj-title-row">
              <label className="props-panel__adj-label" htmlFor="pp-adj-contrast">
                Contrast
              </label>
              <span className="props-panel__pct">{formatPct(adj.contrast || 0)}</span>
            </div>
            <input
              id="pp-adj-contrast"
              type="range"
              min="-100"
              max="100"
              step="1"
              value={adj.contrast || 0}
              disabled={isDisabled}
              className="props-panel__slider"
              onPointerDown={handleSliderPointerDown}
              onChange={(e) => handleAdjustmentChange('contrast', e.target.value)}
              aria-valuetext={formatPct(adj.contrast || 0)}
            />
          </div>

          {/* Saturation */}
          <div className="props-panel__adj-item">
            <div className="props-panel__adj-title-row">
              <label className="props-panel__adj-label" htmlFor="pp-adj-saturation">
                Saturation
              </label>
              <span className="props-panel__pct">{formatPct(adj.saturation || 0)}</span>
            </div>
            <input
              id="pp-adj-saturation"
              type="range"
              min="-100"
              max="100"
              step="1"
              value={adj.saturation || 0}
              disabled={isDisabled}
              className="props-panel__slider"
              onPointerDown={handleSliderPointerDown}
              onChange={(e) => handleAdjustmentChange('saturation', e.target.value)}
              aria-valuetext={formatPct(adj.saturation || 0)}
            />
          </div>

          {/* Blur */}
          <div className="props-panel__adj-item">
            <div className="props-panel__adj-title-row">
              <label className="props-panel__adj-label" htmlFor="pp-adj-blur">
                Blur
              </label>
              <span className="props-panel__pct">{(adj.blur || 0)}px</span>
            </div>
            <input
              id="pp-adj-blur"
              type="range"
              min="0"
              max="100"
              step="1"
              value={adj.blur || 0}
              disabled={isDisabled}
              className="props-panel__slider"
              onPointerDown={handleSliderPointerDown}
              onChange={(e) => handleAdjustmentChange('blur', e.target.value)}
              aria-valuetext={`${adj.blur || 0}px`}
            />
          </div>

          {/* Filter Toggles */}
          <div className="props-panel__toggles-row">
            <button
              type="button"
              className={`editor-btn props-panel__toggle-btn${adj.grayscale ? ' editor-btn--active' : ''}`}
              title="Toggle Grayscale filter"
              aria-pressed={Boolean(adj.grayscale)}
              disabled={isDisabled}
              onClick={() => handleToggleAdjustment('grayscale')}
            >
              Grayscale
            </button>
            <button
              type="button"
              className={`editor-btn props-panel__toggle-btn${adj.sepia ? ' editor-btn--active' : ''}`}
              title="Toggle Sepia filter"
              aria-pressed={Boolean(adj.sepia)}
              disabled={isDisabled}
              onClick={() => handleToggleAdjustment('sepia')}
            >
              Sepia
            </button>
            <button
              type="button"
              className={`editor-btn props-panel__toggle-btn${adj.invert ? ' editor-btn--active' : ''}`}
              title="Toggle Invert filter"
              aria-pressed={Boolean(adj.invert)}
              disabled={isDisabled}
              onClick={() => handleToggleAdjustment('invert')}
            >
              Invert
            </button>
          </div>
            </>
          )}

          {/* Compare Layer Adjustments (Hold) */}
          <div style={{ marginTop: '10px' }}>
            <button
              type="button"
              className={`editor-btn props-panel__compare-btn${isComparing ? ' editor-btn--active' : ''}`}
              title="Hold to preview layer without adjustments"
              disabled={isDisabled}
              onPointerDown={startComparing}
              onPointerUp={stopComparing}
              onPointerLeave={stopComparing}
              onTouchStart={startComparing}
              onTouchEnd={stopComparing}
            >
              {isComparing ? '👁 Viewing Layer Unfiltered…' : '👁 Compare Layer (Hold)'}
            </button>
          </div>
        </div>
      )}

      {/* ── AI Edit Section ─────────────────────────────── */}
      {layer.type !== 'text' && layer.type !== 'shape' && layer.type !== 'paint' && layer.type !== 'fill' && layer.type !== 'group' && (
        <div className="props-panel__section">
          <div className="props-panel__sec-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span className="props-panel__label" style={{ marginBottom: 0 }}>
                AI Edit
              </span>
              <span className="props-panel__ai-badge">SDXL</span>
            </div>
          </div>

          {/* Prompt Input */}
          <div className="props-panel__field">
            <label className="props-panel__adj-label" htmlFor="pp-ai-prompt">
              Describe edit / restyle
            </label>
            <textarea
              id="pp-ai-prompt"
              className="props-panel__textarea"
              rows={2}
              placeholder="e.g. oil painting style, watercolor, cyberpunk..."
              value={aiPrompt}
              disabled={isDisabled || isAiLoading}
              onChange={(e) => setAiPrompt(e.target.value)}
            />
          </div>

          {/* Preset Chips */}
          <div className="props-panel__chips">
            {AI_EDIT_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className="props-panel__chip"
                disabled={isDisabled || isAiLoading}
                onClick={() => setAiPrompt(preset)}
              >
                {preset}
              </button>
            ))}
          </div>

          {/* Strength Slider */}
          <div className="props-panel__adj-item" style={{ marginTop: '10px' }}>
            <div className="props-panel__adj-title-row">
              <label className="props-panel__adj-label" htmlFor="pp-ai-strength">
                Transformation Strength
              </label>
              <span className="props-panel__pct">{aiStrength}%</span>
            </div>
            <input
              id="pp-ai-strength"
              type="range"
              min="10"
              max="100"
              step="1"
              value={aiStrength}
              disabled={isDisabled || isAiLoading}
              className="props-panel__slider"
              onChange={(e) => setAiStrength(Number(e.target.value))}
              aria-valuetext={`${aiStrength}%`}
            />
          </div>

          {/* Friendly Error Alert */}
          {aiError && (
            <div className="props-panel__error" role="alert">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14" aria-hidden="true">
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
              <span>{aiError}</span>
            </div>
          )}

          {/* Apply Button */}
          <button
            type="button"
            className="editor-btn editor-btn--gold props-panel__apply-ai-btn"
            disabled={isDisabled || isAiLoading || !aiPrompt.trim()}
            onClick={handleApplyAiEdit}
          >
            {isAiLoading ? (
              <>
                <div className="props-panel__spinner" aria-hidden="true" />
                <span>Restyling with SDXL…</span>
              </>
            ) : (
              <>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14" aria-hidden="true">
                  <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
                </svg>
                <span>Apply AI Edit (New Layer)</span>
              </>
            )}
          </button>

          {isAiLoading && (
            <p className="props-panel__loading-sub">
              Generating with Cloudflare SDXL Lightning. This usually takes 10–25s…
            </p>
          )}
        </div>
      )}

      {/* ── Compare Session Baseline ─────────────────────── */}
      <div className="props-panel__section">
        <button
          type="button"
          className={`editor-btn props-panel__compare-btn${isComparingSession ? ' editor-btn--active' : ''}`}
          title="Hold to preview document as it was when the editing session started"
          onPointerDown={() => store.getState().setIsComparingSession(true)}
          onPointerUp={() => store.getState().setIsComparingSession(false)}
          onPointerLeave={() => store.getState().setIsComparingSession(false)}
          onTouchStart={() => store.getState().setIsComparingSession(true)}
          onTouchEnd={() => store.getState().setIsComparingSession(false)}
        >
          {isComparingSession ? '👁 Viewing Session Baseline…' : '👁 Hold to Compare (Session Start)'}
        </button>
      </div>

      {/* ── Current rotation readout ────────────────────── */}
      <div className="props-panel__section props-panel__section--subtle">
        <span className="props-panel__label">Rotation</span>
        <span className="props-panel__value">{layer.rotation}°</span>
      </div>
    </div>
  );
}
