// Background service worker — manages global recording state and buffers events
// to chrome.storage.local (no server required — works on any environment).
//
// Recording state is stored in chrome.storage.session so it survives page reloads.
// Events are buffered in chrome.storage.local under key "events_{sessionId}".
// The popup's Export button reads the buffer and downloads it as JSONL.

// Per-tab screenshot throttle: minimum 500ms between screenshots
const lastScreenshotAt = {};

// Current recording source — flipped by SOURCE_CHANGE messages from `srec serve`.
// Injected into every captured event via content.js; background tracks it to include
// in GET_RECORDING_STATE so new content scripts initialize with the correct value.
let currentSource = 'human';

// URL patterns for tabs we broadcast START/STOP to. Recording works on
// any site; profiles (below) only improve capture quality per surface.
const RECORDING_MATCHES = [
  "http://localhost:*/*",
  "http://127.0.0.1/*",
  "https://*/*",
];

// ── Profile helpers ───────────────────────────────────────────────────────────

async function getActiveProfile() {
  const { activeProfileName, profiles } = await chrome.storage.local.get(['activeProfileName', 'profiles']);
  if (!activeProfileName) return null;
  return profiles?.[activeProfileName] ?? null;
}

async function setActiveProfile(name, profileJson) {
  const { profiles = {} } = await chrome.storage.local.get(['profiles']);
  profiles[name] = profileJson;
  await chrome.storage.local.set({ activeProfileName: name, profiles });
}

// ── Auto-profile detection ────────────────────────────────────────────────────

/** Converts a manifest URL pattern like "https://*.example.com/*" to a RegExp. */
function hostPatternToRegex(pattern) {
  const escaped = pattern
    .replace(/[.*+^${}()|[\]\\]/g, '\\$&')  // escape regex special chars, including *
    .replace(/\\\*/g, '.*');                   // un-escape * → .*
  return new RegExp('^' + escaped);
}

/** Loads all profiles bundled with the extension and stores them. */
async function loadBundledProfiles() {
  // Load parents (templates) first so extends resolution works
  const profileFiles = [
    'templates/tailwind-generic',
    'templates/custom',
    'example-store',
  ];
  const raw = {};
  for (const name of profileFiles) {
    try {
      const url = chrome.runtime.getURL(`profiles/${name}.json`);
      const resp = await fetch(url);
      if (!resp.ok) continue;
      const profile = await resp.json();
      if (profile.name) raw[profile.name] = profile;
    } catch {}
  }

  // Resolve 'extends' — merge parent fields into child so child gets all keys
  // e.g. example-store extends tailwind-generic → gets testid, stateSignals, network, etc.
  const profiles = {};
  for (const [name, profile] of Object.entries(raw)) {
    if (profile.extends && raw[profile.extends]) {
      const parent = raw[profile.extends];
      // Start with all parent fields, then overlay child (child wins on conflict)
      profiles[name] = { ...parent, ...profile };
    } else {
      profiles[name] = profile;
    }
  }

  const existing = (await chrome.storage.local.get(['profiles'])).profiles || {};
  const merged = { ...profiles, ...existing };
  await chrome.storage.local.set({ profiles: merged });
  return merged;
}

/** Finds the best matching profile for a given URL. Last-loaded profile wins (most specific). */
function matchProfileForUrl(url, profiles) {
  if (!url || !profiles) return null;
  // Reverse so later-registered profiles (more specific) take priority over templates
  for (const profile of Object.values(profiles).reverse()) {
    const hosts = profile.hosts || [];
    for (const pattern of hosts) {
      try {
        if (hostPatternToRegex(pattern).test(url)) return profile;
      } catch {}
    }
  }
  return null;
}

