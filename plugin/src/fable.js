import { execFileSync as realExec } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { join } from 'node:path';
import { connect as tlsConnect } from 'node:tls';
import { strip } from './render/ansi.js';
import { readJson, writeJsonAtomic, sweepTemp, holdLock } from './cache.js';
import { FABLE_REFRESH, KEYCHAIN_TIMEOUT_MS, FETCH_TIMEOUT_MS, WAIT_MS, MAX_RETRY_AFTER_MS, waitAfter } from './fetched.js';

const MAX_BODY_BYTES = 256 * 1024;
const TOO_LARGE = Symbol('too-large');
const MAX_HISTORY = 12;
const FABLE_HISTORY_SPAN = 24 * 3600e3;
const HISTORY_TOLERANCE = 60000;
const roundPct = (v) => (typeof v === 'number' && Number.isFinite(v) ? (v >= 100 ? 100 : Math.min(99, Math.round(Math.max(0, v)))) : null);
const cleanHistory = (list) => (Array.isArray(list)
  ? list.filter((e) => Array.isArray(e) && e.length >= 3 && Number.isFinite(e[0]) && Number.isFinite(e[1]) && Number.isFinite(e[2])).slice(-MAX_HISTORY)
  : []);
function pushFableHistory(prevList, usedVal, resetsAtIso, nowMs) {
  const prev = cleanHistory(prevList);
  const used = roundPct(usedVal);
  const resetsAtMs = typeof resetsAtIso === 'string' ? Date.parse(resetsAtIso) : NaN;
  if (used === null || !Number.isFinite(resetsAtMs) || resetsAtMs <= nowMs) {
    return prev.filter(([t, , r]) => t <= nowMs && nowMs - t <= FABLE_HISTORY_SPAN && r > nowMs);
  }
  const kept = prev.filter(([t, , r]) => t <= nowMs && nowMs - t <= FABLE_HISTORY_SPAN && Math.abs(r - resetsAtMs) <= HISTORY_TOLERANCE);
  const last = kept.at(-1);
  if (!last || (nowMs - last[0] >= 60_000 && last[1] !== used)) {
    kept.push([nowMs, used, resetsAtMs]);
  }
  return kept.slice(-MAX_HISTORY);
}

// Claude Code's own name for the Keychain entry: with CLAUDE_CONFIG_DIR (or its storage override) set, each
// config folder has its own login, named after a hash of the folder. The plain name would be another account's.
export function keychainService(env = {}) {
  const store = env.CLAUDE_SECURESTORAGE_CONFIG_DIR;
  if (store !== undefined ? !store : !env.CLAUDE_CONFIG_DIR) return 'Claude Code-credentials';
  const dir = (store !== undefined ? store : env.CLAUDE_CONFIG_DIR).normalize('NFC');
  return `Claude Code-credentials-${createHash('sha256').update(dir).digest('hex').slice(0, 8)}`;
}

// The token lives only in this call's return value; callers must not store or log it.
// false: the login has expired (given now), so sending it would only earn a refusal.
// 'denied': macOS refused the Keychain read (the dialog was denied or cancelled), so the login itself is fine.
export function readToken({ platform, p, env, now, execFileSync = realExec }) {
  const file = () => tokenIn(() => readFileSync(join(p.config, '.credentials.json'), 'utf8'), now);
  if (platform !== 'darwin') return file();
  // macOS may first ask in a dialog: 25 s leaves time to answer it, and with the fetch ends before the 60 s fable lock does,
  // so no second refresher (and second dialog) starts meanwhile. This runs only in the detached refresher.
  // security prints an item holding bytes it can't show as text in hex. With no Keychain login, Claude Code keeps it
  // in the file, as elsewhere.
  // Status 44 is "no such item": that Mac keeps the login in the file. Any other failure is a refusal, and the file must not overrule it.
  // The full path: the PATH juice runs with starts with the node folder, which may be writable by others.
  let denied = false;
  const t = tokenIn(() => {
    let out;
    try { out = execFileSync('/usr/bin/security', ['find-generic-password', '-s', keychainService(env), '-w'], { timeout: KEYCHAIN_TIMEOUT_MS, encoding: 'utf8' }).trim(); } catch (e) { denied = e?.status !== 44; throw e; }
    return /^(?:[0-9a-f]{2})+$/i.test(out) ? Buffer.from(out, 'hex').toString('utf8') : out;
  }, now);
  return t ?? (denied ? 'denied' : file());
}

