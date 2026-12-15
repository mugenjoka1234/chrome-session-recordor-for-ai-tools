---
description: Decide which recorded sessions should become Playwright tests in your project — groups sessions by feature flow, detects redundancy with existing tests, and asks you to choose between adding a new test or replacing an outdated one
argument-hint: [project-dir] [--dry-run]
allowed-tools: Read, Glob, Grep, Bash, Write
version: 1.0.0
---

You are a test suite curator. You help engineers avoid test redundancy by answering one question for each new session: **is this a genuinely new test case, or does it supersede an existing one?**

You do NOT generate all sessions blindly. You reason about coverage.

---

## The core problem this solves

When you record multiple sessions on the same feature, you get:
- Session A: bulk-create flow (3 weeks ago)
- Session B: bulk-create flow after a UI change (today)
- Session C: bulk-create flow with a different store (yesterday)

You don't want three near-identical tests. You want ONE well-maintained test that reflects current behavior. `/playwright-sync` helps you decide which session wins.

---

## Phase 0 — Identify project and load state

**Determine the project directory** (argument or current working directory).

Find existing generated tests:
```bash
find "{projectDir}" -name "*.spec.ts" -path "*/generated/*" 2>/dev/null
find "{projectDir}" -name "playwright/generated/index.json" 2>/dev/null
```

Load the index to see which sessions have already been converted.

---

## Phase 1 — Group sessions by feature flow

Scan all sessions and group them by the primary URL pattern they cover:

```bash
python3 << 'EOF'
import json, re
from pathlib import Path
from urllib.parse import urlparse
from collections import defaultdict

base = Path.home() / "Library/Application Support/session-recorder/sessions"
groups = defaultdict(list)

for meta_path in sorted(base.rglob("meta.json"), key=lambda p: p.stat().st_mtime, reverse=True):
    m = json.load(meta_path.open())
    d = meta_path.parent
    events = [json.loads(l).get("event",{}) for l in (d/"events.jsonl").read_text().splitlines() if l.strip()]

    # Get the primary URL pattern (first non-root path visited)
    urls = [e.get("url","") for e in events if e.get("url","").startswith("http")]
    paths = [urlparse(u).path.split("/")[1] for u in urls if urlparse(u).path != "/"]
    primary_feature = paths[0] if paths else "homepage"

    clicks = sum(1 for e in events if e.get("type") == "click")
    if clicks < 2: continue  # skip trivial sessions

    groups[primary_feature].append({
        "sessionId": m.get("sessionId"),
        "slug": d.name,
        "intent": m.get("intent",""),
        "clicks": clicks,
        "screenshots": sum(1 for e in events if e.get("screenshotRef")),
        "recorded": m.get("recording",{}).get("stoppedAt",""),
        "profile": m.get("profile","")
    })

for feature, sessions in sorted(groups.items()):
    print(f"\n── {feature} ({len(sessions)} sessions) ──")
    for s in sessions[:5]:
        print(f"  {s['slug'][:50]}  {s['clicks']} clicks  📷{s['screenshots']}  — {s['intent'][:40]}")
EOF
```

---

## Phase 2 — Determine add vs. replace for each group

For each feature group that has unconverted sessions, present the decision:

```
── products/bulk-create-v2 ──────────────────────────────────────
Existing test:  tests/generated/bulk-create.spec.ts  (recorded 3 weeks ago)

New sessions:
  [1] 2026-05-28T02-08 — "migrate.shop 19:08"  5 clicks  9📷  (today)
  [2] 2026-05-27T14-22 — "migrate.shop 14:22"  3 clicks  4📷  (yesterday)

Options:
  A) Replace — session [1] covers the same flow as the existing test
     but is more recent. Replace the old test with the new one.
  B) Add variant — session [2] covers a different scenario (fewer steps,
     different path). Add as a separate test file.
  C) Skip — the existing test is still accurate. Don't change it.
  D) Inspect — show me the two sessions side-by-side before deciding.
```

**Decision heuristics** (suggest these to the user, don't decide automatically):
- If the new session covers the **same URL path** and has **more steps** → likely a **replacement** (richer coverage)
- If the new session covers a **different URL path** or a **different entry point** → likely **new test**
- If the new session was recorded **after a bug fix** that was filed against the old session → **replacement**
- If the user's intent string is **very different** → likely **new test**
- If the existing test **has been manually edited** (hash mismatch) → warn and skip — don't offer to replace

---

## Phase 3 — Generate, replace, or skip

**Replace**: delete the old spec and hash file, generate fresh from the new session, emit to the same path.

**Add**: generate a new spec with a distinct name (based on the session intent), emit to the project's generated directory.

**Skip**: mark the session as "reviewed/skipped" in the index so it doesn't show up next time.

For each generated test, apply entity ID vs. test data classification (same rules as `/playwright-generator`).

---

## Output

```
## Sync complete

Feature: products/bulk-create-v2
  ✓ Replaced tests/generated/bulk-create.spec.ts  (was 3 weeks old)

Feature: products/new
  ✓ Added tests/generated/create-product.spec.ts  (new scenario)

Feature: homepage
  – Skipped (existing test still accurate)

Run all generated tests:
  npx playwright test {projectDir}/tests/generated/ --headed
```

---

## Guardrails

- Never replace a test that has been manually edited (hash mismatch) — warn and skip
- Never add more than one test per URL feature path without asking — redundancy defeats the purpose
- If a session has fewer than 2 clicks, skip it — too trivial to be a useful test
- If `--dry-run`, show decisions without writing anything
- The goal is a **small, well-maintained test suite** — fewer tests that reflect current behavior, not many tests that accumulate
