/**
 * @file Full keyboard event capture.
 *
 * Captures ALL structural and control keyboard events. Filtering is
 * NOT done here — it's done at analysis time (primary vs detail tier).
 * This matters because Tab, Ctrl+V, and Arrow keys may be the primary
 * interaction mechanism in complex components like custom grids.
 *
 * Events emitted:
 *   keyboard-escape   — tier:primary  — dismissal/cancellation
 *   keyboard-shortcut — tier:primary  — Ctrl/Cmd + key (save, undo, paste, etc.)
 *   keyboard-nav      — tier:detail   — Tab, Shift+Tab, Arrow keys, Enter, Escape
 *
 * Alphanumeric keys without modifiers are NOT captured —
 * their outcome is captured by change/input-pause events.
 */

const NAV_KEYS = new Set([
  'Tab', 'Enter', 'Escape',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Home', 'End', 'PageUp', 'PageDown',
  'Delete', 'Backspace',
  'F1','F2','F3','F4','F5','F6','F7','F8','F9','F10','F11','F12'
]);

function isFormField(el) {
  if (!el) return false;
  const tag = el.tagName?.toLowerCase();
  return ['input', 'textarea', 'select'].includes(tag) || el.isContentEditable;
}

export function installKeyboardEventHandlers({ getState, emit, computeLocator, getProfile }) {
  document.addEventListener('keydown', (e) => {
    if (!getState().isRecording) return;

    const isModified = e.ctrlKey || e.metaKey;
    const key = e.key;

    // ── Keyboard shortcuts (Ctrl/Cmd + any key) — always capture ─────────────
    // Includes Ctrl+V (paste), Ctrl+C (copy), Ctrl+Z (undo), Ctrl+S (save),
    // Ctrl+A (select all) — all are meaningful in complex grid/table components.
    if (isModified && key.length >= 1) {
      const mods = `${e.metaKey ? 'Cmd' : 'Ctrl'}${e.shiftKey ? '+Shift' : ''}${e.altKey ? '+Alt' : ''}`;
      const shortcut = `${mods}+${key}`;
      // Primary tier for save/undo/redo/submit — detail for clipboard/selection
      const isHighSignal = ['s', 'z', 'y', 'Enter', 'Delete'].includes(key.toLowerCase());
      emit({
        type: 'keyboard-shortcut',
        key: key.toLowerCase(),
        shortcut,
        modifiers: { ctrl: e.ctrlKey, meta: e.metaKey, shift: e.shiftKey, alt: e.altKey },
        highSignal: isHighSignal,    // used by tier tagging in background
        takeScreenshot: false
      });
      return;
    }

    // ── Navigation and control keys ───────────────────────────────────────────
    if (NAV_KEYS.has(key)) {
      const el = document.activeElement;
      const profile = getProfile();
      let target = null;
      try { target = (el && profile) ? computeLocator(el, profile) : null; } catch {}

      const isEscape = key === 'Escape';

      emit({
        type: 'keyboard-nav',
        key,
        shift: e.shiftKey,   // Shift+Tab = backwards navigation
        target,
        inFormField: isFormField(el),
        takeScreenshot: isEscape  // screenshot on Escape to show what was on screen
      });
    }
    // All other keys (alphanumeric without modifiers) are NOT captured —
    // their values are captured by change events and input-pause timing.
  }, true);
}
