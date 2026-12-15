/**
 * @file srec install-native-host
 *
 * Registers io.github.mugenjoka1234.session_recorder in every NativeMessagingHosts
 * directory that Chrome, Chromium, and agent-browser's bundled Chromium
 * will search — regardless of --user-data-dir.
 *
 * Safe to re-run; overwrites stale manifests silently.
 */

import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir, platform } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));

const HOST_NAME = 'io.github.mugenjoka1234.session_recorder';
const HOST_SCRIPT = join(
  homedir(), 'Library', 'Application Support',
  'session-recorder', 'native-host', 'run-host.sh'
);

// Extension ID is deterministic for an unpacked extension loaded from a fixed path.
// Update if the extension is published to the Chrome Web Store (use store ID instead).
const EXTENSION_ORIGIN = 'chrome-extension://cafgdfcfdckmnbmgchdmlkddnlhgeiii/';

function manifestJson() {
  return JSON.stringify({
    name: HOST_NAME,
    description: 'Session Recorder native host — auto-imports sessions to OS app-data path',
    path: HOST_SCRIPT,
    type: 'stdio',
    allowed_origins: [EXTENSION_ORIGIN],
  }, null, 2);
}

function macosLocations() {
  const home = homedir();
  const appSupport = join(home, 'Library', 'Application Support');
  return [
    // Standard Google Chrome user-level (default Chrome install)
    join(appSupport, 'Google', 'Chrome', 'NativeMessagingHosts'),
    // Chromium user-level (agent-browser's bundled Chromium uses this)
    join(appSupport, 'Chromium', 'NativeMessagingHosts'),
    // Chrome Canary
    join(appSupport, 'Google', 'Chrome Canary', 'NativeMessagingHosts'),
    // Microsoft Edge (Chromium-based)
    join(appSupport, 'Microsoft Edge', 'NativeMessagingHosts'),
    // Brave
    join(appSupport, 'BraveSoftware', 'Brave-Browser', 'NativeMessagingHosts'),
    // Fixed persistent debug profile used by srec's own Chrome launch
    // (Chrome with non-default --user-data-dir looks here first)
    join(home, '.session-recorder', 'chrome-debug', 'NativeMessagingHosts'),
  ];
}

function linuxLocations() {
  const home = homedir();
  return [
    join(home, '.config', 'google-chrome', 'NativeMessagingHosts'),
    join(home, '.config', 'chromium', 'NativeMessagingHosts'),
    join(home, '.config', 'microsoft-edge', 'NativeMessagingHosts'),
    join(home, '.config', 'BraveSoftware', 'Brave-Browser', 'NativeMessagingHosts'),
  ];
}

function windowsLocations() {
  // On Windows, native messaging hosts are registered via the Registry, not
  // file system. Emit a note and skip — Registry support is out of scope for now.
  return [];
}

export function runInstallNativeHost(args = []) {
  const os = platform();

  if (os === 'win32') {
    console.log('ℹ  Windows: native messaging hosts are registered via Registry.');
    console.log('   Manual setup required — see docs/native-host-windows.md');
    return;
  }

  if (!existsSync(HOST_SCRIPT)) {
    console.warn(`⚠  run-host.sh not found at expected path:\n   ${HOST_SCRIPT}`);
    console.warn('   Run the full installer first (npm run install-host) to set it up.');
    return;
  }

  const locations = os === 'darwin' ? macosLocations() : linuxLocations();
  const filename = `${HOST_NAME}.json`;
  const manifest = manifestJson();

  let installed = 0;
  let skipped = 0;

  for (const dir of locations) {
    const dest = join(dir, filename);
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(dest, manifest, 'utf8');
      console.log(`  ✓  ${dest}`);
      installed++;
    } catch (err) {
      console.log(`  –  ${dest}  (${err.code || err.message})`);
      skipped++;
    }
  }

  console.log(`\nRegistered in ${installed} location(s)${skipped ? `, skipped ${skipped}` : ''}.`);
  console.log('Native messaging host will work in Chrome, Chromium, and agent-browser');
  console.log('regardless of which --user-data-dir Chrome is launched with.\n');
}
