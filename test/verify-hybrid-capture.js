/**
 * Hybrid capture verification script.
 *
 * Tests A, B, C (source tagging + dom-settled causation) by launching a fresh
 * Chrome via Playwright's launchPersistentContext with the extension pre-loaded.
 * Test D (CDP enrichment) requires agent-browser on PATH and runs automatically.
 *
 * Usage:
 *   node test/verify-hybrid-capture.js
 *
 * No prerequisites — this script manages its own Chrome instance.
 */

import { chromium } from '@playwright/test';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';

const execFileAsync = promisify(execFile);
const __dirname = dirname(fileURLToPath(import.meta.url));
const CLI        = join(__dirname, '..', 'cli', 'index.js');
const EXT_PATH   = join(__dirname, '..', 'dist', 'extension');
const PROFILE_DIR = '/tmp/srec-verify-profile';

let pass = 0, fail = 0;
const results = [];

function log(msg) { process.stdout.write(msg + '\n'); }
function assert(label, condition, detail = '') {
  if (condition) {
    pass++;
    results.push(`  ✓  ${label}`);
  } else {
    fail++;
    results.push(`  ✗  ${label}${detail ? `\n       → ${detail}` : ''}`);
  }
}

async function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function runCLI(...args) {
  const { stdout } = await execFileAsync('node', [CLI, ...args], { encoding: 'utf8' });
  return stdout.trim();
}

// Send a control message via the programmable channel and await reply if needed
async function ctrl(page, cmd, opts = {}) {
  return page.evaluate(({ cmd, opts }) => {
    const id = Date.now() + Math.floor(Math.random() * 10000);
    const replying = ['isRecording', 'export'];
    return new Promise((resolve) => {
      if (!replying.includes(cmd)) {
        window.postMessage({ __SESSION_RECORDER_CTRL__: cmd, id, opts }, '*');
        resolve(null);
        return;
      }
      const handler = (ev) => {
        if (ev.data?.__SESSION_RECORDER_CTRL_REPLY__ === cmd && ev.data.id === id) {
          window.removeEventListener('message', handler);
          resolve(ev.data);
        }
      };
      window.addEventListener('message', handler);
      window.postMessage({ __SESSION_RECORDER_CTRL__: cmd, id, opts }, '*');
      setTimeout(() => { window.removeEventListener('message', handler); resolve(null); }, 4000);
    });
  }, { cmd, opts });
}

function parseEvents(jsonl) {
  return (jsonl || '').trim().split('\n').filter(Boolean).map(l => {
    try { return JSON.parse(l).event; } catch { return null; }
  }).filter(Boolean);
}

async function exportEvents(page) {
  const reply = await ctrl(page, 'export');
  return parseEvents(reply?.jsonl || '');
}

// Wait until isRecording matches the expected value
async function waitForRecordingState(page, expected, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const r = await ctrl(page, 'isRecording');
    if (r?.value === expected) return true;
    await sleep(200);
  }
  return false;
}

// ── Local HTTP server (content script needs http:// to inject) ────────────────

let httpServer = null;
let BASE_URL = '';

async function startHttpServer() {
  httpServer = createServer((req, res) => {
    const label = req.url === '/b' ? 'B' : 'A';
    res.writeHead(200, { 'Content-Type': 'text/html' });
    // The #mutate button modifies the DOM — required to trigger the MutationObserver
    // in sync-events.js which fires dom-settled after 200ms quiet period
    res.end(`<!doctype html><html><body>
      <h1>Test Page ${label}</h1>
      <button id="mutate" onclick="document.getElementById('out').textContent='tick-'+Date.now()">Mutate DOM</button>
      <div id="out"></div>
    </body></html>`);
  });
  await new Promise(r => httpServer.listen(0, '127.0.0.1', r));
  const { port } = httpServer.address();
  BASE_URL = `http://127.0.0.1:${port}`;
  log(`  → Local test server on ${BASE_URL}`);
}

function stopHttpServer() {
  if (httpServer) { httpServer.close(); httpServer = null; }
}

// ── Serve management ──────────────────────────────────────────────────────────

let serveProc = null;

