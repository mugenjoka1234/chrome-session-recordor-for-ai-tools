/**
 * @file `session-recorder debug [host|url] [--port N] [--force]`
 *
 * Loads a saved auth state (popup → "Save Auth State") into a debuggable
 * Chrome so an agent can attach over CDP without anyone typing a password.
 * Finds an already-running debug Chrome on any port; launches one only if none.
 * Prints `CDP: http://localhost:<port>` — attach anything to that endpoint.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { DATA_ROOT } from '../lib/storage.js';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DEBUG_DIR = join(homedir(), '.session-recorder', 'chrome-debug');
const EXT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'dist', 'extension');

// ── pure helpers (unit-tested) ───────────────────────────────────────────────

/** "https://a.b.com/x" | "a.b.com" → "a.b.com" */
export function hostOf(arg) {
  return /^[a-z]+:\/\//i.test(arg) ? new URL(arg).hostname : arg;
}

/** Auth file for a host, or the most recently saved one when no host given. */
export function pickAuthFile(dir, arg) {
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter(f => f.endsWith('.json'));
  if (arg) {
    const want = hostOf(arg).replace(/\./g, '-') + '.json';
    return files.includes(want) ? join(dir, want) : null;
  }
  const newest = files
    .map(f => ({ f, t: statSync(join(dir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t)[0];
  return newest ? join(dir, newest.f) : null;
}

/** Persistent cookies (expires > 0) that are already past `nowSec`. */
export function expiryReport(state, nowSec = Date.now() / 1000) {
  const persistent = state.cookies.filter(c => c.expires > 0);
  const expired = persistent.filter(c => c.expires < nowSec);
  return { persistent: persistent.length, expired: expired.length };
}

/** Playwright storageState cookie → CDP Storage.setCookies cookie. */
export function toCdpCookie(c) {
  const out = { name: c.name, value: c.value, domain: c.domain, path: c.path || '/',
    secure: !!c.secure, httpOnly: !!c.httpOnly };
  if (c.expires > 0) out.expires = c.expires;
  if (['Strict', 'Lax', 'None'].includes(c.sameSite)) out.sameSite = c.sameSite;
  return out;
}

/** Parse `ps -axo args` output → [{ port, userDataDir }] for debug-enabled Chromes. */
export function parseDebugPorts(psOut) {
  const found = [];
  for (const line of psOut.split('\n')) {
    const port = line.match(/--remote-debugging-port=(\d+)/)?.[1];
    if (!port || Number(port) === 0) continue;
    const dir = line.match(/--user-data-dir=(?:"([^"]+)"|(\S+))/);
    found.push({ port: Number(port), userDataDir: dir ? (dir[1] || dir[2]) : null });
  }
  return found;
}

/** True if both URLs share a hostname — a cross-host landing after injection means the login wasn't accepted. */
export function sameHost(a, b) {
  try { return new URL(a).hostname === new URL(b).hostname; } catch { return false; }
}

/** Page URL to open: explicit URL arg, else the auth file's first origin. */
export function targetUrl(arg, state) {
  if (arg && /^[a-z]+:\/\//i.test(arg)) return arg;
  const origin = state.origins?.[0]?.origin;
  if (origin) return origin;
  const dom = state.cookies[0]?.domain?.replace(/^\./, '');
  return dom ? `https://${dom}` : null;
}

// ── browser discovery ────────────────────────────────────────────────────────

async function probe(port) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1500) });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

function isOurs(dir) {
  return !!dir && dir.replace(/^~/, homedir()) === DEBUG_DIR;
}

/** → { port, ours, how } | null.  Order: explicit → our profile → any running debug Chrome. */
async function findBrowser(explicitPort) {
  if (explicitPort) return (await probe(explicitPort)) ? { port: Number(explicitPort), ours: true, how: 'explicit port' } : null;

  const apFile = join(DEBUG_DIR, 'DevToolsActivePort');
  if (existsSync(apFile)) {
    const port = Number(readFileSync(apFile, 'utf8').split('\n')[0]);
    if (port && await probe(port)) return { port, ours: true, how: 'session-recorder debug profile' };
  }

  let ps = '';
  try { ps = execFileSync('ps', ['-axo', 'args'], { encoding: 'utf8' }); } catch {}
  for (const { port, userDataDir } of parseDebugPorts(ps)) {
    if (await probe(port)) return { port, ours: isOurs(userDataDir), how: `running Chrome (${userDataDir || 'unknown profile'})` };
  }
  return null;
}

function freePort(start = 9222) {
  return new Promise(resolve => {
    const s = createServer();
    s.once('error', () => resolve(freePort(start + 1)));
    s.listen(start, '127.0.0.1', () => s.close(() => resolve(start)));
  });
}

async function launchChrome() {
  if (!existsSync(CHROME)) throw new Error(`System Chrome not found at ${CHROME} (needed so cookies/keychain behave).`);
  const port = await freePort();
  const args = [`--user-data-dir=${DEBUG_DIR}`, `--remote-debugging-port=${port}`, '--no-first-run', 'about:blank'];
  if (existsSync(EXT_DIR)) args.unshift(`--load-extension=${EXT_DIR}`);
  spawn(CHROME, args, { detached: true, stdio: 'ignore' }).unref();
  for (let i = 0; i < 30; i++) {
    if (await probe(port)) return port;
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error(`Launched Chrome but port ${port} never answered.`);
}

// ── CDP injection ────────────────────────────────────────────────────────────

function cdpClient(ws) {
  let id = 0;
  const pending = new Map(), waiters = [];
  ws.on('message', raw => {
    const m = JSON.parse(raw);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id); pending.delete(m.id);
      m.error ? rej(new Error(`${m.error.message}`)) : res(m.result);
    } else if (m.method) {
      waiters.filter(w => w.method === m.method && w.sessionId === m.sessionId)
        .forEach(w => { w.res(m.params); waiters.splice(waiters.indexOf(w), 1); });
    }
  });
  return {
    send: (method, params = {}, sessionId) => new Promise((res, rej) => {
      const i = ++id; pending.set(i, { res, rej });
      ws.send(JSON.stringify({ id: i, method, params, sessionId }));
    }),
    once: (method, sessionId, ms = 15000) => new Promise((res, rej) => {
      waiters.push({ method, sessionId, res });
      setTimeout(() => rej(new Error(`timeout waiting for ${method}`)), ms);
    }),
  };
}

/**
 * Browser-target path from the probed ws URL, or null. We rebuild the URL on
 * 127.0.0.1:<probed port> ourselves, so a spoofed /json/version can't point
 * the cookies at another host.
 */
export function browserWsPath(wsUrl) {
  try {
    const p = new URL(wsUrl).pathname;
    return /^\/devtools\/browser\/[\w-]+$/.test(p) ? p : null;
  } catch { return null; }
}

/** True only if the process listening on `port` is owned by the current user. Fails closed. */
function listenerIsMine(port) {
  try {
    const out = execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fu'], { encoding: 'utf8' });
    const uids = [...out.matchAll(/^u(\d+)$/gm)].map(m => Number(m[1]));
    return uids.length > 0 && uids.every(u => u === process.getuid());
  } catch { return false; }
}

async function inject(port, state, url) {
  const wsPath = browserWsPath((await probe(port))?.webSocketDebuggerUrl);
  if (!wsPath) throw new Error(`Port ${port} did not return a valid Chrome browser endpoint; refusing to send credentials.`);
  if (!listenerIsMine(port)) throw new Error(`The process listening on port ${port} isn't owned by you (or can't be verified); refusing to send credentials.`);
  const ws = new WebSocket(`ws://127.0.0.1:${port}${wsPath}`);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  const cdp = cdpClient(ws);
  try {
    await cdp.send('Storage.setCookies', { cookies: state.cookies.map(toCdpCookie) });

    // localStorage is per-origin: open a tab on the origin, set values, then load the real URL.
    const origin = new URL(url).origin;
    const ls = state.origins?.find(o => o.origin === origin)?.localStorage || [];
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await cdp.send('Page.enable', {}, sessionId);
    if (ls.length) {
      const loaded = cdp.once('Page.loadEventFired', sessionId);
      await cdp.send('Page.navigate', { url: origin }, sessionId);
      await loaded;
      const expr = ls.map(({ name, value }) => `localStorage.setItem(${JSON.stringify(name)},${JSON.stringify(value)})`).join(';');
      await cdp.send('Runtime.evaluate', { expression: expr }, sessionId);
    }
    const loaded = cdp.once('Page.loadEventFired', sessionId);
    await cdp.send('Page.navigate', { url }, sessionId);
    await loaded;
    await new Promise(r => setTimeout(r, 2000)); // let client-side redirects (e.g. to SSO) land
    const { result } = await cdp.send('Runtime.evaluate',
      { expression: 'JSON.stringify({url:location.href,title:document.title})', returnByValue: true }, sessionId);
    return { cookies: state.cookies.length, localStorage: ls.length, landed: JSON.parse(result.value) };
  } finally { ws.close(); }
}

// ── entry ────────────────────────────────────────────────────────────────────

export async function runDebug(args) {
  const flag = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
  const portArg = flag('--port') || process.env.CDP_PORT;
  const force = args.includes('--force');
  const arg = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--port');

  const authFile = pickAuthFile(join(DATA_ROOT, 'auth-states'), arg);
  if (!authFile) {
    console.error(arg
      ? `No saved auth for "${hostOf(arg)}". In Chrome, open that site while logged in and click "Save Auth State" in the Session Recorder popup.`
      : 'No saved auth states found. Log in on the site, then click "Save Auth State" in the Session Recorder popup.');
    process.exit(1);
  }
  const state = JSON.parse(readFileSync(authFile, 'utf8'));
  const url = targetUrl(arg, state);
  if (!url) { console.error(`Could not work out which URL to open from ${authFile}. Pass a URL.`); process.exit(1); }

  const { persistent, expired } = expiryReport(state);
  // ponytail: all-expired = hard stop; partial expiry only warns. Tighten per-cookie if a site needs it.
  if (persistent && expired === persistent) {
    console.error(`Saved auth for ${new URL(url).hostname} has expired (${expired}/${persistent} cookies). Log in again and click "Save Auth State".`);
    process.exit(1);
  }
  if (expired) console.error(`⚠ ${expired}/${persistent} saved cookies already expired; login may still work.`);
  // Session cookies carry no expiry, so file age is the only staleness signal for them.
  const ageH = (Date.now() - statSync(authFile).mtimeMs) / 3.6e6;
  if (ageH > 8) console.error(`⚠ Auth was saved ${ageH.toFixed(0)}h ago; SSO sessions usually last 4–8h. If you land on a sign-in page, click "Save Auth State" again.`);

  let b = await findBrowser(portArg);
  if (portArg && !b) { console.error(`Nothing is answering CDP on port ${portArg}.`); process.exit(1); }
  if (b && !b.ours && !force) {
    console.error(`Found a debug Chrome on port ${b.port} via ${b.how}, but it isn't the session-recorder debug profile.\n` +
      `Injecting would overwrite its login for ${new URL(url).hostname}. Re-run with --force to use it, or --port to pick another.`);
    process.exit(2);
  }
  if (!b) b = { port: await launchChrome(), how: 'launched new' };

  const r = await inject(b.port, state, url);
  console.log(`Auth loaded: ${r.cookies} cookies, ${r.localStorage} localStorage keys → ${url}`);
  console.log(`CDP: http://localhost:${b.port}  (${b.how})`);
  const at = new URL(r.landed.url); // origin+path only: SSO/redirect URLs can carry tokens in the query
  console.log(`Landed: ${at.origin}${at.pathname} — "${r.landed.title}"`);
  console.log(`agent-browser --cdp ${b.port} snapshot`);
  if (!sameHost(url, r.landed.url)) {
    console.error(`⚠ Redirected to ${at.hostname}, not ${new URL(url).hostname} — probably not signed in. Click "Save Auth State" on a logged-in tab, then re-run.`);
    process.exit(3);
  }
}
