import './helpers.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strip, at, fixture, NOW } from './helpers.js';
import { normalize } from '../plugin/src/data.js';

const TERM = { columns: 200, theme: 'dark', ends: 'round', colorDepth: 'truecolor' };
import { render } from '../plugin/src/render/index.js';
import { LAYOUTS } from '../plugin/src/render/layouts.js';
import { DEFAULTS, LAYOUT_IDS, applySet } from '../plugin/src/schema.js';
import { SAMPLES, withAccount } from '../plugin/src/samples.js';
import { fg, contrast, inkOn } from '../plugin/src/render/ansi.js';
import { palette, NEUTRAL, makeCtx, PRESETS } from '../plugin/src/render/palette.js';

const term = { columns: 200, theme: 'dark', ends: 'round', colorDepth: 'truecolor' };
const run = (data, over = {}, t = {}) => render(data, { ...DEFAULTS, ...over }, { ...term, ...t }).text;
const text = (...a) => strip(run(...a));
const inOrder = (s, parts) => parts.reduce((from, p) => {
  const i = s.indexOf(p, from);
  assert.ok(i >= 0, `"${p}" not found in order in: ${s}`);
  return i + p.length;
}, 0);

test('bar busy max reads in order', () => {
  inOrder(text(SAMPLES.busy), ['Opus 5.5', 'high', 'Memory', '64%', 'Session', '47%', 'resets in 2h 10m', 'Fable', '41%', 'Weekly', '50%', 'resets Sat 7:20 PM']);
  assert.equal(text(SAMPLES.busy).match(/resets /g).length, 2, 'Fable resets with Weekly, so it has no countdown of its own');
});
test('bar trouble shows the warnings', () => {
  const s = text(SAMPLES.trouble);
  for (const w of ['summary soon', 'resets in 2h 5m', 'resets Thu 4:20 PM']) assert.ok(s.includes(w), w);
});
test('refills warnings shows the countdown only where it matters', () => {
  const s = text(SAMPLES.busy, { refills: 'warnings' });
  assert.ok(!s.includes('resets in 2h 10m') && s.includes('resets Sat 7:20 PM'), s);
});
test('Fable keeps its own countdown when Weekly is hidden or resets at another time', () => {
  assert.ok(text(SAMPLES.busy, { show: ['memory', 'session', 'fable'] }).includes('resets Sat 7:20 PM'));
  const apart = { ...SAMPLES.busy, limits: { ...SAMPLES.busy.limits, fable: { ...SAMPLES.busy.limits.fable, resetsAt: at(104400) } } };
  assert.ok(text(apart).includes('resets Thu 7:20 PM'));
});
test('warnings do not rely on colour alone: ! going fast, !! nearly out', () => {
  const busy = text(SAMPLES.busy);
  assert.equal((busy.match(/!/g) || []).length, 1, busy);
  assert.match(busy, /Weekly \S+ ! resets Sat 7:20 PM/);
  const trouble = text(SAMPLES.trouble);
  for (const name of ['Memory', 'Session', 'Weekly']) assert.match(trouble, new RegExp(`${name} \\S+ !!`), name);
  for (const layout of LAYOUT_IDS) assert.ok(text(SAMPLES.trouble, { layout }).includes('!!'), layout);
  const fable = { ...SAMPLES.busy, limits: { ...SAMPLES.busy.limits, fable: { ...SAMPLES.busy.limits.fable, used: 97 } } };
  assert.match(text(fable), /Fable \S+ !!/, 'Fable keeps its warning even with no countdown');
});
test('Fable has its own colour while fine, and warns like the others when not', () => {
  const v = (t) => { const n = parseInt(NEUTRAL[t].fable.slice(1), 16); return `;${(n >> 16) & 255};${(n >> 8) & 255};${n & 255}m`; };
  for (const layout of ['bar', 'segments', 'panel']) {
    const s = run(SAMPLES.busy, { layout });
    assert.ok(s.includes(v('dark')), layout);
    assert.ok(!run(SAMPLES.busy, { layout, show: ['memory', 'session', 'week'] }).includes(v('dark')), `${layout}: only Fable is violet`);
    assert.ok(run(SAMPLES.busy, { layout }, { theme: 'light' }).includes(v('light')), `${layout} light`);
  }
  const low = { ...SAMPLES.busy, limits: { ...SAMPLES.busy.limits, fable: { ...SAMPLES.busy.limits.fable, used: 93 } } };
  for (const layout of LAYOUT_IDS) assert.ok(!run(low, { layout }).includes(v('dark')), layout);
});
test('focus busy', () => {
  const s = text(SAMPLES.busy, { layout: 'focus' });
  inOrder(s, ['Weekly', '50% used ! · resets Sat 7:20 PM', 'Memory 64%', 'Session 47%', 'Fable 41%']);
});
test('pills: a capsule per battery, filled with colour when it needs you; only the most urgent says its times', () => {
  const s = text(SAMPLES.trouble, { layout: 'pills' });
  inOrder(s, ['Opus 5.5', 'Memory 91% !!', 'Session 88% !!', 'runs out ~2:44 PM · resets in 2h 5m', 'Fable 62%', 'Weekly 95% !!']);
  assert.equal(s.match(/runs out|resets/g).length, 2, s);
  const raw = run(SAMPLES.trouble, { layout: 'pills' }), P = palette(DEFAULTS, 'dark');
  const bgOf = (h) => `48;2;${[1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).join(';')}m`;
  assert.ok(raw.includes(bgOf(P.bad)) && raw.includes(bgOf(P.casing)), 'red capsules filled, the fine one dark');
  assert.ok(raw.includes('') && !run(SAMPLES.trouble, { layout: 'pills' }, { ends: 'plain' }).includes(''), 'rounded ends only where they can be drawn');
});
test('tank: shows what is left, and the gauge empties as the battery is used', () => {
  inOrder(text(SAMPLES.busy, { layout: 'tank' }), ['Memory ▰▱▱▱ 36% left', 'Session ▰▰▱▱ 53% left', 'Fable ▰▰▱▱ 59% left', 'Weekly ▰▰▱▱ 50% left! resets Sat 7:20 PM']);
  assert.match(text(SAMPLES.trouble, { layout: 'tank' }), /Weekly ▰▱▱▱ 5% left!!/, 'a little left keeps one cell lit');
  const empty = { ...SAMPLES.busy, limits: { ...SAMPLES.busy.limits, session: { ...SAMPLES.busy.limits.session, used: 100 } } };
  assert.match(text(empty, { layout: 'tank' }), /Session ▱▱▱▱ 0% left!!/);
});
test('order: yours keeps show, urgent puts what needs you first, fullest the most used', () => {
  const lim = (used, secs, windowSec) => ({ used, resetsAt: at(secs), windowSec });
  const mixed = { ...SAMPLES.busy, memoryUsed: 74, limits: { session: lim(72, 7200, 18000), week: lim(48, 259200, 604800), fable: lim(83, 259200, 604800) } };
  const names = (order) => text(mixed, { layout: 'segments', order }).match(/Memory|Session|Fable|Weekly/g);
  assert.deepEqual(names('yours'), ['Memory', 'Session', 'Fable', 'Weekly']);
  assert.deepEqual(names('urgent'), ['Session', 'Fable', 'Memory', 'Weekly'], 'red first, the one that runs out soonest leading');
  assert.deepEqual(names('fullest'), ['Fable', 'Memory', 'Session', 'Weekly']);
});
test('panel busy', () => {
  const lines = text(SAMPLES.busy, { layout: 'panel' }).split('\n');
  assert.equal(lines.length, 5);
  assert.ok(lines[1].startsWith('Memory') && lines[1].includes('64% used') && lines[1].includes('in this chat'));
  const f = lines.find((l) => l.startsWith('Fable weekly'));
  assert.ok(f && !f.includes('resets'), f);
  assert.ok(lines.findIndex((l) => l.startsWith('Fable')) < lines.findIndex((l) => l.startsWith('Weekly')));
  assert.equal(new Set(lines.slice(1).map((l) => l.search(/[▆■]/))).size, 1, 'battery bars line up');
});
test('segments busy', () => inOrder(text(SAMPLES.busy, { layout: 'segments' }), ['Session', '47%', 'resets in 2h 10m']));
test('show order and omission', () => {
  const s = text(SAMPLES.busy, { show: ['model', 'effort', 'week', 'session'] });
  assert.ok(s.indexOf('Week') < s.indexOf('Session'));
  assert.ok(!s.includes('Memory'));
});
test('payg', () => {
  const s = text(withAccount(SAMPLES.busy, 'payg'));
  assert.ok(!s.includes('Session') && !s.includes('Week'));
  assert.ok(s.includes('spent $3.42'));
});
test('cost on/auto for a subscriber', () => {
  assert.ok(text(SAMPLES.busy, { cost: 'on' }).includes('$3.42 value'));
  assert.ok(!text(SAMPLES.busy, { cost: 'auto' }).includes('$'));
  assert.ok(!text(withAccount(SAMPLES.busy, 'payg'), { cost: 'off' }).includes('$'));
  assert.ok(!text({ ...SAMPLES.busy, costUsd: null }, { cost: 'on' }).includes('$'));
});
test('fable model highlights the Fable battery', () => {
  const s = run({ ...SAMPLES.busy, model: { name: 'Fable 5.1', isFable: true } });
  assert.ok(s.includes(fg(palette(DEFAULTS, 'dark').accent, 'Fable')));
});
test('plain ends', () => assert.ok(!/[]/.test(run(SAMPLES.busy, {}, { ends: 'plain' }))));
test('light theme', () => assert.ok(run(SAMPLES.busy, {}, { theme: 'light' }).includes('38;2;28;135;76')));
test('badges first', () => assert.ok(text({ ...SAMPLES.busy, badges: ['[RTK 98 ↓61%]'] }).startsWith('[RTK 98 ↓61%]')));
test('no effort', () => {
  const s = text({ ...SAMPLES.busy, effort: null });
  assert.ok(!/[▂▃▅▆]/.test(s) && !s.includes('high'));
});
test('model names', () => {
  assert.ok(text({ ...SAMPLES.busy, model: { name: 'Haiku 5.5', isFable: false } }).includes('Haiku 5.5'));
  assert.ok(text({ ...SAMPLES.busy, model: { name: 'Sonnet 5.5', isFable: false } }).includes('Sonnet 5.5'));
});
test('LAYOUTS keys match LAYOUT_IDS', () => assert.deepEqual(Object.keys(LAYOUTS), [...LAYOUT_IDS]));
test('256 colour output has no truecolor escapes', () => assert.ok(!/38;2;/.test(run(SAMPLES.busy, {}, { colorDepth: '256' }))));
test('unknown layout falls back to bar', () => assert.equal(run(SAMPLES.busy, { layout: 'nope' }), run(SAMPLES.busy)));
test('without colour (NO_COLOR, plain previews) there are no escape codes and unlit cells differ by shape', () => {
  const t = run(SAMPLES.busy, { layout: 'segments' }, { colorDepth: 'none', ends: 'plain' });
  assert.ok(!t.includes('\x1b'), t);
  assert.match(t, /Session +▊▊░░░■ 47%/, 'two of five lit, the rest drawn as ░');
  assert.match(run(SAMPLES.busy, { layout: 'panel' }, { colorDepth: 'none' }), /▆░/);
});

