/** @module Zustand store with immer-patch history for Pixabel editor */

import { create } from 'zustand';
import { enablePatches, produceWithPatches, applyPatches } from 'immer';
import { applyAction } from './actions.js';
import { createDefaultDocument, migrate } from './schema.js';
import { serializeDocument } from './serialize.js';

enablePatches();

export const MAX_HISTORY = 100;
export const MAX_SNAPSHOTS = 5;
export const DEFAULT_MAX_PIXEL_MEMORY_BYTES = 200 * 1024 * 1024; // 200 MB

function cloneSelection(sel) {
  if (!sel) return null;
  return {
    ...sel,
    bounds: sel.bounds ? { ...sel.bounds } : null,
    mask: sel.mask ? new Uint8Array(sel.mask) : null,
  };
}

/**
 * Produce a readable human-friendly step name for an editor action.
 */
export function getActionLabel(action, doc = null) {
  if (!action) return 'Edit';
  if (typeof action.label === 'string' && action.label.trim()) {
    return action.label.trim();
  }

  switch (action.type) {
    case 'addLayer': {
      const t = action.payload?.type || 'image';
      if (t === 'paint') return 'Add paint layer';
      if (t === 'fill') return 'Add fill layer';
      if (t === 'text') return 'Add text';
      if (t === 'shape') {
        return action.payload?.shape === 'sticker' ? 'Add sticker' : 'Add shape';
      }
      if (t === 'group') return 'Add group';
      return 'Add layer';
    }
    case 'deleteLayer':
      return 'Delete layer';
    case 'duplicateLayer':
      return 'Duplicate layer';
    case 'reorderLayer':
      return 'Reorder layer';
    case 'groupLayers':
      return 'Group layers';
    case 'ungroupLayers':
      return 'Ungroup layers';
    case 'toggleGroupExpanded':
      return 'Toggle group';
    case 'setLayerParent':
      return 'Move layer in group';
    case 'mergeGroup':
      return 'Merge group';
    case 'renameLayer':
      return action.name ? `Rename to "${action.name}"` : 'Rename layer';
    case 'setVisible':
      return action.visible ? 'Show layer' : 'Hide layer';
    case 'setLocked':
      return action.locked ? 'Lock layer' : 'Unlock layer';
    case 'setOpacity':
      return 'Change opacity';
    case 'setBlendMode':
      return `Blend mode: ${action.blendMode || 'normal'}`;
    case 'setLayerAsset':
      return 'Pixel edit';
    case 'setLayerMask':
      if (!action.mask) return 'Delete mask';
      return 'Edit mask';
    case 'applyLayerMask':
      return 'Apply mask';
    case 'setClipToBelow':
      return action.clipToBelow ? 'Clip to layer below' : 'Release clipping mask';
    case 'updateLayer': {
      const layer = doc?.layers?.find((l) => l.id === action.layerId);
      if (layer?.type === 'text') return 'Edit text';
      if (layer?.type === 'shape') return 'Edit shape';
      if (layer?.type === 'fill') return 'Edit fill';
      return 'Update layer';
    }
    case 'transformLayer':
      return 'Move / Transform';
    case 'flipLayer':
      return action.axis === 'x' ? 'Flip horizontal' : 'Flip vertical';
    case 'rotateLayer90':
      return action.direction === 'cw' ? 'Rotate 90° CW' : 'Rotate 90° CCW';
    case 'setAdjustments': {
      const adj = action.adjustments || {};
      if (adj.curves && !adj.levels && adj.brightness === undefined) return 'Curves';
      if (adj.levels && !adj.curves && adj.brightness === undefined) return 'Levels';
      return 'Adjustments';
    }
    case 'resetAdjustments':
      return 'Reset adjustments';
    case 'resetAllAdjustments':
      return 'Reset all adjustments';
    case 'mergeDown':
      return 'Merge down';
    case 'flatten':
      return 'Flatten layers';
    case 'setDocumentSize':
      return 'Document size preset';
    case 'applyCrop':
    case 'cropDocument':
      return 'Crop';
    case 'resizeImage':
    case 'scaleDocument':
      return 'Image size';
    case 'resizeCanvas':
    case 'resizeDocumentWithAnchor':
      return 'Canvas size';
    case 'resetDocumentSize':
      return 'Reset size';
    case 'loadDocument':
      return 'Load document';
    default:
      return action.type || 'Edit';
  }
}

/**
 * Compute pixel memory consumed by snapshots (asset IDs + explicit bytes).
 */
