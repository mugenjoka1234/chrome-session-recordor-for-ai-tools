---
name: Eval — Playwright Sync
description: >
  Evaluates a /playwright-sync add/replace/skip decision (or a hypothetical
  scenario built from real recorded sessions) against a labeled fixture of
  confirmed-correct decisions. Unlike eval-session-analyzer (open-ended
  findings) or eval-playwright-generator (rule-by-rule guardrails), this skill
  scores exactly one decision per scenario against one correct answer.

  Trigger when the user:
  - Says "evaluate this playwright-sync decision", "score this add/replace/skip call", or "was this the right call"
  - Asks to assess playwright-sync's decision quality or check skill improvement across a prompt edit
  - Says "build a playwright-sync scenario fixture" or "compute accuracy for playwright-sync"
version: 1.0.0
---

## What this skill does

`/playwright-sync` makes one decision per session group: **Add** (new test), **Replace** (supersede an existing generated test), or **Skip** (existing test still accurate, or the session is too trivial to bother with). There's no open-ended finding list here and no lint-shaped rule set — just one categorical call per scenario, so this eval is simpler in shape than the other two: **decision accuracy against a labeled scenario fixture**, not Recall/Precision/F-score over an unbounded finding set.

Because the label is objective (only one of Add/Replace/Skip is actually correct for a given scenario, per playwright-sync.md's own stated heuristics), the fixture doubles as a fast regression suite: re-run every fixture scenario's inputs through the current skill any time its instructions change, and check the decision still matches.

Output: a structured eval run file in `docs/eval/playwright-sync/runs/`, an updated scenario fixture, and a new row in `docs/eval/playwright-sync/version-scores.md`.

---

## Step 0 — Collect input

Ask the user for either:
1. **A live playwright-sync decision** — the session group it considered, the existing test state, and the decision it actually made (Add/Replace/Skip + reasoning it gave)
2. **A scenario to build from scratch** — point at 2+ real recorded sessions and/or an existing generated test; this skill will describe the scenario itself in Step 1 rather than scoring an already-made decision

Read the `version:` field from `plugin/commands/playwright-sync.md`'s frontmatter.

Check `docs/eval/playwright-sync/fixtures/{project}.md` (partition key: the project directory basename playwright-sync was pointed at — different projects can have systematically different session-grouping characteristics, same rationale as partitioning the other two eval skills by profile). No active entries → baseline run, this run builds the fixture.

---

## Step 1 — Describe the scenario

Whether scoring a live decision or building one from scratch, record:
- **Session group**: which sessions, their intents, event/click counts, `startedAt` timestamps
- **Existing test state**: does a generated test already exist for this feature path? If so, how old, and has it been manually edited (hash mismatch)?
- **Decision made** (if scoring a live run) or **left blank** (if this skill is establishing ground truth first)

---

## Step 2 — Builder scoring

Present the scenario:

```
Scenario: {session group description}
Existing test: {state, or "none yet"}
{If scoring a live decision:} Decision made: {Add / Replace / Skip} — reasoning given: "{verbatim}"

What should the decision be?
  Add / Replace / Skip
```

If scoring a live decision, also ask: does the live decision match what you just said? (This is often redundant with the above, but keep it explicit — same "builder's call is final" discipline as the other eval skills.)

---

## Step 3 — Blind agent call

Dispatch a subagent with the raw session data (paths to `meta.json`/`events.jsonl` for every session in the group, plus the existing test file's content and age if one exists) — **withhold the live decision and any reasoning**. It independently answers Add/Replace/Skip using only playwright-sync.md's own stated heuristics (same URL path + more steps → Replace; different URL/entry point → Add; manually-edited existing test → never offer Replace; fewer than 2 clicks → Skip).

Output format:
```
Verdict: {Add / Replace / Skip}
Reasoning: {one sentence, naming which heuristic drove the call}
```

---

## Step 4 — Resolve disagreements

Compare the builder's call (Step 2) against the blind agent's (Step 3). Surface any difference:

```
Scenario — decision disagreement
Builder: {verdict}
Blind agent: {verdict} — "{reasoning}"
Keep your call ({builder verdict})? Y / N
```

Builder's choice is final.

---

## Step 5 — Determine correctness

If this run is scoring a **live** decision: **Correct** = the live decision matches the builder's final call. Announce the result plainly — this is pass/fail, not a spectrum.

If this run is **establishing ground truth** (no live decision to score): there's nothing to mark correct/incorrect yet — the builder's final call *becomes* the fixture's answer for this scenario. Skip straight to Step 7.

---

## Step 6 — Write eval run file

Create `docs/eval/playwright-sync/runs/{YYYY-MM-DD}-{scenario-slug}-eval.md`:

```markdown
# Eval — {scenario-slug} · Project: {project} · Skill v{version}

## Metadata
- Project: {project}
- Skill version: v{version}
- Eval date: {YYYY-MM-DD}
- Builder: {name}
- Mode: {Scoring a live decision / Establishing ground truth}

---

## Scenario
{full description from Step 1}

## Decision

| | Live decision (if any) | Builder | Blind agent | Final |
|---|---|---|---|---|
| Verdict | {Add/Replace/Skip or "n/a"} | {verdict} | {verdict} | {verdict} |

**Result:** {Correct / Incorrect / N/A — ground-truth-building run}

---

## Summary
- Decision correct: {yes / no / n/a}
- Blind agent agreement with builder: {yes / no}
```

---

## Step 7 — Update fixture

Append to `docs/eval/playwright-sync/fixtures/{project}.md` under `## Active Scenarios`:

```markdown
### {PREFIX}-{NNN}
- **Scenario:** {session group description — intents, counts, timestamps}
- **Existing test state:** {description, or "none"}
- **Correct decision:** {Add / Replace / Skip}
- **Why:** {the specific heuristic or evidence that makes this the right call}
- **Confirmed:** {YYYY-MM-DD} · Eval file: `runs/{filename}`
- **Skill version:** v{version}
- **Status:** Active
```

---

## Step 8 — Compute Benchmark Pass (only meaningful once live decisions are being scored)

Skip entirely on ground-truth-building runs. Otherwise:

```
accuracy = correct live decisions this batch / total live decisions this batch
```

There's no separate Recall/Precision here the way the other two skills have it — a scenario either got the one right answer or it didn't, so accuracy is the whole metric. If re-running every fixture scenario as a regression check, report per-scenario pass/fail plus the aggregate rate.

---

## Step 9 — Append to version-scores.md

Append one row to `docs/eval/playwright-sync/version-scores.md`:

| {date} | v{version} | {project} | {scenario-slug} | {Correct/Incorrect/n/a} | {BA agreement: yes/no} | {fixture accuracy, or — if ground-truth-building} |

Announce: "Eval complete. {Decision was correct/incorrect, or: ground truth recorded}. Run file: docs/eval/playwright-sync/runs/{filename}."
