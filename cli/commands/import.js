/**
 * @file `session-recorder import <jsonl-file> [--latest]`
 *
 * Converts an extension JSONL export into a canonical session folder:
 *   {DATA_ROOT}/sessions/{profile}/{timestamp-slug}/
 *     meta.json           (immutable after write)
 *     events.jsonl        (Base64 stripped, screenshotRef added)
 *     screenshots/*.png   (extracted from Base64)
 *
 * Idempotent: re-running on the same JSONL is a no-op (checks idempotencyKey of first event).
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, renameSync } from 'node:fs';
import { join, basename } from 'node:path';
import { homedir } from 'node:os';
import { getSessionsDir, getSessionDir, safeProfileName, screenshotFileFor, DEFAULT_PROFILE } from '../lib/storage.js';
import { makeSessionSlug, parseMetaFromStartEvent, extractEvents } from '../lib/session.js';

function findLatestJSONL() {
  const downloads = join(homedir(), 'Downloads');
  if (!existsSync(downloads)) return null;
  const files = readdirSync(downloads, { withFileTypes: true })
    .filter(e => e.isFile() && e.name.startsWith('session-') && e.name.endsWith('.jsonl'))
    .map(e => ({ name: e.name, path: join(downloads, e.name) }));
  if (!files.length) return null;
  // Sort by filename (session-{ISO}-{rand}.jsonl — ISO sorts correctly)
  return files.sort((a, b) => b.name.localeCompare(a.name))[0].path;
}

function getFirstIdempotencyKey(rawJSONL) {
  for (const line of rawJSONL.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const { event } = JSON.parse(trimmed);
      if (event?.idempotencyKey) return event.idempotencyKey;
    } catch {}
  }
  return null;
}

function findExistingSession(profileName, idempotencyKey) {
  const sessionsDir = getSessionsDir(profileName);
  if (!existsSync(sessionsDir)) return null;
  for (const entry of readdirSync(sessionsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const metaPath = join(sessionsDir, entry.name, 'meta.json');
    if (!existsSync(metaPath)) continue;
    try {
      const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
      if (meta._importIdempotencyKey === idempotencyKey) return join(sessionsDir, entry.name);
    } catch {}
  }
  return null;
}

export async function runImport(args) {
  const useLatest = args.includes('--latest');
  const jsonlPath = useLatest ? findLatestJSONL() : args.find(a => !a.startsWith('--'));

  if (!jsonlPath) {
    console.error('Usage: session-recorder import <session.jsonl>');
    console.error('       session-recorder import --latest');
    process.exit(1);
  }
  if (!existsSync(jsonlPath)) {
    console.error(`File not found: ${jsonlPath}`);
    process.exit(1);
  }

  const raw = readFileSync(jsonlPath, 'utf8');
  const { events, screenshots } = extractEvents(raw);

  if (!events.length) {
    console.error('No events found in JSONL.');
    process.exit(1);
  }

  const startEvent = events.find(e => e.type === 'session-start');
  const endEvent   = [...events].reverse().find(e => e.type === 'session-end');

  if (!startEvent) {
    console.error('No session-start event found. Is this a valid session export?');
    process.exit(1);
  }

  const profileName    = safeProfileName(startEvent.profile || DEFAULT_PROFILE);
  const profileVersion = startEvent.profileVersion || 1;

  // Idempotency check
  const iKey = getFirstIdempotencyKey(raw);
  if (iKey) {
    const existing = findExistingSession(profileName, iKey);
    if (existing) {
      console.log(`Already imported → ${existing}`);
      return;
    }
  }

  const slug       = makeSessionSlug(startEvent.timestamp, startEvent.intent || '');
  const sessionDir = getSessionDir(profileName, slug);

  if (existsSync(sessionDir)) {
    console.log(`Session folder already exists → ${sessionDir}`);
    return;
  }

  // Write to .tmp first for atomic rename
  const tmpDir = sessionDir + '.tmp';
  mkdirSync(join(tmpDir, 'screenshots'), { recursive: true });
  mkdirSync(join(tmpDir, 'findings'), { recursive: true });

  // Extract screenshots, rewrite events with screenshotRef
  const rewrittenEvents = events.map((event, i) => {
    const b64 = screenshots[i];
    if (b64 && typeof b64 === 'string' && b64.startsWith('data:image/')) {
      const screenshotFile = screenshotFileFor(event.id);
      if (!screenshotFile) return event; // non-integer id — never a path segment
      const base64Data = b64.split(',')[1];
      if (base64Data) {
        writeFileSync(join(tmpDir, screenshotFile), Buffer.from(base64Data, 'base64'));
      }
      return { ...event, screenshotRef: screenshotFile };
    }
    return event;
  });

  // Write events.jsonl (no Base64)
  const eventsJSONL = rewrittenEvents
    .map(e => JSON.stringify({ event: e, sessionId: startEvent.sessionId }))
    .join('\n') + '\n';
  writeFileSync(join(tmpDir, 'events.jsonl'), eventsJSONL, 'utf8');

  // Build meta.json
  const meta = parseMetaFromStartEvent(startEvent, profileName, profileVersion);
  meta.recording.stoppedAt = endEvent?.timestamp || null;
  if (startEvent.timestamp && endEvent?.timestamp) {
    meta.recording.durationMs = new Date(endEvent.timestamp) - new Date(startEvent.timestamp);
  }
  meta.eventCount = events.length;
  meta.maxIdSeen  = endEvent?.maxIdSeen || Math.max(...events.map(e => e.id || 0).filter(n => !isNaN(n)));
  meta.truncated  = !endEvent;
  meta._importIdempotencyKey = iKey;
  meta._importedAt = new Date().toISOString();
  meta._sourceFile = basename(jsonlPath);

  writeFileSync(join(tmpDir, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8');

  // Atomic rename
  renameSync(tmpDir, sessionDir);

  const screenshotCount = rewrittenEvents.filter(e => e.screenshotRef).length;
  console.log(`✓ Imported → ${sessionDir}`);
  console.log(`  ${events.length} events · ${screenshotCount} screenshots · profile: ${profileName}`);
  if (meta.truncated) console.warn('  ⚠ Session appears truncated (no session-end event)');
}
