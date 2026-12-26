// Local burn timeline & usage analytics from cached rolling history in lastseen.json and fable.json.
// Zero network calls, zero background daemons, zero secrets.
import { recall } from './lastseen.js';
import { readFetched } from './fetched.js';
import { loadSettings } from './settings.js';
import { paths, hostInfo } from './paths.js';
import { toMs } from './readings.js';
import { assess } from './render/limits.js';
import { limitNote, formatDuration, clock } from './render/words.js';
import { detectTerminal, readClaudeTheme } from './terminal.js';
import { palette } from './render/palette.js';
import { fg, bold, strip, to16, to256 } from './render/ansi.js';

const SESSION_SEC = 18000, WEEK_SEC = 604800, TOLERANCE = 60000;
const SPARK_UNI = '\u2581\u2582\u2583\u2584\u2585\u2586\u2587\u2588';
const SPARK_ASCII = '._-=+*#%';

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

export function renderCurve(values, { ascii = false, maxWidth = 12 } = {}) {
  const glyphs = ascii ? SPARK_ASCII : SPARK_UNI;
  if (!Array.isArray(values) || !values.length) return '';
  let pts = values.filter(Number.isFinite);
  if (!pts.length) return '';
  if (pts.length > maxWidth) {
    const out = [];
    for (let i = 0; i < maxWidth; i++) {
      const idx = Math.round((i / (maxWidth - 1)) * (pts.length - 1));
      out.push(pts[idx]);
    }
    pts = out;
  }
  const min = Math.min(...pts), max = Math.max(...pts), span = max - min;
  return pts.map((v) => {
    if (span <= 0) {
      const level = Math.min(glyphs.length - 1, Math.max(0, Math.round((Math.min(100, Math.max(0, v)) / 100) * (glyphs.length - 1))));
      return glyphs[level];
    }
    const norm = (v - min) / span;
    return glyphs[Math.min(glyphs.length - 1, Math.max(0, Math.round(norm * (glyphs.length - 1))))];
  }).join('');
}

function toLimit(r, sec) {
  if (!r || !Number.isFinite(r.used)) return undefined;
  const used = r.used >= 100 ? 100 : Math.min(99, Math.round(Math.max(0, r.used)));
  const t = typeof r.resetsAt === 'string' ? Date.parse(r.resetsAt) : Number.isFinite(r.resetsAt) ? toMs(r.resetsAt) : NaN;
  const d = new Date(t > 0 ? t : NaN);
  return { used, resetsAt: Number.isNaN(d.getTime()) ? null : d, windowSec: sec };
}

