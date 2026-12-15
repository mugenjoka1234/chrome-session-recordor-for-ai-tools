/**
 * @file Pure functions to build GitHub issue body markdown from a finding + session meta.
 * No filesystem or shell access — fully testable.
 */

function issueType(finding) {
  const cat = (finding.category || '').toLowerCase();
  if (cat.includes('ux') || cat.includes('friction') || cat.includes('usability')) return 'UX';
  if (cat.includes('gap') || cat.includes('missing') || cat.includes('discoverability')) return 'GAP';
  if (cat.includes('impl') || cat.includes('implementation')) return 'IMPL';
  if (cat.includes('feat') || cat.includes('feature')) return 'FEAT';
  return 'DEFECT';
}

export function buildIssueTitle(finding) {
  const name = finding.name || finding.patternId || 'Unnamed finding';
  return `[${issueType(finding)}] ${name}`;
}

/** Escapes structural HTML that could break markdown rendering in issue bodies. */
function safeMsg(s) {
  return String(s || '').replace(/<\//g, '&lt;/');
}

export function buildIssueBody(finding, meta, gistUrl) {
  const sessionId  = meta.sessionId || 'unknown';
  const profile    = meta.profile || 'unknown';
  const recordedAt = meta.recording?.startedAt
    ? new Date(meta.recording.startedAt).toLocaleString()
    : 'unknown';
  const duration   = meta.recording?.durationMs
    ? `${Math.round(meta.recording.durationMs / 1000)}s`
    : 'unknown';
  const intent     = meta.intent || '—';
  const ua         = meta.producer?.userAgent || 'unknown';
  const type       = issueType(finding);

  const sections = [];

  sections.push(`> **TL;DR** — ${safeMsg(finding.message)}`);
  sections.push('');

  sections.push('## Steps to reproduce');
  sections.push('');
  sections.push(`**Session intent:** "${intent}"`);
  sections.push('');
  sections.push('1. Reproduce the scenario described in the intent above');
  sections.push('2. The signal was detected automatically — see Signal detail below');
  sections.push('');

  sections.push('## Classification');
  sections.push('');
  sections.push('| Field | Value |');
  sections.push('|---|---|');
  sections.push(`| Type | \`${type}\` |`);
  sections.push(`| Severity | ${finding.priority || '—'} |`);
  sections.push(`| Pattern | \`${finding.patternId || '—'}\` |`);
  sections.push(`| Category | ${finding.category || '—'} |`);
  sections.push('');

  sections.push('## Evidence');
  sections.push('');
  if (gistUrl) {
    sections.push(`- **Full interactive session:** [bundle.html](${gistUrl}) — open in any browser, no install needed`);
  }
  sections.push(`- **Session ID:** \`${sessionId}\``);
  sections.push(`- **Recorded:** ${recordedAt} · Duration: ${duration}`);
  sections.push(`- **Profile:** ${profile} v${meta.profileVersion || 1}`);
  sections.push('');

  const eventCount = Array.isArray(finding.eventIds) ? finding.eventIds.length : 0;
  sections.push('<details>');
  sections.push('<summary>Signal detail</summary>');
  sections.push('');
  sections.push(`**Pattern detected:** \`${finding.patternId}\``);
  sections.push('');
  sections.push(`**Message:** ${safeMsg(finding.message)}`);
  sections.push('');
  if (eventCount > 0) {
    sections.push(`**Event IDs:** ${finding.eventIds.join(', ')}`);
    sections.push('');
  }
  if (finding.firstTimestamp) {
    sections.push(`**First occurrence:** ${finding.firstTimestamp}`);
    sections.push('');
  }
  sections.push('</details>');
  sections.push('');

  sections.push('<details>');
  sections.push('<summary>Machine-readable metadata (for agents)</summary>');
  sections.push('');
  sections.push('```json session-recorder-finding');
  sections.push(JSON.stringify({
    schemaVersion: '1.0',
    sessionId,
    findingNumber: finding.findingNumber,
    patternId: finding.patternId,
    priority: finding.priority,
    category: finding.category,
    message: finding.message,
    eventIds: finding.eventIds || [],
    firstTimestamp: finding.firstTimestamp || null,
  }, null, 2));
  sections.push('```');
  sections.push('');
  sections.push('</details>');
  sections.push('');

  sections.push('## Environment');
  sections.push('');
  sections.push(`- Profile: \`${profile}\` v${meta.profileVersion || 1}`);
  sections.push(`- Browser: ${ua}`);
  sections.push(`- Extension version: ${meta.producer?.extensionVersion || 'unknown'}`);
  sections.push(`- Session ID: \`${sessionId}\``);

  return sections.join('\n');
}

export function buildLabels(finding, profile) {
  const config = profile?.issueTemplate?.labels;
  if (!config) return [];

  const labels = [];
  const type = issueType(finding).toLowerCase();

  if (config.type)     labels.push(`type:${type}`);
  if (config.severity) labels.push(`severity:${(finding.priority || 'low').toLowerCase()}`);
  if (config.pattern && finding.patternId) {
    labels.push(`pattern:${finding.patternId.toLowerCase().replace(/_/g, '-')}`);
  }
  if (config.flow && finding.flow) {
    labels.push(`flow:${finding.flow.toLowerCase().replace(/\s+/g, '-')}`);
  }

  return labels;
}
