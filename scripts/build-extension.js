import * as esbuild from 'esbuild';
import { mkdirSync, cpSync, existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const srcDir = join(root, 'extension');
const outDir = join(root, 'dist/extension');

function copyStatic() {
  if (existsSync(outDir)) rmSync(outDir, { recursive: true });
  mkdirSync(outDir, { recursive: true });
  mkdirSync(join(outDir, 'content'), { recursive: true });
  mkdirSync(join(outDir, 'injected'), { recursive: true });
  for (const f of ['manifest.json', 'popup.html', 'background.js', 'popup.js']) {
    cpSync(join(srcDir, f), join(outDir, f));
  }
  // Bundle all profiles so the extension can auto-detect without manual import
  cpSync(join(root, 'profiles'), join(outDir, 'profiles'), { recursive: true });
}

const entryPoints = [
  { in: join(srcDir, 'content/content.js'),             out: 'content/content' },
  { in: join(srcDir, 'injected/patches.js'),            out: 'injected/patches' },
  { in: join(srcDir, 'injected/patches-main-entry.js'), out: 'injected/patches-main' },
];

async function build() {
  copyStatic();
  await esbuild.build({
    entryPoints,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'chrome120',
    outdir: outDir,
    logLevel: 'info'
  });
  console.log('✓ Build complete →', outDir);
}

if (process.argv.includes('--watch')) {
  copyStatic();
  const ctx = await esbuild.context({
    entryPoints,
    bundle: true, format: 'iife', platform: 'browser', target: 'chrome120',
    outdir: outDir
  });
  await ctx.watch();
  console.log('✓ Watching...');
} else {
  build();
}