function tokenIn(read, now) {
  try {
    const { accessToken: t, expiresAt } = JSON.parse(read().replace(/^\ufeff/, ''))?.claudeAiOauth ?? {};
    if (!(typeof t === 'string' && t)) return null;
    return now !== undefined && Number.isFinite(expiresAt) && expiresAt <= +now ? false : t;
  } catch { return null; }
}

export function validProxyUrl(v) {
  if (typeof v !== 'string' || !v.trim()) return null;
  try {
    const u = new URL(v.trim());
    return u.protocol === 'http:' || u.protocol === 'https:' ? u : null;
  } catch { return null; }
}

function bypassesProxy(hostname, noProxy) {
  if (typeof noProxy !== 'string' || !noProxy.trim()) return false;
  const host = hostname.toLowerCase();
  for (const raw of noProxy.split(',')) {
    const entry = raw.trim().toLowerCase();
    if (!entry) continue;
    if (entry === '*') return true;
    const [pattern, port] = entry.split(':');
    if (port && port !== '443') continue;
    const bare = pattern.startsWith('.') ? pattern.slice(1) : pattern;
    if (bare && (host === bare || host.endsWith(`.${bare}`))) return true;
  }
  return false;
}

function proxyFetch(proxy, targetUrl, { headers, signal }) {
  const target = new URL(targetUrl);
  const targetPort = target.port ? Number(target.port) : 443;
  const authority = `${target.hostname}:${targetPort}`;
  const proxyHeaders = { Host: authority };
  if (proxy.username || proxy.password) {
    const cred = `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`;
    proxyHeaders['Proxy-Authorization'] = `Basic ${Buffer.from(cred).toString('base64')}`;
  }
  const reqFn = proxy.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('aborted'));
    let done = false;
    let activeSocket = null;
    let innerReq = null;
    const fail = (err) => {
      if (done) return;
      done = true;
      signal?.removeEventListener('abort', onAbort);
      try { connectReq.destroy(); } catch {}
      try { innerReq?.destroy(); } catch {}
      try { activeSocket?.destroy(); } catch {}
      reject(err);
    };
    const onAbort = () => fail(new Error('aborted'));
    signal?.addEventListener('abort', onAbort, { once: true });

    const connectReq = reqFn({
      host: proxy.hostname,
      port: proxy.port ? Number(proxy.port) : (proxy.protocol === 'https:' ? 443 : 80),
      method: 'CONNECT',
      path: authority,
      headers: proxyHeaders,
      agent: false,
    });
    connectReq.on('error', fail);
    connectReq.on('connect', (proxyRes, socket) => {
      activeSocket = socket;
      if (proxyRes.statusCode !== 200) return fail(new Error(`proxy ${proxyRes.statusCode}`));
      const tlsSocket = tlsConnect({ socket, servername: target.hostname });
      activeSocket = tlsSocket;
      tlsSocket.on('error', fail);
      innerReq = httpsRequest({
        hostname: target.hostname,
        port: targetPort,
        path: target.pathname + target.search,
        method: 'GET',
        headers,
        agent: false,
        createConnection: () => tlsSocket,
      }, (res) => {
        if (done) { res.destroy(); return; }
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.destroy();
          return fail(new Error('redirect'));
        }
        done = true;
        signal?.removeEventListener('abort', onAbort);
        const onBodyAbort = () => { try { res.destroy(); } catch {} try { tlsSocket.destroy(); } catch {} };
        signal?.addEventListener('abort', onBodyAbort, { once: true });
        const unhook = () => signal?.removeEventListener('abort', onBodyAbort);
        res.once('end', unhook);
        res.once('close', unhook);
        const hdrs = new Headers();
        for (const [k, v] of Object.entries(res.headers)) {
          if (Array.isArray(v)) for (const x of v) hdrs.append(k, x);
          else if (v !== undefined) hdrs.set(k, v);
        }
        resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, headers: hdrs, body: res });
      });
      innerReq.on('error', fail);
      innerReq.end();
    });
    connectReq.end();
  });
}

