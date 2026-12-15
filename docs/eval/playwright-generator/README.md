# Eval Framework — Playwright Generator Skill

This directory holds evaluation artifacts for the `/playwright-generator` command.

Unlike `eval-session-analyzer` (open-ended findings, fully judgment-based) and `eval-playwright-sync` (a single decision per run), most of what `/playwright-generator` needs to get right is **mechanically checkable** — its own Guardrails section states literal, checkable rules ("never use `waitForLoadState('networkidle')`"), not judgment calls. So this eval splits into two passes with very different cost:

| Pass | What it does | Cost | Output |
|---|---|---|---|
| **Guardrails Pass** | Runs `node cli/index.js check-spec {path}` (backed by `cli/lib/spec-guardrails.js`) against the generated `.spec.ts` | Free — no LLM call, just string/regex checks | Pass rate per rule |
| **Classification Pass** | Did the spec correctly tell entity IDs (same value every run) apart from test data (fresh value every run)? | Builder + blind agent, same as the other eval skills | Recall, Precision, F-score |

`cli/lib/spec-guardrails.js` is unit-tested directly in `cli-tests/eval-fixtures/spec-guardrails.test.js` against a hand-built compliant spec and a deliberately-violated twin — that test file is the ground truth for what each rule catches; this eval framework just runs the same checker against real generated output and layers the one genuinely subjective axis (classification) on top.

---

## How to run an eval

Invoke the eval-playwright-generator skill in Claude Code:

```
Evaluate this generated test against the playwright-generator guardrails
Score this playwright-generator run for the tailwind-generic profile
Run check-spec on this test and log it as an eval
```

Or run the objective half standalone, any time, with no eval ceremony at all:

```
node cli/index.js check-spec path/to/generated.spec.ts
```

---

## File structure

```
docs/eval/playwright-generator/
  README.md                  ← this file
  version-scores.md          ← master version comparison table
  fixtures/
    {profile}.md             ← confirmed-correct field-classification rules per profile
  runs/
    YYYY-MM-DD-{spec-slug}-eval.md
```

## Fixture management

A fixture entry here is a confirmed-correct **classification rule** for a recurring field (e.g. "`storeId` query param → always Entity ID"), not a defect — this lets a later run on the same profile be checked for classification *consistency* on fields it's seen before, not just correctness on fields it hasn't.

## Status

No eval run has populated this directory's fixtures yet as of 2026-08-17 — the sessions available on disk when `eval-playwright-generator` was built didn't have a single clean, focused form-fill flow worth generating a representative first spec from (see `eval-session-analyzer`'s fixture for context: most recorded sessions on disk are either error-hunting dev sessions or broad multi-hour browsing, not focused single-flow recordings). The checker itself is verified against hand-built compliant/violated fixtures in `cli-tests/eval-fixtures/spec-guardrails.test.js` — run the eval skill for real the next time `/playwright-generator` runs against an actual session to seed the first classification-fixture entries.
