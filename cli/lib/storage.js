/**
 * @file OS-standard storage paths for session recordings.
 * Uses env-paths to resolve per-OS data directories so sessions are
 * never inside the git repo.
 */
import envPaths from 'env-paths';
import { join } from 'node:path';

const { data: DATA_ROOT } = envPaths('session-recorder', { suffix: '' });

export const DEFAULT_PROFILE = 'tailwind-generic';

// Profile names become a directory segment under sessions/. Session JSONL is
// browser-supplied (page-world scripts can inject events, including a
// session-start carrying `profile`), so only a single non-traversing segment
// is accepted. Mirrored in native-host/session-recorder-host.js.
const SAFE_PROFILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * Returns `name` if it is a safe single path segment, else DEFAULT_PROFILE.
 * @param {unknown} name
 * @returns {string}
 */
export function safeProfileName(name) {
  return (typeof name === 'string' && SAFE_PROFILE_RE.test(name)) ? name : DEFAULT_PROFILE;
}

/**
 * Relative screenshot path for an event id, or null when the id is not a
 * non-negative integer (page-supplied `_overrideId` strings could otherwise
 * escape screenshots/ via `..`).
 * @param {unknown} id
 * @returns {string|null}
 */
export function screenshotFileFor(id) {
  const s = String(id);
  return /^[0-9]+$/.test(s) ? `screenshots/${s.padStart(4, '0')}.png` : null;
}

/**
 * Root sessions directory for a given profile.
 * @param {string} profileName
 * @returns {string} absolute path
 */
export function getSessionsDir(profileName) {
  return join(DATA_ROOT, 'sessions', profileName);
}

/**
 * Directory for a specific session.
 * @param {string} profileName
 * @param {string} sessionSlug  e.g. "2026-05-07T14-33-test-slug-abc1"
 * @returns {string} absolute path
 */
export function getSessionDir(profileName, sessionSlug) {
  return join(getSessionsDir(profileName), sessionSlug);
}

/** The data root (exposed for advanced use). */
export { DATA_ROOT };
