/**
 * @module maskEngine.js
 * Layer Mask and Clipping Mask compositing engine for Pixabel:
 * - Grayscale+alpha mask to destination-in alpha conversion
 * - Mask creation (Reveal all, Hide all, From selection) and inversion
 * - Pure-JS mask and clipping-mask compositing math (for unit tests & fallback)
 * - Identical offscreen compositing for both live Fabric canvas and PNG/JPEG/WebP export
 */

/**
 * Convert an RGBA buffer from a grayscale/alpha mask into a destination-in
 * alpha buffer (R=255, G=255, B=255, A=effectiveAlpha).
 *
 * White (255) reveals, Black (0) hides, and erased pixels (A=0) also hide.
 *
 * @param {Uint8ClampedArray|Uint8Array} maskRgba
 * @param {boolean} [inverted=false]
 * @returns {Uint8ClampedArray}
 */
export function computeMaskAlphaBuffer(maskRgba, inverted = false) {
  const out = new Uint8ClampedArray(maskRgba.length);
  for (let i = 0; i < maskRgba.length; i += 4) {
    const r = maskRgba[i];
    const g = maskRgba[i + 1];
    const b = maskRgba[i + 2];
    const a = maskRgba[i + 3];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const effective = Math.round((lum * a) / 255);
    const finalAlpha = inverted ? 255 - effective : effective;
    out[i] = 255;
    out[i + 1] = 255;
    out[i + 2] = 255;
    out[i + 3] = finalAlpha < 0 ? 0 : finalAlpha > 255 ? 255 : finalAlpha;
  }
  return out;
}

/**
 * Pure-JS destination-in mask compositing on RGBA pixel buffers.
 * Multiplies layer alpha by the mask's effective alpha.
 *
 * @param {Uint8ClampedArray} layerRgba - Modified in place
 * @param {Uint8ClampedArray} maskRgba - Same length as layerRgba
 * @param {boolean} [inverted=false]
 * @returns {Uint8ClampedArray}
 */
export function applyMaskAlphaToRgba(layerRgba, maskRgba, inverted = false) {
  const len = Math.min(layerRgba.length, maskRgba.length);
  for (let i = 0; i < len; i += 4) {
    const lum = 0.299 * maskRgba[i] + 0.587 * maskRgba[i + 1] + 0.114 * maskRgba[i + 2];
    const effective = Math.round((lum * maskRgba[i + 3]) / 255);
    const maskAlpha = inverted ? 255 - effective : effective;
    layerRgba[i + 3] = Math.round((layerRgba[i + 3] * maskAlpha) / 255);
  }
  return layerRgba;
}

/**
 * Pure-JS clipping mask compositing: clips `layerRgba` to `baseRgba` alpha
 * (equivalent to destination-in with the layer below).
 *
 * @param {Uint8ClampedArray} layerRgba - Modified in place
 * @param {Uint8ClampedArray} baseRgba - Same length as layerRgba
 * @returns {Uint8ClampedArray}
 */
export function applyClipToRgba(layerRgba, baseRgba) {
  const len = Math.min(layerRgba.length, baseRgba.length);
  for (let i = 0; i < len; i += 4) {
    layerRgba[i + 3] = Math.round((layerRgba[i + 3] * baseRgba[i + 3]) / 255);
  }
  return layerRgba;
}

/**
 * Create an artboard-sized mask canvas for 'reveal', 'hide', or 'selection'.
 *
 * @param {number} width
 * @param {number} height
 * @param {'reveal'|'hide'|'selection'} [mode='reveal']
 * @param {{ width: number, height: number, mask: Uint8Array }|null} [selection=null]
 * @returns {HTMLCanvasElement}
 */
export function createMaskCanvas(width, height, mode = 'reveal', selection = null) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  if (mode === 'selection' && selection && selection.mask) {
    const imgData = ctx.createImageData(w, h);
    const data = imgData.data;
    const sw = selection.width;
    const sh = selection.height;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const v = x < sw && y < sh ? selection.mask[y * sw + x] : 0;
        const idx = (y * w + x) * 4;
        data[idx] = v;
        data[idx + 1] = v;
        data[idx + 2] = v;
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(imgData, 0, 0);
    return canvas;
  }

  ctx.fillStyle = mode === 'hide' ? '#000000' : '#ffffff';
  ctx.fillRect(0, 0, w, h);
  return canvas;
}

/**
 * Invert a mask canvas in place (white <-> black).
 */
export function invertMaskCanvas(maskCanvas) {
  if (!maskCanvas) return maskCanvas;
  const w = maskCanvas.width;
  const h = maskCanvas.height;
  const ctx = maskCanvas.getContext('2d');
  if (!ctx) return maskCanvas;

  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    const effective = Math.round((lum * d[i + 3]) / 255);
    const inv = 255 - effective;
    d[i] = inv;
    d[i + 1] = inv;
    d[i + 2] = inv;
    d[i + 3] = 255;
  }
  ctx.putImageData(imgData, 0, 0);
  return maskCanvas;
}

/**
 * Build an artboard-sized alpha mask canvas ready for `destination-in`.
 *
 * @param {HTMLCanvasElement|HTMLImageElement} maskSource
 * @param {object} maskMeta - { x, y, scaleX, scaleY, inverted }
 * @param {number} docWidth
 * @param {number} docHeight
 * @returns {HTMLCanvasElement}
 */
export function buildAlphaMaskCanvas(maskSource, maskMeta, docWidth, docHeight) {
  const w = Math.max(1, Math.round(docWidth));
  const h = Math.max(1, Math.round(docHeight));
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d');
  if (!ctx || !maskSource) return out;

  // Areas outside a shifted mask default to black (hidden)
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.translate(maskMeta?.x || 0, maskMeta?.y || 0);
  ctx.scale(maskMeta?.scaleX ?? 1, maskMeta?.scaleY ?? 1);
  ctx.drawImage(maskSource, 0, 0);
  ctx.restore();

  const imgData = ctx.getImageData(0, 0, w, h);
  const alphaBuf = computeMaskAlphaBuffer(imgData.data, Boolean(maskMeta?.inverted));
  imgData.data.set(alphaBuf);
  ctx.putImageData(imgData, 0, 0);
  return out;
}

/**
 * Build a semi-transparent red rubylith overlay canvas for Backslash (\) mask preview.
 */
export function buildRedOverlayCanvas(maskSource, maskMeta, docWidth, docHeight) {
  const w = Math.max(1, Math.round(docWidth));
  const h = Math.max(1, Math.round(docHeight));
  const alphaCanvas = buildAlphaMaskCanvas(maskSource, maskMeta, w, h);
  const ctx = alphaCanvas.getContext('2d');
  if (!ctx) return alphaCanvas;

  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    const hiddenFactor = 255 - d[i + 3];
    d[i] = 220;
    d[i + 1] = 38;
    d[i + 2] = 38;
    d[i + 3] = Math.round(hiddenFactor * 0.55);
  }
  ctx.putImageData(imgData, 0, 0);
  return alphaCanvas;
}

/**
 * Load a mask asset image from AssetStore.
 */
export function loadMaskImage(assetStore, assetId) {
  if (!assetStore || !assetId) return Promise.resolve(null);
  const url = assetStore.getUrl(assetId);
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/**
 * Convert an HTMLCanvasElement to a PNG Blob.
 */
export function canvasToPngBlob(canvas) {
  return new Promise((resolve) => {
    if (!canvas || typeof canvas.toBlob !== 'function') {
      resolve(null);
      return;
    }
    canvas.toBlob((blob) => resolve(blob), 'image/png');
  });
}
