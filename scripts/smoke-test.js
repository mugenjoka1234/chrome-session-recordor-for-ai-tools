/**
 * Reads a JSONL file exported from the extension and verifies the v1.0 schema.
 * Usage: node scripts/smoke-test.js ~/Downloads/session-XXXXX.jsonl
 */
import { readFileSync } from 'node:fs';

const REQUIRED_FIELDS = ['schemaVersion', 'id', 'monotonicTs', 'idempotencyKey', 'sessionId', 'type', 'timestamp', 'extensions'];
const KNOWN_TYPES = new Set([
  'session-start', 'session-end', 'click', 'change', 'submit', 'focus', 'scroll', 'wheel', 'swipe',
  'navigation', 'js-error', 'promise-error', 'console-error',
  'ui-error', 'ui-warning', 'ui-success', 'ui-loading', 'row-error', 'row-saved',
  'network-request', 'network-response',
  'dom-settled', 'network-idle', 'animation-end', 'transition-end', 'aria-busy-change',
  'focus-after-action', 'dom-content-loaded', 'checkpoint'
]);

const path = process.argv[2];
if (!path) { console.error('Usage: node scripts/smoke-test.js <jsonl-file>'); process.exit(1); }

const lines = readFileSync(path, 'utf8').split('\n').filter(Boolean);
let errors = 0;
const seenTypes = new Set();

for (let i = 0; i < lines.length; i++) {
  try {
    const { event } = JSON.parse(lines[i]);
    if (!event) { console.error(`Line ${i+1}: missing event wrapper`); errors++; continue; }
    for (const f of REQUIRED_FIELDS) {
      if (event[f] === undefined) { console.error(`Line ${i+1}: missing field ${f}`); errors++; }
    }
    if (!KNOWN_TYPES.has(event.type)) {
      console.error(`Line ${i+1}: unknown event type "${event.type}"`);
      errors++;
    }
    seenTypes.add(event.type);
  } catch (err) {
    console.error(`Line ${i+1}: JSON parse error — ${err.message}`);
    errors++;
  }
}

console.log(`\n=== Summary ===`);
console.log(`Total lines: ${lines.length}`);
console.log(`Errors: ${errors}`);
console.log(`Event types seen: ${[...seenTypes].sort().join(', ')}`);
process.exit(errors > 0 ? 1 : 0);
