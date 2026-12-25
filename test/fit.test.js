import './helpers.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strip } from './helpers.js';
import { render } from '../plugin/src/render/index.js';
import { LAYOUTS } from '../plugin/src/render/layouts.js';
import { FIT_STEPS, fit } from '../plugin/src/render/fit.js';
import { makeCtx } from '../plugin/src/render/palette.js';
import { vis } from '../plugin/src/render/ansi.js';
import { DEFAULTS, LOOKS, applySet, BATTERY_IDS, FORM_IDS, MARK_IDS } from '../plugin/src/schema.js';
import { SAMPLES, withAccount } from '../plugin/src/samples.js';

const term = (columns, extra = {}) => ({ columns, theme: 'dark', ends: 'round', colorDepth: 'truecolor', ...extra });
const go = (data, layout, columns, extra) => render(data, { ...DEFAULTS, layout }, term(columns, extra));
const widest = (t) => Math.max(...strip(t).split('\n').map(vis));

test('Pro/trouble/bar at 80 keeps every red battery and when it runs out', () => {
  const r = go(withAccount(SAMPLES.trouble, 'pro'), 'bar', 80);
  const t = strip(r.text);
  assert.ok(widest(r.text) <= 80, t);
  assert.match(t, /Memory \S+■!!  Session \S+■!! out ~2:44 PM  Week \S+■!! out ~9:48 PM/, 'marks stay, glued to the battery; the run-out time beats the countdown');
  assert.ok(!t.includes('…'), t);
  assert.ok(t.includes('Week ') && !t.includes('Weekly'), 'squeezed label is the short one');
  assert.deepEqual(r.dropped, ['the effort level', 'the model name', 'spacing', 'battery size', 'warning words']);
});

test('a narrow window keeps every battery and gives up words, names and spacing first', () => {
  const t = strip(go(SAMPLES.busy, 'bar', 80).text);
  for (const name of ['Memory', 'Session', 'Fable', 'Week']) assert.ok(t.includes(name), `${name} missing: ${t}`);
  assert.ok(!t.includes('Opus'), t);
});

test('in a narrow window an amber battery gives way before a red one, and words before a red battery', () => {
  const at = (s) => new Date(SAMPLES.busy.now.getTime() + s * 1000);
  const d = { ...SAMPLES.busy, memoryUsed: 72, limits: { session: { used: 88, resetsAt: at(7500), windowSec: 18000 }, week: { used: 80, resetsAt: at(200000), windowSec: 604800 } } };
  const t = strip(go(d, 'bar', 40).text);
  assert.match(t, /Session .*88%.* ?!!\s+Week(ly)? .*80%.* ?!!$/, t);
  assert.doesNotMatch(t, /Memory|…/, t);
});

// A red Weekly once vanished at 40-57 columns because its neighbour's "out ~2:44 PM" was kept instead.
test('every red battery stays on screen, with its number, before any run-out or reset words', () => {
  for (const w of [40, 44, 50, 56, 58, 60, 64]) { // three red batteries as words need 39 columns
    const t = strip(go(SAMPLES.trouble, 'bar', w).text);
    for (const re of [/Memory \S*91%/, /Session \S*88%/, /Week(ly)? \S*95%/]) assert.match(t, re, `${w}: ${t}`);
    assert.doesNotMatch(t, /…/, `${w}: ${t}`);
  }
});

// The spotlight layout separates items with " │ " and " · ", not two spaces; a cut there once showed "Week 9…".
test('every layout, at every width, cuts only between items while each item fits on its own', () => {
  for (const layout of Object.keys(LAYOUTS)) for (const sample of ['busy', 'trouble']) for (let w = 24; w <= 140; w++) {
    for (const ln of strip(go(SAMPLES[sample], layout, w).text).split('\n')) {
      if (ln.endsWith('…')) assert.match(ln, / …$/, `${layout} ${sample} @${w}: cut mid-item: ${ln}`);
    }
  }
});

test('every battery as words comes before hiding any', () => {
  const t = strip(go(SAMPLES.busy, 'bar', 60).text);
  for (const name of ['Memory 64%', 'Session 47%', 'Fable 41%', 'Week 50%!']) assert.ok(t.includes(name), `${name} missing: ${t}`);
});

