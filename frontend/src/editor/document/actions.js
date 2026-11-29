/** @module Action reducers for the Pixabel document model */

import { current } from 'immer';
import { createDefaultLayer, createLayerId, DEFAULT_ADJUSTMENTS, migrate } from './schema.js';

/**
 * Apply an action to an immer draft of the document.
 * Called inside produceWithPatches — must only mutate `draft`.
 */
export function applyAction(draft, action) {
  switch (action.type) {
    case 'addLayer': {
      const layer = createDefaultLayer(action.payload);
      if (layer.type === 'text' && (!action.payload || action.payload.name === undefined)) {
        layer.name = layer.text || 'Text';
      }
      const index = action.index ?? draft.layers.length;
      draft.layers.splice(index, 0, layer);
      break;
    }

    case 'deleteLayer': {
      const idx = requireLayerIndex(draft, action.layerId);
      draft.layers.splice(idx, 1);
      break;
    }

    case 'duplicateLayer': {
      const idx = requireLayerIndex(draft, action.layerId);
      const plain = JSON.parse(JSON.stringify(current(draft.layers[idx])));
      plain.id = createLayerId();
      plain.name = `${plain.name} copy`;
      draft.layers.splice(idx + 1, 0, plain);
      break;
    }

    case 'reorderLayer': {
      const fromIdx = requireLayerIndex(draft, action.layerId);
      const toIdx = clamp(action.toIndex, 0, draft.layers.length - 1);
      if (fromIdx === toIdx) break;
      const [layer] = draft.layers.splice(fromIdx, 1);
      draft.layers.splice(toIdx, 0, layer);
      break;
    }

    case 'renameLayer': {
      const layer = requireLayer(draft, action.layerId);
      layer.name = action.name;
      break;
    }

    case 'setVisible': {
      const layer = requireLayer(draft, action.layerId);
      layer.visible = action.visible;
      break;
    }

    case 'setLocked': {
      const layer = requireLayer(draft, action.layerId);
      layer.locked = action.locked;
      break;
    }

    case 'setOpacity': {
      const layer = requireLayer(draft, action.layerId);
      layer.opacity = clamp(action.opacity, 0, 1);
      break;
    }

    case 'setBlendMode': {
      const layer = requireLayer(draft, action.layerId);
      layer.blendMode = action.blendMode;
      break;
    }

    case 'setLayerAsset': {
      const layer = requireLayer(draft, action.layerId);
      layer.assetId = action.assetId;
      break;
    }

    case 'setLayerMask': {
      const layer = requireLayer(draft, action.layerId);
      layer.mask = action.mask
        ? {
            assetId: action.mask.assetId ?? null,
            enabled: action.mask.enabled ?? true,
            inverted: Boolean(action.mask.inverted),
            x: action.mask.x ?? 0,
            y: action.mask.y ?? 0,
            scaleX: action.mask.scaleX ?? 1,
            scaleY: action.mask.scaleY ?? 1,
          }
        : null;
      break;
    }

    case 'applyLayerMask': {
      const layer = requireLayer(draft, action.layerId);
      if (layer.type !== 'paint') {
        layer.type = 'image';
      }
      layer.assetId = action.assetId;
      layer.mask = null;
      if (action.x !== undefined) layer.x = action.x;
      if (action.y !== undefined) layer.y = action.y;
      if (action.width !== undefined) layer.width = action.width;
      if (action.height !== undefined) layer.height = action.height;
      layer.scaleX = action.scaleX ?? 1;
      layer.scaleY = action.scaleY ?? 1;
      layer.rotation = action.rotation ?? 0;
      layer.flipX = Boolean(action.flipX);
      layer.flipY = Boolean(action.flipY);
      break;
    }

    case 'setClipToBelow': {
      const layer = requireLayer(draft, action.layerId);
      layer.clipToBelow = Boolean(action.clipToBelow);
      break;
    }

    case 'updateLayer': {
      const layer = requireLayer(draft, action.layerId);
      const props = action.properties || action.payload || {};
      Object.assign(layer, props);
      if (layer.type === 'text' && props.text !== undefined && props.name === undefined) {
        layer.name = props.text.trim() || 'Text';
      }
      if (layer.type === 'shape' && (props.shape || props.shapeKind)) {
        const kind = props.shape || props.shapeKind;
        layer.shape = kind;
        layer.shapeKind = kind;
      }
      break;
    }

    case 'transformLayer': {
      const layer = requireLayer(draft, action.layerId);
      if (action.x !== undefined) layer.x = action.x;
      if (action.y !== undefined) layer.y = action.y;
      if (action.scaleX !== undefined) layer.scaleX = action.scaleX;
      if (action.scaleY !== undefined) layer.scaleY = action.scaleY;
      if (action.rotation !== undefined) layer.rotation = action.rotation;
      break;
    }

    case 'flipLayer': {
      const layer = requireLayer(draft, action.layerId);
      if (action.axis === 'x') layer.flipX = !layer.flipX;
      else if (action.axis === 'y') layer.flipY = !layer.flipY;
      break;
    }

    case 'rotateLayer90': {
      const layer = requireLayer(draft, action.layerId);
      const delta = action.direction === 'cw' ? 90 : -90;
      layer.rotation = ((layer.rotation + delta) % 360 + 360) % 360;
      break;
    }

    case 'setAdjustments': {
      const layer = requireLayer(draft, action.layerId);
      Object.assign(layer.adjustments, action.adjustments);
      break;
    }

    case 'resetAdjustments': {
      const layer = requireLayer(draft, action.layerId);
      layer.adjustments = { ...DEFAULT_ADJUSTMENTS };
      break;
    }

    case 'resetAllAdjustments': {
      for (const layer of draft.layers) {
        layer.adjustments = { ...DEFAULT_ADJUSTMENTS };
      }
      break;
    }

    case 'mergeDown': {
      const idx = requireLayerIndex(draft, action.layerId);
      if (idx === 0) throw new Error('Cannot merge down: no layer below');
      const upper = draft.layers[idx];
      const lower = draft.layers[idx - 1];
      lower.name = `${lower.name} + ${upper.name}`;
      lower.assetId = action.assetId || `merged-${createLayerId()}`;
      lower.opacity = 1;
      lower.blendMode = 'normal';
      draft.layers.splice(idx, 1);
      break;
    }

    case 'flatten': {
      if (draft.layers.length === 0) break;
      const flat = createDefaultLayer({
        name: 'Flattened',
        assetId: action.assetId || `flattened-${createLayerId()}`,
      });
      draft.layers.length = 0;
      draft.layers.push(flat);
      break;
    }

    case 'setDocumentSize': {
      const MAX_DIM = 4096;
      let w = action.width;
      let h = action.height;
      if (w > MAX_DIM || h > MAX_DIM) {
        const ratio = MAX_DIM / Math.max(w, h);
        w = Math.round(w * ratio);
        h = Math.round(h * ratio);
      }
      if (w > 0) draft.width = w;
      if (h > 0) draft.height = h;
      break;
    }

    case 'applyCrop':
    case 'cropDocument': {
      const cropX = Math.round(action.x || 0);
      const cropY = Math.round(action.y || 0);
      let w = Math.round(action.width);
      let h = Math.round(action.height);
      const MAX_DIM = 4096;
      if (w > MAX_DIM || h > MAX_DIM) {
        const ratio = MAX_DIM / Math.max(w, h);
        w = Math.round(w * ratio);
        h = Math.round(h * ratio);
      }
      if (w <= 0 || h <= 0) break;

      draft.width = w;
      draft.height = h;

      // Non-destructive: offset layer coordinates so crop box origin becomes artboard (0,0)
      for (const layer of draft.layers) {
        layer.x = Math.round(layer.x - cropX);
        layer.y = Math.round(layer.y - cropY);
        if (layer.mask) {
          layer.mask.x = Math.round((layer.mask.x || 0) - cropX);
          layer.mask.y = Math.round((layer.mask.y || 0) - cropY);
        }
      }
      break;
    }

    case 'resizeImage':
    case 'scaleDocument': {
      let newW = Math.round(action.width);
      let newH = Math.round(action.height);
      const MAX_DIM = 4096;
      if (newW > MAX_DIM || newH > MAX_DIM) {
        const ratio = MAX_DIM / Math.max(newW, newH);
        newW = Math.round(newW * ratio);
        newH = Math.round(newH * ratio);
      }
      if (newW <= 0 || newH <= 0) break;

      const oldW = draft.width || 1;
      const oldH = draft.height || 1;
      const scaleX = newW / oldW;
      const scaleY = newH / oldH;

      draft.width = newW;
      draft.height = newH;

      // Scale positions and sizes of all layers proportionally
      for (const layer of draft.layers) {
        layer.x = Math.round(layer.x * scaleX);
        layer.y = Math.round(layer.y * scaleY);
        layer.scaleX = (layer.scaleX ?? 1) * scaleX;
        layer.scaleY = (layer.scaleY ?? 1) * scaleY;
        if (layer.mask) {
          layer.mask.x = Math.round((layer.mask.x || 0) * scaleX);
          layer.mask.y = Math.round((layer.mask.y || 0) * scaleY);
          layer.mask.scaleX = (layer.mask.scaleX ?? 1) * scaleX;
          layer.mask.scaleY = (layer.mask.scaleY ?? 1) * scaleY;
        }
      }
      break;
    }

    case 'resizeCanvas':
    case 'resizeDocumentWithAnchor': {
      let newW = Math.round(action.width);
      let newH = Math.round(action.height);
      const MAX_DIM = 4096;
      if (newW > MAX_DIM || newH > MAX_DIM) {
        const ratio = MAX_DIM / Math.max(newW, newH);
        newW = Math.round(newW * ratio);
        newH = Math.round(newH * ratio);
      }
      if (newW <= 0 || newH <= 0) break;

      const oldW = draft.width || 1;
      const oldH = draft.height || 1;
      const dx = newW - oldW;
      const dy = newH - oldH;

      const anchor = action.anchor || 'middle-center';
      let hAnchor = 'center';
      if (anchor.includes('left')) hAnchor = 'left';
      else if (anchor.includes('right')) hAnchor = 'right';

      let vAnchor = 'center';
      if (anchor.includes('top')) vAnchor = 'top';
      else if (anchor.includes('bottom')) vAnchor = 'bottom';

      let offsetX = 0;
      if (hAnchor === 'center') offsetX = Math.round(dx / 2);
      else if (hAnchor === 'right') offsetX = dx;

      let offsetY = 0;
      if (vAnchor === 'center') offsetY = Math.round(dy / 2);
      else if (vAnchor === 'bottom') offsetY = dy;

      draft.width = newW;
      draft.height = newH;

      for (const layer of draft.layers) {
        layer.x = Math.round(layer.x + offsetX);
        layer.y = Math.round(layer.y + offsetY);
        if (layer.mask) {
          layer.mask.x = Math.round((layer.mask.x || 0) + offsetX);
          layer.mask.y = Math.round((layer.mask.y || 0) + offsetY);
        }
      }
      break;
    }

    case 'resetDocumentSize': {
      let w = Math.round(action.width || 1920);
      let h = Math.round(action.height || 1080);
      const MAX_DIM = 4096;
      if (w > MAX_DIM || h > MAX_DIM) {
        const ratio = MAX_DIM / Math.max(w, h);
        w = Math.round(w * ratio);
        h = Math.round(h * ratio);
      }
      draft.width = w;
      draft.height = h;

      if (Array.isArray(action.layers)) {
        const posMap = new Map(action.layers.map((l) => [l.id, l]));
        for (const layer of draft.layers) {
          const orig = posMap.get(layer.id);
          if (orig) {
            layer.x = orig.x;
            layer.y = orig.y;
            layer.scaleX = orig.scaleX;
            layer.scaleY = orig.scaleY;
            layer.rotation = orig.rotation;
          }
        }
      }
      break;
    }

    case 'loadDocument': {
      if (action.document) {
        const doc = migrate(action.document);
        draft.id = doc.id;
        draft.schemaVersion = doc.schemaVersion;
        draft.width = doc.width;
        draft.height = doc.height;
        draft.background = doc.background;
        draft.layers = doc.layers.map((l) => ({ ...l }));
      }
      break;
    }

    default:
      throw new Error(`Unknown action type: ${action.type}`);
  }
}

// ── Helpers ──────────────────────────────────────────────────────────

function requireLayerIndex(draft, layerId) {
  const idx = draft.layers.findIndex((l) => l.id === layerId);
  if (idx === -1) throw new Error(`Layer not found: ${layerId}`);
  return idx;
}

function requireLayer(draft, layerId) {
  return draft.layers[requireLayerIndex(draft, layerId)];
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
