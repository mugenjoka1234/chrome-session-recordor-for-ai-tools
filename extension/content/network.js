/**
 * @file Content-script bridge for network events.
 *
 * patches-main.js (world: MAIN, document_start) is already installed by the manifest
 * before this runs. This function signals it to stop buffering and start routing
 * postMessages through the live listener. The queue drain happens in content.js
 * after startRecording() so events are only forwarded when isRecording is true.
 */
const MESSAGE_TAG = '__SESSION_RECORDER_NETWORK__';

export function installNetworkBridge({ getState, emit, getProfile: _getProfile }) {
  // Signal the page-world script to stop buffering and send future events via postMessage.
  // Must be set before addEventListener so we never miss a message posted in the same tick.
  window.__SESSION_RECORDER_LISTENER_READY__ = true;

  window.addEventListener('message', (ev) => {
    if (ev.source !== window) return;
    if (!ev.data || !ev.data[MESSAGE_TAG]) return;
    if (!getState().isRecording) return;
    emit(ev.data.event);
  });
}
