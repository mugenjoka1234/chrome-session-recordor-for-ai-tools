/**
 * @file session-recorder analyze <session-slug>
 * Runs detection rules against events.jsonl → writes findings/*.json
 */
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_ROOT } from '../lib/storage.js';
import { extractEvents } from '../lib/session.js';
import { runDetectors } from '../lib/detector.js';
import { writeFinding, readFindings } from '../lib/finding.js';
import { RULES } from '../../rules/core.js';

function resolveSession(query) {
  const sessionsRoot = join(DATA_ROOT, 'sessions');
  if (!existsSync(sessionsRoot)) return null;
  for (const profile of readdirSync(sessionsRoot, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name)) {
    const profileDir = join(sessionsRoot, profile);
    if (!existsSync(profileDir)) continue;
    for (const slug of readdirSync(profileDir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name)) {
      if (slug === query || slug.startsWith(query)) return join(profileDir, slug);
    }
  }
  return null;
}

export function runAnalyze(args) {
  const query = args[0];
  if (!query) { console.error('Usage: session-recorder analyze <session-slug>'); process.exit(1); }

  const sessionDir = resolveSession(query);
  if (!sessionDir) { console.error(`Session not found: ${query}`); process.exit(1); }

  const eventsPath = join(sessionDir, 'events.jsonl');
  if (!existsSync(eventsPath)) { console.error(`No events.jsonl in ${sessionDir}`); process.exit(1); }

  const raw = readFileSync(eventsPath, 'utf8');
  const { events } = extractEvents(raw);

  console.log(`Analyzing ${events.length} events in ${sessionDir.split('/').pop()}…`);

  const signals = runDetectors(events, RULES);

  // Write findings
  const newFindings = [];
  for (const signal of signals) {
    const path = writeFinding(sessionDir, signal);
    newFindings.push(path);
  }

  // Write/update analysis.json
  const allFindings = readFindings(sessionDir);
  const analysis = {
    schemaVersion: '1.0',
    analyzedAt: new Date().toISOString(),
    eventCount: events.length,
    signalCount: signals.length,
    byPriority: {
      Critical: signals.filter(s => s.priority === 'Critical').length,
      High:     signals.filter(s => s.priority === 'High').length,
      Medium:   signals.filter(s => s.priority === 'Medium').length,
      Low:      signals.filter(s => s.priority === 'Low').length,
    },
    totalFindings: allFindings.length,
  };
  writeFileSync(join(sessionDir, 'analysis.json'), JSON.stringify(analysis, null, 2), 'utf8');

  if (!signals.length) {
    console.log('No patterns detected. ✓');
  } else {
    console.log(`\nFound ${signals.length} signal${signals.length !== 1 ? 's' : ''}:`);
    for (const s of signals) {
      const icon = s.priority === 'Critical' ? '🔴' : s.priority === 'High' ? '🟠' : s.priority === 'Medium' ? '🟡' : '⚪';
      console.log(`  ${icon} [${s.priority}] ${s.name}: ${s.message.slice(0, 80)}`);
    }
    console.log(`\n${newFindings.length} finding(s) written to ${join(sessionDir, 'findings')}`);
  }
}
