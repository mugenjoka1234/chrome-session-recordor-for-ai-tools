import { describe, it, expect, beforeEach } from 'vitest';
import { createSchema } from '../extension/content/schema.js';

describe('schema', () => {
  let schema;
  beforeEach(() => {
    schema = createSchema({ sessionId: 'sess-xyz' });
  });

  it('assigns monotonically increasing ids', () => {
    const a = schema.next({ type: 'click' });
    const b = schema.next({ type: 'click' });
    expect(b.id).toBe(a.id + 1);
  });

  it('attaches sessionId and schemaVersion', () => {
    const e = schema.next({ type: 'click' });
    expect(e.sessionId).toBe('sess-xyz');
    expect(e.schemaVersion).toBe('1.0');
  });

  it('computes monotonicTs from performance', () => {
    const e = schema.next({ type: 'click' });
    expect(typeof e.monotonicTs).toBe('number');
    expect(e.monotonicTs).toBeGreaterThan(0);
  });

  it('computes a stable idempotencyKey for identical inputs', () => {
    const a = schema.next({ type: 'click', url: 'https://a.com' });
    const fresh = createSchema({ sessionId: 'sess-xyz' });
    const b = fresh.next({
      type: 'click',
      url: 'https://a.com',
      _overrideMonotonicTs: a.monotonicTs,
      _overrideId: a.id
    });
    expect(b.idempotencyKey).toBe(a.idempotencyKey);
  });

  it('tracks causationId from the most recent user event', () => {
    const click = schema.next({ type: 'click' });
    const network = schema.next({ type: 'network-request' });
    expect(network.causationId).toBe(click.id);
  });

  it('does not set causationId for session-start', () => {
    const e = schema.next({ type: 'session-start' });
    expect(e.causationId).toBeNull();
  });

  it('exposes extensions as an empty open-map', () => {
    const e = schema.next({ type: 'click' });
    expect(e.extensions).toEqual({});
  });
});
