import { useEffect } from 'react';
import './ShortcutsModal.css';

const SHORTCUT_GROUPS = [
  {
    title: 'Tools & Navigation',
    shortcuts: [
      { keys: ['V'], desc: 'Move / Selection tool' },
      { keys: ['M'], desc: 'Marquee selection (Rectangle / Ellipse)' },
      { keys: ['L'], desc: 'Lasso selection (Freehand / Polygonal)' },
      { keys: ['W'], desc: 'Magic wand selection tool' },
      { keys: ['C'], desc: 'Crop tool (Enter to apply, Esc to cancel)' },
      { keys: ['T'], desc: 'Text tool (click to place, double-click to edit, Esc to finish)' },
      { keys: ['U'], desc: 'Shape tool (drag to draw, Shift constrains proportions)' },
      { keys: ['B'], desc: 'Brush tool (paint on paint layers or active mask)' },
      { keys: ['E'], desc: 'Eraser tool (erase on paint layers or active mask)' },
      { keys: ['G'], desc: 'Bucket / Gradient tool (press G to toggle)' },
      { keys: ['I'], desc: 'Eyedropper tool (sample canvas color)' },
      { keys: ['H'], desc: 'Hand tool (click & drag to pan)' },
      { keys: ['Z'], desc: 'Zoom tool (Click zoom in, Alt+Click zoom out, drag box)' },
      { keys: ['Space', 'Drag'], desc: 'Temporary pan while held' },
      { keys: ['Alt', 'Drag'], desc: 'Temporarily disable snap guides while moving layer' },
      { keys: ['Scroll'], desc: 'Zoom toward cursor' },
      { keys: ['Ctrl', '+'], desc: 'Zoom in' },
      { keys: ['Ctrl', '-'], desc: 'Zoom out' },
      { keys: ['Ctrl', '0'], desc: 'Fit canvas to screen' },
      { keys: ['Ctrl', '1'], desc: 'Zoom to 100%' },
    ],
  },
  {
    title: 'Brush, Paint & Masks',
    shortcuts: [
      { keys: ['Alt', 'Click'], desc: 'Sample color with eyedropper while using brush' },
      { keys: ['['], desc: 'Decrease brush / eraser size' },
      { keys: [']'], desc: 'Increase brush / eraser size' },
      { keys: ['Shift', '['], desc: 'Decrease brush / eraser hardness' },
      { keys: ['Shift', ']'], desc: 'Increase brush / eraser hardness' },
      { keys: ['\\'], desc: 'Toggle red layer mask overlay' },
      { keys: ['Shift', 'Click'], desc: 'Enable/disable layer mask (on mask thumbnail)' },
      { keys: ['Alt', 'Click'], desc: 'Toggle clipping mask (on layer in Layers panel)' },
    ],
  },
  {
    title: 'Edit, Clipboard & History',
    shortcuts: [
      { keys: ['Ctrl', 'Z'], desc: 'Undo' },
      { keys: ['Ctrl', 'Y'], desc: 'Redo (or Ctrl+Shift+Z)' },
      { keys: ['Ctrl', 'C'], desc: 'Copy selected layer(s) or selection pixels' },
      { keys: ['Ctrl', 'X'], desc: 'Cut selected layer(s) or selection pixels' },
      { keys: ['Ctrl', 'V'], desc: 'Paste layer, selection pixels, or external image' },
      { keys: ['Ctrl', 'Shift', 'V'], desc: 'Paste layer or selection pixels in place' },
      { keys: ['Ctrl', 'D'], desc: 'Duplicate selected layer' },
      { keys: ['Ctrl', 'A'], desc: 'Select All' },
      { keys: ['Ctrl', 'Shift', 'A'], desc: 'Deselect (or Esc)' },
      { keys: ['Ctrl', 'Shift', 'I'], desc: 'Invert Selection' },
      { keys: ['Ctrl', 'J'], desc: 'Layer via Copy (copy selection to new layer)' },
      { keys: ['Delete'], desc: 'Clear selection on paint layer (or delete layer)' },
    ],
  },
  {
    title: 'Groups, Arrangement & Nudge',
    shortcuts: [
      { keys: ['Ctrl', 'G'], desc: 'Group selected layer(s)' },
      { keys: ['Ctrl', 'Shift', 'G'], desc: 'Ungroup selected group' },
      { keys: ['Ctrl', 'E'], desc: 'Merge selected group' },
      { keys: ['Ctrl', ']'], desc: 'Bring layer forward' },
      { keys: ['Ctrl', '['], desc: 'Send layer backward' },
      { keys: ['↑', '↓', '←', '→'], desc: 'Nudge layer 1px' },
      { keys: ['Shift', 'Arrows'], desc: 'Nudge layer 10px' },
      { keys: ['Esc'], desc: 'Finish text editing, cancel crop/poly lasso, or deselect' },
      { keys: ['?'], desc: 'Open Keyboard Shortcuts help' },
    ],
  },
];

export function ShortcutsModal({ isOpen, onClose }) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="shortcuts-modal-overlay"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcuts-modal-title"
    >
      <div
        className="shortcuts-modal-card"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shortcuts-modal-header">
          <div className="shortcuts-modal-title-group">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="18" height="18">
              <rect x="2" y="4" width="20" height="16" rx="2" />
              <path d="M6 8h.01M10 8h.01M14 8h.01M18 8h.01M8 12h.01M12 12h.01M16 12h.01M7 16h10" />
            </svg>
            <h2 id="shortcuts-modal-title">Keyboard Shortcuts</h2>
          </div>
          <button
            type="button"
            className="editor-btn editor-btn--icon editor-btn--ghost"
            onClick={onClose}
            aria-label="Close shortcuts modal"
          >
            ✕
          </button>
        </div>

        <div className="shortcuts-modal-body">
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title} className="shortcuts-modal-group">
              <h3 className="shortcuts-modal-group-title">{group.title}</h3>
              <ul className="shortcuts-modal-list">
                {group.shortcuts.map((s, i) => (
                  <li key={i} className="shortcuts-modal-item">
                    <span className="shortcuts-modal-desc">{s.desc}</span>
                    <div className="shortcuts-modal-keys">
                      {s.keys.map((k, j) => (
                        <span key={j}>
                          <kbd className="shortcuts-key">{k}</kbd>
                          {j < s.keys.length - 1 && <span className="shortcuts-key-plus">+</span>}
                        </span>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="shortcuts-modal-footer">
          <span className="shortcuts-modal-note">Shortcuts are disabled while typing in text inputs.</span>
          <button
            type="button"
            className="editor-btn editor-btn--gold"
            onClick={onClose}
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
