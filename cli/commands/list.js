import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getSessionsDir, DATA_ROOT } from '../lib/storage.js';
import { readFindings } from '../lib/finding.js';

function getProfiles() {
  const sessionsRoot = join(DATA_ROOT, 'sessions');
  if (!existsSync(sessionsRoot)) return [];
  return readdirSync(sessionsRoot, { withFileTypes: true })
    .filter(d => d.isDirectory()).map(d => d.name);
}

function getSessions(profileName) {
  const dir = getSessionsDir(profileName);
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter(d => d.isDirectory())
    .map(d => {
      const sessionDir = join(dir, d.name);
      let meta = {};
      try { meta = JSON.parse(readFileSync(join(sessionDir, 'meta.json'), 'utf8')); } catch {}
      return { slug: d.name, sessionDir, meta, findings: readFindings(sessionDir) };
    })
    .sort((a, b) => (b.meta.recording?.startedAt || '') > (a.meta.recording?.startedAt || '') ? 1 : -1);
}

export function runList(args) {
  const statusFilter  = args[args.indexOf('--status') + 1];
  const profileFilter = args[args.indexOf('--profile') + 1];
  const searchFilter  = args[args.indexOf('--search') + 1]?.toLowerCase();

  const profiles = profileFilter ? [profileFilter] : getProfiles();
  if (!profiles.length) {
    console.log('No sessions found. Record a session and run: session-recorder import --latest');
    return;
  }

  let total = 0;
  for (const profile of profiles) {
    let sessions = getSessions(profile);
    if (statusFilter) sessions = sessions.filter(s => s.findings.some(f => f.status === statusFilter));
    if (searchFilter) sessions = sessions.filter(s =>
      s.meta.intent?.toLowerCase().includes(searchFilter) || s.slug.toLowerCase().includes(searchFilter));
    if (!sessions.length) continue;

    console.log(`\nProfile: ${profile} (${sessions.length} session${sessions.length !== 1 ? 's' : ''})`);
    console.log('─'.repeat(80));

    for (const s of sessions) {
      const date = s.meta.recording?.startedAt
        ? new Date(s.meta.recording.startedAt).toLocaleString('en-US', { month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' })
        : '—';
      const dur = s.meta.recording?.durationMs ? `${Math.round(s.meta.recording.durationMs / 60000)}m` : '?';
      const intent = (s.meta.intent || '—').slice(0, 45);
      const open   = s.findings.filter(f => f.status === 'open').length;
      const filed  = s.findings.filter(f => f.status === 'filed').length;
      const fStr   = s.findings.length ? `${s.findings.length} (${open} open${filed ? `, ${filed} filed` : ''})` : '—';
      console.log(`  ${intent.padEnd(46)} ${date.padEnd(20)} ${dur.padEnd(5)} ${fStr}`);
      console.log(`    ${s.slug}`);
    }
    total += sessions.length;
  }
  console.log(`\n${total} total session${total !== 1 ? 's' : ''}`);
}
