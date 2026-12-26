// The customizer's state (web/state.js) and the rules it shares with /juice set, without a browser.
// The page's wiring of each one is checked by scripts/check-customizer.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reset, choose, toggleBattery, moveBattery, dropBattery, choosePreset, setCustom, fixContrastHex, startFrom, previewOf, offered, sampleOf, terminalOf, fromSettings, importCommand, CHIPS, rowOf, pickRow, differs, baseFor, arrive, tabRecord } from '../web/state.js';
import { render } from '../plugin/src/render/index.js';
import { RESERVE } from '../plugin/src/render/fit.js';
import { toCommand, hidesStyle, readability, applySet, encodeLink, DEFAULTS, LOOKS } from '../plugin/src/schema.js';
import { PRESETS } from '../plugin/src/render/palette.js';

const cmd = (st) => toCommand(st.s, st);

test('the battery-style hint shows only when a picked style is hidden, and agrees with /juice set', () => {
  let st = choose(reset(), 'layout', 'segments');
  assert.equal(hidesStyle(st.s), false, 'the default style: nothing to warn about');
  st = choose(st, 'battery', 'pie');
  assert.equal(hidesStyle(st.s), true);
  assert.match(applySet(choose(reset(), 'battery', 'pie').s, ['layout=segments']).warnings.join(), /styles show in Status bar, Tightest first and Two-row/);
  assert.equal(hidesStyle(choose(st, 'layout', 'focus').s), false);
});

test('batteries move one step, drop onto a row to take its place, and never past either end', () => {
  let st = reset();
  assert.deepEqual(st.order, ['memory', 'session', 'fable', 'week']);
  assert.equal(dropBattery(st, 'memory', 'memory'), st, 'dropped onto itself: nothing moves');
  st = dropBattery(st, 'week', 'memory');
  assert.deepEqual(st.order, ['week', 'memory', 'session', 'fable']);
  assert.match(cmd(st), /show=model,effort,week,memory,session,fable,budget /);
  st = moveBattery(st, 'session', -1);
  assert.deepEqual(st.order, ['week', 'session', 'memory', 'fable']);
  // Dragged down onto the last row, it takes the last place (1.4.0 stopped one short).
  st = dropBattery(st, 'week', 'fable');
  assert.deepEqual(st.order, ['session', 'memory', 'fable', 'week']);
  assert.equal(moveBattery(st, 'week', 1), st);
  assert.equal(moveBattery(st, 'session', -1), st);
});

test('a battery switched off keeps its place, and with everything off nothing shows', () => {
  let st = toggleBattery(reset(), 'session');
  assert.ok(!st.s.show.includes('session'));
  st = toggleBattery(st, 'session');
  assert.deepEqual(st.s.show, reset().s.show);
  for (const id of reset().s.show) st = toggleBattery(st, id);
  assert.deepEqual(st.s.show, []);
});

test('terminal= and motion= join the command only once chosen, and Reset forgets that', () => {
  let st = reset();
  assert.doesNotMatch(cmd(st), /motion=|terminal=/, 'a page left at its start keeps what they set before');
  st = choose(st, 'motion', 'off');
  assert.match(cmd(st), / motion=off$/);
  st = choose(st, 'terminal', 'auto');
  assert.match(cmd(st), /terminal=auto/);
  assert.match(cmd(pickRow(st, st, 'juice')), /motion=off/, 'a look keeps what was chosen');
  assert.doesNotMatch(cmd(reset()), /motion=|terminal=/);
});

test('colour sets fill the pickers; a picker changes one colour of one terminal', () => {
  let st = choosePreset(reset(), 'calm');
  assert.equal(st.s.colors, 'calm');
  st = setCustom(st, 'dark', 0, '#111111');
  assert.equal(st.s.colors.dark.plentyLeft, '#111111');
  assert.deepEqual(Object.values(st.s.colors.light), PRESETS.calm.light, 'the light terminal keeps the set it had');
  assert.deepEqual(Object.values(st.s.colors.dark).slice(1), PRESETS.calm.dark.slice(1));
  assert.equal(choosePreset(st, 'custom').s.colors.dark.plentyLeft, '#111111', 'Your own brings the pickers back');
});

