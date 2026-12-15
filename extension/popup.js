const statusEl      = document.getElementById('status');
const btnEl         = document.getElementById('btn');
const tabDotEl      = document.getElementById('tab-dot');
const tabHostEl     = document.getElementById('tab-host');
const tabProfEl     = document.getElementById('tab-profile');
const intentWrapEl  = document.getElementById('intent-wrapper');
const intentEl      = document.getElementById('intent-input');
const recentEl      = document.getElementById('recent-list');
const shortcutsEl   = document.getElementById('shortcuts');
const shortcutKeyEl = document.getElementById('shortcut-key');
const shortcutDescEl= document.getElementById('shortcut-desc');

let currentSessionId = null;
// True when the tab-side handshake for the current recording never confirmed —
// background's state still says "recording" but the content script may not be
// capturing anything. Surfaced in refreshUI() until the next Start/Stop.
let tabAckFailed = false;

function generateSessionId() {
  const ts   = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const rand = Math.random().toString(36).slice(2, 6);
  return `session-${ts}-${rand}`;
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab ?? null;
}

// ── Messaging helpers ──────────────────────────────────────────────────────────

const MSG_TIMEOUT = 5000;

async function sendMsg(type, extra = {}) {
  const t0 = Date.now();
  console.log(`[popup] → ${type}`);
  try {
    const resp = await Promise.race([
      chrome.runtime.sendMessage({ type, ...extra }),
      new Promise((_, rej) =>
        setTimeout(() => rej(new Error(`${type} timed out after ${MSG_TIMEOUT}ms`)), MSG_TIMEOUT))
    ]);
    console.log(`[popup] ← ${type} OK (${Date.now() - t0}ms)`);
    return resp;
  } catch (err) {
    console.warn(`[popup] ✗ ${type} FAILED (${Date.now() - t0}ms):`, err.message);
    throw err;
  }
}

// retries: extra attempts after the first. Backoff grows per attempt — content.js
// injects at document_idle, which (measured directly) can lag well behind a page
// looking "loaded" under real load, so a single quick retry isn't enough headroom.
const TAB_MSG_BACKOFF_MS = [500, 1000, 2000, 3000];

async function sendTabMsg(tabId, type, extra = {}, timeoutMs = 2000, retries = 0) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const t0 = Date.now();
    console.log(`[popup] → tab:${tabId} ${type}${attempt ? ` (retry ${attempt})` : ''}`);
    try {
      const resp = await Promise.race([
        chrome.tabs.sendMessage(tabId, { type, ...extra }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), timeoutMs))
      ]);
      console.log(`[popup] ← tab:${tabId} ${type} OK (${Date.now() - t0}ms)`);
      return resp ?? null;
    } catch (err) {
      console.warn('[popup] ✗ tab:%s %s (%dms):', tabId, type, Date.now() - t0, err.message);
      if (attempt < retries) {
        const delay = TAB_MSG_BACKOFF_MS[attempt] ?? TAB_MSG_BACKOFF_MS[TAB_MSG_BACKOFF_MS.length - 1];
        await new Promise(r => setTimeout(r, delay));
      }
    }
  }
  return null;
}

// ── Tab + profile indicator ────────────────────────────────────────────────────

async function refreshTabIndicator(isRecording) {
  const tab = await getActiveTab();
  if (!tab?.url || tab.url.startsWith('chrome://')) {
    tabHostEl.textContent = 'chrome page — not recordable';
    tabProfEl.textContent = '';
    tabDotEl.className = '';
    return;
  }
  try {
    tabHostEl.textContent = new URL(tab.url).hostname;
  } catch {
    tabHostEl.textContent = tab.url.slice(0, 40);
  }
  tabDotEl.className = isRecording ? 'active' : 'ready';

  // Shortcuts panel — always visible, highlights when recording
  shortcutsEl.classList.toggle('active', !!isRecording);
  shortcutDescEl.textContent = isRecording
    ? 'Flag this moment'
    : 'Flag a moment while recording';

  try {
    const resp = await sendMsg('GET_ACTIVE_PROFILE');
    if (resp?.profile) {
      tabProfEl.textContent = resp.profile.displayName || resp.profile.name;
      tabProfEl.className = '';
      // Show the profile's custom hotkey if set; fall back to default
      const hotkey = resp.profile.checkpointHotkey || 'Ctrl+Shift+K';
      shortcutKeyEl.textContent = hotkey;
    } else {
      tabProfEl.textContent = 'No profile — recording may lack context';
      tabProfEl.className = 'warn';
      shortcutKeyEl.textContent = 'Ctrl+Shift+K';
    }
  } catch {
    tabProfEl.textContent = '';
    shortcutKeyEl.textContent = 'Ctrl+Shift+K';
  }
}

