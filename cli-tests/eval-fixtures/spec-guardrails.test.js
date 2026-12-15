import { describe, it, expect } from 'vitest';
import { checkSpecGuardrails, RULES } from '../../cli/lib/spec-guardrails.js';

// A representative /playwright-generator output that follows every rule in
// plugin/commands/playwright-generator.md's own Guardrails + "Do NOT generate"
// sections. Used as the "should pass everything" fixture.
const CLEAN_SPEC = `
/**
 * @recorded: 2026-06-02 | @profile: tailwind-generic | @intent: create product
 *
 * ── ENTITY IDs — same each run (real resources that must exist) ──────────────
 */
const STORE_ID = '123e4567-e89b-12d3-a456-426614174000';

/**
 * ── TEST DATA — generated fresh each run (prevents duplication) ─────────────
 */
const stamp = new Date().toTimeString().slice(0, 8);
const PRODUCT_NAME = \`Test Product \${stamp}\`;

const AUTH_STATE = '/path/to/auth-states/shop.dev.example.com.json';

import { test, expect } from '@playwright/test';
test.use({ storageState: AUTH_STATE });

test('create product', async ({ page }) => {
  await page.goto(\`https://shop.dev.example.com/products?storeId=\${STORE_ID}\`);

  const priceField = page.locator('input#price-input');
  await priceField.waitFor({ state: 'visible', timeout: 25_000 });

  const nameField = page.locator('#name-field');
  await nameField.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300); // let viewport settle for video
  await nameField.fill(PRODUCT_NAME);

  const dialog = page.getByRole('dialog', { name: 'Add Modifier' });
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();

  const saveBtn = page.getByRole('button', { name: 'Save', exact: true });
  await Promise.all([
    page.waitForResponse(
      resp => resp.url().includes('/v2/shop/') && resp.request().method() === 'POST' && resp.ok(),
      { timeout: 20_000 }
    ),
    saveBtn.click(),
  ]);
});
`;

// The same test with one deliberate violation per rule, to prove each check
// actually fires rather than trivially passing.
const VIOLATED_SPEC = `
import { test, expect } from '@playwright/test';

test('create product (violated)', async ({ page }) => {
  await page.goto('https://shop.dev.example.com/products?storeId=123e4567-e89b-12d3-a456-426614174000');
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(8000);

  const dialog = page.locator('dialog');
  await dialog.getByRole('button', { name: 'Save', exact: false }).click();

  await page.locator('#password-field').fill('actualSecretValue123');
});
`;

describe('checkSpecGuardrails', () => {
  it('passes every rule for a compliant generated spec', () => {
    const results = checkSpecGuardrails(CLEAN_SPEC);
    const failed = results.filter(r => !r.passed);
    expect(failed).toEqual([]);
  });

  it('flags waitForLoadState networkidle', () => {
    const results = checkSpecGuardrails(VIOLATED_SPEC);
    const rule = results.find(r => r.id === 'NO_NETWORKIDLE');
    expect(rule.passed).toBe(false);
    expect(rule.evidence[0]).toContain('networkidle');
  });

  it('flags a long waitForTimeout but allows the clean spec\'s short 300ms video-pacing pause', () => {
    const violated = checkSpecGuardrails(VIOLATED_SPEC).find(r => r.id === 'NO_LONG_WAITFORTIMEOUT');
    expect(violated.passed).toBe(false);

    const clean = checkSpecGuardrails(CLEAN_SPEC).find(r => r.id === 'NO_LONG_WAITFORTIMEOUT');
    expect(clean.passed).toBe(true);
  });

  it('flags locator(dialog) css scoping', () => {
    const rule = checkSpecGuardrails(VIOLATED_SPEC).find(r => r.id === 'NO_DIALOG_CSS_SELECTOR');
    expect(rule.passed).toBe(false);
  });

  it('flags exact: false', () => {
    const rule = checkSpecGuardrails(VIOLATED_SPEC).find(r => r.id === 'NO_EXACT_FALSE');
    expect(rule.passed).toBe(false);
  });

  it('flags an inlined UUID entity ID in .goto()', () => {
    const rule = checkSpecGuardrails(VIOLATED_SPEC).find(r => r.id === 'NO_INLINE_ENTITY_ID');
    expect(rule.passed).toBe(false);
    expect(rule.evidence[0]).toContain('goto');
  });

  it('does not flag a const-referenced entity ID in .goto()', () => {
    const rule = checkSpecGuardrails(CLEAN_SPEC).find(r => r.id === 'NO_INLINE_ENTITY_ID');
    expect(rule.passed).toBe(true);
  });

  it('flags a literal value filled into a password field', () => {
    const rule = checkSpecGuardrails(VIOLATED_SPEC).find(r => r.id === 'NO_PASSWORD_VALUE');
    expect(rule.passed).toBe(false);
    expect(rule.evidence[0]).toContain('password');
  });

  it('exposes one rule object per entry in RULES, in the same order', () => {
    const results = checkSpecGuardrails(CLEAN_SPEC);
    expect(results.map(r => r.id)).toEqual(RULES.map(r => r.id));
  });
});
