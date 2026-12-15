/**
 * @file Page-world monkey patches for fetch/XHR.
 * Emits network-request and network-response via window.postMessage with a tagged shape.
 *
 * Installed as a `world: MAIN`, `run_at: document_start` manifest content script so
 * interceptors are active before any page JS runs. Config is updated when the content
 * script sends __SESSION_RECORDER_SET_PROFILE__ at document_idle.
 */

const MESSAGE_TAG = '__SESSION_RECORDER_NETWORK__';
let requestCounter = 0;

export function redactBody(body, fields, maxBytes = 32768) {
  if (body == null) return undefined;
  let s = typeof body === 'string' ? body : String(body);
  try {
    const parsed = JSON.parse(s);
    const redact = (o) => {
      if (o && typeof o === 'object') {
        for (const k of Object.keys(o)) {
          if (fields.some(f => f.toLowerCase() === k.toLowerCase())) o[k] = '[redacted]';
          else redact(o[k]);
        }
      }
    };
    redact(parsed);
    s = JSON.stringify(parsed);
  } catch {
    // not JSON; pass through
  }
  if (s.length > maxBytes) s = s.slice(0, maxBytes) + '…';
  return s;
}

export function redactHeaders(headers, redactList) {
  const result = {};
  const lower = new Set(redactList.map(x => x.toLowerCase()));
  for (const [k, v] of Object.entries(headers)) {
    result[k] = lower.has(k.toLowerCase()) ? '[redacted]' : v;
  }
  return result;
}

function headersToObject(h) {
  if (!h) return {};
  if (typeof Headers !== 'undefined' && h instanceof Headers) {
    const o = {};
    h.forEach((v, k) => { o[k] = v; });
    return o;
  }
  if (Array.isArray(h)) return Object.fromEntries(h);
  return { ...h };
}

const SAFE_REDACT_HEADERS = ['authorization','cookie','set-cookie','proxy-authorization',
  'x-api-key','x-auth-token','x-csrf-token','x-forwarded-for'];
const SAFE_REDACT_FIELDS  = ['password','token','secret','apiKey','api_key','accessToken',
  'access_token','refreshToken','refresh_token','ssn','cvv','cardNumber'];

const EXCLUDE_URL_RE = new RegExp([
  '\\.apm\\.', 'sst\\.dev-example\\.com', 'csp\\.dev-example\\.com', 'eventbus/web',
  '/api/v1/traces', '__tsd',
  'fullstory\\.com',
  'clarity\\.ms', 'mixpanel\\.com', 'snowplow', 'braze\\.com',
  'qualtrics\\.com', 'amazon-adsystem\\.com', 'linkedin\\.com/attribution',
  'linkedin\\.com/wa/', 'google\\.com/ccm', 'spotify\\.com/v1/config',
  'adsrvr\\.org', 'agentio\\.com',
].join('|'));

function mergedCfg(profileNetwork) {
  const base = profileNetwork ?? { capture: 'full', redactHeaders: [], redactFields: [], maxBodyBytes: 32768, urlFilter: '.*' };
  return {
    ...base,
    redactHeaders: [...new Set([...SAFE_REDACT_HEADERS, ...(base.redactHeaders || [])])],
    redactFields:  [...new Set([...SAFE_REDACT_FIELDS,  ...(base.redactFields  || [])])],
  };
}

function shouldCapture(url, urlRe) {
  if (!urlRe.test(url)) return false;
  if (EXCLUDE_URL_RE.test(url)) return false;
  return true;
}

// ── Module-level mutable config — read at invocation time by all closures ────────
// installFetchPatch / installXHRPatch update these on every call (idempotent).
// The wrapper closures read them via `const cfg = _fetchCfg` at the TOP of each
// invocation, not at install time — this is what makes profile reconfiguration work.
let _fetchCfg   = mergedCfg(null);
let _fetchUrlRe = /.*/;
let _xhrCfg     = mergedCfg(null);
let _xhrUrlRe   = /.*/;
let _origFetch  = null;   // null = not yet patched
let _origXHR    = null;   // null = not yet patched

