#!/usr/bin/env node
/**
 * srec replay — replay a recorded session against the user's real Chrome
 *
 * Uses agent-browser to connect to an already-running Chrome instance
 * (with --remote-debugging-port open) and drive it through the events
 * from a recorded session. No auth export, no cookie injection, no Playwright.
 * The browser is already authenticated because it IS the user's browser.
 *
 * Usage:
 *   node tools/replay-session.js                    # interactive session picker
 *   node tools/replay-session.js <session-dir>       # replay a specific session
 *   node tools/replay-session.js --last              # replay most recent session
 *   node tools/replay-session.js --pause-on=checkpoint  # pause at every checkpoint
 *
 * Prerequisites:
 *   Chrome running with: --remote-debugging-port=9222
 *   One-time alias (add to ~/.zshrc or ~/.bashrc):
 *     alias chrome-dev='open -a "Google Chrome" --args \
 *       --remote-debugging-port=9222 \
 *       --user-data-dir="$HOME/Library/Application Support/Google/Chrome"'
 *
 * Why this instead of Playwright + auth state:
 *   OAuth sessions are bound to the originating browser. Copying cookies and
 *   injecting them into a headless Playwright instance often triggers re-auth.
 *   This approach drives the REAL browser where the user is already authenticated —
 *   no copy, no export, no fragile cookie transplant.
 */

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createInterface } from 'node:readline';
import { DATA_ROOT } from '../cli/lib/storage.js';

const execFileAsync = promisify(execFile);

const SESSIONS_ROOT = join(DATA_ROOT, 'sessions');
const CDP_PORT     = process.env.CDP_PORT ?? '9222';
const PAUSE_ON     = process.argv.includes('--pause-on=checkpoint') ? 'checkpoint' : null;
const USE_LAST     = process.argv.includes('--last');

// ── Helpers ───────────────────────────────────────────────────────────────────

function prompt(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(resolve => rl.question(question, ans => { rl.close(); resolve(ans.trim()); }));
}

async function ab(...args) {
  const { stdout } = await execFileAsync('agent-browser', ['--port', CDP_PORT, ...args], {
    encoding: 'utf8', timeout: 10_000,
  });
  return stdout.trim();
}

function listSessions(limit = 10) {
  const sessions = [];
  if (!existsSync(SESSIONS_ROOT)) return sessions;
  for (const pDir of readdirSync(SESSIONS_ROOT, { withFileTypes: true })) {
    if (!pDir.isDirectory()) continue;
    for (const sDir of readdirSync(join(SESSIONS_ROOT, pDir.name), { withFileTypes: true })) {
      if (!sDir.isDirectory()) continue;
      const sessionDir = join(SESSIONS_ROOT, pDir.name, sDir.name);
      const metaPath   = join(sessionDir, 'meta.json');
      const eventsPath = join(sessionDir, 'events.jsonl');
      if (!existsSync(metaPath) || !existsSync(eventsPath)) continue;
      try {
        const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
        sessions.push({ sessionDir, meta });
      } catch { /* skip */ }
    }
  }
  return sessions
    .sort((a, b) => new Date(b.meta.recording?.startedAt) - new Date(a.meta.recording?.startedAt))
    .slice(0, limit);
}

function loadEvents(sessionDir) {
  return readFileSync(join(sessionDir, 'events.jsonl'), 'utf8')
    .split('\n').filter(Boolean)
    .map(line => JSON.parse(line).event)
    .filter(Boolean);
}

// ── Chrome debug port check ───────────────────────────────────────────────────

