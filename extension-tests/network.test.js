import { describe, it, expect, beforeEach } from 'vitest';
import {
  redactBody, redactHeaders,
  installFetchPatch, installXHRPatch,
  _resetForTest, _getFetchCfg, _getXhrCfg
} from '../extension/injected/patches.js';

describe('redactBody', () => {
  it('redacts matching fields in JSON body', () => {
    const body = JSON.stringify({ password: 'secret', name: 'Alice' });
    const redacted = redactBody(body, ['password']);
    expect(redacted).toContain('[redacted]');
    expect(redacted).toContain('Alice');
  });

  it('truncates non-JSON bodies beyond maxBytes', () => {
    const body = 'x'.repeat(100000);
    const result = redactBody(body, [], 1024);
    expect(result.length).toBeLessThanOrEqual(1030);
  });

  it('returns undefined for null body', () => {
    expect(redactBody(null, [])).toBeUndefined();
  });
});

describe('redactHeaders', () => {
  it('redacts listed headers case-insensitively', () => {
    const h = { Authorization: 'Bearer xyz', 'x-custom': 'v' };
    const out = redactHeaders(h, ['authorization']);
    expect(out.Authorization).toBe('[redacted]');
    expect(out['x-custom']).toBe('v');
  });
});

// ── installFetchPatch — idempotency ───────────────────────────────────────────

describe('installFetchPatch — idempotency', () => {
  beforeEach(() => {
    _resetForTest();
    globalThis.fetch = async () => ({ ok: true, status: 200 });
  });

  it('installs a wrapper on first call', () => {
    const original = globalThis.fetch;
    installFetchPatch({ emit: () => {}, profile: null });
    expect(globalThis.fetch).not.toBe(original);
    expect(typeof globalThis.fetch).toBe('function');
  });

  it('does not double-wrap on second call', () => {
    installFetchPatch({ emit: () => {}, profile: null });
    const afterFirst = globalThis.fetch;
    installFetchPatch({ emit: () => {}, profile: { network: { capture: 'full' } } });
    expect(globalThis.fetch).toBe(afterFirst);
  });

  it('does not double-wrap on third call (profile message path)', () => {
    const emit = () => {};
    installFetchPatch({ emit, profile: null });
    const afterFirst = globalThis.fetch;
    installFetchPatch({ emit, profile: { network: { capture: 'full' } } });
    installFetchPatch({ emit, profile: null });
    expect(globalThis.fetch).toBe(afterFirst);
  });

  it('updates cfg at invocation time after profile reconfiguration', () => {
    installFetchPatch({ emit: () => {}, profile: null });
    expect(_getFetchCfg().capture).toBe('full'); // safe default
    installFetchPatch({ emit: () => {}, profile: { network: { capture: 'envelope' } } });
    expect(_getFetchCfg().capture).toBe('envelope'); // updated in place
  });

  it('_resetForTest restores original fetch', () => {
    const original = globalThis.fetch;
    installFetchPatch({ emit: () => {}, profile: null });
    expect(globalThis.fetch).not.toBe(original);
    _resetForTest();
    expect(globalThis.fetch).toBe(original);
  });
});

// ── installXHRPatch — idempotency ─────────────────────────────────────────────

describe('installXHRPatch — idempotency', () => {
  beforeEach(() => {
    _resetForTest();
    globalThis.XMLHttpRequest = class {
      open(m, u) { this._m = m; this._u = u; }
      send() {}
      setRequestHeader() {}
      addEventListener() {}
      getAllResponseHeaders() { return ''; }
    };
  });

  it('installs a subclass on first call', () => {
    const Original = globalThis.XMLHttpRequest;
    installXHRPatch({ emit: () => {}, profile: null });
    expect(globalThis.XMLHttpRequest).not.toBe(Original);
  });

  it('does not re-subclass on second call', () => {
    installXHRPatch({ emit: () => {}, profile: null });
    const afterFirst = globalThis.XMLHttpRequest;
    installXHRPatch({ emit: () => {}, profile: { network: { capture: 'full' } } });
    expect(globalThis.XMLHttpRequest).toBe(afterFirst);
  });

  it('updates cfg at invocation time after profile reconfiguration', () => {
    installXHRPatch({ emit: () => {}, profile: null });
    expect(_getXhrCfg().capture).toBe('full');
    installXHRPatch({ emit: () => {}, profile: { network: { capture: 'envelope' } } });
    expect(_getXhrCfg().capture).toBe('envelope');
  });

  it('_resetForTest restores original XMLHttpRequest', () => {
    const Original = globalThis.XMLHttpRequest;
    installXHRPatch({ emit: () => {}, profile: null });
    _resetForTest();
    expect(globalThis.XMLHttpRequest).toBe(Original);
  });
});
