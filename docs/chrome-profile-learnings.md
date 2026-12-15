# Chrome Profile & Debug Mode — Learnings Reference

This document captures everything discovered while setting up Chrome in remote-debug mode with a real authenticated profile alongside agent-browser. Written for agents and engineers who need to implement or troubleshoot this setup without rediscovering the same constraints.

---

## The goal

Run Chrome with:
1. A real authenticated session (cookies from an existing Chrome profile)
2. Remote debug port open (`--remote-debugging-port=9222`) so agent-browser can connect via CDP
3. Session Recorder extension loaded
4. Personal Chrome session running simultaneously, unaffected

---

## Key constraints (learn these first)

### 1. Chrome blocks remote debugging on the default user-data-dir

```
DevTools remote debugging requires a non-default data directory. Specify this using --user-data-dir.
```

Chrome refuses `--remote-debugging-port` when `--user-data-dir` equals the default path (`~/Library/Application Support/Google/Chrome`). You must use a different path. This is a deliberate security measure to prevent scripts from attaching to the user's main browser session.

**Fix:** Use a custom `--user-data-dir` with a copy of the profile.

---

### 2. macOS Keychain encrypts Chrome cookies — only the same binary can decrypt them

Chrome on macOS encrypts cookie values using a key stored in the macOS Keychain under the entry `Chrome Safe Storage`. This key is bound to the Chrome application binary, not to a specific profile or user-data-dir.

**Consequence:** If you copy a Chrome profile's `Cookies` file and open it with a **different** binary (e.g., agent-browser's bundled Chromium, which uses `Chromium Safe Storage`), the auth cookies are unreadable — Chrome silently fails to decrypt them and treats the user as unauthenticated.

**What works:**
- System Chrome binary + any user-data-dir (including a copy) → cookies decrypt ✓
- agent-browser's Chromium + its own fresh profile → cookies decrypt ✓
- agent-browser's Chromium + Chrome's profile copy → cookies **do not** decrypt ✗

**Fix:** Always use `--executable-path "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"` when you need auth state from a Chrome profile.

---

### 3. Native messaging host manifests — the non-default user-data-dir problem

Chrome's standard native messaging host lookup on macOS checks:
- System-wide: `/Library/Google/Chrome/NativeMessagingHosts/`
- User-level: `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/`

However, when Chrome runs with a non-default `--user-data-dir`, it **also** checks:
- `{user-data-dir}/NativeMessagingHosts/`

And in practice (observed on Chrome 148), the non-default user-data-dir lookup can shadow or replace the standard lookup, causing "Specified native messaging host not found" even when the manifest exists at the standard path.

**Fix:** Always copy the manifest into `{user-data-dir}/NativeMessagingHosts/` as well. `srec install-native-host` does this for all known locations including `~/.session-recorder/chrome-debug/NativeMessagingHosts/`.

---

### 4. Two Chrome processes can run simultaneously with different user-data-dirs

Chrome is normally a single instance — launching it while it's already running just opens a new window in the existing process. The way to get two truly separate Chrome instances is to give each a different `--user-data-dir`. Each process is isolated: separate cookies, extensions, DevTools port, history.

```bash
# Your personal Chrome (already running, default user-data-dir, no debug port)
# Leave it alone — it holds ~/Library/Application Support/Google/Chrome

# Debug Chrome (separate process, different user-data-dir, debug port open)
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --user-data-dir=~/.session-recorder/chrome-debug \
  --remote-debugging-port=9222 \
  --load-extension=/path/to/dist/extension \
  --no-first-run \
  "https://your-target-url" &
```

No need to close the personal Chrome.

---

### 5. The `open -a "Google Chrome"` command is useless for this

On macOS, `open -a "Google Chrome" --args --remote-debugging-port=9222` **does not work** when Chrome is already running — it just opens a new window in the existing process and ignores all flags. The only reliable way to pass flags is to invoke the binary directly:

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --your-flags &
```

---

### 6. Enterprise Chrome policies block `--load-extension` in managed profiles

Example (and most enterprise environments) manage Chrome via `ExtensionInstallBlocklist` and disable Developer mode. In a managed Chrome profile, `--load-extension` is silently ignored — extensions don't appear in `chrome://extensions`.

**Why Playwright bypasses this:** Playwright's `launchPersistentContext` launches its own Chrome subprocess with a fresh profile that has no enterprise policies applied. This is why our Playwright-based tests could load the extension while direct Chrome invocations on a managed profile could not.

**For the debug profile setup:** Using a fresh `--user-data-dir` (like `~/.session-recorder/chrome-debug`) also creates a profile with no enterprise policies, so `--load-extension` works correctly.

---

### 7. agent-browser's `--profile` flag uses its own Chromium, not system Chrome

```bash
agent-browser --profile "Profile 1" open https://...
```

