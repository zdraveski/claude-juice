import { NOW, at } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { assess, memLevel } from '../plugin/src/render/limits.js';

const A = (used, s, windowSec) => assess({ used, resetsAt: at(s), windowSec }, NOW);
const H5 = 18000, D7 = 604800;

test('ok / warn / crit levels', () => {
  const a = A(12, 13680, H5);
  assert.equal(a.level, 'ok');
  const b = A(50, 277200, D7);
  assert.equal(b.level, 'warn');
  assert.equal(A(62, 172800, D7).level, 'warn');
});

test('on pace to run out is crit', () => {
  assert.equal(A(88, 7500, H5).level, 'crit');
  assert.equal(A(95, 93600, D7).level, 'crit');
});

test('amber or red on pace to run out says when; on track to finish at the reset, green and a slow 90% do not', () => {
  assert.equal(Math.round((A(88, 7500, H5).outAt - at(0)) / 1000), 1432); // 12% more at 88% per 10500s
  const fast = A(19, 537840, D7); // 19% after 18.6 hours of a week: amber, and empty well before the reset
  assert.equal(fast.level, 'warn');
  assert.ok(fast.outAt > at(0) && fast.outAt < at(537840));
  for (const [used, s, w] of [[60, 7200, H5], [50, 277200, D7]]) {
    assert.equal(A(used, s, w).level, 'warn');
    assert.equal(A(used, s, w).outAt, undefined, `${used}%: amber, but it lasts until the reset`);
  }
  const monday = A(2, D7 - 3 * 3600, D7); // 2% three hours into the week: amber, but too little to guess from
  assert.equal(monday.level, 'warn');
  assert.equal(monday.outAt, undefined);
  assert.equal(A(10, D7 - 8 * 3600, D7).outAt, undefined, 'amber waits for a tenth of the week');
  assert.equal(A(12, 13680, H5).outAt, undefined);
  assert.equal(A(92, 100, H5).outAt, undefined, 'slow enough to last until the reset');
  assert.equal(A(100, 3600, H5).outAt, undefined, 'already out');
});

test('elapsed is the share of the window gone, for the even-pace tick', () => {
  assert.equal(A(10, 9000, H5).elapsed, 0.5);
  assert.equal(A(10, 9000, null).elapsed, undefined);
  assert.equal(A(10, -60, H5).elapsed, undefined);
});

test('fast pace under half used is amber, not red', () => {
  assert.equal(A(19, 537840, D7).level, 'warn'); // 19% a day into the week
  assert.equal(A(50, 320000, D7).level, 'crit');
});

test('gates', () => {
  assert.equal(A(40, 17100, H5).level, 'ok');
  assert.equal(A(3, 9000, H5).level, 'ok');
  const n = A(92, 3600, null);
  assert.equal(n.level, 'crit');
});

test('clamp and refill', () => {
  const c = A(140, 3600, H5);
  assert.equal(c.used, 100); assert.equal(c.level, 'crit');
  const p = A(70, -60, H5);
  assert.equal(p.used, 0); assert.equal(p.resetsAt, null); assert.equal(p.level, 'ok');
});

test('early in a window, half or more used is judged by pace: 84% after 24 minutes is red, not "plenty left"', () => {
  const early = A(84, H5 - 1440, H5);
  assert.equal(early.level, 'crit');
  assert.ok(early.outAt > at(0) && early.outAt < at(H5 - 1440));
  assert.equal(A(30, H5 - 1440, H5).level, 'ok', 'under half, early pace is still too noisy to judge');
  assert.equal(A(84, H5, H5).level, 'ok', 'no time has passed: no pace to judge');
});

test('a fast start to the week is amber after a few hours, not "plenty left" for 17', () => {
  assert.equal(A(45, D7 - 14 * 3600, D7).level, 'warn'); // 45% after 14 hours
  assert.equal(A(5, D7 - 2 * 3600, D7).level, 'ok', 'the first couple of hours are still too noisy to judge');
});

