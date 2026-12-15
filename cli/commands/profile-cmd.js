/**
 * @file session-recorder profile use <name>
 * Writes profiles/active.json to activate the named profile.
 * The `serve` command watches this file and pushes updates to the extension.
 */
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function runProfile(args) {
  const subCmd = args[0];
  if (subCmd === 'use') {
    const name = args[1];
    if (!name) { console.error('Usage: session-recorder profile use <name>'); process.exit(1); }

    const profilesDir = join(process.cwd(), 'profiles');
    const exactPath  = join(profilesDir, `${name}.json`);
    const tmplPath   = join(profilesDir, 'templates', `${name}.json`);

    const path = existsSync(exactPath) ? exactPath
               : existsSync(tmplPath)  ? tmplPath
               : null;

    if (!path) {
      console.error(`Profile not found: ${name}`);
      console.error(`Looked in:\n  ${exactPath}\n  ${tmplPath}`);
      process.exit(1);
    }

    const activePath = join(profilesDir, 'active.json');
    writeFileSync(activePath, JSON.stringify({ name }, null, 2), 'utf8');
    console.log(`✓ Active profile: ${name}`);
    console.log(`  Run 'session-recorder serve' to push to the extension automatically.`);
  } else {
    console.error('Usage: session-recorder profile use <name>');
    process.exit(1);
  }
}