test('setCustom ignores invalid hex values and never retains them in customs', () => {
  const base = choosePreset(reset(), 'custom');
  for (const bad of ['', '#fff', '#12345g', 'red', '#111111" onclick="alert(1)', null, undefined, 123456]) {
    const next = setCustom(base, 'dark', 0, bad);
    assert.equal(next, base, `invalid hex ${JSON.stringify(bad)} returns state unchanged`);
    assert.equal(next.customs.dark[0], base.customs.dark[0]);
  }
  const ok = setCustom(base, 'dark', 0, '#AbCdEf');
  assert.equal(ok.customs.dark[0], '#AbCdEf');
  assert.equal(ok.s.colors.dark.plentyLeft, '#AbCdEf');
});

test('readability: the same bar the page marks and /juice set warns at', () => {
  assert.equal(readability('#707070', 'dark').level, 'faint');
  assert.equal(readability('#404040', 'dark').level, 'hard');
  assert.equal(readability('#ffffff', 'dark').level, 'ok');
  assert.match(applySet(reset().s, ['colors=dark:#404040,#ffffff,#ffffff,#ffffff/light:#000000,#000000,#000000,#000000']).warnings.join(), /hard to read on a dark terminal/);
});

test('the page starts from a valid link, else the saved settings, else the defaults, and says when a link was damaged', () => {
  const linked = applySet(DEFAULTS, ['layout=panel']).settings, saved = applySet(DEFAULTS, ['layout=tank']).settings;
  const savedText = JSON.stringify(saved), hash = '#c=' + encodeLink(linked);
  const start = (h, text) => { const { st, damaged } = startFrom(h, text); return [st.s.layout, damaged]; };
  assert.deepEqual(start(hash, savedText), ['panel', false], 'a valid link wins over what was saved');
  assert.deepEqual(start(hash.slice(0, 8), savedText), ['tank', true], 'a link cut short: the saved settings, and a word why');
  assert.deepEqual(start('', savedText), ['tank', false], 'no link: the saved settings');
  assert.deepEqual(start('', '{not json'), [DEFAULTS.layout, false], 'damaged saved settings: the defaults');
  assert.deepEqual(start('', null), [DEFAULTS.layout, false], 'nothing saved: the defaults');
  assert.deepEqual(startFrom('', JSON.stringify({ ...saved, badges: [{ command: 'echo hi' }] })).st.s.badges, [], 'saved settings never bring badges');
  // What was chosen stays chosen across an address change.
});

// ---------- the preview ----------
const VIEW = { state: 'busy', term: 'dark', width: 'wide', plan: 'max', model: 'Opus 5.5' };

test('the preview draws with a chosen terminal colour; Automatic follows the Dark/Light switch again', () => {
  const light = choose(reset(), 'terminal', 'light');
  assert.equal(previewOf(light.s, VIEW).term, 'light', 'a chosen colour beats the switch');
  assert.equal(previewOf(light.s, VIEW).text, previewOf(light.s, { ...VIEW, term: 'light' }).text, 'and the line is drawn for it');
  assert.notEqual(previewOf(light.s, VIEW).text, previewOf(reset().s, VIEW).text);
  assert.equal(previewOf(choose(light, 'terminal', 'auto').s, VIEW).term, 'dark', 'back on Automatic, the switch decides');
  assert.equal(previewOf(reset().s, { ...VIEW, term: 'light' }).term, 'light');
  assert.equal(previewOf(startFrom(encodeLink(light.s), null).st.s, VIEW).term, 'light', 'a link made for a light terminal previews as light');
});

