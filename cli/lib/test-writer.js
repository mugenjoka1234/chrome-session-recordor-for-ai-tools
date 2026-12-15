/**
 * @file Writes the generated .spec.ts to the session dir and optionally a target dir.
 * Manages the .spec.ts.hash sidecar (prevents silent overwrites of developer edits)
 * and updates playwright/generated/index.json.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, basename } from 'node:path';

function sha256(content) {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

function checkRegenState(specPath, newContent, forceRegenerate) {
  if (forceRegenerate) return 'force';
  const hashPath = specPath + '.hash';
  if (!existsSync(specPath)) return 'write-fresh';
  if (!existsSync(hashPath)) return 'conflict';
  try {
    const sidecar = JSON.parse(readFileSync(hashPath, 'utf8'));
    const existingContent = readFileSync(specPath, 'utf8');
    const existingHash = sha256(existingContent);
    if (existingHash === sidecar.hash) return 'overwrite-unchanged';
    return 'conflict';
  } catch {
    return 'conflict';
  }
}

function writeHashSidecar(specPath, content, sessionId, cliVersion) {
  const hashPath = specPath + '.hash';
  writeFileSync(hashPath, JSON.stringify({
    generatedAt: new Date().toISOString(),
    hash: sha256(content),
    sessionId,
    cliVersion: cliVersion || '0.1.0'
  }, null, 2), 'utf8');
}

function updateIndex(targetDir, entry) {
  const indexPath = join(targetDir, 'playwright', 'generated', 'index.json');
  mkdirSync(join(targetDir, 'playwright', 'generated'), { recursive: true });
  let index = { generated: [] };
  if (existsSync(indexPath)) {
    try { index = JSON.parse(readFileSync(indexPath, 'utf8')); } catch {}
  }
  const existingIdx = index.generated.findIndex(e => e.sessionId === entry.sessionId);
  if (existingIdx >= 0) {
    index.generated[existingIdx] = entry;
  } else {
    index.generated.push(entry);
  }
  writeFileSync(indexPath, JSON.stringify(index, null, 2), 'utf8');
  return indexPath;
}

/**
 * @param {Object} opts
 * @param {string} opts.sessionDir
 * @param {string} opts.specContent
 * @param {string} opts.testName
 * @param {Object} opts.meta
 * @param {string} [opts.targetDir]
 * @param {boolean} [opts.forceRegenerate]
 * @returns {{ specPath: string, action: string, targetSpecPath?: string }}
 */
export function writeSpec({ sessionDir, specContent, testName, meta, targetDir, forceRegenerate }) {
  const playwrightDir = join(sessionDir, 'playwright');
  mkdirSync(playwrightDir, { recursive: true });

  const specPath = join(playwrightDir, `${testName}.spec.ts`);
  const state    = checkRegenState(specPath, specContent, forceRegenerate);

  let action;
  let finalSpecPath = specPath;

  if (state === 'conflict') {
    const regenPath = join(playwrightDir, `${testName}.regenerated.spec.ts`);
    writeFileSync(regenPath, specContent, 'utf8');
    writeHashSidecar(regenPath, specContent, meta.sessionId);
    action = 'conflict-regenerated';
    finalSpecPath = regenPath;
    console.warn(`  ⚠ Spec has been modified. Wrote regenerated version to: ${basename(regenPath)}`);
    console.warn(`    Review the diff and merge manually, or re-run with --force-regenerate.`);
  } else {
    writeFileSync(specPath, specContent, 'utf8');
    writeHashSidecar(specPath, specContent, meta.sessionId);
    action = state === 'write-fresh' ? 'created' : (state === 'force' ? 'force-overwritten' : 'overwritten');
  }

  const indexEntry = {
    testFile: basename(finalSpecPath),
    sessionId: meta.sessionId,
    profile: meta.profile || 'unknown',
    recordedAt: meta.recording?.startedAt || null,
    intent: meta.intent || '',
    generatedAt: new Date().toISOString()
  };
  updateIndex(sessionDir, indexEntry);

  let targetSpecPath;
  if (targetDir && existsSync(targetDir)) {
    const targetPlaywrightDir = join(targetDir, 'playwright', 'generated');
    mkdirSync(targetPlaywrightDir, { recursive: true });
    targetSpecPath = join(targetPlaywrightDir, `${testName}.spec.ts`);

    const targetState = checkRegenState(targetSpecPath, specContent, forceRegenerate);
    if (targetState === 'conflict') {
      const regenTarget = join(targetPlaywrightDir, `${testName}.regenerated.spec.ts`);
      writeFileSync(regenTarget, specContent, 'utf8');
      writeHashSidecar(regenTarget, specContent, meta.sessionId);
      console.warn(`  ⚠ Target spec modified. Wrote regenerated: ${basename(regenTarget)}`);
      targetSpecPath = regenTarget;
    } else {
      writeFileSync(targetSpecPath, specContent, 'utf8');
      writeHashSidecar(targetSpecPath, specContent, meta.sessionId);
      updateIndex(targetDir, { ...indexEntry, testFile: basename(targetSpecPath) });
    }
  }

  return { specPath: finalSpecPath, action, targetSpecPath };
}
