// `juice status`: local usage dashboard with visual batteries, tmux/prompt one-liner, --all dual-host view,
// --check exit codes, --history burn timeline, --notify alerts, and machine-readable JSON from cached readings.
// Zero network calls, zero tokens, zero secrets.
import { loadSettings } from './settings.js';
import { recall } from './lastseen.js';
import { readFetched } from './fetched.js';
import { detectTerminal, readClaudeTheme } from './terminal.js';
import { toShow, toMs } from './readings.js';
import { assess } from './render/limits.js';
import { render } from './render/index.js';
import { battery } from './render/pieces.js';
import { form, isForm } from './render/forms.js';
import { toTmux, to16, to256, strip, fg, bold } from './render/ansi.js';
import { palette } from './render/palette.js';
import { limitNote, clock } from './render/words.js';
import { paths, hostInfo } from './paths.js';
import { buildHostHistory, formatHistorySection } from './history.js';
import { evaluateAlerts, sendNotifications, LEVEL_RANK } from './notify.js';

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
const formatStamp = (iso, now, clockMode) => {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : clock(d, now, clockMode);
};

const worstOf = (levels) => {
  let w = 'ok';
  for (const lv of levels) if ((LEVEL_RANK[lv] ?? 0) > LEVEL_RANK[w]) w = lv;
  return w;
};