function computeSnapshotPixelMemory(snapshots, assetStore, excludedAssetIds = new Set()) {
  if (!Array.isArray(snapshots) || snapshots.length === 0) return 0;
  const assetIds = new Set();
  let explicitBytes = 0;

  for (const snap of snapshots) {
    if (!snap) continue;
    if (typeof snap.byteSize === 'number' && snap.byteSize > 0) {
      explicitBytes += snap.byteSize;
    }
    const layers = snap.document?.layers || [];
    for (const l of layers) {
      if (l.assetId && !excludedAssetIds.has(l.assetId)) assetIds.add(l.assetId);
      if (l.mask?.assetId && !excludedAssetIds.has(l.mask.assetId)) assetIds.add(l.mask.assetId);
    }
  }

  let assetStoreBytes = 0;
  if (assetStore) {
    for (const id of assetIds) {
      assetStoreBytes += assetStore.getSize(id) || 0;
    }
  }
  return explicitBytes + assetStoreBytes;
}

/**
 * Helper to compute the estimated pixel memory consumed by the undo stack (plus retained snapshot assets).
 */
function computeUndoStackPixelMemory(undoStack, assetStore, snapshots = []) {
  const assetIds = new Set();
  let explicitBytes = 0;

  for (const entry of undoStack) {
    if (typeof entry.pixelBytes === 'number' && entry.pixelBytes > 0) {
      explicitBytes += entry.pixelBytes;
      continue;
    }
    for (const p of entry.patches || []) {
      if (p.path?.[p.path.length - 1] === 'assetId' && typeof p.value === 'string') {
        assetIds.add(p.value);
      }
    }
    for (const p of entry.inversePatches || []) {
      if (p.path?.[p.path.length - 1] === 'assetId' && typeof p.value === 'string') {
        assetIds.add(p.value);
      }
    }
  }

  let assetStoreBytes = 0;
  if (assetStore) {
    for (const id of assetIds) {
      assetStoreBytes += assetStore.getSize(id) || 0;
    }
  }

  const snapshotBytes = computeSnapshotPixelMemory(snapshots, assetStore, assetIds);
  return explicitBytes + assetStoreBytes + snapshotBytes;
}

/**
 * Create an editor store instance.
 * Each call returns an independent store (useful for testing).
 *
 * @param {object} [initialDoc]
 * @param {object|import('../engine/assetStore.js').AssetStore} [optionsOrAssetStore]
 */
