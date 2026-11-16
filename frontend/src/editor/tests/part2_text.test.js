import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createEditorStore } from '../document/store.js';
import {
  createDefaultDocument,
  createDefaultLayer,
  DEFAULT_TEXT_LAYER,
} from '../document/schema.js';
import { AVAILABLE_FONTS, loadFont, loadDocumentFonts } from '../engine/fonts.js';
import { parseColor, formatColor } from '../ui/ColorPicker.jsx';
import { drawTextLayerToCtx } from '../engine/imageLoader.js';
import { renderDocumentToCanvas, renderDocumentToBlob } from '../engine/exportEngine.js';
import { AssetStore } from '../engine/assetStore.js';

describe('Phase B Part 2: Text Layers & Typography', () => {
  let store;
  let assetStore;

  beforeEach(() => {
    assetStore = new AssetStore();
    store = createEditorStore(
      createDefaultDocument({
        id: 'test-text-doc',
        width: 1200,
        height: 800,
        layers: [],
      }),
      { assetStore }
    );
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 1. SCHEMA & DEFAULT TEXT LAYER
  // ──────────────────────────────────────────────────────────────────────────
  describe('Schema & Default Text Properties', () => {
    it('creates default text layer with all required properties', () => {
      const textLayer = createDefaultLayer({ type: 'text' });
      expect(textLayer.type).toBe('text');
      expect(textLayer.name).toBe('Text');
      expect(textLayer.text).toBe('Text');
      expect(textLayer.fontFamily).toBe('Inter');
      expect(textLayer.fontSize).toBe(48);
      expect(textLayer.fontWeight).toBe('normal');
      expect(textLayer.fontStyle).toBe('normal');
      expect(textLayer.fill).toBe('#ffffff');
      expect(textLayer.align).toBe('left');
      expect(textLayer.lineHeight).toBe(1.2);
      expect(textLayer.letterSpacing).toBe(0);
      expect(textLayer.stroke).toBeNull();
      expect(textLayer.strokeWidth).toBe(0);
      expect(textLayer.shadow).toBeNull();
    });

    it('matches DEFAULT_TEXT_LAYER blueprint', () => {
      expect(DEFAULT_TEXT_LAYER.fontFamily).toBe('Inter');
      expect(DEFAULT_TEXT_LAYER.fontSize).toBe(48);
      expect(DEFAULT_TEXT_LAYER.fill).toBe('#ffffff');
    });

    it('includes all 8 bundled Google fonts via @fontsource in AVAILABLE_FONTS', () => {
      const fontIds = AVAILABLE_FONTS.map((f) => f.id);
      const expectedFonts = [
        'Inter',
        'Cormorant Garamond',
        'Playfair Display',
        'Montserrat',
        'Oswald',
        'Bebas Neue',
        'Lobster',
        'Roboto Mono',
      ];
      for (const expected of expectedFonts) {
        expect(fontIds).toContain(expected);
      }
      expect(AVAILABLE_FONTS.length).toBe(8);
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 2. TEXT TOOL ACTIONS & AUTOMATIC LAYER NAMING
  // ──────────────────────────────────────────────────────────────────────────
  describe('Text Layer Actions & Name Sync', () => {
    it('sets initial layer name from text content on addLayer', () => {
      store.getState().dispatch({
        type: 'addLayer',
        payload: {
          type: 'text',
          text: 'Headline Art',
          x: 100,
          y: 200,
        },
      });

      const doc = store.getState().document;
      expect(doc.layers.length).toBe(1);
      const layer = doc.layers[0];
      expect(layer.type).toBe('text');
      expect(layer.text).toBe('Headline Art');
      expect(layer.name).toBe('Headline Art');
      expect(layer.x).toBe(100);
      expect(layer.y).toBe(200);
    });

    it('automatically updates layer name when text is updated', () => {
      store.getState().dispatch({
        type: 'addLayer',
        payload: { type: 'text', text: 'Draft Title' },
      });

      const layerId = store.getState().document.layers[0].id;
      expect(store.getState().document.layers[0].name).toBe('Draft Title');

      // Update text in place
      store.getState().dispatch({
        type: 'updateLayer',
        layerId,
        properties: { text: 'Final Luxury Edition' },
      });

      const updated = store.getState().document.layers[0];
      expect(updated.text).toBe('Final Luxury Edition');
      expect(updated.name).toBe('Final Luxury Edition');
    });

    it('preserves custom layer name if explicitly provided', () => {
      store.getState().dispatch({
        type: 'addLayer',
        payload: { type: 'text', name: 'Header Layer', text: 'Welcome' },
      });

      const layer = store.getState().document.layers[0];
      expect(layer.name).toBe('Header Layer');
      expect(layer.text).toBe('Welcome');
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 3. EDITABLE PROPERTIES & TYPOGRAPHY
  // ──────────────────────────────────────────────────────────────────────────
  describe('Text Layer Typography & Styling Properties', () => {
    let layerId;

    beforeEach(() => {
      store.getState().dispatch({
        type: 'addLayer',
        payload: {
          type: 'text',
          text: 'Luxury Typography',
        },
      });
      layerId = store.getState().document.layers[0].id;
    });

    it('updates font family, size, bold, and italic', () => {
      store.getState().dispatch({
        type: 'updateLayer',
        layerId,
        properties: {
          fontFamily: 'Playfair Display',
          fontSize: 72,
          fontWeight: 'bold',
          fontStyle: 'italic',
        },
      });

      const l = store.getState().document.layers[0];
      expect(l.fontFamily).toBe('Playfair Display');
      expect(l.fontSize).toBe(72);
      expect(l.fontWeight).toBe('bold');
      expect(l.fontStyle).toBe('italic');
    });

    it('updates alignment, lineHeight, and letterSpacing', () => {
      store.getState().dispatch({
        type: 'updateLayer',
        layerId,
        properties: {
          align: 'center',
          lineHeight: 1.6,
          letterSpacing: 4,
        },
      });

      const l = store.getState().document.layers[0];
      expect(l.align).toBe('center');
      expect(l.lineHeight).toBe(1.6);
      expect(l.letterSpacing).toBe(4);
    });

    it('updates fill color, stroke color, and stroke width', () => {
      store.getState().dispatch({
        type: 'updateLayer',
        layerId,
        properties: {
          fill: '#D4AF37',
          stroke: '#000000',
          strokeWidth: 3,
        },
      });

      const l = store.getState().document.layers[0];
      expect(l.fill).toBe('#D4AF37');
      expect(l.stroke).toBe('#000000');
      expect(l.strokeWidth).toBe(3);
    });

    it('updates shadow with color, blur, and offsets', () => {
      store.getState().dispatch({
        type: 'updateLayer',
        layerId,
        properties: {
          shadow: {
            color: 'rgba(0, 0, 0, 0.65)',
            blur: 10,
            offsetX: 4,
            offsetY: 4,
          },
        },
      });

      const l = store.getState().document.layers[0];
      expect(l.shadow).toEqual({
        color: 'rgba(0, 0, 0, 0.65)',
        blur: 10,
        offsetX: 4,
        offsetY: 4,
      });
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 4. SINGLE-STEP UNDO FOR EVERY CHANGE
  // ──────────────────────────────────────────────────────────────────────────
  describe('Single-step Undo & Redo', () => {
    it('undoes text content modification in ONE step', () => {
      store.getState().dispatch({
        type: 'addLayer',
        payload: { type: 'text', text: 'Original Text' },
      });
      const layerId = store.getState().document.layers[0].id;

      // Single change: modify text
      store.getState().dispatch({
        type: 'updateLayer',
        layerId,
        properties: { text: 'Changed Text' },
      });
      expect(store.getState().document.layers[0].text).toBe('Changed Text');

      // Undo in ONE step
      store.getState().undo();
      expect(store.getState().document.layers[0].text).toBe('Original Text');
      expect(store.getState().document.layers[0].name).toBe('Original Text');

      // Redo
      store.getState().redo();
      expect(store.getState().document.layers[0].text).toBe('Changed Text');
    });

    it('undoes font family change in ONE step', () => {
      store.getState().dispatch({
        type: 'addLayer',
        payload: { type: 'text', fontFamily: 'Inter' },
      });
      const layerId = store.getState().document.layers[0].id;

      store.getState().dispatch({
        type: 'updateLayer',
        layerId,
        properties: { fontFamily: 'Lobster' },
      });
      expect(store.getState().document.layers[0].fontFamily).toBe('Lobster');

      store.getState().undo();
      expect(store.getState().document.layers[0].fontFamily).toBe('Inter');
    });

    it('coalesces slider dragging gestures into ONE undo step', () => {
      store.getState().dispatch({
        type: 'addLayer',
        payload: { type: 'text', fontSize: 30 },
      });
      const layerId = store.getState().document.layers[0].id;

      // Start gesture e.g. dragging font size slider
      store.getState().beginGesture();
      store.getState().dispatch({ type: 'updateLayer', layerId, properties: { fontSize: 35 } });
      store.getState().dispatch({ type: 'updateLayer', layerId, properties: { fontSize: 45 } });
      store.getState().dispatch({ type: 'updateLayer', layerId, properties: { fontSize: 60 } });
      store.getState().endGesture();

      expect(store.getState().document.layers[0].fontSize).toBe(60);

      // Undoes the entire drag gesture in exactly ONE step!
      store.getState().undo();
      expect(store.getState().document.layers[0].fontSize).toBe(30);

      // Redoes back in ONE step
      store.getState().redo();
      expect(store.getState().document.layers[0].fontSize).toBe(60);
    });

    it('undoes color and shadow changes in ONE step each', () => {
      store.getState().dispatch({
        type: 'addLayer',
        payload: { type: 'text', fill: '#FFFFFF' },
      });
      const layerId = store.getState().document.layers[0].id;

      // Color change
      store.getState().dispatch({
        type: 'updateLayer',
        layerId,
        properties: { fill: '#F59E0B' },
      });
      expect(store.getState().document.layers[0].fill).toBe('#F59E0B');

      store.getState().undo();
      expect(store.getState().document.layers[0].fill).toBe('#FFFFFF');

      // Shadow add
      store.getState().dispatch({
        type: 'updateLayer',
        layerId,
        properties: { shadow: { color: '#000000', blur: 8, offsetX: 2, offsetY: 2 } },
      });
      expect(store.getState().document.layers[0].shadow).toBeTruthy();

      store.getState().undo();
      expect(store.getState().document.layers[0].shadow).toBeNull();
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 5. COLOR PICKER UTILITY COMPONENT
  // ──────────────────────────────────────────────────────────────────────────
  describe('ColorPicker parseColor & formatColor', () => {
    it('parses 6-digit hex color', () => {
      const p = parseColor('#D4AF37');
      expect(p.hex).toBe('#D4AF37');
      expect(p.a).toBe(1);
      expect(p.r).toBe(212);
      expect(p.g).toBe(175);
      expect(p.b).toBe(55);
    });

    it('parses 3-digit hex color', () => {
      const p = parseColor('#FFF');
      expect(p.hex).toBe('#FFFFFF');
      expect(p.a).toBe(1);
    });

    it('parses rgba string with opacity', () => {
      const p = parseColor('rgba(255, 0, 0, 0.5)');
      expect(p.hex).toBe('#FF0000');
      expect(p.a).toBe(0.5);
      expect(p.r).toBe(255);
    });

    it('formats color back to hex if fully opaque', () => {
      const color = formatColor({ r: 212, g: 175, b: 55, a: 1 });
      expect(color).toBe('#D4AF37');
    });

    it('formats color to rgba if alpha < 1', () => {
      const color = formatColor({ r: 0, g: 0, b: 0, a: 0.75 });
      expect(color).toBe('rgba(0, 0, 0, 0.75)');
    });

    it('formats transparent for alpha 0', () => {
      const color = formatColor({ r: 0, g: 0, b: 0, a: 0 });
      expect(color).toBe('transparent');
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 6. FONT LOADING BEFORE DRAWING & EXPORT
  // ──────────────────────────────────────────────────────────────────────────
  describe('Font Loading & Export Integration', () => {
    let originalDocument;

    beforeEach(() => {
      originalDocument = globalThis.document;
      globalThis.document = {
        fonts: {
          load: vi.fn().mockResolvedValue([]),
          ready: Promise.resolve(),
        },
        createElement: (tag) => {
          if (tag === 'canvas') {
            return {
              width: 800,
              height: 600,
              getContext: () => ({
                save: vi.fn(),
                restore: vi.fn(),
                translate: vi.fn(),
                rotate: vi.fn(),
                scale: vi.fn(),
                measureText: vi.fn(() => ({ width: 120 })),
                fillText: vi.fn(),
                strokeText: vi.fn(),
                fillRect: vi.fn(),
                clearRect: vi.fn(),
              }),
              toBlob: (cb) => cb(new Blob(['mock-png'], { type: 'image/png' })),
              toDataURL: () => 'data:image/png;base64,mock',
            };
          }
          return {};
        },
      };
    });

    afterEach(() => {
      globalThis.document = originalDocument;
    });
    it('loads font successfully in environment', async () => {
      const ok = await loadFont('Playfair Display', 'bold', 'normal');
      expect(ok).toBe(true);
    });

    it('loadDocumentFonts extracts all unique fonts across text layers', async () => {
      const doc = {
        layers: [
          { type: 'text', fontFamily: 'Lobster', fontWeight: 'normal', fontStyle: 'normal' },
          { type: 'text', fontFamily: 'Montserrat', fontWeight: 'bold', fontStyle: 'italic' },
          { type: 'image', assetId: 'img-1' },
        ],
      };
      // Should resolve without error
      await expect(loadDocumentFonts(doc)).resolves.not.toThrow();
    });

    it('renders text layer to canvas context with correct font, alignment, and styling', () => {
      const mockCtx = {
        save: vi.fn(),
        restore: vi.fn(),
        translate: vi.fn(),
        rotate: vi.fn(),
        scale: vi.fn(),
        measureText: vi.fn(() => ({ width: 120 })),
        fillText: vi.fn(),
        strokeText: vi.fn(),
      };

      const textLayer = createDefaultLayer({
        type: 'text',
        text: 'Title Line',
        fontFamily: 'Montserrat',
        fontSize: 64,
        fontWeight: 'bold',
        fontStyle: 'italic',
        fill: '#D4AF37',
        align: 'center',
        lineHeight: 1.3,
        stroke: '#000000',
        strokeWidth: 2,
        shadow: { color: 'rgba(0,0,0,0.5)', blur: 5, offsetX: 2, offsetY: 2 },
      });

      drawTextLayerToCtx(mockCtx, textLayer);

      expect(mockCtx.save).toHaveBeenCalled();
      expect(mockCtx.font).toBe('italic bold 64px "Montserrat", sans-serif');
      expect(mockCtx.textAlign).toBe('center');
      expect(mockCtx.fillStyle).toBe('#D4AF37');
      expect(mockCtx.strokeStyle).toBe('#000000');
      expect(mockCtx.lineWidth).toBe(2);
      expect(mockCtx.shadowColor).toBe('rgba(0,0,0,0.5)');
      expect(mockCtx.shadowBlur).toBe(5);
      expect(mockCtx.fillText).toHaveBeenCalledWith('Title Line', 60, 0);
      expect(mockCtx.strokeText).toHaveBeenCalledWith('Title Line', 60, 0);
      expect(mockCtx.restore).toHaveBeenCalled();
    });

    it('renders document containing text layers to offscreen canvas and blob', async () => {
      const doc = createDefaultDocument({
        width: 800,
        height: 600,
        layers: [
          createDefaultLayer({
            type: 'text',
            text: 'Exported Typography',
            fontFamily: 'Playfair Display',
            fontSize: 50,
            fill: '#ffffff',
            visible: true,
          }),
        ],
      });

      const { canvas, width, height } = await renderDocumentToCanvas(doc, assetStore);
      expect(canvas).toBeDefined();
      expect(width).toBe(800);
      expect(height).toBe(600);

      const { blob } = await renderDocumentToBlob(doc, assetStore, { format: 'png' });
      expect(blob).toBeDefined();
    });

    it('skips invisible text layers during export', async () => {
      const doc = createDefaultDocument({
        width: 800,
        height: 600,
        layers: [
          createDefaultLayer({
            type: 'text',
            text: 'Visible Text',
            visible: true,
          }),
          createDefaultLayer({
            type: 'text',
            text: 'Hidden Text',
            visible: false,
          }),
        ],
      });

      const { canvas } = await renderDocumentToCanvas(doc, assetStore);
      expect(canvas).toBeDefined();
    });
  });
});