export function analyzeBucket({ label, pool, side, windowSec, now, alerts = 'default', ascii = false, isFable = false }) {
  const nowMs = now.getTime();
  const saved = toLimit(side?.saved, windowSec);
  const resetsMs = saved?.resetsAt?.getTime() ?? null;
  if (resetsMs !== null && resetsMs <= nowMs) return null;
  const rawHist = Array.isArray(side?.history) ? side.history : [];
  const active = rawHist.filter((e) => Array.isArray(e) && e.length >= 3
    && Number.isFinite(e[0]) && Number.isFinite(e[1]) && Number.isFinite(e[2])
    && e[0] <= nowMs && e[2] > nowMs
    && (resetsMs === null || Math.abs(e[2] - resetsMs) <= TOLERANCE));
  if (!saved && !active.length) return null;

  // Keep only the trailing non-decreasing segment (post-reset or post-plan-upgrade).
  let segStart = 0;
  for (let i = 1; i < active.length; i++) if (active[i][1] < active[i - 1][1]) segStart = i;
  const tail = active.slice(segStart);
  const currentUsed = saved?.used ?? tail.at(-1)?.[1] ?? 0;
  const effectiveResets = saved?.resetsAt ?? (tail.at(-1) ? new Date(tail.at(-1)[2]) : null);
  const assessed = assess({ used: currentUsed, resetsAt: effectiveResets, windowSec, history: active }, now, alerts);

  let delta = 0, spanMs = 0, avgRatePerHr = null, peakRatePerHr = null;
  if (tail.length >= 2) {
    const first = tail[0], last = tail.at(-1);
    delta = Math.max(0, last[1] - first[1]);
    spanMs = Math.max(0, last[0] - first[0]);
    if (spanMs >= 60_000 && delta > 0) avgRatePerHr = +(delta / (spanMs / 3600e3)).toFixed(1);
    let peak = 0;
    for (let i = 0; i < tail.length; i++) {
      for (let j = i + 1; j < tail.length; j++) {
        const dt = tail[j][0] - tail[i][0];
        const du = tail[j][1] - tail[i][1];
        if (dt >= 5 * 60_000 && du > 0) peak = Math.max(peak, du / (dt / 3600e3));
      }
    }
    if (peak === 0) {
      for (let i = 1; i < tail.length; i++) {
        const dt = tail[i][0] - tail[i - 1][0];
        const du = tail[i][1] - tail[i - 1][1];
        if (dt >= 60_000 && du > 0) peak = Math.max(peak, du / (dt / 3600e3));
      }
    }
    if (peak > 0) peakRatePerHr = +peak.toFixed(1);
  }
  const curveVals = tail.length ? tail.map((e) => e[1]) : [currentUsed];
  return {
    label,
    ...(pool ? { pool } : {}),
    used: assessed.used,
    level: assessed.level,
    points: tail.length,
    delta,
    spanMs,
    avgRatePerHr,
    peakRatePerHr,
    burst: !!assessed.burst,
    burstRatePerHr: Number.isFinite(assessed.burstRatePerHr) ? +assessed.burstRatePerHr.toFixed(1) : null,
    projected: Number.isFinite(assessed.projected) ? Math.round(assessed.projected) : null,
    resetsAt: assessed.resetsAt ? assessed.resetsAt.toISOString() : null,
    outAt: assessed.outAt ? assessed.outAt.toISOString() : null,
    curve: renderCurve(curveVals, { ascii }),
    assessed,
    ...(isFable ? { isFable: true } : {}),
  };
}

export function buildHostHistory(p, { now, settings, ascii = false, platform = process.platform }) {
  const seen = recall(p);
  const h = hostInfo(p);
  const alerts = settings?.alerts ?? 'default';
  const buckets = [];
  let fetchedAt = null;
  if (p.host === 'antigravity') {
    const groups = seen?.groups ?? {};
    for (const [g, name] of [['gemini', 'Gemini'], ['3p', '3P']]) {
      const gs = groups[g];
      if (!gs) continue;
      const s = analyzeBucket({ label: `${name} Session`, pool: g, side: gs.session, windowSec: SESSION_SEC, now, alerts, ascii });
      const w = analyzeBucket({ label: `${name} Weekly`, pool: g, side: gs.week, windowSec: WEEK_SEC, now, alerts, ascii });
      if (s) buckets.push(s);
      if (w) buckets.push(w);
    }
  } else {
    const s = analyzeBucket({ label: 'Session', side: seen?.session, windowSec: SESSION_SEC, now, alerts, ascii });
    const w = analyzeBucket({ label: 'Weekly', side: seen?.week, windowSec: WEEK_SEC, now, alerts, ascii });
    if (s) buckets.push(s);
    if (w) buckets.push(w);
    const fetched = readFetched(p, settings?.fable ?? 'auto', platform, now);
    if (fetched.checkedAt) fetchedAt = fetched.checkedAt.toISOString();
    const fab = fetched.reading?.fable;
    if (fab) {
      const scopeName = typeof fetched.reading.scopeName === 'string'
        ? strip(fetched.reading.scopeName).replace(/[\r\n\t]+/g, ' ').trim().slice(0, 24) : '';
      const fBucket = analyzeBucket({
        label: scopeName ? `${scopeName} weekly` : 'Fable weekly',
        side: { saved: fab, history: Array.isArray(fab.history) ? fab.history : [] },
        windowSec: WEEK_SEC, now, alerts, ascii, isFable: true,
      });
      if (fBucket) buckets.push(fBucket);
    }
  }
  return {
    host: p.host,
    hostName: h.name,
    updatedAt: isoOf(seen?.subscriberSeenAt),
    fetchedAt,
    buckets,
  };
}