// ── Recent sessions ────────────────────────────────────────────────────────────

function relativeTime(isoStr) {
  if (!isoStr) return '';
  const diff  = Date.now() - new Date(isoStr).getTime();
  const mins  = Math.floor(diff / 60_000);
  const hours = Math.floor(diff / 3_600_000);
  const days  = Math.floor(diff / 86_400_000);
  if (mins < 1)   return 'just now';
  if (mins < 60)  return `${mins}m ago`;
  if (hours < 24) return `${hours}h ago`;
  return `${days}d ago`;
}

function fmtDuration(ms) {
  if (!ms || ms < 1000) return '';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${s % 60}s`;
}

function makeSessionRow(s) {
  const row = document.createElement('div');
  row.className = 's-row';

  // Header: intent + relative time
  const header = document.createElement('div');
  header.className = 's-header';

  const intentSpan = document.createElement('div');
  intentSpan.className = 's-intent';
  intentSpan.title = s.intent || 'Untitled session';
  intentSpan.textContent = s.intent || 'Untitled session';

  const whenSpan = document.createElement('div');
  whenSpan.className = 's-when';
  whenSpan.textContent = relativeTime(s.stoppedAt);

  header.appendChild(intentSpan);
  header.appendChild(whenSpan);

  // Meta line: profile · duration · clicks · screenshots · flags
  const meta = document.createElement('div');
  meta.className = 's-meta';

  const stats = s.stats || {};
  const parts = [];
  const dur = fmtDuration(s.durationMs);
  if (dur) parts.push(dur);
  if (stats.clicks)      parts.push(`${stats.clicks} click${stats.clicks !== 1 ? 's' : ''}`);
  if (stats.screenshots) parts.push(`${stats.screenshots} \u{1F4F7}`);

  const profileText = s.profile ? `${s.profile} · ` : '';
  meta.textContent = profileText + (parts.join(' · ') || 'no events');

  if (stats.checkpoints) {
    const flag = document.createElement('span');
    flag.className = 's-flag';
    flag.textContent = ` · ${stats.checkpoints} \u{1F6A9}`;
    meta.appendChild(flag);
  }

  row.appendChild(header);
  row.appendChild(meta);

  if (s.sessionDir) {
    const pathEl = document.createElement('div');
    pathEl.className = 's-path';
    const parts = s.sessionDir.replace(/\\/g, '/').split('/');
    pathEl.textContent = '\u{1F4C2} ' + parts.slice(-2).join('/');
    pathEl.title = 'Click to copy full path';
    pathEl.addEventListener('click', () => {
      navigator.clipboard.writeText(s.sessionDir).then(() => {
        pathEl.textContent = '✓ Copied!';
        pathEl.classList.add('copied');
        setTimeout(() => {
          pathEl.textContent = '\u{1F4C2} ' + parts.slice(-2).join('/');
          pathEl.classList.remove('copied');
        }, 1500);
      }).catch(() => {});
    });
    row.appendChild(pathEl);
  }

  // × remove button — visible on row hover
  const removeBtn = document.createElement('button');
  removeBtn.className = 's-remove';
  removeBtn.textContent = '×';
  removeBtn.title = 'Remove from list';
  removeBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    await sendMsg('REMOVE_SESSION', { sessionId: s.sessionId }).catch(() => {});
    row.remove();
    const list = document.getElementById('recent-list');
    if (list && !list.querySelector('.s-row')) {
      const empty = document.createElement('div');
      empty.id = 'no-sessions';
      empty.textContent = 'No sessions recorded yet';
      list.appendChild(empty);
    }
  });
  row.appendChild(removeBtn);

  return row;
}

async function renderRecentSessions() {
  let sessions = [];
  try {
    const resp = await sendMsg('GET_RECENT_SESSIONS');
    sessions = resp?.sessions ?? [];
  } catch {
    sessions = [];
  }

  while (recentEl.firstChild) recentEl.removeChild(recentEl.firstChild);

  if (!sessions.length) {
    const empty = document.createElement('div');
    empty.id = 'no-sessions';
    empty.textContent = 'No sessions recorded yet';
    recentEl.appendChild(empty);
    return;
  }

  for (const s of sessions) {
    recentEl.appendChild(makeSessionRow(s));
  }
}

// ── Main UI refresh ────────────────────────────────────────────────────────────

async function refreshUI() {
  let state;
  try {
    state = await sendMsg('GET_RECORDING_STATE');
  } catch {
    statusEl.textContent = 'Extension error — try reloading';
    statusEl.className = 'unavailable';
    btnEl.disabled = true;
    return;
  }

  const recording = state?.isRecording ?? false;

  if (recording) {
    currentSessionId = currentSessionId || state.sessionId;
    let count = 0;
    try {
      const r = await sendMsg('GET_EVENT_COUNT', { sessionId: currentSessionId || state.sessionId });
      count = r?.count ?? 0;
    } catch {}

    // Self-heal: if events are actually piling up past the initial session-start,
    // the tab clearly recovered (e.g. user refreshed the page) — drop the warning.
    if (tabAckFailed && count > 1) tabAckFailed = false;

    statusEl.textContent = tabAckFailed
      ? `⚠ Recording, but this tab isn't responding — refresh the page`
      : `● Recording — ${count} event${count !== 1 ? 's' : ''} captured`;
    statusEl.className = tabAckFailed ? 'warn' : 'recording';
    btnEl.textContent  = 'Stop Recording';
    btnEl.className    = 'btn btn-stop';
    btnEl.disabled     = false;
    intentEl.disabled  = true;
    intentWrapEl.style.display = 'none';
  } else {
    tabAckFailed = false;
    statusEl.textContent = 'Ready to record';
    statusEl.className   = 'idle';
    btnEl.textContent    = 'Start Recording';
    btnEl.className      = 'btn btn-start';
    btnEl.disabled       = false;
    intentEl.disabled    = false;
    intentWrapEl.style.display = '';
  }

  await refreshTabIndicator(recording);
}

