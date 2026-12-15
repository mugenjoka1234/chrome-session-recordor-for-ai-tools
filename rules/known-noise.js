/**
 * @file Known-benign error/console messages that should not be reported as
 * defects on their own. Shared by two consumers that must stay in sync:
 *   - rules/core.js's JS_RUNTIME_ERROR (mechanical, unconditional suppression —
 *     no judgment capability, so no exceptions applied here)
 *   - plugin/commands/session-analyzer.md's Tier 1 write-up (LLM judgment —
 *     suppressed by default, but reads `exceptionNote` to decide whether
 *     corroborating evidence in THIS session overrides the suppression)
 *
 * `match` is a plain case-insensitive substring check, deliberately not a
 * regex — this list has zero ReDoS surface by construction.
 */

export const KNOWN_NOISE = [
  {
    id: 'EXTENSION_MESSAGING_TORN_DOWN',
    match: 'Receiving end does not exist',
    reason: "The extension's own internal messaging noise — fires when a content script's context has been torn down (e.g. the tab navigated or reloaded) before a chrome.runtime.sendMessage call resolved.",
    exceptionNote: 'None — never attributable to the product being tested, only to the recorder itself.',
  },
  {
    id: 'RESIZE_OBSERVER_LOOP',
    match: 'ResizeObserver loop completed with undelivered notifications',
    reason: 'A well-documented, purely benign Chromium timing warning — fires when a ResizeObserver callback would require another synchronous layout pass and the browser skips it. Does not indicate incorrect layout or broken functionality.',
    exceptionNote: 'None realistic — if the page also shows an actual visible layout break at the same moment, cite that break itself as its own finding (screenshot/behavioral evidence), not this message.',
  },
  {
    id: 'GENERIC_CROSSORIGIN_SCRIPT_ERROR',
    match: 'Script error.',
    reason: 'Generic cross-origin JS error with no stack trace or detail — the browser strips detail from errors thrown by scripts loaded from a different origin (most commonly third-party analytics/ads), not the page under test.',
    exceptionNote: "Ignore unless the user's flow was visibly interrupted at the same timestamp (a stalled navigation, a missing dom-settled, or a subsequent error) — then cite that interruption as the finding, not this message.",
  },
];

export function isKnownNoise(message) {
  if (!message) return false;
  const lower = String(message).toLowerCase();
  return KNOWN_NOISE.some(entry => lower.includes(entry.match.toLowerCase()));
}