test('a cost of $0.00 is never shown: before the first reply it says nothing about money', () => {
  const d = { ...SAMPLES.busy, account: 'payg', limits: {}, costUsd: 0 };
  assert.ok(!text(d).includes('$'), text(d));
  assert.match(text({ ...d, costUsd: 1.25 }), /spent \$1\.25/);
});

const lim = (used, s, windowSec) => ({ used, resetsAt: at(s), windowSec });
const locked = (limits, model = SAMPLES.busy.model) => ({ ...SAMPLES.busy, model, limits });

test('a used-up limit shows even in a look that leaves it out', () => {
  const t = text(locked({ session: lim(10, 4 * 3600, 18000), week: lim(100, 2 * 86400, 604800) }), applySet(DEFAULTS, ['look=basics']).settings);
  assert.match(t, /Weekly .*100%.*!!/, t);
  const fable = locked({ session: lim(10, 4 * 3600, 18000), week: lim(30, 3 * 86400, 604800), fable: lim(100, 3 * 86400, 604800) }, { name: 'Fable 5.1', isFable: true });
  assert.match(text(fable, applySet(DEFAULTS, ['look=quiet']).settings), /Fable .*100%/, 'while Fable is in use');
  assert.doesNotMatch(text({ ...fable, model: SAMPLES.busy.model }, applySet(DEFAULTS, ['look=quiet']).settings), /Fable/, 'not while another model is in use');
  // A company's spending cap at 100% blocks too.
  const spent = { ...SAMPLES.busy, account: 'gateway', limits: { budget: lim(100, 5 * 86400, null) } };
  assert.match(text(spent, { show: ['model', 'memory', 'session', 'week'] }), /Budget .*100%/);
});