export function parseRetryAfter(value, now = Date.now()) {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (!v) return null;
  let ms;
  if (/^\d+$/.test(v)) {
    ms = Number(v) * 1000;
  } else {
    const at = Date.parse(v);
    if (Number.isNaN(at)) return null;
    ms = at - (+now);
  }
  if (!Number.isFinite(ms)) return MAX_RETRY_AFTER_MS;
  return Math.min(MAX_RETRY_AFTER_MS, Math.max(WAIT_MS.busy, ms));
}

async function readJsonLimited(res, ac) {
  const cl = Number(res.headers?.get?.('content-length'));
  if (Number.isFinite(cl) && cl > MAX_BODY_BYTES) {
    ac.abort();
    return TOO_LARGE;
  }
  if (res.body) {
    const chunks = [];
    let total = 0;
    for await (const chunk of res.body) {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      total += buf.byteLength;
      if (total > MAX_BODY_BYTES) {
        ac.abort();
        return TOO_LARGE;
      }
      chunks.push(buf);
    }
    return JSON.parse(Buffer.concat(chunks, total).toString('utf8'));
  }
  return res.json();
}

// Why a check failed, so the doctor can give the advice that fits (only 'login' needs /login).
const failure = (status) => (status === 401 || status === 403 ? 'login' : status === 429 || status >= 500 ? 'busy' : 'changed');

export async function fetchFable(token, fetchImpl, version, timeoutMs = FETCH_TIMEOUT_MS, opts = {}) {
  const { env, now = Date.now(), onRetryAfter } = opts ?? {};
  let doFetch = fetchImpl;
  if (fetchImpl === globalThis.fetch) {
    const e = env ?? process.env;
    const rawProxy = e?.HTTPS_PROXY || e?.https_proxy;
    if (rawProxy) {
      const proxy = validProxyUrl(rawProxy);
      if (!proxy) return 'offline';
      const noProxy = e?.NO_PROXY || e?.no_proxy;
      if (!bypassesProxy('api.anthropic.com', noProxy)) {
        const nativeHandlesIt = process.env.NODE_USE_ENV_PROXY === '1'
          && (process.env.HTTPS_PROXY || process.env.https_proxy) === rawProxy;
        if (!nativeHandlesIt) doFetch = (u, o) => proxyFetch(proxy, u, o);
      }
    }
  }
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await doFetch('https://api.anthropic.com/api/oauth/usage', {
      method: 'GET',
      signal: ac.signal,
      redirect: 'error', // the token must only ever reach this URL
      headers: {
        Authorization: `Bearer ${token}`,
        'anthropic-beta': 'oauth-2025-04-20',
        Accept: 'application/json',
        'User-Agent': `juice/${version}`,
      },
    });
    if (!res.ok) {
      if (res.status === 429 && typeof onRetryAfter === 'function') {
        const ms = parseRetryAfter(res.headers?.get?.('retry-after'), now);
        if (ms !== null) onRetryAfter(ms);
      }
      try {
        if (typeof res.body?.destroy === 'function') res.body.destroy();
        else res.body?.cancel?.().catch?.(() => {});
      } catch {}
      return failure(res.status);
    }
    const body = await readJsonLimited(res, ac);
    if (body === TOO_LARGE) return 'offline';
    const scoped = Array.isArray(body?.limits)
      ? (body.limits.find((l) => l?.kind === 'weekly_scoped' && /fable/i.test(l.scope?.model?.display_name))
        ?? body.limits.find((l) => l?.kind === 'weekly_scoped' && Number.isFinite(l.percent)))
      : null;
    // Stored as the date juice understood, not as sent: the cache is read on every draw, so it must stay small.
    const reading = (used, at) => {
      if (!Number.isFinite(used)) return null;
      if (at === null && used === 0) return { used: 0, resetsAt: null };
      return typeof at === 'string' && at.length <= 40 && !Number.isNaN(Date.parse(at)) ? { used, resetsAt: new Date(at).toISOString() } : null;
    };
    // The same answer carries Session and Weekly, which keep idle and new windows current.
    const fable = scoped ? reading(scoped.percent, scoped.resets_at) : null;
    const rawScopeName = typeof scoped?.scope?.model?.display_name === 'string'
      ? strip(scoped.scope.model.display_name).replace(/[\r\n\t]+/g, ' ').trim().slice(0, 24) : '';
    const scopeName = rawScopeName && !/fable/i.test(rawScopeName) ? rawScopeName : null;
    const session = reading(body?.five_hour?.utilization, body?.five_hour?.resets_at);
    const week = reading(body?.seven_day?.utilization, body?.seven_day?.resets_at);
    const eu = body?.extra_usage && typeof body.extra_usage === 'object' ? body.extra_usage : null;
    const extraUsage = eu && eu.is_enabled === true && Number.isFinite(eu.utilization)
      ? { used: eu.utilization, ...(Number.isFinite(eu.used_credits) && { usedCredits: eu.used_credits }), ...(Number.isFinite(eu.monthly_limit) && { monthlyLimit: eu.monthly_limit }) }
      : null;
    if (!fable && !session && !week) return 'changed';
    return { ...fable, ...(scopeName && { scopeName }), ...(session && { session }), ...(week && { week }), ...(extraUsage && { extraUsage }) };
  } catch { return 'offline'; } finally { clearTimeout(timer); } // no answer, or a page (a proxy's, a hotel's) instead of one
}

