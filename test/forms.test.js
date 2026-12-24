import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strip, cells, rgb, sk } from './helpers.js';
import { vis, contrast, to256 } from '../plugin/src/render/ansi.js';
import { DEFAULTS, FORM_IDS } from '../plugin/src/schema.js';
import { NEUTRAL, makeCtx } from '../plugin/src/render/palette.js';
import { form } from '../plugin/src/render/forms.js';
import { CLIMB_MS } from '../plugin/src/render/pieces.js';
import { SAMPLES } from '../plugin/src/samples.js';
import { assess } from '../plugin/src/render/limits.js';


// The forms: shapes instead of a battery, the number after them.
const FORM_W = { pie: [1, 1], sand: [5, 3], slider: [8, 5], race: [9, 6], lives: [5, 3], dots: [8, 5], chevrons: [6, 4], ruler: [10, 7], clock: { 18000: [5, 5], 604800: [7, 7], none: [10, 5] }, led: [10, 6], blocks: { 18000: [5, 5], 604800: [7, 7], none: [10, 5] }, twin: [10, 6], tiers: [10, 6], forecast: [12, 8], redline: [14, 9], fire: [10, 6], spark: [8, 5], vu: [8, 5], fuse: [9, 6], ascii: [10, 7] };
const widthAt = (id, windowSec, small) => { const w = FORM_W[id]; return (Array.isArray(w) ? w : w[windowSec ?? 'none'])[+small]; };
const fm = (style, pct, small = false, elapsed, extra) => strip(form(sk(style, 'dark', extra), { used: pct, paint: 'ok', elapsed }, small));

test('forms: a fixed width at every level, normal and squeezed', () => {
  assert.deepEqual(Object.keys(FORM_W), FORM_IDS);
  for (const id of FORM_IDS) for (const windowSec of [undefined, 18000, 604800]) for (const small of [false, true]) for (const pct of [0, 1, 13, 47, 50, 88, 99, 100]) for (const e of [undefined, 0.25, 0.9])
    assert.equal(vis(form(sk(id), { used: pct, paint: 'warn', elapsed: e, windowSec }, small)), widthAt(id, windowSec, small), `${id} ${pct}% small=${small} window=${windowSec}`);
});

test('forms: the shapes', () => {
  assert.deepEqual([0, 13, 50, 70, 100].map((p) => fm('pie', p)), ['○', '◔', '◑', '◕', '●']);
  assert.equal(fm('sand', 50), '⣿⣿⣤⠂⠂');
  assert.equal(fm('sand', 100), '⣿⣿⣿⣿⣿');
  assert.equal(fm('slider', 0), '●───────');
  assert.equal(fm('slider', 50), '━━━●────');
  assert.equal(fm('slider', 100), '━━━━━━━●');
  assert.equal(fm('race', 47, false, 0.25), '··│·●····');
  assert.equal(fm('race', 47), '····●····', 'no window: no pace line');
  assert.equal(fm('race', 25, false, 0.25), '··●······', 'on pace: you cover the line');
  assert.deepEqual([0, 50, 99, 100].map((p) => fm('lives', p)), ['♥♥♥♥♥', '♥♥♡♡♡', '♥♡♡♡♡', '♡♡♡♡♡']);
  assert.equal(fm('dots', 50), '••••····');
  assert.equal(fm('chevrons', 50), '▸▸▸▹▹▹');
  assert.equal(fm('ruler', 50, false, 0.25), '┣━╋━━────┫');
  assert.equal(fm('ruler', 25, false, 0.5), '┣━━─┿────┫');
  assert.equal(fm('ruler', 50), '┣━━━━────┫');
});

test('forms: without colour they stay, and used differs from left by shape', () => {
  assert.equal(sk('slider', 'dark', { colorDepth: 'none' }).style, 'slider');
  for (const id of FORM_IDS) {
    const none = { colorDepth: 'none' };
    assert.notEqual(fm(id, 30, false, undefined, none), fm(id, 70, false, undefined, none), id);
  }
});

test('forms: lit in the level colour, the rest in the label grey; every form survives 256 colours', () => {
  const ctx = sk('dots'), c = cells(form(ctx, { used: 50, paint: 'crit' }, false));
  assert.equal(c[0].fg, rgb(ctx.P.bad, 38));
  assert.equal(c.at(-1).fg, rgb(ctx.P.mute, 38));
  for (const id of FORM_IDS) assert.ok(!/[34]8;2;/.test(to256(form(sk(id, 'light'), { used: 45, paint: 'warn', elapsed: 0.5 }, false))), id);
});

