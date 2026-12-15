/**
 * @file session-recorder resolve <finding-id> [--note "..."]
 * Marks a finding as resolved locally (not filed to GitHub).
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_ROOT } from '../lib/storage.js';
import { updateFinding } from '../lib/finding.js';

function findFindingPath(query) {
  const sessionsRoot = join(DATA_ROOT, 'sessions');
  if (!existsSync(sessionsRoot)) return null;
  for (const profile of readdirSync(sessionsRoot, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name)) {
    const profileDir = join(sessionsRoot, profile);
    for (const slug of readdirSync(profileDir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name)) {
      const findingsDir = join(profileDir, slug, 'findings');
      if (!existsSync(findingsDir)) continue;
      for (const f of readdirSync(findingsDir)) {
        if (f === query || f.startsWith(query)) return join(findingsDir, f);
      }
    }
  }
  return null;
}

export function runResolve(args) {
  const query = args[0];
  const noteIdx = args.indexOf('--note');
  const note = noteIdx !== -1 ? args[noteIdx + 1] || '' : '';
  if (!query) { console.error('Usage: session-recorder resolve <finding-NNN.json> [--note "..."]'); process.exit(1); }

  const path = findFindingPath(query);
  if (!path) { console.error(`Finding not found: ${query}`); process.exit(1); }

  updateFinding(path, {
    status: 'resolved',
    resolvedAt: new Date().toISOString(),
    resolvedNote: note || null,
  });
  console.log(`✓ Resolved: ${path.split('/').pop()}`);
  if (note) console.log(`  Note: ${note}`);
}