// ── Start / Stop ───────────────────────────────────────────────────────────────

btnEl.addEventListener('click', async () => {
  btnEl.disabled = true;
  console.log('[popup] button clicked');

  const tab = await getActiveTab();
  let state;
  try {
    state = await sendMsg('GET_RECORDING_STATE');
  } catch {
    statusEl.textContent = 'Extension error — try reloading';
    statusEl.className = 'unavailable';
    btnEl.disabled = false;
    return;
  }

  if (!state?.isRecording) {
    // ── Start ──────────────────────────────────────────────────────────────────
    let intent = intentEl.value.trim();
    if (!intent && tab?.url) {
      try {
        const host = new URL(tab.url).hostname.replace(/^www\./, '');
        const now  = new Date();
        intent = `${host} ${now.toISOString().slice(0, 10)} ${now.toTimeString().slice(0, 5)}`;
      } catch {}
    }
    currentSessionId = generateSessionId();
    console.log('[popup] starting', currentSessionId, intent);

    try {
      await sendMsg('START_RECORDING', { sessionId: currentSessionId, intent, tabId: tab?.id ?? null });
    } catch {
      statusEl.textContent = 'Failed to start — try reloading';
      statusEl.className = 'unavailable';
      btnEl.disabled = false;
      return;
    }
    tabAckFailed = false;
    if (tab?.id) {
      const ack = await sendTabMsg(tab.id, 'START_RECORDING', { sessionId: currentSessionId }, 2000, 4);
      tabAckFailed = !ack?.ok;
      if (tabAckFailed) console.warn('[popup] tab never confirmed START_RECORDING — page may not be capturing');
    }

  } else {
    // ── Stop ───────────────────────────────────────────────────────────────────
    const endId = currentSessionId || state.sessionId;
    console.log('[popup] stopping', endId);

    try {
      await sendMsg('STOP_RECORDING');
    } catch {
      console.warn('[popup] STOP_RECORDING failed — proceeding anyway');
    }
    if (tab?.id) await sendTabMsg(tab.id, 'STOP_RECORDING', {}, 2000);

    try {
      await sendMsg('CAPTURE_EVENT', {
        sessionId: endId,
        event: {
          id: 'end', type: 'session-end', label: 'Recording stopped',
          timestamp: new Date().toISOString(), url: tab?.url ?? '', takeScreenshot: false,
        },
      });
    } catch {
      console.warn('[popup] session-end event failed');
    }

    currentSessionId = null;
    setTimeout(renderRecentSessions, 3000);
  }

  await refreshUI();
  console.log('[popup] done');
});

// ── Auth state capture ─────────────────────────────────────────────────────────

const authBtn    = document.getElementById('btn-auth');
const authStatus = document.getElementById('auth-status');
const copyAgentBtn = document.getElementById('btn-copy-agent');
// ponytail: button only appears right after a save in this popup session; reopening the popup hides it until the next save.
let lastAuthOrigin = null;
let lastCliPath = null;
const SAFE_ORIGIN = /^https?:\/\/[A-Za-z0-9._-]+(:\d+)?$/;

