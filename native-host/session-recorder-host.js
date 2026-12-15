#!/usr/bin/env node
/**
 * Session Recorder Native Messaging Host
 *
 * Registered with Chrome so the extension can auto-import sessions without
 * any manual Export → file → import step. When the user stops recording,
 * the extension sends the JSONL data here, and this host writes it directly
 * to the OS app-data sessions directory.
 *
 * Chrome native messaging protocol:
 *   - stdin: 4-byte little-endian length prefix + JSON
 *   - stdout: 4-byte little-endian length prefix + JSON response
 *
 * Messages handled:
 *   { type: "PING" }
 *     → { type: "PONG", version: "0.1.0" }
 *
 *   { type: "SESSION_CHUNK", sessionId, chunkIndex, totalChunks, data }
 *     → { type: "CHUNK_RECEIVED", chunkIndex }
 *
 *   { type: "SESSION_COMPLETE", sessionId, totalChunks, profile }
 *     → { type: "IMPORTED", sessionDir } or { type: "ERROR", message }
 *
 * Sessions go to: ~/Library/Application Support/session-recorder/sessions/
 */

import { createWriteStream, mkdirSync, writeFileSync, readFileSync,
         existsSync, renameSync, readdirSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

// ── OS-standard sessions path (mirrors cli/lib/storage.js) ───────────────────
// env-paths for 'session-recorder' on macOS = ~/Library/Application Support/session-recorder
const DATA_ROOT = join(homedir(), 'Library', 'Application Support', 'session-recorder');
const SESSIONS_ROOT = join(DATA_ROOT, 'sessions');
const DEFAULT_PROFILE = 'tailwind-generic';

// ── Path-segment safety (mirrors cli/lib/storage.js) ─────────────────────────
// Everything in a SESSION_IMPORT is browser-supplied: the active profile name
// and every event (including event.id) can be influenced by page-world scripts
// via the postMessage bridge. Both values become filesystem path segments
// below, so they are constrained to a single, non-traversing segment here.
const SAFE_PROFILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** Returns `name` if it is a safe single path segment, else DEFAULT_PROFILE. */
function safeProfileName(name) {
  if (typeof name === 'string' && SAFE_PROFILE_RE.test(name)) return name;
  if (name) log(`Ignoring unsafe profile name ${JSON.stringify(name)}; using ${DEFAULT_PROFILE}`);
  return DEFAULT_PROFILE;
}

/** Relative screenshot path for an event id, or null if the id is not a non-negative integer. */
function screenshotFileFor(id) {
  const s = String(id);
  return /^[0-9]+$/.test(s) ? `screenshots/${s.padStart(4, '0')}.png` : null;
}

// ── In-memory chunk reassembly ────────────────────────────────────────────────
const pending = new Map(); // sessionId → { chunks: Map<index, string>, total, profile }

// ── Native messaging protocol ─────────────────────────────────────────────────

function sendMessage(obj) {
  const json = JSON.stringify(obj);
  const buf  = Buffer.from(json, 'utf8');
  const hdr  = Buffer.alloc(4);
  hdr.writeUInt32LE(buf.length, 0);
  process.stdout.write(hdr);
  process.stdout.write(buf);
}

function readMessage() {
  return new Promise((resolve, reject) => {
    let headerBuf = Buffer.alloc(0);
    let bodyBuf   = Buffer.alloc(0);
    let bodyLen   = -1;

    const onData = (chunk) => {
      if (bodyLen < 0) {
        headerBuf = Buffer.concat([headerBuf, chunk]);
        if (headerBuf.length >= 4) {
          bodyLen = headerBuf.readUInt32LE(0);
          const remainder = headerBuf.slice(4);
          bodyBuf = remainder;
          headerBuf = Buffer.alloc(0);
        }
      } else {
        bodyBuf = Buffer.concat([bodyBuf, chunk]);
      }

      if (bodyLen >= 0 && bodyBuf.length >= bodyLen) {
        process.stdin.off('data', onData);
        try {
          resolve(JSON.parse(bodyBuf.slice(0, bodyLen).toString('utf8')));
        } catch (e) {
          reject(e);
        }
      }
    };

    process.stdin.on('data', onData);
    process.stdin.once('error', reject);
    process.stdin.once('end', () => reject(new Error('stdin closed')));
  });
}

// ── Session import logic ──────────────────────────────────────────────────────

function makeSessionSlug(timestamp, intent) {
  if (!timestamp) return `session-${Date.now()}-xxxx`;
  const dt = new Date(timestamp);
  const datePart = dt.toISOString().slice(0, 16).replace(/:/g, '-');
  const slug = (intent || 'session')
    .trim().toLowerCase()
    .replace(/[^a-z0-9\s]/g, '').trim()
    .split(/\s+/).slice(0, 3).join('-').slice(0, 30) || 'session';
  const rand = Math.random().toString(36).slice(2, 6);
  return `${datePart}-${slug}-${rand}`;
}

function importSession(rawJSONL, profileName) {
  const lines  = rawJSONL.split('\n').filter(Boolean);
  const events = [];
  const screenshots = [];

  for (const line of lines) {
    try {
      const { event, screenshot } = JSON.parse(line);
      if (event) { events.push(event); screenshots.push(screenshot ?? null); }
    } catch {}
  }

  if (!events.length) throw new Error('No events found in JSONL');

  const startEvent = events.find(e => e.type === 'session-start');
  const endEvent   = [...events].reverse().find(e => e.type === 'session-end');

  const profile    = safeProfileName(profileName || startEvent?.profile || DEFAULT_PROFILE);
  const sessionDir = join(SESSIONS_ROOT, profile,
    makeSessionSlug(startEvent?.timestamp, startEvent?.intent));

  if (existsSync(sessionDir)) return sessionDir; // idempotent

  const tmpDir = sessionDir + '.tmp';
  mkdirSync(join(tmpDir, 'screenshots'), { recursive: true });
  mkdirSync(join(tmpDir, 'findings'),    { recursive: true });

  // Extract screenshots, rewrite events
  const rewritten = events.map((event, i) => {
    const b64 = screenshots[i];
    if (b64 && typeof b64 === 'string' && b64.startsWith('data:image/')) {
      const screenshotFile = screenshotFileFor(event.id);
      if (!screenshotFile) {
        log(`Skipping screenshot for event with non-integer id ${JSON.stringify(event.id)}`);
        return event;
      }
      const data = b64.split(',')[1];
      if (data) writeFileSync(join(tmpDir, screenshotFile), Buffer.from(data, 'base64'));
      return { ...event, screenshotRef: screenshotFile };
    }
    return event;
  });

  const eventsJSONL = rewritten
    .map(e => JSON.stringify({ event: e, sessionId: startEvent?.sessionId }))
    .join('\n') + '\n';
  writeFileSync(join(tmpDir, 'events.jsonl'), eventsJSONL, 'utf8');

  // Build meta.json
  const meta = {
    schemaVersion:  '1.0',
    sessionId:      startEvent?.sessionId || `session-${Date.now()}`,
    profile,
    profileVersion: startEvent?.profileVersion || 1,
    intent:         startEvent?.intent || '',
    producer:       startEvent?.producer || {},
    viewport:       startEvent?.viewport || { width: 0, height: 0 },
    recording: {
      startedAt:  startEvent?.timestamp || null,
      stoppedAt:  endEvent?.timestamp   || null,
      durationMs: (startEvent?.timestamp && endEvent?.timestamp)
        ? new Date(endEvent.timestamp) - new Date(startEvent.timestamp) : null
    },
    eventCount:   events.length,
    maxIdSeen:    endEvent?.maxIdSeen || Math.max(...events.map(e => e.id || 0)),
    truncated:    !endEvent,
    _importedAt:  new Date().toISOString(),
    _importedBy:  'native-host',
    notes:        []
  };
  writeFileSync(join(tmpDir, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8');

  renameSync(tmpDir, sessionDir);

  const ssCount = rewritten.filter(e => e.screenshotRef).length;
  log(`Imported ${events.length} events, ${ssCount} screenshots → ${basename(sessionDir)}`);
  return sessionDir;
}

// ── Logging (to stderr so it doesn't corrupt stdout protocol) ─────────────────
function log(...args) {
  process.stderr.write('[session-recorder-host] ' + args.join(' ') + '\n');
}

// ── Main message loop ─────────────────────────────────────────────────────────
async function main() {
  log('Native messaging host started');
  mkdirSync(SESSIONS_ROOT, { recursive: true });

  while (true) {
    let msg;
    try {
      msg = await readMessage();
    } catch (err) {
      log('stdin closed or error:', err.message);
      break;
    }

    log('Received:', msg.type);

    try {
      if (msg.type === 'PING') {
        sendMessage({ type: 'PONG', version: '0.1.0', pid: process.pid });
        continue;
      }

      if (msg.type === 'SESSION_CHUNK') {
        const { sessionId, chunkIndex, totalChunks, data, profile } = msg;
        if (!pending.has(sessionId)) {
          pending.set(sessionId, { chunks: new Map(), total: totalChunks, profile });
        }
        pending.get(sessionId).chunks.set(chunkIndex, data);
        sendMessage({ type: 'CHUNK_RECEIVED', chunkIndex });
        continue;
      }

      if (msg.type === 'SESSION_COMPLETE') {
        const { sessionId, totalChunks, profile } = msg;
        const state = pending.get(sessionId);
        if (!state) {
          sendMessage({ type: 'ERROR', message: `No chunks received for ${sessionId}` });
          continue;
        }
        // Reassemble chunks in order
        const jsonl = Array.from({ length: state.total }, (_, i) => state.chunks.get(i) || '').join('');
        pending.delete(sessionId);

        try {
          const sessionDir = importSession(jsonl, profile || state.profile);
          sendMessage({ type: 'IMPORTED', sessionDir });
        } catch (err) {
          sendMessage({ type: 'ERROR', message: err.message });
        }
        continue;
      }

      // Fallback: single-message import (for small sessions < 1MB)
      if (msg.type === 'SESSION_IMPORT') {
        try {
          const sessionDir = importSession(msg.jsonl, msg.profile);
          sendMessage({ type: 'IMPORTED', sessionDir });
        } catch (err) {
          sendMessage({ type: 'ERROR', message: err.message });
        }
        continue;
      }

      // ── Option B: CDP snapshot for checkpoint enrichment ─────────────────
      // Triggered by the extension when the user presses the checkpoint hotkey.
      // Shells out to agent-browser (must be installed + Chrome must have
      // --remote-debugging-port open). Responds with the CDP snapshot, which
      // the extension attaches to the checkpoint event before writing events.jsonl.
      // Gracefully degrades: if agent-browser is absent or port is closed,
      // responds with { type: 'CDP_SNAPSHOT_RESULT', cdp: null } so the
      // checkpoint still lands normally without the enrichment block.
      if (msg.type === 'CDP_SNAPSHOT') {
        // Lazy import — only pulled in when the message is first received
        // so normal sessions carry zero overhead from this code path.
        const { captureSnapshot } = await import('../tools/cdp-snapshot.js');
        const cdp = await captureSnapshot().catch(() => null);
        sendMessage({ type: 'CDP_SNAPSHOT_RESULT', cdp });
        continue;
      }

      if (msg.type === 'LIST_SESSIONS') {
        const limit = msg.limit ?? 5;
        const sessions = [];
        if (existsSync(SESSIONS_ROOT)) {
          for (const pEntry of readdirSync(SESSIONS_ROOT, { withFileTypes: true })) {
            if (!pEntry.isDirectory()) continue;
            const profileDir = join(SESSIONS_ROOT, pEntry.name);
            for (const sEntry of readdirSync(profileDir, { withFileTypes: true })) {
              if (!sEntry.isDirectory()) continue;
              const sessionDir = join(profileDir, sEntry.name);
              const metaPath = join(sessionDir, 'meta.json');
              if (!existsSync(metaPath)) continue;
              try {
                const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
                // Count screenshots from files (fast — no need to re-parse events)
                let screenshots = 0;
                const ssDir = join(sessionDir, 'screenshots');
                if (existsSync(ssDir)) {
                  screenshots = readdirSync(ssDir).filter(f => f.endsWith('.png')).length;
                }
                sessions.push({
                  sessionId:  meta.sessionId,
                  intent:     meta.intent || '',
                  profile:    meta.profile || '',
                  stoppedAt:  meta.recording?.stoppedAt || meta._importedAt,
                  durationMs: meta.recording?.durationMs ?? null,
                  stats: { totalEvents: meta.eventCount || 0, screenshots },
                  sessionDir
                });
              } catch {}
            }
          }
        }
        sessions.sort((a, b) => new Date(b.stoppedAt || 0) - new Date(a.stoppedAt || 0));
        sendMessage({ type: 'SESSIONS_LIST', sessions: sessions.slice(0, limit) });
        continue;
      }

      if (msg.type === 'SAVE_AUTH_STATE') {
        const authDir = join(DATA_ROOT, 'auth-states');
        mkdirSync(authDir, { recursive: true });
        // Filename: hostname with dots replaced so it's a valid filename
        const filename = new URL(msg.origin).hostname.replace(/\./g, '-') + '.json';
        const filePath = join(authDir, filename);
        writeFileSync(filePath, JSON.stringify(msg.storageState, null, 2), 'utf8');
        log(`Auth state saved: ${filePath} (${msg.storageState.cookies.length} cookies)`);
        // Lets the popup put a literal CLI path in the "Copy for agent" snippet (no $(cat …) indirection).
        let cliPath = null;
        try { cliPath = readFileSync(join(DATA_ROOT, 'cli-path'), 'utf8').trim() || null; } catch {}
        sendMessage({ type: 'AUTH_SAVED', filePath, cliPath });
        continue;
      }

      if (msg.type === 'UPDATE_PROFILE') {
        // Write updated profile JSON to both source and dist paths so it
        // persists for future installs. Also return the content so the
        // extension can apply it to chrome.storage.local via SET_ACTIVE_PROFILE.
        const { profileName, profileJson, repoPaths } = msg;
        let written = [];
        if (repoPaths && Array.isArray(repoPaths)) {
          for (const p of repoPaths) {
            try {
              const dir = p.substring(0, p.lastIndexOf('/'));
              mkdirSync(dir, { recursive: true });
              writeFileSync(p, JSON.stringify(profileJson, null, 2), 'utf8');
              written.push(p);
            } catch (err) {
              log(`UPDATE_PROFILE: could not write ${p}: ${err.message}`);
            }
          }
        }
        sendMessage({ type: 'PROFILE_UPDATED', profileName, profileJson, written });
        continue;
      }

      sendMessage({ type: 'UNKNOWN_MESSAGE', received: msg.type });
    } catch (err) {
      log('Handler error:', err.message);
      sendMessage({ type: 'ERROR', message: err.message });
    }
  }

  log('Native messaging host exiting');
}

main();
