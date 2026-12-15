(() => {
  // extension/injected/patches.js
  var MESSAGE_TAG = "__SESSION_RECORDER_NETWORK__";
  var requestCounter = 0;
  function redactBody(body, fields, maxBytes = 32768) {
    if (body == null) return void 0;
    let s = typeof body === "string" ? body : String(body);
    try {
      const parsed = JSON.parse(s);
      const redact = (o) => {
        if (o && typeof o === "object") {
          for (const k of Object.keys(o)) {
            if (fields.some((f) => f.toLowerCase() === k.toLowerCase())) o[k] = "[redacted]";
            else redact(o[k]);
          }
        }
      };
      redact(parsed);
      s = JSON.stringify(parsed);
    } catch {
    }
    if (s.length > maxBytes) s = s.slice(0, maxBytes) + "\u2026";
    return s;
  }
  function redactHeaders(headers, redactList) {
    const result = {};
    const lower = new Set(redactList.map((x) => x.toLowerCase()));
    for (const [k, v] of Object.entries(headers)) {
      result[k] = lower.has(k.toLowerCase()) ? "[redacted]" : v;
    }
    return result;
  }
  function headersToObject(h) {
    if (!h) return {};
    if (typeof Headers !== "undefined" && h instanceof Headers) {
      const o = {};
      h.forEach((v, k) => {
        o[k] = v;
      });
      return o;
    }
    if (Array.isArray(h)) return Object.fromEntries(h);
    return { ...h };
  }
  var SAFE_REDACT_HEADERS = [
    "authorization",
    "cookie",
    "set-cookie",
    "proxy-authorization",
    "x-api-key",
    "x-auth-token",
    "x-csrf-token",
    "x-forwarded-for"
  ];
  var SAFE_REDACT_FIELDS = [
    "password",
    "token",
    "secret",
    "apiKey",
    "api_key",
    "accessToken",
    "access_token",
    "refreshToken",
    "refresh_token",
    "ssn",
    "cvv",
    "cardNumber"
  ];
  var EXCLUDE_URL_RE = new RegExp([
    "\\.apm\\.",
    "sst\\.dev-example\\.com",
    "csp\\.dev-example\\.com",
    "eventbus/web",
    "/api/v1/traces",
    "__tsd",
    "fullstory\\.com",
    "clarity\\.ms",
    "mixpanel\\.com",
    "snowplow",
    "braze\\.com",
    "qualtrics\\.com",
    "amazon-adsystem\\.com",
    "linkedin\\.com/attribution",
    "linkedin\\.com/wa/",
    "google\\.com/ccm",
    "spotify\\.com/v1/config",
    "adsrvr\\.org",
    "agentio\\.com"
  ].join("|"));
  function mergedCfg(profileNetwork) {
    const base = profileNetwork ?? { capture: "full", redactHeaders: [], redactFields: [], maxBodyBytes: 32768, urlFilter: ".*" };
    return {
      ...base,
      redactHeaders: [.../* @__PURE__ */ new Set([...SAFE_REDACT_HEADERS, ...base.redactHeaders || []])],
      redactFields: [.../* @__PURE__ */ new Set([...SAFE_REDACT_FIELDS, ...base.redactFields || []])]
    };
  }
  function shouldCapture(url, urlRe) {
    if (!urlRe.test(url)) return false;
    if (EXCLUDE_URL_RE.test(url)) return false;
    return true;
  }
  var _fetchCfg = mergedCfg(null);
  var _fetchUrlRe = /.*/;
  var _xhrCfg = mergedCfg(null);
  var _xhrUrlRe = /.*/;
  var _origFetch = null;
  var _origXHR = null;
  function installFetchPatch({ emit, profile }) {
    _fetchCfg = mergedCfg(profile?.network);
    try {
      _fetchUrlRe = new RegExp(_fetchCfg.urlFilter || ".*");
    } catch {
      _fetchUrlRe = /.*/;
    }
    if (_origFetch !== null) return;
    _origFetch = globalThis.fetch;
    globalThis.fetch = async function patchedFetch(input, init = {}) {
      const cfg = _fetchCfg;
      const urlRe = _fetchUrlRe;
      const requestId = `fr-${++requestCounter}`;
      const url = typeof input === "string" ? input : input.url;
      const method = (init.method || "GET").toUpperCase();
      if (shouldCapture(url, urlRe)) {
        const reqBody = cfg.capture === "full" ? redactBody(init.body, cfg.redactFields || [], cfg.maxBodyBytes) : void 0;
        const reqHeaders = cfg.capture === "full" ? redactHeaders(headersToObject(init.headers), cfg.redactHeaders || []) : void 0;
        emit({ type: "network-request", requestId, url, method, requestBody: reqBody, requestHeaders: reqHeaders, initiatorType: "fetch" });
      }
      const t0 = performance.now();
      try {
        const resp = await _origFetch.call(this, input, init);
        if (shouldCapture(url, urlRe)) {
          const respHeaders = headersToObject(resp.headers);
          const isEventStream = (respHeaders["content-type"] || "").split(";")[0].trim().toLowerCase() === "text/event-stream";
          let respBody;
          if (cfg.capture === "full" && !isEventStream) {
            try {
              const text = await resp.clone().text();
              respBody = redactBody(text, cfg.redactFields || [], cfg.maxBodyBytes);
            } catch {
            }
          }
          emit({
            type: "network-response",
            requestId,
            endpointUrl: url,
            method,
            status: resp.status,
            durationMs: Math.round(performance.now() - t0),
            responseBody: respBody,
            responseHeaders: cfg.capture === "full" ? redactHeaders(respHeaders, cfg.redactHeaders || []) : void 0,
            xRequestId: respHeaders["x-request-id"] || respHeaders["X-Request-Id"],
            traceparent: respHeaders["traceparent"]
          });
        }
        return resp;
      } catch (err) {
        if (shouldCapture(url, urlRe)) {
          emit({
            type: "network-response",
            requestId,
            endpointUrl: url,
            method,
            status: err?.name === "AbortError" ? "aborted" : "error",
            durationMs: Math.round(performance.now() - t0),
            errorMessage: err?.message
          });
        }
        throw err;
      }
    };
  }
  function installXHRPatch({ emit, profile }) {
    _xhrCfg = mergedCfg(profile?.network);
    try {
      _xhrUrlRe = new RegExp(_xhrCfg.urlFilter || ".*");
    } catch {
      _xhrUrlRe = /.*/;
    }
    if (_origXHR !== null) return;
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
        const cfg = _xhrCfg;
        const urlRe = _xhrUrlRe;
        if (this._rec && shouldCapture(this._rec.url, urlRe)) {
          this._rec.t0 = performance.now();
          emit({
            type: "network-request",
            requestId: this._rec.id,
            url: this._rec.url,
            method: this._rec.method.toUpperCase(),
            requestBody: cfg.capture === "full" ? redactBody(body, cfg.redactFields || [], cfg.maxBodyBytes) : void 0,
            requestHeaders: cfg.capture === "full" ? redactHeaders(this._rec.headers, cfg.redactHeaders || []) : void 0,
            initiatorType: "xhr"
          });
          this.addEventListener("loadend", () => {
            const dur = Math.round(performance.now() - this._rec.t0);
            const respHeaders = {};
            (this.getAllResponseHeaders() || "").split(/\r\n/).forEach((line) => {
              const [k, ...v] = line.split(": ");
              if (k) respHeaders[k] = v.join(": ");
            });
            emit({
              type: "network-response",
              requestId: this._rec.id,
              endpointUrl: this._rec.url,
              method: this._rec.method,
              status: this.status || (this._aborted ? "aborted" : "error"),
              durationMs: dur,
              responseBody: cfg.capture === "full" && this.responseType === "" ? redactBody(this.responseText, cfg.redactFields || [], cfg.maxBodyBytes) : void 0,
              responseHeaders: cfg.capture === "full" ? redactHeaders(respHeaders, cfg.redactHeaders || []) : void 0,
              xRequestId: respHeaders["x-request-id"],
              traceparent: respHeaders["traceparent"]
            });
          });
        }
        return super.send(body);
      }
      abort() {
        this._aborted = true;
        return super.abort();
      }
    }
    globalThis.XMLHttpRequest = PatchedXHR;
  }
  function _resetForTest() {
    if (_origFetch !== null) {
      globalThis.fetch = _origFetch;
      _origFetch = null;
    }
    if (_origXHR !== null) {
      globalThis.XMLHttpRequest = _origXHR;
      _origXHR = null;
    }
    _fetchCfg = mergedCfg(null);
    _fetchUrlRe = /.*/;
    _xhrCfg = mergedCfg(null);
    _xhrUrlRe = /.*/;
  }
  function _getFetchCfg() {
    return _fetchCfg;
  }
  function _getXhrCfg() {
    return _xhrCfg;
  }
  if (typeof window !== "undefined") {
    let _emit = function(e) {
      if (window.__SESSION_RECORDER_LISTENER_READY__) {
        window.postMessage({ [MESSAGE_TAG]: true, event: e }, window.location.origin);
      } else {
        if (!window.__SESSION_RECORDER_PRE_QUEUE__) window.__SESSION_RECORDER_PRE_QUEUE__ = [];
        if (window.__SESSION_RECORDER_PRE_QUEUE__.length < 200) {
          window.__SESSION_RECORDER_PRE_QUEUE__.push(e);
        }
      }
    };
    installFetchPatch({ emit: _emit, profile: null });
    installXHRPatch({ emit: _emit, profile: null });
    window.addEventListener("message", (ev) => {
      if (ev.source !== window) return;
      if (ev.data?.__SESSION_RECORDER_SET_PROFILE__) {
        const profile = ev.data.profile;
        installFetchPatch({ emit: _emit, profile });
        installXHRPatch({ emit: _emit, profile });
      }
    });
    window.__SESSION_RECORDER__ = {
      start: (opts) => window.postMessage({
        __SESSION_RECORDER_CTRL__: "start",
        opts: opts || {}
      }, window.location.origin),
      stop: () => window.postMessage({ __SESSION_RECORDER_CTRL__: "stop" }, window.location.origin),
      export: () => new Promise((resolve) => {
        const id = Math.random().toString(36).slice(2);
        const handler = (ev) => {
          if (ev.source !== window) return;
          if (ev.data?.__SESSION_RECORDER_CTRL_REPLY__ === "export" && ev.data.id === id) {
            window.removeEventListener("message", handler);
            resolve(ev.data.jsonl);
          }
        };
        window.addEventListener("message", handler);
        window.postMessage({ __SESSION_RECORDER_CTRL__: "export", id }, window.location.origin);
      }),
      isRecording: () => new Promise((resolve) => {
        const id = Math.random().toString(36).slice(2);
        const handler = (ev) => {
          if (ev.source !== window) return;
          if (ev.data?.__SESSION_RECORDER_CTRL_REPLY__ === "isRecording" && ev.data.id === id) {
            window.removeEventListener("message", handler);
            resolve(ev.data.value);
          }
        };
        window.addEventListener("message", handler);
        window.postMessage({ __SESSION_RECORDER_CTRL__: "isRecording", id }, window.location.origin);
      })
    };
  }
})();