/** Checks the active tab and auto-switches profile if a match is found. */
async function autoDetectProfileForTab(tabId, url) {
  if (!url || url.startsWith('chrome://') || url.startsWith('chrome-extension://')) return;

  const { profiles = {}, activeProfileName, autoDetectedFor } = await chrome.storage.local.get([
    'profiles', 'activeProfileName', 'autoDetectedFor'
  ]);

  // Skip if user manually set a profile for this exact URL recently
  if (autoDetectedFor?.url === url && autoDetectedFor?.manual) return;

  const matched = matchProfileForUrl(url, profiles);
  if (!matched) return;
  if (matched.name === activeProfileName) return; // already active

  // Auto-switch
  await chrome.storage.local.set({
    activeProfileName: matched.name,
    autoDetectedFor: { url, profileName: matched.name, manual: false }
  });

  // Notify all tabs so content scripts update their profile
  const allTabs = await chrome.tabs.query({});
  for (const tab of allTabs) {
    if (tab.id) {
      chrome.tabs.sendMessage(tab.id, { type: 'PROFILE_UPDATED', profile: matched }).catch(() => {});
    }
  }

  console.log(`[session-recorder] Auto-detected profile: ${matched.displayName} for ${url}`);
}

// ── Recording state helpers ───────────────────────────────────────────────────

async function getRecordingState() {
  const result = await chrome.storage.session.get(["isRecording", "sessionId", "recordingTabId"]);
  return {
    isRecording: result.isRecording ?? false,
    sessionId:   result.sessionId   ?? null,
    recordingTabId: result.recordingTabId ?? null,
    currentSource,
  };
}

async function setRecordingState(isRecording, sessionId, intent = '', tabId = null) {
  const extra = isRecording ? { startedAt: new Date().toISOString() } : {};
  await chrome.storage.session.set({ isRecording, sessionId, intent, recordingTabId: tabId, ...extra });
}

// ── Producer identity ─────────────────────────────────────────────────────────

async function getProducerIdentity() {
  const manifest = chrome.runtime.getManifest();
  return {
    extensionVersion: manifest.version,
    schemaVersion: '1.0',
    buildSha: manifest.version_name || 'dev',
    userAgent: navigator.userAgent
  };
}

// Broadcast to all tabs that have a content script (used only for STOP_RECORDING cleanup)
async function broadcastToAllTabs(msg) {
  const allTabs = await chrome.tabs.query({});
  for (const tab of allTabs) {
    if (!tab.id || !tab.url || tab.url.startsWith('chrome://') || tab.url.startsWith('chrome-extension://')) continue;
    chrome.tabs.sendMessage(tab.id, msg).catch(() => {});
  }
}

// ── Event buffering ───────────────────────────────────────────────────────────

// Event types surfaced in the PRIMARY analysis pass.
// Everything else is DETAIL — captured, available for deep-dive, not in the initial prompt.
const PRIMARY_EVENT_TYPES = new Set([
  'session-start', 'session-end',
  'click', 'submit', 'change', 'navigation',
  'network-response',           // included regardless of status — errors are primary
  'js-error', 'promise-error', 'console-error',
  'checkpoint',
  'keyboard-escape',            // always primary — dismissal intent
  'row-error', 'ui-error', 'ui-success', 'row-saved',
]);

// keyboard-shortcut tier depends on whether it's high-signal (save/undo) or routine (copy/paste)
function eventTier(event) {
  if (PRIMARY_EVENT_TYPES.has(event.type)) return 'primary';
  if (event.type === 'keyboard-shortcut') return event.highSignal ? 'primary' : 'detail';
  return 'detail';
}

// content.js's id counter (schema.js createSchema()) resets to 0 every time the
// content script reinjects — e.g. after a hard navigation mid-session. Every event
// for a session passes through here regardless of which "generation" produced it,
// so this is the one place that can see the reset and keep ids/causationId globally
// unique for the session. A dip in the incoming id (<= the last one seen) means a
// fresh generation started; shift this session's offset so global ids keep climbing.
async function remapEventId(sessionId, event) {
  if (typeof event.id !== 'number') return; // e.g. background's 'end' marker uses a string id
  const idKey = `idRemap_${sessionId}`;
  const stored = await chrome.storage.session.get(idKey);
  const state = stored[idKey] ?? { lastLocalId: -1, offset: 0, lastGlobalId: -1 };

  const localId = event.id;
  if (localId <= state.lastLocalId) {
    state.offset = (state.lastGlobalId + 1) - localId;
  }
  const globalId = localId + state.offset;

  if (typeof event.causationId === 'number') event.causationId += state.offset;
  event.id = globalId;

  state.lastLocalId = localId;
  state.lastGlobalId = globalId;
  await chrome.storage.session.set({ [idKey]: state });
}

