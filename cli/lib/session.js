/**
 * @file Session folder utilities: naming, meta parsing, event extraction.
 */

function intentToSlug(text) {
  if (!text?.trim()) return 'session';
  return text
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .trim()
    .split(/\s+/)
    .slice(0, 3)
    .join('-')
    .slice(0, 40)
    .replace(/-+$/, '') || 'session';
}

/**
 * Generates a canonical session folder slug.
 * Format: {ISO-date-to-minute}-{intent-slug}-{rand4}
 */
export function makeSessionSlug(timestamp, intent) {
  const dt = new Date(timestamp);
  const datePart = dt.toISOString()
    .slice(0, 16)
    .replace(/:/g, '-');
  const slugPart = intentToSlug(intent);
  const rand = Math.random().toString(36).slice(2, 6);
  return `${datePart}-${slugPart}-${rand}`;
}

/**
 * Builds meta.json contents from a session-start event.
 */
export function parseMetaFromStartEvent(startEvent, profileName, profileVersion) {
  return {
    schemaVersion: '1.0',
    sessionId: startEvent.sessionId,
    profile: profileName,
    profileVersion,
    intent: startEvent.intent || '',
    producer: startEvent.producer || {},
    viewport: startEvent.viewport || { width: 0, height: 0 },
    lang: startEvent.lang || 'en',
    recording: {
      startedAt: startEvent.timestamp,
      stoppedAt: null,
      durationMs: null
    },
    browser: startEvent.producer
      ? { name: 'Chrome', version: startEvent.producer.userAgent || '' }
      : {},
    eventCount: 0,
    maxIdSeen: 0,
    truncated: false,
    notes: []
  };
}

/**
 * Parses a raw JSONL string from the extension export.
 * Each line: { sessionId, event, screenshot }
 * @returns {{ events: Object[], screenshots: (string|null)[] }}
 */
export function extractEvents(rawJSONL) {
  const events = [];
  const screenshots = [];

  for (const line of rawJSONL.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const { event, screenshot } = JSON.parse(trimmed);
      if (!event) continue;
      events.push(event);
      screenshots.push(screenshot ?? null);
    } catch {
      // skip malformed lines
    }
  }

  return { events, screenshots };
}