export function createEditorStore(initialDoc, optionsOrAssetStore = {}) {
  const options =
    optionsOrAssetStore && typeof optionsOrAssetStore.getBlob === 'function'
      ? { assetStore: optionsOrAssetStore }
      : optionsOrAssetStore || {};

  let activeAssetStore = options.assetStore || null;
  let maxPixelMemoryBytes = options.maxPixelMemoryBytes || DEFAULT_MAX_PIXEL_MEMORY_BYTES;
  const onNotice = options.onNotice || null;

  const initDoc = initialDoc ? migrate(initialDoc) : createDefaultDocument();

  return create((set, get) => {
    /**
     * Enforce pixel memory cap on the undo stack, dropping oldest steps if needed.
     */
    function enforcePixelMemoryLimit(undoStack, snapshots = get()?.snapshots || []) {
      let totalMem = computeUndoStackPixelMemory(undoStack, activeAssetStore, snapshots);
      let dropped = false;

      while (totalMem > maxPixelMemoryBytes && undoStack.length > 1) {
        undoStack.shift();
        dropped = true;
        totalMem = computeUndoStackPixelMemory(undoStack, activeAssetStore, snapshots);
      }

      if (dropped) {
        const notice = {
          message: 'Pixel history limit reached (~200MB). Oldest undo steps were dropped.',
          type: 'info',
          timestamp: Date.now(),
        };
        set({ lastNotice: notice });
        if (typeof onNotice === 'function') {
          onNotice(notice);
        }
        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
          window.dispatchEvent(
            new CustomEvent('pixabel:toast', {
              detail: { message: notice.message, type: 'info' },
            }),
          );
        }
      }
    }

    return {
      document: initDoc,
      initialSessionDoc: serializeDocument(initDoc),

      // ── View state (not in history, except selection which is undoable view state) ──
      selectedLayerId: initDoc?.layers?.[0]?.id ?? null,
      editingMaskLayerId: null,
      showMaskOverlay: false,
      comparingLayerId: null,
      isComparingSession: false,
      selection: null, // null | { width: number, height: number, mask: Uint8Array, bounds: { x, y, width, height } }
      lastNotice: null,

      // Grid & Snap view state (NOT saved in document JSON)
      gridSettings: {
        enabled: false,
        size: 32,
        color: '#d4af37',
      },
      snapEnabled: true,

      setGridSettings(updates) {
        set((s) => ({
          gridSettings: {
            ...s.gridSettings,
            ...updates,
            size: updates?.size !== undefined ? Math.max(4, Math.min(512, Math.round(Number(updates.size) || 32))) : s.gridSettings.size,
          },
        }));
      },

      setSnapEnabled(enabled) {
        set({ snapEnabled: Boolean(enabled) });
      },

      /** Attach an AssetStore instance. */
      setAssetStore(store) {
        activeAssetStore = store;
      },

      /** Get attached AssetStore. */
      getAssetStore: () => activeAssetStore,

      /** Configure max pixel memory bytes. */
      setMaxPixelMemoryBytes(bytes) {
        maxPixelMemoryBytes = bytes;
        const state = get();
        const undoStack = [...state._undoStack];
        enforcePixelMemoryLimit(undoStack, state.snapshots);
        set({ _undoStack: undoStack });
      },

      /** Get current pixel history + snapshot memory in bytes. */
      getPixelHistoryMemory: () => {
        const s = get();
        return computeUndoStackPixelMemory(s._undoStack, activeAssetStore, s.snapshots);
      },

      /** Collect unreferenced assets in the attached AssetStore. */
      collectGarbageAssets() {
        if (!activeAssetStore) return [];
        return activeAssetStore.collectGarbage(get());
      },

      /** Set the layer currently being compared (preview original without adjustments). */
      setComparingLayerId(id) {
        set({ comparingLayerId: id });
      },

      /** Toggle or set comparing full document to session start. */
      setIsComparingSession(val) {
        set({ isComparingSession: Boolean(val) });
      },

      /** Snapshot the current document as the session start baseline. */
      snapshotInitialSessionDoc() {
        set({ initialSessionDoc: serializeDocument(get().document) });
      },

      /** Reset document size and layer transforms back to session start baseline. */
      resetToOriginalSize() {
        const state = get();
        const initial = state.initialSessionDoc;
        if (!initial) return;
        state.dispatch({
          type: 'resetDocumentSize',
          width: initial.width,
          height: initial.height,
          layers: initial.layers,
          label: 'Reset size',
        });
      },

      /** Restore a saved session document, resetting undo/redo stacks. */
      restoreSessionDocument(doc) {
        const migrated = migrate(doc);
        set({
          document: migrated,
          initialSessionDoc: serializeDocument(migrated),
          selectedLayerId: migrated.layers[0]?.id ?? null,
          comparingLayerId: null,
          isComparingSession: false,
          selection: null,
          _undoStack: [],
          _redoStack: [],
          snapshots: [],
          lastNotice: null,
        });
      },

      // ── History & Snapshots state (not part of the document) ──
      _undoStack: [],
      _redoStack: [],
      snapshots: [],
      _gestureActive: false,
      _gestureLabel: null,
      _gesturePatches: [],
      _gestureInversePatches: [],
      _gesturePixelBytes: 0,

      /** Whether undo is available. */
      canUndo: () => get()._undoStack.length > 0,

      /** Whether redo is available. */
      canRedo: () => get()._redoStack.length > 0,

      /** Set the currently selected layer (view state, not in history). */
      setSelectedLayerId(id) {
        const cur = get().editingMaskLayerId;
        set({
          selectedLayerId: id,
          editingMaskLayerId: cur === id ? cur : null,
        });
      },

      /** Set which layer's mask is currently active for brush/eraser editing. */
      setEditingMaskLayerId(id) {
        set({ editingMaskLayerId: id });
      },

      /** Toggle red rubylith mask overlay (Backslash \). */
      toggleMaskOverlay(val) {
        set((s) => ({
          showMaskOverlay: val !== undefined ? Boolean(val) : !s.showMaskOverlay,
        }));
      },

      /**
       * Update selection mask (view state, NOT saved in project JSON)
       * and record an undoable history step.
       */
      setSelection(nextSelection, label) {
        const state = get();
        const prev = state.selection;
        if (prev === nextSelection) return;
        if (!prev && !nextSelection) return;

        const stepLabel = label || (nextSelection ? 'Selection' : 'Deselect');
        const entry = {
          patches: [],
          inversePatches: [],
          pixelBytes: 0,
          label: stepLabel,
          timestamp: Date.now(),
          selectionBefore: prev,
          selectionAfter: nextSelection,
        };
        const undoStack = [...state._undoStack, entry];
        if (undoStack.length > MAX_HISTORY) {
          undoStack.splice(0, undoStack.length - MAX_HISTORY);
        }

        set({
          selection: nextSelection,
          _undoStack: undoStack,
          _redoStack: [],
        });
      },

      /** Update selection live during a drag without pushing history yet. */
      setSelectionLive(nextSelection) {
        set({ selection: nextSelection });
      },

      /** Commit a selection drag from initialSelection to finalSelection as ONE history step. */
      commitSelection(initialSelection, finalSelection, label = 'Move selection') {
        const state = get();
        if (initialSelection === finalSelection) return;
        if (!initialSelection && !finalSelection) return;

        const entry = {
          patches: [],
          inversePatches: [],
          pixelBytes: 0,
          label,
          timestamp: Date.now(),
          selectionBefore: initialSelection,
          selectionAfter: finalSelection,
        };
        const undoStack = [...state._undoStack, entry];
        if (undoStack.length > MAX_HISTORY) {
          undoStack.splice(0, undoStack.length - MAX_HISTORY);
        }

        set({
          selection: finalSelection,
          _undoStack: undoStack,
          _redoStack: [],
        });
      },

      /**
       * Dispatch an action to mutate the document.
       * Patches are recorded automatically for undo / redo.
       */
      dispatch(action, label) {
        const state = get();
        const [nextDoc, patches, inversePatches] = produceWithPatches(
          state.document,
          (draft) => applyAction(draft, action),
        );

        if (patches.length === 0) return; // no-op

        const resolvedLabel = label || getActionLabel(action, state.document);
        let stepPixelBytes = action.byteSize || action.pixelBytes || 0;
        if (!stepPixelBytes && action.type === 'setLayerAsset' && activeAssetStore) {
          stepPixelBytes = activeAssetStore.getSize(action.assetId);
        }

        if (state._gestureActive) {
          // Accumulate into the running gesture
          set({
            document: nextDoc,
            _gestureLabel: state._gestureLabel || resolvedLabel,
            _gesturePatches: [...state._gesturePatches, ...patches],
            _gestureInversePatches: [
              ...inversePatches,
              ...state._gestureInversePatches,
            ],
            _gesturePixelBytes: Math.max(state._gesturePixelBytes, stepPixelBytes),
          });
        } else {
          // Normal single-step entry
          const entry = {
            patches,
            inversePatches,
            pixelBytes: stepPixelBytes,
            label: resolvedLabel,
            timestamp: Date.now(),
          };
          const undoStack = [...state._undoStack, entry];
          if (undoStack.length > MAX_HISTORY) {
            undoStack.splice(0, undoStack.length - MAX_HISTORY);
          }

          enforcePixelMemoryLimit(undoStack, state.snapshots);

          set({
            document: nextDoc,
            _undoStack: undoStack,
            _redoStack: [], // new action clears redo
          });
        }
      },

      /** Start coalescing dispatches into a single undo step (e.g. slider drag, arrow nudge). */
      beginGesture(label = null) {
        set({
          _gestureActive: true,
          _gestureLabel: label,
          _gesturePatches: [],
          _gestureInversePatches: [],
          _gesturePixelBytes: 0,
        });
      },

      /** Finish coalescing and commit the gesture as one undo entry. */
      endGesture() {
        const state = get();
        if (!state._gestureActive) return;

        if (state._gesturePatches.length > 0) {
          const entry = {
            patches: state._gesturePatches,
            inversePatches: state._gestureInversePatches,
            pixelBytes: state._gesturePixelBytes,
            label: state._gestureLabel || 'Edit',
            timestamp: Date.now(),
          };
          const undoStack = [...state._undoStack, entry];
          if (undoStack.length > MAX_HISTORY) {
            undoStack.splice(0, undoStack.length - MAX_HISTORY);
          }

          enforcePixelMemoryLimit(undoStack, state.snapshots);

          set({
            _gestureActive: false,
            _gestureLabel: null,
            _gesturePatches: [],
            _gestureInversePatches: [],
            _gesturePixelBytes: 0,
            _undoStack: undoStack,
            _redoStack: [],
          });
        } else {
          set({
            _gestureActive: false,
            _gestureLabel: null,
            _gesturePatches: [],
            _gestureInversePatches: [],
            _gesturePixelBytes: 0,
          });
        }
      },

      /** Undo the last action or gesture. */
      undo() {
        const state = get();
        if (state._undoStack.length === 0) return;
        const entry = state._undoStack[state._undoStack.length - 1];
        const nextDoc =
          entry.inversePatches && entry.inversePatches.length > 0
            ? applyPatches(state.document, entry.inversePatches)
            : state.document;
        const nextState = {
          document: nextDoc,
          _undoStack: state._undoStack.slice(0, -1),
          _redoStack: [...state._redoStack, entry],
        };
        if ('selectionBefore' in entry) {
          nextState.selection = entry.selectionBefore;
        }
        set(nextState);
      },

      /** Redo the last undone action or gesture. */
      redo() {
        const state = get();
        if (state._redoStack.length === 0) return;
        const entry = state._redoStack[state._redoStack.length - 1];
        const nextDoc =
          entry.patches && entry.patches.length > 0
            ? applyPatches(state.document, entry.patches)
            : state.document;
        const nextState = {
          document: nextDoc,
          _redoStack: state._redoStack.slice(0, -1),
          _undoStack: [...state._undoStack, entry],
        };
        if ('selectionAfter' in entry) {
          nextState.selection = entry.selectionAfter;
        }
        set(nextState);
      },

      /**
       * Jump directly to any step index in the combined timeline:
       * 0 = baseline before _undoStack[0]
       * 1.._undoStack.length = undo steps (current = _undoStack.length)
       * _undoStack.length + 1..total = redo steps
       */
      jumpToHistory(targetIndex) {
        const state = get();
        const total = state._undoStack.length + state._redoStack.length;
        const clamped = Math.max(0, Math.min(total, Math.round(targetIndex)));
        const currentIdx = state._undoStack.length;
        if (clamped === currentIdx) return;

        let doc = state.document;
        let sel = state.selection;
        const undoStack = [...state._undoStack];
        const redoStack = [...state._redoStack];

        if (clamped < currentIdx) {
          const steps = currentIdx - clamped;
          for (let i = 0; i < steps; i++) {
            const entry = undoStack.pop();
            if (!entry) break;
            if (entry.inversePatches && entry.inversePatches.length > 0) {
              doc = applyPatches(doc, entry.inversePatches);
            }
            if ('selectionBefore' in entry) {
              sel = entry.selectionBefore;
            }
            redoStack.push(entry);
          }
        } else {
          const steps = clamped - currentIdx;
          for (let i = 0; i < steps; i++) {
            const entry = redoStack.pop();
            if (!entry) break;
            if (entry.patches && entry.patches.length > 0) {
              doc = applyPatches(doc, entry.patches);
            }
            if ('selectionAfter' in entry) {
              sel = entry.selectionAfter;
            }
            undoStack.push(entry);
          }
        }

        set({
          document: doc,
          selection: sel,
          _undoStack: undoStack,
          _redoStack: redoStack,
        });
      },

      /**
       * Clear undo and redo history (keeps the current document intact)
       * and collect garbage assets no longer referenced.
       */
      clearHistory() {
        set({
          _undoStack: [],
          _redoStack: [],
          _gestureActive: false,
          _gestureLabel: null,
          _gesturePatches: [],
          _gestureInversePatches: [],
          _gesturePixelBytes: 0,
        });
        if (activeAssetStore) {
          activeAssetStore.collectGarbage(get());
        }
      },

      /**
       * Create a named state snapshot (up to 5) while respecting the pixel memory cap.
       */
      createSnapshot(name, extraOpts = {}) {
        const state = get();
        if (state.snapshots.length >= MAX_SNAPSHOTS) {
          return {
            ok: false,
            error: `Maximum of ${MAX_SNAPSHOTS} snapshots reached. Delete a snapshot first.`,
          };
        }

        const docCopy = serializeDocument(state.document);
        const selCopy = cloneSelection(state.selection);
        const label =
          typeof name === 'string' && name.trim()
            ? name.trim()
            : `Snapshot ${state.snapshots.length + 1}`;

        const snap = {
          id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: label,
          timestamp: Date.now(),
          document: docCopy,
          selection: selCopy,
          byteSize: Number(extraOpts.byteSize) || 0,
        };

        const nextSnapshots = [...state.snapshots, snap];
        const snapOnlyMem = computeSnapshotPixelMemory(nextSnapshots, activeAssetStore);
        if (snapOnlyMem > maxPixelMemoryBytes) {
          return {
            ok: false,
            error: 'Snapshot exceeds pixel history memory limit.',
          };
        }

        const undoStack = [...state._undoStack];
        enforcePixelMemoryLimit(undoStack, nextSnapshots);

        set({
          snapshots: nextSnapshots,
          _undoStack: undoStack,
        });
        return { ok: true, snapshot: snap };
      },

      /**
       * Restore a saved snapshot as a single undoable history step.
       */
      restoreSnapshot(snapshotId) {
        const state = get();
        const snap = state.snapshots.find((s) => s.id === snapshotId);
        if (!snap) return false;

        const targetDoc = serializeDocument(snap.document);
        const targetSel = cloneSelection(snap.selection);
        const [nextDoc, patches, inversePatches] = produceWithPatches(
          state.document,
          (draft) => applyAction(draft, { type: 'loadDocument', document: targetDoc }),
        );

        const entry = {
          patches,
          inversePatches,
          pixelBytes: 0,
          label: `Restore snapshot: ${snap.name}`,
          timestamp: Date.now(),
          selectionBefore: state.selection,
          selectionAfter: targetSel,
        };

        const undoStack = [...state._undoStack, entry];
        if (undoStack.length > MAX_HISTORY) {
          undoStack.splice(0, undoStack.length - MAX_HISTORY);
        }
        enforcePixelMemoryLimit(undoStack, state.snapshots);

        set({
          document: nextDoc,
          selection: targetSel,
          _undoStack: undoStack,
          _redoStack: [],
        });
        return true;
      },

      /** Delete a saved snapshot and run garbage collection. */
      deleteSnapshot(snapshotId) {
        set((s) => ({
          snapshots: s.snapshots.filter((snap) => snap.id !== snapshotId),
        }));
        if (activeAssetStore) {
          activeAssetStore.collectGarbage(get());
        }
      },

      /**
       * Commit a pixel edit on a layer.
       * Adds the new asset to AssetStore and dispatches setLayerAsset as ONE history step.
       */
      commitPixelEdit(layerId, blob, editOpts = {}) {
        if (!activeAssetStore) {
          throw new Error('AssetStore not attached to editor store');
        }
        return commitPixelEdit({ getState: get }, activeAssetStore, layerId, blob, editOpts);
      },
    };
  });
}

