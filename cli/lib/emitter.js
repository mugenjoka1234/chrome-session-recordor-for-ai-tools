import { resolveLocator } from './locator-resolver.js';

export function intentToTestName(intent) {
  if (!intent?.trim()) return 'recorded-session';
  return intent
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .trim()
    .split(/\s+/)
    .join('-')
    .slice(0, 50)
    .replace(/-+$/, '') || 'recorded-session';
}

function qs(s) {
  const str = String(s ?? '');
  if (str.includes("'")) return `"${str.replace(/"/g, '\\"')}"`;
  return `'${str}'`;
}

function urlPattern(url) {
  try {
    const u = new URL(url);
    return (u.pathname).replace(/\./g, '\\.').replace(/\d+/g, '[\\d]+');
  } catch {
    return url.replace(/\./g, '\\.').split('?')[0];
  }
}

function emitEvent(event, allEvents, profile) {
  const SKIP = new Set([
    'session-start', 'session-end',
    'dom-settled', 'network-idle', 'animation-end', 'transition-end',
    'aria-busy-change', 'focus-after-action', 'dom-content-loaded',
    'focus', 'console-error', 'network-request', 'network-response',
    'ui-error', 'ui-warning', 'ui-success', 'ui-loading',
    'row-error', 'row-saved', 'js-error', 'promise-error',
  ]);
  if (SKIP.has(event.type)) return null;

  const loc = event.target ? resolveLocator(event.target, profile) : null;

  switch (event.type) {
    case 'click':
      if (!loc) return null;
      return `  await ${loc}.click();`;

    case 'change': {
      if (!loc || event.value == null) return null;
      if (event.inputType === 'checkbox' || event.inputType === 'radio') {
        return event.value ? `  await ${loc}.check();` : `  await ${loc}.uncheck();`;
      }
      if (event.inputType === 'select') {
        return `  await ${loc}.selectOption(${qs(event.value)});`;
      }
      return `  await ${loc}.fill(${qs(event.value)});`;
    }

    case 'submit': {
      const netResp = allEvents.find(e =>
        e.type === 'network-response' &&
        (e.causationId === event.id || (
          e.timestamp && event.timestamp &&
          Math.abs(new Date(e.timestamp) - new Date(event.timestamp)) < 5000
        )) &&
        typeof e.status === 'number' && e.status >= 200 && e.status < 300
      );
      if (netResp?.url) {
        const urlCheck = netResp.url.split('?')[0];
        return [
          `  await Promise.all([`,
          `    page.waitForResponse(resp => resp.url().includes(${qs(urlCheck)}) && resp.ok()),`,
          `    ${loc || 'page.locator("form")'}.dispatchEvent('submit'),`,
          `  ]);`,
        ].join('\n');
      }
      return `  await ${loc || 'page.locator("form")'}.dispatchEvent('submit');`;
    }

    case 'navigation': {
      if (!event.url) return null;
      const pattern = urlPattern(event.url);
      // Use new RegExp() to avoid the // comment ambiguity when path starts with /
      return `  await expect(page).toHaveURL(new RegExp(${qs(pattern)}));`;
    }

    case 'keyboard-escape':
      return `  await page.keyboard.press('Escape'); // user dismissed/cancelled`;

    case 'keyboard-shortcut': {
      const shortcut = event.shortcut || '';
      // Map to Playwright key notation: Cmd+s → Meta+s, Ctrl+s → Control+s
      const pw = shortcut
        .replace('Cmd+', 'Meta+')
        .replace('Ctrl+', 'Control+')
        .replace(/\+(.)/g, (_, k) => '+' + (k.length === 1 ? k.toUpperCase() : k));
      return `  await page.keyboard.press(${qs(pw)}); // shortcut: ${shortcut}`;
    }

    case 'keyboard-enter':
      if (!loc) return null;
      return `  await ${loc}.press('Enter'); // keyboard activation`;

    case 'scroll':
    case 'wheel': {
      // Collapse repeated scroll/wheel events — only emit if previous event wasn't also a scroll
      const prev = allEvents[allEvents.indexOf(event) - 1];
      if (prev && (prev.type === 'scroll' || prev.type === 'wheel')) return null;
      const dy = event.delta?.y ?? event.coords?.y ?? 100;
      return `  await page.evaluate(() => window.scrollBy(0, ${Math.round(dy) || 100})); // scroll`;
    }
    case 'swipe':
      return `  await page.evaluate(() => window.scrollBy(0, 100)); // swipe`;

    case 'checkpoint': {
      const label = event.label || 'note';
      const note = event.note ? ` — ${event.note}` : '';
      return [``, `  // CHECKPOINT [${label}]${note}`, `  // Recorded: ${event.timestamp || ''}`, ``].join('\n');
    }

    default:
      return null;
  }
}

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_ROOT } from './storage.js';

const AUTH_STATES_DIR = join(DATA_ROOT, 'auth-states');

function authStatePathForUrl(url) {
  try {
    const hostname = new URL(url).hostname.replace(/\./g, '-');
    const p = join(AUTH_STATES_DIR, `${hostname}.json`);
    return existsSync(p) ? p : null;
  } catch { return null; }
}

export function emitSpec(events, meta, findings, profile) {
  const testName = intentToTestName(meta.intent);
  const sessionId = meta.sessionId || 'unknown';
  const recordedAt = meta.recording?.startedAt
    ? new Date(meta.recording.startedAt).toISOString().slice(0, 10)
    : 'unknown';

  // Use the first real page URL from events — session-start always has url:'' (empty)
  const firstRealUrl = events.find(e => e.url && e.url.startsWith('http'))?.url || '';
  const bodyLines = [];
  if (firstRealUrl) bodyLines.push(`  await page.goto(${qs(firstRealUrl)});`);
  for (const event of events) {
    const line = emitEvent(event, events, profile);
    if (line !== null) bodyLines.push(line);
  }

  const findingAnnotations = findings
    .filter(f => f.status === 'open')
    .map(f => `  // FINDING: [${f.priority}] ${f.name} — ${f.patternId}`)
    .join('\n');

  const authPath = authStatePathForUrl(firstRealUrl);
  const authBlock = authPath
    ? [`test.use({ storageState: ${qs(authPath)} }); // captured via "Save Auth State" in popup`, ``]
    : [`// No auth state found for this domain.`, `// Click "Save Auth State" in the extension popup while logged in, then regenerate.`, ``];

  return [
    `// @generated-from-session: ${sessionId}`,
    `// @profile: ${meta.profile || 'unknown'} v${meta.profileVersion || 1}`,
    `// @recorded: ${recordedAt}`,
    `// @intent: ${meta.intent || ''}`,
    `// @generated-by: session-recorder-cli`,
    `// DO NOT EDIT — regenerate with: session-recorder playwright <session>`,
    ``,
    `import { test, expect } from '@playwright/test';`,
    ``,
    ...authBlock,
    findingAnnotations ? `${findingAnnotations}\n` : '',
    `test(${qs(testName)}, async ({ page }) => {`,
    `  test.info().annotations.push({ type: 'session', description: ${qs(sessionId)} });`,
    ``,
    ...bodyLines,
    `});`,
    ``,
  ].filter(line => line !== '').join('\n');
}