test('the preview says when the line is blank or too narrow', () => {
  assert.equal(previewOf({ ...reset().s, show: [] }, VIEW).blank, true);
  const s = reset().s, small = previewOf(s, { ...VIEW, width: 'small' });
  assert.equal(previewOf(s, VIEW).blank, false);
  assert.deepEqual(previewOf(s, VIEW).dropped, [], 'wide fits everything');
  assert.ok(small.dropped.includes('the model name'), small.dropped.join());
  assert.equal(small.columns, 80);
  assert.equal(small.text, render(sampleOf(VIEW), s, terminalOf(s, VIEW, 80 - RESERVE)).text, 'a real line keeps RESERVE columns free');
});

test('the preview offers only the batteries its plan has', () => {
  assert.equal(offered(VIEW, 'session'), true);
  assert.equal(offered({ ...VIEW, plan: 'payg' }, 'session'), false);
  assert.equal(offered({ ...VIEW, plan: 'payg' }, 'memory'), true);
});

test('marks is a single choice: the preview and the command follow it', () => {
  const st = choose(reset(), 'marks', 'faces');
  assert.equal(st.s.marks, 'faces');
  assert.match(cmd(st), / marks=faces/);
  const plain = (s) => previewOf(s, VIEW).text.replace(/\x1b\[[0-9;]*m/g, '');
  assert.match(plain(st.s), /\(\S+\)/, 'a battery that needs you, or a fine one, wears a face');
  assert.doesNotMatch(plain(reset().s), /\(\S+\)/, 'Classic draws no face');
});

// ---------- where the page starts ----------
const defaults = () => reset();
const withLook = (id) => fromSettings(applySet(reset().s, [`look=${id}`]).settings);
const linkOf = (s) => '#c=' + encodeLink(s);
const PINNED_SAND = '#c=eyJsYXlvdXQiOiJiYXIiLCJzaG93IjpbIm1vZGVsIiwiZWZmb3J0IiwibWVtb3J5Iiwic2Vzc2lvbiIsImZhYmxlIiwid2VlayIsImJ1ZGdldCJdLCJvcmRlciI6InlvdXJzIiwiY29zdCI6ImF1dG8iLCJjb2xvcnMiOiJib2xkIiwiZW5kcyI6ImF1dG8iLCJiYXR0ZXJ5Ijoic2FuZCIsIm1hcmtzIjoiY2xhc3NpYyIsInRlcm1pbmFsIjoiYXV0byIsInRydWVjb2xvciI6ImF1dG8iLCJyZWZpbGxzIjoiYWx3YXlzIiwibW90aW9uIjoib2ZmIn0';
const odd = () => ({ ...reset().s, layout: 'tank', battery: 'pie', cost: 'on' });

test('the filter chips are the spec table: every look is in one, every chip has a look', () => {
  assert.deepEqual(CHIPS.map((c) => [c.id, c.name]), [['simple', 'Simple'], ['dev', 'Developer'], ['colourful', 'Colourful'], ['easy', 'Easy to read'], ['detail', 'More detail']]);
  assert.deepEqual(CHIPS.map((c) => c.looks), [
    ['juice', 'basics', 'quiet', 'anywhere'],
    ['split', 'dev', 'pulse', 'costwatch'],
    ['retro', 'nightowl', 'capsule', 'roadtrip', 'sand', 'fablefirst', 'pulse'],
    ['easy', 'colorblind', 'spotlight', 'everything'],
    ['everything', 'costwatch', 'dev'],
  ]);
  for (const l of LOOKS) assert.ok(CHIPS.some((c) => c.looks.includes(l.id)), `${l.id} is in no chip`);
  for (const c of CHIPS) assert.ok(c.looks.length > 0 && c.looks.every((id) => LOOKS.some((l) => l.id === id)), c.id);
});

test('changed means the copied command differs', () => {
  const a = reset().s;
  assert.equal(differs(a, { ...a }), false);
  assert.equal(differs(a, { ...a, battery: 'pie' }), true);
  assert.equal(differs(a, { ...a, fable: 'on' }), false, 'a field the command never carries');
  assert.equal(differs(a, { ...a, terminal: 'light' }), true);
  assert.equal(differs(a, { ...a, clock: '24h' }), true);
});

test('every row draws what clicking it gives, and the chosen flags stay', () => {
  const starts = [
    reset(),
    fromSettings({ ...reset().s, battery: 'pie' }),
    fromSettings({ ...reset().s, terminal: 'light' }, { motionChosen: true }),
  ];
  for (const start of starts) for (const l of LOOKS) {
    assert.deepEqual(pickRow(reset(), start, l.id).s, rowOf(start, l.id), l.id);
    const kept = pickRow({ ...reset(), terminalChosen: true, motionChosen: true }, start, l.id);
    assert.equal(kept.terminalChosen && kept.motionChosen, true);
    assert.equal(pickRow(reset(), start, l.id).terminalChosen, false);
  }
  assert.deepEqual(rowOf(starts[1], 'yours'), starts[1].s, 'the Yours row is the start itself');
});

test('Sand is undone by another look, in a row too', () => {
  assert.equal(rowOf(withLook('sand'), 'juice').battery, 'glossy');
});

test('the base is the first look the start matches; Juice for the defaults and for a stranger', () => {
  assert.equal(baseFor(defaults()), 'juice');
  assert.equal(baseFor(withLook('spotlight')), 'spotlight');
  assert.equal(baseFor(withLook('sand')), 'sand');
  assert.equal(baseFor(fromSettings(odd())), 'juice');
});

test('a link that came in becomes the Yours row', () => {
  const L = odd();
  const a = arrive({ hash: linkOf(L), savedText: null, tabText: null });
  assert.equal(a.yours, true);
  assert.equal(a.base, 'yours');
  assert.equal(a.damaged, false);
  assert.deepEqual(a.start.s, L);
  assert.deepEqual(a.st.s, L);
  const sneaky = arrive({ hash: linkOf({ ...L, badges: [{ text: 'x', command: 'echo hi' }] }), savedText: null, tabText: null });
  assert.deepEqual(sneaky.st.s, L, 'a link never brings badges');
});

test('a reload of the page\'s own address adds no Yours row and keeps the chosen look', () => {
  const L = odd(), hash = linkOf(L), start = fromSettings(L);
  const tabText = tabRecord({ wrote: hash, start, yours: true, base: 'yours' });
  const a = arrive({ hash, savedText: null, tabText });
  assert.equal(a.yours, true);
  assert.equal(a.base, 'yours');
  assert.deepEqual(a.start.s, L);
  assert.deepEqual(a.st.s, L);
});

test('a reload after a change keeps the start and the base, so the row reads as changed', () => {
  const start = defaults(), changed = { ...start.s, battery: 'pie' }, hash = linkOf(changed);
  const tabText = tabRecord({ wrote: hash, start, yours: false, base: 'juice' });
  const a = arrive({ hash, savedText: null, tabText });
  assert.deepEqual(a.st.s, changed);
  assert.deepEqual(a.start.s, start.s);
  assert.equal(a.base, 'juice');
  assert.equal(a.yours, false);
  assert.equal(differs(rowOf(a.start, 'juice'), a.st.s), true);
});

test('a reload whose record names an unknown base falls back to the first matching look', () => {
  const start = withLook('spotlight'), hash = linkOf(start.s);
  const tabText = tabRecord({ wrote: hash, start, yours: false, base: 'nope' });
  assert.equal(arrive({ hash, savedText: null, tabText }).base, 'spotlight');
});

test('a record that does not parse counts as none; an address the record did not write is a link that came in', () => {
  const L = odd(), hash = linkOf(L);
  assert.equal(arrive({ hash, savedText: null, tabText: '{not json' }).yours, true);
  const other = tabRecord({ wrote: linkOf(reset().s), start: defaults(), yours: false, base: 'juice' });
  const a = arrive({ hash, savedText: null, tabText: other });
  assert.equal(a.yours, true);
  assert.equal(a.base, 'yours');
});

test('no link and saved settings: restored quietly on the look they match', () => {
  const sp = withLook('spotlight');
  const a = arrive({ hash: '', savedText: JSON.stringify(sp.s), tabText: null });
  assert.equal(a.yours, false);
  assert.equal(a.base, 'spotlight');
  assert.equal(differs(rowOf(a.start, a.base), a.st.s), false);
  assert.equal(a.damaged, false);
});

test('nothing at all: Juice, unchanged, no Yours row', () => {
  const a = arrive({ hash: '', savedText: null, tabText: null });
  assert.equal(a.base, 'juice');
  assert.equal(a.yours, false);
  assert.equal(differs(rowOf(a.start, a.base), a.st.s), false);
});

test('a damaged link says so and starts from the saved settings', () => {
  const tank = withLook('roadtrip');
  const a = arrive({ hash: linkOf(odd()).slice(0, 8), savedText: JSON.stringify(tank.s), tabText: null });
  assert.equal(a.damaged, true);
  assert.equal(a.yours, false);
  assert.equal(a.st.s.layout, 'tank');
});

test('a link a 1.6.0 page made opens as the Status bar', () => {
  const a = arrive({ hash: '#c=' + encodeLink({ ...DEFAULTS, layout: 'fuse' }), savedText: null, tabText: null });
  assert.equal(a.st.s.layout, 'bar');
  assert.equal(a.yours, true);
});

test('a pinned link, pasted as text, opens as Sand', () => {
  const a = arrive({ hash: PINNED_SAND, savedText: null, tabText: null });
  assert.deepEqual(a.st.s, withLook('sand').s);
  assert.equal(a.st.s.battery, 'sand');
});

test('Back to an address the page wrote earlier restores that address\'s start, not a Yours row', () => {
  const juice = defaults(), A = linkOf({ ...juice.s, battery: 'pie' }), B = linkOf(odd());
  let rec = tabRecord({ wrote: A, start: juice, yours: false, base: 'juice' });
  rec = tabRecord({ prev: rec, wrote: B, start: fromSettings(odd()), yours: true, base: 'yours' });
  const back = arrive({ hash: A, savedText: null, tabText: rec });
  assert.equal(back.yours, false);
  assert.equal(back.base, 'juice');
  assert.deepEqual(back.start.s, juice.s);
  const fwd = arrive({ hash: B, savedText: null, tabText: rec });
  assert.equal(fwd.yours, true);
  assert.equal(fwd.base, 'yours');
});

test('the tab record keeps only the last 5 addresses the page wrote', () => {
  let rec = null;
  const hashes = [0, 1, 2, 3, 4, 5].map((n) => linkOf({ ...reset().s, battery: ['pie', 'sand', 'slider', 'race', 'lives', 'dots'][n] }));
  for (const h of hashes) rec = tabRecord({ prev: rec, wrote: h, start: defaults(), yours: false, base: 'juice' });
  assert.equal(Object.keys(JSON.parse(rec)).length, 5);
  assert.equal(arrive({ hash: hashes[0], savedText: null, tabText: rec }).yours, true, 'the oldest is forgotten: a link that came in');
  assert.equal(arrive({ hash: hashes[5], savedText: null, tabText: rec }).yours, false);
});

test('a reload after Reset still holds what came in, for the Yours row', () => {
  const L = odd(), hash = linkOf(reset().s);
  const tabText = tabRecord({ wrote: hash, start: defaults(), yours: true, base: 'juice', mine: fromSettings(L) });
  const a = arrive({ hash, savedText: null, tabText });
  assert.deepEqual(a.start.s, defaults().s);
  assert.deepEqual(a.mine.s, L);
  assert.equal(a.yours, true);
  const old = tabRecord({ wrote: hash, start: defaults(), yours: true, base: 'juice' });
  assert.deepEqual(arrive({ hash, savedText: null, tabText: old }).mine.s, defaults().s, 'a record without it falls back to the start');
  assert.equal(arrive({ hash: '', savedText: null, tabText: null }).mine, null, 'no link, no Yours');
});

test('a reload keeps terminal and motion chosen, so the copied command still names them', () => {
  const st = choose(choose(reset(), 'terminal', 'auto'), 'motion', 'off'), hash = linkOf(st.s);
  const tabText = tabRecord({ wrote: hash, start: defaults(), st, yours: false, base: 'juice' });
  const a = arrive({ hash, savedText: null, tabText });
  assert.equal(a.st.terminalChosen && a.st.motionChosen, true);
  assert.match(toCommand(a.st.s, a.st), / terminal=auto/);
  assert.match(toCommand(a.st.s, a.st), / motion=off/);
});

test('importCommand parses host flags, quoted values, links, and rejects CLI-only keys', () => {
  const base = reset();
  assert.equal(importCommand(base, '').ok, false);
  assert.equal(importCommand(base, 'not a command').ok, false);

  const quotedColors = 'juice --host=antigravity set colors="dark:#11aa22,#ddbb33,#ff4455,#88aaff/light:#006622,#885500,#aa1122,#334499" layout="stack"';
  const r1 = importCommand(base, quotedColors);
  assert.equal(r1.ok, true, r1.error);
  assert.equal(r1.st.s.layout, 'stack');
  assert.equal(r1.st.s.colors.dark.plentyLeft, '#11aa22');
  assert.equal(r1.st.s.colors.light.accent, '#334499');

  const r2 = importCommand(base, "/juice --host claude set 'clock=24h' layout='panel'");
  assert.equal(r2.ok, true, r2.error);
  assert.equal(r2.st.s.layout, 'panel');
  assert.equal(r2.st.s.clock, '24h');
  assert.equal(r2.st.clockChosen, true);

  const r3 = importCommand(base, '--host=antigravity set look=dev');
  assert.equal(r3.ok, true, r3.error);
  assert.equal(r3.st.s.layout, 'stack');
  assert.equal(r3.st.s.show.includes('branch'), true);

  const r4 = importCommand(base, 'https://zdraveski.github.io/claude-juice/web/?host=antigravity' + linkOf({ ...DEFAULTS, layout: 'tank' }));
  assert.equal(r4.ok, true, r4.error);
  assert.equal(r4.st.s.layout, 'tank');

  assert.equal(importCommand(base, '#c=broken').ok, false);

  const onlyRestricted = importCommand(base, '/juice set fable=on badges=off');
  assert.equal(onlyRestricted.ok, false);
  assert.match(onlyRestricted.error, /fable and badges/);

  const mixed = importCommand(base, '/juice set layout=tank fable=on');
  assert.equal(mixed.ok, true);
  assert.equal(mixed.st.s.layout, 'tank');
  assert.match(mixed.warnings[0], /Skipped fable\/badges/);
});

test('terminalOf honours truecolor=off with 256-colour depth and changes the live preview', () => {
  const full = reset();
  const c256 = choose(full, 'truecolor', 'off');
  assert.equal(terminalOf(full.s, VIEW, 120).colorDepth, 'truecolor');
  assert.equal(terminalOf(c256.s, VIEW, 120).colorDepth, '256');
  assert.notEqual(previewOf(c256.s, VIEW).text, previewOf(full.s, VIEW).text);
});

test('fixContrastHex lifts low-contrast colours to WCAG AA on dark and light terminals while preserving valid ones', () => {
  const fixedDark = fixContrastHex('#303060', 'dark');
  assert.equal(readability(fixedDark, 'dark').level, 'ok', `dark fix ${fixedDark}`);
  const fixedLight = fixContrastHex('#d0e0ff', 'light');
  assert.equal(readability(fixedLight, 'light').level, 'ok', `light fix ${fixedLight}`);
  assert.equal(fixContrastHex('#7fd8a0', 'dark'), '#7fd8a0');
  assert.equal(fixContrastHex('not-hex', 'dark'), 'not-hex');
});
