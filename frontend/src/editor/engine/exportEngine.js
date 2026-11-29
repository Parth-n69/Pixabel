/**
 * exportEngine — renders the Pixabel document model to offscreen canvas
 * for image export (PNG, JPEG, WebP) and saving to the Gallery.
 *
 * Rules:
 * - Only visible layers are exported
 * - No selection handles or editor UI artifacts
 * - Scale 1x / 2x capped at 4096px on the longest side
 * - JPEG uses custom/document background color (since JPEG lacks alpha)
 * - PNG and WebP preserve transparency (unless doc background is explicitly set)
 * - Quality parameter for JPEG and WebP
 */
import { drawLayerToCtx } from './imageLoader.js';
import { loadDocumentFonts } from './fonts.js';
import { Storage } from '../../lib/storage.js';
import { buildAlphaMaskCanvas, loadMaskImage } from './maskEngine.js';

const MAX_EXPORT_DIMENSION = 4096;

/**
 * Compute output dimensions for a given document and requested scale,
 * strictly enforcing the 4096px longest side limit.
 *
 * @param {{ width: number, height: number }} doc
 * @param {number} requestedScale
 * @returns {{ width: number, height: number, effectiveScale: number, wasCapped: boolean }}
 */
export function computeOutputDimensions(doc, requestedScale = 1) {
  const baseW = Math.max(1, doc.width || 1024);
  const baseH = Math.max(1, doc.height || 1024);
  let w = Math.round(baseW * requestedScale);
  let h = Math.round(baseH * requestedScale);
  const longest = Math.max(w, h);

  let effectiveScale = requestedScale;
  let wasCapped = false;

  if (longest > MAX_EXPORT_DIMENSION) {
    const ratio = MAX_EXPORT_DIMENSION / longest;
    w = Math.round(w * ratio);
    h = Math.round(h * ratio);
    effectiveScale = w / baseW;
    wasCapped = true;
  }

  return {
    width: w,
    height: h,
    effectiveScale,
    wasCapped,
  };
}

/**
 * Render all visible layers in document order to an offscreen HTMLCanvasElement.
 *
 * @param {object} doc
 * @param {import('./assetStore.js').AssetStore} assetStore
 * @param {object} [options]
 * @param {number} [options.scale=1]
 * @param {'png'|'jpeg'|'webp'} [options.format='png']
 * @param {string} [options.jpegBackground='#ffffff']
 * @returns {Promise<{ canvas: HTMLCanvasElement, width: number, height: number, effectiveScale: number }>}
 */
export async function renderDocumentToCanvas(doc, assetStore, options = {}) {
  const scale = options.scale ?? 1;
  const format = (options.format || 'png').toLowerCase();
  const jpegBg = options.jpegBackground || '#ffffff';

  const { width, height, effectiveScale } = computeOutputDimensions(doc, scale);

  // Fonts must be loaded before drawing and before export so exports use the right font
  await loadDocumentFonts(doc);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  // Background rendering
  if (format === 'jpeg' || format === 'jpg') {
    // JPEG has no transparency: fill background
    ctx.fillStyle = jpegBg;
    ctx.fillRect(0, 0, width, height);
  } else if (doc.background && doc.background !== 'transparent') {
    // PNG / WebP: only fill if document has an explicit background color
    ctx.fillStyle = doc.background;
    ctx.fillRect(0, 0, width, height);
  } else {
    // Keep transparent
    ctx.clearRect(0, 0, width, height);
  }

  ctx.save();
  ctx.scale(effectiveScale, effectiveScale);

  const docW = Math.max(1, doc.width || 1024);
  const docH = Math.max(1, doc.height || 1024);
  await renderLayerSubtreeToCtx(ctx, doc.layers, null, docW, docH, assetStore);

  ctx.restore();

  return { canvas, width, height, effectiveScale };
}

/**
 * Recursively render visible layers sharing `parentId` (bottom-to-top)
 * with isolated groups, layer masks, and clipping masks.
 */
