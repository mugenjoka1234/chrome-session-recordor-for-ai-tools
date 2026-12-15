/**
 * @file Event-schema primitives: monotonic IDs, timestamps, idempotency keys, causation tracking.
 * Pure module; no DOM access beyond `performance` and `crypto`.
 */

const CAUSATION_BOUNDARY_TYPES = new Set([
  'click', 'change', 'submit', 'focus', 'scroll', 'wheel', 'swipe',
  'navigation', 'checkpoint'
]);

// Deterministic 32-bit hash (FNV-1a) for stable idempotency keys in tests.
// Content-addressable enough for our dedup needs; collisions are not catastrophic.
function fnv1aHex(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/**
 * @param {{sessionId: string}} config
 */
export function createSchema({ sessionId }) {
  let nextId = 0;
  let lastUserEventId = null;

  return {
    /**
     * @param {{type: string, url?: string, _overrideMonotonicTs?: number, _overrideId?: number}} partial
     */
    next(partial) {
      const id = partial._overrideId ?? (++nextId);
      if (partial._overrideId !== undefined) nextId = Math.max(nextId, id);

      const monotonicTs = partial._overrideMonotonicTs ?? (performance.timeOrigin + performance.now());
      const timestamp = new Date().toISOString();
      const url = partial.url ?? (typeof location !== 'undefined' ? location.href : '');

      // Causation: boundary events become the new "last user event";
      // non-boundary events inherit whichever user event last ran.
      let causationId = null;
      if (partial.type !== 'session-start') {
        if (CAUSATION_BOUNDARY_TYPES.has(partial.type)) {
          lastUserEventId = id;
        } else {
          causationId = lastUserEventId;
        }
      }

      const idempotencyKey = fnv1aHex(
        [sessionId, monotonicTs, partial.type, url, id].join('|')
      );

      return {
        schemaVersion: '1.0',
        id,
        monotonicTs,
        causationId,
        idempotencyKey,
        sessionId,
        type: partial.type,
        timestamp,
        url,
        extensions: {}
      };
    },

    maxIdSeen() { return nextId; }
  };
}
