/**
 * @file Pattern detection engine.
 */

/**
 * @param {Object[]} events
 * @param {Object[]} rules   — each has id, name, detect(events) fn
 * @returns {Object[]} signals
 */
export function runDetectors(events, rules) {
  const signals = [];
  for (const rule of rules) {
    try {
      const found = rule.detect(events);
      signals.push(...(found || []));
    } catch (err) {
      console.warn(`[detector] rule ${rule.id} threw: ${err.message}`);
    }
  }
  return signals;
}
