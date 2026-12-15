import { describe, it, expect } from 'vitest';
import { buildBundleHtml, buildUserStory } from '../cli/lib/bundler.js';

describe('buildBundleHtml', () => {
  it('returns a string containing HTML doctype', () => {
    const html = buildBundleHtml({
      meta: { sessionId: 'sess-1', intent: 'Test session', profile: 'example-store', profileVersion: 1,
               recording: { startedAt: '2026-05-07T14:33:00Z', durationMs: 60000 } },
      events: [
        { id: 1, type: 'click', timestamp: '2026-05-07T14:33:01Z', url: 'https://example.com', extensions: {} },
        { id: 2, type: 'session-end', timestamp: '2026-05-07T14:34:00Z', maxIdSeen: 1, extensions: {} }
      ],
      findings: [],
      screenshotMap: {},
      linked: false,
    });
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('sess-1');
    expect(html).toContain('Test session');
    expect(html).toContain('click');
  });

  it('inlines screenshot as data URI in portable mode', () => {
    const fakeB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const html = buildBundleHtml({
      meta: { sessionId: 'sess-2', intent: '', profile: 'example-store', profileVersion: 1,
               recording: { startedAt: '2026-05-07T14:33:00Z', durationMs: 5000 } },
      events: [
        { id: 1, type: 'click', timestamp: '2026-05-07T14:33:01Z', screenshotRef: 'screenshots/0001.png', extensions: {} }
      ],
      findings: [],
      screenshotMap: { 'screenshots/0001.png': `data:image/png;base64,${fakeB64}` },
      linked: false,
    });
    expect(html).toContain('data:image/png;base64,');
  });

  it('includes Steps to Reproduce panel in output', () => {
    const html = buildBundleHtml({
      meta: { sessionId: 's3', intent: 'test', profile: 'p', profileVersion: 1,
               recording: { startedAt: '2026-01-01T00:00:00Z', durationMs: 1000 } },
      events: [
        { id: 1, type: 'navigation', url: 'https://example.com/products' },
        { id: 2, type: 'click', url: 'https://example.com/products',
          target: { role: 'button', name: 'Add product' } },
        { id: 3, type: 'click', url: 'https://example.com/products',
          target: { role: 'button', name: 'Save' } }
      ],
      findings: [], screenshotMap: {}, linked: false
    });
    expect(html).toContain('Steps to Reproduce');
    expect(html).toContain('Add product');
    expect(html).toContain('Save');
  });

  it('links story steps to timeline event IDs', () => {
    const html = buildBundleHtml({
      meta: { sessionId: 's4', intent: 'test', profile: 'p', profileVersion: 1,
               recording: { startedAt: '2026-01-01T00:00:00Z', durationMs: 1000 } },
      events: [
        { id: 7, type: 'click', url: 'https://example.com/',
          target: { role: 'button', name: 'Go' } }
      ],
      findings: [], screenshotMap: {}, linked: false
    });
    expect(html).toContain('href="#e-7"');
    expect(html).toContain('id="e-7"');
  });

  it('shows "No user actions recorded" when no story steps exist', () => {
    const html = buildBundleHtml({
      meta: { sessionId: 's5', intent: 'test', profile: 'p', profileVersion: 1,
               recording: { startedAt: '2026-01-01T00:00:00Z', durationMs: 1000 } },
      events: [
        { id: 1, type: 'session-start', url: '' },
        { id: 2, type: 'session-end', url: '' }
      ],
      findings: [], screenshotMap: {}, linked: false
    });
    expect(html).toContain('No user actions recorded');
  });

  it('escapes XSS in story step labels (target.name with HTML)', () => {
    const html = buildBundleHtml({
      meta: { sessionId: 's6', intent: 'test', profile: 'p', profileVersion: 1,
               recording: { startedAt: '2026-01-01T00:00:00Z', durationMs: 1000 } },
      events: [
        { id: 1, type: 'click', url: 'https://example.com/',
          target: { role: 'button', name: '<script>alert(1)</script>' } }
      ],
      findings: [], screenshotMap: {}, linked: false
    });
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('starts story panel collapsed when fewer than 2 non-navigation steps', () => {
    const html = buildBundleHtml({
      meta: { sessionId: 's7', intent: 'test', profile: 'p', profileVersion: 1,
               recording: { startedAt: '2026-01-01T00:00:00Z', durationMs: 1000 } },
      events: [
        { id: 1, type: 'navigation', url: 'https://example.com/products' }
      ],
      findings: [], screenshotMap: {}, linked: false
    });
    expect(html).toContain('story-collapsed');
  });

  it('starts story panel expanded when 2+ non-navigation steps exist', () => {
    const html = buildBundleHtml({
      meta: { sessionId: 's8', intent: 'test', profile: 'p', profileVersion: 1,
               recording: { startedAt: '2026-01-01T00:00:00Z', durationMs: 1000 } },
      events: [
        { id: 1, type: 'click', url: 'https://example.com/',
          target: { role: 'button', name: 'A' } },
        { id: 2, type: 'click', url: 'https://example.com/',
          target: { role: 'button', name: 'B' } }
      ],
      findings: [], screenshotMap: {}, linked: false
    });
    // story-body should NOT have story-collapsed class
    expect(html).toMatch(/id="story-body"[^>]*>/);
    expect(html).not.toContain('class="story-body story-collapsed"');
  });

  it('adds id attribute to timeline event divs', () => {
    const html = buildBundleHtml({
      meta: { sessionId: 's9', intent: 'test', profile: 'p', profileVersion: 1,
               recording: { startedAt: '2026-01-01T00:00:00Z', durationMs: 1000 } },
      events: [
        { id: 42, type: 'click', timestamp: '2026-01-01T00:00:01Z',
          url: 'https://example.com/', extensions: {} }
      ],
      findings: [], screenshotMap: {}, linked: false
    });
    expect(html).toContain('id="e-42"');
  });
});

describe('buildUserStory', () => {
  it('returns empty array for empty events', () => {
    expect(buildUserStory([])).toEqual([]);
  });

  it('emits page header for navigation event, not a numbered step', () => {
    const steps = buildUserStory([
      { id: 1, type: 'navigation', url: 'https://example.com/products' }
    ]);
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ isPageHeader: true, label: '/products', eventId: null });
  });

  it('emits click step when target.name exists', () => {
    const steps = buildUserStory([
      { id: 2, type: 'click', url: 'https://example.com/products',
        target: { role: 'button', name: 'Save' } }
    ]);
    const step = steps.find(s => !s.isPageHeader);
    expect(step).toMatchObject({ label: 'Clicked button "Save"', eventId: 2,
      isPageHeader: false, stepType: 'click' });
  });

  it('emits click step using role when name is absent', () => {
    const steps = buildUserStory([
      { id: 3, type: 'click', url: 'https://example.com/',
        target: { role: 'checkbox' } }
    ]);
    const step = steps.find(s => !s.isPageHeader);
    expect(step).toMatchObject({ stepType: 'click' });
    expect(step.label).toContain('checkbox');
  });

  it('skips click when target has no name or role', () => {
    const steps = buildUserStory([
      { id: 4, type: 'click', url: 'https://example.com/', target: {} }
    ]);
    expect(steps.filter(s => !s.isPageHeader)).toHaveLength(0);
  });

  it('skips click when target is null', () => {
    expect(() => buildUserStory([
      { id: 5, type: 'click', url: 'https://example.com/', target: null }
    ])).not.toThrow();
    const steps = buildUserStory([
      { id: 5, type: 'click', url: 'https://example.com/', target: null }
    ]);
    expect(steps.filter(s => !s.isPageHeader)).toHaveLength(0);
  });

  it('emits input-pause step with valueLength', () => {
    const steps = buildUserStory([
      { id: 6, type: 'input-pause', url: 'https://example.com/',
        target: { role: 'textbox', name: 'Search' }, valueLength: 8 }
    ]);
    const step = steps.find(s => !s.isPageHeader);
    expect(step).toMatchObject({ label: 'Typed in "Search" (8 chars)', stepType: 'input' });
  });

  it('skips input-pause when target has no name or role', () => {
    const steps = buildUserStory([
      { id: 7, type: 'input-pause', url: 'https://example.com/', target: {}, valueLength: 3 }
    ]);
    expect(steps.filter(s => !s.isPageHeader)).toHaveLength(0);
  });

  it('emits change step for select role', () => {
    const steps = buildUserStory([
      { id: 8, type: 'change', url: 'https://example.com/',
        target: { role: 'select', name: 'Category' }, value: 'Apparel' }
    ]);
    const step = steps.find(s => !s.isPageHeader);
    expect(step).toMatchObject({ label: 'Selected "Apparel" from "Category"', stepType: 'change' });
  });

  it('emits change step for checkbox toggled on', () => {
    const steps = buildUserStory([
      { id: 9, type: 'change', url: 'https://example.com/',
        target: { role: 'checkbox', name: 'Enable inventory' }, value: true }
    ]);
    const step = steps.find(s => !s.isPageHeader);
    expect(step).toMatchObject({ label: 'Toggled "Enable inventory" on', stepType: 'change' });
  });

  it('emits change step for checkbox toggled off', () => {
    const steps = buildUserStory([
      { id: 10, type: 'change', url: 'https://example.com/',
        target: { role: 'checkbox', name: 'Enable inventory' }, value: false }
    ]);
    const step = steps.find(s => !s.isPageHeader);
    expect(step.label).toBe('Toggled "Enable inventory" off');
  });

  it('skips change event for non-select/checkbox/radio role', () => {
    const steps = buildUserStory([
      { id: 11, type: 'change', url: 'https://example.com/',
        target: { role: 'textbox', name: 'Search' }, value: 'foo' }
    ]);
    expect(steps.filter(s => !s.isPageHeader)).toHaveLength(0);
  });

  it('emits submit step', () => {
    const steps = buildUserStory([
      { id: 12, type: 'submit', url: 'https://example.com/',
        target: { name: 'Login form' } }
    ]);
    const step = steps.find(s => !s.isPageHeader);
    expect(step).toMatchObject({ label: 'Submitted form "Login form"', stepType: 'submit' });
  });

  it('emits checkpoint step', () => {
    const steps = buildUserStory([
      { id: 13, type: 'checkpoint', url: 'https://example.com/', note: 'About to submit' }
    ]);
    const step = steps.find(s => !s.isPageHeader);
    expect(step).toMatchObject({ label: '📍 "About to submit"', stepType: 'checkpoint' });
  });

  it('emits js-error step', () => {
    const steps = buildUserStory([
      { id: 14, type: 'js-error', url: 'https://example.com/',
        message: 'Cannot read properties of undefined' }
    ]);
    const step = steps.find(s => !s.isPageHeader);
    expect(step).toMatchObject({ label: '⚠ Error: Cannot read properties of undefined',
      stepType: 'error' });
  });

  it('emits promise-error step', () => {
    const steps = buildUserStory([
      { id: 15, type: 'promise-error', url: 'https://example.com/', reason: 'Network failure' }
    ]);
    const step = steps.find(s => !s.isPageHeader);
    expect(step).toMatchObject({ label: '⚠ Unhandled rejection: Network failure', stepType: 'error' });
  });

  it('skips network-response errors from story steps (they appear in Findings instead)', () => {
    const steps = buildUserStory([
      { id: 16, type: 'network-response', url: 'https://api.example.com/products',
        method: 'POST', status: 422 },
      { id: 17, type: 'network-response', url: 'https://api.example.com/x',
        status: 'error', errorMessage: 'Failed to fetch' },
      { id: 18, type: 'network-response', url: 'https://api.example.com/products', status: 200 }
    ]);
    expect(steps.filter(s => !s.isPageHeader && s.stepType !== 'outcome-error' && s.stepType !== 'outcome-ok')).toHaveLength(0);
  });

  it('adds outcome-error step when session has API errors', () => {
    const steps = buildUserStory([
      { id: 1, type: 'click', url: 'https://example.com/', target: { role: 'button', name: 'Go' } },
      { id: 2, type: 'network-response', url: 'https://api.example.com/', status: 401 }
    ]);
    const outcome = steps.find(s => s.stepType === 'outcome-error');
    expect(outcome).toBeDefined();
    expect(outcome.label).toContain('error');
  });

  it('adds outcome-ok step when session has no errors', () => {
    const steps = buildUserStory([
      { id: 1, type: 'click', url: 'https://example.com/', target: { role: 'button', name: 'Go' } }
    ]);
    const outcome = steps.find(s => s.stepType === 'outcome-ok');
    expect(outcome).toBeDefined();
    expect(outcome.label).toContain('✓');
  });

  it('collapses consecutive input-pause events on same field into one step', () => {
    const steps = buildUserStory([
      { id: 1, type: 'input-pause', url: 'https://example.com/',
        target: { role: 'textbox', name: 'Price' }, valueLength: 1 },
      { id: 2, type: 'input-pause', url: 'https://example.com/',
        target: { role: 'textbox', name: 'Price' }, valueLength: 3 }
    ]);
    const inputSteps = steps.filter(s => s.stepType === 'input');
    expect(inputSteps).toHaveLength(1);
    expect(inputSteps[0].eventId).toBe(2); // keeps the latest
    expect(inputSteps[0].label).toBe('Typed in "Price" (3 chars)');
  });

  it('does not collapse input-pause on different fields', () => {
    const steps = buildUserStory([
      { id: 1, type: 'input-pause', url: 'https://example.com/',
        target: { role: 'textbox', name: 'Name' }, valueLength: 5 },
      { id: 2, type: 'input-pause', url: 'https://example.com/',
        target: { role: 'textbox', name: 'Price' }, valueLength: 3 }
    ]);
    expect(steps.filter(s => s.stepType === 'input')).toHaveLength(2);
  });

  it('skips scroll, session-start, session-end, keyboard-* events', () => {
    const steps = buildUserStory([
      { id: 1, type: 'scroll', url: 'https://example.com/' },
      { id: 2, type: 'session-start', url: '' },
      { id: 3, type: 'session-end', url: '' },
      { id: 4, type: 'keyboard-escape', url: 'https://example.com/' },
      { id: 5, type: 'keyboard-shortcut', url: 'https://example.com/' }
    ]);
    expect(steps.filter(s => !s.isPageHeader)).toHaveLength(0);
  });

  it('groups steps by page — new header when URL path changes', () => {
    const steps = buildUserStory([
      { id: 1, type: 'navigation', url: 'https://example.com/products' },
      { id: 2, type: 'click', url: 'https://example.com/products',
        target: { role: 'button', name: 'Add' } },
      { id: 3, type: 'navigation', url: 'https://example.com/checkout' },
      { id: 4, type: 'click', url: 'https://example.com/checkout',
        target: { role: 'button', name: 'Pay' } }
    ]);
    expect(steps[0]).toMatchObject({ isPageHeader: true, label: '/products' });
    expect(steps[1]).toMatchObject({ isPageHeader: false, label: 'Clicked button "Add"' });
    expect(steps[2]).toMatchObject({ isPageHeader: true, label: '/checkout' });
    expect(steps[3]).toMatchObject({ isPageHeader: false, label: 'Clicked button "Pay"' });
  });

  it('emits initial page header for first action even without a navigation event', () => {
    const steps = buildUserStory([
      { id: 1, type: 'click', url: 'https://example.com/checkout',
        target: { role: 'button', name: 'Pay' } }
    ]);
    expect(steps[0]).toMatchObject({ isPageHeader: true, label: '/checkout' });
    expect(steps[1]).toMatchObject({ isPageHeader: false });
  });

  it('does not emit duplicate page header for same path', () => {
    const steps = buildUserStory([
      { id: 1, type: 'navigation', url: 'https://example.com/products' },
      { id: 2, type: 'navigation', url: 'https://example.com/products' },
      { id: 3, type: 'click', url: 'https://example.com/products',
        target: { role: 'button', name: 'Add' } }
    ]);
    expect(steps.filter(s => s.isPageHeader)).toHaveLength(1);
  });

  it('caps long strings with ellipsis at 60 chars for names', () => {
    const longName = 'A'.repeat(70);
    const steps = buildUserStory([
      { id: 1, type: 'click', url: 'https://example.com/',
        target: { role: 'button', name: longName } }
    ]);
    const step = steps.find(s => !s.isPageHeader);
    expect(step.label).toBe('Clicked button "' + 'A'.repeat(60) + '…"');
  });

  it('caps checkpoint note at 80 chars with ellipsis', () => {
    const longNote = 'B'.repeat(90);
    const steps = buildUserStory([
      { id: 1, type: 'checkpoint', url: 'https://example.com/', note: longNote }
    ]);
    const step = steps.find(s => !s.isPageHeader);
    expect(step.label).toBe('📍 "' + 'B'.repeat(80) + '…"');
  });

  it('emits change step for radio role', () => {
    const steps = buildUserStory([
      { id: 1, type: 'change', url: 'https://example.com/',
        target: { role: 'radio', name: 'Ship to store' }, value: true }
    ]);
    const step = steps.find(s => !s.isPageHeader);
    expect(step).toMatchObject({ stepType: 'change' });
    expect(step.label).toContain('Ship to store');
  });

  it('handles malformed URL without throwing', () => {
    expect(() => buildUserStory([
      { id: 1, type: 'navigation', url: 'chrome-extension://abc/popup.html' }
    ])).not.toThrow();
    expect(() => buildUserStory([
      { id: 2, type: 'navigation', url: undefined }
    ])).not.toThrow();
  });

  it('returns plain text labels — no HTML in output', () => {
    const steps = buildUserStory([
      { id: 1, type: 'click', url: 'https://example.com/',
        target: { role: 'button', name: '<script>alert(1)</script>' } }
    ]);
    const step = steps.find(s => !s.isPageHeader);
    // buildUserStory returns raw text; the caller escapes it
    expect(step.label).toContain('<script>');
  });
});
