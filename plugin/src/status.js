// `juice status`: local usage dashboard, tmux/prompt one-liner, and machine-readable JSON from cached readings.
// Zero network calls, zero tokens, zero secrets.
import { loadSettings } from './settings.js';
import { recall } from './lastseen.js';
import { readFetched } from './fetched.js';
import { detectTerminal, readClaudeTheme } from './terminal.js';
import { toShow, toMs } from './readings.js';
import { assess } from './render/limits.js';
import { render } from './render/index.js';
import { toTmux, to16, to256, strip, fg, bold } from './render/ansi.js';
import { palette } from './render/palette.js';
import { limitNote } from './render/words.js';
import { hostInfo } from './paths.js';

const SESSION_SEC = 18000, WEEK_SEC = 604800;

function toLimit(r, sec) {
  if (!r || !Number.isFinite(r.used)) return undefined;
  const used = r.used >= 100 ? 100 : Math.min(99, Math.round(Math.max(0, r.used)));
  const t = typeof r.resetsAt === 'string' ? Date.parse(r.resetsAt) : Number.isFinite(r.resetsAt) ? toMs(r.resetsAt) : NaN;
  const d = new Date(t > 0 ? t : NaN);
  return { used, resetsAt: Number.isNaN(d.getTime()) ? null : d, windowSec: sec };
}

