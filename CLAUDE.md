# CLAUDE.md — Session Recorder

Guidance for Claude Code when working in this repository.

---

## What this repo does

Chrome extension + native messaging host that records browser sessions on any website as structured JSONL events, auto-imports them to disk, and surfaces them for Claude-powered analysis.

**Primary workflow:**
1. User records a session on a web page (clicks, forms, network, screenshots)
2. On Stop, the extension sends JSONL to the native host → structured session folder on disk
3. User asks Claude to analyze the session → Claude reads events + screenshots → finds issues
4. Claude updates the recording profile to capture more signal on future sessions

**Primary audience:** Product managers, QA, and non-technical testers. Not only a developer tool.

---

## Repo structure

```
extension/          Chrome MV3 extension source
  background.js     Service worker — recording state, event buffering, native host bridge
  popup.html/js     Popup UI — start/stop, tab indicator, recent sessions
  content/
    content.js      Content script entry — composes all event handlers
    events-basic.js Click, focus, scroll, navigation, errors
    events-input.js Input-pause debounce (600ms after typing stops)
    events-form.js  Form change + submit
    state-signals.js Dom-settled, network-idle, animation signals
    network.js      fetch/XHR capture via page-world patches
    checkpoint.js   Ctrl+Shift+K manual marker
    locator.js      Stable element locators (role+name > testid > css)
    schema.js       Event ID counter + monotonicTs + causationId
  injected/
    patches.js      Page-world script (fetch/XHR interception)

native-host/        Node.js native messaging host
  session-recorder-host.js  Handles SESSION_IMPORT + LIST_SESSIONS
  install.sh        One-time setup — copies host to ~/Library/..., registers manifest

profiles/           Recording profiles (auto-detected by URL)
  example-store.json      Example profile for *.example.com (extends tailwind-generic)
  templates/
    tailwind-generic.json  Base template for any Tailwind app
    custom.json            Blank scaffold

cli/                Node CLI for session management (import, list, analyze, bundle)
rules/              YAML detection rules for pattern matching
dist/extension/     Built extension — committed to repo so users don't need Node
scripts/
  build-extension.js  esbuild bundler for content scripts
```

---

## Build

```bash
node scripts/build-extension.js    # rebuilds dist/extension/
```

`dist/` is committed. After any source change to `extension/`, rebuild and commit both the source and `dist/` together. Background.js is copied as-is; only content scripts are bundled.

---

## Session format

Sessions land at: `~/Library/Application Support/session-recorder/sessions/<profile>/<slug>/`

```
meta.json       session metadata: intent, profile, duration, eventCount, truncated
events.jsonl    one JSON object per line: { event: {...}, sessionId }
screenshots/    <id>.png keyed to event.screenshotRef (e.g. 0007.png for event id 7)
findings/       analysis outputs written by CLI or Claude
```

`meta.json` fields relevant for analysis:
- `intent` — what the user said they were testing
- `profile` — which recording profile was active
- `recording.startedAt/stoppedAt/durationMs`
- `eventCount` — total events including session-start/end
- `truncated: false` means the session ended cleanly

---

## Profile system

Profiles are JSON files in `profiles/`. They tell the extension:
- `hosts` — URL patterns to auto-detect on (matched against current tab URL)
- `extends` — parent profile to inherit from (child overrides parent fields)
- `testid` — which attributes to use for stable element IDs (`data-testid`, etc.)
- `stateSignals` — CSS selectors for error banners, success states, loading indicators
- `network` — URL patterns to capture (request/response bodies)

**Profile inheritance** is resolved at extension startup in `loadBundledProfiles()` — child fields overlay parent fields using `{ ...parent, ...child }`.

**Auto-detection** runs in `autoDetectProfileForTab()` on every tab navigation. It matches the active tab URL against each profile's `hosts` array using `hostPatternToRegex()`. Last-registered profile wins on ties.

---

## Common tasks for Claude

