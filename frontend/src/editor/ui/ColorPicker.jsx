import { useState, useEffect, useRef, useCallback } from 'react';
import './ColorPicker.css';

const DEFAULT_SWATCHES = [
  '#D4AF37', // Champagne Gold
  '#F3E5AB', // Soft Gold
  '#FFFFFF', // Pure White
  '#E5E5EA', // Light Silver
  '#9E9EA7', // Medium Gray
  '#1A1A1E', // Charcoal Black
  '#B76E79', // Rose Gold
  '#EF4444', // Ruby Red
  '#F59E0B', // Amber
  '#10B981', // Emerald
  '#3B82F6', // Sapphire Blue
  '#8B5CF6', // Royal Violet
];

const RECENT_COLORS_KEY = 'pixabel:recent-colors';

/**
 * Parse any color string (hex, rgb, rgba) into { r, g, b, a, hex }.
 */
export function parseColor(colorStr) {
  if (!colorStr || colorStr === 'transparent' || colorStr === 'none') {
    return { r: 255, g: 255, b: 255, a: 0, hex: '#FFFFFF' };
  }

  // Handle rgb / rgba
  if (colorStr.startsWith('rgb')) {
    const match = colorStr.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
    if (match) {
      const r = parseInt(match[1], 10);
      const g = parseInt(match[2], 10);
      const b = parseInt(match[3], 10);
      const a = match[4] !== undefined ? parseFloat(match[4]) : 1;
      const hex = `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1).toUpperCase()}`;
      return { r, g, b, a, hex };
    }
  }

  // Handle Hex
  let hex = colorStr.replace('#', '').trim();
  if (hex.length === 3) {
    hex = hex.split('').map((c) => c + c).join('');
  }
  if (hex.length === 8) {
    const r = parseInt(hex.slice(0, 2), 16) || 0;
    const g = parseInt(hex.slice(2, 4), 16) || 0;
    const b = parseInt(hex.slice(4, 6), 16) || 0;
    const a = Math.round((parseInt(hex.slice(6, 8), 16) / 255) * 100) / 100;
    return { r, g, b, a, hex: `#${hex.slice(0, 6).toUpperCase()}` };
  }
  if (hex.length === 6) {
    const r = parseInt(hex.slice(0, 2), 16) || 0;
    const g = parseInt(hex.slice(2, 4), 16) || 0;
    const b = parseInt(hex.slice(4, 6), 16) || 0;
    return { r, g, b, a: 1, hex: `#${hex.toUpperCase()}` };
  }

  return { r: 255, g: 255, b: 255, a: 1, hex: '#FFFFFF' };
}

/**
 * Format { r, g, b, a } back to hex or rgba string.
 */