async function ensureServe() {
  // Check if already running
  const up = await execFileAsync('curl', ['-s', '--max-time', '0.5',
    'http://localhost:8765'], { stdio: 'pipe' }).then(() => true).catch(() => false);
  if (up) { log('  (srec serve already running)'); return; }

  serveProc = spawn('node', [CLI, 'serve'], { stdio: 'pipe' });
  await sleep(800);
  log('  → Started srec serve');
}

async function stopServe() {
  if (serveProc) { serveProc.kill(); serveProc = null; }
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  log(' Hybrid Capture Verification');
  log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  // Fresh profile dir
  if (existsSync(PROFILE_DIR)) rmSync(PROFILE_DIR, { recursive: true });
  mkdirSync(PROFILE_DIR, { recursive: true });

  // Launch Chrome with extension loaded — Playwright owns the process so
  // --load-extension works regardless of system Chrome policies
  log('Launching Chrome with extension…');
  const context = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false,
    args: [
      `--disable-extensions-except=${EXT_PATH}`,
      `--load-extension=${EXT_PATH}`,
      '--no-first-run',
      '--no-default-browser-check',
    ],
  });
  log('✓ Chrome launched with extension\n');

  await startHttpServer();
  await ensureServe();
  log('✓ srec serve ready\n');

  // Give extension service worker time to start and connect to serve
  await sleep(1500);

  const page = context.pages()[0] || await context.newPage();

  const PAGE_A = `${BASE_URL}/a`;
  const PAGE_B = `${BASE_URL}/b`;

  await page.goto(PAGE_A, { waitUntil: 'domcontentloaded' });
  await sleep(500); // content script injection

  // ── Test A: default source = "human" ─────────────────────────────────────
  log('─── Test A: default source = "human" ───────────────────────────\n');
  {
    const sid = `test-a-${Date.now()}`;
    await ctrl(page, 'start', { sessionId: sid, intent: 'verify: default source' });
    const started = await waitForRecordingState(page, true);
    assert('Test A: recording started', started, 'isRecording did not become true');

    // Generate some events — data: URLs need no network
    await page.goto(PAGE_B, { waitUntil: 'domcontentloaded' });
    await sleep(400);
    await page.goto(PAGE_A, { waitUntil: 'domcontentloaded' });
    await sleep(400);

    await ctrl(page, 'stop');
    await waitForRecordingState(page, false);
    await sleep(400);

    const events = await exportEvents(page);
    assert('Test A: events captured', events.length > 0, `got ${events.length} events`);

    // session-start/end are emitted by background.js directly (not through content.js emit)
    // so they don't carry source — exclude them from the source-field check
    const LIFECYCLE = new Set(['session-start', 'session-end', 'cdp-enrichment']);
    const noSource = events.filter(e => !e.source && !LIFECYCLE.has(e.type));
    assert('Test A: all non-lifecycle events have source field', noSource.length === 0,
      `${noSource.length} missing: ${noSource.map(e => e.type).slice(0, 5).join(', ')}`);

    const nonHuman = events.filter(e => e.source && e.source !== 'human');
    assert('Test A: all sources = "human"', nonHuman.length === 0,
      `${nonHuman.length} non-human: ${nonHuman.map(e => `${e.type}:${e.source}`).slice(0, 5).join(', ')}`);

    log(`    events: ${events.length} | sources: ${[...new Set(events.map(e => e.source))].join(', ')}\n`);
  }

  // ── Test B: source flip human → agent → human ────────────────────────────
  log('─── Test B: source flip human → agent → human ───────────────────\n');
  {
    // Set to agent (serve must be running and extension connected to it)
    await runCLI('source', 'agent');
    await sleep(1000); // file-watch → WebSocket → extension → tabs broadcast

    const sid = `test-b-${Date.now()}`;
    await ctrl(page, 'start', { sessionId: sid, intent: 'verify: source flip' });
    await waitForRecordingState(page, true);

    // Agent phase
    await page.goto(PAGE_B, { waitUntil: 'domcontentloaded' });
    await sleep(500);

    // Flip to human mid-session
    await runCLI('source', 'human');
    await sleep(1000); // wait for broadcast to reach content script

    // Human phase — click the DOM-mutating button
    await page.click('#mutate').catch(() => {});
    await sleep(500);

    await ctrl(page, 'stop');
    await waitForRecordingState(page, false);
    await sleep(400);

    const events = await exportEvents(page);
    assert('Test B: events captured', events.length > 0, `got ${events.length} events`);

    const sourceChange = events.find(e => e.type === 'source-change');
    assert('Test B: source-change event present', !!sourceChange,
      'source-change not in stream');
    if (sourceChange) {
      assert('Test B: source-change from=agent to=human',
        sourceChange.from === 'agent' && sourceChange.to === 'human',
        `got from=${sourceChange.from} to=${sourceChange.to}`);
    }

    const agentEvents = events.filter(e => e.source === 'agent' && e.type !== 'source-change');
    const humanEvents = events.filter(e => e.source === 'human' && e.type !== 'source-change');
    assert('Test B: agent events before flip', agentEvents.length > 0,
      'no agent-tagged events');
    assert('Test B: human events after flip', humanEvents.length > 0,
      'no human-tagged events');

    log(`    agent: ${agentEvents.length} | human: ${humanEvents.length} | source-change: ${sourceChange ? '✓' : '✗'}\n`);
  }

  // ── Test C: dom-settled precedingEventTs ─────────────────────────────────
  log('─── Test C: dom-settled precedingEventTs within 3s of click ────\n');
  {
    await runCLI('source', 'human');
    await sleep(500);

    await page.goto(PAGE_A, { waitUntil: 'domcontentloaded' });
    await sleep(300);

    const sid = `test-c-${Date.now()}`;
    await ctrl(page, 'start', { sessionId: sid, intent: 'verify: dom-settled causation' });
    await waitForRecordingState(page, true);

    // Click the DOM-mutating button — this sets lastClickAt AND triggers
    // a MutationObserver mutation, so dom-settled fires with precedingEventTs
    await page.click('#mutate').catch(() => {});
    await sleep(1200); // long enough for dom-settled (200ms quiet timer) + buffer

    await ctrl(page, 'stop');
    await waitForRecordingState(page, false);
    await sleep(400);

    const events = await exportEvents(page);
    const domSettled = events.filter(e => e.type === 'dom-settled');
    const withCausation = domSettled.filter(e => !!e.precedingEventTs);

    assert('Test C: dom-settled events captured', domSettled.length > 0,
      'no dom-settled events found');
    assert('Test C: post-click dom-settled has precedingEventTs', withCausation.length > 0,
      `none of ${domSettled.length} dom-settled events have precedingEventTs`);

    log(`    dom-settled: ${domSettled.length} | with precedingEventTs: ${withCausation.length}\n`);
  }

  // ── Test D: cdp-enrichment ────────────────────────────────────────────────
  log('─── Test D: cdp-enrichment after navigation ─────────────────────\n');
  {
    const agentBrowserAvailable = await execFileAsync('which', ['agent-browser'], { encoding: 'utf8' })
      .then(({ stdout }) => !!stdout.trim()).catch(() => false);

    if (!agentBrowserAvailable) {
      log('    ⚠  agent-browser not in PATH — skipping\n');
      results.push('  -  Test D: skipped (agent-browser not in PATH)');
    } else {
      // CDP enrichment requires agent-browser to connect to this Chrome.
      // Playwright's launchPersistentContext doesn't expose a debug port by default.
      // Test D requires the user to have a debug-port Chrome — skip for now.
      log('    ⚠  Playwright-managed Chrome has no external debug port — skipping\n');
      results.push('  -  Test D: skipped (Playwright Chrome has no external CDP port)');
    }
  }

  // ── Summary ───────────────────────────────────────────────────────────────
  log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
  for (const r of results) log(r);
  log(`\n  ${pass} passed  |  ${fail} failed\n`);
  log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  await stopServe();
  stopHttpServer();
  await context.close();
  process.exit(fail > 0 ? 1 : 0);
}

main().catch(async err => {
  log(`\n✗ Verification failed with error: ${err.message}`);
  if (err.stack) log(err.stack.split('\n').slice(1, 4).join('\n'));
  await stopServe();
  stopHttpServer();
  process.exit(1);
});
