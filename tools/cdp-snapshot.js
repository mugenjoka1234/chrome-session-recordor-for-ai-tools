/**
 * Option B: CDP snapshot helper — called by the native host when the
 * extension fires a checkpoint (Ctrl+Shift+K).
 *
 * Takes a point-in-time snapshot via agent-browser and returns structured
 * data that the native host attaches to the checkpoint event before writing
 * it to events.jsonl.
 *
 * This module is intentionally thin — it just shells out to agent-browser
 * and returns whatever it gets. The native host owns error handling and
 * fallback behaviour (if agent-browser is unavailable, checkpoint still
 * works normally without the cdp block).
 *
 * Called from: native-host/session-recorder-host.js (CDP_SNAPSHOT handler)
 *
 * SETUP REQUIREMENT:
 *   Chrome must be running with --remote-debugging-port=9222.
 *   If the port is not open, captureSnapshot() returns null (graceful degradation).
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const PORT = process.env.CDP_PORT ?? '9222';
const TIMEOUT_MS = 2000; // checkpoint enrichment must not slow down the UX

/**
 * Capture a CDP snapshot at the current moment.
 * Returns null if agent-browser is unavailable or the port is not open.
 *
 * @returns {Promise<{a11y: object|null, networkLog: object[], elementState: object|null}|null>}
 */
export async function captureSnapshot() {
  try {
    const [a11y, network] = await Promise.all([
      // Focused element accessibility subtree
      runAgentBrowser(['accessibility', '--focused', '--port', PORT]),
      // Recent network log with full headers (last 20 requests)
      runAgentBrowser(['network', '--last', '20', '--headers', '--port', PORT]),
    ]);

    return {
      a11y:       parseJson(a11y),
      networkLog: parseJson(network) ?? [],
    };
  } catch {
    // Graceful degradation: checkpoint still works, just without CDP data
    return null;
  }
}

async function runAgentBrowser(args) {
  const { stdout } = await execFileAsync('agent-browser', args, {
    timeout: TIMEOUT_MS,
    encoding: 'utf8',
  });
  return stdout.trim();
}

function parseJson(s) {
  try { return JSON.parse(s); } catch { return null; }
}
