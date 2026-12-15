# Session Recorder — Claude Code Plugin

This plugin adds four commands to Claude Code globally.
It is installed automatically by `native-host/install.sh`.

## What it provides

**`/session-analyzer`** — analyze any recorded browser session and produce:
- A structured `findings/summary.md` in the session folder (Exec summary, Issues, Next actions)
- A `bundle.html` replay uploaded as a GitHub Gist
- Optionally: GitHub issues or Jira tickets filed against any repo/project

**`/session-report-guardrails`** — automated 🟢/🟡/🔴 minimum-quality gate on a session-analyzer write-up before you file anything: checks every finding has evidence, isn't generic, isn't a duplicate of an open issue, and cross-checks against the deterministic rule engine (`rules/core.js`) so nothing code-detectable got silently dropped.

**`/playwright-generator`** — turn a recorded session into a parameterized, repeatable Playwright `.spec.ts` — recovers form values from network payloads, classifies entity IDs vs. test data, warns on auth expiry.

**`/playwright-sync`** — decide which recorded sessions should become Playwright tests: groups sessions by feature flow, detects redundancy with existing generated tests, and asks you to choose add / replace / skip instead of generating blindly.

All four work in any project context — they read sessions from the OS-standard path
regardless of which repo you have open in Claude Code.

## Eval skills

Quality-tracking skills for the commands above — each scores a completed run against a rubric and/or an objective checker, and tracks Recall/Precision/F-score per skill version in `docs/eval/<command>/version-scores.md`. See `docs/eval/<command>/README.md` for how each one works.

**`eval-session-analyzer`** — scores a session-analyzer write-up's findings (Accuracy, Actionability, Confidence calibration) plus a free mechanical cross-check against the deterministic rule engine's output.

**`eval-playwright-generator`** — an objective Guardrails Pass (`node cli/index.js check-spec <path>`, backed by `cli/lib/spec-guardrails.js`) plus a Classification Pass scoring whether entity IDs were correctly told apart from test data.

**`eval-playwright-sync`** — decision accuracy against a labeled scenario fixture: was a given Add/Replace/Skip call the right one? Simpler shape than the other two — one categorical decision per scenario, not an open finding list or a rule set.

## Manual installation

```bash
bash native-host/install.sh
```

Or copy directly:
```bash
PLUGIN_DIR="$HOME/.claude/skills/session-recorder"
mkdir -p "$PLUGIN_DIR"
cp -r plugin/. "$PLUGIN_DIR/"
```

Then restart Claude Code.
