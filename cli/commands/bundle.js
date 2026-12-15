import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_ROOT } from '../lib/storage.js';
import { extractEvents } from '../lib/session.js';
import { readFindings } from '../lib/finding.js';
import { buildBundleHtml } from '../lib/bundler.js';

function resolveSession(query) {
  const sessionsRoot = join(DATA_ROOT, 'sessions');
  if (!existsSync(sessionsRoot)) return null;
  for (const profile of readdirSync(sessionsRoot, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name)) {
    const profileDir = join(sessionsRoot, profile);
    for (const slug of readdirSync(profileDir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name)) {
      if (slug === query || slug.startsWith(query)) return join(profileDir, slug);
    }
  }
  return null;
}

export function runBundle(args) {
  const query  = args.find(a => !a.startsWith('--'));
  const linked = args.includes('--linked');
  if (!query) { console.error('Usage: session-recorder bundle <session-slug> [--linked]'); process.exit(1); }

  const sessionDir = resolveSession(query);
  if (!sessionDir) { console.error(`Session not found: ${query}`); process.exit(1); }

  const metaPath   = join(sessionDir, 'meta.json');
  const eventsPath = join(sessionDir, 'events.jsonl');
  if (!existsSync(metaPath) || !existsSync(eventsPath)) {
    console.error(`Session folder incomplete: ${sessionDir}`); process.exit(1);
  }

  const meta     = JSON.parse(readFileSync(metaPath, 'utf8'));
  const { events } = extractEvents(readFileSync(eventsPath, 'utf8'));
  const findings = readFindings(sessionDir);

  // Build screenshot map (portable: base64 inline; linked: skip)
  const screenshotMap = {};
  if (!linked) {
    const ssDir = join(sessionDir, 'screenshots');
    if (existsSync(ssDir)) {
      for (const f of readdirSync(ssDir)) {
        const b64 = readFileSync(join(ssDir, f)).toString('base64');
        screenshotMap[`screenshots/${f}`] = `data:image/png;base64,${b64}`;
      }
    }
  }

  const html = buildBundleHtml({ meta, events, findings, screenshotMap, linked });
  const outPath = join(sessionDir, 'bundle.html');
  writeFileSync(outPath, html, 'utf8');

  const sizeKb = Math.round(Buffer.byteLength(html) / 1024);
  console.log(`✓ Bundle written: ${outPath}`);
  console.log(`  ${sizeKb} KB · ${events.length} events · ${findings.length} findings · ${linked ? 'linked' : 'portable'}`);
  if (!linked) console.log('  Share by sending bundle.html — fully self-contained.');
}
