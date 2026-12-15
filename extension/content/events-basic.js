/**
 * @file Basic event handlers: click, focus, scroll, navigation, errors.
 * Receives an `emit` function so the module is testable and re-usable.
 */

import { captureElementState } from './element-state.js';

export function installBasicEventHandlers({ getState, emit, computeLocator, getProfile }) {
  document.addEventListener('click', (e) => {
    if (!getState().isRecording) return;
    const el = e.target;
    const profile = getProfile();
    emit({
      type: 'click',
      target: profile ? computeLocator(el, profile) : null,
      elementStateAtInteraction: captureElementState(el),
      coords: { x: e.clientX, y: e.clientY },
      button: e.button === 0 ? 'left' : e.button === 1 ? 'middle' : 'right',
      modifiers: { shift: e.shiftKey, ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey },
      takeScreenshot: true
    });
  }, true);

  document.addEventListener('focusin', (e) => {
    if (!getState().isRecording) return;
    const el = e.target;
    const tag = el.tagName?.toLowerCase();
    if (!['input', 'select', 'textarea', 'button', 'a'].includes(tag)) return;
    const profile = getProfile();
    emit({ type: 'focus', target: profile ? computeLocator(el, profile) : null });
  }, true);

  const scrollState = new WeakMap();
  document.addEventListener('scroll', (e) => {
    if (!getState().isRecording) return;
    const el = e.target;
    if (!(el instanceof HTMLElement)) return;
    let state = scrollState.get(el);
    if (!state) {
      state = { startLeft: el.scrollLeft, startTop: el.scrollTop, timer: null };
      scrollState.set(el, state);
    } else {
      clearTimeout(state.timer);
    }
    state.timer = setTimeout(() => {
      const dx = el.scrollLeft - state.startLeft;
      const dy = el.scrollTop - state.startTop;
      if (Math.abs(dx) < 20 && Math.abs(dy) < 100) return;
      const isH = Math.abs(dx) >= Math.abs(dy);
      const dir = isH ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
      // Take a screenshot on horizontal scrolls (always visually interesting)
      // or vertical scrolls of >= 0.5 viewport (big enough to be a context change).
      const bigScroll = Math.abs(dy) >= window.innerHeight * 0.5;
      const profile = getProfile();
      emit({
        type: 'scroll',
        target: profile ? computeLocator(el, profile) : null,
        delta: { x: Math.round(dx), y: Math.round(dy) },
        direction: dir,
        takeScreenshot: isH || bigScroll
      });
      state.startLeft = el.scrollLeft;
      state.startTop = el.scrollTop;
      state.timer = null;
    }, 400);
  }, true);

  let lastHref = location.href;
  new MutationObserver(() => {
    if (location.href !== lastHref) {
      lastHref = location.href;
      if (!getState().isRecording) return;
      emit({ type: 'navigation', kind: 'spa', takeScreenshot: true });
    }
  }).observe(document, { subtree: true, childList: true });

  const _origError = console.error.bind(console);
  console.error = (...args) => {
    _origError(...args);
    if (getState().isRecording) {
      emit({
        type: 'console-error',
        args: args.map(String).map(s => s.slice(0, 200)).slice(0, 5),
        takeScreenshot: true
      });
    }
  };
  window.addEventListener('error', (e) => {
    if (!getState().isRecording) return;
    emit({
      type: 'js-error',
      message: e.message,
      filename: e.filename,
      lineno: e.lineno,
      takeScreenshot: true
    });
  });
  window.addEventListener('unhandledrejection', (e) => {
    if (!getState().isRecording) return;
    const msg = e.reason instanceof Error ? e.reason.message : String(e.reason ?? '');
    emit({ type: 'promise-error', reason: msg.slice(0, 200), takeScreenshot: true });
  });

  const wheelState = new WeakMap();
  document.addEventListener('wheel', (e) => {
    if (!getState().isRecording) return;
    const el = e.target;
    if (!(el instanceof HTMLElement)) return;
    let s = wheelState.get(el);
    if (!s) {
      s = { totalDx: 0, totalDy: 0, maxAbsDy: 0, hasHorizontal: false, isPinch: false, timer: null };
      wheelState.set(el, s);
    } else {
      clearTimeout(s.timer);
    }
    s.totalDx += e.deltaX;
    s.totalDy += e.deltaY;
    s.maxAbsDy = Math.max(s.maxAbsDy, Math.abs(e.deltaY));
    if (Math.abs(e.deltaX) > 5) s.hasHorizontal = true;
    if (e.ctrlKey) s.isPinch = true;
    s.timer = setTimeout(() => {
      const absDx = Math.abs(s.totalDx), absDy = Math.abs(s.totalDy);
      if (absDx >= 5 || absDy >= 5) {
        const isTrackpad = s.hasHorizontal || s.maxAbsDy < 50;
        const isH = absDx > absDy;
        const dir = isH ? (s.totalDx > 0 ? 'right' : 'left') : (s.totalDy > 0 ? 'down' : 'up');
        const profile = getProfile();
        emit({
          type: 'wheel',
          target: profile ? computeLocator(el, profile) : null,
          source: s.isPinch ? 'trackpad-pinch' : isTrackpad ? 'trackpad' : 'mouse-wheel',
          direction: s.isPinch ? 'pinch' : dir,
          delta: { x: Math.round(s.totalDx), y: Math.round(s.totalDy) }
        });
      }
      wheelState.delete(el);
    }, 400);
  }, { passive: true, capture: true });

  let selectionTimer = null;
  document.addEventListener('selectionchange', () => {
    if (!getState().isRecording) return;
    clearTimeout(selectionTimer);
    selectionTimer = setTimeout(() => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) return;
      const text = sel.toString().trim();
      if (text.length < 3) return;
      emit({ type: 'text-selection', text: text.slice(0, 500), length: text.length });
    }, 400);
  });

  let touchStartX = 0, touchStartY = 0, touchTarget = null;
  document.addEventListener('touchstart', (e) => {
    if (!getState().isRecording) return;
    const t = e.touches[0]; if (!t) return;
    touchStartX = t.clientX; touchStartY = t.clientY; touchTarget = e.target;
  }, { passive: true, capture: true });

  document.addEventListener('touchend', (e) => {
    if (!getState().isRecording) return;
    const t = e.changedTouches[0]; if (!t) return;
    const dx = t.clientX - touchStartX, dy = t.clientY - touchStartY;
    const absDx = Math.abs(dx), absDy = Math.abs(dy);
    if (absDx < 30 && absDy < 30) return;
    const isH = absDx > absDy;
    const dir = isH ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
    const profile = getProfile();
    emit({
      type: 'swipe',
      target: profile && touchTarget ? computeLocator(touchTarget, profile) : null,
      direction: dir,
      delta: { x: Math.round(dx), y: Math.round(dy) }
    });
  }, { passive: true, capture: true });
}
