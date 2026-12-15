/**
 * Playwright configuration.
 *
 * Two modes:
 *
 * 1. Standard tests (npm run test:e2e)
 *    Uses launchPersistentContext via test/e2e-smoke.spec.js directly.
 *
 * 2. Generated spec files (from `session-recorder playwright <session>`)
 *    Import { test, expect } from 'test/fixtures.js' to get a page with
 *    the extension loaded. These run with headless: false automatically.
 *
 * Debug mode:
 *    PWDEBUG=1 npx playwright test <spec> --headed
 *    The extension loads as long as the spec imports from test/fixtures.js.
 */
import { defineConfig } from '@playwright/test';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT  = resolve(__dirname);
const EXT_PATH   = join(REPO_ROOT, 'dist/extension');

export default defineConfig({
  testDir: './test',
  testMatch: '**/*.spec.{js,ts}',
  timeout: 90000,
  use: {
    headless: false,        // extensions always need headed mode
    viewport: { width: 1280, height: 800 },
    // Pass extension args through launchOptions so `--debug` mode also loads it.
    // This applies to chromium.launch() — for full extension support in generated
    // specs use the launchPersistentContext wrapper in test/fixtures.js instead.
    launchOptions: {
      args: [
        `--load-extension=${EXT_PATH}`,
        `--disable-extensions-except=${EXT_PATH}`,
        '--no-first-run',
      ],
    },
  },
  projects: [
    { name: 'chromium', use: { channel: 'chromium' } }
  ],
  reporter: [['list'], ['html', { open: 'never' }]],
});