test('once a fine battery is hidden, the room it frees goes back to the batteries, never to lesser things', () => {
  const r = go(SAMPLES.busy, 'bar', 40), t = strip(r.text);
  assert.equal(r.dropped.at(-1), 'batteries that are fine');
  assert.match(t, /Weekly \S+ ! resets Sat 7:20 PM/, 'full size and full words again');
  assert.ok(!t.includes('Opus') && !t.includes('▂'), 'hidden things stay hidden: the model and effort are less important than a battery');
});

// The sweep the audits ran, kept as a test: every look, every width, both themes.
test('sweep: never too wide, and nothing less important shows while a battery that is fine is hidden', () => {
  for (const look of LOOKS) for (const [n, d] of Object.entries(SAMPLES)) for (let w = 20; w <= 250; w += 3) for (const theme of ['dark', 'light']) {
    const s = applySet(DEFAULTS, [`look=${look.id}`]).settings;
    const r = render(d, s, term(w, { theme })), t = strip(r.text), at = `${look.id}/${n}/${w}/${theme}`;
    assert.ok(widest(r.text) <= w, `${at} is ${widest(r.text)} wide`);
    // spark/vu forms draw block height glyphs (including ▂), so check effort bar glyph only on non-spark/vu looks.
    const lesser = ['◆', 'spent', 'value', ...(s.battery === 'spark' || s.battery === 'vu' ? [] : ['▂'])];
    if (r.dropped.includes('batteries that are fine')) for (const x of lesser) assert.ok(!t.includes(x), `${at} shows "${x}" while hiding a battery: ${t}`);
  }
});

// From 70 columns the three red batteries of the trouble sample fit as words ("Memory 91%!!  Session 88%!! out ~…").
test('sweep: a red battery keeps its "!!" and its run-out time wherever the words fit', () => {
  for (const look of LOOKS) for (let w = 70; w <= 250; w += 2) {
    const s = applySet(DEFAULTS, [`look=${look.id}`]).settings, t = strip(render(SAMPLES.trouble, s, term(w)).text);
    const reds = ['memory', 'session', 'week'].filter((id) => s.show.includes(id)).length;
    assert.equal((t.match(/!!/g) || []).length, reds, `${look.id}/${w}: ${t}`);
    if (s.show.includes('session')) assert.match(t, /out ~2:44 PM/, `${look.id}/${w}: Session runs out soon and must say when: ${t}`);
  }
});

test('a red Fable battery says when it runs out even while Weekly shows the shared reset', () => {
  const red = { ...SAMPLES.busy, limits: { ...SAMPLES.busy.limits, fable: { ...SAMPLES.busy.limits.fable, used: 80 } } };
  for (const id of ['bar', 'segments', 'panel']) {
    const fable = strip(go(red, id, 400).text).split(/Fable/)[1].split(/Weekly/)[0];
    assert.match(fable, /runs out ~/, id);
    assert.doesNotMatch(fable, /resets/, `${id}: the countdown is Weekly's to show`);
  }
});

test('focus respects refills=warnings for its big battery', () => {
  const ctx = makeCtx(SAMPLES.quiet, { ...DEFAULTS, layout: 'focus', refills: 'warnings' }, term(400));
  assert.doesNotMatch(strip(fit(LAYOUTS.focus, SAMPLES.quiet, ctx, 400).text), /resets/);
});

test('busy/bar at 200 drops nothing', () => {
  assert.deepEqual(go(SAMPLES.busy, 'bar', 200).dropped, []);
});

// The panel pads between a battery's name and its number; that padding once read as a gap, leaving "Session …".
test('the Everything look keeps each red battery\'s number in a narrow window', () => {
  const everything = applySet(DEFAULTS, ['look=everything']).settings;
  for (let w = 26; w <= 44; w++) {
    const rows = strip(render(SAMPLES.trouble, everything, term(w)).text).split('\n');
    for (const [name, n] of [['Session', '88%'], ['Weekly', '95%']]) {
      const row = rows.find((r) => r.startsWith(name));
      assert.ok(row?.includes(n), `@${w} ${name}: ${row}`);
    }
  }
});

