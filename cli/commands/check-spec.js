/**
 * @file session-recorder check-spec <path-to-spec.ts>
 * Runs the static guardrail checks from cli/lib/spec-guardrails.js against a
 * generated Playwright spec and prints pass/fail per rule. Exit code 1 if any
 * rule fails — usable standalone or from the eval-playwright-generator skill.
 */
import { readFileSync, existsSync } from 'node:fs';
import { checkSpecGuardrails } from '../lib/spec-guardrails.js';

export function runCheckSpec(args) {
  const specPath = args.find(a => !a.startsWith('--'));
  if (!specPath) {
    console.error('Usage: session-recorder check-spec <path-to-spec.ts>');
    process.exit(1);
  }
  if (!existsSync(specPath)) {
    console.error(`Spec not found: ${specPath}`);
    process.exit(1);
  }

  const source = readFileSync(specPath, 'utf8');
  const results = checkSpecGuardrails(source);
  const failed = results.filter(r => !r.passed);

  for (const r of results) {
    console.log(`${r.passed ? '✅' : '❌'} ${r.id} — ${r.description}`);
    for (const e of r.evidence) console.log(`    ${e}`);
  }

  console.log(`\n${results.length - failed.length}/${results.length} rules passed`);
  if (failed.length) process.exit(1);
}