/**
 * Commit a pixel edit: commits a NEW asset in AssetStore and dispatches
 * setLayerAsset as ONE history step.
 *
 * @param {import('zustand').StoreApi} store
 * @param {import('../engine/assetStore.js').AssetStore} assetStore
 * @param {string} layerId
 * @param {Blob} blob
 * @param {object} [options]
 * @returns {{ assetId: string, objectUrl: string }}
 */
export function commitPixelEdit(store, assetStore, layerId, blob, options = {}) {
  const assetId =
    options.assetId ||
    `asset-pixel-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const objectUrl = assetStore.add(assetId, blob, options);
  const byteSize =
    options.byteSize ||
    blob?.size ||
    (options.bitmap ? (options.bitmap.width || 0) * (options.bitmap.height || 0) * 4 : 0);

  store.getState().dispatch({
    type: 'setLayerAsset',
    layerId,
    assetId,
    byteSize,
    label: options.label || 'Pixel edit',
  });

  return { assetId, objectUrl };
}

/**
 * Commit a mask pixel edit: commits a NEW asset in AssetStore and dispatches
 * setLayerMask as ONE history step (following the pixel history rule).
 */
export function commitMaskEdit(store, assetStore, layerId, blob, options = {}) {
  const layer = store.getState().document.layers.find((l) => l.id === layerId);
  if (!layer) return null;

  const assetId =
    options.assetId ||
    `asset-mask-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const objectUrl = assetStore.add(assetId, blob, options);
  const byteSize = options.byteSize || blob?.size || 0;

  const baseMask = layer.mask || {
    enabled: true,
    inverted: false,
    x: 0,
    y: 0,
    scaleX: 1,
    scaleY: 1,
  };

  store.getState().dispatch({
    type: 'setLayerMask',
    layerId,
    mask: {
      ...baseMask,
      ...(options.maskProps || {}),
      assetId,
    },
    byteSize,
    label: options.label || 'Edit mask',
  });

  return { assetId, objectUrl };
}
