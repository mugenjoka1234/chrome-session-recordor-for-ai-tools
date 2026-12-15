/**
 * Regression: `session-recorder import` consumes extension JSONL exports whose
 * events can be page-influenced (postMessage bridge → `_overrideId`, injected
 * `session-start.profile`). Those values must not become traversing path segments.
 */
import { describe, it, expect } from 'vitest';
import { writeFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { runImport } from '../cli/commands/import.js';
import { getSessionsDir, DATA_ROOT } from '../cli/lib/storage.js';

const PNG_B64 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

function findSessionByID(profileName, sessionId) {
  const profileDir = getSessionsDir(profileName);
  if (!existsSync(profileDir)) return null;
  for (const d of readdirSync(profileDir, { withFileTypes: true }).filter(e => e.isDirectory())) {
    try {
      const meta = JSON.parse(readFileSync(join(profileDir, d.name, 'meta.json'), 'utf8'));
      if (meta.sessionId === sessionId) return join(profileDir, d.name);
    } catch {}
  }
  return null;
}

describe('import path safety', () => {
  it('falls back to the default profile and skips non-integer screenshot ids', async () => {
    const tag = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const sid = `session-traversal-${tag}`;
    const escapeDir = `escape-dir-${tag}`;
    const events = [
      [{ type: 'session-start', id: 0, sessionId: sid, timestamp: '2026-05-07T14:33:00.000Z',
         idempotencyKey: `${sid}-start`, intent: 'traversal test', profile: `../../../../${escapeDir}`,
         producer: {}, viewport: { width: 0, height: 0 }, url: '', extensions: {} }, null],
      [{ type: 'network-response', id: `../../../../escape-${tag}`, sessionId: sid,
         timestamp: '2026-05-07T14:33:01.000Z', url: 'https://example.test/', extensions: {} }, PNG_B64],
      [{ type: 'click', id: 2, sessionId: sid, timestamp: '2026-05-07T14:33:02.000Z', url: 'https://example.test/', extensions: {} }, PNG_B64],
      [{ type: 'session-end', id: 3, sessionId: sid, timestamp: '2026-05-07T14:33:03.000Z', maxIdSeen: 3, extensions: {} }, null],
    ];
    const jsonlPath = join(tmpdir(), `session-${tag}.jsonl`);
    writeFileSync(jsonlPath, events.map(([event, screenshot]) => JSON.stringify({ sessionId: sid, event, screenshot })).join('\n') + '\n');

    await runImport([jsonlPath]);

    const sessionDir = findSessionByID('tailwind-generic', sid);
    expect(sessionDir).not.toBeNull();
    expect(existsSync(resolve(DATA_ROOT, '..', '..', '..', escapeDir))).toBe(false);
    expect(existsSync(resolve(DATA_ROOT, `escape-${tag}.png`))).toBe(false);
    expect(existsSync(join(sessionDir, 'screenshots', '0002.png'))).toBe(true);
    expect(readdirSync(join(sessionDir, 'screenshots'))).toEqual(['0002.png']);

    const imported = readFileSync(join(sessionDir, 'events.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l).event);
    expect(imported[1].screenshotRef).toBeUndefined();
    expect(imported[2].screenshotRef).toBe('screenshots/0002.png');
    expect(JSON.parse(readFileSync(join(sessionDir, 'meta.json'), 'utf8')).profile).toBe('tailwind-generic');
  });
});