export function formatHistorySection(data, { useColor = false, P, now, settings, heading = true }) {
  const paint = (c, s) => (useColor && P ? fg(c, s) : s);
  const lines = [];
  if (heading) {
    const title = `juice history (${data.hostName})`;
    lines.push(useColor && P ? bold(paint(P.accent, title)) : title);
  }
  if (!data.buckets.length) {
    lines.push('  No cached burn history yet. Start a session and wait for a couple of usage updates.');
    return lines;
  }
  const pad = Math.max(...data.buckets.map((b) => b.label.length), 10) + 2;
  for (const b of data.buckets) {
    const col = b.level === 'crit' ? P?.bad : b.level === 'warn' ? P?.watch : b.isFable ? P?.fable : P?.good;
    const curve = paint(col, b.curve.padEnd(12));
    const stats = [];
    if (b.points >= 2) {
      stats.push(`+${b.delta}% in ${formatDuration(b.spanMs)}`);
      if (b.avgRatePerHr !== null) stats.push(`avg ${b.avgRatePerHr}%/hr`);
      if (b.peakRatePerHr !== null && b.peakRatePerHr !== b.avgRatePerHr) stats.push(`peak ${b.peakRatePerHr}%/hr`);
    } else {
      stats.push(`${b.points} sample (collecting)`);
    }
    if (b.burst && b.burstRatePerHr !== null) stats.push(`burst +${b.burstRatePerHr}%/hr`);
    const note = limitNote(b.assessed, now, { clockMode: settings?.clock ?? 'auto', resetsMode: settings?.resets ?? 'auto' }).text;
    if (note) stats.push(note);
    lines.push(`  ${b.label.padEnd(pad)}${curve}  ${String(b.used).padStart(3)}%  ${stats.join(' · ')}`);
  }
  if (heading) {
    const clockMode = settings?.clock ?? 'auto';
    const meta = [];
    const seenStamp = formatStamp(data.updatedAt, now, clockMode);
    const fetchedStamp = formatStamp(data.fetchedAt, now, clockMode);
    if (seenStamp) meta.push(`last seen ${seenStamp}`);
    if (fetchedStamp) meta.push(`fetched ${fetchedStamp}`);
    if (meta.length) lines.push(paint(P?.mute, `  ${meta.join(' · ')}`));
  }
  return lines;
}

export function historyReport(p, { env, platform = process.platform, now, all = false, json = false, color = false }) {
  const targets = all
    ? [paths(env, { host: 'claude' }), paths(env, { host: 'antigravity' })]
    : [p];
  const entries = targets.map((tp) => {
    const { settings } = loadSettings(tp);
    const baseTerm = detectTerminal({ env, settings, claudeTheme: () => readClaudeTheme(tp.claudeSettings) });
    const useColor = color && baseTerm.colorDepth !== 'none';
    const ascii = settings.battery === 'ascii' || baseTerm.colorDepth === 'none';
    const data = buildHostHistory(tp, { now, settings, ascii, platform });
    return { tp, settings, baseTerm, useColor, data };
  });

  if (json) {
    const clean = (d) => ({
      host: d.host,
      updatedAt: d.updatedAt,
      ...(d.fetchedAt ? { fetchedAt: d.fetchedAt } : {}),
      buckets: d.buckets.map(({ assessed: _a, isFable: _f, ...rest }) => rest),
    });
    const body = all ? { host: 'all', hosts: entries.map((e) => clean(e.data)) } : clean(entries[0].data);
    return [JSON.stringify(body, null, 2)];
  }

  const out = [];
  entries.forEach(({ settings, baseTerm, useColor, data }, idx) => {
    if (idx > 0) out.push('');
    const P = palette(settings, baseTerm.theme);
    const isDark = baseTerm.theme !== 'light';
    const dashDepth = !useColor ? 'none' : settings.truecolor === 'off' ? '256' : baseTerm.colorDepth;
    const finishLine = (line) => (!useColor ? line
      : settings.colors === 'terminal' ? to16(line, isDark)
      : dashDepth === '256' ? to256(line, P.bg)
      : line);
    out.push(...formatHistorySection(data, { useColor, P, now, settings, heading: true }).map(finishLine));
  });
  return out;
}
