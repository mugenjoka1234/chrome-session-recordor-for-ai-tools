/**
 * @file session-recorder dismiss <finding-id> --reason "..."
 * Marks a finding as dismissed (false positive or won't fix).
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

export function runDismiss(args) {
  const query = args[0];
  const reasonIdx = args.indexOf('--reason');
  const reason = reasonIdx !== -1 ? args[reasonIdx + 1] || '' : '';
  if (!query)  { console.error('Usage: session-recorder dismiss <finding-NNN.json> --reason "..."'); process.exit(1); }
  if (!reason) { console.error('--reason is required to dismiss (one word minimum).'); process.exit(1); }

  const path = findFindingPath(query);
  if (!path) { console.error(`Finding not found: ${query}`); process.exit(1); }

  updateFinding(path, {
    status: 'dismissed',
    dismissedAt: new Date().toISOString(),
    dismissedReason: reason,
  });
  console.log(`✓ Dismissed: ${path.split('/').pop()} — reason: ${reason}`);
}