async function appendEventToBuffer(sessionId, eventLine) {
  const key = `events_${sessionId}`;
  // Inject tier before storing — one place, no changes needed in content scripts
  let line = eventLine;
  try {
    const obj = JSON.parse(eventLine);
    if (obj.event) {
      if (!obj.event.tier) obj.event.tier = eventTier(obj.event);
      await remapEventId(sessionId, obj.event);
      line = JSON.stringify(obj);
    }
  } catch {}
  const result = await chrome.storage.local.get(key);
  const existing = result[key] ?? "";
  await chrome.storage.local.set({ [key]: existing + line + "\n" });
}

async function getBufferedEvents(sessionId) {
  const key = `events_${sessionId}`;
  const result = await chrome.storage.local.get(key);
  return result[key] ?? "";
}

async function clearBufferedEvents(sessionId) {
  const key = `events_${sessionId}`;
  await chrome.storage.local.remove(key);
  await chrome.storage.session.remove(`idRemap_${sessionId}`);
}

function computeSessionStats(lines) {
  let clicks = 0, screenshots = 0, checkpoints = 0, forms = 0;
  for (const line of lines) {
    try {
      const { event, screenshot } = JSON.parse(line);
      if (event?.type === 'click')                           clicks++;
      if (event?.type === 'checkpoint')                      checkpoints++;
      if (event?.type === 'change' || event?.type === 'submit') forms++;
      if (screenshot)                                        screenshots++;
    } catch {}
  }
  return { clicks, screenshots, checkpoints, forms };
}

async function storeSessionMeta(meta) {
  const { recentSessions = [] } = await chrome.storage.local.get(['recentSessions']);
  recentSessions.unshift(meta);
  if (recentSessions.length > 5) recentSessions.splice(5);
  await chrome.storage.local.set({ recentSessions });
}

/** Queries the native host for the last 5 sessions from disk. Falls back to
 *  the storage cache if the native host isn't installed or times out. */
async function querySessionsFromDisk() {
  return new Promise((resolve) => {
    let port;
    try { port = chrome.runtime.connectNative(NATIVE_HOST); } catch {
      // Native host not installed — fall back to cache
      chrome.storage.local.get(['recentSessions']).then(({ recentSessions = [] }) => resolve(recentSessions));
      return;
    }
    const timeout = setTimeout(() => {
      try { port.disconnect(); } catch {}
      chrome.storage.local.get(['recentSessions']).then(({ recentSessions = [] }) => resolve(recentSessions));
    }, 5000);
    port.onDisconnect.addListener(() => {
      clearTimeout(timeout);
      const err = chrome.runtime.lastError;
      if (err) chrome.storage.local.get(['recentSessions']).then(({ recentSessions = [] }) => resolve(recentSessions));
    });
    port.onMessage.addListener((response) => {
      if (response.type === 'SESSIONS_LIST') {
        clearTimeout(timeout);
        port.disconnect();
        resolve(response.sessions ?? []);
      } else if (response.type === 'PONG') {
        port.postMessage({ type: 'LIST_SESSIONS', limit: 5 });
      }
    });
    port.postMessage({ type: 'PING' });
  });
}

/** Removes all event buffers for sessions that are no longer recording. */
async function purgeOrphanedBuffers() {
  const { isRecording, sessionId } = await getRecordingState();
  const all = await chrome.storage.local.get(null);
  const orphanKeys = Object.keys(all).filter(k =>
    k.startsWith('events_') && !(isRecording && k === `events_${sessionId}`)
  );
  if (orphanKeys.length) {
    await chrome.storage.local.remove(orphanKeys);
    console.log('[session-recorder] Purged orphaned buffers:', orphanKeys);
  }
}

