import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostOf, pickAuthFile, expiryReport, toCdpCookie, parseDebugPorts, targetUrl, browserWsPath, sameHost } from '../cli/commands/debug.js';

describe('hostOf', () => {
  it('accepts bare host or full URL', () => {
    expect(hostOf('shop.test.example.com')).toBe('shop.test.example.com');
    expect(hostOf('https://shop.test.example.com/products?x=1')).toBe('shop.test.example.com');
  });
});

describe('pickAuthFile', () => {
  const dir = mkdtempSync(join(tmpdir(), 'auth-'));
  writeFileSync(join(dir, 'a-b-com.json'), '{}');
  writeFileSync(join(dir, 'c-d-com.json'), '{}');
  utimesSync(join(dir, 'a-b-com.json'), 1000, 1000);

  it('matches host by dashed filename', () => {
    expect(pickAuthFile(dir, 'a.b.com')).toBe(join(dir, 'a-b-com.json'));
    expect(pickAuthFile(dir, 'https://a.b.com/x')).toBe(join(dir, 'a-b-com.json'));
  });
  it('returns null for unknown host or missing dir', () => {
    expect(pickAuthFile(dir, 'nope.com')).toBeNull();
    expect(pickAuthFile(join(dir, 'missing'), null)).toBeNull();
  });
  it('picks the newest file when no host given', () => {
    expect(pickAuthFile(dir)).toBe(join(dir, 'c-d-com.json'));
  });
});

describe('expiryReport', () => {
  it('ignores session cookies (expires -1) and counts only persistent ones', () => {
    const state = { cookies: [{ expires: -1 }, { expires: 100 }, { expires: 5000 }] };
    expect(expiryReport(state, 1000)).toEqual({ persistent: 2, expired: 1 });
  });
});

describe('toCdpCookie', () => {
  it('drops expires for session cookies and keeps valid sameSite', () => {
    const c = toCdpCookie({ name: 'n', value: 'v', domain: '.x.com', path: '/', expires: -1, secure: true, httpOnly: false, sameSite: 'Lax' });
    expect(c).toEqual({ name: 'n', value: 'v', domain: '.x.com', path: '/', secure: true, httpOnly: false, sameSite: 'Lax' });
    expect(toCdpCookie({ name: 'n', value: 'v', domain: 'x.com', expires: 99 }).expires).toBe(99);
  });
});

describe('parseDebugPorts', () => {
  const ps = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --user-data-dir=/Users/me/.session-recorder/chrome-debug --remote-debugging-port=9333',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    'chromium --remote-debugging-port=0 --user-data-dir="/tmp/with space"',
    'chromium --remote-debugging-port=9444',
  ].join('\n');
  it('finds explicit ports, skips port 0 and non-debug Chrome', () => {
    expect(parseDebugPorts(ps)).toEqual([
      { port: 9333, userDataDir: '/Users/me/.session-recorder/chrome-debug' },
      { port: 9444, userDataDir: null },
    ]);
  });
});

describe('targetUrl', () => {
  it('prefers explicit URL, then first origin, then cookie domain', () => {
    const s = { cookies: [{ domain: '.x.com' }], origins: [{ origin: 'https://o.x.com' }] };
    expect(targetUrl('https://y.com/p', s)).toBe('https://y.com/p');
    expect(targetUrl('x.com', s)).toBe('https://o.x.com');
    expect(targetUrl(undefined, { cookies: [{ domain: '.x.com' }] })).toBe('https://x.com');
  });
});

describe('browserWsPath', () => {
  it('keeps only a Chrome browser-target path, whatever host the URL names', () => {
    expect(browserWsPath('ws://evil.example:9/devtools/browser/abc-123')).toBe('/devtools/browser/abc-123');
    expect(browserWsPath('ws://127.0.0.1:9333/devtools/page/abc')).toBeNull();
    expect(browserWsPath('ws://x/devtools/browser/a/../../b')).toBeNull();
    expect(browserWsPath(undefined)).toBeNull();
  });
});

describe('sameHost', () => {
  it('treats a path change as signed in and a cross-host redirect as signed out', () => {
    expect(sameHost('https://builder.example.com', 'https://builder.example.com/develop/abc?siteId=1')).toBe(true);
    expect(sameHost('https://builder.example.com', 'https://sso.test.example.com/?app=x')).toBe(false);
    expect(sameHost('https://a.com', 'not a url')).toBe(false);
  });
});
