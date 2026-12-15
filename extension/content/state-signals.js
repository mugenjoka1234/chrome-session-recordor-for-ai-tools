/**
 * @file Profile-driven MutationObserver for UI state signals (ui-error, ui-success, etc.).
 */

const recentlyReported = new WeakSet();

function getActiveClasses(cls) {
  return String(cls).split(/\s+/).filter(c => c.length > 0 && !c.includes(':'));
}

function matchRule(el, rule) {
  const m = rule.match;
  if (m.tag && el.tagName?.toLowerCase() !== m.tag) return false;
  if (m.selector) {
    try { if (!el.matches(m.selector)) return false; } catch { return false; }
  }
  if (m.classTokens?.length) {
    const active = getActiveClasses(el.className || '');
    const hit = m.classTokens.some(t => active.some(c => c === t || c.startsWith(`${t}/`)));
    if (!hit) return false;
  }
  if (m.ariaAttr) {
    const v = el.getAttribute(m.ariaAttr);
    if (m.value !== undefined && v !== m.value) return false;
    if (m.value === undefined && v == null) return false;
  }
  return true;
}

function evalRules(el, rules) {
  for (const rule of rules) {
    if (matchRule(el, rule)) return rule;
  }
  return null;
}

export function installStateSignals({ getState, emit, getProfile, computeLocator }) {
  const observer = new MutationObserver((mutations) => {
    if (!getState().isRecording) return;
    const profile = getProfile();
    if (!profile) return;
    const stateRules = profile.stateSignals || [];
    const rowRules = profile.rowStateSignals || [];

    for (const mut of mutations) {
      if (mut.type === 'childList') {
        for (const node of mut.addedNodes) {
          if (!(node instanceof HTMLElement)) continue;
          for (const el of [node, ...node.querySelectorAll('*')]) {
            if (!(el instanceof HTMLElement)) continue;
            const hit = evalRules(el, stateRules);
            if (hit && !recentlyReported.has(el)) {
              recentlyReported.add(el);
              const text = (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 100);
              emit({
                type: hit.eventType,
                target: computeLocator(el, profile),
                text,
                matchedRule: JSON.stringify(hit.match),
                takeScreenshot: true
              });
              break;
            }
          }
        }
      }
      if (mut.type === 'attributes' && mut.attributeName === 'class') {
        const el = mut.target;
        if (!(el instanceof HTMLElement)) continue;
        const hit = evalRules(el, rowRules);
        if (hit) {
          const text = (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 80);
          emit({
            type: hit.eventType,
            target: computeLocator(el, profile),
            text,
            rowKey: el.dataset?.key,
            takeScreenshot: true
          });
        }
      }
    }
  });

  const start = () => observer.observe(document.body || document, {
    childList: true, subtree: true, attributes: true,
    attributeFilter: ['class', 'aria-busy'], attributeOldValue: true
  });
  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start);
}