test('a used-up limit gets the spotlight before one that merely runs out later', () => {
  const t = text(locked({ session: lim(100, 3600, 18000), week: lim(70, 3.5 * 86400, 604800) }), { layout: 'focus' });
  assert.match(t, /│ {3}Session .*100% used !!/, t);
});

test('Fable keeps its countdown when Weekly is not actually showing one', () => {
  const d = locked({ session: lim(10, 4 * 3600, 18000), week: lim(20, 3 * 86400, 604800), fable: lim(100, 3 * 86400, 604800) });
  const t = text(d, { refills: 'warnings' });
  assert.match(t.split('Weekly')[0], /Fable .*!! resets Sat 2:20 PM/, t);
});

test('spotlight goes to the red battery that runs out first, not just the fullest', () => {
  const t = text(SAMPLES.trouble, { layout: 'focus' });
  assert.match(t, /│ {3}Session .*■ 88% used !! · runs out ~2:44 PM .*│ {3}Weekly 95%!!/, t);
});

test('grey labels and countdowns are readable (WCAG AA, 4.5:1) on both default backgrounds', () => {
  for (const t of ['dark', 'light']) assert.ok(contrast(NEUTRAL[t].mute, NEUTRAL[t].bg) >= 4.5, t);
});

// The accent writes the name of the battery that needs you (and the badge's ◆): Claude's own light accent sat at 4.2:1.
test('every colour of every set reads at 4.5:1 on its terminal, the accent too', () => {
  // terminal draws in your palette's colours, so it has no contrast to promise
  for (const [id, p] of Object.entries(PRESETS)) if (id !== 'terminal') for (const t of ['dark', 'light']) for (const c of p[t])
    assert.ok(contrast(c, NEUTRAL[t].bg) >= 4.5, `${id} ${t} ${c} ${contrast(c, NEUTRAL[t].bg).toFixed(2)}:1`);
});