export function exitCodeForLevel(level) {
  return level === 'crit' ? 2 : level === 'warn' ? 1 : 0;
}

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
  const assessRow = (lim, label, key, pool, isFable = false) => {
    if (!lim) return null;
    const a = assess(lim, now, alerts);
    return {
      key,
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
      if (s) rows.push(assessRow(s, `${name} Session`, `antigravity:${g}:session`, g));
      if (w) rows.push(assessRow(w, `${name} Weekly`, `antigravity:${g}:week`, g));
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
    const fabBase = rawFab && (!rawFab.resetsAt || rawFab.resetsAt.getTime() > now.getTime()) ? rawFab : undefined;
    const fab = fabBase && Array.isArray(f.fable?.history) && f.fable.history.length ? { ...fabBase, history: f.fable.history } : fabBase;
    const scopeName = typeof f.scopeName === 'string' ? strip(f.scopeName).replace(/[\r\n\t]+/g, ' ').trim().slice(0, 24) : '';
    if (s) { rows.push(assessRow(s, 'Session', 'claude:session')); limits.session = s; }
    if (w) { rows.push(assessRow(w, 'Weekly', 'claude:week')); limits.week = w; }
    if (fab) {
      rows.push(assessRow(fab, scopeName ? `${scopeName} weekly` : 'Fable weekly', 'claude:fable', undefined, true));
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
    worstLevel: worstOf(rows.map((r) => r.level)),
  };
}

function drawRowBar(r, { settings, P, baseTerm, useColor, now }) {
  const paintLevel = r.level === 'ok' && r.isFable ? 'fable' : r.level;
  const style = settings.battery ?? 'glossy';
  const ctx = {
    P,
    dark: baseTerm.theme !== 'light',
    round: useColor && baseTerm.ends === 'round',
    mono: !useColor,
    style,
    settings,
    now,
    animate: false,
  };
  if (isForm(style)) {
    const raw = form(ctx, { used: r.used, paint: paintLevel, assessed: r.assessed, history: r.assessed?.history }, false);
    return useColor ? raw : strip(raw);
  }
  const raw = battery(ctx, r.used, paintLevel, 10, r.assessed?.elapsed);
  return useColor ? raw : strip(raw);
}

function renderOneHost(p, { env, platform, now, oneline, tmux, width, color, history, notifyMode, spawnImpl, writeBell }) {
  const { settings } = loadSettings(p);
  const snap = buildSnapshot(p, { settings, platform, now });
  const h = hostInfo(p);

  let transitions = [];
  if (notifyMode && notifyMode !== 'off') {
    const effectiveMode = notifyMode === true ? (settings.notify !== 'off' ? settings.notify : 'bell') : notifyMode;
    const buckets = snap.rows.map((r) => ({
      key: r.key,
      label: r.label,
      used: r.used,
      level: r.level,
      resetsAtMs: r.assessed?.resetsAt?.getTime() ?? null,
      note: limitNote(r.assessed, now, { clockMode: settings.clock ?? 'auto', resetsMode: settings.resets ?? 'auto' }).text,
    }));
    transitions = evaluateAlerts(p, buckets, now);
    if (transitions.length) sendNotifications(transitions, { mode: effectiveMode, platform, env, spawnImpl, writeBell });
  }

  const jsonBody = {
    host: snap.host,
    updatedAt: snap.updatedAt,
    fetchedAt: snap.fetchedAt,
    worstLevel: snap.worstLevel,
    limits: snap.rows.map(({ assessed: _a, isFable: _f, key: _k, ...rest }) => rest),
    ...(snap.extraUsage ? { extraUsage: snap.extraUsage } : {}),
  };

  const baseTerm = detectTerminal({ env, settings, claudeTheme: () => readClaudeTheme(p.claudeSettings), width: width ?? undefined });

  if (oneline || tmux) {
    if (!Object.keys(snap.limits).length) return { lines: [''], snap, jsonBody, transitions, hasData: false };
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
    return { lines: [tmux ? toTmux(first) : first], snap, jsonBody, transitions, hasData: true };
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
    return { lines: lines.map(finishLine), snap, jsonBody, transitions, hasData: false };
  }

  const pad = Math.max(...snap.rows.map((r) => r.label.length), 10) + 2;
  for (const r of snap.rows) {
    const note = limitNote(r.assessed, now, { clockMode: settings.clock ?? 'auto', resetsMode: settings.resets ?? 'auto' }).text;
    const pace = r.paceMultiplier !== null ? `${r.paceMultiplier.toFixed(1)}x pace` : '';
    const burst = r.burst && r.burstRatePerHr !== null ? `burst +${r.burstRatePerHr.toFixed(0)}%/hr` : '';
    const mark = r.level === 'crit' ? '!!' : r.level === 'warn' ? '!' : '';
    const pctStr = `${String(r.used).padStart(3)}%${mark.padEnd(2)}`;
    const col = r.level === 'crit' ? P.bad : r.level === 'warn' ? P.watch : r.isFable ? P.fable : P.good;
    const bar = drawRowBar(r, { settings, P, baseTerm, useColor, now });
    const extras = [note, pace, burst].filter(Boolean).join(' · ');
    lines.push(`  ${r.label.padEnd(pad)}${paint(col, pctStr)}  ${bar}${extras ? `  ${extras}` : ''}`);
  }
  if (snap.extraUsage) {
    lines.push(`  ${'Extra usage'.padEnd(pad)}${String(Math.round(snap.extraUsage.used)).padStart(3)}%`);
  }
  if (history) {
    const ascii = settings.battery === 'ascii' || !useColor;
    const hist = buildHostHistory(p, { now, settings, ascii, platform });
    if (hist.buckets.length) {
      lines.push(paint(P.mute, '  Burn timeline:'));
      lines.push(...formatHistorySection(hist, { useColor, P, now, settings, heading: false }));
    }
  }
  const clockMode = settings.clock ?? 'auto';
  const meta = [];
  const seenStamp = formatStamp(snap.updatedAt, now, clockMode);
  const fetchedStamp = formatStamp(snap.fetchedAt, now, clockMode);
  if (seenStamp) meta.push(`last seen ${seenStamp}`);
  if (fetchedStamp) meta.push(`fetched ${fetchedStamp}`);
  if (meta.length) lines.push(paint(P.mute, `  ${meta.join(' · ')}`));
  return { lines: lines.map(finishLine), snap, jsonBody, transitions, hasData: true };
}

export function statusCommand(p, {
  env, platform, now,
  oneline = false, tmux = false, json = false, width = null, color = false,
  all = false, history = false, notify = false, spawnImpl, writeBell,
}) {
  const targets = all
    ? [paths(env, { host: 'claude' }), paths(env, { host: 'antigravity' })]
    : [p];
  const results = targets.map((tp) => renderOneHost(tp, {
    env, platform, now, oneline, tmux, width, color, history, notifyMode: notify, spawnImpl, writeBell,
  }));
  const worstLevel = worstOf(results.map((r) => r.snap.worstLevel));
  const exitCode = exitCodeForLevel(worstLevel);
  const transitions = results.flatMap((r) => r.transitions);

  if (json) {
    const body = all
      ? { host: 'all', worstLevel, hosts: results.map((r) => r.jsonBody) }
      : results[0].jsonBody;
    return { lines: [JSON.stringify(body, null, 2)], worstLevel, exitCode, transitions };
  }

  if (all && (oneline || tmux)) {
    const active = results.filter((r) => r.hasData && r.lines[0]);
    if (!active.length) return { lines: [''], worstLevel, exitCode, transitions };
    if (active.length === 1) return { lines: active[0].lines, worstLevel, exitCode, transitions };
    const sep = tmux ? ' #[default]│ ' : ' │ ';
    const tagged = active.map((r) => `${r.snap.host === 'antigravity' ? 'Agy ' : 'Claude '}${r.lines[0]}`);
    return { lines: [tagged.join(sep)], worstLevel, exitCode, transitions };
  }

  const lines = [];
  results.forEach((r, i) => {
    if (i > 0) lines.push('');
    lines.push(...r.lines);
  });
  return { lines, worstLevel, exitCode, transitions };
}

export function statusReport(p, opts) {
  return statusCommand(p, opts).lines;
}
