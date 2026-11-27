import { computeMagicWandMask, computeColorRangeMask } from './magicWandEngine.js';

self.onmessage = (e) => {
  const {
    id,
    type,
    buffer,
    width,
    height,
    startX,
    startY,
    targetColor,
    tolerance,
    contiguous,
    antiAlias,
  } = e.data;

  try {
    const rgbaData = new Uint8ClampedArray(buffer);
    const mask =
      type === 'colorRange'
        ? computeColorRangeMask(rgbaData, width, height, targetColor, tolerance)
        : computeMagicWandMask(rgbaData, width, height, startX, startY, {
            tolerance,
            contiguous,
            antiAlias,
          });

    self.postMessage({ id, maskBuffer: mask.buffer }, [mask.buffer]);
  } catch (err) {
    self.postMessage({ id, error: err?.message || 'Magic wand worker error' });
  }
};
