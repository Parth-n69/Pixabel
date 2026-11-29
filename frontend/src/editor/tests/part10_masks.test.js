import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createEditorStore, commitMaskEdit } from '../document/store.js';
import { createDefaultDocument, createDefaultLayer } from '../document/schema.js';
import { AssetStore } from '../engine/assetStore.js';
import {
  computeMaskAlphaBuffer,
  applyMaskAlphaToRgba,
  applyClipToRgba,
} from '../engine/maskEngine.js';

describe('Part 10: Layer Masks and Clipping Masks', () => {
  let assetStore;
  let store;

  beforeEach(() => {
    assetStore = new AssetStore();
    const baseLayer = createDefaultLayer({
      type: 'image',
      name: 'Base',
      assetId: 'asset-base',
      x: 0,
      y: 0,
      width: 200,
      height: 200,
    });
    const topLayer = createDefaultLayer({
      type: 'paint',
      name: 'Top',
      assetId: 'asset-top',
      x: 0,
      y: 0,
      width: 200,
      height: 200,
    });
    const doc = createDefaultDocument({
      width: 200,
      height: 200,
      layers: [baseLayer, topLayer],
    });
    store = createEditorStore(doc, assetStore);
  });

  afterEach(() => {
    assetStore.dispose();
  });

  describe('Mask Compositing Math', () => {
    it('converts grayscale+alpha mask pixels to destination-in alpha buffer', () => {
      const maskRgba = new Uint8ClampedArray([
        255, 255, 255, 255, // White -> 255 (reveal)
        0, 0, 0, 255,       // Black -> 0 (hide)
        128, 128, 128, 255, // Gray -> 128 (50% soft edge)
        255, 255, 255, 0,   // Erased -> 0 (hide)
      ]);

      const alphaBuf = computeMaskAlphaBuffer(maskRgba, false);
      expect(alphaBuf[3]).toBe(255);
      expect(alphaBuf[7]).toBe(0);
      expect(alphaBuf[11]).toBe(128);
      expect(alphaBuf[15]).toBe(0);

      // Inverted mode flips reveal <-> hide
      const invBuf = computeMaskAlphaBuffer(maskRgba, true);
      expect(invBuf[3]).toBe(0);
      expect(invBuf[7]).toBe(255);
      expect(invBuf[11]).toBe(127);
      expect(invBuf[15]).toBe(255);
    });

    it('applies mask alpha to layer RGBA via destination-in math', () => {
      const layerRgba = new Uint8ClampedArray([
        200, 100, 50, 255,
        200, 100, 50, 255,
        200, 100, 50, 200,
      ]);
      const maskRgba = new Uint8ClampedArray([
        255, 255, 255, 255, // Full reveal
        0, 0, 0, 255,       // Full hide
        128, 128, 128, 255, // ~50% reveal
      ]);

      applyMaskAlphaToRgba(layerRgba, maskRgba, false);

      expect(layerRgba[3]).toBe(255);
      expect(layerRgba[7]).toBe(0);
      expect(layerRgba[11]).toBe(Math.round((200 * 128) / 255));
    });

    it('clips upper layer RGBA to base layer alpha (clipping mask)', () => {
      const upperRgba = new Uint8ClampedArray([
        255, 0, 0, 255,
        255, 0, 0, 255,
        255, 0, 0, 200,
      ]);
      const baseRgba = new Uint8ClampedArray([
        0, 0, 0, 0,   // Base transparent -> clipped out
        0, 0, 0, 255, // Base opaque -> preserved
        0, 0, 0, 128, // Base 50% -> scaled proportionally
      ]);

      applyClipToRgba(upperRgba, baseRgba);

      expect(upperRgba[3]).toBe(0);
      expect(upperRgba[7]).toBe(255);
      expect(upperRgba[11]).toBe(Math.round((200 * 128) / 255));
    });
  });

  describe('Mask Pixel History & Commands', () => {
    it('commits mask pixel edits as ONE history step and supports undo/redo', () => {
      const layerId = store.getState().document.layers[0].id;

      // Step 1: Add initial mask
      const blob1 = new Blob(['mask-v1'], { type: 'image/png' });
      const res1 = commitMaskEdit(store, assetStore, layerId, blob1);
      expect(res1.assetId).toBeDefined();
      expect(store.getState()._undoStack.length).toBe(1);
      expect(store.getState().document.layers[0].mask.assetId).toBe(res1.assetId);

      // Step 2: Paint stroke on mask -> new asset, ONE history step
      const blob2 = new Blob(['mask-v2'], { type: 'image/png' });
      const res2 = commitMaskEdit(store, assetStore, layerId, blob2);
      expect(res2.assetId).not.toBe(res1.assetId);
      expect(store.getState()._undoStack.length).toBe(2);
      expect(store.getState().document.layers[0].mask.assetId).toBe(res2.assetId);

      // Undo paint stroke -> back to mask-v1
      store.getState().undo();
      expect(store.getState().document.layers[0].mask.assetId).toBe(res1.assetId);

      // Undo add mask -> back to null
      store.getState().undo();
      expect(store.getState().document.layers[0].mask).toBeNull();

      // Redo restores mask-v1
      store.getState().redo();
      expect(store.getState().document.layers[0].mask.assetId).toBe(res1.assetId);
    });

    it('applyLayerMask bakes pixels and removes mask in ONE undoable step', () => {
      const layerId = store.getState().document.layers[0].id;
      const blobMask = new Blob(['mask'], { type: 'image/png' });
      const { assetId: maskAssetId } = commitMaskEdit(store, assetStore, layerId, blobMask);

      const undoBeforeApply = store.getState()._undoStack.length;
      const bakedBlob = new Blob(['baked'], { type: 'image/png' });
      assetStore.add('asset-baked-1', bakedBlob);

      store.getState().dispatch({
        type: 'applyLayerMask',
        layerId,
        assetId: 'asset-baked-1',
        x: 0,
        y: 0,
        width: 200,
        height: 200,
      });

      expect(store.getState()._undoStack.length).toBe(undoBeforeApply + 1);
      const afterApply = store.getState().document.layers[0];
      expect(afterApply.assetId).toBe('asset-baked-1');
      expect(afterApply.mask).toBeNull();

      // Undo restores both original assetId and mask!
      store.getState().undo();
      const restored = store.getState().document.layers[0];
      expect(restored.assetId).toBe('asset-base');
      expect(restored.mask.assetId).toBe(maskAssetId);
    });

    it('toggles clipToBelow and undoes in one step', () => {
      const topId = store.getState().document.layers[1].id;
      store.getState().dispatch({
        type: 'setClipToBelow',
        layerId: topId,
        clipToBelow: true,
      });
      expect(store.getState().document.layers[1].clipToBelow).toBe(true);

      store.getState().undo();
      expect(store.getState().document.layers[1].clipToBelow).toBe(false);
    });
  });

  describe('Crop, Canvas Size & Image Size Mask Alignment', () => {
    it('keeps mask aligned across applyCrop, resizeCanvas, and resizeImage', () => {
      const layerId = store.getState().document.layers[0].id;
      commitMaskEdit(store, assetStore, layerId, new Blob(['m'], { type: 'image/png' }));

      // 1. Crop by (20, 30)
      store.getState().dispatch({
        type: 'applyCrop',
        x: 20,
        y: 30,
        width: 150,
        height: 150,
      });
      expect(store.getState().document.layers[0].mask.x).toBe(-20);
      expect(store.getState().document.layers[0].mask.y).toBe(-30);

      // 2. Canvas Size expand by +50px centered -> +25px offset
      store.getState().dispatch({
        type: 'resizeCanvas',
        width: 200,
        height: 200,
        anchor: 'middle-center',
      });
      expect(store.getState().document.layers[0].mask.x).toBe(5);
      expect(store.getState().document.layers[0].mask.y).toBe(-5);

      // 3. Image Size scale 2x (200 -> 400)
      store.getState().dispatch({
        type: 'resizeImage',
        width: 400,
        height: 400,
      });
      const scaledMask = store.getState().document.layers[0].mask;
      expect(scaledMask.x).toBe(10);
      expect(scaledMask.y).toBe(-10);
      expect(scaledMask.scaleX).toBe(2);
      expect(scaledMask.scaleY).toBe(2);
    });
  });
});
