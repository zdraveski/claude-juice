import { bold, fg } from './ansi.js';
import { tone } from './palette.js';
import { climb, paced } from './pieces.js';

// The forms: a shape instead of a battery, each at [normal, squeezed] width. u is used 0..1, e the even-pace
// point 0..1 (or undefined). Used and left differ by shape, so a form reads without colour too.
// The unused part is in the label grey: a thin · or ♡ in the groove colour all but vanishes.
// [0] is an empty cell: one dot halfway up (blank braille would hide the gauge). Any use shows at least
// two grains (⣀), so without colour 1% is a line on the floor, not one dot moved down from 0%.
const SAND = '⠂⡀⣀⣄⣤⣦⣶⣷⣿';
// x of w steps, rounded (an exact half down: a cell lights only when more than half used), but only 0 looks empty and only 1 looks full (99% must not pass for blocked).
const round = (v) => Math.ceil(v - 0.5 - 1e-9);
const at = (x, w) => (x > 0 && x < 1 ? Math.min(w - 1, Math.max(1, round(x * w))) : Math.round(x * w));
const run = (ctx, c, n, w, on, off) => fg(c, on.repeat(n)) + fg(ctx.P.mute, off.repeat(w - n));
// Glyphs built from code points: src/ takes no new raw non-ASCII (the test in widths.test.js scans for them).
const G = String.fromCharCode;
const BLOCK = [G(0x25ae), G(0x25af)];
// The one rule for time slots: a dot or block per hour of a 5-hour window, per day of a 7-day one, else 10 (5 squeezed).
// A window's slots never shrink: each is a real hour or day.
const slots = (windowSec, small) => (windowSec === 18000 ? 5 : windowSec === 604800 ? 7 : small ? 5 : 10);
const TWIN = { used: '█', ahead: '▀', saved: G(0x2584) };
const EDGE = G(0x2593) + G(0x2592) + '░';
const CLOCK = ['●', G(0x25d0), '○'];
const SPARK = '▁▂▃' + G(0x2584) + '▅▆' + G(0x2587) + '█';
const VU5 = '▁▂' + G(0x2584) + '▆█';
const FUSE_X = G(0x00d7);
// Sorts each of w cells given k used cells, the "now" cell g and the forecast end f: used (before now), ahead (used, but at or
// past now), saved (unused, but before now: time gone that you did not use), forecast (unused, up to f) or free.
// With no clock, g is k: nothing is ahead or saved. With no forecast, f is 0.
const cellKinds = (k, g, w, f = 0) => [...Array(w).keys()].map((i) => (i < k ? (i < g ? 'used' : 'ahead') : i < g ? 'saved' : i < f ? 'forecast' : 'free'));
// k used cells, and the time gone as cells (the used cells themselves when there is no clock).
const paceKinds = (u, w, e, f) => { const k = at(u, w); return cellKinds(k, e === undefined || e === null ? k : at(e, w), w, f); };
// The even-pace mark goes on the same scale as the fill (at), so on pace it lands right where the fill ends.
// gap: used minus even use, in whole points. Within a point you are on pace: the mark goes where yours is (k).
// Further apart but in the same cell: step the mark one cell so ahead or behind shows.
// The tiny add keeps a half point rounding up: 0.145 * 100 is 14.4999… in floating point.
const pt = (x) => Math.round(x * 100 + 1e-9);
const gapOf = (u, e) => pt(u) - pt(e);
const nudge = (t, k, gap) => (Math.abs(gap) <= 1 ? k : t === k ? t + (gap > 0 ? -1 : 1) : t);
const FORMS = {
  pie: [[1, 1], (ctx, c, u) => fg(c, '○◔◑◕●'[at(u, 4)])],
  sand: [[5, 3], (ctx, c, u, w) => {
    const n = Math.max(u > 0 ? 2 : 0, at(u, w * 8));
    return [...Array(w).keys()].map((i) => { const g = Math.max(0, Math.min(8, n - i * 8)); return fg(g ? c : ctx.P.mute, SAND[g]); }).join('');
  }],
  slider: [[8, 5], (ctx, c, u, w) => { const k = at(u, w - 1); return fg(c, '━'.repeat(k) + '●') + fg(ctx.P.mute, '─'.repeat(w - 1 - k)); }],
  // You (●) racing the even pace (│): ahead of the line is going fast. On the line, you cover it.
  race: [[9, 6], (ctx, c, u, w, e) => {
    const k = at(u, w - 1), t = e > 0 && e < 1 ? nudge(at(e, w - 1), k, gapOf(u, e)) : -1;
    return [...Array(w).keys()].map((i) => (i === k ? fg(c, '●') : i === t ? fg(ctx.P.text, '│') : fg(ctx.P.mute, '·'))).join('');
  }],
  // Counts what is left, like the tank: any left at all keeps a heart, any used loses one.
  lives: [[5, 3], (ctx, c, u, w) => run(ctx, c, at(1 - u, w), w, '♥', '♡')],
  dots: [[8, 5], (ctx, c, u, w) => run(ctx, c, at(u, w), w, '•', '·')],
  chevrons: [[6, 4], (ctx, c, u, w) => run(ctx, c, at(u, w), w, '▸', '▹')],
  ruler: [[8, 5], (ctx, c, u, w, e) => {
    // The tick marks the last cell even use would fill: on the fill's end when on pace, inside it when ahead,
    // past it when behind. It is ╋ on a lit cell and ┿ on an unlit one, so the fill always shows in full.
    // On pace with nothing lit there is no fill end to mark, so no tick (┿ there would say behind).
    const k = at(u, w), n = e > 0 && e < 1 ? nudge(at(e, w) - 1, k - 1, gapOf(u, e)) : null;
    const t = n === null || (k === 0 && n < 0) ? -1 : Math.max(0, n);
    let s = '';
    for (let i = 0; i < w; i++) s += i === t ? fg(ctx.P.text, i < k ? '╋' : '┿') : i < k ? fg(c, '━') : fg(ctx.P.mute, '─');
    return fg(ctx.P.sub, '┣') + s + fg(ctx.P.sub, '┫');
  }],
  // White dots, red when nearly out: the number carries the rest.
  led: [[10, 6], (ctx, c, u, w, e, m) => run(ctx, m.paint === 'crit' ? ctx.P.bad : ctx.P.text, at(u, w), w, '●', '○')],
  // A dot per slot; a half dot when the fill ends mid-slot. Dots used ahead of the clock turn amber, then red.
  clock: [slots, (ctx, c, u, w, e, m) => {
    const h = at(u, 2 * w), k = Math.ceil(h / 2), P = ctx.P, clock = e !== undefined && e !== null;
    // "Now" counts in half slots, like the fill: a dot is ahead only when the fill reaches past the clock.
    const gh = clock ? at(e, 2 * w) : h;
    return cellKinds(k, k, w).map((kind, i) => {
      if (kind !== 'used') return fg(P.mute, CLOCK[2]);
      const ink = Math.min(h, 2 * i + 2) > gh ? (u >= 1 || i >= w - 2 ? P.bad : P.watch) : clock || m.paint !== 'crit' ? P.text : P.bad;
      return fg(ink, i === h >> 1 ? CLOCK[1] : CLOCK[0]);
    }).join('');
  }],
  blocks: [slots, (ctx, c, u, w) => run(ctx, c, at(u, w), w, BLOCK[0], BLOCK[1])],
  // + on pace, # ahead of it, ! once the cell starts at 80% or more: a ! in the bar means red.
  tiers: [[10, 6], (ctx, c, u, w, e) => paceKinds(u, w, e).map((kind, i) => {
    if (kind === 'used') return fg(c, '+');
    if (kind === 'ahead') return i / w >= 0.8 ? fg(ctx.P.bad, '!') : fg(ctx.P.watch, '#');
    return fg(ctx.P.mute, '·');
  }).join('')],
  // = used, x where the pace ends up at reset (grey while fine), - the rest. No forecast, no x.
  forecast: [[12, 8], (ctx, c, u, w, e, m) => {
    const f = typeof m.projected === 'number' ? at(Math.min(1, m.projected / 100), w) : 0, x = { crit: ctx.P.bad, warn: ctx.P.watch }[m.paint] || ctx.P.sub;
    return paceKinds(u, w, null, f).map((kind) => (kind === 'used' ? fg(c, '=') : kind === 'forecast' ? fg(x, 'x') : fg(ctx.P.mute, '-'))).join('');
  }],
  // The zones are Memory's own lines (amber from 70%, red from 85%), by each cell's middle. The needle covers its zone glyph.
  // Its widths count cells only: the two brackets make it 14 and 9 wide.
  redline: [[12, 7], (ctx, c, u, w) => {
    const k = at(u, w - 1), P = ctx.P;
    const cell = (i) => { const z = (i + 0.5) / w; return z < 0.7 ? fg(P.mute, '-') : z < 0.85 ? fg(P.watch, '=') : fg(P.bad, '#'); };
    return fg(P.sub, '[') + [...Array(w).keys()].map((i) => (i === k ? bold(fg(c, 'v')) : cell(i))).join('') + fg(P.sub, ']');
  }],
  // A solid fill; amber or red burns its last cells down to an edge, never more cells than are filled.
  fire: [[10, 6], (ctx, c, u, w, e, m) => {
    const k = at(u, w), n = m.paint === 'warn' || m.paint === 'crit' ? Math.min(k, w > 6 ? 3 : 2) : 0;
    return fg(c, '█'.repeat(k - n) + EDGE.slice(3 - n)) + fg(ctx.P.mute, '·'.repeat(w - k));
  }],
  // Used and gone is full, used ahead of the clock keeps the top half, time gone you did not use keeps the bottom half.
  twin: [[10, 6], (ctx, c, u, w, e) => paceKinds(u, w, e).map((kind) => (kind === 'free' ? fg(ctx.P.mute, '·') : fg(c, TWIN[kind]))).join('')],
  // Burn sparkline: plots rolling recent burn samples into k lit bars (smooth curve fallback before history accumulates).
  spark: [[8, 5], (ctx, c, u, w, e, m) => {
    const k = at(u, w);
    if (k === 0) return fg(ctx.P.mute, '·'.repeat(w));
    const hist = Array.isArray(m.history) ? m.history.filter((p) => Array.isArray(p) && Number.isFinite(p[1])) : [];
    let bars = '';
    if (hist.length >= 2) {
      const vals = hist.slice(-k).map((p) => p[1]);
      const lo = Math.min(...vals), hi = Math.max(...vals, lo + 1);
      for (let i = 0; i < k; i++) {
        const v = vals[Math.min(vals.length - 1, Math.floor((i * vals.length) / k))];
        const idx = Math.min(7, Math.max(0, Math.round(((v - lo) / (hi - lo)) * 7)));
        bars += SPARK[idx];
      }
    } else {
      for (let i = 0; i < k; i++) {
        const idx = Math.min(7, Math.max(0, Math.round(((i + 1) / w) * 7)));
        bars += SPARK[idx];
      }
    }
    return fg(c, bars) + (k < w ? fg(ctx.P.mute, '·'.repeat(w - k)) : '');
  }],
  // Stepped audio VU meter: climbs in bar height and shifts green -> amber -> red at high cells.
  vu: [[8, 5], (ctx, c, u, w, e, m) => {
    const k = at(u, w), ramp = w === 5 ? VU5 : SPARK, P = ctx.P;
    let out = '';
    for (let i = 0; i < w; i++) {
      if (i >= k) { out += fg(P.mute, '·'); continue; }
      const z = (i + 1) / w;
      const col = m.paint === 'crit' ? c : z >= 0.85 ? P.bad : z >= 0.65 ? (m.paint === 'warn' ? c : P.watch) : c;
      out += fg(col, ramp[Math.min(ramp.length - 1, i)]);
    }
    return out;
  }],
  // Burning fuse: ━ burned, x live spark, ─ remaining, ○ reset (● when used up).
  fuse: [[9, 6], (ctx, c, u, w, e, m) => {
    const P = ctx.P;
    if (u <= 0) return fg(P.mute, '─'.repeat(w - 1) + '○');
    if (u >= 1) return fg(c, '━'.repeat(w - 1) + '●');
    const inner = w - 2;
    const k = Math.min(inner, Math.max(0, Math.round(u * inner)));
    const sparkCol = m.paint === 'crit' ? P.bad : m.paint === 'warn' ? P.watch : P.accent;
    return (k > 0 ? fg(c, '━'.repeat(k)) : '') + bold(fg(sparkCol, FUSE_X)) + (inner - k > 0 ? fg(P.mute, '─'.repeat(inner - k)) : '') + fg(P.mute, '○');
  }],
  // Pure 7-bit ASCII progress bar: immune to missing Unicode fonts or CJK ambiguous widths everywhere.
  ascii: [[10, 7], (ctx, c, u, w) => {
    const P = ctx.P, inner = w - 2;
    if (u <= 0) return fg(P.sub, '[') + fg(P.mute, '-'.repeat(inner)) + fg(P.sub, ']');
    if (u >= 1) return fg(P.sub, '[') + fg(c, '='.repeat(inner)) + fg(P.sub, ']');
    const k = Math.min(inner - 1, Math.max(0, Math.round(u * (inner - 1))));
    return fg(P.sub, '[') + fg(c, '='.repeat(k) + '>') + (inner - 1 - k > 0 ? fg(P.mute, '-'.repeat(inner - 1 - k)) : '') + fg(P.sub, ']');
  }],
};
export const isForm = (ctx) => Object.hasOwn(FORMS, ctx.style);
// meter: { used 0..100, paint ok|warn|crit|fable, elapsed 0..1, projected (% at the reset, at this pace), windowSec, history }; an elapsed of 0 (the reset a whole window or more away) is no clock, like undefined; the pace mark stays hidden until the climbing picture shows its whole fill.
export function form(ctx, { used, paint, elapsed, projected, windowSec, history }, small) {
  const [widths, draw] = FORMS[ctx.style];
  return draw(ctx, tone(ctx, paint), Math.max(0, Math.min(100, climb(ctx, used || 0, paint))) / 100, typeof widths === 'function' ? widths(windowSec, small) : widths[small ? 1 : 0], paced(ctx, paint, elapsed > 0 ? elapsed : undefined), { paint, projected: paced(ctx, paint, projected), history });
}
