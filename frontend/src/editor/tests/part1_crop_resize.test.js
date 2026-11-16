import { describe, it, expect, beforeEach } from 'vitest';
import { createEditorStore } from '../document/store.js';
import { createDefaultDocument, createDefaultLayer } from '../document/schema.js';

describe('Phase B Part 1: Crop, Resize, Canvas Size, Free Transform', () => {
  let store;

  beforeEach(() => {
    store = createEditorStore(
      createDefaultDocument({
        id: 'test-canvas-doc',
        width: 1920,
        height: 1080,
        layers: [
          createDefaultLayer({
            id: 'l1',
            name: 'Layer 1',
            x: 200,
            y: 150,
            width: 800,
            height: 600,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
            assetId: 'asset-1',
          }),
          createDefaultLayer({
            id: 'l2',
            name: 'Layer 2',
            x: 500,
            y: 400,
            width: 400,
            height: 300,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
            assetId: 'asset-2',
          }),
        ],
      }),
    );
    // Snapshot initial session document baseline
    store.getState().snapshotInitialSessionDoc();
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 1. CROP TOOL ACTION (applyCrop / cropDocument)
  // ──────────────────────────────────────────────────────────────────────────
  describe('applyCrop', () => {
    it('crops artboard and offsets layers non-destructively in ONE history step', () => {
      const initialDoc = store.getState().document;
      expect(initialDoc.width).toBe(1920);
      expect(initialDoc.height).toBe(1080);

      // Crop a 1000x800 box at origin (200, 150)
      store.getState().dispatch({
        type: 'applyCrop',
        x: 200,
        y: 150,
        width: 1000,
        height: 800,
      });

      const croppedDoc = store.getState().document;
      expect(croppedDoc.width).toBe(1000);
      expect(croppedDoc.height).toBe(800);

      // Layer 1 was at (200, 150) -> should now be at (0, 0)
      const l1 = croppedDoc.layers.find((l) => l.id === 'l1');
      expect(l1.x).toBe(0);
      expect(l1.y).toBe(0);
      // Layers keep their full pixels and transforms
      expect(l1.scaleX).toBe(1);
      expect(l1.scaleY).toBe(1);
      expect(l1.assetId).toBe('asset-1');

      // Layer 2 was at (500, 400) -> should now be at (300, 250)
      const l2 = croppedDoc.layers.find((l) => l.id === 'l2');
      expect(l2.x).toBe(300);
      expect(l2.y).toBe(250);

      // Verify ONE history step was recorded
      expect(store.getState()._undoStack).toHaveLength(1);

      // Undo restores exact original bounds and layer coordinates
      store.getState().undo();
      const undoneDoc = store.getState().document;
      expect(undoneDoc.width).toBe(1920);
      expect(undoneDoc.height).toBe(1080);
      expect(undoneDoc.layers.find((l) => l.id === 'l1').x).toBe(200);
      expect(undoneDoc.layers.find((l) => l.id === 'l1').y).toBe(150);
      expect(undoneDoc.layers.find((l) => l.id === 'l2').x).toBe(500);
      expect(undoneDoc.layers.find((l) => l.id === 'l2').y).toBe(400);

      // Redo re-applies crop
      store.getState().redo();
      const redoneDoc = store.getState().document;
      expect(redoneDoc.width).toBe(1000);
      expect(redoneDoc.height).toBe(800);
      expect(redoneDoc.layers.find((l) => l.id === 'l1').x).toBe(0);
      expect(redoneDoc.layers.find((l) => l.id === 'l1').y).toBe(0);
    });

    it('clamps crop dimensions exceeding 4096px', () => {
      store.getState().dispatch({
        type: 'applyCrop',
        x: 0,
        y: 0,
        width: 5000,
        height: 2500,
      });

      const doc = store.getState().document;
      expect(Math.max(doc.width, doc.height)).toBeLessThanOrEqual(4096);
      expect(doc.width).toBe(4096);
      expect(doc.height).toBe(2048);
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 2. IMAGE SIZE (resizeImage / scaleDocument)
  // ──────────────────────────────────────────────────────────────────────────
  describe('resizeImage', () => {
    it('scales document and all layers proportionally with undo/redo', () => {
      // Scale from 1920x1080 to 960x540 (0.5x scale)
      store.getState().dispatch({
        type: 'resizeImage',
        width: 960,
        height: 540,
      });

      const doc = store.getState().document;
      expect(doc.width).toBe(960);
      expect(doc.height).toBe(540);

      const l1 = doc.layers.find((l) => l.id === 'l1');
      expect(l1.x).toBe(100); // 200 * 0.5
      expect(l1.y).toBe(75);  // 150 * 0.5
      expect(l1.scaleX).toBeCloseTo(0.5);
      expect(l1.scaleY).toBeCloseTo(0.5);

      const l2 = doc.layers.find((l) => l.id === 'l2');
      expect(l2.x).toBe(250); // 500 * 0.5
      expect(l2.y).toBe(200); // 400 * 0.5
      expect(l2.scaleX).toBeCloseTo(0.5);
      expect(l2.scaleY).toBeCloseTo(0.5);

      // Undo
      store.getState().undo();
      const undone = store.getState().document;
      expect(undone.width).toBe(1920);
      expect(undone.height).toBe(1080);
      expect(undone.layers[0].scaleX).toBe(1);
      expect(undone.layers[0].x).toBe(200);

      // Redo
      store.getState().redo();
      expect(store.getState().document.width).toBe(960);
      expect(store.getState().document.layers[0].scaleX).toBeCloseTo(0.5);
    });

    it('clamps resizeImage exceeding 4096px', () => {
      store.getState().dispatch({
        type: 'resizeImage',
        width: 8000,
        height: 4000,
      });

      const doc = store.getState().document;
      expect(Math.max(doc.width, doc.height)).toBe(4096);
      expect(doc.width).toBe(4096);
      expect(doc.height).toBe(2048);
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 3. CANVAS SIZE (resizeCanvas with 3x3 Anchor Grid)
  // ──────────────────────────────────────────────────────────────────────────
  describe('resizeCanvas with Anchor Grid', () => {
    it('anchors to top-left (layers stay at original positions)', () => {
      // Expand by +200w, +100h with anchor 'top-left'
      store.getState().dispatch({
        type: 'resizeCanvas',
        width: 2120,
        height: 1180,
        anchor: 'top-left',
      });

      const doc = store.getState().document;
      expect(doc.width).toBe(2120);
      expect(doc.height).toBe(1180);

      // Top-left anchor: layers do not move
      const l1 = doc.layers.find((l) => l.id === 'l1');
      expect(l1.x).toBe(200);
      expect(l1.y).toBe(150);
    });

    it('anchors to center (layers shift by dx/2 and dy/2)', () => {
      // Expand by +200w, +100h with anchor 'middle-center'
      store.getState().dispatch({
        type: 'resizeCanvas',
        width: 2120,
        height: 1180,
        anchor: 'middle-center',
      });

      const doc = store.getState().document;
      expect(doc.width).toBe(2120);
      expect(doc.height).toBe(1180);

      // Center anchor: dx = 200 -> +100x; dy = 100 -> +50y
      const l1 = doc.layers.find((l) => l.id === 'l1');
      expect(l1.x).toBe(300); // 200 + 100
      expect(l1.y).toBe(200); // 150 + 50
    });

    it('anchors to bottom-right (layers shift by full dx and dy)', () => {
      // Expand by +200w, +100h with anchor 'bottom-right'
      store.getState().dispatch({
        type: 'resizeCanvas',
        width: 2120,
        height: 1180,
        anchor: 'bottom-right',
      });

      const doc = store.getState().document;
      const l1 = doc.layers.find((l) => l.id === 'l1');
      expect(l1.x).toBe(400); // 200 + 200
      expect(l1.y).toBe(250); // 150 + 100
    });

    it('anchors correctly when shrinking canvas', () => {
      // Shrink by -200w, -100h with center anchor
      store.getState().dispatch({
        type: 'resizeCanvas',
        width: 1720,
        height: 980,
        anchor: 'middle-center',
      });

      const doc = store.getState().document;
      expect(doc.width).toBe(1720);
      expect(doc.height).toBe(980);

      // dx = -200 -> -100x; dy = -100 -> -50y
      const l1 = doc.layers.find((l) => l.id === 'l1');
      expect(l1.x).toBe(100); // 200 - 100
      expect(l1.y).toBe(100); // 150 - 50

      // Undo restores original dimensions
      store.getState().undo();
      expect(store.getState().document.width).toBe(1920);
      expect(store.getState().document.layers[0].x).toBe(200);
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 4. RESET TO ORIGINAL SIZE WORKFLOW
  // ──────────────────────────────────────────────────────────────────────────
  describe('Full Workflow: Crop, Undo, and Reset to Original Size', () => {
    it('executes crop, undo, redo, and resets to session start original size', () => {
      // Initial state
      expect(store.getState().document.width).toBe(1920);
      expect(store.getState().document.height).toBe(1080);

      // 1. Apply Crop
      store.getState().dispatch({
        type: 'applyCrop',
        x: 100,
        y: 100,
        width: 800,
        height: 600,
      });
      expect(store.getState().document.width).toBe(800);
      expect(store.getState().document.height).toBe(600);
      expect(store.getState().document.layers[0].x).toBe(100); // 200 - 100

      // 2. Undo Crop
      store.getState().undo();
      expect(store.getState().document.width).toBe(1920);
      expect(store.getState().document.height).toBe(1080);
      expect(store.getState().document.layers[0].x).toBe(200);

      // 3. Redo Crop
      store.getState().redo();
      expect(store.getState().document.width).toBe(800);
      expect(store.getState().document.height).toBe(600);

      // 4. Reset to Original Size
      store.getState().resetToOriginalSize();
      const resetDoc = store.getState().document;
      expect(resetDoc.width).toBe(1920);
      expect(resetDoc.height).toBe(1080);
      expect(resetDoc.layers[0].x).toBe(200);
      expect(resetDoc.layers[0].y).toBe(150);

      // 5. Undo Reset to return to Cropped state
      store.getState().undo();
      expect(store.getState().document.width).toBe(800);
      expect(store.getState().document.height).toBe(600);
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 5. PROPERTIES PANEL NUMERIC TRANSFORMS
  // ──────────────────────────────────────────────────────────────────────────
  describe('Properties Panel Numeric Transforms', () => {
    it('updates layer position, dimensions and rotation via transformLayer', () => {
      // Modify position
      store.getState().dispatch({
        type: 'transformLayer',
        layerId: 'l1',
        x: 350,
        y: 220,
      });
      expect(store.getState().document.layers[0].x).toBe(350);
      expect(store.getState().document.layers[0].y).toBe(220);

      // Modify scale (dimensions)
      store.getState().dispatch({
        type: 'transformLayer',
        layerId: 'l1',
        scaleX: 1.5,
        scaleY: 1.5,
      });
      expect(store.getState().document.layers[0].scaleX).toBe(1.5);
      expect(store.getState().document.layers[0].scaleY).toBe(1.5);

      // Modify rotation
      store.getState().dispatch({
        type: 'transformLayer',
        layerId: 'l1',
        rotation: 45,
      });
      expect(store.getState().document.layers[0].rotation).toBe(45);

      // Undo all steps
      store.getState().undo(); // undo rotation
      expect(store.getState().document.layers[0].rotation).toBe(0);

      store.getState().undo(); // undo scale
      expect(store.getState().document.layers[0].scaleX).toBe(1);

      store.getState().undo(); // undo position
      expect(store.getState().document.layers[0].x).toBe(200);
    });
  });
});

