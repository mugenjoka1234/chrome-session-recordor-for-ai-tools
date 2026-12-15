import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_ROOT } from '../lib/storage.js';

export function runShow(args) {
  const query = args[0];
  if (!query) { console.error('Usage: session-recorder show <session-slug>'); process.exit(1); }

  const sessionsRoot = join(DATA_ROOT, 'sessions');
  if (!existsSync(sessionsRoot)) { console.error('No sessions found.'); process.exit(1); }

  for (const profile of readdirSync(sessionsRoot, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name)) {
    const profileDir = join(sessionsRoot, profile);
    for (const slug of readdirSync(profileDir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name)) {
      if (slug.startsWith(query) || slug === query) {
        console.log(join(profileDir, slug));
        return;
      }
    }
  }
  console.error(`No session matching: ${query}`);
  process.exit(1);
}
