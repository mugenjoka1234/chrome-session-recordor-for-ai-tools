import { describe, it, expect } from 'vitest';
import { getSessionsDir, getSessionDir, safeProfileName, screenshotFileFor, DEFAULT_PROFILE } from '../cli/lib/storage.js';

describe('storage', () => {
  it('safeProfileName accepts bundled profile names unchanged', () => {
    for (const n of ['example-store', 'example-migrations', 'tailwind-generic', 'custom', 'my.profile_v2']) {
      expect(safeProfileName(n)).toBe(n);
    }
  });

  it('safeProfileName rejects traversing or non-string names', () => {
    for (const n of ['../../etc', '..', '.', 'a/b', 'a\\b', '', null, undefined, 42, '.hidden', '-flag']) {
      expect(safeProfileName(n)).toBe(DEFAULT_PROFILE);
    }
  });

  it('screenshotFileFor only builds paths from non-negative integer ids', () => {
    expect(screenshotFileFor(7)).toBe('screenshots/0007.png');
    expect(screenshotFileFor(12345)).toBe('screenshots/12345.png');
    for (const bad of ['../../x', '7/..', -1, 1.5, 'abc', null, undefined, '']) {
      expect(screenshotFileFor(bad)).toBeNull();
    }
  });

  it('getSessionsDir returns a non-empty string path', () => {
    const dir = getSessionsDir('example-store');
    expect(typeof dir).toBe('string');
    expect(dir.length).toBeGreaterThan(0);
    expect(dir).toContain('session-recorder');
    expect(dir).toContain('example-store');
  });

  it('getSessionDir appends slug under profile dir', () => {
    const dir = getSessionDir('example-store', '2026-05-07T14-33-test-slug-abc1');
    expect(dir).toContain('example-store');
    expect(dir).toContain('2026-05-07T14-33-test-slug-abc1');
  });

  it('getSessionsDir uses OS-standard data path', () => {
    const dir = getSessionsDir('myprofile');
    expect(dir).not.toContain('Documents/GitHub/session-recorder/sessions');
  });
});
