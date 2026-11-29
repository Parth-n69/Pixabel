import { useEffect, useState, useRef, useCallback, startTransition } from 'react';
import {
  loadImageIntoEditor,
  mergeLayersDown,
  flattenAllLayers,
  mergeGroupLayers,
} from '../engine/imageLoader.js';
import { isGradient, gradientToCss } from '../engine/gradients.js';
import { getLayerDepth } from '../document/schema.js';

/**
 * LayersPanel — layer list with thumbnails, reorder, rename, visibility,
 * lock, and action buttons.  Top layer first.
 */
export function LayersPanel({
  store,
  assetStore,
  viewportRef,
  onNewPaintLayer,
  onNewFillLayer,
}) {
  const [layers, setLayers] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [multiSelectedIds, setMultiSelectedIds] = useState([]);
  const [editingMaskLayerId, setEditingMaskLayerId] = useState(null);
  const [hasSelection, setHasSelection] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [editName, setEditName] = useState('');
  const [dragIdx, setDragIdx] = useState(null);
  const [dragOverIdx, setDragOverIdx] = useState(null);
  const [isMaskMenuOpen, setIsMaskMenuOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState(null);
  const renameRef = useRef(null);
  const maskMenuRef = useRef(null);

  useEffect(() => {
    const closeMenus = (e) => {
      if (isMaskMenuOpen && maskMenuRef.current && !maskMenuRef.current.contains(e.target)) {
        setIsMaskMenuOpen(false);
      }
      if (contextMenu) {
        setContextMenu(null);
      }
    };
    window.addEventListener('mousedown', closeMenus);
    return () => window.removeEventListener('mousedown', closeMenus);
  }, [isMaskMenuOpen, contextMenu]);

  // Subscribe to store (selective update so canvas transforms don't re-render layer list)
  useEffect(() => {
    const update = (state) => {
      setLayers((prev) => {
        const next = state.document.layers;
        if (
          prev.length === next.length &&
          prev.every((l, i) => {
            const nl = next[next.length - 1 - i];
            return (
              l.id === nl.id &&
              l.name === nl.name &&
              l.text === nl.text &&
              l.type === nl.type &&
              l.visible === nl.visible &&
              l.locked === nl.locked &&
              l.assetId === nl.assetId &&
              l.clipToBelow === nl.clipToBelow &&
              l.parentId === nl.parentId &&
              l.expanded === nl.expanded &&
              JSON.stringify(l.mask) === JSON.stringify(nl.mask) &&
              (isGradient(l.fill) ? JSON.stringify(l.fill) === JSON.stringify(nl.fill) : l.fill === nl.fill)
            );
          })
        ) {
          return prev;
        }
        return [...next].reverse();
      });
      setSelectedId((prev) => (prev === state.selectedLayerId ? prev : state.selectedLayerId));
      setEditingMaskLayerId((prev) =>
        prev === state.editingMaskLayerId ? prev : state.editingMaskLayerId
      );
      const nextHasSel = Boolean(state.selection);
      setHasSelection((prev) => (prev === nextHasSel ? prev : nextHasSel));
    };
    update(store.getState());
    return store.subscribe(update);
  }, [store]);

  const dispatch = useCallback(
    (action) => store.getState().dispatch(action),
    [store],
  );

  const select = useCallback(
    (id) => {
      startTransition(() => {
        store.getState().setSelectedLayerId(id);
      });
    },
    [store],
  );

  // ── Rename ──────────────────────────────────────────────────

  const startRename = (layer) => {
    setEditingId(layer.id);
    setEditName(layer.name);
    setTimeout(() => renameRef.current?.select(), 0);
  };

  const commitRename = () => {
    if (editingId && editName.trim()) {
      dispatch({ type: 'renameLayer', layerId: editingId, name: editName.trim() });
    }
    setEditingId(null);
  };

  // ── Drag-and-drop reorder ──────────────────────────────────

  const handleDragStart = (e, idx) => {
    setDragIdx(idx);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', ''); // required by Firefox
  };

  const handleDragOver = (e, idx) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDragOverIdx(idx);
  };

  const handleDrop = (e, dropIdx) => {
    e.preventDefault();
    if (dragIdx === null || dragIdx === dropIdx) {
      setDragIdx(null);
      setDragOverIdx(null);
      return;
    }
    const draggedLayer = layers[dragIdx];
    const targetLayer = layers[dropIdx];
    const docLength = layers.length;
    const toDoc = docLength - 1 - dropIdx;

    if (targetLayer.type === 'group') {
      // Drop onto a group header -> place inside that group
      try {
        dispatch({
          type: 'setLayerParent',
          layerId: draggedLayer.id,
          parentId: targetLayer.id,
        });
      } catch {
        // Ignore if max depth exceeded
      }
    } else if ((draggedLayer.parentId ?? null) !== (targetLayer.parentId ?? null)) {
      // Dragged across group boundary -> move into target layer's parent
      try {
        dispatch({
          type: 'setLayerParent',
          layerId: draggedLayer.id,
          parentId: targetLayer.parentId ?? null,
          toIndex: toDoc,
        });
      } catch {
        // Ignore if max depth exceeded
      }
    } else {
      dispatch({ type: 'reorderLayer', layerId: draggedLayer.id, toIndex: toDoc });
    }
    setDragIdx(null);
    setDragOverIdx(null);
  };

  const handleDragEnd = () => {
    setDragIdx(null);
    setDragOverIdx(null);
  };

  // ── Move up/down (keyboard accessible) ──────────────────────

  const moveUp = (layer) => {
    const docIdx = store.getState().document.layers.findIndex((l) => l.id === layer.id);
    if (docIdx < store.getState().document.layers.length - 1) {
      dispatch({ type: 'reorderLayer', layerId: layer.id, toIndex: docIdx + 1 });
    }
  };

  const moveDown = (layer) => {
    const docIdx = store.getState().document.layers.findIndex((l) => l.id === layer.id);
    if (docIdx > 0) {
      dispatch({ type: 'reorderLayer', layerId: layer.id, toIndex: docIdx - 1 });
    }
  };

  // ── Action buttons ──────────────────────────────────────────

  const handleAddImage = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      await loadImageIntoEditor(file, assetStore, store);
    };
    input.click();
  };

  const handleDuplicate = () => {
    if (!selectedId) return;
    dispatch({ type: 'duplicateLayer', layerId: selectedId });
  };

  const handleDelete = () => {
    if (!selectedId) return;
    dispatch({ type: 'deleteLayer', layerId: selectedId });
    // Select next layer
    const doc = store.getState().document;
    if (doc.layers.length > 0) {
      select(doc.layers[doc.layers.length - 1].id);
    } else {
      select(null);
    }
  };

  const handleMergeDown = async () => {
    if (!selectedId) return;
    const docIdx = store.getState().document.layers.findIndex((l) => l.id === selectedId);
    if (docIdx <= 0) return;
    await mergeLayersDown(store, assetStore, selectedId);
  };

  const handleFlatten = async () => {
    await flattenAllLayers(store, assetStore);
  };

  // Can merge down if selected is above index 0
  const canMerge = (() => {
    if (!selectedId) return false;
    const doc = store.getState().document;
    const idx = doc.layers.findIndex((l) => l.id === selectedId);
    return idx > 0;
  })();

  // ── Thumbnail helper ────────────────────────────────────────

  const getThumbnailUrl = (layer) => {
    if (!layer.assetId) return null;
    return assetStore.getUrl(layer.assetId);
  };

  const getMaskThumbnailUrl = (layer) => {
    if (!layer.mask?.assetId) return null;
    return assetStore.getUrl(layer.mask.assetId);
  };

  const handleAddMask = async (layerId, mode) => {
    if (!layerId) return;
    await viewportRef?.current?.adapter?.addLayerMask(layerId, mode);
    setIsMaskMenuOpen(false);
    setContextMenu(null);
  };

  const handleToggleMaskEnabled = (layer) => {
    if (!layer?.mask) return;
    dispatch({
      type: 'setLayerMask',
      layerId: layer.id,
      mask: { ...layer.mask, enabled: !layer.mask.enabled },
    });
    setContextMenu(null);
  };

  const handleInvertMask = async (layerId) => {
    await viewportRef?.current?.adapter?.invertLayerMask(layerId);
    setIsMaskMenuOpen(false);
    setContextMenu(null);
  };

  const handleApplyMask = async (layerId) => {
    await viewportRef?.current?.adapter?.applyLayerMask(layerId);
    setIsMaskMenuOpen(false);
    setContextMenu(null);
  };

  const handleDeleteMask = (layerId) => {
    dispatch({ type: 'setLayerMask', layerId, mask: null });
    if (editingMaskLayerId === layerId) {
      store.getState().setEditingMaskLayerId(null);
    }
    setIsMaskMenuOpen(false);
    setContextMenu(null);
  };

  const handleToggleClip = (layer, idxInReversedList) => {
    if (!layer) return;
    // Cannot clip the bottom-most layer (last in reversed top-first list)
    if (idxInReversedList >= layers.length - 1) return;
    dispatch({
      type: 'setClipToBelow',
      layerId: layer.id,
      clipToBelow: !layer.clipToBelow,
    });
    setContextMenu(null);
  };

  const selectedLayer = layers.find((l) => l.id === selectedId) || null;
  const selectedRevIdx = layers.findIndex((l) => l.id === selectedId);
  const canClipSelected = Boolean(selectedLayer && selectedRevIdx !== -1 && selectedRevIdx < layers.length - 1);

  const isAnyAncestorCollapsed = (layer) => {
    if (!layer?.parentId) return false;
    const byId = new Map(layers.map((l) => [l.id, l]));
    let cur = byId.get(layer.parentId);
    const seen = new Set();
    while (cur && !seen.has(cur.id)) {
      if (cur.expanded === false) return true;
      seen.add(cur.id);
      cur = cur.parentId ? byId.get(cur.parentId) : null;
    }
    return false;
  };

  const handleGroupSelected = () => {
    const ids =
      multiSelectedIds.length > 0
        ? multiSelectedIds
        : selectedId
        ? [selectedId]
        : [];
    if (ids.length === 0) return;
    const groupId = `group-${Date.now()}`;
    try {
      dispatch({ type: 'groupLayers', layerIds: ids, groupId });
      setMultiSelectedIds([]);
      select(groupId);
    } catch {
      // Max nesting depth reached
    }
  };

  const handleUngroupSelected = (groupId) => {
    const targetId = groupId || selectedId;
    if (!targetId) return;
    dispatch({ type: 'ungroupLayers', groupId: targetId });
    setContextMenu(null);
  };

  const handleMergeGroup = async (groupId) => {
    const targetId = groupId || selectedId;
    if (!targetId) return;
    setContextMenu(null);
    await mergeGroupLayers(store, assetStore, targetId);
  };

  // ── Render ──────────────────────────────────────────────────

  return (
    <div className="layers-panel" role="region" aria-label="Layers">
      <div className="layers-panel__header">
        <span className="layers-panel__title">Layers</span>
      </div>

      {layers.length === 0 ? (
        <div className="layers-panel__empty">
          <p>No layers yet</p>
          <button className="editor-btn editor-btn--gold" onClick={handleAddImage}>
            + Add Image
          </button>
          {onNewPaintLayer && (
            <button className="editor-btn" onClick={onNewPaintLayer} style={{ marginTop: '8px' }}>
              + Paint Layer
            </button>
          )}
          {onNewFillLayer && (
            <button className="editor-btn" onClick={() => onNewFillLayer('gradient')} style={{ marginTop: '8px' }}>
              + Fill Background
            </button>
          )}
        </div>
      ) : (
        <ul className="layers-panel__list" role="listbox" aria-label="Layer list">
          {layers.map((layer, idx) => {
            if (isAnyAncestorCollapsed(layer)) return null;
            const depth = getLayerDepth(layers, layer.id);
            const isSelected = layer.id === selectedId || multiSelectedIds.includes(layer.id);
            const isEditingMask = layer.id === selectedId && editingMaskLayerId === layer.id && Boolean(layer.mask);
            const isDragTarget = dragOverIdx === idx && dragIdx !== idx;
            const maskThumbUrl = getMaskThumbnailUrl(layer);

            return (
              <li
                key={layer.id}
                role="option"
                aria-selected={isSelected}
                className={
                  'layers-panel__item' +
                  (isSelected ? ' layers-panel__item--selected' : '') +
                  (layer.clipToBelow ? ' layers-panel__item--clipped' : '') +
                  (isDragTarget ? ' layers-panel__item--dragover' : '') +
                  (dragIdx === idx ? ' layers-panel__item--dragging' : '')
                }
                style={{ paddingLeft: `${8 + depth * 14 + (layer.clipToBelow ? 10 : 0)}px` }}
                onClick={(e) => {
                  if (e.altKey && idx < layers.length - 1) {
                    e.stopPropagation();
                    handleToggleClip(layer, idx);
                    return;
                  }
                  if (e.ctrlKey || e.metaKey) {
                    e.stopPropagation();
                    setMultiSelectedIds((prev) => {
                      const base = prev.length ? prev : (selectedId ? [selectedId] : []);
                      return base.includes(layer.id)
                        ? base.filter((id) => id !== layer.id)
                        : [...base, layer.id];
                    });
                    select(layer.id);
                    return;
                  }
                  setMultiSelectedIds([]);
                  select(layer.id);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  select(layer.id);
                  setContextMenu({ x: e.clientX, y: e.clientY, layerId: layer.id });
                }}
                draggable
                onDragStart={(e) => handleDragStart(e, idx)}
                onDragOver={(e) => handleDragOver(e, idx)}
                onDrop={(e) => handleDrop(e, idx)}
                onDragEnd={handleDragEnd}
              >
                {layer.type === 'group' && (
                  <button
                    type="button"
                    className="layers-panel__ctrl-btn"
                    style={{ marginRight: '-2px', fontSize: '10px' }}
                    title={layer.expanded !== false ? 'Collapse group' : 'Expand group'}
                    aria-label={`${layer.expanded !== false ? 'Collapse' : 'Expand'} ${layer.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      dispatch({ type: 'toggleGroupExpanded', groupId: layer.id });
                    }}
                  >
                    {layer.expanded !== false ? '▾' : '▸'}
                  </button>
                )}

                {layer.clipToBelow && (
                  <span className="layers-panel__clip-arrow" title="Clipped to layer below">
                    ↳
                  </span>
                )}

                {/* Layer Thumbnail */}
                <div
                  className={
                    'layers-panel__thumb' +
                    (isSelected && !isEditingMask ? ' layers-panel__thumb--active' : '')
                  }
                  onClick={(e) => {
                    e.stopPropagation();
                    select(layer.id);
                    store.getState().setEditingMaskLayerId(null);
                  }}
                  title="Click to edit layer pixels"
                >
                  {layer.type === 'group' ? (
                    <div className="layers-panel__thumb-text" title="Layer Group" style={{ color: 'var(--accent-gold, #d4af37)' }}>
                      📁
                    </div>
                  ) : layer.type === 'text' ? (
                    <div className="layers-panel__thumb-text" title="Text Layer">
                      T
                    </div>
                  ) : layer.type === 'fill' ? (
                    <div
                      className="layers-panel__thumb-preview"
                      title={`Fill Layer: ${isGradient(layer.fill) ? layer.fill.type + ' gradient' : layer.fill}`}
                      style={{
                        width: '100%',
                        height: '100%',
                        background: isGradient(layer.fill) ? gradientToCss(layer.fill) : (layer.fill || '#1a1a1e'),
                        borderRadius: '2px',
                      }}
                    />
                  ) : layer.type === 'shape' ? (
                    <div className="layers-panel__thumb-text" title={`${layer.shapeKind || layer.shape || 'Shape'} Layer`} style={{ color: 'var(--accent-gold, #d4af37)' }}>
                      {layer.shapeKind === 'star' ? '★' : layer.shapeKind === 'ellipse' ? '●' : layer.shapeKind === 'triangle' ? '▲' : layer.shapeKind === 'arrow' ? '➔' : layer.shapeKind === 'sticker' ? '✦' : '■'}
                    </div>
                  ) : layer.type === 'paint' ? (
                    getThumbnailUrl(layer) ? (
                      <img
                        src={getThumbnailUrl(layer)}
                        alt=""
                        draggable={false}
                        loading="lazy"
                        decoding="async"
                      />
                    ) : (
                      <div className="layers-panel__thumb-text" title="Paint Layer" style={{ color: 'var(--accent-gold, #d4af37)' }}>
                        🖌
                      </div>
                    )
                  ) : getThumbnailUrl(layer) ? (
                    <img
                      src={getThumbnailUrl(layer)}
                      alt=""
                      draggable={false}
                      loading="lazy"
                      decoding="async"
                    />
                  ) : (
                    <div className="layers-panel__thumb-empty" />
                  )}
                </div>

                {/* Mask Thumbnail (when layer has a mask) */}
                {layer.mask && (
                  <div
                    className={
                      'layers-panel__mask-thumb' +
                      (isEditingMask ? ' layers-panel__thumb--active' : '') +
                      (!layer.mask.enabled ? ' layers-panel__mask-thumb--disabled' : '')
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      if (e.shiftKey) {
                        handleToggleMaskEnabled(layer);
                        return;
                      }
                      select(layer.id);
                      store.getState().setEditingMaskLayerId(layer.id);
                    }}
                    title="Click to edit mask (Shift+click to enable/disable)"
                  >
                    {maskThumbUrl && <img src={maskThumbUrl} alt="Layer mask" draggable={false} />}
                    {!layer.mask.enabled && (
                      <span className="layers-panel__mask-disabled-x" aria-label="Mask disabled">
                        ✕
                      </span>
                    )}
                  </div>
                )}

                {/* Name (double-click to rename) */}
                <div className="layers-panel__name">
                  {editingId === layer.id ? (
                    <input
                      ref={renameRef}
                      className="layers-panel__rename-input"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      onBlur={commitRename}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitRename();
                        if (e.key === 'Escape') setEditingId(null);
                      }}
                      onClick={(e) => e.stopPropagation()}
                      aria-label="Rename layer"
                    />
                  ) : (
                    <span
                      className="layers-panel__name-text"
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        startRename(layer);
                      }}
                      title="Double-click to rename"
                    >
                      {layer.type === 'text' ? (layer.text || layer.name || 'Text') : layer.name}
                    </span>
                  )}
                </div>

                {/* Controls */}
                <div className="layers-panel__controls">
                  {/* Move up/down */}
                  <button
                    className="layers-panel__ctrl-btn"
                    title="Move up"
                    aria-label={`Move ${layer.name} up`}
                    disabled={idx === 0}
                    onClick={(e) => { e.stopPropagation(); moveUp(layer); }}
                  >
                    ▲
                  </button>
                  <button
                    className="layers-panel__ctrl-btn"
                    title="Move down"
                    aria-label={`Move ${layer.name} down`}
                    disabled={idx === layers.length - 1}
                    onClick={(e) => { e.stopPropagation(); moveDown(layer); }}
                  >
                    ▼
                  </button>
                  {/* Visibility */}
                  <button
                    className={
                      'layers-panel__ctrl-btn' +
                      (layer.visible ? '' : ' layers-panel__ctrl-btn--off')
                    }
                    title={layer.visible ? 'Hide layer' : 'Show layer'}
                    aria-label={`${layer.visible ? 'Hide' : 'Show'} ${layer.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      dispatch({ type: 'setVisible', layerId: layer.id, visible: !layer.visible });
                    }}
                  >
                    {layer.visible ? '👁' : '👁‍🗨'}
                  </button>
                  {/* Lock */}
                  <button
                    className={
                      'layers-panel__ctrl-btn' +
                      (layer.locked ? ' layers-panel__ctrl-btn--on' : '')
                    }
                    title={layer.locked ? 'Unlock layer' : 'Lock layer'}
                    aria-label={`${layer.locked ? 'Unlock' : 'Lock'} ${layer.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      dispatch({ type: 'setLocked', layerId: layer.id, locked: !layer.locked });
                    }}
                  >
                    {layer.locked ? '🔒' : '🔓'}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* Action buttons */}
      <div className="layers-panel__actions">
        <button className="editor-btn" onClick={handleAddImage} title="Add image">
          + Add
        </button>
        {onNewPaintLayer && (
          <button className="editor-btn" onClick={onNewPaintLayer} title="New Paint Layer">
            + Paint
          </button>
        )}
        {onNewFillLayer && (
          <button className="editor-btn" onClick={() => onNewFillLayer('gradient')} title="New Fill Layer">
            + Fill
          </button>
        )}
        <button
          className="editor-btn"
          onClick={handleDuplicate}
          disabled={!selectedId}
          title="Duplicate layer"
        >
          ⧉ Dup
        </button>
        <button
          className="editor-btn"
          onClick={handleDelete}
          disabled={!selectedId}
          title="Delete layer"
        >
          ✕ Del
        </button>
        <button
          className="editor-btn"
          onClick={handleMergeDown}
          disabled={!canMerge}
          title="Merge down"
        >
          ⤓ Merge
        </button>
        <button
          className="editor-btn"
          onClick={handleFlatten}
          disabled={layers.length < 2}
          title="Flatten all layers"
        >
          ⊟ Flat
        </button>

        {/* Add / Manage Mask */}
        <div className="editor-toolbar__menu-wrapper" ref={maskMenuRef}>
          <button
            type="button"
            className="editor-btn"
            disabled={!selectedId}
            onClick={() => setIsMaskMenuOpen((prev) => !prev)}
            title="Layer mask options"
          >
            ◐ Mask ▾
          </button>
          {isMaskMenuOpen && selectedLayer && (
            <div
              className="editor-toolbar__shape-menu"
              style={{ bottom: '100%', top: 'auto', marginBottom: '4px' }}
              role="menu"
            >
              {!selectedLayer.mask ? (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    className="editor-toolbar__shape-item"
                    onClick={() => handleAddMask(selectedLayer.id, 'reveal')}
                  >
                    <span>Reveal All</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="editor-toolbar__shape-item"
                    onClick={() => handleAddMask(selectedLayer.id, 'hide')}
                  >
                    <span>Hide All</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="editor-toolbar__shape-item"
                    disabled={!hasSelection}
                    onClick={() => handleAddMask(selectedLayer.id, 'selection')}
                  >
                    <span>From Selection</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    className="editor-toolbar__shape-item"
                    onClick={() => handleToggleMaskEnabled(selectedLayer)}
                  >
                    <span>{selectedLayer.mask.enabled ? 'Disable Mask' : 'Enable Mask'}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="editor-toolbar__shape-item"
                    onClick={() => handleInvertMask(selectedLayer.id)}
                  >
                    <span>Invert Mask</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="editor-toolbar__shape-item"
                    onClick={() => handleApplyMask(selectedLayer.id)}
                  >
                    <span>Apply Mask</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="editor-toolbar__shape-item"
                    onClick={() => handleDeleteMask(selectedLayer.id)}
                  >
                    <span>Delete Mask</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        {/* Clip to layer below */}
        <button
          type="button"
          className={`editor-btn ${selectedLayer?.clipToBelow ? 'editor-btn--active' : ''}`}
          disabled={!canClipSelected}
          onClick={() => handleToggleClip(selectedLayer, selectedRevIdx)}
          title="Clip to layer below (or Alt+click layer)"
        >
          ↳ Clip
        </button>

        {/* Group / Ungroup / Merge Group */}
        <button
          type="button"
          className="editor-btn"
          disabled={!selectedId}
          onClick={handleGroupSelected}
          title="Group selected layer(s) (Ctrl+G)"
        >
          📁 Group
        </button>
        {selectedLayer?.type === 'group' && (
          <>
            <button
              type="button"
              className="editor-btn"
              onClick={() => handleUngroupSelected(selectedLayer.id)}
              title="Ungroup (Ctrl+Shift+G)"
            >
              Ungroup
            </button>
            <button
              type="button"
              className="editor-btn"
              onClick={() => handleMergeGroup(selectedLayer.id)}
              title="Merge Group into one layer (Ctrl+E)"
            >
              Merge Grp
            </button>
          </>
        )}
      </div>

      {/* Right-click context menu */}
      {contextMenu && (() => {
        const ctxLayer = layers.find((l) => l.id === contextMenu.layerId);
        const ctxIdx = layers.findIndex((l) => l.id === contextMenu.layerId);
        if (!ctxLayer) return null;
        return (
          <div
            className="layers-panel__context-menu"
            style={{ left: contextMenu.x, top: contextMenu.y }}
            onMouseDown={(e) => e.stopPropagation()}
            role="menu"
          >
            {!ctxLayer.mask ? (
              <>
                <button
                  type="button"
                  className="layers-panel__context-item"
                  onClick={() => handleAddMask(ctxLayer.id, 'reveal')}
                >
                  Add Mask: Reveal All
                </button>
                <button
                  type="button"
                  className="layers-panel__context-item"
                  onClick={() => handleAddMask(ctxLayer.id, 'hide')}
                >
                  Add Mask: Hide All
                </button>
                <button
                  type="button"
                  className="layers-panel__context-item"
                  disabled={!hasSelection}
                  onClick={() => handleAddMask(ctxLayer.id, 'selection')}
                >
                  Add Mask: From Selection
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="layers-panel__context-item"
                  onClick={() => handleToggleMaskEnabled(ctxLayer)}
                >
                  {ctxLayer.mask.enabled ? 'Disable Mask' : 'Enable Mask'}
                </button>
                <button
                  type="button"
                  className="layers-panel__context-item"
                  onClick={() => handleInvertMask(ctxLayer.id)}
                >
                  Invert Mask
                </button>
                <button
                  type="button"
                  className="layers-panel__context-item"
                  onClick={() => handleApplyMask(ctxLayer.id)}
                >
                  Apply Mask (Bake)
                </button>
                <button
                  type="button"
                  className="layers-panel__context-item"
                  onClick={() => handleDeleteMask(ctxLayer.id)}
                >
                  Delete Mask
                </button>
              </>
            )}
            <button
              type="button"
              className="layers-panel__context-item"
              disabled={ctxIdx >= layers.length - 1}
              onClick={() => handleToggleClip(ctxLayer, ctxIdx)}
            >
              {ctxLayer.clipToBelow ? 'Release Clipping Mask' : 'Clip to Layer Below'}
            </button>
          </div>
        );
      })()}
    </div>
  );
}

