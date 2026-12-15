/**
 * @file change and submit event handlers.
 * Skips password inputs; truncates long values; captures radio/checkbox/select state.
 */

import { captureElementState } from './element-state.js';

export function shouldCaptureInputValue(el) {
  const tag = el.tagName?.toLowerCase();
  if (tag === 'input' && (el.type === 'password' || el.type === 'hidden')) return false;
  if (!['input', 'select', 'textarea'].includes(tag)) return false;
  return true;
}

export function sanitizeValue(v) {
  if (v == null) return '';
  const s = String(v);
  const SUFFIX = '…[truncated]';
  return s.length > 1024 ? s.slice(0, 1024 - SUFFIX.length) + SUFFIX : s;
}

function getInputValue(el) {
  const tag = el.tagName?.toLowerCase();
  if (tag === 'input') {
    if (el.type === 'checkbox' || el.type === 'radio') return el.checked;
    return sanitizeValue(el.value);
  }
  if (tag === 'select' || tag === 'textarea') return sanitizeValue(el.value);
  return null;
}

function inputType(el) {
  const tag = el.tagName?.toLowerCase();
  if (tag === 'select') return 'select';
  if (tag === 'textarea') return 'text';
  const t = el.type?.toLowerCase();
  if (t === 'checkbox') return 'checkbox';
  if (t === 'radio') return 'radio';
  return 'text';
}

export function installFormEventHandlers({ getState, emit, computeLocator, getProfile }) {
  document.addEventListener('change', (e) => {
    if (!getState().isRecording) return;
    const el = e.target;
    if (!shouldCaptureInputValue(el)) return;
    const profile = getProfile();
    emit({
      type: 'change',
      target: profile ? computeLocator(el, profile) : null,
      elementStateAtInteraction: captureElementState(el),
      value: getInputValue(el),
      inputType: inputType(el)
    });
  }, true);

  document.addEventListener('submit', (e) => {
    if (!getState().isRecording) return;
    const form = e.target;
    const profile = getProfile();
    emit({
      type: 'submit',
      target: profile ? computeLocator(form, profile) : null,
      elementStateAtInteraction: captureElementState(form),
      hasDefaultPrevented: e.defaultPrevented,
      takeScreenshot: true
    });
  }, true);
}
