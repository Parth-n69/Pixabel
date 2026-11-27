/**
 * @module magicWandClient.js
 * Promise-based client for running Magic Wand and Color Range in a Web Worker
 * with zero-copy Transferable buffers and graceful fallback when Worker is unavailable.
 */

import { computeMagicWandMask, computeColorRangeMask } from './magicWandEngine.js';

let _worker = null;
let _reqId = 0;
const _pending = new Map();

function getWorker() {
  if (typeof Worker === 'undefined') return null;
  if (_worker) return _worker;

  try {
    _worker = new Worker(new URL('./magicWand.worker.js', import.meta.url), {
      type: 'module',
    });
    _worker.onmessage = (e) => {
      const { id, maskBuffer, error } = e.data || {};
      const entry = _pending.get(id);
      if (!entry) return;
      _pending.delete(id);
      if (error) {
        entry.reject(new Error(error));
      } else {
        entry.resolve(new Uint8Array(maskBuffer));
      }
    };
    _worker.onerror = (err) => {
      for (const [, entry] of _pending) {
        entry.reject(err);
      }
      _pending.clear();
      _worker = null;
    };
    return _worker;
  } catch {
    return null;
  }
}

/**
 * Run Magic Wand scanline flood fill asynchronously in a Web Worker.
 *
 * @param {Uint8ClampedArray} rgbaData
 * @param {number} width
 * @param {number} height
 * @param {number} startX
 * @param {number} startY
 * @param {object} [options]
 * @returns {Promise<Uint8Array>}
 */
export function runMagicWandAsync(rgbaData, width, height, startX, startY, options = {}) {
  const worker = getWorker();
  if (!worker) {
    return Promise.resolve(
      computeMagicWandMask(rgbaData, width, height, startX, startY, options)
    );
  }

  const id = ++_reqId;
  // Copy buffer so the original remains usable on the main thread
  const copy = new Uint8ClampedArray(rgbaData);

  return new Promise((resolve, reject) => {
    _pending.set(id, { resolve, reject });
    worker.postMessage(
      {
        id,
        type: 'wand',
        buffer: copy.buffer,
        width,
        height,
        startX,
        startY,
        tolerance: options.tolerance ?? 32,
        contiguous: options.contiguous ?? true,
        antiAlias: options.antiAlias ?? true,
      },
      [copy.buffer]
    );
  });
}

/**
 * Run Color Range global selection asynchronously in a Web Worker.
 */
export function runColorRangeAsync(rgbaData, width, height, targetColor, tolerance = 32) {
  const worker = getWorker();
  if (!worker) {
    return Promise.resolve(
      computeColorRangeMask(rgbaData, width, height, targetColor, tolerance)
    );
  }

  const id = ++_reqId;
  const copy = new Uint8ClampedArray(rgbaData);

  return new Promise((resolve, reject) => {
    _pending.set(id, { resolve, reject });
    worker.postMessage(
      {
        id,
        type: 'colorRange',
        buffer: copy.buffer,
        width,
        height,
        targetColor,
        tolerance,
      },
      [copy.buffer]
    );
  });
}