test('forms: only 100% looks full and only 0% looks empty', () => {
  for (const id of FORM_IDS) for (const small of [false, true]) for (const e of [undefined, 0.5, 0.9, 0.97]) {
    assert.notEqual(fm(id, 99, small, e), fm(id, 100, small, e), `${id} 99 vs 100 small=${small} e=${e}`);
    assert.notEqual(fm(id, 1, small, e), fm(id, 0, small, e), `${id} 1 vs 0 small=${small} e=${e}`);
  }
  assert.equal(fm('pie', 88), '◕');
  assert.equal(fm('pie', 1), '◔');
  assert.equal(fm('sand', 1), '⣀⠂⠂⠂⠂');
  assert.equal(fm('sand', 1, true), '⣀⠂⠂');
  assert.equal(fm('sand', 0), '⠂⠂⠂⠂⠂', 'an empty gauge still shows');
  // Without colour an empty cell must look lighter than the least use: one dot against two.
  const dots = (s) => [...s].reduce((n, ch) => n + (ch.codePointAt(0) - 0x2800).toString(2).replace(/0/g, '').length, 0);
  const mono = (p, small) => fm('sand', p, small, undefined, { colorDepth: 'none' });
  for (const small of [false, true]) assert.ok(dots(mono(1, small)) - dots(mono(0, small)) >= 1 && mono(1, small)[0] === '⣀', `small=${small}`);
});

test('ruler and race: on pace, a little ahead and a little behind always look different', () => {
  for (const small of [false, true]) for (let p = 2; p <= 98; p++) {
    const e = p / 100, r = (u) => fm('ruler', u, small, e).slice(1, -1), q = (u) => fm('race', u, small, e);
    const on = r(p), ahead = r(p + 2), behind = r(p - 2);
    assert.ok(on.includes('╋') && !on.slice(on.indexOf('╋')).includes('━'), `on ${p}% small=${small}: ${on}`);
    // Below about 18% (30% squeezed) one cell is lit: no room inside the fill for an ahead tick.
    if (p + 2 > (small ? 30 : 18)) assert.ok(ahead.slice(ahead.indexOf('╋')).includes('━'), `ahead ${p}% small=${small}: ${ahead}`);
    assert.ok(behind.includes('┿') && !behind.slice(behind.indexOf('┿')).includes('━'), `behind ${p}% small=${small}: ${behind}`);
    assert.ok(!q(p).includes('│'), `race on ${p}%: ${q(p)}`);
    assert.ok(q(p + 2).indexOf('│') < q(p + 2).indexOf('●'), `race ahead ${p}%: ${q(p + 2)}`);
    assert.ok(q(p - 2).indexOf('│') > q(p - 2).indexOf('●'), `race behind ${p}%: ${q(p - 2)}`);
  }
});

test('ruler and race: within a point of even use is on pace, more is ahead or behind, every time', () => {
  for (const small of [false, true]) for (let p = 2; p <= 98; p++) for (const d of [-1.5, -1, -0.5, 0, 0.5, 1, 1.5]) {
    const e = (p + d) / 100, r = fm('ruler', p, small, e).slice(1, -1), q = fm('race', p, small, e), at = `${p}% e=${e} small=${small}`;
    const t = r.search(/[╋┿]/), lit = r.split('━').length - 1 + (r[t] === '╋'), on = Math.abs(p - Math.round(p + d)) <= 1;
    if (on) {
      assert.equal(t, lit - 1 < 0 ? 0 : lit - 1, `ruler on pace ${at}: ${r}`);
      assert.ok(!q.includes('│'), `race on pace ${at}: ${q}`);
    }
  }
  // 11 with 12 gone and 12 with 13 gone are both a point behind: same look, no flicker.
  assert.equal(fm('ruler', 11, false, 0.12), fm('ruler', 11, false, 0.11));
  assert.equal(fm('ruler', 12, false, 0.13), fm('ruler', 12, false, 0.12));
  // A half point rounds up even where floating point says 14.4999…: 16% with 14.5% gone is a point ahead, on pace.
  assert.ok(!fm('race', 16, false, 0.145).includes('│'));
  // Nothing used just after a reset is on pace: no tick, as ┿ would say behind.
  for (const small of [false, true]) for (const e of [0.001, 0.01, 0.013]) assert.doesNotMatch(fm('ruler', 0, small, e), /[╋┿]/, `e=${e} small=${small}`);
  assert.match(fm('ruler', 0, false, 0.05), /┿/, 'behind still shows at 0% once even use is past a point');
  assert.match(fm('ruler', 0, true, 0.2), /┿/, 'behind still shows at 0% once even use is past a point, squeezed too');
});
test('forms: an exact half cell rounds down, so a cell lights only when more than half is used', () => {
  assert.equal(fm('dots', 50, true), '••···');
  assert.equal(fm('lives', 50, true), '♥♡♡');
  assert.equal(fm('chevrons', 50, true), '▸▸▹▹');
  assert.equal(fm('dots', 51, true), '•••··');
  assert.equal(fm('dots', 1, true), '•····', 'but any use still lights one');
});
test('forms: a missing percentage draws like 0 at the fixed width and never throws', () => {
  for (const id of FORM_IDS) for (const small of [false, true]) for (const pct of [undefined, NaN, null]) {
    assert.equal(fm(id, pct, small, 0.5), fm(id, 0, small, 0.5), `${id} ${pct}`);
    assert.equal(vis(form(sk(id), { used: pct, paint: 'ok' }, small)), widthAt(id, undefined, small), `${id} ${pct}`);
  }
});

