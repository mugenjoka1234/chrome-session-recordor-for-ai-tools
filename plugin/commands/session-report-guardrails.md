---
description: Runs an automated minimum-quality gate against a session-analyzer output — checks every finding in findings/summary.md has evidence, a specific (non-generic) description, and isn't a duplicate of an already-open GitHub issue, plus cross-checks against the deterministic rule engine's findings/finding-*.json so nothing code-detectable got silently dropped from the write-up. Returns a Green/Yellow/Red verdict with specific callouts. Trigger when the user says "run guardrails on this session", "check this session's findings", "is this session green/yellow/red", or right before filing issues from /session-analyzer.
argument-hint: [session-path] [--repo=owner/repo]
allowed-tools: Read, Glob, Grep, Bash
---

You are running a mechanical quality gate, not a re-analysis. This is the fast, minimum-bar check that runs on *every* session before filing — it does not judge whether a finding is actually real (that's the slower `eval-session-analyzer` skill's job, run less often, against a growing fixture of confirmed findings). Here you're checking: does every finding already written up meet the floor a human shouldn't have to catch by hand?

Output: 🟢/🟡/🔴 verdict + specific callouts + a note the PM can paste into Slack.

---

## Why two finding sources exist

This repo has two independent paths that produce findings for the same session, and they do not automatically agree:

1. **`findings/summary.md`** — written by `/session-analyzer`'s own Phase 1–3 judgment (behavioral Tiers 1–4, checkpoints, CDP enrichment, hybrid sourcing). This is the rich, full analysis and the primary thing this gate scores.
2. **`findings/finding-*.json`** — written by the CLI's deterministic rule engine (`node cli/index.js analyze <slug>` → `rules/core.js`, 7 mechanical patterns: API save failure, network error, repeated clicks, navigation-after-error, JS error, repeated Escape, silent failure). Narrow but code-certain — if one of these fired, it fired for a fact.

A finding only in (2) and missing from (1) means the LLM's write-up silently dropped something the code caught with certainty. That's worse than a subjective miss, and this gate treats it as an automatic Red — see Step 3.

---

## Step 0 — Collect input

Session path (or most-recently-modified, same lookup as `session-analyzer` Phase 0). Optional `--repo=owner/repo` for duplicate detection — if omitted, skip that one check (Step 2, rule 3) and say so in the report rather than failing on it.

---

## Step 1 — Load both finding sources

