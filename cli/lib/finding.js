/**
 * @file Finding read/write/lifecycle for session analysis results.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function nextFindingNumber(sessionDir) {
  const findingsDir = join(sessionDir, 'findings');
  if (!existsSync(findingsDir)) return 1;
  const files = readdirSync(findingsDir).filter(f => /^finding-\d+\.json$/.test(f));
  if (!files.length) return 1;
  const nums = files.map(f => parseInt(f.match(/finding-(\d+)\.json/)[1], 10));
  return Math.max(...nums) + 1;
}

export function writeFinding(sessionDir, signal) {
  const findingsDir = join(sessionDir, 'findings');
  mkdirSync(findingsDir, { recursive: true });

  const num = nextFindingNumber(sessionDir);
  const numStr = String(num).padStart(3, '0');
  const path = join(findingsDir, `finding-${numStr}.json`);

  const finding = {
    schemaVersion: '1.0',
    findingNumber: num,
    status: 'open',
    patternId: signal.patternId,
    name: signal.name,
    priority: signal.priority,
    category: signal.category,
    message: signal.message,
    eventIds: signal.eventIds || [],
    firstTimestamp: signal.firstTimestamp || null,
    createdAt: new Date().toISOString(),
    resolvedAt: null,
    resolvedNote: null,
    dismissedAt: null,
    dismissedReason: null,
    githubIssue: null,
    claude: null,
  };

  writeFileSync(path, JSON.stringify(finding, null, 2), 'utf8');
  return path;
}

export function readFindings(sessionDir) {
  const findingsDir = join(sessionDir, 'findings');
  if (!existsSync(findingsDir)) return [];
  return readdirSync(findingsDir)
    .filter(f => /^finding-\d+\.json$/.test(f))
    .sort()
    .map(f => {
      try { return JSON.parse(readFileSync(join(findingsDir, f), 'utf8')); } catch { return null; }
    })
    .filter(Boolean);
}

export function updateFinding(findingPath, patch) {
  const existing = JSON.parse(readFileSync(findingPath, 'utf8'));
  writeFileSync(findingPath, JSON.stringify({ ...existing, ...patch }, null, 2), 'utf8');
}