// ── Message handler ───────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "START_RECORDING") {
    (async () => {
      const t0 = Date.now();
      try {
        console.log('[bg] START_RECORDING: setRecordingState, tabId:', msg.tabId);
        await setRecordingState(true, msg.sessionId, msg.intent || '', msg.tabId ?? null);
        console.log('[bg] START_RECORDING: getProducerIdentity');
        const producer = await getProducerIdentity();
        const startEvent = {
          schemaVersion: '1.0',
          id: 0,
          monotonicTs: performance.timeOrigin + performance.now(),
          causationId: null,
          idempotencyKey: msg.sessionId + '-start',
          sessionId: msg.sessionId,
          type: 'session-start',
          timestamp: new Date().toISOString(),
          url: '',
          intent: msg.intent || '',
          producer,
          viewport: { width: 0, height: 0 },
          extensions: {}
        };
        console.log('[bg] START_RECORDING: appendEventToBuffer');
        await appendEventToBuffer(
          msg.sessionId,
          JSON.stringify({ sessionId: msg.sessionId, event: startEvent, screenshot: null })
        );
        // Single-tab recording: only the tab where the user clicked Start receives
        // the signal. No broadcast — other open tabs stay silent.
        if (msg.tabId) {
          console.log('[bg] START_RECORDING: sending to recording tab', msg.tabId);
          chrome.tabs.sendMessage(msg.tabId, { type: "START_RECORDING", sessionId: msg.sessionId }).catch(() => {});
        }
        console.log(`[bg] START_RECORDING: sendResponse (${Date.now() - t0}ms total)`);
        sendResponse({ ok: true });
      } catch (err) {
        console.warn('[bg] START_RECORDING failed:', err);
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  if (msg.type === "STOP_RECORDING") {
    (async () => {
      const t0 = Date.now();
      console.log('[bg] STOP_RECORDING: getRecordingState');
      const { sessionId } = await getRecordingState();
      if (!sessionId) { sendResponse({ ok: true }); return; }
      console.log('[bg] STOP_RECORDING: getBufferedEvents (build end-event)');
      const buffer = await getBufferedEvents(sessionId);
      const lines = buffer.split('\n').filter(Boolean);
      let maxId = 0;
      for (const line of lines) {
        try { const obj = JSON.parse(line); if (obj.event?.id > maxId) maxId = obj.event.id; } catch {}
      }
      const endEvent = {
        schemaVersion: '1.0',
        id: maxId + 1,
        monotonicTs: performance.timeOrigin + performance.now(),
        causationId: null,
        idempotencyKey: sessionId + '-end',
        sessionId,
        type: 'session-end',
        timestamp: new Date().toISOString(),
        url: '',
        reason: msg.reason || 'user-stop',
        maxIdSeen: maxId,
        extensions: {}
      };
      console.log('[bg] STOP_RECORDING: appendEventToBuffer (end-event)');
      await appendEventToBuffer(
        sessionId,
        JSON.stringify({ sessionId, event: endEvent, screenshot: null })
      );
      console.log('[bg] STOP_RECORDING: setRecordingState false');
      await setRecordingState(false, null);
      console.log('[bg] STOP_RECORDING: broadcastToAllTabs');
      await broadcastToAllTabs({ type: "STOP_RECORDING" });
      console.log('[bg] STOP_RECORDING: getBufferedEvents (final JSONL)');
      const finalJSONL = await getBufferedEvents(sessionId);

      // Compute stats and persist session metadata for the popup recent list
      const allLines = finalJSONL.split('\n').filter(Boolean);
      const stats = computeSessionStats(allLines);
      const { intent, startedAt } = await chrome.storage.session.get(['intent', 'startedAt']);
      const profile = await getActiveProfile().catch(() => null);
      const stoppedAt = new Date().toISOString();
      const durationMs = startedAt ? Date.now() - new Date(startedAt).getTime() : null;
      await storeSessionMeta({
        sessionId, intent: intent || '', profile: profile?.displayName || profile?.name || '',
        stoppedAt, durationMs,
        stats: { ...stats, totalEvents: allLines.length }
      });

      console.log(`[bg] STOP_RECORDING: sendResponse (${Date.now() - t0}ms, ${finalJSONL.length} bytes)`);
      sendResponse({ ok: true });

      autoImportViaNativeHost(sessionId, finalJSONL).catch(err =>
        console.warn('[session-recorder] native host auto-import failed:', err.message)
      );
    })();
    return true;
  }

  if (msg.type === "GET_RECORDING_STATE") {
    getRecordingState().then((state) => sendResponse(state));
    return true;
  }

  if (msg.type === "CAPTURE_EVENT") {
    const windowId = sender.tab?.windowId ?? chrome.windows.WINDOW_ID_CURRENT;
    handleCaptureEvent(msg.sessionId, msg.event, sender.tab?.id, windowId).then(() =>
      sendResponse({ ok: true })
    );
    return true;
  }

  if (msg.type === "EXPORT_SESSION") {
    getBufferedEvents(msg.sessionId).then((jsonl) =>
      sendResponse({ jsonl })
    );
    return true;
  }

  if (msg.type === "CLEAR_SESSION") {
    clearBufferedEvents(msg.sessionId).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg.type === "GET_EVENT_COUNT") {
    const key = `events_${msg.sessionId}`;
    chrome.storage.local.get(key).then((result) => {
      const lines = (result[key] ?? "").trim().split("\n").filter(Boolean);
      sendResponse({ count: lines.length });
    });
    return true;
  }

  if (msg.type === 'KEEPALIVE') {
    sendResponse({ ok: true });
    return true;
  }

  if (msg.type === 'GET_ACTIVE_PROFILE') {
    getActiveProfile().then(profile => sendResponse({ profile }));
    return true;
  }
  if (msg.type === 'APPLY_PROFILE_UPDATE') {
    // Called by the session-analyzer skill after writing improved profiles to disk.
    // Writes the updated profile directly to chrome.storage.local so the change
    // takes effect immediately — no extension reload or SW restart required.
    (async () => {
      try {
        const { profileName, profileJson } = msg;
        const { profiles = {} } = await chrome.storage.local.get(['profiles']);
        profiles[profileName] = profileJson;
        await chrome.storage.local.set({ profiles, activeProfileName: profileName });
        // Notify all tabs so content scripts use the improved profile immediately
        const allTabs = await chrome.tabs.query({});
        for (const tab of allTabs) {
          if (tab.id) chrome.tabs.sendMessage(tab.id, { type: 'PROFILE_UPDATED', profile: profileJson }).catch(() => {});
        }
        console.log(`[session-recorder] Profile "${profileName}" updated in storage immediately`);
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message });
      }
    })();
    return true;
  }
  if (msg.type === 'GET_RECENT_SESSIONS') {
    querySessionsFromDisk().then(sessions => sendResponse({ sessions }));
    return true;
  }
  if (msg.type === 'CAPTURE_AUTH_STATE') {
    (async () => {
      try {
        const { tabId, origin, localStorage: ls } = msg;
        // chrome.cookies.getAll captures HttpOnly cookies — inaccessible to page JS
        const cookies = await chrome.cookies.getAll({ url: origin });
        const storageState = {
          cookies: cookies.map(c => ({
            name: c.name, value: c.value, domain: c.domain, path: c.path,
            expires: c.expirationDate ?? -1,
            httpOnly: c.httpOnly, secure: c.secure,
            sameSite: c.sameSite === 'no_restriction' ? 'None'
              : c.sameSite === 'lax' ? 'Lax'
              : c.sameSite === 'strict' ? 'Strict' : 'Lax'
          })),
          origins: ls ? [{ origin, localStorage: ls }] : []
        };
        // Store indexed by origin so tests can look up by domain
        const { authStates = {} } = await chrome.storage.local.get(['authStates']);
        authStates[origin] = { capturedAt: new Date().toISOString(), storageState };
        await chrome.storage.local.set({ authStates });
        // Also send to native host to persist on disk
        const AUTH_ROOT_MSG = { type: 'SAVE_AUTH_STATE', origin, storageState };
        // Wait for the host's AUTH_SAVED so the popup only claims success once the file exists on disk.
        // 3s cap: popup → background messages time out at 5s. Old hosts reply without cliPath; that's fine.
        const saved = await new Promise(resolve => {
          let done = false;
          let port = null;
          // Disconnect on every exit path (incl. timeout) so Chrome doesn't leave the host process running.
          const finish = v => {
            if (done) return;
            done = true;
            try { port?.disconnect(); } catch {}
            resolve(v);
          };
          setTimeout(() => finish(null), 3000);
          try {
            port = chrome.runtime.connectNative(NATIVE_HOST);
            port.onMessage.addListener(r => {
              if (r.type === 'PONG') port.postMessage(AUTH_ROOT_MSG);
              else if (r.type === 'AUTH_SAVED') finish(r);
            });
            port.onDisconnect.addListener(() => { void chrome.runtime.lastError; finish(null); });
            port.postMessage({ type: 'PING' });
          } catch { finish(null); }
        });
        sendResponse({ ok: true, origin, cookieCount: cookies.length, diskSaved: !!saved, cliPath: saved?.cliPath ?? null });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message });
      }
    })();
    return true;
  }
  if (msg.type === 'GET_AUTH_STATES') {
    chrome.storage.local.get(['authStates']).then(({ authStates = {} }) =>
      sendResponse({ authStates })
    );
    return true;
  }
  if (msg.type === 'REMOVE_SESSION') {
    chrome.storage.local.get(['recentSessions']).then(({ recentSessions = [] }) => {
      const filtered = recentSessions.filter(s => s.sessionId !== msg.sessionId);
      chrome.storage.local.set({ recentSessions: filtered }).then(() => sendResponse({ ok: true }));
    });
    return true;
  }
  if (msg.type === 'SET_ACTIVE_PROFILE') {
    setActiveProfile(msg.name, msg.profile).then(() => {
      chrome.tabs.query({}).then(tabs => {
        tabs.forEach(t => {
          if (t.id) chrome.tabs.sendMessage(t.id, { type: 'PROFILE_UPDATED', profile: msg.profile }).catch(() => {});
        });
      });
      sendResponse({ ok: true });
    });
    return true;
  }
  if (msg.type === 'SESSION_END_SIGNAL') {
    // Lightweight heartbeat — records that the session ended unexpectedly.
    // The actual session-end event is written by STOP_RECORDING; this just
    // tracks that visibility/unload fired so the import CLI can flag truncated: false.
    chrome.storage.session.set({
      lastHeartbeat: Date.now(),
      lastHeartbeatReason: msg.reason
    }).then(() => sendResponse({ ok: true }));
    return true;
  }

  // ── Option B: CDP snapshot for checkpoint enrichment ──────────────────────
  // When checkpoint.js fires CDP_SNAPSHOT_REQUEST, forward it to the native
  // host, which shells out to agent-browser. Responds with the CDP snapshot
  // (a11y + networkLog) or null if agent-browser is unavailable.
  //
  // Graceful degradation: if the native host isn't running or agent-browser
  // isn't installed, checkpoint still emits normally — just without cdp block.
  if (msg.type === 'CDP_SNAPSHOT_REQUEST') {
    (async () => {
      try {
        const port = chrome.runtime.connectNative(NATIVE_HOST);
        const cdp = await new Promise((resolve) => {
          const timer = setTimeout(() => { port.disconnect(); resolve(null); }, 2000);
          port.onMessage.addListener(r => {
            if (r.type === 'PONG') {
              port.postMessage({ type: 'CDP_SNAPSHOT' });
            } else if (r.type === 'CDP_SNAPSHOT_RESULT') {
              clearTimeout(timer);
              port.disconnect();
              resolve(r.cdp ?? null);
            }
          });
          port.onDisconnect.addListener(() => { clearTimeout(timer); resolve(null); });
          port.postMessage({ type: 'PING' });
        });
        sendResponse({ cdp });
      } catch {
        sendResponse({ cdp: null });
      }
    })();
    return true; // keep message channel open for async response
  }
});

