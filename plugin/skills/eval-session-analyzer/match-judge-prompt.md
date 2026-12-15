# Match-Judge Prompt Template

**Purpose:** Determines whether a new run's confirmed finding and an existing fixture entry describe the same underlying behavioral issue. Used in Step 8 (Benchmark Pass recall computation) when the match is ambiguous. One call per ambiguous pair.

**What the match-judge must NOT receive:** the full write-up, other findings, or any context about which session/run produced which finding.

---

## Instructions for caller

Fill in both `{variables}`, then dispatch this entire document as a new agent prompt.

---

## Prompt (paste below as the agent's full prompt)

You are comparing two session-analysis findings to determine if they describe the same underlying issue. They may have been written from different recordings of the same feature flow, at different times, by different skill versions, using different wording. Your job is to determine if they point at the same root cause.

**Fixture finding (from a prior confirmed eval run):**

{FIXTURE_FINDING}

---

**New finding (from the current run being evaluated):**

{NEW_FINDING}

---

## Your task

Answer one question: do these two findings describe the same underlying issue?

- **Match** — same endpoint/element/error pattern, even if the exact wording, event IDs, or session differ (e.g. the same API returning the same error status on a re-recording of the same flow)
- **No match** — different endpoint, different element, or a fundamentally different kind of issue
- **Uncertain** — you cannot determine from the text alone whether they refer to the same issue

## Output format

```
Verdict: {Match / No match / Uncertain}
Reasoning: {one sentence explaining the key similarity or difference that determined your verdict}
```
