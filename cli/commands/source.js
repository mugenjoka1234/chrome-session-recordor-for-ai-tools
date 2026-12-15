/**
 * @file session-recorder source
 * Sets the current recording source type so `srec serve` can broadcast
 * SOURCE_CHANGE to the connected Chrome extension.
 *
 * Usage: srec source <human|agent|test>
 *
 * Requires `srec serve` to be running — serve watches state/current-source.json
 * and pushes SOURCE_CHANGE to all connected extension clients.
 */
import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const VALID_SOURCES = ['human', 'agent', 'test'];

export function runSource(args) {
  const source = args[0];

  if (!source || !VALID_SOURCES.includes(source)) {
    console.error(`Usage: srec source <${VALID_SOURCES.join('|')}>`);
    process.exit(1);
  }

  const stateDir  = join(process.cwd(), 'state');
  const stateFile = join(stateDir, 'current-source.json');

  mkdirSync(stateDir, { recursive: true });
  writeFileSync(stateFile, JSON.stringify({ source, setAt: new Date().toISOString() }, null, 2));

  console.log(`✓ Source set to '${source}'`);

  // Best-effort check: warn if serve doesn't appear to be running
  import('node:net').then(({ createConnection }) => {
    const socket = createConnection({ port: 8765, host: 'localhost' });
    socket.on('connect', () => { socket.destroy(); });
    socket.on('error', () => {
      console.warn('  ⚠ srec serve does not appear to be running — start it to broadcast the change to the extension');
    });
    socket.setTimeout(300, () => {
      socket.destroy();
      console.warn('  ⚠ srec serve does not appear to be running — start it to broadcast the change to the extension');
    });
  }).catch(() => {});
}
