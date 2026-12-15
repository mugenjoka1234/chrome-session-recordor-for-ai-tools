// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { shouldCaptureInputValue, sanitizeValue } from '../extension/content/events-form.js';

function clearDom() {
  while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
}
function mount(el) { clearDom(); document.body.appendChild(el); return el; }
function makeInput(type) {
  const el = document.createElement('input');
  el.type = type;
  return el;
}

beforeEach(clearDom);

describe('events-form helpers', () => {
  it('returns false for password inputs', () => {
    const el = mount(makeInput('password'));
    expect(shouldCaptureInputValue(el)).toBe(false);
  });

  it('returns true for text inputs', () => {
    const el = mount(makeInput('text'));
    expect(shouldCaptureInputValue(el)).toBe(true);
  });

  it('returns true for select', () => {
    const sel = document.createElement('select');
    const opt = document.createElement('option');
    opt.value = 'a';
    opt.textContent = 'A';
    sel.appendChild(opt);
    mount(sel);
    expect(shouldCaptureInputValue(sel)).toBe(true);
  });

  it('sanitizeValue truncates long values', () => {
    const long = 'x'.repeat(1500);
    expect(sanitizeValue(long).length).toBeLessThanOrEqual(1030);
  });
});