// ── Native messaging auto-import ─────────────────────────────────────────────

const NATIVE_HOST = 'io.github.mugenjoka1234.session_recorder';

/**
 * Sends the session JSONL to the native host for automatic import in a single
 * message. The extension→host direction has a 4GB limit (the 1MB limit only
 * applies to host→extension), so chunking is unnecessary and introduces a
 * race condition where the MV3 SW can be suspended between postMessage calls.
 */
async function autoImportViaNativeHost(sessionId, jsonl) {
  console.log('[session-recorder] autoImport: called, jsonl bytes:', jsonl?.length ?? 0);
  if (!jsonl?.trim()) { console.warn('[session-recorder] autoImport: empty JSONL, skipping'); return; }

  // Fetch profile synchronously BEFORE opening the port so the onMessage
  // handler has no awaits — removes every opportunity for the SW to suspend
  // mid-protocol.
  const profileName = await getActiveProfile().then(p => p?.name).catch(() => null);

  let port;
  try {
    port = chrome.runtime.connectNative(NATIVE_HOST);
    console.log('[session-recorder] autoImport: connectNative succeeded, sending SESSION_IMPORT');
  } catch (err) {
    console.warn('[session-recorder] autoImport: connectNative threw:', err?.message || String(err));
    return;
  }

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      try { port.disconnect(); } catch {}
      reject(new Error('Native host timeout'));
    }, 30_000);

    port.onDisconnect.addListener(() => {
      clearTimeout(timeout);
      const err = chrome.runtime.lastError;
      console.log('[session-recorder] autoImport: port disconnected, lastError:', err?.message ?? 'none');
      if (err) reject(new Error(err.message));
      else resolve();
    });

    port.onMessage.addListener((response) => {
      if (response.type === 'IMPORTED') {
        console.log('[session-recorder] Auto-imported to:', response.sessionDir);
        clearTimeout(timeout);
        port.disconnect();
        clearBufferedEvents(sessionId).catch(() => {});
        // Patch sessionDir into the most recently stored session metadata
        if (response.sessionDir) {
          chrome.storage.local.get(['recentSessions']).then(({ recentSessions = [] }) => {
            const idx = recentSessions.findIndex(s => s.sessionId === sessionId);
            if (idx !== -1) recentSessions[idx].sessionDir = response.sessionDir;
            else if (recentSessions.length) recentSessions[0].sessionDir = response.sessionDir;
            chrome.storage.local.set({ recentSessions }).catch(() => {});
          });
        }
        resolve();
      } else if (response.type === 'ERROR') {
        clearTimeout(timeout);
        port.disconnect();
        reject(new Error(response.message));
      }
    });

    // Single-message import — one postMessage, one response, no race.
    port.postMessage({ type: 'SESSION_IMPORT', sessionId, jsonl, profile: profileName });
  });
}

