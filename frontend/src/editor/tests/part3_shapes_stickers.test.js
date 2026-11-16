import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createEditorStore } from '../document/store.js';
import { createDefaultLayer, createDefaultDocument } from '../document/schema.js';
import { STICKERS, STICKER_CATEGORIES } from '../engine/stickers.js';
import {
  generatePolygonPoints,
  generatePolygonSvgPath,
  generateStarPoints,
  generateStarSvgPath,
  generateArrowSvgPath,
  createFabricShape,
  getShapeGeometryKey,
  drawShapeLayerToCtx,
} from '../engine/shapes.js';
import { renderDocumentToCanvas } from '../engine/exportEngine.js';

describe('Part 3: Shapes and Stickers', () => {
  // ── 1. MATHEMATICAL GEOMETRY & SVG GENERATION ────────────
  describe('Mathematical Geometry & SVG Paths', () => {
    it('generates regular polygon points correctly', () => {
      const pts5 = generatePolygonPoints(200, 200, 5);
      expect(pts5).toHaveLength(5);
      // Center is (100, 100), top vertex points straight up (angle -PI/2)
      expect(pts5[0].x).toBeCloseTo(100, 0);
      expect(pts5[0].y).toBeCloseTo(0, 0);

      const pts8 = generatePolygonPoints(100, 100, 8);
      expect(pts8).toHaveLength(8);

      const pathStr = generatePolygonSvgPath(200, 200, 6);
      expect(pathStr.startsWith('M')).toBe(true);
      expect(pathStr.endsWith('Z')).toBe(true);
    });

    it('generates star points with outer and inner radius ratio', () => {
      // 5-point star has 10 total vertices (5 spikes + 5 inner valleys)
      const starPts = generateStarPoints(200, 200, 5, 0.4);
      expect(starPts).toHaveLength(10);

      // Top spike points up: (100, 0)
      expect(starPts[0].x).toBeCloseTo(100, 0);
      expect(starPts[0].y).toBeCloseTo(0, 0);

      // First inner valley has radius 100 * 0.4 = 40 from center (100, 100)
      const valley = starPts[1];
      const distFromCenter = Math.hypot(valley.x - 100, valley.y - 100);
      expect(distFromCenter).toBeCloseTo(40, 0);

      const starPath = generateStarSvgPath(200, 200, 5, 0.4);
      expect(starPath.startsWith('M')).toBe(true);
      expect(starPath.endsWith('Z')).toBe(true);
    });

    it('generates clean arrow SVG paths for all arrowhead modes', () => {
      const arrowEnd = generateArrowSvgPath(200, 60, 'end');
      expect(arrowEnd.startsWith('M')).toBe(true);
      expect(arrowEnd.endsWith('Z')).toBe(true);

      const arrowBoth = generateArrowSvgPath(200, 60, 'both');
      expect(arrowBoth.startsWith('M')).toBe(true);
      expect(arrowBoth.endsWith('Z')).toBe(true);

      const arrowStart = generateArrowSvgPath(200, 60, 'start');
      expect(arrowStart.startsWith('M')).toBe(true);
      expect(arrowStart.endsWith('Z')).toBe(true);

      const arrowNone = generateArrowSvgPath(200, 60, 'none');
      expect(arrowNone.startsWith('M')).toBe(true);
      expect(arrowNone.endsWith('Z')).toBe(true);
    });
  });

  // ── 2. ORIGINAL HANDCRAFTED SVG STICKERS ─────────────────
  describe('Handcrafted Vector Stickers', () => {
    it('contains at least 24 original SVG stickers across required categories', () => {
      expect(STICKERS.length).toBeGreaterThanOrEqual(24);

      const requiredCategories = ['hearts', 'stars', 'bubbles', 'arrows', 'badges', 'frames'];
      for (const cat of requiredCategories) {
        const matching = STICKERS.filter((s) => s.category === cat);
        expect(matching.length).toBeGreaterThanOrEqual(4);
      }
    });

    it('all stickers have valid structure and vector paths', () => {
      for (const sticker of STICKERS) {
        expect(sticker.id).toBeTruthy();
        expect(sticker.name).toBeTruthy();
        expect(sticker.category).toBeTruthy();
        expect(sticker.viewBox).toBe('0 0 100 100');
        expect(sticker.path.length).toBeGreaterThan(20);
        expect(sticker.path.startsWith('M')).toBe(true);
      }
    });

    it('sticker categories list includes all required filters', () => {
      const catIds = STICKER_CATEGORIES.map((c) => c.id);
      expect(catIds).toContain('all');
      expect(catIds).toContain('hearts');
      expect(catIds).toContain('stars');
      expect(catIds).toContain('bubbles');
      expect(catIds).toContain('arrows');
      expect(catIds).toContain('badges');
      expect(catIds).toContain('frames');
    });
  });

  // ── 3. STORE SHAPE LAYERS & UNDO/REDO ────────────────────
  describe('Shape Layers in Document Store', () => {
    let store;

    beforeEach(() => {
      store = createEditorStore(createDefaultDocument());
    });

    it('creates shape layer with expected defaults', () => {
      const shapeLayer = createDefaultLayer({
        type: 'shape',
        shape: 'rectangle',
        shapeKind: 'rectangle',
        width: 300,
        height: 200,
      });

      expect(shapeLayer.type).toBe('shape');
      expect(shapeLayer.shapeKind).toBe('rectangle');
      expect(shapeLayer.width).toBe(300);
      expect(shapeLayer.height).toBe(200);
      expect(shapeLayer.fill).toBe('#d4af37');
      expect(shapeLayer.strokeWidth).toBe(0);
      expect(shapeLayer.cornerRadius).toBe(0);
    });

    it('adds shape layer and undoes in one step', () => {
      const layer = createDefaultLayer({
        type: 'shape',
        name: 'My Star',
        shape: 'star',
        shapeKind: 'star',
        points: 6,
        innerRatio: 0.5,
      });

      store.getState().dispatch({ type: 'addLayer', payload: layer });
      expect(store.getState().document.layers).toHaveLength(1);
      expect(store.getState().document.layers[0].name).toBe('My Star');
      expect(store.getState().document.layers[0].points).toBe(6);

      // Single step undo
      store.getState().undo();
      expect(store.getState().document.layers).toHaveLength(0);

      // Single step redo
      store.getState().redo();
      expect(store.getState().document.layers).toHaveLength(1);
      expect(store.getState().document.layers[0].points).toBe(6);
    });

    it('recolors shape layer (fill & stroke) with single step undo', () => {
      const layer = createDefaultLayer({
        type: 'shape',
        shape: 'ellipse',
        shapeKind: 'ellipse',
        fill: '#ffffff',
      });
      store.getState().dispatch({ type: 'addLayer', payload: layer });

      // Change fill color
      store.getState().dispatch({
        type: 'updateLayer',
        layerId: layer.id,
        properties: { fill: '#ff0055' },
      });
      expect(store.getState().document.layers[0].fill).toBe('#ff0055');

      // Add stroke
      store.getState().dispatch({
        type: 'updateLayer',
        layerId: layer.id,
        properties: { stroke: '#00ffff', strokeWidth: 4 },
      });
      expect(store.getState().document.layers[0].stroke).toBe('#00ffff');
      expect(store.getState().document.layers[0].strokeWidth).toBe(4);

      // Set fill to none (transparent)
      store.getState().dispatch({
        type: 'updateLayer',
        layerId: layer.id,
        properties: { fill: 'transparent' },
      });
      expect(store.getState().document.layers[0].fill).toBe('transparent');

      // Undo transparent fill
      store.getState().undo();
      expect(store.getState().document.layers[0].fill).toBe('#ff0055');

      // Undo stroke
      store.getState().undo();
      expect(store.getState().document.layers[0].strokeWidth).toBe(0);

      // Undo initial fill change
      store.getState().undo();
      expect(store.getState().document.layers[0].fill).toBe('#ffffff');
    });

    it('updates shape-specific options (cornerRadius, points, sides, arrowhead)', () => {
      const layer = createDefaultLayer({
        type: 'shape',
        shape: 'rectangle',
        shapeKind: 'rectangle',
        cornerRadius: 0,
      });
      store.getState().dispatch({ type: 'addLayer', payload: layer });

      // Corner radius
      store.getState().dispatch({
        type: 'updateLayer',
        layerId: layer.id,
        properties: { cornerRadius: 25 },
      });
      expect(store.getState().document.layers[0].cornerRadius).toBe(25);

      // Morph to star with points and innerRatio
      store.getState().dispatch({
        type: 'updateLayer',
        layerId: layer.id,
        properties: { shape: 'star', shapeKind: 'star', points: 8, innerRatio: 0.35 },
      });
      expect(store.getState().document.layers[0].shapeKind).toBe('star');
      expect(store.getState().document.layers[0].points).toBe(8);
      expect(store.getState().document.layers[0].innerRatio).toBe(0.35);

      // Morph to polygon with sides
      store.getState().dispatch({
        type: 'updateLayer',
        layerId: layer.id,
        properties: { shape: 'polygon', shapeKind: 'polygon', sides: 7 },
      });
      expect(store.getState().document.layers[0].shapeKind).toBe('polygon');
      expect(store.getState().document.layers[0].sides).toBe(7);

      // Morph to arrow with arrowhead
      store.getState().dispatch({
        type: 'updateLayer',
        layerId: layer.id,
        properties: { shape: 'arrow', shapeKind: 'arrow', arrowhead: 'both' },
      });
      expect(store.getState().document.layers[0].shapeKind).toBe('arrow');
      expect(store.getState().document.layers[0].arrowhead).toBe('both');
    });

    it('adds sticker layer and allows recoloring and scaling', () => {
      const sticker = STICKERS.find((s) => s.id === 'heart-classic');
      expect(sticker).toBeDefined();

      const stickerLayer = createDefaultLayer({
        type: 'shape',
        name: sticker.name,
        shape: 'sticker',
        shapeKind: 'sticker',
        stickerId: sticker.id,
        svgPath: sticker.path,
        viewBox: sticker.viewBox,
        width: 200,
        height: 200,
        fill: '#d4af37',
      });
      store.getState().dispatch({ type: 'addLayer', payload: stickerLayer });

      expect(store.getState().document.layers[0].shapeKind).toBe('sticker');
      expect(store.getState().document.layers[0].stickerId).toBe('heart-classic');
      expect(store.getState().document.layers[0].fill).toBe('#d4af37');

      // Recolor sticker
      store.getState().dispatch({
        type: 'updateLayer',
        layerId: stickerLayer.id,
        properties: { fill: '#e63946' },
      });
      expect(store.getState().document.layers[0].fill).toBe('#e63946');

      // Undo recolor
      store.getState().undo();
      expect(store.getState().document.layers[0].fill).toBe('#d4af37');
    });
  });

  // ── 4. FABRIC SHAPE OBJECT CREATION ──────────────────────
  describe('Fabric Shape Object Factory', () => {
    it('creates proper Fabric objects for all 7 shape kinds and stickers', () => {
      // 1. Rectangle
      const rectLayer = createDefaultLayer({
        type: 'shape',
        shapeKind: 'rectangle',
        width: 150,
        height: 100,
        cornerRadius: 12,
        fill: '#123456',
        stroke: '#000000',
        strokeWidth: 2,
      });
      const rectObj = createFabricShape(rectLayer);
      expect(rectObj._isShape).toBe(true);
      expect(rectObj.width).toBe(150);
      expect(rectObj.height).toBe(100);
      expect(rectObj.rx).toBe(12);
      expect(rectObj.ry).toBe(12);
      expect(rectObj.objectCaching).toBe(false);

      // 2. Ellipse
      const ellipseLayer = createDefaultLayer({
        type: 'shape',
        shapeKind: 'ellipse',
        width: 160,
        height: 100,
      });
      const ellipseObj = createFabricShape(ellipseLayer);
      expect(ellipseObj.rx).toBe(80);
      expect(ellipseObj.ry).toBe(50);
      expect(ellipseObj.objectCaching).toBe(false);

      // 3. Triangle
      const triLayer = createDefaultLayer({
        type: 'shape',
        shapeKind: 'triangle',
        width: 120,
        height: 100,
      });
      const triObj = createFabricShape(triLayer);
      expect(triObj.width).toBe(120);
      expect(triObj.height).toBe(100);

      // 4. Line
      const lineLayer = createDefaultLayer({
        type: 'shape',
        shapeKind: 'line',
        width: 200,
        height: 150,
        stroke: '#d4af37',
        strokeWidth: 4,
      });
      const lineObj = createFabricShape(lineLayer);
      expect(lineObj.width).toBe(200);
      expect(lineObj.height).toBe(150);
      expect(lineObj.strokeWidth).toBe(4);

      // 5. Star
      const starLayer = createDefaultLayer({
        type: 'shape',
        shapeKind: 'star',
        width: 180,
        height: 180,
        points: 5,
        innerRatio: 0.4,
      });
      const starObj = createFabricShape(starLayer);
      expect(starObj.points).toHaveLength(10);

      // 6. Polygon
      const polyLayer = createDefaultLayer({
        type: 'shape',
        shapeKind: 'polygon',
        width: 150,
        height: 150,
        sides: 6,
      });
      const polyObj = createFabricShape(polyLayer);
      expect(polyObj.points).toHaveLength(6);

      // 7. Arrow
      const arrowLayer = createDefaultLayer({
        type: 'shape',
        shapeKind: 'arrow',
        width: 200,
        height: 80,
        arrowhead: 'end',
      });
      const arrowObj = createFabricShape(arrowLayer);
      expect(arrowObj._isShape).toBe(true);

      // 8. Sticker
      const stickerLayer = createDefaultLayer({
        type: 'shape',
        shapeKind: 'sticker',
        svgPath: 'M 0,0 L 100,0 L 100,100 L 0,100 Z',
        width: 200,
        height: 200,
      });
      const stickerObj = createFabricShape(stickerLayer);
      expect(stickerObj._isShape).toBe(true);
      expect(stickerObj._scaleFactorX).toBeCloseTo(2, 1);
      expect(stickerObj._scaleFactorY).toBeCloseTo(2, 1);
    });

    it('generates distinct geometry keys when geometry changes', () => {
      const layer1 = createDefaultLayer({
        type: 'shape',
        shapeKind: 'rectangle',
        width: 100,
        height: 100,
        cornerRadius: 0,
      });
      const layer2 = { ...layer1, cornerRadius: 15 };
      const layer3 = { ...layer1, width: 250 };
      const layer4 = { ...layer1, shapeKind: 'star', points: 7 };

      const key1 = getShapeGeometryKey(layer1);
      const key2 = getShapeGeometryKey(layer2);
      const key3 = getShapeGeometryKey(layer3);
      const key4 = getShapeGeometryKey(layer4);

      expect(key1).not.toBe(key2);
      expect(key1).not.toBe(key3);
      expect(key1).not.toBe(key4);
    });
  });

  // ── 5. CANVAS 2D VECTOR RENDERING & CRISP EXPORT ─────────
  describe('Canvas 2D Vector Rendering & Export', () => {
    let originalDocument;

    beforeEach(() => {
      originalDocument = globalThis.document;
    });

    afterEach(() => {
      globalThis.document = originalDocument;
    });

    it('renders vector shapes to canvas context without throwing', () => {
      const mockCtx = {
        save: vi.fn(),
        restore: vi.fn(),
        translate: vi.fn(),
        rotate: vi.fn(),
        scale: vi.fn(),
        beginPath: vi.fn(),
        rect: vi.fn(),
        roundRect: vi.fn(),
        ellipse: vi.fn(),
        arc: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        closePath: vi.fn(),
        fill: vi.fn(),
        stroke: vi.fn(),
      };

      const rectLayer = createDefaultLayer({
        type: 'shape',
        shapeKind: 'rectangle',
        width: 200,
        height: 100,
        cornerRadius: 10,
        fill: '#d4af37',
        stroke: '#000000',
        strokeWidth: 2,
      });

      drawShapeLayerToCtx(mockCtx, rectLayer);
      expect(mockCtx.save).toHaveBeenCalled();
      expect(mockCtx.roundRect).toHaveBeenCalledWith(0, 0, 200, 100, [10]);
      expect(mockCtx.fill).toHaveBeenCalled();
      expect(mockCtx.stroke).toHaveBeenCalled();
      expect(mockCtx.restore).toHaveBeenCalled();
    });

    it('exports document with shape and sticker layers cleanly', async () => {
      const mockCanvas = {
        width: 1000,
        height: 800,
        getContext: vi.fn(() => ({
          save: vi.fn(),
          restore: vi.fn(),
          scale: vi.fn(),
          translate: vi.fn(),
          rotate: vi.fn(),
          fillRect: vi.fn(),
          clearRect: vi.fn(),
          beginPath: vi.fn(),
          rect: vi.fn(),
          roundRect: vi.fn(),
          ellipse: vi.fn(),
          arc: vi.fn(),
          moveTo: vi.fn(),
          lineTo: vi.fn(),
          closePath: vi.fn(),
          fill: vi.fn(),
          stroke: vi.fn(),
          measureText: vi.fn(() => ({ width: 50 })),
          fillText: vi.fn(),
          strokeText: vi.fn(),
        })),
        toBlob: vi.fn((cb) => cb(new Blob(['fake-png'], { type: 'image/png' }))),
      };

      globalThis.document = {
        createElement: vi.fn((tag) => {
          if (tag === 'canvas') return mockCanvas;
          return {};
        }),
        fonts: {
          load: vi.fn(async () => []),
        },
      };

      const doc = createDefaultDocument({
        width: 1000,
        height: 800,
        layers: [
          createDefaultLayer({
            type: 'shape',
            shapeKind: 'rectangle',
            width: 300,
            height: 200,
            fill: '#ff0000',
            visible: true,
          }),
          createDefaultLayer({
            type: 'shape',
            shapeKind: 'star',
            points: 5,
            width: 150,
            height: 150,
            fill: '#ffd700',
            visible: true,
          }),
          createDefaultLayer({
            type: 'shape',
            shapeKind: 'sticker',
            stickerId: 'star-burst-8',
            svgPath: 'M 50,0 L 62,38 L 100,50 L 62,62 L 50,100 L 38,62 L 0,50 L 38,38 Z',
            width: 180,
            height: 180,
            fill: '#00d4ff',
            visible: true,
          }),
        ],
      });

      const { canvas, width, height } = await renderDocumentToCanvas(doc, null, { scale: 1 });
      expect(width).toBe(1000);
      expect(height).toBe(800);
      expect(canvas).toBe(mockCanvas);
    });
  });
});