test('running out exactly at the reset is amber, and "runs out" is never the reset time itself', () => {
  assert.equal(A(60, 7200, H5).level, 'warn'); // 60% after 3h of 5h: on track to finish exactly at the reset
  for (let used = 50; used < 100; used++) for (let s = 60; s < H5; s += 300) {
    const a = A(used, s, H5);
    if (a.outAt) assert.ok(at(s) - a.outAt >= 60000, `${used}% with ${s}s left says it runs out within a minute of the reset`);
  }
});

test('memLevel', () => {
  assert.equal(memLevel(69), 'ok'); assert.equal(memLevel(70), 'warn'); assert.equal(memLevel(85), 'crit');
});

test('projected is the forecast once the early-pace grace is over', () => {
  assert.equal(Math.round(A(47, 7800, H5).projected), 83, 'the pace so far, carried to the end of the window');
  assert.equal(A(10, H5 - 20 * 60, H5).projected, undefined, '20 minutes in, inside the 30-minute grace');
  assert.ok(A(84, H5 - 24 * 60, H5).projected > 100, 'half used counts, as it does for the level');
  assert.equal(assess({ used: 40, resetsAt: null, windowSec: null }, NOW).projected, undefined, 'a Budget has no window');
  assert.equal(A(40, -60, H5).projected, undefined, 'a limit whose reset has passed');
});

test('assess and memLevel guard non-finite used, Invalid Date resetsAt, and bad windowSec', () => {
  for (const used of [NaN, Infinity, -Infinity, undefined]) {
    const a = assess({ used, resetsAt: at(3600), windowSec: H5 }, NOW);
    assert.equal(a.used, 0);
    assert.equal(a.level, 'ok');
    assert.equal(a.outAt, undefined);
    assert.equal(memLevel(used), 'ok');
  }
  assert.equal(assess({ used: 64.6, resetsAt: at(3600), windowSec: H5 }, NOW).used, 65);
  assert.equal(assess({ used: -5, resetsAt: at(3600), windowSec: H5 }, NOW).used, 0);
  const badDate = assess({ used: 60, resetsAt: new Date('invalid'), windowSec: H5 }, NOW);
  assert.equal(badDate.resetsAt, null);
  assert.equal(badDate.elapsed, undefined);
  assert.equal(badDate.projected, undefined);
  assert.equal(badDate.outAt, undefined);
  assert.equal(badDate.level, 'ok');
  const badWin = assess({ used: 60, resetsAt: at(3600), windowSec: NaN }, NOW);
  assert.equal(badWin.elapsed, undefined);
  assert.equal(badWin.outAt, undefined);
});

test('pace-driven crit aligns with the 60s outAt buffer, ignores <60s clock-skew noise, and keeps 99.6% at 99%', () => {
  // 10s ahead of even pace at 60% in a 5h window would run out <20s before reset: stay amber, no flicker to red without outAt.
  const barely = A(60, 7200 + 10, H5);
  assert.equal(barely.level, 'warn');
  assert.equal(barely.outAt, undefined);
  // Same in 7d window (10s ahead of even pace at 50%): stays amber instead of flipping crit with no run-out time.
  const barelyWeek = A(50, D7 / 2 + 10, D7);
  assert.equal(barelyWeek.level, 'warn');
  assert.equal(barelyWeek.outAt, undefined);
  // Under 60s elapsed (reset-time rounding noise) does not extrapolate an instant burn rate, while >=90% still stays crit.
  assert.equal(A(55, H5 - 10, H5).level, 'ok');
  assert.equal(A(55, H5 - 10, H5).outAt, undefined);
  assert.equal(A(92, H5 - 10, H5).level, 'crit');
  // 99.6% rounds to 99, never 100 (matching data.js).
  assert.equal(A(99.6, 3600, H5).used, 99);
  assert.equal(A(100, 3600, H5).used, 100);
});