// ── Capture handler ───────────────────────────────────────────────────────────

async function handleCaptureEvent(sessionId, event, tabId, windowId) {
  let screenshot = null;

  if (event.takeScreenshot) {
    if (tabId == null) {
      console.warn(`[session-recorder] Screenshot skipped (tabId=null) for ${event.type}`);
    } else {
      const now = Date.now();
      const last = lastScreenshotAt[tabId] ?? 0;
      if (now - last < 500) {
        // throttled — no log, this is normal for rapid events
      } else {
        // Only capture screenshot if the recording tab is still the active tab.
        // captureVisibleTab always captures the currently visible tab — if the user
        // switched away the screenshot would show the wrong page entirely.
        const tabInfo = await chrome.tabs.get(tabId).catch(() => null);
        if (!tabInfo?.active) {
          console.warn(`[session-recorder] Screenshot skipped — tab ${tabId} is not active (user switched tabs)`);
        } else {
          lastScreenshotAt[tabId] = now;
          try {
            screenshot = await chrome.tabs.captureVisibleTab(windowId, { format: "png" });
            if (!screenshot) {
              console.warn(`[session-recorder] Screenshot returned empty for ${event.type} (tab ${tabId}, window ${windowId})`);
            }
          } catch (err) {
            console.warn(`[session-recorder] Screenshot failed for ${event.type}:`, err?.message || String(err));
          }
        }
      }
    }
  }

  const { takeScreenshot: _omit, ...eventPayload } = event;

  // Buffer event as a JSONL line in chrome.storage.local
  const line = JSON.stringify({ sessionId, event: eventPayload, screenshot });
  await appendEventToBuffer(sessionId, line);

  // Non-blocking CDP enrichment — fires after event is buffered, never delays capture
  if (tabId != null && shouldTriggerCDP(eventPayload, tabId)) {
    triggerCdpEnrichment(sessionId, eventPayload, tabId).catch(() => {});
  }
}

