# Session Recorder

Chrome extension that records browser sessions as structured events — clicks, forms, network calls, screenshots, keyboard interactions — and auto-imports them to disk. Comes with a Claude Code plugin that gives you three AI-powered skills to analyze sessions, generate Playwright tests, and manage your test suite.

**Works on any website.** No domain restrictions.

> **Visual overview**: [`docs/architecture.html`](docs/architecture.html) — architecture diagram and workflow reference.  
> **Why it exists**: [`docs/why.html`](docs/why.html) — how it compares to screen recording, DevTools, and manual bug reports; workflow before/after for each role.

---


## Prerequisites

- **Node.js 18+** — required for the native host (step 3). Download from [nodejs.org](https://nodejs.org) → click "LTS". Run `node --version` in Terminal to confirm it's installed.
- **Claude Code** — installed and authenticated. Get it at [claude.ai/code](https://claude.ai/code). "Restart Claude Code" means quit and reopen the Claude Code desktop app.
- **Chrome** — any recent version
- **Git** — to clone the repo. On macOS, run `git --version` in Terminal; if not installed, macOS will prompt you to install it.
- **macOS** — the native host and plugin are macOS only for now
- **agent-browser** *(optional — only needed for [Workflow 4](#workflow-4--agent-driven-recording-hybrid-capture))*

  ```bash
  npm install -g agent-browser
  agent-browser install   # downloads the Chromium binary
  ```

  Enables AI agents to drive Chrome while the extension records, with CDP accessibility snapshots auto-attached after each navigation. See [`docs/chrome-profile-learnings.md`](docs/chrome-profile-learnings.md) for Chrome launch setup details.

---

## Install (5 minutes)

### 1 — Clone the repo

Open **Terminal** (press `Cmd+Space`, type "Terminal", press Enter), then run:

```bash
git clone https://github.com/mugenjoka1234/chrome-session-recordor-for-ai-tools.git
cd chrome-session-recordor-for-ai-tools
```

> **SSH alternative** (if you have a GitHub SSH key configured):
> `git clone git@github.com:mugenjoka1234/chrome-session-recordor-for-ai-tools.git`

The `dist/extension` folder is pre-built — **no build step required** to install the extension. Node.js is needed for step 3 (native host) but not here.

---

### 2 — Load the Chrome extension

1. Open Chrome and go to **`chrome://extensions`** (paste into the address bar)
2. Turn on **Developer mode** — toggle in the **top-right corner** of that page
3. Click **"Load unpacked"** (appears after enabling Developer mode)
4. In the file picker, navigate to the cloned folder and select the **`dist/extension`** subfolder
5. Pin it: click the 🧩 puzzle icon in the Chrome toolbar → find **"Session Recorder"** → click the pin

The Session Recorder icon (📹) will appear in your Chrome toolbar.

---

### 3 — Run the install script

One script sets up everything else:

```bash
bash native-host/install.sh
```

This does three things:

| What | Where it goes | What it enables |
|---|---|---|
| Native messaging host | `~/Library/Application Support/session-recorder/native-host/` | Sessions auto-save to disk when you stop recording |
| Claude Code plugin | `~/.claude/skills/session-recorder/` | Three skills in every Claude Code session |
| CLI path registration | `~/Library/Application Support/session-recorder/cli-path` | Skills find the bundler regardless of clone location |

**After running install.sh, restart Claude Code once** so it picks up the new plugin.

You'll see:
```
✓ Native messaging host installed
✓ Claude Code plugin installed
✓ CLI path stored

Skills available after restarting Claude Code:
  /session-analyzer      — analyze a session, file GitHub issues, create bundle
  /playwright-generator  — generate a Playwright test from a session
  /playwright-sync       — sync new sessions into a project's test suite
```

---

## Your first recording (3 steps)

1. Click the Session Recorder icon in Chrome → **Start Recording** → do something on any page → **Stop**
2. Open Claude Code in any project → type `/session-analyzer` → press Enter
3. Claude will identify what happened, surface any errors or friction, and offer to file a GitHub issue

That's it. No configuration needed for your first session.

---

## Workflows

Three ways to use Session Recorder depending on your role and goal.

---

### Workflow 1 — Prototype & Fix
**Who:** PM or developer iterating locally  
**Auth state needed:** No · **Playwright test needed:** No

1. Open your local prototype in Chrome (localhost, any port)
2. **Start Recording** → do the flow → **Stop** — auto-imports in seconds
3. Run `/session-analyzer` in Claude Code — Claude identifies what broke and why
4. Ask Claude to fix it — it has the full evidence, edit code and re-record to verify

---

### Workflow 2 — Record, Fix, Ship
**Who:** Developer with code access  
**Auth state needed:** Only if making a Playwright regression test (optional)

1. Record the broken behaviour on dev or staging
2. Run `/session-analyzer` — gets exact errors, HTTP failures, element selectors
3. Fix the code — Claude implements the fix with full session context
4. *(Optional)* Save Auth State → run `/playwright-generator` for a regression `.spec.ts`
5. Push a PR — the session becomes evidence in the description

---

### Workflow 3 — Production Bug Report
**Who:** PM or tester on a live environment  
**Auth state needed:** Only if you want a local Playwright test later (optional)

1. *(Optional)* Click **"Save Auth State"** in the popup if you want a Playwright test later
2. **Start Recording** → reproduce the bug → press **`Ctrl+Shift+K`** to mark the exact moment → **Stop**
3. Run `/session-analyzer` — produces `findings/summary.md`, `bundle.html` Gist, and a GitHub issue draft
4. File the issue and share the Gist link with engineering
5. *(Optional)* Run `/playwright-generator` to create a test that verifies the fix when engineering ships

---

### Workflow 4 — Agent-Driven Recording (Hybrid Capture)
**Who:** AI engineer or agent running automated flows  
**Requires:** agent-browser installed · `srec serve` running  
**Traditional workflows unaffected** — this is purely additive

Every event in the session gets tagged `source: "agent"` so you can distinguish AI actions from human ones. After each navigation, a CDP accessibility snapshot is automatically attached as a `cdp-enrichment` event, giving you the exact page state the agent saw.

#### One-time setup

```bash
# 1. Create the persistent debug profile (copies auth cookies from your work Chrome profile)
PROFILE_SRC=~/Library/Application\ Support/Google/Chrome/Profile\ 1
mkdir -p ~/.session-recorder/chrome-debug/Default
cp "$PROFILE_SRC/Cookies"           ~/.session-recorder/chrome-debug/Default/
cp -r "$PROFILE_SRC/Local Storage"  ~/.session-recorder/chrome-debug/Default/
cp -r "$PROFILE_SRC/Extensions"     ~/.session-recorder/chrome-debug/Default/
cp "$PROFILE_SRC/Preferences"       ~/.session-recorder/chrome-debug/Default/

# 2. Register the native host in the debug profile (done once; srec serve keeps it fresh)
node cli/index.js install-native-host
```

#### Every session

```bash
# Terminal 1 — start the source-flip bridge
node cli/index.js serve

# Terminal 2 — launch debug Chrome (safe while personal Chrome is running)
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --user-data-dir=~/.session-recorder/chrome-debug \
  --remote-debugging-port=9222 \
  --load-extension=/path/to/dist/extension \
  --no-first-run \
  "https://your-target-url" &

# Tag all events as agent-sourced
node cli/index.js source agent
```

Then use the extension popup's **Start Recording** button normally. agent-browser can navigate and interact with the page; all events appear in the session tagged `source: "agent"` with CDP snapshots attached.

> **Note:** The debug Chrome uses a copy of your profile's auth cookies, taken at setup time. If your SSO session expires, re-run the setup copy commands above. Prefer Workflow 5 below, which replaces the manual copy. See [`docs/chrome-profile-learnings.md`](docs/chrome-profile-learnings.md) for why the copy is fragile and all the edge cases encountered.

---

### Workflow 5 — Logged-in debug Chrome for any agent session
**Who:** anyone using Claude Code (or another CLI agent) in *any* repo who needs a logged-in, debuggable Chrome
**Requires:** native host installed (`install.sh`) · system Google Chrome

1. In your normal Chrome, log in to the site and click **🔑 Save Auth State** in the Session Recorder popup.
2. Click **📋 Copy for agent** and paste the text into any agent session, in any repo.
3. The agent runs `session-recorder debug <url>`, which:
   - finds an already-running debug Chrome on **any port** (explicit `--port`, then the `~/.session-recorder/chrome-debug` profile, then any Chrome started with `--remote-debugging-port`), or launches one;
   - injects the saved cookies + localStorage over CDP, then opens the site logged in;
   - prints `CDP: http://localhost:<port>` — attach agent-browser (`--cdp <port>`), Playwright `connectOverCDP`, or the chrome-devtools MCP.

```bash
node "$(cat "$HOME/Library/Application Support/session-recorder/cli-path")" debug shop.test.example.com
```

- **Auth goes stale.** Session cookies carry no expiry, so the command warns when the saved file is over 8h old. If you land on a sign-in page, click Save Auth State again and re-run.
- **Won't clobber other logins.** If the browser it finds isn't the `chrome-debug` profile, it stops (exit 2) unless you pass `--force` or an explicit `--port`.
- **Personal Chrome can't be attached** — it has no debug port. The command uses the separate debug profile instead.
- **Exit codes** (the copied snippet explains these to the agent): `0` logged in · `1` no/expired auth or an error · `2` a non-session-recorder debug Chrome was found (needs `--force`) · `3` the page redirected to another host after injection (usually SSO sign-in → click Save Auth State again). The command prints `Landed: <url> — "<title>"` so the agent can see where it ended up without writing its own CDP script. Same-host public pages can't be told apart from signed-in ones.
- **Save is confirmed on disk.** The popup only shows ✓ and the Copy button after the native host confirms the file was written. If you see "the save to disk wasn't confirmed", save again; if it persists, re-run `native-host/install.sh`. (After pulling this change, re-run it once anyway — the installed host is a copy, and the new host version is what lets the snippet carry a literal CLI path.)

#### Running it in Claude Code auto mode

Auto mode's classifier may block two separate things: running the command, and the agent's own attach step (a hand-written Playwright/CDP script to `localhost:<port>` is the usual casualty). The snippet avoids both triggers where it can: a literal command path (no `$(cat …)`), "run unmodified", and attach via the fixed `agent-browser --cdp <port>` command instead of ad-hoc scripts. It cannot override the classifier. For hands-free use, pre-approve the exact commands in `~/.claude/settings.json` — narrow `Bash` allow rules stay in effect in auto mode, broad interpreter rules (`Bash(node *)`) do not:

```json
{
  "permissions": {
    "allow": [
      "Bash(node /ABSOLUTE/PATH/TO/session-recorder/cli/index.js debug *)",
      "Bash(agent-browser --cdp *)"
    ]
  }
}
```

The second rule lets the agent drive whatever browser is on that local port — only add it if you're comfortable with that. If a step is still denied, the snippet tells the agent to stop and hand you the command to run with `!`. Check `/permissions` → **Recently denied** to see exactly what was blocked.

---

## The three Claude Code skills

After installing and restarting Claude Code, these skills are available in **any project**:

---

### `/session-analyzer` — Analyze a session and file issues

```
/session-analyzer
/session-analyzer 2026-05-28T13-31   ← specific session slug
```

**What it does:**
1. Reads primary events (clicks, errors, network) for initial analysis
2. Digs into detail events (keyboard nav, Tab sequences, paste) when it spots suspicious patterns — iterates until no new signals
3. Builds `bundle.html` — self-contained replay with all screenshots embedded and click-to-zoom
4. Uploads bundle as a GitHub Gist (one link, full visual evidence for engineering)
5. Writes `findings/summary.md` into the session folder
6. Optionally files issues — **GitHub** (via `gh issue create`) or **Jira** (via Atlassian MCP if configured). For Jira: provide a project key or a sample ticket key and the skill inherits the project, issue type, and custom field structure automatically.

> **No auth state required** for this skill.

---

### `/playwright-generator` — Generate a Playwright test from a session

```
/playwright-generator
/playwright-generator 2026-05-28T13-31
```

**What it does:**
1. Recovers all input values from events AND network payloads (handles no-blur submits)
2. Classifies every input as an **entity ID** (same each run, declared as a constant) or **test data** (generated fresh with timestamp suffix)
3. Checks auth state cookie expiry — warns if expiring within 1 hour
4. Asks you to confirm the classification before writing
5. Generates a `.spec.ts` with `test.use({ storageState })`, `page.goto()`, and `waitForResponse` on saves

> **Requires auth state** (`Save Auth State` in the popup) to replay authenticated sessions.

---

### `/playwright-sync` — Keep a project's test suite current

```
/playwright-sync
/playwright-sync /path/to/project
```

**What it does:**
1. Groups recorded sessions by feature URL
2. For each group, compares against existing tests — asks: new scenario, or replace the outdated test?
3. Never blindly accumulates tests — goal is a small, well-maintained suite

> **No auth state required** for this skill.

---

## Auth state — what it is and when you need it

Auth state is a **one-time click** in the extension popup. It is separate from session recording — recording happens without it. You only need it if you want to run Playwright tests locally against authenticated pages.

```
~/Library/Application Support/session-recorder/auth-states/
  <hostname>.json   ← cookies (incl. HttpOnly) + localStorage
```

| Action | Auth state needed? |
|---|---|
| Record a session | No |
| `/session-analyzer` | No |
| `/playwright-sync` | No |
| `/playwright-generator` | **Yes** — for authenticated pages |
| Running generated `.spec.ts` tests | **Yes** — must not be expired |

---

## What gets captured

Every event has a `tier` field — `primary` (shown in initial analysis) or `detail` (available for deep-dive):

| Event | Tier | When |
|---|---|---|
| `click` | primary | Any click — role, name, selector, screenshot |
| `change` | primary | Input value on blur (passwords skipped) |
| `submit` | primary | Form submission |
| `navigation` | primary | URL changes |
| `network-response` | primary | All responses — URL, status, duration, body |
| `js-error` / `console-error` | primary | Unhandled exceptions |
| `keyboard-escape` | primary | Escape key (dismissal/frustration signal) |
| `keyboard-shortcut` | primary/detail | Ctrl/Cmd + key (save/undo = primary; copy/paste = detail) |
| `input-pause` | detail | 600ms after typing stops — timing only |
| `keyboard-nav` | detail | Tab, Arrow, Enter, Backspace, all nav keys |
| `focus` / `dom-settled` | detail | Focus changes, DOM settle signals |
| `scroll` | detail | Scroll events |
| `session-start/end` | primary | Bookends with intent, duration, browser info |

Screenshots are captured on every click, checkpoint, large scroll, and keyboard-escape. Stored in `screenshots/` keyed to event ID.

---

## Session folder structure

```
~/Library/Application Support/session-recorder/sessions/
  <profile>/
    <session-slug>/
      meta.json        ← intent, duration, event count, profile
      events.jsonl     ← all events with tier field, screenshots as refs
      screenshots/     ← 0001.png keyed to event.id
      bundle.html      ← self-contained replay (created by /session-analyzer)
      findings/
        summary.md     ← Claude's analysis
```

---

## Profiles

Profiles improve recording quality for known surfaces — they auto-detect by URL. **Recording works on any site regardless of whether a profile matches.**

| Profile | Auto-detected for |
|---|---|
| `profiles/example-store.json` | `*.example.com` (example; inherits tailwind-generic) |
| `profiles/templates/tailwind-generic.json` | Any Tailwind CSS app |

Add a profile for a new surface by copying `profiles/templates/custom.json` and setting `hosts`.

---

## Privacy and safety

Session Recorder captures what happens in the tab you record: clicks, form
interactions, network requests and responses, screenshots, and — only when you
explicitly use **Save Auth State** — cookies for replay. Treat every recording
and auth-state file as sensitive:

- Record only on sites and accounts you are authorized to test.
- Review a session before sharing it or filing an issue from it; bundles and
  findings can contain URLs, identifiers, and page content from the recording.
- Never commit session folders or auth-state files to git (the included
  `.gitignore` already excludes the default locations).
- Profiles redact known sensitive fields and query params, but redaction is a
  safety net, not a guarantee — check before you share.

Recordings stay on your machine by default: the extension buffers events
locally and the native host writes session folders to your OS app-data path.
Nothing is uploaded unless you share a bundle or file an issue yourself.

---

## Troubleshooting

**`/session-analyzer` skill not found after install**
Restart Claude Code — plugins load at session start, not mid-session.

**"Save Auth State" shows 0 cookies**
Remove and re-add the extension at `chrome://extensions` (re-grants the `cookies` permission) then try again.

**Sessions not auto-importing**
Check `~/Library/Application Support/session-recorder/native-host/host.log`. If empty, re-run `bash native-host/install.sh`.

**Folder name missing in popup after recording (debug Chrome only)**
The native messaging host manifest wasn't found in the debug profile's `NativeMessagingHosts/` directory. Run `node cli/index.js install-native-host` — this writes the manifest to all Chrome/Chromium locations including `~/.session-recorder/chrome-debug/`. `srec serve` also runs this automatically on startup.

**`connectNative` returns "host not found" in agent-browser Chrome**
agent-browser creates a temporary profile at `/tmp/...` with an empty `NativeMessagingHosts/` folder that shadows the standard Chrome lookup. Running `srec serve` fixes this automatically by re-registering in all locations including the fixed debug profile. Always use `--user-data-dir=~/.session-recorder/chrome-debug` (the persistent path) rather than agent-browser's default temp profile.

**CDP enrichment events not appearing after navigation**
Verify agent-browser is running (`agent-browser get url` should respond). The native host must respond within 6 seconds — if `host.log` shows `CDP_SNAPSHOT` received but no result, agent-browser may not be connected to a live page.

**Popup shows "No profile" warning**
Recording still works — profiles are enhancements, not gatekeepers.

**No network events in incognito windows**
Chrome MV3 `world: "MAIN"` content scripts can silently fail to inject in incognito even when "Allow in Incognito" is enabled. Clicks, navigations, and form events still capture (they run in the ISOLATED world), but `fetch`/`XHR` patches never install so all network events are missing. Verify: open DevTools in the incognito tab and run `window.fetch.name` — it should say `"patchedFetch"`. If it returns `"fetch"` or `""`, the patches aren't active. **Always record in a regular Chrome window.** Incognito recording is not supported.

**Extension context invalidated in tabs**
Appears after reloading the extension. Refresh the affected tab (Cmd+R).

**After editing source files (developers only)**
```bash
node scripts/build-extension.js
# then reload at chrome://extensions
# re-run install.sh if you changed native-host/ or plugin/
```

---

## Architecture

See [`docs/architecture.html`](docs/architecture.html) for the full interactive diagram.

```
Chrome Extension          Native Host (Node.js)       Claude Code Plugin
─────────────────────     ─────────────────────────   ────────────────────────────
Records any website       Receives JSONL on Stop       /session-analyzer
Single-tab by default     Writes session folder        /playwright-generator
Auto-detects profile      Serves LIST_SESSIONS         /playwright-sync
Captures all event tiers  Handles SESSION_IMPORT       Available in any project
Screenshots on actions
```
