import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  writeFinding,
  readFindings,
  updateFinding,
  nextFindingNumber,
} from '../cli/lib/finding.js';

const TMP = join(tmpdir(), 'sr-finding-test-' + Date.now());

beforeEach(() => mkdirSync(join(TMP, 'findings'), { recursive: true }));
afterEach(() => rmSync(TMP, { recursive: true, force: true }));

describe('writeFinding', () => {
  it('creates finding-001.json with status open', () => {
    const signal = {
      patternId: 'API_SAVE_FAILURE',
      name: 'API save failure',
      priority: 'High',
      category: 'API / save',
      message: 'Row #3 rejected with 400',
      eventIds: [10, 11],
      firstTimestamp: '2026-05-07T14:33:03Z',
    };
    const path = writeFinding(TMP, signal);
    expect(path).toContain('finding-001.json');
    expect(existsSync(path)).toBe(true);

    const data = JSON.parse(readFileSync(path, 'utf8'));
    expect(data.status).toBe('open');
    expect(data.patternId).toBe('API_SAVE_FAILURE');
    expect(data.priority).toBe('High');
  });

  it('increments to finding-002.json on second call', () => {
    const signal = { patternId: 'X', name: 'X', priority: 'Low', category: 'x', message: 'x', eventIds: [], firstTimestamp: null };
    writeFinding(TMP, signal);
    const path2 = writeFinding(TMP, signal);
    expect(path2).toContain('finding-002.json');
  });
});

describe('readFindings', () => {
  it('returns empty array when no findings exist', () => {
    const emptyDir = join(tmpdir(), 'sr-empty-' + Date.now());
    expect(readFindings(emptyDir)).toEqual([]);
  });

  it('returns parsed findings sorted by number', () => {
    const sig = { patternId: 'X', name: 'X', priority: 'Low', category: 'x', message: 'x', eventIds: [], firstTimestamp: null };
    writeFinding(TMP, sig);
    writeFinding(TMP, sig);
    const findings = readFindings(TMP);
    expect(findings).toHaveLength(2);
    expect(findings[0].findingNumber).toBe(1);
    expect(findings[1].findingNumber).toBe(2);
  });
});

describe('updateFinding', () => {
  it('patches status and adds a note', () => {
    const sig = { patternId: 'X', name: 'X', priority: 'Low', category: 'x', message: 'x', eventIds: [], firstTimestamp: null };
    const path = writeFinding(TMP, sig);
    updateFinding(path, { status: 'resolved', resolvedNote: 'Fixed in PR #42' });

    const data = JSON.parse(readFileSync(path, 'utf8'));
    expect(data.status).toBe('resolved');
    expect(data.resolvedNote).toBe('Fixed in PR #42');
  });
});