const isoOf = (ms) => {
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

function buildSnapshot(p, { settings, platform, now }) {
  const isAgy = p.host === 'antigravity';
  const seen = recall(p);
  const fetched = isAgy ? { reading: null, checkedAt: null, on: false } : readFetched(p, settings.fable, platform, now);
  const f = fetched.reading ?? {};
  const resolveSide = (side, got, sec) => {
    const own = undefined;
    const saved = toLimit(side?.saved, sec);
    const live = !isAgy ? toLimit(got, sec) : undefined;
    const sent = Array.isArray(side?.sent) ? side.sent.map((s) => toLimit(s, sec)).filter(Boolean) : [];
    const res = toShow({ own, saved, fetched: live, sent }, now);
    if (!res || (res.resetsAt && res.resetsAt.getTime() <= now.getTime())) return undefined;
    const hist = Array.isArray(side?.history) && side.history.length ? side.history : undefined;
    return hist ? { ...res, history: hist } : res;
  };
  const alerts = settings.alerts ?? 'default';
  const assessRow = (lim, label, pool, isFable = false) => {
    if (!lim) return null;
    const a = assess(lim, now, alerts);
    return {
      label,
      ...(pool ? { pool } : {}),
      used: a.used,
      level: a.level,
      resetsAt: a.resetsAt ? a.resetsAt.toISOString() : null,
      outAt: a.outAt ? a.outAt.toISOString() : null,
      projected: Number.isFinite(a.projected) ? Math.round(a.projected) : null,
      paceMultiplier: Number.isFinite(a.paceMultiplier) ? +a.paceMultiplier.toFixed(2) : null,
      burst: !!a.burst,
      burstRatePerHr: Number.isFinite(a.burstRatePerHr) ? +a.burstRatePerHr.toFixed(1) : null,
      assessed: a,
      isFable,
    };
  };

  const rows = [];
  const limits = {};
  let primaryPool = 'gemini', hasBothPools = false, otherPool = null;
  if (isAgy) {
    const groups = seen?.groups ?? {};
    const resolved = {};
    for (const [g, name] of [['gemini', 'Gemini'], ['3p', '3P']]) {
      const gs = groups[g];
      if (!gs) continue;
      const s = resolveSide(gs.session, null, SESSION_SEC);
      const w = resolveSide(gs.week, null, WEEK_SEC);
      if (s || w) resolved[g] = { s, w };
      if (s) rows.push(assessRow(s, `${name} Session`, g));
      if (w) rows.push(assessRow(w, `${name} Weekly`, g));
    }
    hasBothPools = !!(resolved.gemini && resolved['3p']);
    primaryPool = resolved.gemini ? 'gemini' : resolved['3p'] ? '3p' : 'gemini';
    const picked = resolved[primaryPool];
    if (picked?.s) limits.session = { ...picked.s, pool: primaryPool };
    if (picked?.w) limits.week = { ...picked.w, pool: primaryPool };
    const otherGroup = primaryPool === '3p' ? 'gemini' : '3p';
    const otherRes = resolved[otherGroup];
    if (otherRes) {
      const items = [
        otherRes.s && { kind: 'session', ...otherRes.s },
        otherRes.w && { kind: 'week', ...otherRes.w },
      ].filter(Boolean);
      if (items.length) otherPool = { group: otherGroup, items };
    }
  } else {
    const s = resolveSide(seen?.session, f.session, SESSION_SEC);
    const w = resolveSide(seen?.week, f.week, WEEK_SEC);
    const rawFab = toLimit(f.fable, WEEK_SEC);
    const fab = rawFab && (!rawFab.resetsAt || rawFab.resetsAt.getTime() > now.getTime()) ? rawFab : undefined;
    const scopeName = typeof f.scopeName === 'string' ? strip(f.scopeName).replace(/[\r\n\t]+/g, ' ').trim().slice(0, 24) : '';
    if (s) { rows.push(assessRow(s, 'Session')); limits.session = s; }
    if (w) { rows.push(assessRow(w, 'Weekly')); limits.week = w; }
    if (fab) {
      rows.push(assessRow(fab, scopeName ? `${scopeName} weekly` : 'Fable weekly', undefined, true));
      limits.fable = scopeName ? { ...fab, scopeName } : fab;
    }
  }
  return {
    host: p.host,
    primaryPool,
    hasBothPools,
    otherPool,
    updatedAt: isoOf(seen?.subscriberSeenAt),
    fetchedAt: fetched.checkedAt ? fetched.checkedAt.toISOString() : null,
    extraUsage: f.extraUsage && Number.isFinite(f.extraUsage.used) ? f.extraUsage : null,
    rows,
    limits,
  };
}

export function statusReport(p, { env, platform, now, oneline = false, tmux = false, json = false, width = null, color = false }) {
  const { settings } = loadSettings(p);
  const snap = buildSnapshot(p, { settings, platform, now });
  const h = hostInfo(p);

  if (json) {
    const body = {
      host: snap.host,
      updatedAt: snap.updatedAt,
      fetchedAt: snap.fetchedAt,
      limits: snap.rows.map(({ assessed: _a, isFable: _f, ...rest }) => rest),
      ...(snap.extraUsage ? { extraUsage: snap.extraUsage } : {}),
    };
    return [JSON.stringify(body, null, 2)];
  }

  const baseTerm = detectTerminal({ env, settings, claudeTheme: () => readClaudeTheme(p.claudeSettings), width: width ?? undefined });

  if (oneline || tmux) {
    if (!Object.keys(snap.limits).length) return [''];
    const depth = baseTerm.colorDepth === 'none' ? 'none'
      : settings.truecolor === 'off' ? '256'
      : (tmux || color) ? 'truecolor' : baseTerm.colorDepth;
    const term = { ...baseTerm, colorDepth: depth };
    const compactSettings = {
      ...settings,
      layout: settings.layout === 'panel' || settings.layout === 'stack' ? 'bar' : settings.layout,
      show: settings.show.filter((id) => ['session', 'fable', 'week', 'budget'].includes(id)),
      cost: 'off',
    };
    if (!compactSettings.show.length) compactSettings.show = ['session', 'week'];
    const data = {
      now,
      ...(p.host === 'antigravity' ? { host: 'antigravity', pool: snap.primaryPool, hasBothPools: snap.hasBothPools } : {}),
      ...(snap.otherPool ? { otherPool: snap.otherPool } : {}),
      model: null, effort: null, memoryUsed: null, costUsd: null, account: 'subscriber', badges: [],
      limits: snap.limits,
    };
    const { text } = render(data, compactSettings, term);
    const first = text.split('\n')[0];
    return [tmux ? toTmux(first) : first];
  }

  const lines = [];
  const useColor = color && baseTerm.colorDepth !== 'none';
  const dashDepth = !useColor ? 'none' : settings.truecolor === 'off' ? '256' : baseTerm.colorDepth;
  const P = palette(settings, baseTerm.theme);
  const isDark = baseTerm.theme !== 'light';
  const paint = (c, s) => (useColor ? fg(c, s) : s);
  const finishLine = (line) => (!useColor ? line
    : settings.colors === 'terminal' ? to16(line, isDark)
    : dashDepth === '256' ? to256(line, P.bg)
    : line);
  const title = `juice status (${h.name})`;
  lines.push(useColor ? bold(paint(P.accent, title)) : title);

  if (!snap.rows.length) {
    lines.push(h.isAgy
      ? 'No cached quota readings yet. Start an Antigravity CLI session and send a message first.'
      : 'No cached quota readings yet. Start Claude Code and wait for the first reply (or turn on Fable with /juice set fable=on).');
    return lines.map(finishLine);
  }

  const pad = Math.max(...snap.rows.map((r) => r.label.length), 10) + 2;
  for (const r of snap.rows) {
    const note = limitNote(r.assessed, now, { clockMode: settings.clock ?? 'auto', resetsMode: settings.resets ?? 'auto' }).text;
    const pace = r.paceMultiplier !== null ? `${r.paceMultiplier.toFixed(1)}x pace` : '';
    const burst = r.burst && r.burstRatePerHr !== null ? `burst +${r.burstRatePerHr.toFixed(0)}%/hr` : '';
    const mark = r.level === 'crit' ? '!!' : r.level === 'warn' ? '!' : '';
    const pctStr = `${String(r.used).padStart(3)}%${mark.padEnd(2)}`;
    const col = r.level === 'crit' ? P.bad : r.level === 'warn' ? P.watch : r.isFable ? P.fable : P.good;
    const extras = [note, pace, burst].filter(Boolean).join(' · ');
    lines.push(`  ${r.label.padEnd(pad)}${paint(col, pctStr)}  ${extras}`);
  }
  if (snap.extraUsage) {
    lines.push(`  ${'Extra usage'.padEnd(pad)}${String(Math.round(snap.extraUsage.used)).padStart(3)}%`);
  }
  const meta = [];
  if (snap.updatedAt) meta.push(`last seen ${snap.updatedAt.replace('T', ' ').slice(0, 16)}Z`);
  if (snap.fetchedAt) meta.push(`fetched ${snap.fetchedAt.replace('T', ' ').slice(0, 16)}Z`);
  if (meta.length) lines.push(paint(P.mute, `  ${meta.join(' · ')}`));
  return lines.map(finishLine);
}