// ── CDP enrichment (async, non-blocking) ──────────────────────────────────────

// Rate limiting: one CDP request per trigger type per tab per CDP_COOLDOWN_MS
const CDP_COOLDOWNS = {};
const CDP_COOLDOWN_MS = 500;

function shouldTriggerCDP(event, tabId) {
  // CDP enrichment requires an agent-browser — skip entirely when source is human
  if (currentSource !== 'agent') return false;

  let triggerType = null;
  if (event.type === 'navigation') triggerType = 'navigation';
  else if (event.type === 'dom-settled' && event.precedingEventTs) triggerType = 'dom-settled';
  else if (event.type === 'network-response' && event.status >= 400) triggerType = '4xx';
  else if (event.type === 'js-error') triggerType = 'js-error';
  if (!triggerType) return false;

  const last = CDP_COOLDOWNS[tabId]?.[triggerType] ?? 0;
  if (Date.now() - last < CDP_COOLDOWN_MS) return false;
  (CDP_COOLDOWNS[tabId] ??= {})[triggerType] = Date.now();
  return true;
}

async function triggerCdpEnrichment(sessionId, event, _tabId) {
  try {
    const port = chrome.runtime.connectNative(NATIVE_HOST);
    const cdp = await new Promise((resolve) => {
      const timer = setTimeout(() => { port.disconnect(); resolve(null); }, 6000);
      port.onMessage.addListener(r => {
        if (r.type === 'PONG') port.postMessage({ type: 'CDP_SNAPSHOT' });
        else if (r.type === 'CDP_SNAPSHOT_RESULT') {
          clearTimeout(timer); port.disconnect(); resolve(r.cdp ?? null);
        }
      });
      port.onDisconnect.addListener(() => { clearTimeout(timer); resolve(null); });
      port.postMessage({ type: 'PING' });
    });
    if (!cdp) return;
    const enrichment = {
      type: 'cdp-enrichment',
      referencesEventId: event.id ?? null,
      referenceTs: event.timestamp,
      triggerType: event.type,
      source: 'background-trigger',
      cdp,
      timestamp: new Date().toISOString(),
    };
    await appendEventToBuffer(sessionId, JSON.stringify({ sessionId, event: enrichment }));
  } catch { /* silent — CDP enrichment is best-effort */ }
}

