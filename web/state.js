// The customizer's state without the page: the settings chosen, the battery order (hidden ones too, so one switched
// back on returns to its place), the colour-picker values per terminal, and whether the command must name settings
// even at their neutral defaults. Each change returns a new state; every setting goes through schema's applySet,
// so the page follows the same rules as /juice set. app.js draws it. The preview's own rules are at the end.
import { SHOW_IDS, COLOR_KEYS as KEYS, LOOKS, sanitize, applySet, toPair, parseLink, toCommand, encodeLink, readability } from '../plugin/src/schema.js';
import { PRESETS } from '../plugin/src/render/palette.js';
import { render } from '../plugin/src/render/index.js';
import { assess, memLevel } from '../plugin/src/render/limits.js';
import { RESERVE } from '../plugin/src/render/fit.js';
import { strip } from '../plugin/src/render/ansi.js';
import { SAMPLES, withAccount, withHost } from '../plugin/src/samples.js';

export const FIXED = ['model', 'effort', 'folder', 'branch', 'tokens', 'duration', 'budget'];
export const BATTERIES = SHOW_IDS.filter((id) => !FIXED.includes(id));

const CHOSEN_KEYS = ['terminal', 'motion', 'truecolor', 'clock', 'resets', 'alerts'];
const presetColors = (id) => ({ dark: PRESETS[id].dark.slice(), light: PRESETS[id].light.slice() });
const asColors = (customs) => Object.fromEntries(['dark', 'light'].map((t) => [t, Object.fromEntries(KEYS.map((k, i) => [k, customs[t][i]]))]));
const put = (st, key, value) => ({ ...st, s: applySet(st.s, [toPair(key, value)]).settings });

export function fromSettings(s, flags = {}) {
  const shown = s.show.filter((id) => BATTERIES.includes(id));
  const chosen = Object.fromEntries(CHOSEN_KEYS.map((k) => [`${k}Chosen`, Boolean(flags[`${k}Chosen`])]));
  return {
    s, ...chosen,
    order: [...shown, ...BATTERIES.filter((id) => !shown.includes(id))],
    customs: typeof s.colors === 'string' ? presetColors(s.colors) : Object.fromEntries(['dark', 'light'].map((t) => [t, KEYS.map((k) => s.colors[t][k])])),
  };
}
export const reset = () => fromSettings(sanitize({}, { allowBadges: false }).settings);

// Where the page starts, on load and whenever the address changes: a valid shared link wins, then the settings saved
// last time (savedText, as stored), then the defaults. A link never brings badges. damaged: the address held a
// settings link that was cut short or mangled, so the page should say why it shows something else.
export function startFrom(hash, savedText) {
  let settings, damaged = false;
  try { settings = parseLink(hash); } catch {
    damaged = hash.startsWith('#c=');
    try { settings = sanitize(JSON.parse(savedText), { allowBadges: false }).settings; } catch { settings = sanitize({}, { allowBadges: false }).settings; }
  }
  return { st: fromSettings(settings), damaged };
}

// ---------- the look rows and where the page starts ----------
// The filter chips ("All" is not one). Each look is in at least one.
export const CHIPS = [
  { id: 'simple', name: 'Simple', looks: ['juice', 'basics', 'quiet', 'anywhere'] },
  { id: 'dev', name: 'Developer', looks: ['split', 'dev', 'pulse', 'costwatch'] },
  { id: 'colourful', name: 'Colourful', looks: ['retro', 'nightowl', 'capsule', 'roadtrip', 'sand', 'fablefirst', 'pulse'] },
  { id: 'easy', name: 'Easy to read', looks: ['easy', 'colorblind', 'spotlight', 'everything'] },
  { id: 'detail', name: 'More detail', looks: ['everything', 'costwatch', 'dev'] },
];

const ALL_CHOSEN = Object.fromEntries(CHOSEN_KEYS.map((k) => [`${k}Chosen`, true]));
// What a row draws and what clicking it gives: the look on top of the settings the page started from ('yours' is
// the start itself). start is a state.
export const rowOf = (start, id) => (id === 'yours' ? start.s : applySet(start.s, [`look=${id}`]).settings);
export const pickRow = (st, start, id) => fromSettings(rowOf(start, id), st);
// "Changed" means the copied command differs.
export const differs = (a, b) => toCommand(a, ALL_CHOSEN) !== toCommand(b, ALL_CHOSEN);
// The look the start already is, else Juice.
export const baseFor = (start) => (LOOKS.find((l) => !differs(rowOf(start, l.id), start.s)) || { id: 'juice' }).id;