test('trouble/bar at 24 is cut with an ellipsis and says so', () => {
  const r = go(SAMPLES.trouble, 'bar', 24);
  assert.ok(strip(r.text).split('\n')[0].endsWith('…'));
  assert.equal(r.dropped.at(-1), 'the end of the line');
});

test('nothing is ever wider than 20 columns', () => {
  for (const id of Object.keys(LAYOUTS)) for (const [n, d] of Object.entries(SAMPLES))
    assert.ok(widest(go(d, id, 20).text) <= 20, `${id}/${n}`);
});

test('steps run in order and are all tried before a cut', () => {
  const labels = FIT_STEPS.map(([, label]) => label);
  let cuts = 0;
  for (const id of Object.keys(LAYOUTS)) for (const [n, d] of Object.entries(SAMPLES)) for (const w of [20, 30, 60, 80, 120, 200]) {
    const r = go(d, id, w), at = `${id}/${n}/${w}`;
    const idx = r.dropped.filter((x) => x !== 'the end of the line').map((x) => labels.indexOf(x));
    assert.ok(idx.every((i) => i >= 0) && idx.every((v, i) => !i || v > idx[i - 1]), at);
    if (strip(r.text).includes('…')) {
      cuts++;
      const ctx = makeCtx(d, { ...DEFAULTS, layout: id }, term(w));
      let allTried = false;
      const probe = fit((x, c) => { allTried ||= FIT_STEPS.every(([f]) => c.fit[f]); return LAYOUTS[id](x, c); }, d, ctx, w);
      assert.ok(allTried, at);
      assert.equal(probe.dropped.at(-1), 'the end of the line', at);
    }
  }
  assert.ok(cuts > 0, 'no case exercised the cut');
});

test('FIT_STEPS has the nineteen steps in the agreed order', () => {
  assert.deepEqual(FIT_STEPS.map((s) => s[0]), ['badges', 'noDuration', 'noFolder', 'noTokens', 'noBranch', 'noRefills', 'noEffortWord', 'noCost', 'noEffort', 'noModel', 'tight', 'small', 'noAmberOut', 'outOnly', 'shortWords', 'bare', 'onlyTrouble', 'onlyRed', 'noNotes']);
});

test('a missing columns count means 120', () => {
  const t = term(120); delete t.columns;
  const a = render(SAMPLES.busy, { ...DEFAULTS, layout: 'bar' }, t), b = go(SAMPLES.busy, 'bar', 120);
  assert.deepEqual(a, b);
});

test('256 colour output has no truecolor escapes', () => {
  const t = go(SAMPLES.busy, 'bar', 120, { colorDepth: '256' }).text;
  assert.ok(!t.includes('38;2;') && t.includes('38;5;'));
});

test('the divided bar fits 30-160 columns, never splits a number, and gives way in FIT_STEPS order', () => {
  const labels = FIT_STEPS.map(([, l]) => l);
  for (let w = 30; w <= 160; w++) {
    const r = go(SAMPLES.trouble, 'bar', w), t = strip(r.text);
    assert.ok(widest(r.text) <= w, `${w}: ${t}`);
    assert.doesNotMatch(t, /\d…$| \d+$/, `${w}: split number: ${t}`);
    const idx = r.dropped.filter((x) => x !== 'the end of the line').map((x) => labels.indexOf(x));
    assert.ok(idx.every((x, i) => x >= 0 && (i === 0 || x > idx[i - 1])), `${w}: ${r.dropped}`);
  }
});

test('every battery style and form fits 30-160 columns in Status bar, Tightest first and Two-row, never splitting a number', () => {
  for (const battery of BATTERY_IDS) for (const layout of ['bar', 'focus', 'stack']) for (let w = 30; w <= 160; w++) {
    const r = render(SAMPLES.trouble, { ...DEFAULTS, layout, battery }, term(w)), t = strip(r.text);
    assert.ok(widest(r.text) <= w, `${battery} ${layout} ${w}: ${t}`);
    assert.doesNotMatch(t, /\d…$| \d+$/, `${battery} ${layout} ${w}: split number: ${t}`);
  }
});

