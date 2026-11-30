import { fg } from './ansi.js';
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
};
export const isForm = (ctx) => Object.hasOwn(FORMS, ctx.style);
// meter: { used 0..100, paint ok|warn|crit|fable, elapsed 0..1 }; the pace mark stays hidden until the climbing picture shows its whole fill.
export function form(ctx, { used, paint, elapsed }, small) {
  const [widths, draw] = FORMS[ctx.style];
  return draw(ctx, tone(ctx, paint), Math.max(0, Math.min(100, climb(ctx, used || 0, paint))) / 100, widths[small ? 1 : 0], paced(ctx, paint, elapsed));
}