// The text for sessionStorage 'juice-tab': a map from each address the page wrote (the last 5) to what it started
// from there (and what came in, for the Yours row), so a reload or Back can tell the page's own addresses from a link
// that came in.
const KEEP = 5;
export function tabRecord({ prev = null, wrote, start, mine = null, st = {}, yours, base }) {
  let map = {};
  try { const p = JSON.parse(prev); if (p && typeof p === 'object' && !Array.isArray(p)) map = p; } catch { /* none */ }
  delete map[wrote];
  const chosen = Object.fromEntries(CHOSEN_KEYS.map((k) => [`${k}Chosen`, !!st[`${k}Chosen`]]));
  map[wrote] = { start: encodeLink(start.s), mine: mine ? encodeLink(mine.s) : undefined, yours: !!yours, base, ...chosen };
  for (const k of Object.keys(map).slice(0, -KEEP)) delete map[k];
  return JSON.stringify(map);
}

// What the page starts as, on load and whenever the address changes. tabText is the raw 'juice-tab' text, or null
// when it is missing or storage is blocked (then a valid link counts as one that came in, the safe side).
export function arrive({ hash, savedText, tabText }) {
  let map = null;
  try { map = JSON.parse(tabText); } catch { /* none */ }
  const { st, damaged } = startFrom(hash, savedText);
  let linked = false;
  try { parseLink(hash); linked = true; } catch { /* not a link */ }
  if (!linked) {
    const base = baseFor(st);
    return { st, start: st, mine: null, base, yours: false, damaged };
  }
  const rec = map && typeof map === 'object' && Object.hasOwn(map, hash) ? map[hash] : null;
  if (rec && typeof rec === 'object') {
    try {
      const start = fromSettings(parseLink(rec.start));
      const yours = rec.yours === true;
      let mine = yours ? start : null; // a record from before it was kept falls back to the start
      if (yours && typeof rec.mine === 'string') { try { mine = fromSettings(parseLink(rec.mine)); } catch { /* the start it is */ } }
      const base = yours && rec.base === 'yours' ? 'yours' : LOOKS.some((l) => l.id === rec.base) ? rec.base : baseFor(start);
      return { st: fromSettings(st.s, rec), start, mine, base, yours, damaged: false };
    } catch { /* a bad record is no record */ }
  }
  const start = fromSettings(st.s);
  return { st, start, mine: start, base: 'yours', yours: true, damaged: false };
}

// One of the page's single choices (layout, cost, ends, battery, marks, terminal, truecolor, clock, resets, alerts, motion, order, refills).
export function choose(st, key, value) {
  const next = put(st, key, value);
  if (CHOSEN_KEYS.includes(key)) next[`${key}Chosen`] = true;
  return next;
}

// show in the page's order: head items, batteries as ordered, then budget & duration.
const showOnly = (st, want) => put(st, 'show', ['model', 'effort', 'folder', 'branch', ...st.order, 'tokens', 'budget', 'duration'].filter((x) => want.includes(x)));
export const toggleBattery = (st, id) => showOnly(st, st.s.show.includes(id) ? st.s.show.filter((x) => x !== id) : [...st.s.show, id]);

const reordered = (st, order) => showOnly({ ...st, order }, st.s.show);
// One step up (-1) or down (1); past either end nothing moves.
export function moveBattery(st, id, dir) {
  const i = st.order.indexOf(id), j = i + dir;
  if (i < 0 || j < 0 || j >= st.order.length) return st;
  const order = [...st.order];
  [order[i], order[j]] = [order[j], order[i]];
  return reordered(st, order);
}
// Dropped on another battery's row, it takes that row's place.
export function dropBattery(st, id, onto) {
  if (id === onto || !st.order.includes(id) || !st.order.includes(onto)) return st;
  const order = st.order.filter((x) => x !== id);
  order.splice(st.order.indexOf(onto), 0, id);
  return reordered(st, order);
}