test('a form gets shorter before it goes: some width shows the squeezed shape with its number', () => {
  for (const battery of FORM_IDS.filter((id) => id !== 'pie')) {
    const squeezed = [...Array(131).keys()].map((i) => render(SAMPLES.trouble, { ...DEFAULTS, battery }, term(30 + i)))
      .find((r) => r.dropped.includes('battery size') && !r.dropped.includes('battery pictures'));
    assert.ok(squeezed, battery);
  }
});

test('with only amber batteries, a narrow window keeps their reset times', () => {
  const now = new Date(SAMPLES.busy.now), D7 = 604800, r = new Date(now.getTime() + 0.8 * D7 * 1000);
  const data = { ...SAMPLES.busy, limits: { ...SAMPLES.busy.limits,
    session: { used: 20, windowSec: 18000, resetsAt: new Date(now.getTime() + 0.8 * 18000 * 1000) },
    week: { used: 30, windowSec: D7, resetsAt: r }, fable: { used: 41, windowSec: D7, resetsAt: r } } }; // Fable runs out first
  for (const layout of ['bar', 'segments']) for (const w of [60, 70, 80]) {
    const t = strip(go(data, layout, w).text);
    assert.match(t, /Session 20%! resets (in )?4h .*Week(ly)? 30%! resets /, `${layout}/${w}: ${t}`);
  }
  const wide = go(data, 'bar', 120), t = strip(wide.text);
  assert.ok(wide.dropped.includes('amber run-out times') && !wide.dropped.includes('warning words'), wide.dropped.join());
  assert.match(t, /Session .*resets in 4h .*Weekly .*resets Tue/, 'Fable\'s run-out time goes before any word is shortened');
});

test('the last-resort cut never leaves a tank number without its "left"', () => {
  for (let columns = 8; columns <= 16; columns++) {
    const t = strip(go(SAMPLES.trouble, 'tank', columns).text);
    assert.ok(!/\d+%(?! left)/.test(t), `${columns} columns: ${t}`);
  }
});

// A lone red battery in a narrow pane once lost "runs out" and the space before !! together with its countdown:
// the countdown goes first, the warning words only when even "runs out ~2:33 PM" won't fit.
test('a red battery gives up its reset countdown before its warning words', () => {
  const s = SAMPLES.busy.limits.session, low = { ...SAMPLES.busy, limits: { ...SAMPLES.busy.limits, session: { ...s, used: 93 } } };
  for (const w of [54, 38]) {
    const r = render(low, { ...DEFAULTS, show: ['session'] }, term(w)), t = strip(r.text);
    assert.match(t, /^Session \S+ !! runs out ~2:33 PM$/, `${w}: ${t}`);
    assert.ok(r.dropped.includes('reset times beside a run-out time') && !r.dropped.includes('warning words'), `${w}: ${r.dropped}`);
  }
});

// An amber Fable sharing Weekly's reset says nothing of its own. Where Weekly drops its reset beside its run-out
// time, Fable must say the reset, or no battery on the line says when they refill.
test('the shared weekly reset time stays on the line while Weekly says when it runs out', () => {
  const L = SAMPLES.busy.limits, data = { ...SAMPLES.busy, limits: { ...L, week: { ...L.week, used: 93 }, fable: { ...L.fable, used: 50 } } };
  const draw = (w) => strip(render(data, { ...DEFAULTS, show: ['week', 'fable'] }, term(w)).text);
  assert.match(draw(200), /Fable \S+ !(?!!)/, 'Fable is amber');
  for (let w = 30; w <= 140; w++) {
    const t = draw(w);
    if (/out ~/.test(t) && t.includes('Fable')) assert.match(t, /resets /, `${w}: ${t}`);
  }
});

