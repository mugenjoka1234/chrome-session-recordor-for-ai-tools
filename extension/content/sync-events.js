/**
 * @file Synchronization events: dom-settled, network-idle, animation-end, transition-end,
 * aria-busy-change, focus-after-action, dom-content-loaded.
 */

// dom-settled events within this window of a user action carry precedingEventTs,
// which triggers CDP enrichment in background.js. Events outside this window are
// recorded but don't trigger enrichment (background polling noise).
const USER_ACTION_WINDOW_MS = 3000;

export function createDomSettledDetector({ quietMs = 200, emit, getLastUserActionTs = () => 0 }) {
  let timer = null;
  let hasMutated = false;
  function schedule() {
    if (timer) clearTimeout(timer);
    hasMutated = true;
    timer = setTimeout(() => {
      if (hasMutated) {
        const lastTs = getLastUserActionTs();
        const msSinceAction = lastTs > 0 ? performance.now() - lastTs : Infinity;
        const payload = { type: 'dom-settled' };
        if (msSinceAction < USER_ACTION_WINDOW_MS) {
          // Convert performance.now() offset to absolute ISO timestamp
          payload.precedingEventTs = new Date(Date.now() - msSinceAction).toISOString();
        }
        emit(payload);
        hasMutated = false;
      }
      timer = null;
    }, quietMs);
  }
  return { onMutation: schedule };
}

export function createNetworkIdleDetector({ idleMs = 500, emit }) {
  const pending = new Set();
  let timer = null;
  function maybeFire() {
    if (pending.size > 0) return;
    if (timer) return;
    timer = setTimeout(() => {
      if (pending.size === 0) emit({ type: 'network-idle' });
      timer = null;
    }, idleMs);
  }
  return {
    requestStart(id) { if (timer) { clearTimeout(timer); timer = null; } pending.add(id); },
    requestEnd(id) { pending.delete(id); maybeFire(); }
  };
}

export function installSyncEvents({ getState, emit }) {
  let lastClickAt = 0;

  const domSettled = createDomSettledDetector({
    quietMs: 200,
    emit: (e) => { if (getState().isRecording) emit(e); },
    getLastUserActionTs: () => lastClickAt,
  });
  const observer = new MutationObserver(() => domSettled.onMutation());
  const start = () => observer.observe(document.body || document, { childList: true, subtree: true, attributes: true });
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);

  const netIdle = createNetworkIdleDetector({
    idleMs: 500,
    emit: (e) => { if (getState().isRecording) emit(e); }
  });
  window.addEventListener('message', (ev) => {
    if (ev.source !== window) return;
    if (!ev.data?.__SESSION_RECORDER_NETWORK__) return;
    const type = ev.data.event?.type;
    const id = ev.data.event?.requestId;
    if (type === 'network-request') netIdle.requestStart(id);
    if (type === 'network-response') netIdle.requestEnd(id);
  });

  ['animationend', 'transitionend'].forEach(name => {
    document.addEventListener(name, (e) => {
      if (!getState().isRecording) return;
      emit({
        type: name === 'animationend' ? 'animation-end' : 'transition-end',
        animationName: e.animationName,
        propertyName: e.propertyName,
        target: null
      });
    }, true);
  });

  const ariaBusyObserver = new MutationObserver((muts) => {
    if (!getState().isRecording) return;
    for (const m of muts) {
      if (m.attributeName !== 'aria-busy') continue;
      const busy = m.target.getAttribute('aria-busy') === 'true';
      emit({ type: 'aria-busy-change', busy });
    }
  });
  const startAria = () => ariaBusyObserver.observe(document.body || document, {
    subtree: true, attributes: true, attributeFilter: ['aria-busy']
  });
  if (document.body) startAria(); else document.addEventListener('DOMContentLoaded', startAria);

  document.addEventListener('click', () => { lastClickAt = performance.now(); }, true);
  document.addEventListener('focusin', () => {
    if (!getState().isRecording) return;
    if (performance.now() - lastClickAt < 200) {
      emit({ type: 'focus-after-action' });
    }
  }, true);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      if (getState().isRecording) emit({ type: 'dom-content-loaded' });
    });
  } else if (getState().isRecording) {
    emit({ type: 'dom-content-loaded' });
  }
}