async function checkChromePort() {
  try {
    execFileSync('curl', ['-s', '--max-time', '1', `http://localhost:${CDP_PORT}/json/version`],
      { stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

// ── Event → agent-browser command translation ─────────────────────────────────
//
// We translate the recorded events back into agent-browser commands.
// Not every event type maps to a command — navigation and clicks are the
// primary drivers; keyboard, network-response, and js-error are observational.

async function replayEvent(event, index, total) {
  const prefix = `  [${String(index + 1).padStart(2)}/${total}]`;

  switch (event.type) {
    case 'navigation':
      console.log(`${prefix} navigate → ${event.url}`);
      await ab('navigate', event.url);
      break;

    case 'click': {
      const sel = event.selector?.css || event.role?.name;
      if (!sel) { console.log(`${prefix} click (no selector — skipped)`); break; }
      console.log(`${prefix} click → ${sel}`);
      // agent-browser uses accessibility refs; fall back to CSS selector
      await ab('click', sel).catch(() =>
        console.log(`         ⚠ click failed — element may have changed`)
      );
      break;
    }

    case 'change': {
      const sel = event.selector?.css;
      if (!sel || event.value === undefined) { console.log(`${prefix} change (skipped)`); break; }
      console.log(`${prefix} fill  → ${sel} = "${String(event.value).slice(0, 40)}"`);
      await ab('fill', sel, String(event.value)).catch(() =>
        console.log(`         ⚠ fill failed`)
      );
      break;
    }

    case 'checkpoint': {
      console.log(`${prefix} checkpoint ← "${event.label}" — ${event.note || '(no note)'}`);
      if (PAUSE_ON === 'checkpoint') {
        const ans = await prompt('         ▶ Paused. Press Enter to continue, [i] to inspect DOM: ');
        if (ans === 'i') {
          const a11y = await ab('accessibility').catch(() => '(unavailable)');
          console.log('\n--- Accessibility tree at this moment ---');
          console.log(a11y);
          console.log('---\n');
          await prompt('         Press Enter to continue: ');
        }
      }
      break;
    }

    case 'session-start':
      console.log(`${prefix} session start — "${event.intent || 'no intent'}"`);
      break;

    case 'session-end':
      console.log(`${prefix} session end`);
      break;

    default:
      // navigation-idle, network-response, js-error, keyboard-* — observational, skip
      break;
  }
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  // 1. Check Chrome debug port
  const chromeOpen = await checkChromePort();
  if (!chromeOpen) {
    console.error('\n✗ Chrome is not running with the debug port open.\n');
    console.error('  Launch Chrome with:');
    console.error(`    open -a "Google Chrome" --args --remote-debugging-port=${CDP_PORT} \\`);
    console.error(`      --user-data-dir="$HOME/Library/Application Support/Google/Chrome"\n`);
    console.error('  Or add this alias to your shell profile for one-step launch:');
    console.error('    alias chrome-dev=\'open -a "Google Chrome" --args \\');
    console.error(`      --remote-debugging-port=${CDP_PORT} \\`);
    console.error('      --user-data-dir="$HOME/Library/Application Support/Google/Chrome"\'\n');
    process.exit(1);
  }
  console.log(`✓ Chrome debug port open on :${CDP_PORT}\n`);

  // 2. Pick session
  let sessionDir = process.argv.find(a => a.startsWith('/') || a.startsWith('~'));

  if (!sessionDir) {
    const sessions = listSessions(10);
    if (!sessions.length) {
      console.error('✗ No recorded sessions found. Record a session first.');
      process.exit(1);
    }

    if (USE_LAST) {
      sessionDir = sessions[0].sessionDir;
      const m = sessions[0].meta;
      console.log(`Using most recent session: "${m.intent || 'Untitled'}" (${m.profile})\n`);
    } else {
      console.log('Available sessions:\n');
      sessions.forEach((s, i) => {
        const m = s.meta;
        const date = m.recording?.startedAt
          ? new Date(m.recording.startedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
          : 'unknown';
        const events = m.eventCount ?? '?';
        console.log(`  ${String(i + 1).padStart(2)}  ${(m.profile || 'unknown').padEnd(28)}  ${date}  ·  ${events} events  ·  "${m.intent || 'Untitled'}"`);
      });
      console.log('');
      const ans = await prompt(`Select session [1]: `);
      const idx = (parseInt(ans, 10) || 1) - 1;
      if (idx < 0 || idx >= sessions.length) {
        console.error('✗ Invalid selection.'); process.exit(1);
      }
      sessionDir = sessions[idx].sessionDir;
    }
  }

  if (!existsSync(sessionDir)) {
    console.error(`✗ Session directory not found: ${sessionDir}`);
    process.exit(1);
  }

  // 3. Load and replay events
  const events = loadEvents(sessionDir);
  const actionable = events.filter(e =>
    ['navigation', 'click', 'change', 'checkpoint', 'session-start', 'session-end'].includes(e.type)
  );

  console.log(`Replaying ${actionable.length} events from ${sessionDir.split('/').slice(-2).join('/')}\n`);
  if (PAUSE_ON) console.log('  (pausing at each checkpoint — press Enter to continue)\n');

  for (let i = 0; i < actionable.length; i++) {
    await replayEvent(actionable[i], i, actionable.length);
  }

  console.log('\n✓ Replay complete.');
}

main().catch(err => { console.error('✗', err.message); process.exit(1); });
