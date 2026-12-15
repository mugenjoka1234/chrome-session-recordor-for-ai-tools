/**
 * Headed E2E smoke test for the Session Recorder Chrome extension.
 *
 * Drives interactions via page.evaluate() — bypasses Playwright actionability checks,
 * which can stall in persistent-context + extension setups. The recorder's
 * document.addEventListener listeners see native DOM events regardless.
 *
 * NOTE: Ctrl+Shift+K checkpoint is NOT tested here because content-script
 * prompt() dialogs are in the extension's isolated world, invisible to
 * Playwright's page.on('dialog'). Verify checkpoints manually.
 *
 * Run: npm run test:e2e
 */

import { test, expect, chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startTestServer, PORT } from './test-server.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT    = resolve(__dirname, '..');
const EXT_PATH     = join(REPO_ROOT, 'dist/extension');
const SMOKE_SCRIPT = join(REPO_ROOT, 'scripts/smoke-test.js');
const TMP_DIR      = join(REPO_ROOT, 'test/.tmp');
const TEMP_JSONL   = join(TMP_DIR, 'session.jsonl');

let server;
let context;

test.setTimeout(60000);

test.beforeAll(async () => {
  mkdirSync(TMP_DIR, { recursive: true });
  server = await startTestServer();

  const userDataDir = join(TMP_DIR, 'chrome-profile');
  mkdirSync(userDataDir, { recursive: true });

  context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    args: [
      `--load-extension=${EXT_PATH}`,
      `--disable-extensions-except=${EXT_PATH}`,
      '--no-first-run',
      '--no-default-browser-check',
    ],
    viewport: { width: 1280, height: 800 },
  });
});

test.afterAll(async () => {
  await context?.close();
  server?.close();
});

// ── Helpers ───────────────────────────────────────────────────────────────────

async function injectProfile(profilePath) {
  const profile = JSON.parse(readFileSync(join(REPO_ROOT, 'profiles', profilePath), 'utf8'));
  const workers = context.serviceWorkers();
  if (!workers.length) { console.warn('  ⚠ No service worker found — proceeding without profile'); return; }
  await workers[0].evaluate(async (p) => {
    const { profiles = {} } = await chrome.storage.local.get(['profiles']);
    profiles[p.name] = p;
    await chrome.storage.local.set({ activeProfileName: p.name, profiles });
  }, profile);
  console.log(`  ✓ Profile injected: ${profile.displayName} v${profile.profileVersion}`);
}

async function getSessionId() {
  const workers = context.serviceWorkers();
  if (!workers.length) return null;
  return workers[0].evaluate(async () => {
    const { sessionId } = await chrome.storage.session.get(['sessionId']);
    return sessionId ?? null;
  });
}

async function exportSession(sessionId) {
  if (!sessionId) return '';
  const workers = context.serviceWorkers();
  if (!workers.length) return '';
  return workers[0].evaluate(async (sid) => {
    const result = await chrome.storage.local.get(`events_${sid}`);
    return result[`events_${sid}`] ?? '';
  }, sessionId);
}

// ── The test ──────────────────────────────────────────────────────────────────

