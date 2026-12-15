/**
 * @file Checkpoint hotkey handler. Default: Ctrl+Shift+K.
 * Emits a checkpoint event with press timestamp; anchor resolution happens at analysis time.
 */

export function installCheckpointHotkey({ getState, emit, getProfile }) {
  function parseHotkey(s) {
    if (!s) return { ctrl: true, shift: true, key: 'k' };
    const parts = s.split('+').map(p => p.trim().toLowerCase());
    return {
      ctrl: parts.includes('ctrl'),
      shift: parts.includes('shift'),
      alt: parts.includes('alt'),
      meta: parts.includes('meta'),
      key: parts.find(p => !['ctrl', 'shift', 'alt', 'meta'].includes(p)) || 'k'
    };
  }

  document.addEventListener('keydown', async (e) => {
    if (!getState().isRecording) return;
    const cfg = parseHotkey(getProfile()?.checkpointHotkey);
    if (e.ctrlKey !== cfg.ctrl) return;
    if (e.shiftKey !== cfg.shift) return;
    if ((e.altKey || false) !== (cfg.alt || false)) return;
    if ((e.metaKey || false) !== (cfg.meta || false)) return;
    if (e.key.toLowerCase() !== cfg.key) return;

    e.preventDefault();
    const raw = prompt('Checkpoint label: "bug", "expected", or "note"?', 'bug');
    if (!raw) return;
    const normalized = raw.trim().toLowerCase();
    const label = ['bug', 'expected', 'note'].includes(normalized) ? normalized : 'note';
    const note = prompt('Optional note:', '') || '';

    // Option B: request a CDP snapshot from the native host at this exact moment.
    // Fire-and-forget with a short timeout — if agent-browser is unavailable or
    // Chrome wasn't launched with --remote-debugging-port, cdp stays null and
    // the checkpoint lands normally. No UX impact either way.
    let cdp = null;
    try {
      const response = await Promise.race([
        chrome.runtime.sendMessage({ type: 'CDP_SNAPSHOT_REQUEST' }),
        new Promise(resolve => setTimeout(() => resolve(null), 2000)),
      ]);
      cdp = response?.cdp ?? null;
    } catch { /* native host not running or agent-browser unavailable */ }

    emit({
      type: 'checkpoint',
      label,
      note,
      source: 'hotkey',
      takeScreenshot: true,
      ...(cdp ? { cdp } : {}),  // only add the block when data is present
    });
  }, true);
}
