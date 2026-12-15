import { describe, it, expect } from 'vitest';
import {
  makeSessionSlug,
  parseMetaFromStartEvent,
  extractEvents,
} from '../cli/lib/session.js';

describe('makeSessionSlug', () => {
  it('produces {ISO-date-to-minute}-{slug}-{rand4} format', () => {
    const slug = makeSessionSlug('2026-05-07T14:33:02.451Z', 'Verify uppercase SKU save');
    expect(slug).toMatch(/^2026-05-07T14-33-verify-uppercase-sku-[a-z0-9]{4}$/);
  });

  it('falls back to "session" when intent is empty', () => {
    const slug = makeSessionSlug('2026-05-07T14:33:00.000Z', '');
    expect(slug).toMatch(/^2026-05-07T14-33-session-[a-z0-9]{4}$/);
  });

  it('truncates long intents to max 40 chars in slug', () => {
    const slug = makeSessionSlug('2026-05-07T14:33:00.000Z', 'This is a very long intent string that exceeds the limit');
    const parts = slug.split('-');
    const slugPart = parts.slice(2, -1).join('-');
    expect(slugPart.length).toBeLessThanOrEqual(40);
  });
});

describe('parseMetaFromStartEvent', () => {
  it('extracts sessionId, intent, producer, profile from session-start event', () => {
    const startEvent = {
      type: 'session-start',
      sessionId: 'session-2026-05-07-abc123',
      timestamp: '2026-05-07T14:33:02.451Z',
      intent: 'Verify uppercase SKU',
      producer: { extensionVersion: '0.1.0', schemaVersion: '1.0', userAgent: 'Chrome/130' },
      viewport: { width: 1440, height: 900 },
      extensions: {}
    };
    const meta = parseMetaFromStartEvent(startEvent, 'example-store', 7);
    expect(meta.sessionId).toBe('session-2026-05-07-abc123');
    expect(meta.intent).toBe('Verify uppercase SKU');
    expect(meta.profile).toBe('example-store');
    expect(meta.profileVersion).toBe(7);
    expect(meta.producer.extensionVersion).toBe('0.1.0');
    expect(meta.schemaVersion).toBe('1.0');
  });
});

describe('extractEvents', () => {
  it('parses JSONL lines into event objects', () => {
    const line1 = JSON.stringify({
      sessionId: 'sess-1',
      event: { id: 1, type: 'click', timestamp: '2026-05-07T14:33:03Z' },
      screenshot: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAA'
    });
    const line2 = JSON.stringify({
      sessionId: 'sess-1',
      event: { id: 2, type: 'navigation', timestamp: '2026-05-07T14:33:04Z' },
      screenshot: null
    });
    const result = extractEvents([line1, line2].join('\n'));
    expect(result.events).toHaveLength(2);
    expect(result.events[0].type).toBe('click');
    expect(result.screenshots[0]).toBeTruthy();
    expect(result.screenshots[1]).toBeNull();
  });
});
