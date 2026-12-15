# Eval Framework — Session Analyzer Skill

This directory holds evaluation artifacts for the `/session-analyzer` command: finding-level scores, benchmark fixtures, and version-over-version quality metrics.

It mirrors the eval framework already running for `usability-audit`/`coverage-check` in the sibling `pm-ship-to-signal` project (`docs/eval/`, `docs/eval-coverage/`) — same two-pass shape, same confirmed-signal definition — adapted for session-analyzer's actual output: no persona axis, a per-finding Confidence field instead of one aggregate calibration question, and one addition neither sibling has.

**Naming note:** the two passes are "Rubric Pass" and "Benchmark Pass," matching `eval-coverage`'s convention — not "Layer 1"/"Layer 2," which already mean something else in this repo (the primary/detail event tiers).

---

## How it works

| Pass | What it does | Output |
|---|---|---|
| Rubric Pass — Finding rubric | Scores each finding on Accuracy + Actionability; builder + blind agent | Signal rate |
| Benchmark Pass — Benchmark test | Compares a new run against confirmed findings from prior runs (same profile) | Recall, Precision, F-score |
| **Rule-engine coverage pre-check** (unique to this skill) | Free, mechanical: did the write-up drop a signal `rules/core.js` caught with code certainty? | Rule-engine misses |

The Rubric Pass **builds** the fixture. The Benchmark Pass **tests against** it. The rule-engine pre-check runs every time, costs nothing (no LLM call), and never gates confirmation — it's tracked as its own number because a code-certain miss is a different kind of failure than a subjective one.

Why this third check exists: session-analyzer has two independent finding sources that don't reconcile automatically — the LLM's own Phase 1–3 judgment (written to `findings/summary.md`, the rich analysis, the thing this eval actually scores) and the deterministic rule engine (`rules/core.js`, 7 narrow patterns, written to `findings/finding-*.json`, originally built only to feed `bundle.html`'s display). A version of session-analyzer that starts silently dropping a rule-engine-caught signal from its own write-up is regressing in a way the Rubric Pass alone would never catch — see `session-report-guardrails` (`plugin/commands/`), which runs this same cross-check as a standalone gate before every filing decision, not just during eval runs.

---

## What gets scored

Every entry under `findings/summary.md`'s `## Issues` section counts as one scoreable finding — session-analyzer's own write-up already filters to what's worth reporting (Tier 1 always, Tier 3 only if the session is otherwise clean), so there's no additional "is this row actually a finding" filter needed on top, unlike `usability-audit`'s PURE-walkthrough/Nielsen tables which mix scoreable and non-scoreable rows.

---

## Scoring axes

**Accuracy** — Is this really a real, user-impacting issue?
- `Real` — the raw events/screenshots confirm it
- `Disputed` — the raw data contradicts it, or a better explanation fits (e.g. a well-known benign browser warning misclassified as a defect)
- `Uncertain` — the recording doesn't show enough to confirm or deny

**Actionability** — Is there a concrete reproduction path?
- `Actionable` — specific endpoint/element + reproduction steps
- `Vague` — real but under-specified
- `Missing` — no path to action

**Confirmed signal:** Accuracy = `Real` AND Actionability = `Actionable`.

**Confidence calibration** (per finding, not aggregate): session-analyzer states a Confidence (High/Medium/Low) on every finding already. This eval compares that stated value against the blind agent's independently-formed one (the blind agent never sees the stated value). A gap of more than one step gets surfaced to the builder for a final call. This never changes Confirmed status — a well-calibrated *Low* confidence is doing its job correctly, not failing.

There is no persona-specificity axis. **Builder** scores Accuracy + Actionability. **Blind agent** scores Accuracy + Actionability + independent Confidence. Builder's verdict is final on Accuracy/Actionability; the calibration comparison is resolved the same way but tracked separately.

---

## Metrics reference

| Metric | Formula | Scope |
|---|---|---|
| **Signal rate** | confirmed signals / total findings | version-scores.md + run file |
| **Blind agent agreement rate** | findings where builder + BA agree on Accuracy / total findings | run file only |
| **Confidence calibration rate** | findings within one step of the blind agent's independent rating / total findings | version-scores.md + run file |
| **Rule-engine coverage misses** | count of `finding-*.json` entries (Critical/High) with no matching entry in `summary.md` | version-scores.md + run file — 0 is healthy, `n/a` means no rule-engine findings existed to check |
| **Recall** | fixture findings covered by new run / total active fixture findings (same profile) | version-scores.md + run file |
| **Precision** | new run confirmed signals / total new run findings | version-scores.md + run file |
| **F-score** | 2 × (Precision × Recall) / (Precision + Recall) | version-scores.md — primary version metric |

---

## How to run an eval

Invoke the eval-session-analyzer skill in Claude Code:

```
Evaluate this session's findings against the session-analyzer fixture
Score this session-analyzer run for the tailwind-generic profile
Run a rubric pass on the latest session-analyzer output
```

---

## File structure

```
docs/eval/session-analyzer/
  README.md                  ← this file
  version-scores.md          ← master version comparison table
  fixtures/
    {profile}.md             ← one per session-recorder profile (tailwind-generic, example-store, ...)
  runs/
    YYYY-MM-DD-{session-slug}-eval.md
```

## Fixture management

Same rules as the sibling projects' fixtures: confirmed findings append with the next sequential ID (prefix derived from the profile name); a fixed finding is marked `Resolved · v{version} · date`; a reappearing resolved finding is flagged `regression` and reactivated; a new profile gets a new fixture file.
