import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DATA_ROOT } from '../lib/storage.js';

function findSession(query) {
  const sessionsRoot = join(DATA_ROOT, 'sessions');
  if (!existsSync(sessionsRoot)) return null;
  for (const profile of readdirSync(sessionsRoot, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name)) {
    const profileDir = join(sessionsRoot, profile);
    for (const slug of readdirSync(profileDir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name)) {
      if (slug.startsWith(query) || slug === query) return join(profileDir, slug);
    }
  }
  return null;
}

export async function runDelete(args) {
  const query = args[0];
  if (!query) { console.error('Usage: session-recorder delete <session-slug>'); process.exit(1); }

  const found = findSession(query);
  if (!found) { console.error(`No session matching: ${query}`); process.exit(1); }

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  await new Promise(resolve => {
    rl.question(`Move to Trash: ${found}?\n[y/N] `, async (answer) => {
      rl.close();
      if (answer.trim().toLowerCase() === 'y') {
        const { default: trash } = await import('trash');
        await trash(found);
        console.log(`✓ Moved to Trash: ${found}`);
      } else {
        console.log('Cancelled.');
      }
      resolve();
    });
  });
}