test('gateway shows Budget', () => {
  const d = { ...SAMPLES.busy, account: 'gateway', limits: { budget: { used: 20, resetsAt: null, windowSec: null } } };
  assert.ok(text(d).includes('Budget'));
  assert.ok(!text({ ...d, account: 'subscriber' }).includes('Budget'), 'Budget is for gateway accounts only');
});
test('fit flags hide things', async () => {
  const { makeCtx } = await import('../plugin/src/render/palette.js');
  const ctx = makeCtx({ ...SAMPLES.busy, badges: ['[B]'] }, { ...DEFAULTS }, term);
  ctx.fit = { noRefills: true, noEffortWord: true, noModel: true, badges: true };
  const s = strip(LAYOUTS.bar({ ...SAMPLES.busy, badges: ['[B]'] }, ctx));
  assert.ok(!s.includes('resets in 2h 10m') && !s.includes('high') && !s.includes('Opus') && !s.includes('[B]'), s);
  assert.ok(s.includes('resets Sat 7:20 PM'), 'a battery going fast keeps its countdown');
});

test('64.1 used renders as 64% used in every layout; token memory is whole', () => {
  const d = normalize({ ...fixture('busy'), context_window: { used_percentage: 64.1 } }, {}, NOW);
  assert.equal(d.memoryUsed, 64);
  for (const layout of LAYOUT_IDS) {
    const s = strip(render(d, { ...DEFAULTS, layout }, TERM).text);
    assert.match(s, layout === 'tank' ? /36% left/ : /64%/, layout); // the tank shows what is left
    assert.doesNotMatch(s, /\d\.\d{3,}/, layout);
  }
  const t = normalize({ context_window: { context_window_size: 3, current_usage: { input_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } }, {}, NOW);
  assert.equal(t.memoryUsed, 33);
});

test('an empty badge leaves no gap at the start of the line', () => {
  const d = { ...normalize(fixture('busy'), {}, NOW), badges: ['', ''] };
  for (const layout of LAYOUT_IDS) {
    const s = strip(render(d, { ...DEFAULTS, layout }, TERM).text);
    assert.doesNotMatch(s, /^\s/, layout);
  }
});

test('before the first reply the line says the batteries are coming, and stops once memory arrives', () => {
  const fresh = { ...SAMPLES.busy, memoryUsed: null, limits: {} };
  assert.match(text(fresh), /Opus 5\.5.*high {4}batteries appear after Claude's first reply$/);
  assert.ok(!text({ ...fresh, memoryUsed: 3 }).includes('first reply'), 'an API key after its first reply');
  assert.ok(!text(fresh, {}, { columns: 40 }).includes('first reply'), 'only when it fits');
  assert.ok(!text(fresh, { show: ['model', 'effort'] }).includes('first reply'), 'no battery chosen, so none will appear');
});

test('the model sits on a chip, and hiding the model hides the chip', () => {
  assert.ok(text(SAMPLES.busy).startsWith('\ue0b6◆ Opus 5.5\ue0b4'), text(SAMPLES.busy));
  assert.ok(!text(SAMPLES.busy, { show: ['effort', 'memory', 'session'] }).includes('◆'));
  for (const columns of [30, 40, 50]) {
    const r = render(SAMPLES.trouble, DEFAULTS, { ...term, columns });
    if (!strip(r.text).includes('Opus')) assert.ok(!strip(r.text).includes('◆'), `${columns}: ${strip(r.text)}`);
  }
});

test('bar: items divided by a dim │, plain gaps once spacing is squeezed', () => {
  const r = render(SAMPLES.busy, DEFAULTS, term), ctx = makeCtx(SAMPLES.busy, DEFAULTS, term);
  assert.ok(strip(r.text).includes('  │  Session'), strip(r.text));
  assert.ok(r.text.includes(fg(ctx.P.groove, '  │  ')), 'the divider is groove-coloured');
  const tight = render(withAccount(SAMPLES.trouble, 'pro'), DEFAULTS, { ...term, columns: 80 });
  assert.ok(tight.dropped.includes('spacing'), tight.dropped.join());
  assert.ok(!strip(tight.text).includes(' │ '), strip(tight.text));
});

// Review: without colour the divider was the same │ as the pace tick.
test('bar without colour has no divider, so a │ is always the pace tick', () => {
  const t = text(SAMPLES.busy, {}, { colorDepth: 'none' });
  assert.ok(!t.includes('  │  '), t);
  assert.ok(t.includes('│47%'), 'the tick is still there');
});

test('a form draws in Status bar and Tightest first, the number after it, the warning mark kept', () => {
  inOrder(text(SAMPLES.busy, { battery: 'slider' }), ['Session ', '●', ' 47%', 'Weekly ', '●', ' 50%']);
  assert.ok(!text(SAMPLES.busy, { battery: 'slider' }).includes('■'), 'no battery nub');
  assert.match(text(SAMPLES.trouble, { battery: 'dots' }), /Session [•·]+ \d+% !!/);
  const focus = text(SAMPLES.busy, { layout: 'focus', battery: 'pie' });
  assert.match(focus, /[○◔◑◕●] \d+% used/);
  assert.ok(!focus.includes('■'));
});

test('of two amber batteries, the one that runs out leads, not the fuller one that lasts', () => {
  const now = new Date(SAMPLES.busy.now), H5 = 18000, D7 = 604800;
  const lim = (used, gone, win) => ({ used, windowSec: win, resetsAt: new Date(now.getTime() + (1 - gone) * win * 1000) });
  const data = { ...SAMPLES.busy, limits: { ...SAMPLES.busy.limits, session: lim(35, 0.3, H5), week: lim(45, 0.5, D7), fable: lim(20, 0.5, D7) } };
  inOrder(text(data, { order: 'urgent' }), ['Session', 'runs out ~', 'Weekly']);
  assert.match(text(data, { layout: 'focus' }), /│ {3}Session .*35% used ! · runs out ~.*│ {3}Weekly 45%!/, 'the spotlight goes to the one that runs out');
  assert.match(text(data, { layout: 'pills' }), /Session 35% !.{1,3}runs out ~/);
  // Narrower, the run-out time leaves the words, but the one that runs out still leads.
  for (const columns of [60, 80, 100]) {
    assert.match(text(data, { layout: 'focus' }, { columns }), /^[^│]*Session .*│.*Week/, `focus ${columns}`);
    assert.ok(!/Week(ly)? 45% ?!.{0,3}resets/.test(text(data, { layout: 'pills' }, { columns })), `pills ${columns}: the one time is Session's`);
  }
  inOrder(text(data, { layout: 'segments', order: 'urgent' }, { columns: 140 }), ['Session', 'Weekly']);
});

test('a cost under a cent says so, and a big cost has thousands separators', () => {
  const d = { ...SAMPLES.busy, account: 'payg', limits: {} };
  assert.match(text({ ...d, costUsd: 0.004 }), /spent <\$0\.01/);
  assert.match(text({ ...d, costUsd: 1234567.891 }), /spent \$1,234,567\.89/);
});

// The last-resort cut kept the first battery in the person's order, so Memory at 91% hid Weekly at 95% (1.4.0).
test('when even the words do not fit, the battery that blocks you first is the one kept', () => {
  for (const layout of ['bar', 'segments', 'pills', 'tank']) {
    const s = text(SAMPLES.trouble, { layout }, { columns: 20 });
    assert.match(s, /^(Session|Weekly?) \d+%/, `${layout}: ${s}`);
  }
  inOrder(text(SAMPLES.trouble), ['Memory', 'Session', 'Weekly']); // the person's order whenever nothing is cut
});

// The panel pads each name to line the rows up, about 26 columns, so a narrower pane showed "Session …" (1.4.0).
test('a panel in a narrow pane still shows every number and warning', () => {
  for (const columns of [16, 20, 25]) {
    const s = text(SAMPLES.trouble, { layout: 'panel' }, { columns });
    for (const want of ['Memory 91%!!', 'Session 88%!!', 'Weekly 95%!!']) assert.ok(s.includes(want), `${columns}: ${s}`);
  }
  assert.match(text(SAMPLES.trouble, { layout: 'panel' }, { columns: 60 }), /Session {6}▆/, 'lined up when there is room');
});

// Five light colours put white text on a fill at 4.38-4.48:1, just under the 4.5:1 small text needs (1.4.0).
test('text on a coloured fill (pills, a number inside a battery) is readable, 4.5:1, in every colour set', () => {
  for (const id of Object.keys(PRESETS)) for (const theme of ['dark', 'light']) {
    const P = palette({ colors: id }, theme);
    for (const t of ['good', 'watch', 'bad', 'fable']) assert.ok(contrast(P[t], inkOn(P[t])) >= 4.5, `${id} ${theme} ${t} ${P[t]}`);
  }
});

// A fine capsule wrote its words in the level colour on the casing: 3.4:1 on light (claude), 3.6:1 on dark (solar).
test('every word in a capsule reads at 4.5:1 in every colour set and theme', () => {
  const hex = (c) => '#' + c.split(';').slice(2).map((v) => (+v).toString(16).padStart(2, '0')).join('');
  // terminal draws no 24-bit colours to measure
  for (const colors of Object.keys(PRESETS).filter((id) => id !== 'terminal')) for (const theme of ['dark', 'light']) for (const data of [SAMPLES.busy, SAMPLES.trouble]) {
    let f = null, b = null, seen = 0;
    for (const m of run(data, { layout: 'pills', colors }, { theme }).matchAll(/\x1b\[([\d;]*)m|([^])/gu)) {
      const c = m[1];
      if (c === undefined) { if (f && b && /[A-Za-z\d%]/.test(m[2])) { seen++; assert.ok(contrast(hex(f), hex(b)) >= 4.5, `${colors} ${theme}: ${m[2]}`); } }
      else if (c === '0' || c === '') f = b = null;
      else if (c === '39') f = null; else if (c === '49') b = null;
      else if (c.startsWith('38;2;')) f = c; else if (c.startsWith('48;2;')) b = c;
    }
    assert.ok(seen > 10, `${colors} ${theme}: capsule words found`);
  }
});

// A fresh Node builds its number formatter cold: about 40 ms on every pay-as-you-go refresh.
test('cost is written without a locale formatter', () => {
  const d = { ...SAMPLES.busy, account: 'payg', limits: {} }, was = Number.prototype.toLocaleString;
  Number.prototype.toLocaleString = () => { throw new Error('toLocaleString'); };
  try {
    for (const [n, s] of [[1.005, '$1.01'], [2.675, '$2.68'], [1234.5, '$1,234.50'], [999999.995, '$1,000,000.00'], [0.01, '$0.01']]) {
      const t = text({ ...d, costUsd: n });
      assert.ok(t.endsWith(`spent ${s}`), `${n}: ${t}`);
    }
  } finally { Number.prototype.toLocaleString = was; }
});

// Where the background is, at a place in the raw text: null outside every capsule.
const bgAt = (raw, i) => {
  let b = null;
  for (const m of raw.slice(0, i).matchAll(/\x1b\[([\d;]*)m/g)) {
    if (m[1] === '' || m[1] === '0' || m[1] === '49') b = null;
    else if (m[1].startsWith('48;')) b = m[1];
  }
  return b;
};

test('every layout draws every mark', () => {
  for (const layout of LAYOUT_IDS) for (const marks of ['faces', 'shapes', 'spine']) {
    const s = text(SAMPLES.trouble, { layout, marks }), where = `${layout}/${marks}: ${s}`;
    if (marks === 'faces') assert.ok(s.includes('(@_@)') && !s.includes('!!'), where);
    if (marks === 'shapes') assert.ok(s.includes('▲ ') && !s.includes('!!'), where);
    if (marks === 'spine') assert.ok(s.includes('▊') && s.includes('▎') && s.includes('!!'), where);
  }
  const bar = (marks) => text(SAMPLES.trouble, { marks });
  assert.match(bar('shapes'), /▲ Weekly \S+ runs out/);
  assert.match(bar('faces'), /Weekly \S+ \(@_@\) runs out/);
  assert.match(bar('spine'), /▊Weekly \S+ !! .*▎$/);
  assert.match(text(SAMPLES.busy, { marks: 'faces' }), /Weekly \S+ \(-_-;\) resets Sat 7:20 PM/, 'amber');
  assert.match(text(SAMPLES.busy, { marks: 'faces' }), /Session \S+ \(\^_\^\) /, 'fine');
  assert.match(text(SAMPLES.busy, { marks: 'shapes' }), /○ Session .*◆ Weekly/, 'fine and amber');
});

test('tightest first: the big battery and each small one get their marks', () => {
  assert.match(text(SAMPLES.trouble, { layout: 'focus', marks: 'shapes' }), /▲ Session .*88% used .*▲ Weekly 95%  ·  ▲ Memory 91%/);
  assert.match(text(SAMPLES.trouble, { layout: 'focus', marks: 'faces' }), /88% used \(@_@\).*Weekly 95% \(@_@\)/);
  assert.match(text(SAMPLES.trouble, { layout: 'focus', marks: 'spine' }), /▊Session .*88% used !! .*▎.*▊Weekly 95%!!▎/);
});

test('capsules: a face or shape sits inside the capsule, the spine outside it', () => {
  const find = (marks, glyph) => {
    const raw = run(SAMPLES.trouble, { layout: 'pills', marks });
    const i = raw.indexOf(glyph);
    assert.ok(i >= 0, `${marks}: no ${glyph}`);
    return bgAt(raw, i);
  };
  assert.ok(find('faces', '(@_@)'), 'face inside');
  assert.ok(find('shapes', '▲'), 'shape inside');
  assert.equal(find('spine', '▊'), null, 'the spine edge is outside');
  assert.equal(find('spine', '▎'), null);
  assert.match(text(SAMPLES.trouble, { layout: 'pills', marks: 'faces' }), /Weekly 95% \(@_@\)/);
  assert.match(text(SAMPLES.trouble, { layout: 'pills', marks: 'spine' }), /▊.{0,2}Weekly 95% !!.{0,2}▎/);
});

test('capsules with spine: the told item ends with its time, then the closing edge', () => {
  const wide = text(SAMPLES.trouble, { layout: 'pills', marks: 'spine' });
  assert.match(wide, /▊.{0,2}Session 88% !!.{0,4}runs out ~2:44 PM · resets in 2h 5m▎/, wide);
  const words = text(SAMPLES.trouble, { layout: 'pills', marks: 'spine' }, { columns: 60 });
  assert.match(words, /▊Session 88%!! out ~2:44 PM▎/, words);
  for (const s of [wide, words]) assert.doesNotMatch(s, /▎ +(runs out|resets|out ~)/, 'the close never comes before the time');
});

test('Panel with spine closes a row with no note right after its number', () => {
  const rows = text(SAMPLES.busy, { layout: 'panel', marks: 'spine' }).split('\n');
  const fine = rows.find((l) => l.includes('Fable weekly'));
  assert.match(fine, /41% used▎$/, fine);
  assert.match(rows.find((l) => l.includes('Memory')), /in this chat▎$/, 'a row with a note is as before');
  assert.match(rows.find((l) => l.startsWith('▊Weekly')), /resets Sat 7:20 PM▎$/);
});

test('Panel columns line up with any marks', () => {
  const ROOM = { classic: 3, faces: 7, shapes: 1, spine: 3 };
  // 200 columns, and 45 where the battery pictures are gone (bare); the first line there is the row of badges, so skip by the first row's own marks.
  for (const columns of [200, 45]) for (const marks of Object.keys(ROOM)) for (const sample of ['trouble', 'busy']) {
    const rows = text(SAMPLES[sample], { layout: 'panel', marks }, { columns }).split('\n').filter((l) => l.includes('% used')).map((l) => l.replace(/▎$/, '')); // the close sits after the columns
    assert.ok(rows.length >= 3, `${columns}/${marks}/${sample}: rows`);
    const used = rows.map((l) => l.indexOf('% used'));
    assert.equal(new Set(used).size, 1, `${columns}/${marks}/${sample}: numbers line up\n${rows.join('\n')}`);
    for (const l of rows) {
      const after = l.slice(used[0] + '% used '.length), tail = after.slice(0, ROOM[marks]), rest = after.slice(ROOM[marks]);
      assert.match(tail, /^(\(\S+\)|!!?)? *$/, `${marks}: tail column\n${l}`);
      assert.ok(rest === '' || /^\S/.test(rest), `${marks}: words start right after the room\n${l}`);
    }
    const starts = new Set(rows.map((l) => l.slice(used[0] + '% used '.length + ROOM[marks]).search(/\S/)).filter((n) => n >= 0));
    assert.deepEqual([...starts], [0], `${marks}/${sample}: every row's words start in the same column`);
  }
});

test('extreme or non-finite cost, memoryUsed, and limit values never produce NaN or RangeError', () => {
  const payg = { ...SAMPLES.busy, account: 'payg', limits: {} };
  for (const costUsd of [1e15, 1e20, 1e21]) {
    const s = text({ ...payg, costUsd });
    assert.ok(s.includes('spent $') && !s.includes('NaN'), `${costUsd}: ${s}`);
  }
  for (const costUsd of [NaN, Infinity, -Infinity]) {
    const s = text({ ...payg, costUsd });
    assert.ok(!s.includes('$') && !s.includes('NaN') && !s.includes('Infinity'), `${costUsd}: ${s}`);
  }
  for (const layout of LAYOUT_IDS) {
    for (const memoryUsed of [NaN, Infinity, -Infinity, undefined, -20, 150]) {
      const d = { ...SAMPLES.busy, memoryUsed, limits: { session: { used: 150, resetsAt: new Date('invalid'), windowSec: 18000 } } };
      const s = text(d, { layout });
      assert.ok(!s.includes('NaN') && !s.includes('Infinity'), `${layout}/${memoryUsed}: ${s}`);
      if (!Number.isFinite(memoryUsed)) assert.ok(!s.includes('Memory'), `${layout}/${memoryUsed}: ${s}`);
    }
  }
});

test('tank only shows a full gauge at 0% used (100% left), and 99.6% memory stays 99%', () => {
  const s12 = { ...SAMPLES.busy, limits: { session: { ...SAMPLES.busy.limits.session, used: 12 } } };
  assert.match(text(s12, { layout: 'tank', show: ['session'] }), /Session ▰▰▰▱ 88% left/);
  const s0 = { ...SAMPLES.busy, limits: { session: { ...SAMPLES.busy.limits.session, used: 0 } } };
  assert.match(text(s0, { layout: 'tank', show: ['session'] }), /Session ▰▰▰▰ 100% left/);
  assert.match(text({ ...SAMPLES.busy, memoryUsed: 99.6 }, { layout: 'bar', show: ['memory'] }), /99%/);
});

test('bar with spine marks drops │ item dividers so edges do not double up', () => {
  const s = text(SAMPLES.busy, { layout: 'bar', marks: 'spine' });
  assert.doesNotMatch(s, /  │  /);
  assert.match(s, /▊Weekly/);
});

test('GEO-3: panel dynamically aligns long multi-word labels like Gemini Session and custom scopeName', () => {
  const d = {
    ...SAMPLES.trouble, host: 'antigravity', pool: '3p', hasBothPools: true,
    limits: {
      ...SAMPLES.trouble.limits,
      fable: { ...SAMPLES.trouble.limits.fable, scopeName: 'Frontier Model' },
    },
    otherPool: {
      group: 'gemini',
      items: [
        { kind: 'session', used: 92, resetsAt: at(3600), windowSec: 18000 },
        { kind: 'week', used: 94, resetsAt: at(86400), windowSec: 604800 },
      ],
    },
  };
  const rows = text(d, { layout: 'panel' }).split('\n').slice(1);
  assert.ok(rows.some((r) => r.startsWith('Gemini Session ')), rows.join('\n'));
  assert.ok(rows.some((r) => r.startsWith('Frontier Model weekly ')), rows.join('\n'));
  assert.equal(new Set(rows.map((r) => r.search(/[▆■]/))).size, 1, `bars misaligned:\n${rows.join('\n')}`);
  assert.equal(new Set(rows.map((r) => r.indexOf('% used'))).size, 1, `pcts misaligned:\n${rows.join('\n')}`);
});

test('GEO-4: panel emits no trailing spaces on noteless rows across all mark styles', () => {
  for (const marks of ['classic', 'faces', 'shapes', 'spine']) {
    const rows = text(SAMPLES.busy, { layout: 'panel', marks }).split('\n');
    for (const r of rows) assert.equal(r, r.trimEnd(), `${marks}: trailing space in ${JSON.stringify(r)}`);
  }
});

test('GEO-6: pills omits capsule padding spaces in mono/NO_COLOR mode', () => {
  const plain = run(SAMPLES.busy, { layout: 'pills' }, { colorDepth: 'none', ends: 'plain' });
  assert.ok(!plain.includes('\x1b'));
  assert.ok(!plain.includes('   '), `unexpected wide gap from capsule padding: ${JSON.stringify(plain)}`);
  assert.match(plain, /Memory 64%  Session 47%  Fable 41%  Weekly 50%!/);
});

test('GEO-7 & FUZZ-04: non-array data.badges and prototype-key layout names never throw', () => {
  for (const bad of [undefined, null, 'nope', 42]) {
    for (const layout of LAYOUT_IDS) {
      assert.doesNotThrow(() => text({ ...SAMPLES.busy, badges: bad }, { layout }), `${layout}/${bad}`);
    }
  }
  assert.equal(run(SAMPLES.busy, { layout: 'toString' }), run(SAMPLES.busy));
  assert.equal(run(SAMPLES.busy, { layout: 'constructor' }), run(SAMPLES.busy));
});