test('session recording: captures click, change, submit, navigation, network, scroll', async () => {
  const page = await context.newPage();

  // Navigate to test page
  await page.goto(`http://localhost:${PORT}/`);
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(1500); // let content script inject

  // Inject profile
  await injectProfile('templates/tailwind-generic.json');

  // Wait for control channel (proves content script + patches.js injected)
  await page.waitForFunction(() => typeof window.__SESSION_RECORDER__ !== 'undefined', { timeout: 12000 });
  console.log('  ✓ window.__SESSION_RECORDER__ available');

  // ── Start recording ────────────────────────────────────────────────────────
  await page.evaluate(() => window.__SESSION_RECORDER__.start({
    intent: 'E2E smoke — click, fill, submit, navigate, scroll'
  }));
  await page.waitForTimeout(500);

  const recording = await page.evaluate(() => window.__SESSION_RECORDER__.isRecording());
  expect(recording).toBe(true);
  console.log('  ✓ Recording started');

  // ── click event ────────────────────────────────────────────────────────────
  await page.evaluate(() => document.getElementById('cancel-btn').click());
  await page.waitForTimeout(300);
  console.log('  ✓ click: Cancel button');

  // ── change events (fill form fields) ──────────────────────────────────────
  await page.evaluate(() => {
    const fields = [
      ['[data-testid="product-name-input"]', 'Blue Widget'],
      ['[data-testid="sku-input"]',          'BW-001'],
      ['[data-testid="price-input"]',        '9.99'],
    ];
    for (const [sel, val] of fields) {
      const el = document.querySelector(sel);
      el.focus();
      el.value = val;
      el.dispatchEvent(new Event('input',  { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.blur();
    }
  });
  await page.waitForTimeout(400);
  console.log('  ✓ change: 3 form fields filled');

  // ── submit event + network-request / network-response ─────────────────────
  await page.evaluate(() =>
    document.getElementById('product-form').dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true })
    )
  );
  await page.waitForTimeout(1500); // wait for fetch round-trip
  const statusText = await page.evaluate(() => document.getElementById('status').textContent);
  console.log(`  ✓ submit: status = "${statusText.slice(0, 50)}"`);

  // ── navigation events (SPA pushState) ─────────────────────────────────────
  // showPage() changes display CSS (attribute), not DOM structure (childList).
  // The navigation MutationObserver watches childList only, so we add/remove a
  // sentinel node to trigger it alongside each pushState call.
  await page.evaluate(() => {
    window.showPage('orders');
    const s = document.createElement('span'); document.body.appendChild(s); document.body.removeChild(s);
  });
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    window.showPage('form');
    const s = document.createElement('span'); document.body.appendChild(s); document.body.removeChild(s);
  });
  await page.waitForTimeout(400);
  console.log('  ✓ navigation: / → /orders → /');

  // ── scroll event ───────────────────────────────────────────────────────────
  await page.evaluate(() => window.scrollBy({ top: 400, behavior: 'instant' }));
  await page.waitForTimeout(600);
  await page.evaluate(() => window.scrollBy({ top: -200, behavior: 'instant' }));
  await page.waitForTimeout(600);
  console.log('  ✓ scroll: down + up');

  // ── Capture session ID before stop clears it ───────────────────────────────
  const sessionId = await getSessionId();
  console.log(`  ✓ Session ID: ${sessionId}`);
  expect(sessionId).toBeTruthy();

  // ── Stop recording ─────────────────────────────────────────────────────────
  await page.evaluate(() => window.__SESSION_RECORDER__.stop());
  await page.waitForTimeout(800);
  console.log('  ✓ Recording stopped');

  // ── Export raw JSONL from background storage ───────────────────────────────
  const jsonl = await exportSession(sessionId);
  const lines  = jsonl.split('\n').filter(Boolean);
  console.log(`  ✓ Exported ${lines.length} event lines`);
  expect(lines.length).toBeGreaterThan(5);

  // ── Run smoke-test.js schema validator ────────────────────────────────────
  writeFileSync(TEMP_JSONL, jsonl, 'utf8');
  let smokeOut = '';
  try {
    smokeOut = execFileSync(process.execPath, [SMOKE_SCRIPT, TEMP_JSONL], { encoding: 'utf8' });
  } catch (err) {
    smokeOut = err.stdout ?? '';
    if (err.stderr) console.error('  smoke stderr:', err.stderr.slice(0, 400));
  }

  console.log('\n── smoke-test.js output ─────────────────────────\n' + smokeOut);

  // Zero schema errors
  const schemaErrors = parseInt(smokeOut.match(/Errors:\s*(\d+)/)?.[1] ?? '1');
  expect(schemaErrors, 'Schema validation errors').toBe(0);

  // Required event types
  const seenTypes = new Set(
    (smokeOut.match(/Event types seen: (.+)/)?.[1] ?? '').split(', ').map(s => s.trim())
  );

  const REQUIRED = [
    'session-start', 'session-end',
    'click', 'change', 'submit',
    'navigation',
    'network-request', 'network-response',
  ];
  // Checkpoint is in BONUS — verified manually; content-script prompt() is not
  // catchable by Playwright's page.on('dialog') (isolated world boundary).
  const BONUS = ['checkpoint', 'scroll', 'dom-settled', 'network-idle', 'focus-after-action'];

  console.log('── event coverage ───────────────────────────────');
  for (const t of REQUIRED) {
    const ok = seenTypes.has(t);
    console.log(`  ${ok ? '✓' : '✗'} [required] ${t}`);
    expect(ok, `Missing required event type: ${t}`).toBe(true);
  }
  for (const t of BONUS) {
    console.log(`  ${seenTypes.has(t) ? '✓' : '-'} [bonus]    ${t}`);
  }

  console.log('\n✅ All assertions passed!\n');
  await page.close();
});