export function installFetchPatch({ emit, profile }) {
  // Always update config first — reconfiguration must work even when already patched
  _fetchCfg = mergedCfg(profile?.network);
  try { _fetchUrlRe = new RegExp(_fetchCfg.urlFilter || '.*'); } catch { _fetchUrlRe = /.*/; }

  if (_origFetch !== null) return; // already patched — cfg updated above, wrapper stays

  _origFetch = globalThis.fetch;

  globalThis.fetch = async function patchedFetch(input, init = {}) {
    // Read config at invocation time — not captured at install time
    const cfg   = _fetchCfg;
    const urlRe = _fetchUrlRe;
    const requestId = `fr-${++requestCounter}`;
    const url = typeof input === 'string' ? input : input.url;
    const method = (init.method || 'GET').toUpperCase();

    if (shouldCapture(url, urlRe)) {
      const reqBody    = cfg.capture === 'full' ? redactBody(init.body, cfg.redactFields || [], cfg.maxBodyBytes) : undefined;
      const reqHeaders = cfg.capture === 'full' ? redactHeaders(headersToObject(init.headers), cfg.redactHeaders || []) : undefined;
      emit({ type: 'network-request', requestId, url, method, requestBody: reqBody, requestHeaders: reqHeaders, initiatorType: 'fetch' });
    }

    const t0 = performance.now();
    try {
      const resp = await _origFetch.call(this, input, init);
      if (shouldCapture(url, urlRe)) {
        const respHeaders = headersToObject(resp.headers);
        const isEventStream = (respHeaders['content-type'] || '')
          .split(';')[0].trim().toLowerCase() === 'text/event-stream';
        let respBody;
        // SSE may never reach EOF. Reading even a clone here prevents the page
        // from receiving the response, so capture only its envelope and headers.
        if (cfg.capture === 'full' && !isEventStream) {
          try {
            const text = await resp.clone().text();
            respBody = redactBody(text, cfg.redactFields || [], cfg.maxBodyBytes);
          } catch { /* ignore */ }
        }
        emit({
          type: 'network-response',
          requestId,
          endpointUrl: url,
          method,
          status: resp.status,
          durationMs: Math.round(performance.now() - t0),
          responseBody: respBody,
          responseHeaders: cfg.capture === 'full' ? redactHeaders(respHeaders, cfg.redactHeaders || []) : undefined,
          xRequestId: respHeaders['x-request-id'] || respHeaders['X-Request-Id'],
          traceparent: respHeaders['traceparent']
        });
      }
      return resp;
    } catch (err) {
      if (shouldCapture(url, urlRe)) {
        emit({
          type: 'network-response',
          requestId,
          endpointUrl: url,
          method,
          status: err?.name === 'AbortError' ? 'aborted' : 'error',
          durationMs: Math.round(performance.now() - t0),
          errorMessage: err?.message
        });
      }
      throw err;
    }
  };
}

export function installXHRPatch({ emit, profile }) {
  // Always update config first
  _xhrCfg = mergedCfg(profile?.network);
  try { _xhrUrlRe = new RegExp(_xhrCfg.urlFilter || '.*'); } catch { _xhrUrlRe = /.*/; }

  if (_origXHR !== null) return; // already patched — cfg updated above, class stays

  _origXHR = globalThis.XMLHttpRequest;

  class PatchedXHR extends _origXHR {
    open(method, url, ...rest) {
      this._rec = { method, url, headers: {}, t0: null, id: `xr-${++requestCounter}` };
      return super.open(method, url, ...rest);
    }
    setRequestHeader(k, v) {
      if (this._rec) this._rec.headers[k] = v;
      return super.setRequestHeader(k, v);
    }
    send(body) {
      // Read config at invocation time — per-request snapshot
      const cfg   = _xhrCfg;
      const urlRe = _xhrUrlRe;
      if (this._rec && shouldCapture(this._rec.url, urlRe)) {
        this._rec.t0 = performance.now();
        emit({
          type: 'network-request',
          requestId: this._rec.id,
          url: this._rec.url,
          method: this._rec.method.toUpperCase(),
          requestBody: cfg.capture === 'full' ? redactBody(body, cfg.redactFields || [], cfg.maxBodyBytes) : undefined,
          requestHeaders: cfg.capture === 'full' ? redactHeaders(this._rec.headers, cfg.redactHeaders || []) : undefined,
          initiatorType: 'xhr'
        });
        this.addEventListener('loadend', () => {
          // cfg is captured from send() frame — correct for this request's lifetime
          const dur = Math.round(performance.now() - this._rec.t0);
          const respHeaders = {};
          (this.getAllResponseHeaders() || '').split(/\r\n/).forEach(line => {
            const [k, ...v] = line.split(': ');
            if (k) respHeaders[k] = v.join(': ');
          });
          emit({
            type: 'network-response',
            requestId: this._rec.id,
            endpointUrl: this._rec.url,
            method: this._rec.method,
            status: this.status || (this._aborted ? 'aborted' : 'error'),
            durationMs: dur,
            responseBody: cfg.capture === 'full' && this.responseType === '' ? redactBody(this.responseText, cfg.redactFields || [], cfg.maxBodyBytes) : undefined,
            responseHeaders: cfg.capture === 'full' ? redactHeaders(respHeaders, cfg.redactHeaders || []) : undefined,
            xRequestId: respHeaders['x-request-id'],
            traceparent: respHeaders['traceparent']
          });
        });
      }
      return super.send(body);
    }
    abort() { this._aborted = true; return super.abort(); }
  }
  globalThis.XMLHttpRequest = PatchedXHR;
}

