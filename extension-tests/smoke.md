# Extension smoke test checklist

## Setup
1. `npm run build`
2. chrome://extensions → Developer mode → Load unpacked → `~/Documents/GitHub/session-recorder/dist/extension/`
3. Click extension icon → Import tailwind-generic.json (or example-store.json)

## Recording flow
- [ ] Open http://localhost:* or any test page
- [ ] Click extension icon; enter intent "Smoke test"; click Start
- [ ] Perform actions:
  - [ ] Click a button
  - [ ] Fill and blur a text input
  - [ ] Scroll the page vertically and horizontally
  - [ ] Navigate via a link
  - [ ] Trigger a fetch or XHR (e.g. click Save)
  - [ ] Press Ctrl+Shift+K → label "bug" → note "smoke"
- [ ] Click Stop
- [ ] Click Export Session (.jsonl)

## Verify
```
node scripts/smoke-test.js ~/Downloads/session-*.jsonl
```

Expected:
- `Errors: 0`
- Event types seen include at minimum: `session-start`, `session-end`, `click`, `change`, `scroll`, `navigation`, `network-request`, `network-response`, `dom-content-loaded`, `checkpoint`

## Sanity checks
- [ ] Every event has `schemaVersion: "1.0"`
- [ ] IDs are monotonic
- [ ] `click` events include `target.role`, `target.name`, `target.stabilityScore`
- [ ] `network-request` and `network-response` share matching `requestId`
- [ ] `checkpoint` event has `timestamp`, `label`, `note`, `source: "hotkey"`
- [ ] `session-start.producer` has `extensionVersion`, `schemaVersion`, `userAgent`
- [ ] `session-end.maxIdSeen` matches the last event id
- [ ] No password-input values appear in any `change` event