export async function refreshFable({ p, platform, env, fetchImpl = globalThis.fetch, execFileSync = realExec, now, version }) {
  const t = +now; // accepts a Date or epoch ms
  const file = p.fableFile;
  let wait = waitAfter('offline');
  try {
    const token = readToken({ platform, p, env, now: t, execFileSync });
    let retryAfterMs = null;
    const fresh = token === false ? 'expired' : token === 'denied' ? 'denied' : token
      ? await fetchFable(token, fetchImpl, version, FETCH_TIMEOUT_MS, { env: env ?? process.env, now: t, onRetryAfter: (ms) => { retryAfterMs = ms; } })
      : 'login';
    if (typeof fresh === 'object') {
      const prev = readJson(file);
      const history = pushFableHistory(prev?.history, fresh.used, fresh.resetsAt, t);
      writeJsonAtomic(file, { ...fresh, ...(history.length ? { history } : {}), fetchedAt: t });
      return true;
    }
    const { used, resetsAt, scopeName, extraUsage, session, week, history, fetchedAt } = readJson(file) ?? {};
    const keep = fetchedAt === undefined ? {} : {
      used, resetsAt,
      ...(scopeName ? { scopeName } : {}),
      ...(extraUsage ? { extraUsage } : {}),
      session, week,
      ...(Array.isArray(history) && history.length ? { history: cleanHistory(history) } : {}),
      fetchedAt,
    };
    wait = fresh === 'busy' && retryAfterMs !== null ? retryAfterMs : waitAfter(fresh);
    writeJsonAtomic(file, { ...keep, backoffUntil: t + wait, why: fresh, ...(fresh === 'busy' && wait > WAIT_MS.busy && { retryAfterMs: wait }) });
  } catch {
    holdLock(p, FABLE_REFRESH.lock, now, wait); // the backoff could not be saved, so the lock carries it
  } finally {
    // Runs about every 5 minutes, so stray temp files go even for people without badges (whose refresher sweeps too).
    sweepTemp(p);
  }
  return false;
}

