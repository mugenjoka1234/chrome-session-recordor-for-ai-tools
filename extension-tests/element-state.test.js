// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { captureElementState } from '../extension/content/element-state.js';

function clearDom() {
  while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
}
function mount(el) { clearDom(); document.body.appendChild(el); return el; }

beforeEach(clearDom);

describe('captureElementState', () => {
  it('returns a bbox object', () => {
    const btn = document.createElement('button');
    btn.textContent = 'Click';
    btn.style.cssText = 'position:absolute; left:10px; top:20px; width:100px; height:30px;';
    mount(btn);
    const s = captureElementState(btn);
    expect(s.bbox).toBeDefined();
    expect(typeof s.bbox.width).toBe('number');
    expect(typeof s.bbox.height).toBe('number');
  });

  it('captures visibility and opacity in computed styles', () => {
    const btn = document.createElement('button');
    btn.textContent = 'x';
    mount(btn);
    const s = captureElementState(btn);
    expect(s.computed.visibility).toBeDefined();
    expect(s.computed.opacity).toBeDefined();
  });

  it('marks inViewport as a boolean', () => {
    const btn = document.createElement('button');
    btn.textContent = 'x';
    mount(btn);
    const s = captureElementState(btn);
    expect(typeof s.inViewport).toBe('boolean');
  });

  it('reports animating as a boolean', () => {
    const btn = document.createElement('button');
    btn.textContent = 'x';
    mount(btn);
    const s = captureElementState(btn);
    expect(typeof s.animating).toBe('boolean');
  });

  it('returns overlayElements as an array', () => {
    const btn = document.createElement('button');
    btn.textContent = 'x';
    mount(btn);
    const s = captureElementState(btn);
    expect(Array.isArray(s.overlayElements)).toBe(true);
  });
});