export async function renderLayerSubtreeToCtx(
  ctx,
  layers,
  parentId,
  docWidth,
  docHeight,
  assetStore
) {
  const siblings = layers.filter(
    (l) => l.visible && (parentId ? l.parentId === parentId : !l.parentId)
  );
  let currentClipBaseCanvas = null;

  for (let i = 0; i < siblings.length; i++) {
    const layer = siblings[i];
    const hasActiveMask = Boolean(layer.mask && layer.mask.enabled && layer.mask.assetId);
    const isClipped = Boolean(layer.clipToBelow && currentClipBaseCanvas);
    const isClipBase =
      !layer.clipToBelow &&
      i + 1 < siblings.length &&
      siblings[i + 1].clipToBelow;

    if (layer.type === 'group') {
      const groupOff = document.createElement('canvas');
      groupOff.width = docWidth;
      groupOff.height = docHeight;
      const groupCtx = groupOff.getContext('2d');
      if (groupCtx) {
        await renderLayerSubtreeToCtx(
          groupCtx,
          layers,
          layer.id,
          docWidth,
          docHeight,
          assetStore
        );

        if (hasActiveMask) {
          const maskImg = await loadMaskImage(assetStore, layer.mask.assetId);
          if (maskImg) {
            const alphaCanvas = buildAlphaMaskCanvas(
              maskImg,
              layer.mask,
              docWidth,
              docHeight
            );
            groupCtx.save();
            groupCtx.globalCompositeOperation = 'destination-in';
            groupCtx.drawImage(alphaCanvas, 0, 0);
            groupCtx.restore();
          }
        }

        if (isClipped && currentClipBaseCanvas) {
          groupCtx.save();
          groupCtx.globalCompositeOperation = 'destination-in';
          groupCtx.drawImage(currentClipBaseCanvas, 0, 0);
          groupCtx.restore();
        }
      }

      if (!layer.clipToBelow) {
        currentClipBaseCanvas = isClipBase ? groupOff : null;
      }

      ctx.save();
      ctx.globalAlpha = layer.opacity ?? 1;
      ctx.globalCompositeOperation =
        layer.blendMode === 'normal' || !layer.blendMode ? 'source-over' : layer.blendMode;
      ctx.drawImage(groupOff, 0, 0);
      ctx.restore();
      continue;
    }

    if (!hasActiveMask && !isClipped && !isClipBase) {
      await drawLayerToCtx(ctx, layer, assetStore);
      if (!layer.clipToBelow) currentClipBaseCanvas = null;
      continue;
    }

    const off = document.createElement('canvas');
    off.width = docWidth;
    off.height = docHeight;
    const offCtx = off.getContext('2d');
    if (!offCtx) continue;

    await drawLayerToCtx(
      offCtx,
      { ...layer, opacity: 1, blendMode: 'normal' },
      assetStore
    );

    if (hasActiveMask) {
      const maskImg = await loadMaskImage(assetStore, layer.mask.assetId);
      if (maskImg) {
        const alphaCanvas = buildAlphaMaskCanvas(maskImg, layer.mask, off.width, off.height);
        offCtx.save();
        offCtx.globalCompositeOperation = 'destination-in';
        offCtx.drawImage(alphaCanvas, 0, 0);
        offCtx.restore();
      }
    }

    if (isClipped && currentClipBaseCanvas) {
      offCtx.save();
      offCtx.globalCompositeOperation = 'destination-in';
      offCtx.drawImage(currentClipBaseCanvas, 0, 0);
      offCtx.restore();
    }

    if (!layer.clipToBelow) {
      currentClipBaseCanvas = isClipBase ? off : null;
    }

    ctx.save();
    ctx.globalAlpha = layer.opacity ?? 1;
    ctx.globalCompositeOperation =
      layer.blendMode === 'normal' || !layer.blendMode ? 'source-over' : layer.blendMode;
    ctx.drawImage(off, 0, 0);
    ctx.restore();
  }
}

/**
 * Render a single group (including its mask, opacity, blendMode, and descendants)
 * into a PNG Blob for Merge Group (Ctrl+E).
 */
