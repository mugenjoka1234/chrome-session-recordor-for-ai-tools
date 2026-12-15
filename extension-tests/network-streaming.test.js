import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFetchPatch, _resetForTest } from '../extension/injected/patches.js';

const originalFetch = globalThis.fetch;
afterEach(() => {
  _resetForTest();
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('fetch capture with an open SSE response', () => {
  it.each(['text/event-stream', 'text/event-stream; charset=utf-8', 'Text/Event-Stream; charset=UTF-8'])(
    'returns %s at headers and lets the page read readiness before EOF', async (contentType) => {
      let controller;
      const encoder = new TextEncoder();
      const firstFrame = 'event: replay_complete\ndata: {"replayedCount":0}\n\n';
      const stream = new ReadableStream({ start(c) {
        controller = c;
        c.enqueue(encoder.encode(firstFrame));
      } });
      const response = new Response(stream, { headers: {
        'Content-Type': contentType,
        'x-request-id': 'fixture-request',
        'set-cookie': 'private-fixture',
      } });
      const clone = vi.spyOn(response, 'clone');
      globalThis.fetch = vi.fn(async () => response);
      const emit = vi.fn();
      // The extension installs full capture by default, before recording starts.
      installFetchPatch({ emit, profile: null });
      let delivered = false;
      const pending = globalThis.fetch(new Request('https://agent.test/stream'))
        .then(value => { delivered = true; return value; });
      try {
        await vi.waitFor(() => expect(delivered).toBe(true), { timeout: 200, interval: 10 });
        const received = await pending;
        expect(received).toBe(response);
        expect(clone).not.toHaveBeenCalled();
        const reader = received.body.getReader();
        expect(new TextDecoder().decode((await reader.read()).value)).toBe(firstFrame);
        controller.enqueue(encoder.encode(': heartbeat\n\n'));
        expect(new TextDecoder().decode((await reader.read()).value)).toBe(': heartbeat\n\n');
        reader.releaseLock();
        expect(emit).toHaveBeenCalledWith(expect.objectContaining({
          type: 'network-response', status: 200, responseBody: undefined,
          xRequestId: 'fixture-request',
          responseHeaders: expect.objectContaining({ 'set-cookie': '[redacted]' }),
        }));
      } finally {
        // Close even against the broken wrapper so a failed test leaves no hanging read.
        controller.close();
        await pending;
      }
    }
  );

  it('continues capturing and redacting finite JSON without consuming the page response', async () => {
    const body = JSON.stringify({ token: 'private-fixture', result: 'ok' });
    const response = new Response(body, { headers: { 'Content-Type': 'application/json' } });
    globalThis.fetch = vi.fn(async () => response);
    const emit = vi.fn();
    installFetchPatch({ emit, profile: null });
    const received = await globalThis.fetch('https://agent.test/api');
    expect(await received.text()).toBe(body);
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({
      type: 'network-response', responseBody: '{"token":"[redacted]","result":"ok"}',
    }));
  });
});
