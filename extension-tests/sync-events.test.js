import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createDomSettledDetector, createNetworkIdleDetector } from '../extension/content/sync-events.js';

describe('dom-settled', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('emits exactly once after the quiet period', () => {
    const events = [];
    const detector = createDomSettledDetector({ quietMs: 200, emit: (e) => events.push(e) });
    detector.onMutation();
    vi.advanceTimersByTime(100);
    detector.onMutation();
    vi.advanceTimersByTime(100);
    expect(events.length).toBe(0);
    vi.advanceTimersByTime(200);
    expect(events.length).toBe(1);
    expect(events[0].type).toBe('dom-settled');
  });

  it('does not emit without any mutation', () => {
    const events = [];
    createDomSettledDetector({ quietMs: 200, emit: (e) => events.push(e) });
    vi.advanceTimersByTime(500);
    expect(events.length).toBe(0);
  });
});

describe('network-idle', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('emits after idleMs with no pending requests', () => {
    const events = [];
    const det = createNetworkIdleDetector({ idleMs: 500, emit: (e) => events.push(e) });
    det.requestStart('a');
    det.requestEnd('a');
    vi.advanceTimersByTime(500);
    expect(events.length).toBe(1);
    expect(events[0].type).toBe('network-idle');
  });

  it('does not emit while requests are pending', () => {
    const events = [];
    const det = createNetworkIdleDetector({ idleMs: 500, emit: (e) => events.push(e) });
    det.requestStart('a');
    vi.advanceTimersByTime(1000);
    expect(events.length).toBe(0);
  });
});