// The last-resort cut once dropped a whole red item when a shape stood before its name, or cut a face off its number.
test('the last-resort cut keeps a shape mark and a face with their number', () => {
  const WANT = { shapes: /^▲ Session 88%(  ▲ Week 95%)? …$/, faces: /^Session 88% \(@_@\)(  Week 95% \(@_@\))? …$/, spine: /^▊Session 88%!!(  ▊Week 95%!!)? …$/ };
  for (const [marks, want] of Object.entries(WANT)) {
    let cuts = 0, both = 0;
    for (let w = 20; w <= 40; w++) {
      const r = render(SAMPLES.trouble, { ...DEFAULTS, layout: 'bar', marks }, term(w));
      if (!r.dropped.includes('the end of the line')) continue;
      const line = strip(r.text);
      assert.match(line, want, `${marks}@${w}`);
      cuts++; both += line.includes('Week') ? 1 : 0;
    }
    assert.ok(cuts > 5 && both > 5, `${marks}: the cut ran ${cuts} times, with both items ${both}`);
  }
});

test('every mark in every layout fits 30-160, never splits a number, and never loses a red battery\'s warning', () => {
  const RED = new Set(['91', '88', '95', '9', '12', '5']); // what trouble's red batteries read; the tank counts what is left
  const MARK = { classic: '!!', faces: '(@_@)', spine: '!!', shapes: null };
  for (const marks of MARK_IDS) for (const layout of Object.keys(LAYOUTS)) for (let w = 30; w <= 160; w++) {
    const r = render(SAMPLES.trouble, { ...DEFAULTS, layout, marks }, term(w)), where = `${marks}/${layout}@${w}`;
    assert.ok(widest(r.text) <= w, where);
    for (const ln of strip(r.text).split('\n')) {
      assert.doesNotMatch(ln, /\d…$| \d+$/, `${where}: splits a number: ${ln}`);
      const nums = [...ln.matchAll(/(\d+)%/g)], reds = nums.filter((m) => RED.has(m[1]));
      // Per number, so a red item that lost its mark can't hide behind another's: the text since the number before it
      // holds this item's lead, and its last shape must be the red one.
      for (const m of reds) {
        const k = nums.indexOf(m), since = ln.slice(k ? nums[k - 1].index + nums[k - 1][0].length : 0, m.index);
        if (marks === 'shapes') assert.equal([...since.matchAll(/[○◆▲]/g)].pop()?.[0], '▲', `${where}: no red shape before ${m[0]}: ${ln}`);
        if (marks === 'spine') assert.ok(since.includes('▊'), `${where}: no spine edge before ${m[0]}: ${ln}`);
      }
      if (MARK[marks]) for (const m of reds) assert.ok(ln.slice(m.index + m[0].length, m.index + m[0].length + 16).includes(MARK[marks]), `${where}: no ${MARK[marks]} after ${m[0]}: ${ln}`);
    }
  }
});

test('wholeItems last-resort cut measures CJK wide prefixes by columns, never overflowing', () => {
  const ctx = makeCtx(SAMPLES.trouble, DEFAULTS, term(12));
  const layout = () => '日本語のバッジ  Session 88%!!';
  for (let w = 6; w <= 26; w++) {
    const r = fit(layout, SAMPLES.trouble, ctx, w);
    assert.ok(widest(r.text) <= w, `@${w}: ${widest(r.text)} cols: ${strip(r.text)}`);
  }
});