test('forms: an empty or full run sends no empty colour codes', () => {
  for (const [id, p] of [['lives', 100], ['dots', 0], ['chevrons', 0], ['dots', 100]]) assert.doesNotMatch(form(sk(id), { used: p, paint: 'ok' }, false), /m\x1b\[39m/, id);
});

test('forms: the unused part stands out from the background in every theme', () => {
  for (const theme of ['dark', 'light']) assert.ok(contrast(sk('dots', theme).P.mute, NEUTRAL[theme].bg) >= 3, theme);
});

// The dot family. The sketch state: Session 47% with 57% of 5 hours gone, Weekly 88% with 54% gone, Memory 74% (no window), Fable 41% with no reset time.
const S = { used: 47, paint: 'ok', elapsed: 170 / 300, projected: 47 / (170 / 300), windowSec: 18000 };
const W = { used: 88, paint: 'crit', elapsed: 91 / 168, projected: 88 / (91 / 168), windowSec: 604800 };
const M = { used: 74, paint: 'warn' };
const F = { used: 41, paint: 'fable', windowSec: 604800 };
const draw = (id, meter, small = false, extra) => cells(form(sk(id, 'dark', extra), meter, small));
const text = (c) => c.map((x) => x.ch).join('');
const inks = (id, meter, small, extra) => {
  const { P } = sk(id);
  return draw(id, meter, small, extra).map((x) => Object.keys(P).find((k) => rgb(P[k], 38) === x.fg));
};

test('LED dots: white dots, red when crit, the rest in the label grey', () => {
  assert.equal(text(draw('led', S)), '●●●●●○○○○○');
  assert.deepEqual(inks('led', S), [...Array(5).fill('text'), ...Array(5).fill('mute')]);
  assert.equal(text(draw('led', W)), '●●●●●●●●●○');
  assert.deepEqual(inks('led', W).slice(0, 9), Array(9).fill('bad'));
  assert.equal(text(draw('led', S, true)), '●●●○○○');
  assert.deepEqual(inks('led', { used: 41, paint: 'fable' }).slice(0, 4), Array(4).fill('text'));
});

test('Time blocks count slots from the window, and never shrink with the squeeze', () => {
  assert.equal(text(draw('blocks', S)), '▮▮▯▯▯');
  assert.equal(text(draw('blocks', W)), '▮▮▮▮▮▮▯');
  assert.equal(text(draw('blocks', M)), '▮▮▮▮▮▮▮▯▯▯');
  assert.equal(text(draw('blocks', M, true)).length, 5);
  assert.equal(text(draw('blocks', S, true)), '▮▮▯▯▯');
  assert.equal(text(draw('blocks', W, true)), '▮▮▮▮▮▮▯');
  assert.deepEqual(inks('blocks', M), [...Array(7).fill('watch'), ...Array(3).fill('mute')]);
});

test('Clock dots: a dot per hour or day, a half dot between, ahead of the clock turns amber then red', () => {
  assert.equal(text(draw('clock', S)), '●●◐○○');
  assert.equal(text(draw('clock', { ...S, used: 41 })), '●●○○○');
  assert.equal(text(draw('clock', W)), '●●●●●●○');
  assert.deepEqual(inks('clock', W), ['text', 'text', 'text', 'text', 'watch', 'bad', 'mute']);
  assert.equal(text(draw('clock', { ...W, used: 100 })), '●●●●●●●');
  assert.deepEqual(inks('clock', { ...W, used: 100 }), ['text', 'text', 'text', 'text', 'bad', 'bad', 'bad']);
  assert.equal(text(draw('clock', M)), '●●●●●●●◐○○');
  assert.deepEqual(inks('clock', M).slice(0, 8), Array(8).fill('text'));
  assert.equal(text(draw('clock', M, true)), '●●●◐○');
  assert.equal(text(draw('clock', { used: 91, paint: 'crit' })), '●●●●●●●●●○');
  assert.deepEqual(inks('clock', { used: 91, paint: 'crit' }).slice(0, 9), Array(9).fill('bad'));
  assert.equal(text(draw('clock', F)), '●●●○○○○');
  assert.deepEqual(inks('clock', F).slice(0, 3), Array(3).fill('text'));
  assert.deepEqual([99, 1, 0].map((used) => text(draw('clock', { ...S, used, elapsed: undefined }))), ['●●●●◐', '◐○○○○', '○○○○○']);
});

test('Clock dots: while the picture climbs, no dot is ahead', () => {
  const meter = { used: 60, paint: 'warn', elapsed: 0.3, windowSec: 18000 };
  const ctx = sk('clock'), at = (frame) => cells(form({ ...ctx, animate: true, now: new Date(frame * CLIMB_MS + CLIMB_MS / 2) }, meter, false)).map((x) => Object.keys(ctx.P).find((k) => rgb(ctx.P[k], 38) === x.fg));
  assert.ok(!at(0).some((k) => k === 'watch' || k === 'bad'), 'frame 0');
  assert.ok(at(3).includes('watch'), 'frame 3');
});

// Reset a whole window or more away (a slow PC clock): elapsed is 0, which is no clock, not "no time has gone".
test('a pace of exactly 0 draws like no clock: nothing is ahead in Clock dots, Twin track or Pace tiers', () => {
  const none = { used: 3, paint: 'ok', windowSec: 18000 }, zero = { ...none, elapsed: 0 };
  for (const id of ['clock', 'twin', 'tiers']) {
    assert.equal(text(draw(id, zero)), text(draw(id, none)), id);
    assert.deepEqual(inks(id, zero), inks(id, none), id);
    assert.ok(!inks(id, zero).some((k) => k === 'watch' || k === 'bad'), `${id}: nothing amber or red`);
  }
  assert.doesNotMatch(text(draw('twin', zero)), /[▀▄]/);
  assert.doesNotMatch(text(draw('tiers', zero)), /#/);
});

test('Twin track: used and gone is full, used ahead keeps the top, gone unused keeps the bottom', () => {
  assert.equal(text(draw('twin', S)), '█████▄····');
  assert.equal(text(draw('twin', W)), '█████▀▀▀▀·');
  assert.equal(text(draw('twin', M)), '███████···');
  assert.deepEqual(inks('twin', S), [...Array(6).fill('good'), ...Array(4).fill('mute')]);
  for (let used = 0; used <= 100; used++) assert.doesNotMatch(text(draw('twin', { used, paint: 'ok', windowSec: 18000 })), /[▀▄]/, `no clock: ${used}%`);
});

test('Pace tiers: + on pace, # ahead, ! ahead near the end, and no clock means + only', () => {
  assert.equal(text(draw('tiers', S)), '+++++·····');
  assert.equal(text(draw('tiers', W)), '+++++###!·');
  assert.equal(text(draw('tiers', M)), '+++++++···');
  assert.equal(text(draw('tiers', W, true)), '+++##·');
  assert.equal(text(draw('tiers', { used: 100, paint: 'crit', elapsed: 0.5, windowSec: 18000 }, true)), '+++##!', 'squeezed: the last cell starts past 80%');
  assert.deepEqual(inks('tiers', W), [...Array(5).fill('bad'), 'watch', 'watch', 'watch', 'bad', 'mute']);
  for (let used = 0; used <= 100; used++) assert.match(text(draw('tiers', { used, paint: 'ok' })), /^\+*·*$/, `no clock: ${used}%`);
});

test('Pace tiers: a ! in the bar only when the battery is red', () => {
  const now = new Date(1e12), ctx = sk('tiers');
  for (const small of [false, true]) for (let used = 0; used <= 100; used++) for (let e = 1; e <= 99; e++) {
    const assessed = assess({ used, resetsAt: new Date(now.getTime() + 18000 * 1000 * (1 - e / 100)), windowSec: 18000 }, now);
    const bar = strip(form(ctx, { used: assessed.used, paint: assessed.level, elapsed: assessed.elapsed, projected: assessed.projected, windowSec: assessed.windowSec }, small));
    if (bar.includes('!')) assert.equal(assessed.level, 'crit', `${used}% with ${e}% gone small=${small}: ${bar}`);
  }
});

test('Forecast: = for what is used, x for where the pace ends up, - for the rest', () => {
  assert.equal(text(draw('forecast', S)), '======xxxx--');
  assert.deepEqual(inks('forecast', S), [...Array(6).fill('good'), ...Array(4).fill('sub'), 'mute', 'mute']);
  assert.equal(text(draw('forecast', W)), '===========x');
  assert.deepEqual(inks('forecast', W), [...Array(11).fill('bad'), 'bad']);
  assert.equal(text(draw('forecast', M)), '=========---');
  assert.equal(text(draw('forecast', S, true)), '====xxx-');
  assert.equal(text(draw('forecast', { ...S, paint: 'warn', projected: 100 })).slice(6), 'xxxxxx');
  assert.deepEqual(inks('forecast', { ...S, paint: 'warn', projected: 100 }).slice(6, 8), ['watch', 'watch']);
  for (const used of [0, 1, 47, 100]) assert.doesNotMatch(text(draw('forecast', { ...S, used, projected: undefined })), /x/, `no projected: ${used}%`);
  assert.doesNotMatch(text(draw('forecast', { used: 0, paint: 'ok', elapsed: 0.5, projected: 0, windowSec: 18000 })), /x/, '0%: no use, no forecast');
});

test('Forecast: while the picture climbs, the forecast is hidden too', () => {
  const meter = { used: 60, paint: 'warn', elapsed: 0.3, projected: 150, windowSec: 18000 };
  const ctx = sk('forecast'), at = (frame) => text(cells(form({ ...ctx, animate: true, now: new Date(frame * CLIMB_MS + CLIMB_MS / 2) }, meter, false)));
  assert.doesNotMatch(at(0), /x/, 'frame 0');
  assert.match(at(3), /x/, 'frame 3');
});

test('Redline: a bracketed track with an amber and a red zone, and a bold needle where you are', () => {
  assert.equal(text(draw('redline', S)), '[-----v--==##]');
  assert.equal(text(draw('redline', W)), '[--------==v#]');
  assert.equal(text(draw('redline', M)), '[--------v=##]');
  assert.equal(text(draw('redline', S, true)), '[---v-=#]');
  assert.equal(text(draw('redline', { used: 0, paint: 'ok' }, true)), '[v----=#]', 'empty: the needle sits on the first cell');
  assert.equal(text(draw('redline', { used: 100, paint: 'crit' })), '[--------==#v]');
  assert.deepEqual(inks('redline', S), ['sub', ...Array(5).fill('mute'), 'good', 'mute', 'mute', 'watch', 'watch', 'bad', 'bad', 'sub']);
  assert.equal(form(sk('redline'), S, false).match(/\x1b\[1m/g).length, 1, 'the needle is bold');
  assert.match(form(sk('redline'), S, false), /\x1b\[1m[^v]*v/);
});

test('Fire edge: a solid fill, and when amber or red its last cells burn down to the edge', () => {
  assert.equal(text(draw('fire', S)), '█████·····');
  assert.equal(text(draw('fire', W)), '██████▓▒░·');
  assert.equal(text(draw('fire', M)), '████▓▒░···');
  assert.equal(text(draw('fire', W, true)), '███▒░·');
  const warn = (used) => text(draw('fire', { used, paint: 'warn' }));
  assert.deepEqual([5, 20, 30].map(warn), ['░·········', '▒░········', '▓▒░·······']);
  assert.deepEqual(inks('fire', W), [...Array(9).fill('bad'), 'mute']);
  for (let used = 0; used <= 100; used++) {
    for (const paint of ['ok', 'fable']) assert.doesNotMatch(text(draw('fire', { used, paint })), /[▓▒░]/, `fine: ${used}%`);
    for (const paint of ['warn', 'crit']) for (const small of [false, true]) {
      const bar = text(draw('fire', { used, paint }, small)), fill = [...bar].filter((ch) => ch !== '·').length, edge = [...bar].filter((ch) => '▓▒░'.includes(ch)).length;
      assert.ok(edge <= fill && edge <= (small ? 2 : 3), `${paint} ${used}% small=${small}: ${bar}`);
    }
  }
});

test('Clock dots: on pace or behind is never ahead of the clock, at any use', () => {
  for (const windowSec of [18000, 604800]) for (let used = 1; used <= 99; used++) for (const gap of [0, 3]) {
    if (used + gap > 100) continue;
    const meter = { used, paint: 'ok', elapsed: (used + gap) / 100, windowSec };
    assert.ok(!inks('clock', meter).some((k) => k === 'watch' || k === 'bad'), `${used}% used, ${used + gap}% gone, window ${windowSec}: ${text(draw('clock', meter))}`);
  }
});
