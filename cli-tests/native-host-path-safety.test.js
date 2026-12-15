/**
 * Regression: SESSION_IMPORT payloads are browser-supplied. A page-world script
 * can inject events (via the postMessage bridge) with a string `_overrideId`
 * and a `session-start` carrying `profile`, both of which the host turns into
 * filesystem path segments. Neither may escape the sessions directory.
 *
 * Spawns the real host with HOME pointed at a temp dir and speaks the native
 * messaging framing (4-byte LE length prefix + JSON).
 */
import { describe, it, expect } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdtempSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const HOST = join(dirname(fileURLToPath(import.meta.url)), '..', 'native-host', 'session-recorder-host.js');
const PNG_B64 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

function frame(obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  const hdr = Buffer.alloc(4);
  hdr.writeUInt32LE(body.length, 0);
  return Buffer.concat([hdr, body]);
}

/** Sends one message to a fresh host process and resolves with its first reply. */
function roundTrip(home, msg) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [HOST], { env: { ...process.env, HOME: home }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = Buffer.alloc(0);
    child.stdout.on('data', (chunk) => {
      out = Buffer.concat([out, chunk]);
      if (out.length >= 4) {
        const len = out.readUInt32LE(0);
        if (out.length >= 4 + len) {
          child.stdin.end();
          resolve(JSON.parse(out.subarray(4, 4 + len).toString('utf8')));
        }
      }
    });
    child.on('error', reject);
    child.on('exit', (code) => { if (!out.length) reject(new Error(`host exited (${code}) without reply`)); });
    child.stdin.write(frame(msg));
  });
}

function walk(dir, acc = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, acc); else acc.push(p);
  }
  return acc;
}

function jsonl(events) {
  return events.map(([event, screenshot]) => JSON.stringify({ sessionId: event.sessionId, event, screenshot })).join('\n') + '\n';
}

describe('native host SESSION_IMPORT path safety', () => {
  it('does not let page-controlled profile or event.id escape the sessions directory', async () => {
    const home = mkdtempSync(join(tmpdir(), 'srec-host-'));
    const sid = 'session-traversal-test';
    const payload = jsonl([
      [{ type: 'session-start', id: 0, sessionId: sid, timestamp: '2026-05-07T14:33:00.000Z',
         intent: 'traversal test', profile: '../../../../escape-dir' }, null],
      [{ type: 'network-response', id: '../../../../escape', sessionId: sid, timestamp: '2026-05-07T14:33:01.000Z' }, PNG_B64],
      [{ type: 'click', id: 2, sessionId: sid, timestamp: '2026-05-07T14:33:02.000Z' }, PNG_B64],
      [{ type: 'session-end', id: 3, sessionId: sid, timestamp: '2026-05-07T14:33:03.000Z', maxIdSeen: 3 }, null],
    ]);

    // profile: null mirrors the extension when no profile is active (falls back to startEvent.profile)
    const reply = await roundTrip(home, { type: 'SESSION_IMPORT', sessionId: sid, jsonl: payload, profile: null });

    expect(reply.type).toBe('IMPORTED');
    const sessionsRoot = join(home, 'Library', 'Application Support', 'session-recorder', 'sessions');
    expect(reply.sessionDir.startsWith(join(sessionsRoot, 'tailwind-generic') + '/')).toBe(true);
    expect(existsSync(join(home, 'escape-dir'))).toBe(false);

    const files = walk(home);
    expect(files.some(f => f.endsWith('escape.png'))).toBe(false);
    // Every written file stays inside the imported session folder
    for (const f of files) expect(f.startsWith(reply.sessionDir + '/')).toBe(true);

    // The integer-id screenshot is still written; the bad-id event simply has no screenshotRef
    expect(statSync(join(reply.sessionDir, 'screenshots', '0002.png')).size).toBeGreaterThan(0);
    const events = readFileSync(join(reply.sessionDir, 'events.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l).event);
    expect(events).toHaveLength(4);
    expect(events[1].screenshotRef).toBeUndefined();
    expect(events[2].screenshotRef).toBe('screenshots/0002.png');
  });

  it('keeps legitimate profile names as the session subdirectory', async () => {
    const home = mkdtempSync(join(tmpdir(), 'srec-host-'));
    const sid = 'session-legit-profile';
    const payload = jsonl([
      [{ type: 'session-start', id: 0, sessionId: sid, timestamp: '2026-05-07T14:33:00.000Z', intent: 'ok', profile: 'example-store' }, null],
      [{ type: 'session-end', id: 1, sessionId: sid, timestamp: '2026-05-07T14:33:01.000Z', maxIdSeen: 1 }, null],
    ]);
    const reply = await roundTrip(home, { type: 'SESSION_IMPORT', sessionId: sid, jsonl: payload, profile: 'example-migrations' });
    expect(reply.type).toBe('IMPORTED');
    const sessionsRoot = join(home, 'Library', 'Application Support', 'session-recorder', 'sessions');
    expect(reply.sessionDir.startsWith(join(sessionsRoot, 'example-migrations') + '/')).toBe(true);
    expect(existsSync(join(reply.sessionDir, 'meta.json'))).toBe(true);
  });
});