export function formatColor({ r, g, b, a }) {
  if (a >= 1) {
    return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1).toUpperCase()}`;
  }
  if (a <= 0) return 'transparent';
  return `rgba(${r}, ${g}, ${b}, ${Math.round(a * 100) / 100})`;
}

/**
 * Shared ColorPicker Component.
 * Includes hex field, alpha slider, curated luxury swatches, and recent colors.
 */
export function ColorPicker({
  value = '#FFFFFF',
  onChange,
  onGestureStart,
  onGestureEnd,
  label = 'Color',
  disabled = false,
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [recentColors, setRecentColors] = useState([]);
  const parsed = parseColor(value);
  const [hexInput, setHexInput] = useState(parsed.hex.replace('#', ''));
  const [alpha, setAlpha] = useState(Math.round(parsed.a * 100));

  const popoverRef = useRef(null);
  const triggerRef = useRef(null);

  // Load recent colors from localStorage
  useEffect(() => {
    try {
      const saved = localStorage.getItem(RECENT_COLORS_KEY);
      if (saved) {
        setRecentColors(JSON.parse(saved));
      }
    } catch {
      // ignore
    }
  }, []);

  // Sync internal state when prop value changes
  useEffect(() => {
    const p = parseColor(value);
    setHexInput(p.hex.replace('#', ''));
    setAlpha(Math.round(p.a * 100));
  }, [value]);

  // Close popover when clicking outside
  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e) => {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(e.target) &&
        triggerRef.current &&
        !triggerRef.current.contains(e.target)
      ) {
        setIsOpen(false);
      }
    };
    window.addEventListener('pointerdown', handleClickOutside);
    return () => window.removeEventListener('pointerdown', handleClickOutside);
  }, [isOpen]);

  const saveRecentColor = useCallback((color) => {
    if (!color || color === 'transparent') return;
    setRecentColors((prev) => {
      const next = [color, ...prev.filter((c) => c !== color)].slice(0, 12);
      try {
        localStorage.setItem(RECENT_COLORS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const handleHexChange = (e) => {
    const raw = e.target.value.replace(/[^0-9A-Fa-f]/g, '').slice(0, 6);
    setHexInput(raw);
    if (raw.length === 6) {
      const p = parseColor(`#${raw}`);
      const colorOut = formatColor({ ...p, a: alpha / 100 });
      onChange?.(colorOut);
      saveRecentColor(colorOut);
    }
  };

  const handleNativeColor = (e) => {
    const newHex = e.target.value.toUpperCase();
    const p = parseColor(newHex);
    setHexInput(newHex.replace('#', ''));
    const colorOut = formatColor({ ...p, a: alpha / 100 });
    onChange?.(colorOut);
    saveRecentColor(colorOut);
  };

  const handleAlphaChange = (e) => {
    const newAlpha = parseInt(e.target.value, 10);
    setAlpha(newAlpha);
    const p = parseColor(`#${hexInput}`);
    const colorOut = formatColor({ ...p, a: newAlpha / 100 });
    onChange?.(colorOut);
  };

  const handleSwatchSelect = (swatch) => {
    const p = parseColor(swatch);
    setHexInput(p.hex.replace('#', ''));
    const colorOut = formatColor({ ...p, a: alpha / 100 });
    onChange?.(colorOut);
    saveRecentColor(colorOut);
  };

  return (
    <div className="color-picker-wrap">
      <button
        ref={triggerRef}
        type="button"
        className="color-picker-trigger"
        onClick={() => !disabled && setIsOpen(!isOpen)}
        disabled={disabled}
        aria-label={`${label}: ${value}`}
        aria-expanded={isOpen}
      >
        <div className="color-picker-swatch">
          <div className="color-picker-swatch__color" style={{ backgroundColor: value }} />
        </div>
        <span className="color-picker-label">
          {parsed.a < 1 ? `${parsed.hex} ${Math.round(parsed.a * 100)}%` : parsed.hex}
        </span>
      </button>

      {isOpen && (
        <div ref={popoverRef} className="color-picker-popover" role="dialog" aria-label="Color Picker">
          {/* Native picker + Hex input */}
          <div className="color-picker-native-row">
            <input
              type="color"
              value={parsed.hex}
              onChange={handleNativeColor}
              className="color-picker-native"
              title="Pick custom color"
              aria-label="Pick color"
            />
            <div className="color-picker-hex-wrap">
              <span className="color-picker-hex-prefix">#</span>
              <input
                type="text"
                value={hexInput}
                onChange={handleHexChange}
                maxLength={6}
                className="color-picker-hex-input"
                aria-label="Hex color value"
              />
            </div>
          </div>

          {/* Alpha / Opacity slider */}
          <div className="color-picker-alpha-row">
            <div className="color-picker-alpha-header">
              <span>Opacity</span>
              <span>{alpha}%</span>
            </div>
            <input
              type="range"
              min="0"
              max="100"
              value={alpha}
              onPointerDown={onGestureStart}
              onPointerUp={onGestureEnd}
              onChange={handleAlphaChange}
              className="color-picker-alpha-slider"
              aria-label="Color opacity"
            />
          </div>

          {/* Preset Luxury Swatches */}
          <div>
            <div className="color-picker-section-title">Palette</div>
            <div className="color-picker-swatches-grid">
              {DEFAULT_SWATCHES.map((swatch) => (
                <button
                  key={swatch}
                  type="button"
                  className={`color-picker-swatch-item ${
                    parsed.hex.toUpperCase() === swatch.toUpperCase()
                      ? 'color-picker-swatch-item--active'
                      : ''
                  }`}
                  style={{ backgroundColor: swatch }}
                  onClick={() => handleSwatchSelect(swatch)}
                  title={swatch}
                  aria-label={`Select ${swatch}`}
                />
              ))}
            </div>
          </div>

          {/* Recent Colors */}
          {recentColors.length > 0 && (
            <div>
              <div className="color-picker-section-title">Recent Colors</div>
              <div className="color-picker-swatches-grid">
                {recentColors.map((rc, idx) => (
                  <button
                    key={`${rc}-${idx}`}
                    type="button"
                    className="color-picker-swatch-item"
                    style={{ backgroundColor: rc }}
                    onClick={() => handleSwatchSelect(rc)}
                    title={rc}
                    aria-label={`Recent color ${rc}`}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