### Analyze a session
```
Read ~/Library/Application Support/session-recorder/sessions/<profile>/<slug>/
Check meta.json for intent and duration
Read events.jsonl — each line is an event
Look at screenshots in screenshots/ (linked via event.screenshotRef)
Focus on: clicks → network requests → network responses → errors/checkpoints
```

### Update a profile based on session analysis

1. Read the current profile at `profiles/<name>.json`
2. Look at what state signals and network patterns appeared in the session
3. Add/update `stateSignals` selectors, `network` patterns, or `testid` attributes
4. Run `node scripts/build-extension.js` to rebuild
5. Commit both `profiles/<name>.json` and `dist/`

### Add a new site profile

1. Copy `profiles/templates/custom.json` → `profiles/<product>.json`
2. Set `"extends": "tailwind-generic"` if it's a Tailwind app
3. Set `"hosts"` to the URLs this product lives on
4. Add to `profileFiles` array in `extension/background.js → loadBundledProfiles()`
5. Add to `web_accessible_resources` in `extension/manifest.json` if needed
6. Rebuild and commit

### Debug a recording issue

Key consoles to open simultaneously:
- **Popup**: right-click extension icon → Inspect popup
- **SW (background)**: `chrome://extensions` → "Service Worker" link  
- **Page**: F12 on the recording tab

Common errors:
- `Extension context invalidated` — tab was open before extension reload; refresh the tab
- `Resource::kQuotaBytes quota exceeded` — storage full; extension now has `unlimitedStorage` so this shouldn't recur
- `Native host has exited` — check `~/Library/.../native-host/host.log`; likely re-run `install.sh`
- Popup hangs on Start Recording — check SW console for `[bg] START_RECORDING:` log lines to see which step stalled

---

## MV3 service worker constraints

Chrome MV3 service workers are ephemeral — they wake on events and can be suspended between tasks. Key patterns this repo uses to work around this:

- **`broadcastToAllTabs`** is fire-and-forget (`chrome.tabs.sendMessage(...).catch(() => {})`) — never await tab responses as a hung content script would block the entire broadcast indefinitely
- **All popup → background messages** go through `sendMsg()` with a 5s `Promise.race` timeout
- **Native host import** (`autoImportViaNativeHost`) is called synchronously after `sendResponse` in STOP_RECORDING with no intermediate `await` — the gap between `sendResponse` and `connectNative` is the window where Chrome can suspend the SW
- **`unlimitedStorage`** permission is set — screenshots fill `chrome.storage.local` fast; without this the 10MB quota causes STOP_RECORDING to fail mid-write

---

## Native host

The native host runs as a subprocess launched by Chrome when the extension calls `chrome.runtime.connectNative('io.github.mugenjoka1234.session_recorder')`.

**Critical macOS constraint**: Chrome cannot spawn executables from `~/Documents`, `~/Downloads`, or `~/Desktop` due to macOS TCC sandboxing. The host is installed at `~/Library/Application Support/session-recorder/native-host/` where TCC does not apply. `install.sh` handles this.

**Messages supported:**
- `PING` → `PONG` (keep-alive check)
- `SESSION_IMPORT { sessionId, jsonl, profile }` → `IMPORTED { sessionDir }` or `ERROR`
- `LIST_SESSIONS { limit }` → `SESSIONS_LIST { sessions[] }` (reads meta.json from disk)

After a successful import, `background.js` calls `clearBufferedEvents(sessionId)` to free `chrome.storage.local`.

---

## What NOT to do

- Don't store sensitive user data in session JSONL — the extension skips `type="password"` inputs and `autocomplete` OTP fields by design
- Don't add `await` inside `broadcastToAllTabs` per-tab loop — it will hang if any tab's content script is unresponsive
- Don't call `connectNative()` from inside an open Chrome message handler — Chrome silently blocks it; always call after `sendResponse`
- Don't rebuild without committing `dist/` — non-technical users load from `dist/` directly
