import { describe, it, expect } from 'vitest';
import { runDetectors } from '../cli/lib/detector.js';
import { RULES } from '../rules/core.js';

describe('runDetectors', () => {
  it('returns empty array when no patterns match', () => {
    const events = [{ type: 'click', id: 1, timestamp: '2026-05-07T14:33:03Z' }];
    expect(runDetectors(events, RULES)).toEqual([]);
  });

  it('detects FRICTION_REPEATED_CLICKS on 3+ same-target clicks without success', () => {
    const t = (sec) => new Date(Date.UTC(2026, 4, 7, 14, 33, sec)).toISOString();
    const events = [
      { type: 'click', id: 1, timestamp: t(0), target: { cssPath: 'button.save', name: 'Save' }, label: 'Clicked: Save' },
      { type: 'click', id: 2, timestamp: t(3), target: { cssPath: 'button.save', name: 'Save' }, label: 'Clicked: Save' },
      { type: 'click', id: 3, timestamp: t(6), target: { cssPath: 'button.save', name: 'Save' }, label: 'Clicked: Save' },
    ];
    const signals = runDetectors(events, RULES);
    expect(signals.some(s => s.patternId === 'FRICTION_REPEATED_CLICKS')).toBe(true);
  });

  it('detects JS_RUNTIME_ERROR on js-error events', () => {
    const events = [
      { type: 'js-error', id: 5, timestamp: '2026-05-07T14:33:05Z', message: 'Cannot read property x of undefined' }
    ];
    const signals = runDetectors(events, RULES);
    expect(signals.some(s => s.patternId === 'JS_RUNTIME_ERROR')).toBe(true);
  });

  it('does NOT detect JS_RUNTIME_ERROR for a known-benign ResizeObserver warning', () => {
    const events = [
      { type: 'js-error', id: 5, timestamp: '2026-05-07T14:33:05Z', message: 'ResizeObserver loop completed with undelivered notifications.' }
    ];
    const signals = runDetectors(events, RULES);
    expect(signals.some(s => s.patternId === 'JS_RUNTIME_ERROR')).toBe(false);
  });

  it('detects SILENT_FAILURE when errors present but no success', () => {
    const events = [
      { type: 'ui-error', id: 1, timestamp: '2026-05-07T14:33:03Z', label: 'Error' },
      { type: 'session-end', id: 2, timestamp: '2026-05-07T14:33:10Z' },
    ];
    const signals = runDetectors(events, RULES);
    expect(signals.some(s => s.patternId === 'SILENT_FAILURE')).toBe(true);
  });

  it('does NOT detect SILENT_FAILURE when success also present', () => {
    const events = [
      { type: 'ui-error', id: 1, timestamp: '2026-05-07T14:33:03Z', label: 'Error' },
      { type: 'ui-success', id: 2, timestamp: '2026-05-07T14:33:05Z', label: 'Saved' },
    ];
    const signals = runDetectors(events, RULES);
    expect(signals.some(s => s.patternId === 'SILENT_FAILURE')).toBe(false);
  });
});
