/**
 * @file Captures the DOM state of an element at the moment of interaction.
 * Used by click/change/submit to defend Playwright tests against flakiness.
 */

/**
 * @param {Element} el
 * @returns {import('./types.js').ElementStateAtInteraction}
 */
export function captureElementState(el) {
  if (!el || !(el instanceof Element)) {
    return {
      bbox: { x: 0, y: 0, width: 0, height: 0 },
      inViewport: false,
      computed: {},
      animating: false,
      overlayElements: []
    };
  }

  const r = el.getBoundingClientRect();
  const bbox = {
    x: Math.round(r.left),
    y: Math.round(r.top),
    width: Math.round(r.width),
    height: Math.round(r.height)
  };

  const cs = window.getComputedStyle ? window.getComputedStyle(el) : null;
  const computed = cs ? {
    pointerEvents: cs.pointerEvents,
    visibility: cs.visibility,
    opacity: parseFloat(cs.opacity) || 1,
    display: cs.display,
    zIndex: cs.zIndex
  } : {};

  const viewportH = window.innerHeight || document.documentElement.clientHeight;
  const viewportW = window.innerWidth || document.documentElement.clientWidth;
  const inViewport = r.top >= 0 && r.left >= 0 && r.bottom <= viewportH && r.right <= viewportW;

  let animating = false;
  if (typeof el.getAnimations === 'function') {
    try { animating = el.getAnimations().some(a => a.playState === 'running'); } catch { /* ignore */ }
  }

  const cx = Math.round(r.left + r.width / 2);
  const cy = Math.round(r.top + r.height / 2);
  const overlayElements = [];
  if (cx >= 0 && cy >= 0 && cx < viewportW && cy < viewportH) {
    try {
      const top = document.elementFromPoint(cx, cy);
      if (top && top !== el && !el.contains(top)) {
        const topCs = window.getComputedStyle(top);
        overlayElements.push({
          selector: top.tagName.toLowerCase() + (top.id ? `#${top.id}` : ''),
          zIndex: topCs.zIndex === 'auto' ? 0 : parseInt(topCs.zIndex) || 0
        });
      }
    } catch { /* ignore */ }
  }

  return { bbox, inViewport, computed, animating, overlayElements };
}
