import { useEffect, useState } from 'react';
import { MAX_SNAPSHOTS, DEFAULT_MAX_PIXEL_MEMORY_BYTES } from '../document/store.js';
import './HistoryPanel.css';

function formatBytesMB(bytes) {
  return `${(Math.max(0, bytes || 0) / (1024 * 1024)).toFixed(1)} MB`;
}

function formatSnapTime(ts) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

/**
 * HistoryPanel — scrollable undo/redo timeline with readable step names,
 * direct step-jumping, named snapshots (up to 5), and Clear History confirmation.
 */
export function HistoryPanel({ store, onToast }) {
  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);
  const [snapshots, setSnapshots] = useState([]);
  const [memBytes, setMemBytes] = useState(0);
  const [snapshotName, setSnapshotName] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    if (!store) return;
    const sync = (state) => {
      setUndoStack(state._undoStack || []);
      setRedoStack(state._redoStack || []);
      setSnapshots(state.snapshots || []);
      setMemBytes(state.getPixelHistoryMemory ? state.getPixelHistoryMemory() : 0);
    };
    sync(store.getState());
    return store.subscribe(sync);
  }, [store]);

  const currentIdx = undoStack.length;
  const redoFuture = [...redoStack].reverse();
  const totalSteps = undoStack.length + redoStack.length;
  const memPct = Math.min(100, Math.round((memBytes / DEFAULT_MAX_PIXEL_MEMORY_BYTES) * 100));

  const handleJump = (idx) => {
    store?.getState().jumpToHistory(idx);
  };

  const handleCreateSnapshot = (e) => {
    e?.preventDefault();
    if (!store) return;
    const res = store.getState().createSnapshot(snapshotName);
    if (!res.ok) {
      onToast?.(res.error || 'Could not create snapshot', 'info');
      return;
    }
    setSnapshotName('');
    onToast?.(`Saved snapshot "${res.snapshot.name}"`, 'success');
  };

  const handleRestoreSnapshot = (snap) => {
    const ok = store?.getState().restoreSnapshot(snap.id);
    if (ok) {
      onToast?.(`Restored snapshot "${snap.name}"`, 'info');
    }
  };

  const handleClearConfirm = () => {
    store?.getState().clearHistory();
    setConfirmClear(false);
    onToast?.('History cleared', 'info');
  };

  return (
    <div className="history-panel" role="region" aria-label="History and Snapshots">
      {/* Header & Memory indicator */}
      <div className="history-panel__header">
        <div>
          <h3 className="history-panel__title">History</h3>
          <span className="history-panel__mem" title="Pixel history memory usage against 200MB cap">
            {formatBytesMB(memBytes)} / 200 MB ({memPct}%)
          </span>
        </div>
        {!confirmClear ? (
          <button
            type="button"
            className="editor-btn"
            style={{ height: '26px', padding: '0 8px', fontSize: '11px' }}
            disabled={totalSteps === 0}
            onClick={() => setConfirmClear(true)}
            title="Clear undo and redo history"
          >
            Clear
          </button>
        ) : (
          <div className="history-panel__confirm" role="alert">
            <button
              type="button"
              className="editor-btn editor-btn--gold"
              style={{ height: '24px', padding: '0 8px', fontSize: '11px' }}
              onClick={handleClearConfirm}
            >
              Confirm Clear
            </button>
            <button
              type="button"
              className="editor-btn editor-btn--ghost"
              style={{ height: '24px', padding: '0 6px', fontSize: '11px' }}
              onClick={() => setConfirmClear(false)}
            >
              Cancel
            </button>
          </div>
        )}
      </div>

      {/* Snapshots section (up to 5) */}
      <div className="history-panel__snapshots">
        <div className="history-panel__section-head">
          <span>Snapshots ({snapshots.length}/{MAX_SNAPSHOTS})</span>
        </div>
        <form className="history-panel__snap-form" onSubmit={handleCreateSnapshot}>
          <input
            type="text"
            className="history-panel__snap-input"
            placeholder="Snapshot name…"
            value={snapshotName}
            onChange={(e) => setSnapshotName(e.target.value)}
            maxLength={40}
            aria-label="Snapshot name"
          />
          <button
            type="submit"
            className="editor-btn"
            style={{ height: '26px', padding: '0 8px', fontSize: '11px' }}
            disabled={snapshots.length >= MAX_SNAPSHOTS}
            title={
              snapshots.length >= MAX_SNAPSHOTS
                ? 'Maximum of 5 snapshots reached'
                : 'Save state snapshot'
            }
          >
            + Save
          </button>
        </form>

        {snapshots.length > 0 && (
          <ul className="history-panel__snap-list" aria-label="Saved snapshots">
            {snapshots.map((snap) => (
              <li key={snap.id} className="history-panel__snap-item">
                <div className="history-panel__snap-meta">
                  <span className="history-panel__snap-name" title={snap.name}>
                    📷 {snap.name}
                  </span>
                  <span className="history-panel__snap-time">
                    {snap.document?.layers?.length || 0}L · {formatSnapTime(snap.timestamp)}
                  </span>
                </div>
                <div className="history-panel__snap-actions">
                  <button
                    type="button"
                    className="editor-btn"
                    style={{ height: '22px', padding: '0 6px', fontSize: '10px' }}
                    onClick={() => handleRestoreSnapshot(snap)}
                    title={`Restore "${snap.name}"`}
                  >
                    Restore
                  </button>
                  <button
                    type="button"
                    className="editor-btn editor-btn--ghost"
                    style={{ height: '22px', padding: '0 5px', fontSize: '10px' }}
                    onClick={() => store?.getState().deleteSnapshot(snap.id)}
                    aria-label={`Delete snapshot ${snap.name}`}
                    title="Delete snapshot"
                  >
                    ✕
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Scrollable History Steps Timeline */}
      <div className="history-panel__section-head" style={{ padding: '6px 12px 4px' }}>
        <span>Steps ({totalSteps})</span>
      </div>
      <ul className="history-panel__list" role="listbox" aria-label="History steps">
        <li role="option" aria-selected={currentIdx === 0}>
          <button
            type="button"
            className={`history-panel__step ${currentIdx === 0 ? 'history-panel__step--active' : ''}`}
            onClick={() => handleJump(0)}
          >
            <span className="history-panel__dot" />
            <span className="history-panel__step-label">Initial state</span>
          </button>
        </li>

        {undoStack.map((entry, idx) => {
          const stepIndex = idx + 1;
          const isCurrent = currentIdx === stepIndex;
          return (
            <li key={`u-${stepIndex}-${entry.timestamp || idx}`} role="option" aria-selected={isCurrent}>
              <button
                type="button"
                className={`history-panel__step ${isCurrent ? 'history-panel__step--active' : ''}`}
                onClick={() => handleJump(stepIndex)}
              >
                <span className="history-panel__dot" />
                <span className="history-panel__step-label">{entry.label || 'Edit'}</span>
              </button>
            </li>
          );
        })}

        {redoFuture.map((entry, idx) => {
          const stepIndex = undoStack.length + idx + 1;
          return (
            <li key={`r-${stepIndex}-${entry.timestamp || idx}`} role="option" aria-selected={false}>
              <button
                type="button"
                className="history-panel__step history-panel__step--future"
                onClick={() => handleJump(stepIndex)}
              >
                <span className="history-panel__dot" />
                <span className="history-panel__step-label">{entry.label || 'Edit'}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
