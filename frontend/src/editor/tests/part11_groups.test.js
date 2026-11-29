import { describe, it, expect, beforeEach } from 'vitest';
import { createEditorStore } from '../document/store.js';
import {
  createDefaultDocument,
  createDefaultLayer,
  getLayerDepth,
  migrate,
} from '../document/schema.js';

describe('Part 11: Layer Groups', () => {
  let store;
  let l1;
  let l2;
  let l3;

  beforeEach(() => {
    l1 = createDefaultLayer({ id: 'l1', type: 'image', name: 'BG', x: 0, y: 0 });
    l2 = createDefaultLayer({ id: 'l2', type: 'text', name: 'Title', x: 50, y: 50 });
    l3 = createDefaultLayer({ id: 'l3', type: 'shape', name: 'Badge', x: 100, y: 100 });
    const doc = createDefaultDocument({ width: 800, height: 600, layers: [l1, l2, l3] });
    store = createEditorStore(doc);
  });

  describe('Group & Ungroup with Undo/Redo', () => {
    it('groups selected layers and ungroups them cleanly with single-step undo/redo', () => {
      store.getState().dispatch({
        type: 'groupLayers',
        layerIds: ['l2', 'l3'],
        groupId: 'g1',
        name: 'Header',
      });

      let layers = store.getState().document.layers;
      expect(layers.map((l) => l.id)).toEqual(['l1', 'l2', 'l3', 'g1']);
      expect(layers.find((l) => l.id === 'l2').parentId).toBe('g1');
      expect(layers.find((l) => l.id === 'l3').parentId).toBe('g1');
      expect(layers.find((l) => l.id === 'g1').type).toBe('group');
      expect(layers.find((l) => l.id === 'g1').expanded).toBe(true);

      // Ungroup
      store.getState().dispatch({ type: 'ungroupLayers', groupId: 'g1' });
      layers = store.getState().document.layers;
      expect(layers.map((l) => l.id)).toEqual(['l1', 'l2', 'l3']);
      expect(layers.find((l) => l.id === 'l2').parentId).toBeNull();
      expect(layers.find((l) => l.id === 'l3').parentId).toBeNull();

      // Undo ungroup -> restores group and parentIds
      store.getState().undo();
      layers = store.getState().document.layers;
      expect(layers.find((l) => l.id === 'g1')).toBeDefined();
      expect(layers.find((l) => l.id === 'l2').parentId).toBe('g1');

      // Undo group -> restores original flat list
      store.getState().undo();
      layers = store.getState().document.layers;
      expect(layers.map((l) => l.id)).toEqual(['l1', 'l2', 'l3']);
      expect(layers.find((l) => l.id === 'l2').parentId).toBeNull();

      // Redo group
      store.getState().redo();
      layers = store.getState().document.layers;
      expect(layers.find((l) => l.id === 'g1')).toBeDefined();
      expect(layers.find((l) => l.id === 'l2').parentId).toBe('g1');
    });
  });

  describe('Nesting Limit (Max 3 Levels)', () => {
    it('allows nesting up to 3 levels and rejects a 4th level', () => {
      // Level 1: l2 inside g1
      store.getState().dispatch({ type: 'groupLayers', layerIds: ['l2'], groupId: 'g1' });
      // Level 2: g1 inside g2
      store.getState().dispatch({ type: 'groupLayers', layerIds: ['g1'], groupId: 'g2' });
      // Level 3: g2 inside g3
      store.getState().dispatch({ type: 'groupLayers', layerIds: ['g2'], groupId: 'g3' });

      const layers = store.getState().document.layers;
      expect(getLayerDepth(layers, 'g3')).toBe(0);
      expect(getLayerDepth(layers, 'g2')).toBe(1);
      expect(getLayerDepth(layers, 'g1')).toBe(2);
      expect(getLayerDepth(layers, 'l2')).toBe(3);

      // Level 4 must throw
      expect(() => {
        store.getState().dispatch({ type: 'groupLayers', layerIds: ['g3'], groupId: 'g4' });
      }).toThrow(/Maximum group nesting depth/);

      // Moving l1 into g1 (which is at depth 2 -> l1 would be at depth 3) is allowed,
      // but moving a group containing a child into g1 (depth 2 + subtree height 1 = 4) must throw
      store.getState().dispatch({ type: 'groupLayers', layerIds: ['l1'], groupId: 'gExtra' });
      expect(() => {
        store.getState().dispatch({
          type: 'setLayerParent',
          layerId: 'gExtra',
          parentId: 'g1',
        });
      }).toThrow(/Maximum group nesting depth/);
    });
  });

  describe('Reorder Inside & Across Groups', () => {
    it('reorders layers inside a group and moves layers across group boundaries', () => {
      store.getState().dispatch({ type: 'groupLayers', layerIds: ['l2', 'l3'], groupId: 'g1' });

      // Reorder l2 and l3 inside g1
      store.getState().dispatch({ type: 'reorderLayer', layerId: 'l2', toIndex: 2 });
      let layers = store.getState().document.layers;
      expect(layers.map((l) => l.id)).toEqual(['l1', 'l3', 'l2', 'g1']);

      // Move l1 into g1
      store.getState().dispatch({ type: 'setLayerParent', layerId: 'l1', parentId: 'g1' });
      layers = store.getState().document.layers;
      expect(layers.find((l) => l.id === 'l1').parentId).toBe('g1');

      // Move l3 out of g1 to root
      store.getState().dispatch({
        type: 'setLayerParent',
        layerId: 'l3',
        parentId: null,
        toIndex: 0,
      });
      layers = store.getState().document.layers;
      expect(layers.find((l) => l.id === 'l3').parentId).toBeNull();
      expect(layers[0].id).toBe('l3');

      // Undo moving l3 out -> back inside g1
      store.getState().undo();
      expect(store.getState().document.layers.find((l) => l.id === 'l3').parentId).toBe('g1');
    });

    it('reorders an entire group block together', () => {
      store.getState().dispatch({ type: 'groupLayers', layerIds: ['l1', 'l2'], groupId: 'g1' });
      // Current order: [l1, l2, g1, l3]
      expect(store.getState().document.layers.map((l) => l.id)).toEqual(['l1', 'l2', 'g1', 'l3']);

      // Move g1 above l3
      store.getState().dispatch({ type: 'reorderLayer', layerId: 'g1', toIndex: 3 });
      expect(store.getState().document.layers.map((l) => l.id)).toEqual(['l3', 'l1', 'l2', 'g1']);

      store.getState().undo();
      expect(store.getState().document.layers.map((l) => l.id)).toEqual(['l1', 'l2', 'g1', 'l3']);
    });
  });

  describe('Group Transform, Merge, Delete, Duplicate & Migration', () => {
    it('moving a group moves all its children and undoes in one step', () => {
      store.getState().dispatch({ type: 'groupLayers', layerIds: ['l2', 'l3'], groupId: 'g1' });
      store.getState().dispatch({
        type: 'transformLayer',
        layerId: 'g1',
        x: 25,
        y: -10,
      });

      const layers = store.getState().document.layers;
      expect(layers.find((l) => l.id === 'l2').x).toBe(75);
      expect(layers.find((l) => l.id === 'l2').y).toBe(40);
      expect(layers.find((l) => l.id === 'l3').x).toBe(125);
      expect(layers.find((l) => l.id === 'l3').y).toBe(90);

      store.getState().undo();
      expect(store.getState().document.layers.find((l) => l.id === 'l2').x).toBe(50);
    });

    it('mergeGroup bakes group and children into one layer and undoes cleanly', () => {
      store.getState().dispatch({ type: 'groupLayers', layerIds: ['l2', 'l3'], groupId: 'g1', name: 'Banner' });
      store.getState().dispatch({
        type: 'mergeGroup',
        groupId: 'g1',
        assetId: 'merged-banner',
        width: 800,
        height: 600,
      });

      const afterMerge = store.getState().document.layers;
      expect(afterMerge).toHaveLength(2);
      expect(afterMerge[1].type).toBe('image');
      expect(afterMerge[1].name).toBe('Banner');
      expect(afterMerge[1].assetId).toBe('merged-banner');

      store.getState().undo();
      const restored = store.getState().document.layers;
      expect(restored).toHaveLength(4);
      expect(restored.find((l) => l.id === 'g1')).toBeDefined();
    });

    it('migrates old documents without parentId or group fields safely', () => {
      const legacyDoc = {
        id: 'old-doc',
        width: 1024,
        height: 768,
        layers: [{ id: 'old-1', type: 'image', name: 'Photo', assetId: 'a1' }],
      };
      const migrated = migrate(legacyDoc);
      expect(migrated.schemaVersion).toBe(2);
      expect(migrated.layers[0].parentId).toBeNull();
    });
  });
});
