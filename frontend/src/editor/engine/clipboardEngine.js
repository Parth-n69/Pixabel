/**
 * @module clipboardEngine.js
 * Unified internal + system clipboard manager for Pixabel editor.
 * - Ctrl+C / Ctrl+X: copy/cut layer JSON + referenced asset blobs, or selection pixels.
 * - Writes PNG to system clipboard via ClipboardItem when copying pixels.
 * - Ctrl+V: pastes as a new layer (+20px offset).
 * - Ctrl+Shift+V: pastes in place (0px offset).
 */

import { createDefaultLayer, createLayerId, getDescendantIds } from '../document/schema.js';
import { serializeDocument } from '../document/serialize.js';

let _clipboard = null;
let _seq = 0;

export function getInternalClipboard() {
  return _clipboard;
}

export function clearInternalClipboard() {
  _clipboard = null;
}

/**
 * Copy layer(s) and all descendant layers (if groups) plus their AssetStore blobs.
 */
export function copyLayersToClipboard({ store, assetStore, layerIds }) {
  if (!store) return null;
  const doc = store.getState().document;
  const targetIds = Array.isArray(layerIds) ? layerIds.filter(Boolean) : [];
  if (targetIds.length === 0) return null;

  const includeIds = new Set(targetIds);
  for (const id of targetIds) {
    const layer = doc.layers.find((l) => l.id === id);
    if (layer?.type === 'group') {
      for (const d of getDescendantIds(doc.layers, layer.id)) {
        includeIds.add(d);
      }
    }
  }

  // Keep original bottom-to-top stacking order
  const orderedLayers = doc.layers.filter((l) => includeIds.has(l.id));
  if (orderedLayers.length === 0) return null;

  const topSelectedRoots = new Set(targetIds);
  const clonedLayers = serializeDocument(orderedLayers).map((l) => {
    // If copied root had a parent outside the copied subset, detach parentId
    if (topSelectedRoots.has(l.id) && l.parentId && !includeIds.has(l.parentId)) {
      l.parentId = null;
    }
    return l;
  });

  const blobs = new Map();
  if (assetStore) {
    for (const l of clonedLayers) {
      if (l.assetId) {
        const b = assetStore.getBlob(l.assetId);
        if (b) blobs.set(l.assetId, b);
      }
      if (l.mask?.assetId) {
        const mb = assetStore.getBlob(l.mask.assetId);
        if (mb) blobs.set(l.mask.assetId, mb);
      }
    }
  }

  _seq += 1;
  _clipboard = {
    kind: 'layers',
    seq: _seq,
    layers: clonedLayers,
    blobs,
    writtenPngSize: null,
    copiedAt: Date.now(),
  };

  return _clipboard;
}

/**
 * Copy extracted selection pixels to internal clipboard and write PNG to system clipboard.
 */
export async function copyPixelsToClipboard({
  blob,
  bounds,
  layerName = 'Selection',
  clipboardApi = typeof navigator !== 'undefined' ? navigator.clipboard : null,
}) {
  if (!blob || !bounds) return null;

  const assetId = `clip-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const layer = createDefaultLayer({
    type: 'image',
    name: `${layerName} (Copy)`,
    assetId,
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
  });

  const blobs = new Map([[assetId, blob]]);
  _seq += 1;
  _clipboard = {
    kind: 'pixels',
    seq: _seq,
    layers: [layer],
    blobs,
    writtenPngSize: blob.size || null,
    copiedAt: Date.now(),
  };

  // Write PNG to system clipboard when supported
  if (
    clipboardApi &&
    typeof clipboardApi.write === 'function' &&
    typeof ClipboardItem !== 'undefined'
  ) {
    try {
      await clipboardApi.write([new ClipboardItem({ 'image/png': blob })]);
    } catch {
      // Clipboard write permission may be unavailable in headless or unfocused context
    }
  }

  return _clipboard;
}

/**
 * Paste layers/pixels from internal clipboard into the document store as ONE history step.
 * Ensures all referenced blobs exist in assetStore and remaps layer/group IDs cleanly.
 */
export function pasteFromInternalClipboard({ store, assetStore, inPlace = false }) {
  if (!store || !_clipboard || !_clipboard.layers?.length) return [];

  // Restore any blobs referenced by clipboard layers into assetStore (immutable by assetId)
  if (assetStore && _clipboard.blobs) {
    for (const [assetId, blob] of _clipboard.blobs.entries()) {
      if (!assetStore.has(assetId) && blob) {
        assetStore.add(assetId, blob);
      }
    }
  }

  const state = store.getState();
  const doc = state.document;
  const offset = inPlace ? 0 : 20;

  const idMap = new Map();
  for (const l of _clipboard.layers) {
    idMap.set(l.id, createLayerId());
  }

  const pastedLayers = serializeDocument(_clipboard.layers).map((l) => {
    const newId = idMap.get(l.id);
    const nextParentId = l.parentId && idMap.has(l.parentId) ? idMap.get(l.parentId) : null;
    const isRoot = !nextParentId;
    const baseName = l.name || 'Layer';
    return createDefaultLayer({
      ...l,
      id: newId,
      name: isRoot && !baseName.endsWith('(Copy)') ? `${baseName} copy` : baseName,
      parentId: nextParentId,
      x: (l.x || 0) + offset,
      y: (l.y || 0) + offset,
      mask: l.mask
        ? {
            ...l.mask,
            x: (l.mask.x || 0) + offset,
            y: (l.mask.y || 0) + offset,
          }
        : null,
    });
  });

  // Insert right above currently selected layer (or at top)
  const selIdx = state.selectedLayerId
    ? doc.layers.findIndex((l) => l.id === state.selectedLayerId)
    : -1;
  const insertIdx = selIdx !== -1 ? selIdx + 1 : doc.layers.length;
  const label = inPlace ? 'Paste in place' : 'Paste';

  state.beginGesture(label);
  try {
    for (let i = 0; i < pastedLayers.length; i++) {
      state.dispatch(
        {
          type: 'addLayer',
          payload: pastedLayers[i],
          index: insertIdx + i,
        },
        label,
      );
    }
  } finally {
    state.endGesture();
  }

  const lastPasted = pastedLayers[pastedLayers.length - 1];
  if (lastPasted) {
    state.setSelectedLayerId(lastPasted.id);
  }

  return pastedLayers;
}