This instructs agent-browser to copy `~/Library/Application Support/Google/Chrome/Profile 1` to a temp directory and launch **agent-browser's bundled Chromium** with it. The Chromium binary cannot decrypt Chrome's Keychain-encrypted cookies (see constraint #2 above), so authenticated sessions fail.

**What it does work for:** Profile data that isn't Keychain-encrypted — `Local Storage`, `Session Storage`, site preferences, bookmarks. This is why `businessId` and `storeId` resolved correctly (from `Local Storage`) even though the SSO session didn't.

**Fix:** Use the system Chrome binary explicitly:
```bash
agent-browser \
  --executable-path "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --profile "Profile 1" \
  open https://...
```
Or use the persistent fixed debug profile with system Chrome directly.

---

### 8. The persistent fixed debug profile — preferred approach

Rather than letting agent-browser create a random temp profile on every launch, use a fixed path that:
- Persists between sessions (no re-copying every time)
- Has the NMH manifest pre-registered (no runtime surprise)
- Has a predictable path for documentation and scripts

```bash
~/.session-recorder/chrome-debug/
  Default/
    Cookies               ← copied from Profile 1 at setup time
    Local Storage/
    Session Storage/
    Extensions/
    Preferences
    Secure Preferences
  NativeMessagingHosts/
    io.github.mugenjoka1234.session_recorder.json  ← registered by install-native-host
```

**Refresh auth when sessions expire:**
```bash
PROFILE_SRC=~/Library/Application\ Support/Google/Chrome/Profile\ 1
cp "$PROFILE_SRC/Cookies"           ~/.session-recorder/chrome-debug/Default/
cp -r "$PROFILE_SRC/Local Storage"  ~/.session-recorder/chrome-debug/Default/
```

SSO session tokens are typically valid for 4–8 hours. Profile preferences and extensions don't need to be re-copied.

---

### 9. Chrome profile directory structure

Chrome's user data directory on macOS:
```
~/Library/Application Support/Google/Chrome/
  Local State              ← cross-profile settings, account info
  Default/                 ← default profile
  Profile 1/               ← additional profile (e.g., work)
  Profile 2/               ← another profile
  NativeMessagingHosts/    ← system-level NMH manifests (user scope)
```

Within each profile directory, auth-critical files:
| File/Dir | Contains | Size (typical) |
|---|---|---|
| `Cookies` | HTTP cookies (Keychain-encrypted values) | ~500KB |
| `Local Storage/` | JS localStorage (plaintext LevelDB) | ~5MB |
| `Session Storage/` | JS sessionStorage | ~500KB |
| `Extensions/` | Installed extension files | ~13MB |
| `Preferences` | Extension settings, enabled state | ~130KB |
| `Secure Preferences` | Signed copy of Preferences | ~40KB |

Non-essential (don't copy — wastes space and causes issues):
- `Cache/`, `Code Cache/`, `GPUCache/` — browser cache
- `History`, `Visited Links` — browsing history
- `Web Data` — autofill (not needed for auth)
- Total profile: ~1.2GB — only ~20MB is auth-relevant

---

### 10. `agent-browser state save` — the cleanest auth solution long-term

After completing a login in any agent-browser session, save the decrypted session state:

```bash
agent-browser state save ./state/auth-<hostname>.json
```

Future sessions load it with no login required:
```bash
agent-browser --state ./state/auth-<hostname>.json open https://...
```

This is better than profile copying because:
- Cookies are stored decrypted (JSON) — no Keychain dependency
- Works with any browser binary, any user-data-dir
- Granular per-domain (can have separate state files for dev/prod)

**Limitation:** State files capture a moment in time. They need refreshing when SSO tokens expire, same as profile copies.

---

### 11. `session-recorder debug` — injecting saved auth over CDP (preferred)

"Save Auth State" in the popup writes decrypted Playwright-format `storageState` to `auth-states/<host>.json`. `session-recorder debug <host|url>` loads it into a running debug Chrome via CDP (`Storage.setCookies` + `localStorage`), launching one if needed. This avoids the Keychain problem (#2) and the profile-copy refresh (#8) entirely, and works on whatever port the debug Chrome is on.

Verified: Example Builder (`builder.example.com`) loaded logged in with fresh auth. Observed: a ~24h-old save for `shop.test.example.com` landed on SSO sign-in — session cookies have no expiry date, so staleness is only detectable by file age (the command warns past 8h).

Observed: a personal Chrome (no debug flags) was listening on 9222 but returned nothing for `/json/version`, so discovery skipped it and launched/reused a debug Chrome on 9223. Cause not investigated.

---

## Quick reference — which approach for which goal

| Goal | Approach |
|---|---|
| Logged-in debug Chrome for an agent in any repo | Popup **Save Auth State** → **Copy for agent** → `session-recorder debug <url>` |
| Quick debug session, auth from existing Chrome profile | Fixed debug profile + system Chrome binary |
| Fully automated, repeatable (CI/CD) | `agent-browser state save` after first login |
| Fresh environment, no existing auth | agent-browser default + log in manually once, then state save |
| Personal Chrome running, don't want to close it | Fixed debug profile (different user-data-dir — no conflict) |
| Load a Chrome extension alongside auth | `--load-extension` works with any non-managed user-data-dir |
| Enterprise managed Chrome (Example) | Cannot use `--load-extension` in the managed profile; use custom user-data-dir instead |
