import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_ROOT } from '../lib/storage.js';
import { readFindings } from '../lib/finding.js';

const DEFAULT_MAX_SESSIONS = 20;
const DEFAULT_MAX_AGE_DAYS = 30;

export async function runClean(args) {
  const dry = args.includes('--dry-run');
  const sessionsRoot = join(DATA_ROOT, 'sessions');
  if (!existsSync(sessionsRoot)) { console.log('No sessions to clean.'); return; }

  let trashed = 0;
  const { default: trash } = dry ? { default: async () => {} } : await import('trash');

  for (const profile of readdirSync(sessionsRoot, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name)) {
    const profileDir = join(sessionsRoot, profile);

    let maxSessions = DEFAULT_MAX_SESSIONS;
    let maxAgeDays  = DEFAULT_MAX_AGE_DAYS;
    try {
      const cfg = JSON.parse(readFileSync(join(process.cwd(), 'profiles', `${profile}.json`), 'utf8'));
      maxSessions = cfg.storage?.maxSessions ?? DEFAULT_MAX_SESSIONS;
      maxAgeDays  = cfg.storage?.maxAgeDays  ?? DEFAULT_MAX_AGE_DAYS;
    } catch {}

    const cutoffMs = Date.now() - maxAgeDays * 86_400_000;
    const sessions = readdirSync(profileDir, { withFileTypes: true })
      .filter(d => d.isDirectory())
      .map(d => {
        const p = join(profileDir, d.name);
        let meta = {};
        try { meta = JSON.parse(readFileSync(join(p, 'meta.json'), 'utf8')); } catch {}
        return { path: p, slug: d.name, meta, findings: readFindings(p), mtime: statSync(p).mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime);

    for (let i = 0; i < sessions.length; i++) {
      const s = sessions[i];
      if (s.meta.starred) continue;
      if (s.findings.some(f => f.status === 'open' || f.status === 'filed')) continue;
      if (i < maxSessions && s.mtime >= cutoffMs) continue;

      if (dry) {
        console.log(`  [dry-run] would delete: ${s.slug}`);
      } else {
        await trash(s.path);
        console.log(`  ✓ Trashed: ${s.slug}`);
        trashed++;
      }
    }
  }

  if (!dry) console.log(`\nClean complete. ${trashed} session${trashed !== 1 ? 's' : ''} moved to Trash.`);
}