// A colour set by name, or 'custom' for the pickers' own colours.
export function choosePreset(st, id) {
  if (id === 'custom') return put(st, 'colors', asColors(st.customs));
  return put({ ...st, customs: presetColors(id) }, 'colors', id);
}
// One colour picker (i: plentyLeft, goingFast, almostEmpty, accent) for one terminal's background.
export function setCustom(st, term, i, hex) {
  if (typeof hex !== 'string' || !/^#[0-9a-f]{6}$/i.test(hex)) return st;
  const customs = { ...st.customs, [term]: st.customs[term].map((c, n) => (n === i ? hex : c)) };
  return put({ ...st, customs }, 'colors', asColors(customs));
}
// Nudges a low-contrast custom colour toward lighter (dark terminal) or darker (light terminal) while preserving hue
// until it meets WCAG AA (>= 4.5:1) against the terminal background.
export function fixContrastHex(hex, term) {
  if (typeof hex !== 'string' || !/^#[0-9a-f]{6}$/i.test(hex)) return hex;
  if (readability(hex, term).level === 'ok') return hex.toLowerCase();
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const goal = term === 'light' ? 0 : 255;
  const mix = (t) => '#' + rgb.map((c) => Math.round(c + (goal - c) * t).toString(16).padStart(2, '0')).join('');
  let lo = 0, hi = 1, best = mix(1);
  for (let step = 0; step < 12; step++) {
    const mid = (lo + hi) / 2, cand = mix(mid);
    if (readability(cand, term).level === 'ok') { best = cand; hi = mid; } else lo = mid;
  }
  return best;
}

// Import a pasted /juice set ... command, juice set ... command, or #c=... link safely (never sets fable or badges).
export function importCommand(st, text) {
  const raw = String(text ?? '').trim();
  if (!raw) return { ok: false, st, error: 'Paste a /juice set command or customizer link first.' };
  if (raw.includes('#c=') || raw.startsWith('c=')) {
    try {
      const hash = raw.includes('#') ? raw.slice(raw.indexOf('#')) : `#${raw}`;
      return { ok: true, st: fromSettings(parseLink(hash), st), warnings: [] };
    } catch {
      return { ok: false, st, error: 'That link looks damaged or incomplete.' };
    }
  }
  const stripped = raw.replace(/^(?:\/?juice\s+)?(?:--host(?:=|\s+)(?:claude|antigravity)\s+)?set\s+/i, '');
  const pairs = stripped.match(/(?:[^\s'"]+|'[^']*'|"[^"]*")+/g)?.map((t) =>
    t.replace(/^(['"])(.*)\1$/, '$2').replace(/^([^=]+)=(['"])(.*)\2$/, '$1=$3')
  ) ?? [];
  const hadRestricted = pairs.some((p) => /^(?:fable|badges|notify)=/i.test(p));
  const safePairs = pairs.filter((p) => !/^(?:fable|badges|notify)=/i.test(p));
  if (!safePairs.length || !safePairs.some((p) => p.includes('='))) {
    return {
      ok: false, st,
      error: hadRestricted
        ? 'fable and badges (plus notify) can only be changed inside your CLI for security.'
        : 'Paste a /juice set key=value command or customizer link.',
    };
  }
  try {
    const r = applySet(sanitize({}, { allowBadges: false }).settings, safePairs);
    if (!r.chosen.length) return { ok: false, st, error: r.warnings[0] || 'No valid settings found in that command.' };
    const flags = Object.fromEntries(CHOSEN_KEYS.map((k) => [`${k}Chosen`, r.chosen.includes(k)]));
    const warnings = hadRestricted ? ['Skipped fable/badges/notify (CLI-only for security).', ...r.warnings] : r.warnings;
    return { ok: true, st: fromSettings(r.settings, flags), warnings };
  } catch (e) {
    return { ok: false, st, error: e?.message || 'Could not read that command.' };
  }
}

// ---------- the preview ----------
export const WIDTHS = { small: 80, medium: 120, wide: 400 };
export const SIM_DEFAULTS = Object.freeze({ memory: 64, session: 47, sessionLeftMin: 130, week: 52, weekLeftHr: 74, burst: false });
export const FONTS = {
  jetbrains: { name: 'JetBrains Mono', stack: "'JetBrains Mono',Consolas,'Cascadia Mono',Menlo,monospace" },
  fira: { name: 'Fira Code', stack: "'Fira Code',Consolas,'Cascadia Mono',Menlo,monospace" },
  plex: { name: 'IBM Plex Mono', stack: "'IBM Plex Mono',Consolas,'Cascadia Mono',Menlo,monospace" },
  system: { name: 'System mono', stack: "Consolas,'Cascadia Mono',Menlo,monospace" },
};

// A chosen terminal colour wins, as in the real line (terminal.js): the Dark/Light switch only stands in for Automatic.
export const termOf = (s, view) => (s.terminal === 'auto' ? view.term : s.terminal);
export const terminalOf = (s, view, columns, { animate = false } = {}) => ({
  columns, theme: termOf(s, view), ends: s.ends === 'plain' ? 'plain' : 'round', colorDepth: s.truecolor === 'off' ? '256' : 'truecolor', animate,
});
const burstHistory = (nowMs, used, resetsMs) => (used >= 20 && used < 100
  ? [[nowMs - 15 * 60_000, Math.max(0, used - 18), resetsMs], [nowMs - 5 * 60_000, Math.max(0, used - 6), resetsMs], [nowMs, used, resetsMs]]
  : undefined);
export function sampleOf(view, nowOverride) {
  const host = view.host === 'antigravity' ? 'antigravity' : 'claude';
  let data = withHost(SAMPLES[view.state] ?? SAMPLES.busy, host);
  data = withAccount(data, host === 'antigravity' && view.plan === 'gateway' ? 'max' : view.plan);
  if (view.model) data = { ...data, model: { name: view.model, isFable: host !== 'antigravity' && view.model.startsWith('Fable') } };
  if (view.badge) data = { ...data, badges: ['[api-v2]'] };
  if (nowOverride instanceof Date) data = { ...data, now: nowOverride };
  if (view.sim && typeof view.sim === 'object') {
    const sim = { ...SIM_DEFAULTS, ...view.sim };
    const nowMs = data.now.getTime();
    const limits = { ...data.limits };
    if (limits.session) {
      const resetsMs = nowMs + Math.max(10, Math.min(295, Number(sim.sessionLeftMin) || 130)) * 60_000;
      const used = Math.max(0, Math.min(100, Math.round(Number(sim.session) || 0)));
      const history = sim.burst ? burstHistory(nowMs, used, resetsMs) : undefined;
      limits.session = { ...limits.session, used, resetsAt: new Date(resetsMs), ...(history ? { history } : { history: undefined }) };
    }
    if (limits.week) {
      const resetsMs = nowMs + Math.max(2, Math.min(166, Number(sim.weekLeftHr) || 74)) * 3600_000;
      const used = Math.max(0, Math.min(100, Math.round(Number(sim.week) || 0)));
      const history = sim.burst ? burstHistory(nowMs, used, resetsMs) : undefined;
      limits.week = { ...limits.week, used, resetsAt: new Date(resetsMs), ...(history ? { history } : { history: undefined }) };
    }
    const mem = Math.max(0, Math.min(100, Math.round(Number(sim.memory) || 0)));
    data = { ...data, memoryUsed: mem, tokens: data.tokens ? { ...data.tokens, used: Math.round((mem / 100) * data.tokens.size) } : data.tokens, limits };
  }
  return data;
}
// Live pace/burst telemetry for the customizer's Quota & Pace Simulator.
export function simTelemetry(s, view) {
  const data = sampleOf(view), alerts = s.alerts ?? 'default';
  const memUsed = Number.isFinite(data.memoryUsed) ? data.memoryUsed : 0;
  return {
    alerts,
    memory: { used: memUsed, level: memLevel(memUsed, alerts) },
    session: data.limits.session ? assess(data.limits.session, data.now, alerts) : null,
    week: data.limits.week ? assess(data.limits.week, data.now, alerts) : null,
  };
}
// A battery the preview's plan/host has no limit for can't be switched on; memory is every plan's.
export const offered = (view, id) => id === 'memory' || id in sampleOf(view).limits;

// The preview line and the facts its note tells: what didn't fit (dropped) and whether nothing is switched on (blank).
// A real status line keeps a few columns free for host indent, so the preview does too.
export function previewOf(s, view, { animate = false, now } = {}) {
  const columns = Number.isInteger(view.cols) && view.cols >= 40 ? view.cols : WIDTHS[view.width];
  const { text, dropped } = render(sampleOf(view, now), s, terminalOf(s, view, columns - RESERVE, { animate }));
  return { text, dropped, columns, term: termOf(s, view), blank: !strip(text).trim() };
}
