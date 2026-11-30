import { useEffect, useRef, useState, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { createEditorStore } from '../document/store.js';
import { createDefaultDocument, createDefaultLayer } from '../document/schema.js';
import { createDefaultLinearGradient } from '../engine/gradients.js';
import { selectAllMask, invertSelectionMask } from '../engine/selectionEngine.js';
import { AssetStore } from '../engine/assetStore.js';
import {
  loadImageIntoEditor,
  loadImageUrlIntoEditor,
  mergeGroupLayers,
} from '../engine/imageLoader.js';
import {
  copyLayersToClipboard,
  copyPixelsToClipboard,
  pasteFromInternalClipboard,
  getInternalClipboard,
} from '../engine/clipboardEngine.js';
import { Storage } from '../../lib/storage.js';
import { saveDraft, loadDraft, clearDraft } from '../document/persistence.js';
import { useToast } from '../../components/Toast.jsx';
import { EditorCanvas } from './EditorCanvas.jsx';
import { EditorToolbar } from './EditorToolbar.jsx';
import { PropertiesPanel } from './PropertiesPanel.jsx';
import { LayersPanel } from './LayersPanel.jsx';
import { HistoryPanel } from './HistoryPanel.jsx';
import { ZoomBar } from './ZoomBar.jsx';
import { ExportDialog } from './ExportDialog.jsx';
import { ShortcutsModal } from './ShortcutsModal.jsx';
import { ImageSizeDialog } from './ImageSizeDialog.jsx';
import { CanvasSizeDialog } from './CanvasSizeDialog.jsx';
import { StickersPanel } from './StickersPanel.jsx';
import { RefineEdgeDialog } from './RefineEdgeDialog.jsx';
import { ColorRangeDialog } from './ColorRangeDialog.jsx';
import { ModifySelectionDialog } from './ModifySelectionDialog.jsx';
import './editor.css';
import './LayersPanel.css';
import './PropertiesPanel.css';

function formatRelativeTime(timestamp) {
  if (!timestamp) return 'earlier';
  const diffSec = Math.round((Date.now() - timestamp) / 1000);
  if (diffSec < 60) return 'just now';
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.round(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.round(diffHours / 24);
  return `${diffDays}d ago`;
}

/**
 * EditorPage — top-level editor route.
 * Handles document initialization (from gallery record, preset, or empty),
 * coordinates canvas, layers panel, toolbar, zoom controls, export, and draft autosave.
 */
export function EditorPage() {
  const [searchParams] = useSearchParams();
  const { showToast } = useToast();
  const storeRef = useRef(null);
  const assetStoreRef = useRef(null);
  const viewportRef = useRef(null);
  const [ready, setReady] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [draftToRestore, setDraftToRestore] = useState(null);
  const [sidebarTab, setSidebarTab] = useState('split');
  const [layerCount, setLayerCount] = useState(0);
  const [historyCount, setHistoryCount] = useState(0);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [isImageSizeOpen, setIsImageSizeOpen] = useState(false);
  const [isCanvasSizeOpen, setIsCanvasSizeOpen] = useState(false);
  const [activeTool, setActiveTool] = useState('move');
  const activeToolRef = useRef('move');
  const [activeShapeKind, setActiveShapeKind] = useState('rectangle');
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  const [paintLayerOffer, setPaintLayerOffer] = useState(null);
  const focusLeftSinceCopyRef = useRef(false);
  const nativePasteHandledRef = useRef(false);
  const [brushSettings, setBrushSettings] = useState({
    size: 20,
    hardness: 0.8,
    opacity: 1,
    color: '#d4af37',
    tool: 'brush',
  });
  const brushSettingsRef = useRef(brushSettings);

  const [bucketSettings, setBucketSettings] = useState({
    tolerance: 32,
    contiguous: true,
  });

  const [wandSettings, setWandSettings] = useState({
    tolerance: 32,
    contiguous: true,
    antiAlias: true,
    sampleAllLayers: true,
  });
  const [isWandBusy, setIsWandBusy] = useState(false);
  const [isRefineEdgeOpen, setIsRefineEdgeOpen] = useState(false);
  const [isColorRangeOpen, setIsColorRangeOpen] = useState(false);
  const [modifySelectionMode, setModifySelectionMode] = useState(null);

  const autosaveTimerRef = useRef(null);

  useEffect(() => {
    const onBusy = (e) => setIsWandBusy(Boolean(e.detail));
    window.addEventListener('pixabel:wand-busy', onBusy);
    return () => window.removeEventListener('pixabel:wand-busy', onBusy);
  }, []);

  const announce = useCallback((msg) => {
    setLiveAnnouncement('');
    requestAnimationFrame(() => {
      setLiveAnnouncement(msg);
    });
  }, []);

  const handleZoomChange = useCallback((z) => setZoom(z), []);

  const handleUpdateBrushSettings = useCallback((updates) => {
    setBrushSettings((prev) => {
      const next = { ...prev, ...updates };
      brushSettingsRef.current = next;
      viewportRef.current?.adapter?.setBrushSettings(next);
      return next;
    });
  }, []);

  const handleUpdateBucketSettings = useCallback((updates) => {
    setBucketSettings((prev) => {
      const next = { ...prev, ...updates };
      viewportRef.current?.adapter?.setBucketSettings(next);
      return next;
    });
  }, []);

  const handleUpdateWandSettings = useCallback((updates) => {
    setWandSettings((prev) => {
      const next = { ...prev, ...updates };
      viewportRef.current?.adapter?.setWandSettings(next);
      return next;
    });
  }, []);

  const handleSelectTool = useCallback(
    (tool) => {
      activeToolRef.current = tool;
      setActiveTool(tool);
      viewportRef.current?.setTool(tool === 'crop' ? 'hand' : tool);
      viewportRef.current?.adapter?.setActiveTool(tool);
      if (tool === 'brush' || tool === 'eraser') {
        handleUpdateBrushSettings({ tool });
      }
      announce(
        tool === 'hand'
          ? 'Hand tool active'
          : tool === 'zoom'
          ? 'Zoom tool active'
          : tool === 'crop'
          ? 'Crop tool active'
          : tool === 'brush'
          ? 'Brush tool active'
          : tool === 'eraser'
          ? 'Eraser tool active'
          : tool === 'bucket'
          ? 'Paint bucket tool active'
          : tool === 'gradient'
          ? 'Gradient tool active'
          : tool === 'eyedropper'
          ? 'Eyedropper tool active'
          : tool === 'select-rect'
          ? 'Rectangle marquee selection tool active'
          : tool === 'select-ellipse'
          ? 'Ellipse marquee selection tool active'
          : tool === 'select-lasso'
          ? 'Freehand lasso selection tool active'
          : tool === 'select-poly'
          ? 'Polygonal lasso selection tool active'
          : tool === 'select-wand'
          ? 'Magic wand selection tool active'
          : tool === 'text'
          ? 'Text tool active'
          : tool === 'shape'
          ? 'Shape tool active'
          : 'Move tool active'
      );
    },
    [announce, handleUpdateBrushSettings]
  );

  const handleSelectAll = useCallback(() => {
    if (!storeRef.current) return;
    const doc = storeRef.current.getState().document;
    storeRef.current.getState().setSelection(selectAllMask(doc.width, doc.height), 'Select all');
    announce('Selected all');
  }, [announce]);

  const handleDeselect = useCallback(() => {
    if (!storeRef.current) return;
    if (storeRef.current.getState().selection) {
      storeRef.current.getState().setSelection(null, 'Deselect');
      announce('Selection cleared');
    }
  }, [announce]);

  const handleInvertSelection = useCallback(() => {
    if (!storeRef.current) return;
    const state = storeRef.current.getState();
    const doc = state.document;
    const inverted = invertSelectionMask(state.selection, doc.width, doc.height);
    state.setSelection(inverted, 'Invert selection');
    announce('Selection inverted');
  }, [announce]);

  const handleFillSelection = useCallback(() => {
    const ok = viewportRef.current?.adapter?.fillSelection(
      brushSettingsRef.current?.color || '#d4af37'
    );
    if (ok) announce('Filled selection');
  }, [announce]);

  const handleClearSelection = useCallback(() => {
    const ok = viewportRef.current?.adapter?.clearSelection();
    if (ok) announce('Cleared selected pixels');
  }, [announce]);

  const handleLayerViaCopy = useCallback(async () => {
    const ok = await viewportRef.current?.adapter?.layerViaCopy();
    if (ok) announce('Copied selection to new layer');
  }, [announce]);

  const handleCreatePaintLayer = useCallback(
    (aboveLayerId = null) => {
      if (!storeRef.current) return;
      const store = storeRef.current;
      const doc = store.getState().document;

      const paintCount = doc.layers.filter((l) => l.type === 'paint').length;
      const name = `Paint Layer ${paintCount + 1}`;

      const newLayer = createDefaultLayer({
        type: 'paint',
        name,
        x: 0,
        y: 0,
        width: doc.width,
        height: doc.height,
      });

      let targetIndex = doc.layers.length;
      if (aboveLayerId) {
        const idx = doc.layers.findIndex((l) => l.id === aboveLayerId);
        if (idx !== -1) {
          targetIndex = idx + 1;
        }
      }

      store.getState().dispatch({
        type: 'addLayer',
        payload: newLayer,
        index: targetIndex,
      });

      store.getState().setSelectedLayerId(newLayer.id);
      handleSelectTool('brush');
      announce(`Created ${name}`);
      showToast(`Created ${name}`, 'success');
    },
    [handleSelectTool, announce, showToast]
  );

  const handleCreateFillLayer = useCallback(
    (kind = 'gradient') => {
      if (!storeRef.current) return;
      const store = storeRef.current;
      const doc = store.getState().document;

      const fillCount = doc.layers.filter((l) => l.type === 'fill').length;
      const name = `Fill Layer ${fillCount + 1}`;
      const fill = kind === 'gradient' ? createDefaultLinearGradient() : '#1a1a1e';

      const newLayer = createDefaultLayer({
        type: 'fill',
        name,
        x: 0,
        y: 0,
        width: doc.width,
        height: doc.height,
        fill,
      });

      store.getState().dispatch({
        type: 'addLayer',
        payload: newLayer,
      });

      store.getState().setSelectedLayerId(newLayer.id);
      handleSelectTool('move');
      announce(`Created ${name}`);
      showToast(`Created ${name}`, 'success');
    },
    [handleSelectTool, announce, showToast]
  );

  useEffect(() => {
    const handleColorSampled = (e) => {
      const { color } = e.detail || {};
      if (color) {
        handleUpdateBrushSettings({ color });
        announce(`Sampled color ${color}`);
        showToast(`Sampled color ${color}`, 'info');
      }
    };
    window.addEventListener('pixabel:color-sampled', handleColorSampled);
    return () => window.removeEventListener('pixabel:color-sampled', handleColorSampled);
  }, [handleUpdateBrushSettings, announce, showToast]);

  useEffect(() => {
    const handleOfferEvent = (e) => {
      setPaintLayerOffer({
        selectedLayer: e.detail?.selectedLayer || null,
      });
    };
    window.addEventListener('pixabel:offer-paint-layer', handleOfferEvent);
    return () => window.removeEventListener('pixabel:offer-paint-layer', handleOfferEvent);
  }, []);

  const handleSelectShapeKind = useCallback((kind) => {
    setActiveShapeKind(kind);
    viewportRef.current?.adapter?.setActiveShapeKind(kind);
  }, []);

  const handleResetSize = useCallback(() => {
    if (!storeRef.current) return;
    storeRef.current.getState().resetToOriginalSize();
    const doc = storeRef.current.getState().document;
    setTimeout(() => {
      viewportRef.current?.zoomToFit(doc.width, doc.height);
    }, 50);
    announce('Reset to original size');
  }, [announce]);

  const handleUndo = useCallback(() => {
    if (storeRef.current?.getState()._undoStack.length > 0) {
      storeRef.current.getState().undo();
      announce('Undo action');
    }
  }, [announce]);

  const handleRedo = useCallback(() => {
    if (storeRef.current?.getState()._redoStack.length > 0) {
      storeRef.current.getState().redo();
      announce('Redo action');
    }
  }, [announce]);

  const handleCopyOrCut = useCallback(
    async (isCut = false) => {
      if (!storeRef.current || !assetStoreRef.current) return;
      const store = storeRef.current;
      const assetStore = assetStoreRef.current;
      const state = store.getState();

      // 1. Copy/Cut selection pixels if an active selection exists
      if (state.selection && viewportRef.current?.adapter) {
        const extracted = await viewportRef.current.adapter.extractSelectionPixels();
        if (extracted?.blob) {
          focusLeftSinceCopyRef.current = false;
          await copyPixelsToClipboard({
            blob: extracted.blob,
            bounds: extracted.bounds,
            layerName: extracted.layerName,
          });
          if (isCut) {
            const selLayer = state.document.layers.find((l) => l.id === state.selectedLayerId);
            if (selLayer?.type === 'paint' && !selLayer.locked) {
              viewportRef.current.adapter.clearSelection('Cut selection');
            }
          }
          announce(isCut ? 'Cut selection pixels' : 'Copied selection pixels');
          showToast(isCut ? 'Cut selection pixels' : 'Copied selection to clipboard', 'info');
          return;
        }
      }

      // 2. Otherwise copy/cut selected layer (JSON + assets)
      const selId = state.selectedLayerId;
      if (!selId) return;
      const selLayer = state.document.layers.find((l) => l.id === selId);
      if (!selLayer) return;

      focusLeftSinceCopyRef.current = false;
      copyLayersToClipboard({ store, assetStore, layerIds: [selId] });
      if (isCut && !selLayer.locked) {
        store.getState().dispatch({ type: 'deleteLayer', layerId: selId }, 'Cut layer');
        const nextLayers = store.getState().document.layers;
        store.getState().setSelectedLayerId(
          nextLayers.length > 0 ? nextLayers[nextLayers.length - 1].id : null,
        );
      }
      announce(isCut ? `Cut layer ${selLayer.name}` : `Copied layer ${selLayer.name}`);
      showToast(isCut ? `Cut "${selLayer.name}"` : `Copied "${selLayer.name}"`, 'info');
    },
    [announce, showToast],
  );

  // Track window blur so external clipboard copies override earlier internal copies
  useEffect(() => {
    const onBlur = () => {
      focusLeftSinceCopyRef.current = true;
    };
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, []);

  // Unified clipboard paste listener (handles external PNG/image paste + internal JSON/pixel paste)
  useEffect(() => {
    if (!ready || !storeRef.current || !assetStoreRef.current) return;
    const store = storeRef.current;
    const assetStore = assetStoreRef.current;

    const handlePaste = async (e) => {
      const target = e.target || document.activeElement;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }

      nativePasteHandledRef.current = true;
      const items = e.clipboardData?.items;
      const imageFiles = [];
      if (items) {
        for (let i = 0; i < items.length; i++) {
          if (items[i].type.startsWith('image/')) {
            const file = items[i].getAsFile();
            if (file) imageFiles.push(file);
          }
        }
      }

      const internal = getInternalClipboard();
      const matchesOwnPixels =
        internal?.kind === 'pixels' &&
        imageFiles.length === 1 &&
        !focusLeftSinceCopyRef.current &&
        (!internal.writtenPngSize || imageFiles[0].size === internal.writtenPngSize);

      if (imageFiles.length > 0 && !matchesOwnPixels) {
        e.preventDefault();
        const hadLayers = store.getState().document.layers.length > 0;
        for (const file of imageFiles) {
          await loadImageIntoEditor(file, assetStore, store);
        }
        if (!hadLayers) {
          const doc = store.getState().document;
          viewportRef.current?.zoomToFit(doc.width, doc.height);
        }
        announce('Pasted image from clipboard');
        showToast('Pasted image layer', 'success');
        return;
      }

      if (internal) {
        e.preventDefault();
        const pasted = pasteFromInternalClipboard({ store, assetStore, inPlace: false });
        if (pasted.length > 0) {
          announce('Pasted layer');
        }
      }
    };

    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [ready, announce, showToast]);

  // ── Unsaved-changes warning on page leave ─────────────────
  useEffect(() => {
    const handleBeforeUnload = (e) => {
      const undoLen = storeRef.current?.getState()._undoStack?.length || 0;
      if (undoLen > 0) {
        e.preventDefault();
        e.returnValue = '';
        return '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, []);

  // ── Keyboard Shortcuts Listener ──────────────────────────
  useEffect(() => {
    if (!ready || !storeRef.current) return;
    const store = storeRef.current;
    let nudgeDebounceTimer = null;
    let isNudgeActive = false;

    const handleKeyDown = (e) => {
      // Ignore if user is typing in an input, textarea, select, or contenteditable
      const target = e.target;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        target?.isContentEditable
      ) {
        return;
      }

      const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0;
      const cmdOrCtrl = isMac ? e.metaKey : e.ctrlKey;
      const key = e.key;

      // 1. Undo: Ctrl+Z (without shift)
      if (cmdOrCtrl && !e.shiftKey && (key === 'z' || key === 'Z')) {
        e.preventDefault();
        if (store.getState()._undoStack.length > 0) {
          store.getState().undo();
          announce('Undo action');
        }
        return;
      }

      // 2. Redo: Ctrl+Y or Ctrl+Shift+Z
      if (
        (cmdOrCtrl && (key === 'y' || key === 'Y')) ||
        (cmdOrCtrl && e.shiftKey && (key === 'z' || key === 'Z'))
      ) {
        e.preventDefault();
        if (store.getState()._redoStack.length > 0) {
          store.getState().redo();
          announce('Redo action');
        }
        return;
      }

      // 3. Copy / Cut / Paste: Ctrl+C, Ctrl+X, Ctrl+Shift+V, Ctrl+V fallback
      if (cmdOrCtrl && !e.shiftKey && (key === 'c' || key === 'C')) {
        e.preventDefault();
        handleCopyOrCut(false);
        return;
      }
      if (cmdOrCtrl && !e.shiftKey && (key === 'x' || key === 'X')) {
        e.preventDefault();
        handleCopyOrCut(true);
        return;
      }
      if (cmdOrCtrl && e.shiftKey && (key === 'v' || key === 'V')) {
        e.preventDefault();
        if (getInternalClipboard() && assetStoreRef.current) {
          const pasted = pasteFromInternalClipboard({
            store,
            assetStore: assetStoreRef.current,
            inPlace: true,
          });
          if (pasted.length > 0) {
            announce('Pasted in place');
            showToast('Pasted in place', 'info');
          }
        }
        return;
      }
      if (cmdOrCtrl && !e.shiftKey && (key === 'v' || key === 'V')) {
        // Allow native `paste` event to run first; fallback if synthetic keydown has no ClipboardEvent
        nativePasteHandledRef.current = false;
        setTimeout(() => {
          if (!nativePasteHandledRef.current && getInternalClipboard() && assetStoreRef.current) {
            const pasted = pasteFromInternalClipboard({
              store,
              assetStore: assetStoreRef.current,
              inPlace: false,
            });
            if (pasted.length > 0) announce('Pasted layer');
          }
        }, 25);
        return;
      }

      // 3a. Zoom shortcuts: Ctrl+0 (Fit), Ctrl+1 (100%), Ctrl+= / Ctrl++ (In), Ctrl+- (Out)
      if (cmdOrCtrl && !e.shiftKey && key === '0') {
        e.preventDefault();
        const d = store.getState().document;
        viewportRef.current?.zoomToFit(d.width, d.height);
        announce('Zoomed to fit');
        return;
      }
      if (cmdOrCtrl && !e.shiftKey && key === '1') {
        e.preventDefault();
        viewportRef.current?.zoomToActual();
        announce('Zoomed to 100%');
        return;
      }
      if (cmdOrCtrl && (key === '=' || key === '+')) {
        e.preventDefault();
        viewportRef.current?.zoomIn();
        return;
      }
      if (cmdOrCtrl && (key === '-' || key === '_')) {
        e.preventDefault();
        viewportRef.current?.zoomOut();
        return;
      }

      // 3b. Duplicate: Ctrl+D (stays Duplicate Layer)
      if (cmdOrCtrl && (key === 'd' || key === 'D')) {
        e.preventDefault();
        const selId = store.getState().selectedLayerId;
        if (selId) {
          const docBefore = store.getState().document;
          const idx = docBefore.layers.findIndex((l) => l.id === selId);
          if (idx !== -1) {
            store.getState().dispatch({ type: 'duplicateLayer', layerId: selId });
            const docAfter = store.getState().document;
            const newLayer = docAfter.layers[idx + 1];
            if (newLayer) {
              store.getState().setSelectedLayerId(newLayer.id);
            }
            announce(`Layer duplicated: ${docBefore.layers[idx].name}`);
          }
        }
        return;
      }

      // 3b. Group shortcuts: Ctrl+G (Group), Ctrl+Shift+G (Ungroup), Ctrl+E (Merge group)
      if (cmdOrCtrl && !e.shiftKey && (key === 'g' || key === 'G')) {
        e.preventDefault();
        const selId = store.getState().selectedLayerId;
        if (selId) {
          const groupId = `group-${Date.now()}`;
          try {
            store.getState().dispatch({
              type: 'groupLayers',
              layerIds: [selId],
              groupId,
            });
            store.getState().setSelectedLayerId(groupId);
            announce('Layer grouped');
          } catch (err) {
            showToast(err.message || 'Max group nesting depth (3) reached', 'info');
          }
        }
        return;
      }
      if (cmdOrCtrl && e.shiftKey && (key === 'g' || key === 'G')) {
        e.preventDefault();
        const selId = store.getState().selectedLayerId;
        const selLayer = store.getState().document.layers.find((l) => l.id === selId);
        if (selLayer?.type === 'group') {
          store.getState().dispatch({ type: 'ungroupLayers', groupId: selLayer.id });
          announce('Group ungrouped');
        }
        return;
      }
      if (cmdOrCtrl && !e.shiftKey && (key === 'e' || key === 'E')) {
        e.preventDefault();
        const selId = store.getState().selectedLayerId;
        const selLayer = store.getState().document.layers.find((l) => l.id === selId);
        if (selLayer?.type === 'group' && assetStoreRef.current) {
          mergeGroupLayers(store, assetStoreRef.current, selLayer.id).then((ok) => {
            if (ok) announce('Group merged');
          });
        }
        return;
      }

      // 3c. Selection shortcuts: Ctrl+A (Select All), Ctrl+Shift+A (Deselect), Ctrl+Shift+I (Invert), Ctrl+J (Layer via Copy)
      if (cmdOrCtrl && !e.shiftKey && (key === 'a' || key === 'A')) {
        e.preventDefault();
        handleSelectAll();
        return;
      }
      if (cmdOrCtrl && e.shiftKey && (key === 'a' || key === 'A')) {
        e.preventDefault();
        handleDeselect();
        return;
      }
      if (cmdOrCtrl && e.shiftKey && (key === 'i' || key === 'I')) {
        e.preventDefault();
        handleInvertSelection();
        return;
      }
      if (cmdOrCtrl && !e.shiftKey && (key === 'j' || key === 'J')) {
        e.preventDefault();
        handleLayerViaCopy();
        return;
      }
      if (key === 'Escape' && store.getState().selection) {
        e.preventDefault();
        handleDeselect();
        return;
      }

      // 4. Delete: Clear selected pixels on paint layer if selection active, else Delete layer
      if (key === 'Delete' || key === 'Backspace') {
        const selId = store.getState().selectedLayerId;
        if (selId) {
          const layer = store.getState().document.layers.find((l) => l.id === selId);
          if (layer && !layer.locked) {
            e.preventDefault();
            if (store.getState().selection && layer.type === 'paint') {
              handleClearSelection();
            } else {
              store.getState().dispatch({ type: 'deleteLayer', layerId: selId });
              announce(`Layer deleted: ${layer.name}`);
            }
          }
        }
        return;
      }

      // 5. Reorder: Ctrl+[ (Send backward) and Ctrl+] (Bring forward)
      if (
        cmdOrCtrl &&
        (key === '[' || key === ']' || e.code === 'BracketLeft' || e.code === 'BracketRight')
      ) {
        e.preventDefault();
        const isRight = key === ']' || e.code === 'BracketRight';
        const selId = store.getState().selectedLayerId;
        if (selId) {
          const layers = store.getState().document.layers;
          const fromIdx = layers.findIndex((l) => l.id === selId);
          if (fromIdx !== -1) {
            const delta = isRight ? 1 : -1;
            const toIndex = Math.max(0, Math.min(layers.length - 1, fromIdx + delta));
            if (toIndex !== fromIdx) {
              store.getState().dispatch({ type: 'reorderLayer', layerId: selId, toIndex });
              announce(isRight ? 'Layer brought forward' : 'Layer sent backward');
            }
          }
        }
        return;
      }

      // 5b. Brush & Eraser Size and Hardness shortcuts: [ / ] and Shift+[ / Shift+]
      if (
        !cmdOrCtrl &&
        !e.altKey &&
        (key === '[' ||
          key === ']' ||
          key === '{' ||
          key === '}' ||
          e.code === 'BracketLeft' ||
          e.code === 'BracketRight')
      ) {
        e.preventDefault();
        const isRight = key === ']' || key === '}' || e.code === 'BracketRight';
        if (e.shiftKey || key === '{' || key === '}') {
          const delta = isRight ? 0.1 : -0.1;
          const currentHardness = brushSettingsRef.current?.hardness ?? 0.8;
          const h = Math.max(0, Math.min(1, Math.round((currentHardness + delta) * 10) / 10));
          handleUpdateBrushSettings({ hardness: h });
          announce(`Brush hardness ${Math.round(h * 100)}%`);
        } else {
          const curSize = brushSettingsRef.current?.size || 20;
          let delta = isRight ? 5 : -5;
          if (isRight && curSize < 10) delta = 1;
          else if (!isRight && curSize <= 10) delta = -1;
          else if (isRight && curSize >= 50) delta = 10;
          else if (!isRight && curSize > 50) delta = -10;
          const s = Math.max(1, Math.min(500, curSize + delta));
          handleUpdateBrushSettings({ size: s });
          announce(`Brush size ${s}px`);
        }
        return;
      }

      // 6. Tool switching (ignored while typing): V, M, L, W, C, T, U, B, E, G, I, H, Z
      if (!cmdOrCtrl && !e.altKey) {
        if (key === 'v' || key === 'V') {
          e.preventDefault();
          handleSelectTool('move');
          return;
        }
        if (key === 'm' || key === 'M') {
          e.preventDefault();
          handleSelectTool(activeToolRef.current === 'select-rect' ? 'select-ellipse' : 'select-rect');
          return;
        }
        if (key === 'l' || key === 'L') {
          e.preventDefault();
          handleSelectTool(activeToolRef.current === 'select-lasso' ? 'select-poly' : 'select-lasso');
          return;
        }
        if (key === 'w' || key === 'W') {
          e.preventDefault();
          handleSelectTool('select-wand');
          return;
        }
        if (key === 'z' || key === 'Z') {
          e.preventDefault();
          handleSelectTool('zoom');
          return;
        }
        if (key === 'h' || key === 'H') {
          e.preventDefault();
          handleSelectTool('hand');
          return;
        }
        if (key === 'c' || key === 'C') {
          e.preventDefault();
          handleSelectTool('crop');
          return;
        }
        if (key === 'b' || key === 'B') {
          e.preventDefault();
          handleSelectTool('brush');
          return;
        }
        if (key === 'e' || key === 'E') {
          e.preventDefault();
          handleSelectTool('eraser');
          return;
        }
        if (key === 'g' || key === 'G') {
          e.preventDefault();
          handleSelectTool(activeToolRef.current === 'bucket' ? 'gradient' : 'bucket');
          return;
        }
        if (key === 'i' || key === 'I') {
          e.preventDefault();
          handleSelectTool('eyedropper');
          return;
        }
        if (key === 't' || key === 'T') {
          e.preventDefault();
          handleSelectTool('text');
          return;
        }
        if (key === 'u' || key === 'U') {
          e.preventDefault();
          handleSelectTool('shape');
          return;
        }
        if (key === '\\') {
          e.preventDefault();
          store.getState().toggleMaskOverlay();
          announce(
            store.getState().showMaskOverlay
              ? 'Mask overlay shown'
              : 'Mask overlay hidden'
          );
          return;
        }
        if (key === '?') {
          e.preventDefault();
          setIsShortcutsOpen(true);
          return;
        }
      }

      // 7. Arrow keys nudge: ArrowUp, ArrowDown, ArrowLeft, ArrowRight
      if (
        key === 'ArrowUp' ||
        key === 'ArrowDown' ||
        key === 'ArrowLeft' ||
        key === 'ArrowRight'
      ) {
        const selId = store.getState().selectedLayerId;
        if (selId) {
          const layer = store.getState().document.layers.find((l) => l.id === selId);
          if (layer && !layer.locked) {
            e.preventDefault();
            const step = e.shiftKey ? 10 : 1;
            let dx = 0;
            let dy = 0;
            if (key === 'ArrowUp') dy = -step;
            else if (key === 'ArrowDown') dy = step;
            else if (key === 'ArrowLeft') dx = -step;
            else if (key === 'ArrowRight') dx = step;

            // Start gesture if not active to coalesce continuous arrow nudges
            if (!isNudgeActive) {
              isNudgeActive = true;
              store.getState().beginGesture();
            }

            store.getState().dispatch({
              type: 'transformLayer',
              layerId: selId,
              x: layer.x + dx,
              y: layer.y + dy,
            });

            if (nudgeDebounceTimer) clearTimeout(nudgeDebounceTimer);
            nudgeDebounceTimer = setTimeout(() => {
              if (isNudgeActive) {
                isNudgeActive = false;
                store.getState().endGesture();
                announce(`Nudged layer ${layer.name}`);
              }
            }, 400);
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (nudgeDebounceTimer) clearTimeout(nudgeDebounceTimer);
    };
  }, [
    ready,
    announce,
    showToast,
    handleCopyOrCut,
    handleSelectTool,
    handleUpdateBrushSettings,
    handleSelectAll,
    handleDeselect,
    handleInvertSelection,
    handleClearSelection,
    handleLayerViaCopy,
  ]);

  // Track layer & history count for tab badges
  useEffect(() => {
    if (!ready || !storeRef.current) return;
    const updateCounts = (state) => {
      setLayerCount(state.document.layers.length);
      setHistoryCount(state._undoStack?.length || 0);
    };
    updateCounts(storeRef.current.getState());
    return storeRef.current.subscribe(updateCounts);
  }, [ready]);

  // Listen to pixabel:toast global custom events (e.g. downscale alerts)
  useEffect(() => {
    const handleToastEvent = (e) => {
      if (e.detail?.message) {
        showToast(e.detail.message, e.detail.type || 'info');
      }
    };
    window.addEventListener('pixabel:toast', handleToastEvent);
    return () => window.removeEventListener('pixabel:toast', handleToastEvent);
  }, [showToast]);

  // Boot editor and check for autosaved session draft
  useEffect(() => {
    let isMounted = true;
    const assetStore = new AssetStore();
    assetStoreRef.current = assetStore;

    async function initEditor() {
      const imgId = searchParams.get('img');
      let initialDoc = null;

      // 1. If an image ID was passed in URL from gallery, open that image
      if (imgId) {
        try {
          const record = await Storage.getGeneration(imgId);
          if (record && record.image) {
            const w = record.width || 1024;
            const h = record.height || 1024;
            initialDoc = createDefaultDocument({
              id: `editor-doc-${imgId}`,
              width: w,
              height: h,
              background: 'transparent',
              layers: [],
            });
            const store = createEditorStore(initialDoc);
            storeRef.current = store;

            // Load the record image into assetStore and add layer
            await loadImageUrlIntoEditor(record.image, assetStore, store, {
              name: record.prompt ? record.prompt.slice(0, 30) : 'Generated Image',
              resizeDoc: true,
            });

            // Set initial session baseline snapshot with layer 1 loaded
            store.getState().snapshotInitialSessionDoc();

            if (isMounted) setReady(true);
            return;
          }
        } catch (err) {
          console.warn('[Editor] Failed to load generation image from storage:', err);
        }
      }

      // 2. Check if an autosaved session draft exists in IndexedDB
      try {
        const savedDraft = await loadDraft();
        if (savedDraft && savedDraft.document?.layers?.length > 0) {
          if (isMounted) {
            setDraftToRestore(savedDraft);
          }
        }
      } catch (err) {
        console.warn('[Editor] Error checking for draft:', err);
      }

      // Default new empty document (1024x1024 preset)
      initialDoc = createDefaultDocument({
        id: 'editor-doc',
        width: 1024,
        height: 1024,
        background: 'transparent',
        layers: [],
      });

      storeRef.current = createEditorStore(initialDoc);
      if (isMounted) setReady(true);
    }

    initEditor();

    return () => {
      isMounted = false;
      assetStore.dispose();
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
      }
    };
  }, [searchParams]);

  // Draft autosave of document JSON and assets to IndexedDB (debounced 2 seconds)
  useEffect(() => {
    if (!ready || !storeRef.current || !assetStoreRef.current) return;
    const store = storeRef.current;
    const assetStore = assetStoreRef.current;

    const unsub = store.subscribe((state, prevState) => {
      if (state.document !== prevState.document) {
        if (autosaveTimerRef.current) {
          clearTimeout(autosaveTimerRef.current);
        }
        autosaveTimerRef.current = setTimeout(() => {
          if (state.document.layers.length > 0) {
            saveDraft(state.document, assetStore);
          }
        }, 2000);
      }
    });

    return () => {
      unsub();
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
      }
    };
  }, [ready]);

  // ── Session Restore Handlers ────────────────────────────
  const handleRestoreSession = () => {
    if (!draftToRestore || !storeRef.current || !assetStoreRef.current) return;
    const assetStore = assetStoreRef.current;
    const store = storeRef.current;

    // 1. Populate assetStore with all saved blobs
    for (const item of draftToRestore.assets || []) {
      if (item.assetId && item.blob) {
        assetStore.add(item.assetId, item.blob);
      }
    }

    // 2. Restore document into store
    store.getState().restoreSessionDocument(draftToRestore.document);

    // 3. Zoom viewport to fit restored document
    setTimeout(() => {
      viewportRef.current?.zoomToFit(draftToRestore.document.width, draftToRestore.document.height);
    }, 50);

    setDraftToRestore(null);
    showToast('Restored your previous editing session.', 'success');
  };

  const handleDiscardSession = async () => {
    await clearDraft();
    setDraftToRestore(null);
    showToast('Saved session discarded.', 'info');
  };

  if (!ready || !storeRef.current) {
    return <div className="editor-loading">Loading Pixabel Editor…</div>;
  }

  const doc = storeRef.current.getState().document;

  return (
    <div className="editor-page">
      {/* ── Restore Last Session Prompt Banner ── */}
      {draftToRestore && (
        <div className="editor-restore-banner" role="alert" aria-live="polite">
          <div className="editor-restore-banner__content">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="16" height="16">
              <circle cx="12" cy="12" r="10" />
              <polyline points="12 6 12 12 16 14" />
            </svg>
            <span>
              <strong>Restore your last session?</strong> Found an autosaved session from{' '}
              {formatRelativeTime(draftToRestore.updatedAt)} with {draftToRestore.layerCount}{' '}
              {draftToRestore.layerCount === 1 ? 'layer' : 'layers'}.
            </span>
          </div>
          <div className="editor-restore-banner__actions">
            <button
              type="button"
              className="editor-btn editor-btn--gold editor-btn--sm"
              onClick={handleRestoreSession}
            >
              Restore Session
            </button>
            <button
              type="button"
              className="editor-btn editor-btn--ghost editor-btn--sm"
              onClick={handleDiscardSession}
            >
              Discard
            </button>
          </div>
        </div>
      )}

      {/* ── Screen Reader Live Announcements ── */}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {liveAnnouncement}
      </div>

      <EditorToolbar
        store={storeRef.current}
        assetStore={assetStoreRef.current}
        viewportRef={viewportRef}
        onOpenExport={() => setIsExportOpen(true)}
        onOpenImageSize={() => setIsImageSizeOpen(true)}
        onOpenCanvasSize={() => setIsCanvasSizeOpen(true)}
        onResetSize={handleResetSize}
        activeTool={activeTool}
        activeShapeKind={activeShapeKind}
        onSelectTool={handleSelectTool}
        onSelectShapeKind={handleSelectShapeKind}
        onOpenStickers={() => setSidebarTab('stickers')}
        onOpenShortcuts={() => setIsShortcutsOpen(true)}
        onUndo={handleUndo}
        onRedo={handleRedo}
        brushSettings={brushSettings}
        onUpdateBrushSettings={handleUpdateBrushSettings}
        bucketSettings={bucketSettings}
        onUpdateBucketSettings={handleUpdateBucketSettings}
        onNewPaintLayer={() => handleCreatePaintLayer()}
        onNewFillLayer={(kind) => handleCreateFillLayer(kind)}
        onSelectAll={handleSelectAll}
        onDeselect={handleDeselect}
        onInvertSelection={handleInvertSelection}
        onFillSelection={handleFillSelection}
        onClearSelection={handleClearSelection}
        onLayerViaCopy={handleLayerViaCopy}
        wandSettings={wandSettings}
        onUpdateWandSettings={handleUpdateWandSettings}
        isWandBusy={isWandBusy}
        onOpenColorRange={() => setIsColorRangeOpen(true)}
        onOpenModifySelection={(mode) => setModifySelectionMode(mode)}
        onOpenRefineEdge={() => setIsRefineEdgeOpen(true)}
      />

      <div className="editor-body">
        <div className="editor-canvas-area">
          <EditorCanvas
            store={storeRef.current}
            assetStore={assetStoreRef.current}
            viewportRef={viewportRef}
            onZoomChange={handleZoomChange}
            activeTool={activeTool}
            activeShapeKind={activeShapeKind}
            onSelectTool={handleSelectTool}
            brushSettings={brushSettings}
            bucketSettings={bucketSettings}
            zoom={zoom}
            onNewFillLayer={(kind) => handleCreateFillLayer(kind)}
            onNewPaintLayer={() => handleCreatePaintLayer()}
          />

          <ZoomBar
            zoom={zoom}
            onZoomIn={() => viewportRef.current?.zoomIn()}
            onZoomOut={() => viewportRef.current?.zoomOut()}
            onFit={() => {
              const currentDoc = storeRef.current?.getState().document;
              if (currentDoc) {
                viewportRef.current?.zoomToFit(currentDoc.width, currentDoc.height);
              }
            }}
            onReset={() => viewportRef.current?.zoomToActual()}
          />
        </div>

        <aside className="editor-sidebar" aria-label="Sidebar">
          <div className="editor-sidebar-header">
            <div className="editor-sidebar-tabs" role="tablist" aria-label="Sidebar tabs">
              <button
                type="button"
                role="tab"
                id="tab-properties"
                aria-selected={sidebarTab === 'properties'}
                aria-controls="panel-properties"
                className={`editor-sidebar-tab ${sidebarTab === 'properties' ? 'editor-sidebar-tab--active' : ''}`}
                onClick={() => setSidebarTab('properties')}
                title="Properties panel"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <line x1="4" y1="21" x2="4" y2="14" />
                  <line x1="4" y1="10" x2="4" y2="3" />
                  <line x1="12" y1="21" x2="12" y2="12" />
                  <line x1="12" y1="8" x2="12" y2="3" />
                  <line x1="20" y1="21" x2="20" y2="16" />
                  <line x1="20" y1="12" x2="20" y2="3" />
                  <line x1="1" y1="14" x2="7" y2="14" />
                  <line x1="9" y1="8" x2="15" y2="8" />
                  <line x1="17" y1="16" x2="23" y2="16" />
                </svg>
                <span>Properties</span>
              </button>
              <button
                type="button"
                role="tab"
                id="tab-layers"
                aria-selected={sidebarTab === 'layers'}
                aria-controls="panel-layers"
                className={`editor-sidebar-tab ${sidebarTab === 'layers' ? 'editor-sidebar-tab--active' : ''}`}
                onClick={() => setSidebarTab('layers')}
                title="Layers panel"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <polygon points="12 2 2 7 12 12 22 7 12 2" />
                  <polyline points="2 17 12 22 22 17" />
                  <polyline points="2 12 12 17 22 12" />
                </svg>
                <span>Layers</span>
                {layerCount > 0 && <span className="editor-sidebar-tab-badge">{layerCount}</span>}
              </button>
              <button
                type="button"
                role="tab"
                id="tab-split"
                aria-selected={sidebarTab === 'split'}
                aria-controls="panel-split"
                className={`editor-sidebar-tab editor-sidebar-tab--split ${sidebarTab === 'split' ? 'editor-sidebar-tab--active' : ''}`}
                onClick={() => setSidebarTab('split')}
                title="Split view (show both panels)"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="3" width="18" height="18" rx="2" />
                  <line x1="3" y1="12" x2="21" y2="12" />
                </svg>
                <span>Split</span>
              </button>
              <button
                type="button"
                role="tab"
                id="tab-history"
                aria-selected={sidebarTab === 'history'}
                aria-controls="panel-history"
                className={`editor-sidebar-tab ${sidebarTab === 'history' ? 'editor-sidebar-tab--active' : ''}`}
                onClick={() => setSidebarTab('history')}
                title="History & Snapshots panel"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="9" />
                  <polyline points="12 7 12 12 15 14" />
                </svg>
                <span>History</span>
                {historyCount > 0 && <span className="editor-sidebar-tab-badge">{historyCount}</span>}
              </button>
              <button
                type="button"
                role="tab"
                id="tab-stickers"
                aria-selected={sidebarTab === 'stickers'}
                aria-controls="panel-stickers"
                className={`editor-sidebar-tab ${sidebarTab === 'stickers' ? 'editor-sidebar-tab--active' : ''}`}
                onClick={() => setSidebarTab('stickers')}
                title="Stickers panel"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
                </svg>
                <span>Stickers</span>
              </button>
            </div>
          </div>

          <div className="editor-sidebar-content">
            {sidebarTab === 'history' && (
              <div
                id="panel-history"
                role="tabpanel"
                aria-labelledby="tab-history"
                className="editor-sidebar-pane editor-sidebar-pane--full"
              >
                <HistoryPanel store={storeRef.current} onToast={showToast} />
              </div>
            )}
            {sidebarTab === 'stickers' && (
              <div
                id="panel-stickers"
                role="tabpanel"
                aria-labelledby="tab-stickers"
                className="editor-sidebar-pane editor-sidebar-pane--full"
              >
                <StickersPanel store={storeRef.current} />
              </div>
            )}
            {(sidebarTab === 'properties' || sidebarTab === 'split') && (
              <div
                id="panel-properties"
                role="tabpanel"
                aria-labelledby="tab-properties"
                className={`editor-sidebar-pane ${sidebarTab === 'split' ? 'editor-sidebar-pane--split' : 'editor-sidebar-pane--full'}`}
              >
                <PropertiesPanel
                  store={storeRef.current}
                  assetStore={assetStoreRef.current}
                  brushSettings={brushSettings}
                  onUpdateBrushSettings={handleUpdateBrushSettings}
                  activeTool={activeTool}
                  bucketSettings={bucketSettings}
                  onUpdateBucketSettings={handleUpdateBucketSettings}
                />
              </div>
            )}
            {sidebarTab === 'split' && <div className="editor-sidebar-divider" role="separator" />}
            {(sidebarTab === 'layers' || sidebarTab === 'split') && (
              <div
                id="panel-layers"
                role="tabpanel"
                aria-labelledby="tab-layers"
                className={`editor-sidebar-pane ${sidebarTab === 'split' ? 'editor-sidebar-pane--split' : 'editor-sidebar-pane--full'}`}
              >
                <LayersPanel
                  store={storeRef.current}
                  assetStore={assetStoreRef.current}
                  viewportRef={viewportRef}
                  onNewPaintLayer={() => handleCreatePaintLayer()}
                  onNewFillLayer={(kind) => handleCreateFillLayer(kind)}
                />
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* ── Export & Gallery Modal Dialog ── */}
      <ExportDialog
        isOpen={isExportOpen}
        onClose={() => setIsExportOpen(false)}
        store={storeRef.current}
        assetStore={assetStoreRef.current}
        onToast={showToast}
      />

      {/* ── Keyboard Shortcuts Help Modal ── */}
      <ShortcutsModal
        isOpen={isShortcutsOpen}
        onClose={() => setIsShortcutsOpen(false)}
      />

      {/* ── Image Size Dialog ── */}
      <ImageSizeDialog
        isOpen={isImageSizeOpen}
        onClose={() => setIsImageSizeOpen(false)}
        store={storeRef.current}
        viewportRef={viewportRef}
      />

      {/* ── Canvas Size Dialog ── */}
      <CanvasSizeDialog
        isOpen={isCanvasSizeOpen}
        onClose={() => setIsCanvasSizeOpen(false)}
        store={storeRef.current}
        viewportRef={viewportRef}
      />

      {/* ── Refine Edge Dialog ── */}
      <RefineEdgeDialog
        isOpen={isRefineEdgeOpen}
        onClose={() => setIsRefineEdgeOpen(false)}
        store={storeRef.current}
        viewportRef={viewportRef}
      />

      {/* ── Select > Color Range Dialog ── */}
      <ColorRangeDialog
        isOpen={isColorRangeOpen}
        onClose={() => setIsColorRangeOpen(false)}
        store={storeRef.current}
        viewportRef={viewportRef}
        defaultColor={brushSettings.color}
      />

      {/* ── Modify Selection Dialog (Grow / Shrink / Smooth / Feather) ── */}
      <ModifySelectionDialog
        mode={modifySelectionMode}
        onClose={() => setModifySelectionMode(null)}
        store={storeRef.current}
      />

      {/* ── Offer to create a paint layer modal ── */}
      {paintLayerOffer && (
        <div
          className="shortcuts-modal-overlay"
          onClick={() => setPaintLayerOffer(null)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="paint-offer-title"
        >
          <div
            className="shortcuts-modal-card"
            style={{ maxWidth: '440px' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="shortcuts-modal-header">
              <h2 id="paint-offer-title" style={{ fontSize: '16px', fontWeight: 600 }}>
                Create a Paint Layer?
              </h2>
              <button
                type="button"
                className="editor-btn editor-btn--icon editor-btn--ghost"
                onClick={() => setPaintLayerOffer(null)}
                aria-label="Close"
              >
                ✕
              </button>
            </div>
            <div className="shortcuts-modal-body" style={{ padding: '16px 20px' }}>
              <p style={{ color: 'var(--text-secondary, #a1a1aa)', fontSize: '13px', lineHeight: 1.5, margin: 0 }}>
                {paintLayerOffer.selectedLayer
                  ? `Brush and Eraser tools only draw on paint layers. Would you like to create a new paint layer above "${paintLayerOffer.selectedLayer.name}"?`
                  : 'Brush and Eraser tools only draw on paint layers. Would you like to create a new transparent paint layer?'}
              </p>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '20px' }}>
                <button
                  type="button"
                  className="editor-btn editor-btn--ghost"
                  onClick={() => setPaintLayerOffer(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="editor-btn editor-btn--gold"
                  onClick={() => {
                    const aboveId = paintLayerOffer.selectedLayer?.id || null;
                    setPaintLayerOffer(null);
                    handleCreatePaintLayer(aboveId);
                  }}
                >
                  Create Paint Layer
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
