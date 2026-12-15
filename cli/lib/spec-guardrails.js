/**
 * @file Static checks for a generated Playwright .spec.ts against the rules
 * `plugin/commands/playwright-generator.md` states for itself (its own
 * "Guardrails" and "Do NOT generate" sections). Pure, no I/O — takes source
 * text, returns a list of rule results. Used by cli-tests/eval-fixtures/ and
 * by the eval-playwright-generator skill.
 */

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const LONG_DIGIT_RE = /\d{6,}/;

function findLines(source, re) {
  return source.split('\n')
    .map((line, i) => ({ line, num: i + 1 }))
    .filter(({ line }) => re.test(line));
}

export const RULES = [
  {
    id: 'NO_NETWORKIDLE',
    description: "Never use waitForLoadState('networkidle') — too slow for SPAs with background analytics",
    check(source) {
      const hits = findLines(source, /waitForLoadState\(\s*['"]networkidle['"]\s*\)/);
      return { passed: hits.length === 0, evidence: hits.map(h => `line ${h.num}: ${h.line.trim()}`) };
    },
  },
  {
    id: 'NO_LONG_WAITFORTIMEOUT',
    description: 'waitForTimeout is only acceptable for short (<=500ms) video-pacing pauses, never for page-load signals',
    check(source) {
      const hits = [];
      for (const { line, num } of findLines(source, /waitForTimeout\(\s*(\d+)/)) {
        const m = line.match(/waitForTimeout\(\s*(\d+)/);
        const ms = m ? parseInt(m[1], 10) : Infinity;
        if (ms > 500) hits.push(`line ${num}: ${line.trim()}`);
      }
      return { passed: hits.length === 0, evidence: hits };
    },
  },
  {
    id: 'NO_DIALOG_CSS_SELECTOR',
    description: "Never scope a dialog with locator('dialog') — use getByRole('dialog', { name })",
    check(source) {
      const hits = findLines(source, /\.locator\(\s*['"]dialog['"]\s*\)/);
      return { passed: hits.length === 0, evidence: hits.map(h => `line ${h.num}: ${h.line.trim()}`) };
    },
  },
  {
    id: 'NO_EXACT_FALSE',
    description: 'Never pass exact: false to getByRole — substring matching causes strict mode violations',
    check(source) {
      const hits = findLines(source, /exact:\s*false/);
      return { passed: hits.length === 0, evidence: hits.map(h => `line ${h.num}: ${h.line.trim()}`) };
    },
  },
  {
    id: 'NO_INLINE_ENTITY_ID',
    description: 'Entity IDs (UUIDs, long numeric IDs) must be declared as named constants, never inlined into .fill()/.goto()/.click()',
    check(source) {
      const hits = [];
      for (const { line, num } of findLines(source, /\.(fill|goto|click)\(/)) {
        const args = line.slice(line.indexOf('('));
        if (UUID_RE.test(args) || LONG_DIGIT_RE.test(args)) {
          // A bare identifier reference (the const itself) is fine; only flag quoted literals.
          const quoted = args.match(/['"`][^'"`]*['"`]/g) || [];
          if (quoted.some(q => UUID_RE.test(q) || LONG_DIGIT_RE.test(q))) {
            hits.push(`line ${num}: ${line.trim()}`);
          }
        }
      }
      return { passed: hits.length === 0, evidence: hits };
    },
  },
  {
    id: 'NO_PASSWORD_VALUE',
    description: 'Password-type fields must never emit a literal value — only a // TODO placeholder',
    check(source) {
      const hits = [];
      for (const { line, num } of findLines(source, /password/i)) {
        if (/\.fill\(\s*['"`][^'"`]+['"`]\s*\)/.test(line) && !/TODO/.test(line)) {
          hits.push(`line ${num}: ${line.trim()}`);
        }
      }
      return { passed: hits.length === 0, evidence: hits };
    },
  },
  {
    id: 'ENTITY_CONSTS_DECLARED',
    description: 'File should declare entity ID constants before the test body (structural — soft check)',
    check(source) {
      const hasMarker = /ENTITY ID/i.test(source);
      const hasConstBeforeTest = (() => {
        const testIdx = source.indexOf('test(');
        if (testIdx === -1) return false;
        return /const\s+[A-Z0-9_]+\s*=/.test(source.slice(0, testIdx));
      })();
      const passed = !hasMarker || hasConstBeforeTest;
      return { passed, evidence: passed ? [] : ['ENTITY ID marker present but no const declared before test() body'] };
    },
  },
  {
    id: 'WAITFORRESPONSE_ON_SAVE',
    description: 'Save/submit clicks should pair with waitForResponse, not a bare click with no response wait (soft check)',
    check(source) {
      const saveClicks = findLines(source, /getByRole\(\s*['"]button['"],\s*\{\s*name:\s*[/'"][^)]*(save|submit)/i);
      if (saveClicks.length === 0) return { passed: true, evidence: [] };
      const hasWaitForResponse = /waitForResponse\(/.test(source);
      return { passed: hasWaitForResponse, evidence: hasWaitForResponse ? [] : ['a Save/Submit click exists with no waitForResponse anywhere in the file'] };
    },
  },
];

export function checkSpecGuardrails(source) {
  return RULES.map(rule => {
    const { passed, evidence } = rule.check(source);
    return { id: rule.id, description: rule.description, passed, evidence };
  });
}