// Path is embedded in a command an agent runs: unquoted if plain, single-quoted if it has spaces, otherwise refused.
function shellPath(p) {
  if (/^[\w./+@%:=,-]+$/.test(p)) return p;
  if (/^[\w./+@%:=, -]+$/.test(p)) return `'${p}'`;
  return null;
}

/** Paste-anywhere instructions: any agent session can run this to get a logged-in debug Chrome. */
function buildAgentSnippet(origin, cliPath) {
  const host = new URL(origin).hostname;
  const p = cliPath && shellPath(cliPath);
  const run = p
    ? [`Run this exact command, unmodified (no pipes, wrappers or variables; it prints only a few lines):`, ``,
       `  node ${p} debug '${origin}'`]
    : [`1. Read the file ~/Library/Application Support/session-recorder/cli-path. It holds the absolute path to the CLI (if it is missing, tell me to run native-host/install.sh).`,
       `2. Run exactly this with that literal path substituted (no $(...), pipes or wrappers):`, ``,
       `  node <path-from-step-1> debug '${origin}'`];
  return [
    `Open a logged-in debug Chrome for ${host} using my saved login (no manual login needed).`,
    ``,
    ...run,
    ``,
    `It prints "CDP: http://localhost:<port>". Attach with the fixed command it prints: agent-browser --cdp <port> snapshot. Don't write your own CDP/Playwright script unless I ask.`,
    `Exit codes: 1 = no/expired login, or an error (read the message): ask me to click "Save Auth State" again, then re-run. 2 = a different debug Chrome is running: ask me before using --force. 3 = redirected to another host, so not signed in: same as 1.`,
    `If any step is blocked or denied, do not look for a workaround: show me the command and I will run it myself with the ! prefix.`,
    `Use this browser only for the task I give you; don't publish, pay, or change account settings without asking.`,
  ].join('\n');
}

copyAgentBtn?.addEventListener('click', async () => {
  if (!lastAuthOrigin) return;
  try {
    await navigator.clipboard.writeText(buildAgentSnippet(lastAuthOrigin, lastCliPath));
    copyAgentBtn.textContent = '✓ Copied — paste into any agent session';
  } catch {
    copyAgentBtn.textContent = 'Copy failed';
  }
  setTimeout(() => { copyAgentBtn.textContent = '📋 Copy for agent'; }, 2500);
});

authBtn?.addEventListener('click', async () => {
  authBtn.disabled = true;
  authStatus.textContent = 'Capturing…';

  const tab = await getActiveTab();
  if (!tab?.url || tab.url.startsWith('chrome://')) {
    authStatus.textContent = 'No recordable page active.';
    authBtn.disabled = false;
    return;
  }

  let origin;
  try { origin = new URL(tab.url).origin; } catch {
    authStatus.textContent = 'Could not determine page origin.';
    authBtn.disabled = false;
    return;
  }

  // Capture localStorage via content script
  let ls = [];
  try {
    const lsResp = await sendTabMsg(tab.id, 'GET_LOCAL_STORAGE', {}, 3000);
    ls = lsResp?.items ?? [];
  } catch {}

  try {
    const resp = await sendMsg('CAPTURE_AUTH_STATE', { tabId: tab.id, origin, localStorage: ls });
    if (resp?.ok) {
      authStatus.style.color = '#276749';
      authStatus.textContent = `✓ ${resp.cookieCount} cookies saved for ${new URL(origin).hostname}`;
      // The snippet is run by an agent, so only offer it for plain http(s) origins — never page-controlled text.
      lastAuthOrigin = resp.diskSaved && SAFE_ORIGIN.test(origin) ? origin : null;
      lastCliPath = resp.cliPath || null;
      copyAgentBtn.style.display = lastAuthOrigin ? '' : 'none';
      if (!resp.diskSaved) {
        // Browser-only copy exists, but the CLI/agents read from disk — don't offer a snippet that can't work.
        authStatus.style.color = '#b7791f';
        authStatus.textContent = `Saved in the browser, but the save to disk wasn't confirmed, so agents may not see it. Try again; if it persists, run native-host/install.sh.`;
      }
    } else {
      authStatus.style.color = '#c53030';
      authStatus.textContent = `Failed: ${resp?.error || 'unknown error'}`;
    }
  } catch (err) {
    authStatus.style.color = '#c53030';
    authStatus.textContent = `Error: ${err.message}`;
  }

  authBtn.disabled = false;
  setTimeout(() => { authStatus.textContent = ''; authStatus.style.color = ''; }, 4000);
});

// ── Init ───────────────────────────────────────────────────────────────────────

setInterval(refreshUI, 2000);
refreshUI();
renderRecentSessions();