**Primary (scoreable) list** — read `{sessionDir}/findings/summary.md`, parse every `### [NNN] [TYPE] Severity — {title}` entry under `## Issues` into a structured list with its Evidence, Engineering context, and Confidence fields intact (verbatim, don't paraphrase).

If `summary.md` doesn't exist yet, stop and tell the user to run `/session-analyzer` first — this gate scores an existing write-up, it doesn't produce one.

**Cross-check list** — read `{sessionDir}/findings/finding-*.json` (schema: `patternId, name, priority, category, message, eventIds, firstTimestamp, status`) if the directory has any. If it's empty, note "no deterministic-layer findings for this session" and skip Step 2b entirely — this is not a failure, most clean or UX-only sessions won't trigger any of the 7 mechanical patterns.

---

## Step 2 — Rubric check per primary finding

For each finding in the primary list, check three rules and mark **✅ Pass** or **❌ Fail — {rule}**:

1. **Evidence present** — the Evidence section cites at least one event ID or screenshot ref. Fail if it's empty or purely narrative with nothing to point at.
2. **Specific, not generic** — read the "What happened" text and ask: could this exact sentence be pasted onto a different session with zero changes and still sound plausible? If yes, fail — it's a templated stand-in, not a description of what this session actually showed. This is a judgment call; make it, don't skip it.
3. **Not a duplicate** (skip if no `--repo` given) — run `gh issue list --repo {repo} --search "{title}" --state open --json number,title,url` and check for a substantially matching open issue. Fail only if a clear duplicate exists.

---

## Step 2b — Rule-engine coverage cross-check

Skip this step entirely if Step 1's cross-check list was empty.

**Group `finding-*.json` entries by `patternId` + message text first** — a repeated pattern (e.g. the same JS error firing 15 times) is one underlying signal, not 15, and should produce one row in Step 4's table, not fifteen near-identical ones.

For each distinct group with `priority` `Critical` or `High`, check whether the primary list has an entry covering it — matching by overlapping `eventIds` (a group's entries collectively covered by one or more primary findings' cited event IDs counts as covered, even if the primary write-up consolidated many raw signals into one finding and only cites a representative sample) or by the same error/element referenced in the message. Mark each group as **✅ Covered** or **❌ Missing from summary.md**.

---

## Step 3 — Compute verdict

```
pass_rate = Step 2 passes / Step 2 total × 100
```

| Verdict | Condition |
|---|---|
| 🔴 Red | Any Step 2b "Missing from summary.md" — OR pass_rate < 80% |
| 🟡 Yellow | No Step 2b misses, pass_rate ≥ 80% but < 100% |
| 🟢 Green | No Step 2b misses, pass_rate = 100% |

Zero primary findings and zero cross-check entries → 🟢 Green by construction ("No findings to check — session was clean").

---

## Step 4 — Output the report

**This format is mandatory on every run. Do not summarize, reorder, or omit a section.**

---

## [emoji] [VERDICT] — {intent or session slug}

> [One sentence, plain language: what specifically drove this verdict — name the actual finding or count that crossed the threshold, not "some issues were found."]

**Findings checked: {N}** · **Pass rate: {X}%** · **Rule-engine coverage: {N of M covered, or "n/a — no deterministic signals this session"}**

---

### Why this rating

[2–3 sentences. Name what would need to change to move to a better rating. If Green, confirm both checks passed and what that means for filing.]

---

### Finding-by-finding

| # | Title | Evidence | Specific | Duplicate | Status |
|---|---|---|---|---|---|
| 001 | {title} | ✅/❌ | ✅/❌ | ✅/❌/— | ✅ Pass / ❌ Fail — {rule} |

*If a `--repo` wasn't given, the Duplicate column reads "—" for every row and this line follows the table: "Duplicate check skipped — no --repo given."*

---

### Rule-engine coverage

*Only include this section if Step 1's cross-check list was non-empty.*

| Pattern | Message | Covered in summary.md? |
|---|---|---|
| {patternId} | {message} | ✅ Covered / ❌ Missing |

*If nothing was missing: "All N deterministic-layer signals are reflected in the write-up."*

---

### Session Notification

*Copy and paste into Slack:*

```
[verdict emoji] [VERDICT] — {intent}

Guardrails check on session-analyzer output.
{N} findings checked, {X}% pass rate. {"All deterministic signals accounted for." or "N deterministic signal(s) missing from the write-up — see report."}

[If Yellow or Red: Fix before filing — [specific finding(s) that failed, by number]]
[If Green: Clear to file.]
```

---

## Step 5 — Save the report

Write the full Step 4 output to `{sessionDir}/findings/guardrails-report.md` (overwrite if one already exists — this gate reflects the current state of `summary.md`, not a history of past runs). Tell the user the saved path.

---

## Edge cases

- **No `--repo` given**: skip the duplicate check (Step 2 rule 3), never fail a finding on it, and say so plainly in the report — don't let a skipped check silently read as "passed."
- **`summary.md` exists but has no `## Issues` section at all** (shouldn't happen per the current template, but be defensive): treat as zero findings, not an error.
- **`finding-*.json` references event IDs that don't appear in the primary list's Evidence at all, for a Low/Medium priority pattern**: this repo's rule engine doesn't emit Low/Medium patterns today, but if it ever does, Step 2b only requires coverage for Critical/High — don't fail a session over an uncovered Low/Medium signal.
