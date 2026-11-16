/**
 * @module Font registry and loader for Pixabel text layers.
 * Bundles 8 luxury and editorial Google fonts via @fontsource.
 */

import '@fontsource/inter';
import '@fontsource/cormorant-garamond';
import '@fontsource/playfair-display';
import '@fontsource/montserrat';
import '@fontsource/oswald';
import '@fontsource/bebas-neue';
import '@fontsource/lobster';
import '@fontsource/roboto-mono';

export const AVAILABLE_FONTS = [
  { id: 'Inter', name: 'Inter', category: 'Sans-Serif' },
  { id: 'Cormorant Garamond', name: 'Cormorant Garamond', category: 'Serif' },
  { id: 'Playfair Display', name: 'Playfair Display', category: 'Serif' },
  { id: 'Montserrat', name: 'Montserrat', category: 'Sans-Serif' },
  { id: 'Oswald', name: 'Oswald', category: 'Display' },
  { id: 'Bebas Neue', name: 'Bebas Neue', category: 'Display' },
  { id: 'Lobster', name: 'Lobster', category: 'Handwriting' },
  { id: 'Roboto Mono', name: 'Roboto Mono', category: 'Monospace' },
];

/**
 * Ensure a font with specific weight and style is loaded in the browser.
 * Uses document.fonts.load and awaits document.fonts.ready.
 *
 * @param {string} fontFamily
 * @param {string|number} [fontWeight='normal']
 * @param {string} [fontStyle='normal']
 * @returns {Promise<boolean>}
 */
export async function loadFont(fontFamily, fontWeight = 'normal', fontStyle = 'normal') {
  if (typeof document === 'undefined' || !document.fonts?.load) {
    return true;
  }

  try {
    const weight = fontWeight === 'bold' ? '700' : String(fontWeight || '400');
    const style = fontStyle || 'normal';
    const cleanFamily = (fontFamily || 'Inter').replace(/['"]/g, '');
    const fontSpec = `${style} ${weight} 16px "${cleanFamily}"`;
    await document.fonts.load(fontSpec);
    if (document.fonts.ready) {
      await document.fonts.ready;
    }
    return true;
  } catch (err) {
    console.warn(`[Fonts] Failed to load font "${fontFamily}":`, err);
    return false;
  }
}

/**
 * Load all fonts referenced across text layers in a document.
 * Must be called before drawing and before export so exports render correctly.
 *
 * @param {object} doc - Document object
 * @returns {Promise<void>}
 */
export async function loadDocumentFonts(doc) {
  if (!doc || !Array.isArray(doc.layers)) return;

  const textLayers = doc.layers.filter((l) => l.type === 'text');
  if (textLayers.length === 0) return;

  const promises = textLayers.map((l) =>
    loadFont(l.fontFamily || 'Inter', l.fontWeight || 'normal', l.fontStyle || 'normal')
  );

  await Promise.all(promises);

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready;
  }
}