// ── WebSocket client to CLI serve ─────────────────────────────────────────────

const SERVE_URL = 'ws://localhost:8765';
let serveWs = null;
let serveReconnectTimer = null;

function connectToServe() {
  if (serveWs?.readyState === WebSocket.OPEN) return;
  try {
    serveWs = new WebSocket(SERVE_URL);
    serveWs.addEventListener('open', () => {
      console.log('[session-recorder] connected to CLI serve');
      if (serveReconnectTimer) { clearTimeout(serveReconnectTimer); serveReconnectTimer = null; }
    });
    serveWs.addEventListener('message', async (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'PROFILE_UPDATE' && msg.profile) {
          const { profiles = {} } = await chrome.storage.local.get(['profiles']);
          profiles[msg.profile.name] = msg.profile;
          await chrome.storage.local.set({ activeProfileName: msg.profile.name, profiles });
          broadcastToAllTabs({ type: 'PROFILE_UPDATED', profile: msg.profile });
        }
        if (msg.type === 'SOURCE_CHANGE' && msg.source) {
          currentSource = msg.source;
          // Broadcast to all content scripts — each recording tab will emit source-change event
          broadcastToAllTabs({ type: 'SOURCE_CHANGED', source: msg.source });
          console.log(`[session-recorder] source changed → ${msg.source}`);
        }
      } catch (err) {
        console.warn('[session-recorder] bad serve message', err);
      }
    });
    const retry = () => {
      if (serveReconnectTimer) return;
      serveReconnectTimer = setTimeout(() => { serveReconnectTimer = null; connectToServe(); }, 5000);
    };
    serveWs.addEventListener('close', retry);
    serveWs.addEventListener('error', retry);
  } catch {
    if (!serveReconnectTimer) {
      serveReconnectTimer = setTimeout(() => { serveReconnectTimer = null; connectToServe(); }, 5000);
    }
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  await loadBundledProfiles();
  await purgeOrphanedBuffers();
});
chrome.runtime.onStartup.addListener(async () => {
  await loadBundledProfiles();
  await purgeOrphanedBuffers();
});

// Auto-detect profile when user navigates to a new page
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete' && tab.url) {
    autoDetectProfileForTab(tabId, tab.url);
  }
});

// Auto-detect profile when user switches to an existing tab
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab?.url) autoDetectProfileForTab(tabId, tab.url);
});

// Initial load on service worker wake
loadBundledProfiles();
// Auto-connect to CLI serve for profile sync + SOURCE_CHANGE messages.
// Connection failures are silent — serve is optional and not needed for
// basic recording. The retry loop (5s) will re-establish if serve starts later.
connectToServe();
