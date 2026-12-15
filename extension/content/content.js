/**
 * @file Content-script entry. Composes module handlers with shared state/emit.
 */
import { createSchema } from './schema.js';
import { computeLocator } from './locator.js';
import { installBasicEventHandlers } from './events-basic.js';
import { installInputEventHandlers } from './events-input.js';
import { installKeyboardEventHandlers } from './events-keyboard.js';
import { installStateSignals } from './state-signals.js';
import { installFormEventHandlers } from './events-form.js';
import { installNetworkBridge } from './network.js';
import { installSyncEvents } from './sync-events.js';
import { installCheckpointHotkey } from './checkpoint.js';

const state = { isRecording: false, sessionId: null };
let schema = null;
let profile = null;
let currentSource = 'human'; // updated by SOURCE_CHANGED broadcast from background.js
let _keepaliveTimer = null;

function getState() { return state; }
function getProfile() { return profile; }

function emit(partial) {
  if (!schema) return;
  // Destructure (don't mutate caller's object); schema-generated fields win
  // over handler-provided keys so id/timestamp/sessionId/etc. can't be clobbered.
  const { takeScreenshot = false, ...fields } = partial;
  const event = schema.next(fields);
  // takeScreenshot must live INSIDE event — background's handleCaptureEvent
  // reads event.takeScreenshot and strips it before buffering the line.
  chrome.runtime.sendMessage(
    { type: 'CAPTURE_EVENT', sessionId: state.sessionId, event: { ...fields, ...event, source: currentSource, takeScreenshot } },
    () => { void chrome.runtime.lastError; } // suppress "Unchecked lastError" when SW is briefly asleep
  );
}

async function startRecording(sessionId) {
  if (state.isRecording && state.sessionId === sessionId) {
    console.log('[content] startRecording: already active, skipping duplicate');
    return;
  }
  clearInterval(_keepaliveTimer);
  _keepaliveTimer = setInterval(() => {
    chrome.runtime.sendMessage({ type: 'KEEPALIVE' }).catch(() => {});
  }, 20000);
  console.log('[content] startRecording: begin', sessionId, location.href);
  state.isRecording = true;
  state.sessionId = sessionId;
  schema = createSchema({ sessionId });
  console.log('[content] startRecording: GET_ACTIVE_PROFILE');
  const resp = await chrome.runtime.sendMessage({ type: 'GET_ACTIVE_PROFILE' });
  profile = resp?.profile ?? null;
  console.log('[content] startRecording: profile =', profile?.name ?? 'none');
  const stateResp = await chrome.runtime.sendMessage({ type: 'GET_RECORDING_STATE' });
  if (stateResp?.currentSource) currentSource = stateResp.currentSource;
  if (profile) {
    window.postMessage({ __SESSION_RECORDER_SET_PROFILE__: true, profile }, window.location.origin);
  }
  console.log('[content] startRecording: done');
}

function stopRecording() {
  state.isRecording = false;
  clearInterval(_keepaliveTimer);
  _keepaliveTimer = null;
}

chrome.runtime.sendMessage({ type: 'GET_RECORDING_STATE' }, (s) => {
  if (chrome.runtime.lastError) return;
  if (s?.currentSource) currentSource = s.currentSource;
  if (s?.isRecording && s?.sessionId) {
    startRecording(s.sessionId).then(() => {
      // Drain network events buffered by patches-main.js before isRecording was set.
      // Must run after startRecording so state.isRecording is true when emit() is called.
      const q = window.__SESSION_RECORDER_PRE_QUEUE__;
      if (Array.isArray(q)) {
        window.__SESSION_RECORDER_PRE_QUEUE__ = null;
        for (const e of q) emit(e);
      }
      emit({ type: 'navigation', kind: 'full', takeScreenshot: true });
    });
  } else {
    // Not recording — discard any buffered pre-queue events
    window.__SESSION_RECORDER_PRE_QUEUE__ = null;
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === 'START_RECORDING') {
    startRecording(msg.sessionId)
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false })); // always respond — orphaned scripts throw on sendMessage
    return true;
  }
  if (msg.type === 'STOP_RECORDING') { stopRecording(); sendResponse({ ok: true }); }
  if (msg.type === 'PROFILE_UPDATED') { profile = msg.profile; sendResponse({ ok: true }); }
  if (msg.type === 'SOURCE_CHANGED') {
    const prev = currentSource;
    currentSource = msg.source;
    if (state.isRecording && prev !== msg.source) {
      emit({ type: 'source-change', from: prev, to: msg.source });
    }
    sendResponse({ ok: true });
  }
  if (msg.type === 'GET_LOCAL_STORAGE') {
    try {
      const items = Object.entries(localStorage).map(([name, value]) => ({ name, value }));
      sendResponse({ items });
    } catch { sendResponse({ items: [] }); }
    return; // synchronous — no return true needed
  }
});

installBasicEventHandlers({ getState, emit, computeLocator, getProfile });
installInputEventHandlers({ getState, emit, computeLocator, getProfile });
installKeyboardEventHandlers({ getState, emit, computeLocator, getProfile });
installStateSignals({ getState, emit, getProfile, computeLocator });
installFormEventHandlers({ getState, emit, computeLocator, getProfile });
installNetworkBridge({ getState, emit, getProfile });
installSyncEvents({ getState, emit });
installCheckpointHotkey({ getState, emit, getProfile });

// ── Programmable control channel (for Playwright fixture and automation) ─────
window.addEventListener('message', async (ev) => {
  if (ev.source !== window) return;
  const cmd = ev.data?.__SESSION_RECORDER_CTRL__;
  if (!cmd) return;

  if (cmd === 'start') {
    const sessionId = ev.data.opts?.sessionId
      || `session-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    // Tell background.js to update global recording state
    chrome.runtime.sendMessage({
      type: 'START_RECORDING',
      sessionId,
      intent: ev.data.opts?.intent || ''
    });
    // Also start in this content script directly so state.isRecording becomes
    // true immediately — without this, isRecording queries return false even
    // while events are being captured (background is active but local state isn't)
    await startRecording(sessionId);
  }

  if (cmd === 'stop') {
    chrome.runtime.sendMessage({ type: 'STOP_RECORDING' });
    stopRecording();
  }

  if (cmd === 'export') {
    const resp = await chrome.runtime.sendMessage({
      type: 'EXPORT_SESSION',
      sessionId: state.sessionId
    });
    window.postMessage({
      __SESSION_RECORDER_CTRL_REPLY__: 'export',
      id: ev.data.id,
      jsonl: resp?.jsonl || ''
    }, window.location.origin);
  }

  if (cmd === 'isRecording') {
    window.postMessage({
      __SESSION_RECORDER_CTRL_REPLY__: 'isRecording',
      id: ev.data.id,
      value: state.isRecording
    }, window.location.origin);
  }
});

// ── Crash recovery ────────────────────────────────────────────────────────────
let crashRecoveryEmitted = false;
function emitSessionEndOnce(reason) {
  if (crashRecoveryEmitted) return;
  crashRecoveryEmitted = true;
  clearInterval(_keepaliveTimer);
  _keepaliveTimer = null;
  if (!state.isRecording) return;
  // Fire-and-forget — browser may terminate us any moment
  chrome.runtime.sendMessage({ type: 'SESSION_END_SIGNAL', reason }).catch(() => {});
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') emitSessionEndOnce('visibility-hidden');
});
window.addEventListener('beforeunload', () => emitSessionEndOnce('before-unload'));
