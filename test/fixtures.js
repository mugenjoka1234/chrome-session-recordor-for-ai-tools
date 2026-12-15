/**
 * @file Playwright test fixture that launches Chrome with the Session Recorder
 * extension loaded. Import `test` and `expect` from here instead of
 * `@playwright/test` in any spec that needs the extension active.
 *
 * Usage in a generated spec:
 *   import { test, expect } from '../../test/fixtures.js';
 *
 * The extension is loaded from dist/extension/ relative to the repo root.
 * Run `npm run build` before executing tests if the extension has changed.
 *
 * NOTE: Extensions require headed mode — headless: false is enforced.
 */
import { test as base, chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT  = resolve(__dirname, '..');
const EXT_PATH   = join(REPO_ROOT, 'dist/extension');
const USER_DIR   = join(REPO_ROOT, 'test/.tmp/chrome-with-extension');

/**
 * Extended `test` that provides a `{ page }` backed by a persistent Chromium
 * context with the Session Recorder extension loaded.
 */
export const test = base.extend({
  // Override the default browser context with one that loads the extension.
  context: [async ({}, use) => {
    mkdirSync(USER_DIR, { recursive: true });
    const ctx = await chromium.launchPersistentContext(USER_DIR, {
      headless: false,          // extensions don't load in headless mode
      args: [
        `--load-extension=${EXT_PATH}`,
        `--disable-extensions-except=${EXT_PATH}`,
        '--no-first-run',
        '--no-default-browser-check',
      ],
      viewport: { width: 1280, height: 800 },
    });
    await use(ctx);
    await ctx.close();
  }, { scope: 'test' }],

  // Override page to come from the extension-enabled context.
  page: async ({ context }, use) => {
    const page = await context.newPage();
    await use(page);
    await page.close();
  },
});

export { expect } from '@playwright/test';
