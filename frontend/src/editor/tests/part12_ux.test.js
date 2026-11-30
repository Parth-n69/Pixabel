import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  createEditorStore,
  commitPixelEdit,
  MAX_SNAPSHOTS,
  DEFAULT_MAX_PIXEL_MEMORY_BYTES,
} from '../document/store.js';
import { createDefaultDocument, createDefaultLayer, migrate } from '../document/schema.js';
import { serializeDocument, loadDocument } from '../document/serialize.js';
import { AssetStore } from '../engine/assetStore.js';
import { computeSnapAdjustment } from '../engine/snapEngine.js';
import {
  copyLayersToClipboard,
  copyPixelsToClipboard,
  pasteFromInternalClipboard,
  clearInternalClipboard,
  getInternalClipboard,
} from '../engine/clipboardEngine.js';
import { PaintEngine } from '../engine/paintEngine.js';
import { selectAllMask } from '../engine/selectionEngine.js';

describe('Part 12: Editor UX & Final Phase B Verification', () => {
  let assetStore;
  let store;

  beforeEach(() => {
    clearInternalClipboard();
    assetStore = new AssetStore();
    store = createEditorStore(
      createDefaultDocument({
        id: 'ux-doc',
        width: 1000,
        height: 800,
        layers: [],
      }),
      assetStore,
    );
  });

  // ── 1. History Panel: Readable Names, Jump To Step, Clear ─────────
  describe('History Timeline & Readable Step Names', () => {
    it('records readable step names and jumps forward/backward across document & selection steps', () => {
      store.getState().dispatch({
        type: 'addLayer',
        payload: createDefaultLayer({ id: 't1', type: 'text', text: 'Hello' }),
      });
      store.getState().setSelection(selectAllMask(1000, 800), 'Select all');
      store.getState().dispatch({
        type: 'applyCrop',
        x: 50,
        y: 50,
        width: 800,
        height: 600,
      });
      commitPixelEdit(store, assetStore, 't1', new Blob(['px'], { type: 'image/png' }), {
        label: 'Brush stroke',
      });

      const undoStack = store.getState()._undoStack;
      expect(undoStack.map((e) => e.label)).toEqual([
        'Add text',
        'Select all',
        'Crop',
        'Brush stroke',
      ]);

      // Jump back to step 1 (after Add text, before Select all & Crop)
      store.getState().jumpToHistory(1);
      expect(store.getState()._undoStack).toHaveLength(1);
      expect(store.getState()._redoStack).toHaveLength(3);
      expect(store.getState().document.width).toBe(1000);
      expect(store.getState().selection).toBeNull();

      // Jump back to 0 (Initial state)
      store.getState().jumpToHistory(0);
      expect(store.getState().document.layers).toHaveLength(0);
      expect(store.getState()._redoStack).toHaveLength(4);

      // Jump forward to step 3 (after Crop)
      store.getState().jumpToHistory(3);
      expect(store.getState()._undoStack).toHaveLength(3);
      expect(store.getState()._redoStack).toHaveLength(1);
      expect(store.getState().document.width).toBe(800);
      expect(store.getState().selection).not.toBeNull();
    });

    it('clears history while preserving current document and runs GC', () => {
      assetStore.add('img-old', new Blob(['old']));
      assetStore.add('img-cur', new Blob(['cur']));
      store.getState().dispatch({
        type: 'addLayer',
        payload: createDefaultLayer({ id: 'l1', type: 'paint', assetId: 'img-old' }),
      });
      commitPixelEdit(store, assetStore, 'l1', new Blob(['cur']), {
        assetId: 'img-cur',
        label: 'Brush stroke',
      });

      expect(assetStore.has('img-old')).toBe(true);
      store.getState().clearHistory();

      expect(store.getState()._undoStack).toHaveLength(0);
      expect(store.getState()._redoStack).toHaveLength(0);
      expect(store.getState().document.layers[0].assetId).toBe('img-cur');
      // img-old was only referenced by undo stack -> collected
      expect(assetStore.has('img-old')).toBe(false);
      expect(assetStore.has('img-cur')).toBe(true);
    });
  });

  // ── 2. Snapshots (Up to 5 + Memory Cap) ───────────────────────────
  describe('Snapshots', () => {
    it('creates up to 5 named snapshots, restores state (undoable), and enforces cap', () => {
      for (let i = 1; i <= MAX_SNAPSHOTS; i++) {
        store.getState().dispatch({
          type: 'addLayer',
          payload: createDefaultLayer({ id: `s-${i}`, name: `Layer ${i}` }),
        });
        const res = store.getState().createSnapshot(`State ${i}`);
        expect(res.ok).toBe(true);
      }

      // 6th snapshot rejected cleanly
      const sixth = store.getState().createSnapshot('Too many');
      expect(sixth.ok).toBe(false);
      expect(store.getState().snapshots).toHaveLength(MAX_SNAPSHOTS);

      // Restore State 2 (should have 2 layers) and verify undo reverts back to 5 layers
      const snap2 = store.getState().snapshots[1];
      expect(snap2.name).toBe('State 2');
      expect(store.getState().restoreSnapshot(snap2.id)).toBe(true);
      expect(store.getState().document.layers).toHaveLength(2);

      store.getState().undo();
      expect(store.getState().document.layers).toHaveLength(5);
    });

    it('protects snapshot-referenced assets from GC and respects pixel memory cap', () => {
      const limitedStore = createEditorStore(
        createDefaultDocument({
          layers: [createDefaultLayer({ id: 'l1', type: 'paint', assetId: 'init' })],
        }),
        { assetStore, maxPixelMemoryBytes: 50 * 1024 * 1024 },
      );

      assetStore.add('a1', new Blob([new Uint8Array(10)]), { byteSize: 20 * 1024 * 1024 });
      limitedStore.getState().dispatch({
        type: 'setLayerAsset',
        layerId: 'l1',
        assetId: 'a1',
        byteSize: 20 * 1024 * 1024,
      });
      const snap1 = limitedStore.getState().createSnapshot('Clean Base');
      expect(snap1.ok).toBe(true);

      // Update pixel asset so a1 leaves current document, then clear undo stack
      assetStore.add('a2', new Blob([new Uint8Array(10)]), { byteSize: 20 * 1024 * 1024 });
      limitedStore.getState().dispatch({
        type: 'setLayerAsset',
        layerId: 'l1',
        assetId: 'a2',
        byteSize: 20 * 1024 * 1024,
      });
      limitedStore.getState().clearHistory();

      // Asset a1 is still retained by snapshot!
      expect(assetStore.has('a1')).toBe(true);

      // Exceeding memory cap with snapshot bytes is rejected cleanly
      const tooBig = limitedStore.getState().createSnapshot('Huge', {
        byteSize: 40 * 1024 * 1024,
      });
      expect(tooBig.ok).toBe(false);

      // Deleting snapshot allows GC to reclaim a1
      limitedStore.getState().deleteSnapshot(snap1.snapshot.id);
      expect(assetStore.has('a1')).toBe(false);
    });
  });

  // ── 3. Grid & Snap Guides ─────────────────────────────────────────
  describe('Grid & Smart Snap Guides', () => {
    it('stores grid & snap settings as view state without polluting document JSON', () => {
      store.getState().setGridSettings({ enabled: true, size: 64, color: '#00ffaa' });
      store.getState().setSnapEnabled(false);

      const state = store.getState();
      expect(state.gridSettings).toEqual({ enabled: true, size: 64, color: '#00ffaa' });
      expect(state.snapEnabled).toBe(false);

      const json = serializeDocument(state.document);
      expect(json.gridSettings).toBeUndefined();
      expect(json.snapEnabled).toBeUndefined();
    });

    it('snaps to artboard center and edges with visible guide lines', () => {
      // Artboard 1000x800 -> center is (500, 400). Move a 200x100 box near center (left=397 => centerX=497)
      const res = computeSnapAdjustment({
        movingBounds: { left: 397, top: 348, width: 200, height: 100 },
        docWidth: 1000,
        docHeight: 800,
        otherBounds: [],
        threshold: 8,
        enabled: true,
        altKey: false,
      });

      expect(res.dx).toBe(3); // 397 + 3 -> left 400 -> centerX = 500
      expect(res.dy).toBe(2); // 348 + 2 -> top 350 -> centerY = 400
      expect(res.guides).toContainEqual({ axis: 'x', pos: 500, kind: 'artboard' });
      expect(res.guides).toContainEqual({ axis: 'y', pos: 400, kind: 'artboard' });
    });

    it('snaps to other layers edges & centers and respects Alt / disabled state', () => {
      const res = computeSnapAdjustment({
        movingBounds: { left: 296, top: 103, width: 100, height: 100 },
        docWidth: 1000,
        docHeight: 800,
        otherBounds: [{ left: 100, top: 100, width: 200, height: 80 }], // right edge 300, top 100
        threshold: 8,
        enabled: true,
        altKey: false,
      });

      expect(res.dx).toBe(4); // aligns moving left (296->300) to other right (300)
      expect(res.dy).toBe(-3); // aligns moving top (103->100) to other top (100)
      expect(res.guides.some((g) => g.axis === 'x' && g.pos === 300 && g.kind === 'layer')).toBe(true);
      expect(res.guides.some((g) => g.axis === 'y' && g.pos === 100 && g.kind === 'layer')).toBe(true);

      // Holding Alt disables snapping temporarily
      const altBypass = computeSnapAdjustment({
        movingBounds: { left: 296, top: 103, width: 100, height: 100 },
        docWidth: 1000,
        docHeight: 800,
        otherBounds: [{ left: 100, top: 100, width: 200, height: 80 }],
        threshold: 8,
        enabled: true,
        altKey: true,
      });
      expect(altBypass).toEqual({ dx: 0, dy: 0, guides: [] });
    });
  });

  // ── 4. Copy & Paste (Layers, Groups, Pixels, System Clipboard) ───
  describe('Copy & Paste (Ctrl+C, Ctrl+X, Ctrl+V, Ctrl+Shift+V)', () => {
    it('copies layer group JSON + assets, pastes offset (+20) or in-place (0) and undoes in one step', () => {
      assetStore.add('img-a', new Blob(['alpha-bytes'], { type: 'image/png' }));
      const child = createDefaultLayer({
        id: 'child-1',
        type: 'image',
        name: 'Photo',
        assetId: 'img-a',
        x: 120,
        y: 80,
      });
      store.getState().dispatch({ type: 'addLayer', payload: child });
      store.getState().dispatch({
        type: 'groupLayers',
        layerIds: ['child-1'],
        groupId: 'grp-1',
        name: 'Hero Group',
      });

      // Copy group
      const clip = copyLayersToClipboard({ store, assetStore, layerIds: ['grp-1'] });
      expect(clip.layers).toHaveLength(2);
      expect(clip.blobs.has('img-a')).toBe(true);

      // Cut simulation: delete original & purge orphan GC, clipboard still retains blob!
      store.getState().dispatch({ type: 'deleteLayer', layerId: 'grp-1' }, 'Cut layer');
      store.getState().clearHistory();
      expect(assetStore.has('img-a')).toBe(false);

      // Paste normally (+20 offset)
      const pasted = pasteFromInternalClipboard({ store, assetStore, inPlace: false });
      expect(pasted).toHaveLength(2);
      expect(assetStore.has('img-a')).toBe(true); // re-registered from clipboard!
      const pastedChild = store.getState().document.layers.find((l) => l.name === 'Photo');
      const pastedGroup = store.getState().document.layers.find((l) => l.type === 'group');
      expect(pastedChild.parentId).toBe(pastedGroup.id);
      expect(pastedChild.x).toBe(140);
      expect(pastedChild.y).toBe(100);

      // Paste in place (Ctrl+Shift+V -> 0 offset)
      const inPlaceLayers = pasteFromInternalClipboard({ store, assetStore, inPlace: true });
      const inPlaceChild = inPlaceLayers.find((l) => l.name === 'Photo');
      expect(inPlaceChild.x).toBe(120);
      expect(inPlaceChild.y).toBe(80);

      // One undo removes the entire pasted group cleanly
      expect(store.getState().document.layers).toHaveLength(4);
      store.getState().undo();
      expect(store.getState().document.layers).toHaveLength(2);
    });

    it('writes PNG to system clipboard when copying selection pixels and pastes accurately', async () => {
      const writeSpy = vi.fn(async () => {});
      globalThis.ClipboardItem = function MockClipboardItem(items) {
        this.items = items;
      };
      const pngBlob = new Blob(['fake-png-pixels'], { type: 'image/png' });

      await copyPixelsToClipboard({
        blob: pngBlob,
        bounds: { x: 40, y: 60, width: 120, height: 90 },
        layerName: 'Canvas',
        clipboardApi: { write: writeSpy },
      });

      expect(writeSpy).toHaveBeenCalledTimes(1);
      expect(getInternalClipboard().kind).toBe('pixels');

      const pastedInPlace = pasteFromInternalClipboard({ store, assetStore, inPlace: true });
      expect(pastedInPlace).toHaveLength(1);
      expect(pastedInPlace[0].x).toBe(40);
      expect(pastedInPlace[0].y).toBe(60);
      expect(pastedInPlace[0].name).toBe('Canvas (Copy)');
    });
  });

  // ── 5. Final Phase B Checks (4096px 10-layer, Memory Cap, Phase A Migration) ─
  describe('Final Phase B Verification Checks', () => {
    it('handles a 4096x4096 document with 10 layers, dirty-rect paint strokes, undo & memory cap', () => {
      const doc4k = createDefaultDocument({
        id: 'doc-4k',
        width: 4096,
        height: 4096,
        layers: Array.from({ length: 10 }, (_, idx) =>
          createDefaultLayer({
            id: `l4k-${idx}`,
            type: idx === 9 ? 'paint' : 'image',
            name: `Layer ${idx + 1}`,
            assetId: `asset-4k-${idx}`,
            width: 4096,
            height: 4096,
          }),
        ),
      });

      const store4k = createEditorStore(doc4k, {
        assetStore,
        maxPixelMemoryBytes: DEFAULT_MAX_PIXEL_MEMORY_BYTES, // 200 MB cap
      });
      expect(store4k.getState().document.width).toBe(4096);
      expect(store4k.getState().document.layers).toHaveLength(10);

      // Verify PaintEngine dirty-rect calculation on 4096x4096 without allocating whole-canvas copy
      const paintEngine = new PaintEngine({ size: 24, hardness: 0.8 });
      const dirtyStart = performance.now();
      const mockCtx = {
        save: vi.fn(),
        restore: vi.fn(),
        drawImage: vi.fn(),
        globalAlpha: 1,
        globalCompositeOperation: 'source-over',
      };
      const mockCanvas4k = { width: 4096, height: 4096, getContext: () => mockCtx };
      paintEngine.startStroke(mockCanvas4k, { x: 100, y: 100, pressure: 1 });
      paintEngine.strokeTo({ x: 300, y: 250, pressure: 1 });
      const { dirtyRect } = paintEngine.endStroke();
      const elapsedMs = performance.now() - dirtyStart;

      expect(elapsedMs).toBeLessThan(250);
      expect(dirtyRect.maxX - dirtyRect.minX).toBeLessThan(300);

      // Stress pixel memory cap: commit 5 x 50MB steps = 250MB > 200MB default cap
      const stepBytes = 50 * 1024 * 1024;
      for (let i = 1; i <= 5; i++) {
        const assetId = `big-stroke-${i}`;
        assetStore.add(assetId, new Blob([new Uint8Array(16)]), { byteSize: stepBytes });
        store4k.getState().dispatch({
          type: 'setLayerAsset',
          layerId: 'l4k-9',
          assetId,
          byteSize: stepBytes,
          label: 'Brush stroke',
        });
      }

      expect(store4k.getState().getPixelHistoryMemory()).toBeLessThanOrEqual(
        DEFAULT_MAX_PIXEL_MEMORY_BYTES,
      );

      // Undo still cleanly reverts latest stroke
      const beforeUndoAsset = store4k.getState().document.layers[9].assetId;
      expect(beforeUndoAsset).toBe('big-stroke-5');
      store4k.getState().undo();
      expect(store4k.getState().document.layers[9].assetId).toBe('big-stroke-4');
    });

    it('opens and migrates legacy Phase A documents cleanly', () => {
      const phaseADoc = {
        id: 'legacy-phase-a-doc',
        width: 1920,
        height: 1080,
        background: '#111115',
        layers: [
          {
            id: 'a-layer-1',
            name: 'AI Generation',
            assetId: 'gen-1',
            visible: true,
            locked: false,
            opacity: 0.9,
            blendMode: 'normal',
            x: 100,
            y: 50,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
            flipX: false,
            flipY: false,
            adjustments: {
              brightness: 15,
              contrast: -5,
              saturation: 20,
              blur: 0,
              grayscale: false,
              sepia: false,
              invert: false,
            },
          },
        ],
      };

      const migrated = loadDocument(migrate(phaseADoc));
      expect(migrated.schemaVersion).toBe(2);
      expect(migrated.layers).toHaveLength(1);
      expect(migrated.layers[0].type).toBe('image');
      expect(migrated.layers[0].mask).toBeNull();
      expect(migrated.layers[0].clipToBelow).toBe(false);
      expect(migrated.layers[0].parentId).toBeNull();
      expect(migrated.layers[0].adjustments.brightness).toBe(15);
      expect(migrated.layers[0].adjustments.levels).toBeDefined();
      expect(migrated.layers[0].adjustments.curves).toBeDefined();
    });
  });
});