export async function renderGroupToBlob(doc, groupId, assetStore) {
  const group = doc.layers.find((l) => l.id === groupId && l.type === 'group');
  if (!group) return null;

  await loadDocumentFonts(doc);
  const w = Math.max(1, doc.width || 1024);
  const h = Math.max(1, doc.height || 1024);

  const groupOff = document.createElement('canvas');
  groupOff.width = w;
  groupOff.height = h;
  const groupCtx = groupOff.getContext('2d');
  if (!groupCtx) return null;

  await renderLayerSubtreeToCtx(groupCtx, doc.layers, group.id, w, h, assetStore);

  if (group.mask?.enabled && group.mask.assetId) {
    const maskImg = await loadMaskImage(assetStore, group.mask.assetId);
    if (maskImg) {
      const alphaCanvas = buildAlphaMaskCanvas(maskImg, group.mask, w, h);
      groupCtx.save();
      groupCtx.globalCompositeOperation = 'destination-in';
      groupCtx.drawImage(alphaCanvas, 0, 0);
      groupCtx.restore();
    }
  }

  const finalCanvas = document.createElement('canvas');
  finalCanvas.width = w;
  finalCanvas.height = h;
  const finalCtx = finalCanvas.getContext('2d');
  if (!finalCtx) return null;

  finalCtx.globalAlpha = group.opacity ?? 1;
  finalCtx.drawImage(groupOff, 0, 0);

  return new Promise((resolve) => {
    finalCanvas.toBlob((blob) => resolve(blob), 'image/png');
  });
}

/**
 * Render document to Blob.
 *
 * @param {object} doc
 * @param {import('./assetStore.js').AssetStore} assetStore
 * @param {object} [options]
 * @param {'png'|'jpeg'|'webp'} [options.format='png']
 * @param {number} [options.quality=0.92]
 * @param {number} [options.scale=1]
 * @param {string} [options.jpegBackground='#ffffff']
 * @returns {Promise<{ blob: Blob, width: number, height: number }>}
 */
export async function renderDocumentToBlob(doc, assetStore, options = {}) {
  const { canvas, width, height } = await renderDocumentToCanvas(doc, assetStore, options);
  const format = (options.format || 'png').toLowerCase();
  const mimeType = format === 'jpeg' || format === 'jpg'
    ? 'image/jpeg'
    : format === 'webp'
    ? 'image/webp'
    : 'image/png';

  const quality = options.quality ?? 0.92;

  const blob = await new Promise((resolve) => {
    canvas.toBlob(resolve, mimeType, quality);
  });

  return { blob, width, height };
}

/**
 * Render document to Base64 data URL.
 */
export async function renderDocumentToDataUrl(doc, assetStore, options = {}) {
  const { canvas, width, height } = await renderDocumentToCanvas(doc, assetStore, options);
  const format = (options.format || 'png').toLowerCase();
  const mimeType = format === 'jpeg' || format === 'jpg'
    ? 'image/jpeg'
    : format === 'webp'
    ? 'image/webp'
    : 'image/png';

  const quality = options.quality ?? 0.92;
  const dataUrl = canvas.toDataURL(mimeType, quality);

  return { dataUrl, width, height };
}

/**
 * Trigger client-side browser download for a Blob.
 *
 * @param {Blob} blob
 * @param {string} filename
 */
export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Save the flattened document directly into Pixabel's gallery history.
 *
 * @param {object} doc
 * @param {import('./assetStore.js').AssetStore} assetStore
 * @param {object} [options]
 * @param {string} [options.title]
 * @param {number} [options.scale=1]
 * @returns {Promise<object>} The stored generation record
 */
export async function saveDocumentToGallery(doc, assetStore, options = {}) {
  const { dataUrl, width, height } = await renderDocumentToDataUrl(doc, assetStore, {
    scale: options.scale || 1,
    format: options.format || 'png',
    jpegBackground: options.jpegBackground || '#ffffff',
  });

  const entry = await Storage.saveGeneration({
    image: dataUrl,
    prompt: options.title || doc.name || 'Pixabel Artwork',
    width,
    height,
    type: 'edit',
  });

  return entry;
}