test('GEO-1: multi-row stack and panel keep Row 0 metadata when only Row 1+ overflows', () => {
  const dev = applySet(DEFAULTS, ['look=dev']).settings;
  const split = applySet(DEFAULTS, ['look=split']).settings;
  const everything = applySet(DEFAULTS, ['look=everything']).settings;

  // look=dev at w=120 keeps folder, branch, duration (and tokens when Row 1 fits or tokens is on Row 0).
  const dev120 = strip(render(SAMPLES.busy, dev, term(120)).text);
  assert.equal(dev120.split('\n').length, 2, dev120);
  for (const part of ['checkout-app', 'main', '14m']) assert.ok(dev120.includes(part), `dev@120 missing ${part}: ${dev120}`);
  const devPro120 = strip(render(withAccount(SAMPLES.busy, 'pro'), dev, term(120)).text);
  for (const part of ['checkout-app', 'main', '128k/200k', '14m']) assert.ok(devPro120.includes(part), `dev Pro@120 missing ${part}: ${devPro120}`);
  const devNoMem = { ...dev, show: dev.show.filter((id) => id !== 'memory') };
  const devNoMem120 = strip(render(SAMPLES.busy, devNoMem, term(120)).text);
  for (const part of ['checkout-app', 'main', '128k/200k', '14m']) assert.ok(devNoMem120.includes(part), `dev no-mem@120 missing ${part}: ${devNoMem120}`);

  // look=split and look=dev stay 2 rows at w=80 and w=100, squeezing Row 1 instead of wiping Row 0.
  for (const [name, s] of [['split', split], ['dev', dev]]) {
    for (const w of [80, 100]) for (const d of [SAMPLES.busy, SAMPLES.trouble]) {
      const r = render(d, s, term(w));
      const lines = strip(r.text).split('\n');
      assert.equal(lines.length, 2, `${name}@${w}: ${strip(r.text)}`);
      assert.ok(lines[0].includes('Opus 5.5') && lines[0].includes('checkout-app') && lines[0].includes('main'), `${name}@${w} Row 0: ${lines[0]}`);
      assert.ok(widest(r.text) <= w, `${name}@${w} widest ${widest(r.text)}`);
    }
  }

  // look=everything (panel) at w=80 keeps its header row intact when only a battery row overflows.
  const panel80 = render(SAMPLES.trouble, everything, term(80));
  const pLines = strip(panel80.text).split('\n');
  assert.equal(pLines.length, 5, strip(panel80.text));
  assert.ok(pLines[0].includes('Opus 5.5') && pLines[0].includes('max') && pLines[0].includes('$11.20 value'), pLines[0]);
  assert.ok(widest(panel80.text) <= 80);
});

test('GEO-2: HEAD matches multi-word battery names and preserves tank "left" guard', () => {
  const at = (s) => new Date(SAMPLES.trouble.now.getTime() + s * 1000);
  const agy3p = {
    ...SAMPLES.trouble, host: 'antigravity', pool: '3p', hasBothPools: true, memoryUsed: null,
    limits: {
      session: { used: 96, resetsAt: at(3600), windowSec: 18000 },
      week: { used: 96, resetsAt: at(86400), windowSec: 604800 },
    },
    otherPool: { group: 'gemini', items: [{ kind: 'week', used: 96, resetsAt: at(7200), windowSec: 604800 }] },
  };
  for (let w = 8; w <= 28; w++) {
    const t = strip(go(agy3p, 'tank', w).text);
    assert.ok(widest(t) <= w, `@${w}: ${t}`);
    assert.ok(!/\d+%(?! left)/.test(t), `@${w}: truncated before "left": ${t}`);
  }
  const customScope = {
    ...SAMPLES.trouble, memoryUsed: null,
    limits: { fable: { used: 96, resetsAt: at(86400), windowSec: 604800, scopeName: 'Claude Pro Max' } },
  };
  for (let w = 8; w <= 28; w++) {
    const t = strip(render(customScope, { ...DEFAULTS, layout: 'tank', show: ['fable'] }, term(w)).text);
    assert.ok(widest(t) <= w, `scope@${w}: ${t}`);
    assert.ok(!/\d+%(?! left)/.test(t), `scope@${w}: truncated before "left": ${t}`);
  }
});

test('GEO-5: mutually subsuming onlyTrouble and onlyRed do not mask each other in dropped', () => {
  // SAMPLES.trouble has ok (Fable) + crit (Memory, Session, Weekly) and NO warn.
  const rTrouble = go(SAMPLES.trouble, 'bar', 40);
  assert.ok(rTrouble.dropped.includes('batteries that are fine'), `expected fine batteries in dropped: ${rTrouble.dropped}`);
  assert.ok(!rTrouble.dropped.includes('batteries going a bit fast'), `no amber batteries existed: ${rTrouble.dropped}`);

  // Sample with ok (Fable) + warn (Memory 72%) + crit (Session 88%, Weekly 95%) where onlyRed drops both ok and warn.
  const mixed = { ...SAMPLES.trouble, memoryUsed: 72 };
  const rMixed = go(mixed, 'bar', 45);
  assert.ok(rMixed.dropped.includes('batteries that are fine'), `fine missing: ${rMixed.dropped}`);
  assert.ok(rMixed.dropped.includes('batteries going a bit fast'), `amber missing: ${rMixed.dropped}`);
});
