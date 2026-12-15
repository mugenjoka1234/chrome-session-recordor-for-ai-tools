/**
 * Integration test for file-issue.
 * Tests the builder and command logic end-to-end WITHOUT calling gh
 * (that would hit real GitHub). Validates all body sections, gist URL,
 * label generation, and machine-readable JSON correctness.
 */
import { describe, it, expect, afterAll } from 'vitest';
import { writeFileSync, mkdirSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildIssueTitle, buildIssueBody, buildLabels } from '../cli/lib/issue-builder.js';

const TMP = join(tmpdir(), `sr-fi-test-${Date.now()}`);
afterAll(() => { try { rmSync(TMP, { recursive: true, force: true }); } catch {} });

describe('issue-builder full-body integration', () => {
  const finding = {
    schemaVersion: '1.0',
    findingNumber: 1,
    status: 'open',
    patternId: 'FRICTION_REPEATED_CLICKS',
    name: 'Repeated clicks without result',
    priority: 'Medium',
    category: 'UX / friction',
    message: '4× clicks on "Save" button — no success outcome within 15s',
    eventIds: [5, 6, 7, 8],
    firstTimestamp: '2026-05-07T14:33:10Z',
    createdAt: '2026-05-07T14:34:00Z',
  };

  const meta = {
    sessionId: 'session-2026-05-07-testxyz',
    profile: 'example-store',
    profileVersion: 1,
    intent: 'Verify Save button feedback on bulk-create',
    recording: { startedAt: '2026-05-07T14:33:00Z', durationMs: 75000 },
    producer: { extensionVersion: '0.1.0', userAgent: 'Chrome/130.0.6723', schemaVersion: '1.0' },
  };

  it('builds correct title for UX finding', () => {
    expect(buildIssueTitle(finding)).toBe('[UX] Repeated clicks without result');
  });

  it('builds body with all required sections', () => {
    const body = buildIssueBody(finding, meta, 'https://gist.github.com/test123');
    expect(body).toContain('## Classification');
    expect(body).toContain('## Steps to reproduce');
    expect(body).toContain('## Evidence');
    expect(body).toContain('## Environment');
    expect(body).toContain('<details>');
    expect(body).toContain('Signal detail');
    expect(body).toContain('```json session-recorder-finding');
  });

  it('embeds gist URL in evidence with correct filename', () => {
    const body = buildIssueBody(finding, meta, 'https://gist.github.com/test123');
    expect(body).toContain('https://gist.github.com/test123');
    expect(body).toContain('bundle.html');
  });

  it('omits gist URL row when null', () => {
    const body = buildIssueBody(finding, meta, null);
    expect(body).not.toContain('gist.github.com');
    expect(body).toContain('## Evidence');
    expect(body).toContain('session-2026-05-07-testxyz');
  });

  it('machine-readable block is valid JSON with required fields', () => {
    const body = buildIssueBody(finding, meta, null);
    const jsonMatch = body.match(/```json session-recorder-finding\n([\s\S]+?)\n```/);
    expect(jsonMatch).toBeTruthy();
    const parsed = JSON.parse(jsonMatch[1]);
    expect(parsed.patternId).toBe('FRICTION_REPEATED_CLICKS');
    expect(parsed.sessionId).toBe('session-2026-05-07-testxyz');
  });

  it('builds correct labels from profile config', () => {
    const profile = {
      issueTemplate: { labels: { type: true, severity: true, pattern: true, flow: false } }
    };
    const labels = buildLabels(finding, profile);
    expect(labels).toContain('type:ux');
    expect(labels).toContain('severity:medium');
    expect(labels).toContain('pattern:friction-repeated-clicks');
    expect(labels.some(l => l.startsWith('flow:'))).toBe(false);
  });
});
