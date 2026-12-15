import { describe, it, expect } from 'vitest';
import { buildIssueTitle, buildIssueBody, buildLabels } from '../cli/lib/issue-builder.js';

const finding = {
  findingNumber: 1,
  status: 'open',
  patternId: 'API_SAVE_FAILURE',
  name: 'API save failure',
  priority: 'High',
  category: 'API / save',
  message: 'Row #3 rejected with HTTP 400',
  eventIds: [10, 11],
  firstTimestamp: '2026-05-07T14:33:05Z',
};

const meta = {
  sessionId: 'session-2026-05-07-abc123',
  profile: 'example-store',
  profileVersion: 1,
  intent: 'Verify uppercase SKU save',
  recording: { startedAt: '2026-05-07T14:33:00Z', durationMs: 62000 },
  producer: { extensionVersion: '0.1.0', userAgent: 'Chrome/130.0.6723' },
};

describe('buildIssueTitle', () => {
  it('prefixes DEFECT for High/Critical priority API/save findings', () => {
    expect(buildIssueTitle(finding)).toBe('[DEFECT] API save failure');
  });

  it('prefixes UX for UX/friction category', () => {
    const ux = { ...finding, category: 'UX / friction', name: 'Rage click loop' };
    expect(buildIssueTitle(ux)).toBe('[UX] Rage click loop');
  });

  it('prefixes GAP for gap/missing category', () => {
    const gap = { ...finding, category: 'missing feature', name: 'No bulk export' };
    expect(buildIssueTitle(gap)).toBe('[GAP] No bulk export');
  });

  it('defaults to DEFECT for unknown categories', () => {
    const other = { ...finding, category: 'unknown' };
    expect(buildIssueTitle(other)).toBe('[DEFECT] API save failure');
  });
});

describe('buildIssueBody', () => {
  it('includes TL;DR blockquote with finding message', () => {
    const body = buildIssueBody(finding, meta, null);
    expect(body).toContain('> **TL;DR**');
    expect(body).toContain('Row #3 rejected with HTTP 400');
  });

  it('includes classification table with all required columns', () => {
    const body = buildIssueBody(finding, meta, null);
    expect(body).toContain('## Classification');
    expect(body).toContain('| Type |');
    expect(body).toContain('| Severity |');
    expect(body).toContain('| Pattern |');
    expect(body).toContain('API_SAVE_FAILURE');
    expect(body).toContain('High');
  });

  it('includes signal detail in a details block', () => {
    const body = buildIssueBody(finding, meta, null);
    expect(body).toContain('<details>');
    expect(body).toContain('Signal detail');
    expect(body).toContain('Row #3 rejected');
  });

  it('includes machine-readable JSON block with correct fence tag', () => {
    const body = buildIssueBody(finding, meta, null);
    expect(body).toContain('```json session-recorder-finding');
    expect(body).toContain('"patternId": "API_SAVE_FAILURE"');
    expect(body).toContain('"sessionId": "session-2026-05-07-abc123"');
  });

  it('includes environment section with sessionId and profile', () => {
    const body = buildIssueBody(finding, meta, null);
    expect(body).toContain('## Environment');
    expect(body).toContain('session-2026-05-07-abc123');
    expect(body).toContain('example-store');
  });

  it('includes gist URL in evidence section when provided', () => {
    const body = buildIssueBody(finding, meta, 'https://gist.github.com/abc123');
    expect(body).toContain('## Evidence');
    expect(body).toContain('https://gist.github.com/abc123');
    expect(body).toContain('Full interactive session');
  });

  it('omits evidence gist link gracefully when gistUrl is null', () => {
    const body = buildIssueBody(finding, meta, null);
    expect(body).not.toContain('gist.github.com');
    expect(body).toContain('session-2026-05-07-abc123');
  });

  it('includes intent as steps-to-reproduce context', () => {
    const body = buildIssueBody(finding, meta, null);
    expect(body).toContain('## Steps to reproduce');
    expect(body).toContain('Verify uppercase SKU save');
  });
});

describe('buildLabels', () => {
  const profile = {
    issueTemplate: {
      labels: { type: true, severity: true, pattern: true, flow: false }
    }
  };

  it('builds type and severity labels', () => {
    const labels = buildLabels(finding, profile);
    expect(labels).toContain('type:defect');
    expect(labels).toContain('severity:high');
  });

  it('builds pattern label', () => {
    const labels = buildLabels(finding, profile);
    expect(labels).toContain('pattern:api-save-failure');
  });

  it('omits flow label when flow: false in config', () => {
    const labels = buildLabels(finding, profile);
    expect(labels.every(l => !l.startsWith('flow:'))).toBe(true);
  });

  it('returns empty array when no issueTemplate config', () => {
    expect(buildLabels(finding, {})).toEqual([]);
  });
});
