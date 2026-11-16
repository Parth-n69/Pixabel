import { useState, useMemo } from 'react';
import { STICKERS, STICKER_CATEGORIES } from '../engine/stickers.js';
import { createDefaultLayer } from '../document/schema.js';
import './StickersPanel.css';

/**
 * StickersPanel — Luxury vector sticker picker.
 * Displays 24 handcrafted, 100% original SVG stickers across 6 categories.
 * Clicking a sticker places it as a vector shape layer centered on the canvas.
 */
export function StickersPanel({ store }) {
  const [activeCategory, setActiveCategory] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');

  const filteredStickers = useMemo(() => {
    let list = STICKERS;
    if (activeCategory !== 'all') {
      list = list.filter((s) => s.category === activeCategory);
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter((s) => s.name.toLowerCase().includes(q) || s.category.toLowerCase().includes(q));
    }
    return list;
  }, [activeCategory, searchQuery]);

  const handleAddSticker = (sticker) => {
    const doc = store.getState().document;
    const w = 200;
    const h = 200;
    const x = Math.round((doc.width - w) / 2);
    const y = Math.round((doc.height - h) / 2);

    const newLayer = createDefaultLayer({
      type: 'shape',
      name: sticker.name,
      shape: 'sticker',
      shapeKind: 'sticker',
      stickerId: sticker.id,
      svgPath: sticker.path,
      viewBox: sticker.viewBox || '0 0 100 100',
      x,
      y,
      width: w,
      height: h,
      fill: '#d4af37',
      stroke: '#000000',
      strokeWidth: 0,
    });

    store.getState().dispatch({
      type: 'addLayer',
      payload: newLayer,
    });

    store.getState().setSelectedLayerId(newLayer.id);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('pixabel:toast', {
          detail: { message: `Added ${sticker.name}`, type: 'success' },
        })
      );
    }
  };

  return (
    <div className="stickers-panel" role="region" aria-label="Stickers">
      <div className="stickers-panel__header">
        <h3 className="stickers-panel__title">Original Vector Stickers</h3>
        <span className="stickers-panel__count">{filteredStickers.length} available</span>
      </div>

      {/* Search Input */}
      <div className="stickers-panel__search-row">
        <input
          type="text"
          className="stickers-panel__search-input"
          placeholder="Search stickers…"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          aria-label="Search stickers"
        />
        {searchQuery && (
          <button
            type="button"
            className="stickers-panel__search-clear"
            onClick={() => setSearchQuery('')}
            aria-label="Clear search"
          >
            ×
          </button>
        )}
      </div>

      {/* Category Pills */}
      <div className="stickers-panel__categories" role="tablist" aria-label="Sticker Categories">
        {STICKER_CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            type="button"
            role="tab"
            aria-selected={activeCategory === cat.id}
            className={`stickers-panel__cat-btn ${activeCategory === cat.id ? 'stickers-panel__cat-btn--active' : ''}`}
            onClick={() => setActiveCategory(cat.id)}
          >
            {cat.label}
          </button>
        ))}
      </div>

      {/* Sticker Grid */}
      <div className="stickers-panel__grid">
        {filteredStickers.map((sticker) => (
          <button
            key={sticker.id}
            type="button"
            className="stickers-panel__item"
            title={`Add ${sticker.name}`}
            onClick={() => handleAddSticker(sticker)}
            aria-label={`Add ${sticker.name} sticker`}
          >
            <div className="stickers-panel__preview">
              <svg
                viewBox={sticker.viewBox || '0 0 100 100'}
                className="stickers-panel__svg"
                aria-hidden="true"
              >
                <path
                  d={sticker.path}
                  fill="#d4af37"
                  stroke="#ffffff"
                  strokeWidth="0.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
            <span className="stickers-panel__item-name">{sticker.name}</span>
          </button>
        ))}

        {filteredStickers.length === 0 && (
          <div className="stickers-panel__empty">
            <p>No stickers found matching "{searchQuery}"</p>
          </div>
        )}
      </div>
    </div>
  );
}
