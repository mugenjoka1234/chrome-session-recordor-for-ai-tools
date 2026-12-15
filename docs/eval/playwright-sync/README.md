# Eval Framework — Playwright Sync Skill

This directory holds evaluation artifacts for the `/playwright-sync` command.

`/playwright-sync` makes exactly one categorical decision per session group — Add, Replace, or Skip — using playwright-generator/session-analyzer's shared sessions data plus whatever generated test already exists. That's a simpler shape than the other two eval skills: there's no open-ended finding list (`eval-session-analyzer`) and no per-line lint rule set (`eval-playwright-generator`), just **decision accuracy against a labeled scenario fixture**.

---

## How it works

| Concept | What it means here |
|---|---|
| Scenario | A session group (2+ recordings covering the same feature flow) + whatever existing generated test state applies |
| Correct decision | The one right call among Add / Replace / Skip, established by builder + blind agent agreement, same discipline as the other eval skills |
| Fixture | A bank of confirmed scenario → correct-decision pairs, partitioned by project (different projects can have systematically different grouping characteristics) |
| Accuracy | correct live decisions / total live decisions — the whole metric; there's no separate Recall/Precision the way finding-based evals have it |

Because the correct answer is objective and stable, the fixture doubles as a regression suite: re-run its scenarios' inputs through the current skill any time its instructions change, and check the decision still matches.

---

## How to run an eval

```
Evaluate this playwright-sync decision against the fixture
Was skipping these 3 sessions the right call?
Build a playwright-sync scenario fixture from these recorded sessions
```

---

## File structure

```
docs/eval/playwright-sync/
  README.md                  ← this file
  version-scores.md          ← master version comparison table
  fixtures/
    {project}.md             ← confirmed scenario -> correct-decision pairs per project
  runs/
    YYYY-MM-DD-{scenario-slug}-eval.md
```

## Seed data

The first fixture entries were built from real recorded sessions already on disk, not synthetic examples — see `fixtures/session-recorder.md` for the three scenarios and why each one's answer is unambiguous (identical `startedAt` timestamps, byte-identical event sequences, or a click count below the skill's own stated 2-click floor).
