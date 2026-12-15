/**
 * @file session-recorder serve
 * Starts a local WebSocket server on port 8765. The Chrome extension connects
 * to this and receives PROFILE_UPDATE and SOURCE_CHANGE messages.
 *
 * SOURCE_CHANGE is triggered by `srec source <human|agent|test>` writing
 * ./state/current-source.json; this server watches that file and broadcasts
 * to all connected extension clients.
 */
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { WebSocketServer } from 'ws';

const PORT = 8765;

export async function runServe(args) {
  // Self-heal: ensure native host manifest is registered in all Chrome/Chromium
  // locations every time serve starts, so debug-mode Chrome instances always find it.
  try {
    const { runInstallNativeHost } = await import('./install-native-host.js');
    runInstallNativeHost();
  } catch { /* non-fatal — serve continues even if manifest registration fails */ }

  const profilesDir = join(process.cwd(), 'profiles');
  const stateDir    = join(process.cwd(), 'state');
  const sourceFile  = join(stateDir, 'current-source.json');
  mkdirSync(stateDir, { recursive: true });

  const wss = new WebSocketServer({ port: PORT });

  console.log(`[serve] WebSocket listening on ws://localhost:${PORT}`);
  console.log('[serve] Extension will connect and receive profile updates automatically.');
  console.log('[serve] Press Ctrl+C to stop.\n');

  wss.on('connection', (ws) => {
    console.log('[serve] Extension connected');

    // Immediately send the active profile on connect
    const activePath = join(profilesDir, 'active.json');
    if (existsSync(activePath)) {
      try {
        const activeRef = JSON.parse(readFileSync(activePath, 'utf8'));
        const profilePath = join(profilesDir, `${activeRef.name}.json`);
        if (existsSync(profilePath)) {
          const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
          ws.send(JSON.stringify({ type: 'PROFILE_UPDATE', profile }));
          console.log(`[serve] Sent active profile: ${profile.displayName}`);
        }
      } catch (err) {
        console.warn('[serve] Could not read active profile:', err.message);
      }
    }

    // Send current source on connect so extension initializes correctly
    // if serve was already running with a non-human source
    if (existsSync(sourceFile)) {
      try {
        const { source } = JSON.parse(readFileSync(sourceFile, 'utf8'));
        ws.send(JSON.stringify({ type: 'SOURCE_CHANGE', source }));
        console.log(`[serve] Sent current source: ${source}`);
      } catch {}
    }

    ws.on('close', () => console.log('[serve] Extension disconnected'));
  });

  // Watch for profile changes to push to connected clients
  const { watch } = await import('node:fs');
  const activeJsonPath = join(profilesDir, 'active.json');

  watch(profilesDir, { recursive: false }, (event, filename) => {
    if (!filename || !filename.endsWith('.json')) return;
    if (!existsSync(activeJsonPath)) return;
    try {
      const activeRef = JSON.parse(readFileSync(activeJsonPath, 'utf8'));
      const profilePath = join(profilesDir, `${activeRef.name}.json`);
      if (!existsSync(profilePath)) return;
      const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
      const msg = JSON.stringify({ type: 'PROFILE_UPDATE', profile });
      let sent = 0;
      wss.clients.forEach(c => { if (c.readyState === 1) { c.send(msg); sent++; } });
      if (sent > 0) console.log(`[serve] Pushed profile update: ${profile.displayName} → ${sent} client(s)`);
    } catch {}
  });

  // Watch state/current-source.json for `srec source` changes
  watch(stateDir, { recursive: false }, (event, filename) => {
    if (filename !== 'current-source.json') return;
    if (!existsSync(sourceFile)) return;
    try {
      const { source } = JSON.parse(readFileSync(sourceFile, 'utf8'));
      const msg = JSON.stringify({ type: 'SOURCE_CHANGE', source });
      let sent = 0;
      wss.clients.forEach(c => { if (c.readyState === 1) { c.send(msg); sent++; } });
      console.log(`[serve] SOURCE_CHANGE → ${source} (${sent} client(s))`);
    } catch {}
  });

  // Keep running
  await new Promise(() => {});
}
