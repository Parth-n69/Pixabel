/**
 * @module colorManager.js
 * Central shared color state and recent colors management across all Pixabel tools:
 * - ColorPicker
 * - Brush & Eraser
 * - Paint Bucket
 * - Eyedropper
 * - Shape fills & strokes
 * - Fill layers
 */

export const RECENT_COLORS_KEY = 'pixabel:recent-colors';

const DEFAULT_RECENT_COLORS = Object.freeze([
  '#D4AF37', // Champagne Gold
  '#FFFFFF', // White
  '#1A1A1E', // Charcoal Black
  '#F59E0B', // Amber
  '#EF4444', // Ruby Red
  '#3B82F6', // Sapphire Blue
  '#10B981', // Emerald
  '#8B5CF6', // Violet
]);

let _memoryRecentColors = null;
const _subscribers = new Set();

/**
 * Get the list of recent colors (up to 12).
 *
 * @returns {string[]}
 */
export function getRecentColors() {
  if (_memoryRecentColors) {
    return [..._memoryRecentColors];
  }

  if (typeof localStorage !== 'undefined') {
    try {
      const saved = localStorage.getItem(RECENT_COLORS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          _memoryRecentColors = parsed.slice(0, 12);
          return [..._memoryRecentColors];
        }
      }
    } catch {
      // fallback to memory
    }
  }

  _memoryRecentColors = [...DEFAULT_RECENT_COLORS];
  return [..._memoryRecentColors];
}

/**
 * Add a color to the shared recent colors list.
 * Automatically dedupes and puts the newest color at index 0.
 *
 * @param {string} color
 * @returns {string[]}
 */
export function addRecentColor(color) {
  if (!color || color === 'transparent' || color === 'none') {
    return getRecentColors();
  }

  const current = getRecentColors();
  const normalized = color.startsWith('#') ? color.toUpperCase() : color;
  const filtered = current.filter((c) => c.toUpperCase() !== normalized.toUpperCase());
  const updated = [normalized, ...filtered].slice(0, 12);
  _memoryRecentColors = updated;

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(RECENT_COLORS_KEY, JSON.stringify(updated));
    } catch {
      // ignore
    }
  }

  // Notify memory subscribers
  for (const cb of _subscribers) {
    try {
      cb(updated);
    } catch (e) {
      console.warn('[ColorManager] Subscriber error:', e);
    }
  }

  // Notify across window components
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('pixabel:recent-colors-changed', {
        detail: { recentColors: updated, addedColor: normalized },
      })
    );
  }

  return updated;
}

/**
 * Subscribe to recent color list changes.
 *
 * @param {(colors: string[]) => void} callback
 * @returns {() => void} unsubscribe function
 */
export function subscribeRecentColors(callback) {
  _subscribers.add(callback);
  return () => {
    _subscribers.delete(callback);
  };
}
