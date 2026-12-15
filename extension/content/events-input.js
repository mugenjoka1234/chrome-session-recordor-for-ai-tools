/**
 * @file Input-pause events — emits 'input-pause' ~INPUT_PAUSE_MS after the
 * last keystroke in a focused editable element, with takeScreenshot: true.
 *
 * Skips password and one-time-code inputs entirely (never captures their
 * screenshots or any metadata about them).
 */

import { captureElementState } from './element-state.js';

const INPUT_PAUSE_MS = 600;

function isEditable(el) {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName?.toLowerCase();
  if (tag === 'textarea') return true;
  if (tag !== 'input') return false;
  if (el.readOnly || el.disabled) return false;
  return true;
}

function isSensitive(el) {
  if (!(el instanceof HTMLInputElement)) return false;
  const type = (el.type || '').toLowerCase();
  if (type === 'password') return true;
  const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
  if (ac.includes('current-password') || ac.includes('new-password') || ac === 'one-time-code') return true;
  return false;
}

function valueLength(el) {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    return (el.value || '').length;
  }
  if (el.isContentEditable) {
    return (el.textContent || '').length;
  }
  return 0;
}

export function installInputEventHandlers({ getState, emit, computeLocator, getProfile }) {
  const pending = new WeakMap(); // Element -> { timerId }

  function flush(el) {
    const s = pending.get(el);
    if (!s) return;
    clearTimeout(s.timerId);
    pending.delete(el);
    if (!getState().isRecording) return;
    let target = null;
    let elementStateAtInteraction = null;
    try {
      const profile = getProfile();
      target = profile ? computeLocator(el, profile) : null;
      elementStateAtInteraction = captureElementState(el);
    } catch {
      return; // element likely detached — skip silently
    }
    emit({
      type: 'input-pause',
      target,
      elementStateAtInteraction,
      valueLength: valueLength(el),
      takeScreenshot: true
    });
  }

  document.addEventListener('input', (e) => {
    if (!getState().isRecording) return;
    const el = e.target;
    if (!isEditable(el)) return;
    if (isSensitive(el)) return;
    let s = pending.get(el);
    if (s) {
      clearTimeout(s.timerId);
    } else {
      s = { timerId: null };
      pending.set(el, s);
    }
    s.timerId = setTimeout(() => flush(el), INPUT_PAUSE_MS);
  }, true);

  document.addEventListener('focusout', (e) => {
    const el = e.target;
    if (!(el instanceof HTMLElement)) return;
    if (pending.has(el)) flush(el);
  }, true);
}
