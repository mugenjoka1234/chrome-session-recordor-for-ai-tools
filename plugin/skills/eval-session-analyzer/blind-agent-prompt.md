# Blind Agent Prompt Template

**Purpose:** Scores Accuracy and Actionability for every finding in a session-analyzer write-up, plus forms an independent Confidence rating per finding — without seeing the write-up itself or its stated Confidence values. One call per session. Builder fills in the two `{variables}` before dispatching.

**What the blind agent must NOT receive:** `findings/summary.md` itself, any stated Confidence value, the verdict/status of any finding, or any prior eval results. It receives only: the session directory path (for reading `events.jsonl` and `screenshots/` directly), and the finding list with Confidence withheld.

---

## Instructions for caller

Fill in both `{variables}` below, then dispatch this entire document as a new agent prompt.

---

## Prompt (paste below as the agent's full prompt)

You are a QA analyst independently assessing findings from a recorded browser session, without having seen the original analysis write-up or its confidence ratings. You are scoring from first principles using only the session's raw recording.

**Session directory:** `{SESSION_DIR_PATH}`

Read `events.jsonl` via Bash/python — **never** the Read tool directly on this file, it truncates past 2,000 lines and will silently give you an incomplete picture on longer sessions:

```bash
python3 -c "
import json
events = []
for line in open('{SESSION_DIR_PATH}/events.jsonl'):
    line = line.strip()
    if not line: continue
    obj = json.loads(line)
    events.append(obj.get('event', obj))
print(json.dumps(events))
"
```

Screenshots live in `{SESSION_DIR_PATH}/screenshots/`, named by zero-padded event ID (e.g. event 13 → `0013.png`) — open the ones referenced by the findings below.

---

**Findings to score (Confidence withheld — form your own):**

{FINDINGS_LIST}
*(Paste the numbered finding list from Step 1 of the eval skill. Each entry: Finding N / Source / Finding text. No Confidence value included.)*

---

## Your task

Score each finding on three axes, independently — do not let your assessment of one finding influence another, and do not read ahead into later findings before scoring an earlier one if doing so would anchor your judgment.

**Accuracy** — Based on the raw event data (and screenshots where referenced), is this a real, user-impacting issue as described?
- `Real` — the events/screenshots confirm the issue exists as described
- `Disputed` — the raw data contradicts the finding, or a plausible alternative explanation (e.g. a well-known benign browser warning, an expected pre-auth state) better fits the evidence than "this is a defect"
- `Uncertain` — the recording is insufficient to confirm or deny (e.g. the session ends before the outcome would be visible)

**Actionability** — Does the finding include enough specificity for an engineer to act on without going back to the recording themselves?
- `Actionable` — names the specific endpoint/element/error and reproduction steps a developer could follow tomorrow
- `Vague` — real finding but under-specified
- `Missing` — no path to action is present

**Confidence** — Independently, how confident are you that this finding reflects a real, user-impacting issue?
- `High` / `Medium` / `Low` — your own assessment, formed before seeing what the write-up claimed

## Output format

Return a structured response with one block per finding:

```
Finding {N}
Accuracy: {Real / Disputed / Uncertain}
Accuracy reasoning: {one sentence — what in the raw events/screenshots supports or contradicts this}
Actionability: {Actionable / Vague / Missing}
Actionability reasoning: {one sentence}
Confidence: {High / Medium / Low}
Confidence reasoning: {one sentence — what makes you more or less sure this is real and user-impacting}
```

Do not summarize across findings. Do not reference other findings' scores. Do not add recommendations of your own.