// ── Test-only exports ─────────────────────────────────────────────────────────
// These exist solely for unit test isolation — do not use in production code.

export function _resetForTest() {
  if (_origFetch !== null) { globalThis.fetch = _origFetch; _origFetch = null; }
  if (_origXHR   !== null) { globalThis.XMLHttpRequest = _origXHR; _origXHR = null; }
  _fetchCfg   = mergedCfg(null);
  _fetchUrlRe = /.*/;
  _xhrCfg     = mergedCfg(null);
  _xhrUrlRe   = /.*/;
}
export function _getFetchCfg() { return _fetchCfg; }
export function _getXhrCfg()   { return _xhrCfg; }

// ── Bootstrap — runs when loaded as document_start MAIN-world content script ─
// Also runs via <script src> path for backward compat (guarded by window check).

if (typeof window !== 'undefined') {
  // Emit helper: buffer events until network.js registers its listener,
  // then route via postMessage. Capped at 200 to prevent memory growth.
  function _emit(e) {
    if (window.__SESSION_RECORDER_LISTENER_READY__) {
      window.postMessage({ [MESSAGE_TAG]: true, event: e }, window.location.origin);
    } else {
      if (!window.__SESSION_RECORDER_PRE_QUEUE__) window.__SESSION_RECORDER_PRE_QUEUE__ = [];
      if (window.__SESSION_RECORDER_PRE_QUEUE__.length < 200) {
        window.__SESSION_RECORDER_PRE_QUEUE__.push(e);
      }
    }
  }

  // Install immediately with safe defaults — captures all requests from first byte
  installFetchPatch({ emit: _emit, profile: null });
  installXHRPatch({ emit: _emit, profile: null });

  // Reconfigure when content.js sends the real profile (at document_idle)
  window.addEventListener('message', (ev) => {
    if (ev.source !== window) return;
    if (ev.data?.__SESSION_RECORDER_SET_PROFILE__) {
      const profile = ev.data.profile;
      installFetchPatch({ emit: _emit, profile }); // idempotent — updates cfg only
      installXHRPatch({ emit: _emit, profile });
    }
  });

  // ── Programmable control channel (Playwright fixture + automation) ────────
  window.__SESSION_RECORDER__ = {
    start: (opts) => window.postMessage({
      __SESSION_RECORDER_CTRL__: 'start',
      opts: opts || {}
    }, window.location.origin),
    stop: () => window.postMessage({ __SESSION_RECORDER_CTRL__: 'stop' }, window.location.origin),
    export: () => new Promise((resolve) => {
      const id = Math.random().toString(36).slice(2);
      const handler = (ev) => {
        if (ev.source !== window) return;
        if (ev.data?.__SESSION_RECORDER_CTRL_REPLY__ === 'export' && ev.data.id === id) {
          window.removeEventListener('message', handler);
          resolve(ev.data.jsonl);
        }
      };
      window.addEventListener('message', handler);
      window.postMessage({ __SESSION_RECORDER_CTRL__: 'export', id }, window.location.origin);
    }),
    isRecording: () => new Promise((resolve) => {
      const id = Math.random().toString(36).slice(2);
      const handler = (ev) => {
        if (ev.source !== window) return;
        if (ev.data?.__SESSION_RECORDER_CTRL_REPLY__ === 'isRecording' && ev.data.id === id) {
          window.removeEventListener('message', handler);
          resolve(ev.data.value);
        }
      };
      window.addEventListener('message', handler);
      window.postMessage({ __SESSION_RECORDER_CTRL__: 'isRecording', id }, window.location.origin);
    })
  };
}
