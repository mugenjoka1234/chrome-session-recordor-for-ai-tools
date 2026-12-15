import { describe, it, expect } from 'vitest';
import { KNOWN_NOISE, isKnownNoise } from '../rules/known-noise.js';

describe('isKnownNoise', () => {
  it('matches the migrated extension-messaging suppression', () => {
    expect(isKnownNoise('Error: Receiving end does not exist.')).toBe(true);
  });

  it('matches the ResizeObserver loop warning', () => {
    expect(isKnownNoise('ResizeObserver loop completed with undelivered notifications.')).toBe(true);
  });

  it('matches generic cross-origin Script error', () => {
    expect(isKnownNoise('Script error.')).toBe(true);
  });

  it('is case-insensitive', () => {
    expect(isKnownNoise('SCRIPT ERROR.')).toBe(true);
    expect(isKnownNoise('resizeobserver loop completed with undelivered notifications.')).toBe(true);
  });

  it('does not match a genuine, unrelated error', () => {
    expect(isKnownNoise("Cannot read properties of undefined (reading 'attributes')")).toBe(false);
  });

  it('returns false for empty/missing messages', () => {
    expect(isKnownNoise(undefined)).toBe(false);
    expect(isKnownNoise(null)).toBe(false);
    expect(isKnownNoise('')).toBe(false);
  });

  it('every entry has an id, reason, and exceptionNote', () => {
    for (const entry of KNOWN_NOISE) {
      expect(entry.id).toBeTruthy();
      expect(entry.match).toBeTruthy();
      expect(entry.reason).toBeTruthy();
      expect(entry.exceptionNote).toBeTruthy();
    }
  });
});
