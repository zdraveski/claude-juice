import './helpers.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reset } from '../web/state.js';
import { spoken, lineHtml } from '../web/view.js';

const view = { state: 'busy', term: 'dark', width: 'wide', plan: 'max', model: 'Opus 5.5' };

test("the hero's spoken words give the used percents, the countdowns and Fable", () => {
  const words = spoken(reset().s, view);
  assert.match(words, /Session.*47%.*resets in 2h 10m/);
  assert.match(words, /Weekly.*50%/);
  assert.match(words, /Fable.*41%/);
  assert.doesNotMatch(words, /[─-▟●-◯]/, 'no drawing glyphs are read out');
  assert.doesNotMatch(words, /\x1b/);
});

test('the hero line is HTML with the status line colours, Fable in violet', () => {
  const html = lineHtml(reset().s, view, 400);
  assert.match(html, /<span/);
  assert.ok(html.includes('rgb(167,139,250)'));
  assert.doesNotMatch(html, /\x1b/);
});

// ---- the look list (step 3) ----
import { chipBar, previewToggles, lookRows, lookRow, pickStrip } from '../web/view.js';
import { LOOKS } from '../plugin/src/schema.js';
import { CHIPS, pickRow } from '../web/state.js';

const start = reset();
const args = (o = {}) => ({ st: start, start, base: 'juice', yours: false, filter: 'all', view, ...o });
const ids = (html) => [...html.matchAll(/data-look="([a-z]+)"/g)].map((m) => m[1]);

test('a look row is a radio named by its name, described by its note, and its line is hidden from screen readers', () => {
  const html = lookRow(args(), 'sand');
  assert.match(html, /role="radio"/);
  assert.match(html, /aria-labelledby="n-sand"/);
  assert.match(html, /aria-describedby="d-sand"/);
  assert.match(html, /<b id="n-sand">Sand<\/b>/);
  assert.match(html, /id="d-sand">[^<]+<\/span>/);
  assert.match(html, /class="term"[^>]*aria-hidden="true"/);
  assert.match(html, /<span/, 'the line is drawn');
});

test('the chosen row says ✓ chosen, or changed once its command differs', () => {
  const same = lookRow(args(), 'juice');
  assert.match(same, /aria-checked="true"/);
  assert.match(same, /✓ chosen/);
  const other = lookRow(args(), 'basics');
  assert.match(other, /aria-checked="false"/);
  assert.doesNotMatch(other, /chosen|changed/);
  const moved = pickRow(start, start, 'basics');
  const edited = lookRow(args({ st: { ...moved, s: { ...moved.s, layout: 'panel' } }, base: 'basics' }), 'basics');
  assert.match(edited, /changed/);
  assert.doesNotMatch(edited, /✓ chosen/);
});

test('a row draws what clicking it gives: the look on top of the start; the chosen row draws the live settings', () => {
  const live = { ...start, s: { ...start.s, layout: 'panel' } };
  const a = args({ st: live, base: 'juice' });
  assert.equal(lookRow(a, 'juice').includes('Session'), true);
  assert.notEqual(lookRow(a, 'juice'), lookRow(args(), 'juice'), 'the chosen row follows the live settings');
  assert.equal(lookRow(a, 'basics'), lookRow(args(), 'basics'), 'the others do not');
});

test('a chip shows only its looks and always the Yours row; All shows all 18', () => {
  assert.equal(ids(lookRows(args())).length, LOOKS.length);
  assert.equal(LOOKS.length, 18);
  for (const c of CHIPS) {
    const got = ids(lookRows(args({ filter: c.id, yours: true })));
    assert.deepEqual(got, ['yours', ...LOOKS.map((l) => l.id).filter((id) => c.looks.includes(id))], c.id);
  }
  assert.equal(ids(lookRows(args({ yours: true }))).length, 19);
  assert.equal(ids(lookRows(args({ yours: false })))[0] === 'yours', false);
});

test('exactly one row is a Tab stop, even when the chosen row is filtered out', () => {
  const stops = (h) => [...h.matchAll(/tabindex="0"/g)].length;
  assert.equal(stops(lookRows(args())), 1);
  assert.equal(stops(lookRows(args({ filter: 'detail' }))), 1);
  assert.equal(stops(lookRows(args({ filter: 'detail', yours: true, base: 'yours' }))), 1);
  assert.equal(stops(lookRows(args({ filter: 'detail', yours: true }))), 1);
});

test('the chip bar and the preview toggles say which is on', () => {
  assert.equal([...chipBar('all').matchAll(/data-chip="/g)].length, CHIPS.length + 1);
  assert.match(chipBar('simple'), /data-chip="simple"[^>]*aria-pressed="true"/);
  assert.match(chipBar('simple'), /data-chip="all"[^>]*aria-pressed="false"/);
  const t = previewToggles({ ...view, term: 'light', state: 'quiet' });
  assert.match(t, /data-term="light"[^>]*aria-pressed="true"/);
  assert.match(t, /data-term="dark"[^>]*aria-pressed="false"/);
  assert.match(t, /data-state="quiet"[^>]*aria-pressed="true"/);
  assert.match(t, /Batteries full/);
  assert.match(t, /Running low/);
});

test('the pick strip names the chosen look, says changed, and offers the jump', () => {
  assert.match(pickStrip(args()), /Your pick<\/span><b>Juice<\/b>/);
  assert.doesNotMatch(pickStrip(args()), /changed/);
  assert.match(pickStrip(args({ st: { ...start, s: { ...start.s, layout: 'panel' } } })), /· changed/);
  assert.match(pickStrip(args()), /data-jump/);
  assert.match(pickStrip(args({ base: 'yours' })), /<b>Your status line now<\/b>/);
});

// ---- the Fine-tune frame (step 5) ----
import { tuneHead, tuneMenu } from '../web/view.js';

test('the Fine-tune header names the start, and shows Back to only when changed', () => {
  const st = reset();
  const quiet = tuneHead({ st, start, base: 'juice' });
  assert.match(quiet, /Starting from <b>Juice<\/b>/);
  assert.doesNotMatch(quiet, /Back to|changed/);
  const moved = tuneHead({ st: pickRow(st, start, 'spotlight'), start, base: 'juice' });
  assert.match(moved, /changed/);
  assert.match(moved, /<button[^>]*data-back[^>]*>Back to Juice<\/button>/);
  assert.match(tuneHead({ st, start, base: 'yours' }), /Starting from <b>Your status line now<\/b>/);
});

test('the menu marks one tab, and More only when it is open', () => {
  const marked = (html) => [...html.matchAll(/data-sec="(\w+)"[^>]*aria-current="true"/g)].map((m) => m[1]);
  assert.deepEqual(marked(tuneMenu('layout', false)), ['layout']);
  assert.deepEqual(marked(tuneMenu('layout', true)), ['layout']);
  assert.deepEqual(marked(tuneMenu('more', true)), ['more']);
  assert.deepEqual(marked(tuneMenu('more', false)), [], 'More is not marked while closed');
  assert.equal((tuneMenu('show', false).match(/data-sec=/g) || []).length, 5);
});

// ---- What to show and Colours (step 6) ----
import { showSection, colourSection, ownSwatch, styleSection, layoutSection, moreSection, NOT_ON, DETAILS } from '../web/view.js';
import { PRESETS } from '../plugin/src/render/palette.js';
import { STYLE_LAYOUTS, FORM_IDS } from '../plugin/src/schema.js';
import { choose } from '../web/state.js';

const A = (o = {}) => ({ st: start, start, base: 'juice', yours: false, filter: 'all', view, ...o });

test("a battery the plan doesn't offer is disabled and points at the words that say why", () => {
  const html = showSection(A({ view: { ...view, plan: 'pro' } }));
  const fable = html.match(/<button[^>]*data-show="fable"[^>]*>/)[0];
  assert.match(fable, /disabled/);
  assert.match(fable, /aria-describedby="why-fable"/);
  assert.match(html, new RegExp(`id="why-fable">${NOT_ON.fable.pro}<`));
  assert.doesNotMatch(html.match(/<button[^>]*data-show="session"[^>]*>/)[0], /disabled/, 'Pro has a session limit');
  assert.match(showSection(A({ view: { ...view, plan: 'payg' } })).match(/<button[^>]*data-show="session"[^>]*>/)[0], /disabled/);
});

test('the Fable row reads as sentences and names /juice set fable=on', () => {
  const text = (v) => showSection(A({ view: v })).match(/<div class="d" id="d-fable">(.*?)<\/div>/)[1].split(/<[^>]+>/).join('');
  assert.equal(text(view), 'The separate weekly limit for Fable. Shows only after you run /juice set fable=on in Claude Code.');
  assert.equal(text({ ...view, plan: 'pro' }), 'The separate weekly limit for Fable · The preview hides it on Pro. Shows only after you run /juice set fable=on in Claude Code.');
  assert.equal(text({ ...view, plan: 'payg' }), 'The separate weekly limit for Fable · API keys have no Fable limit');
});

test('the colour grid has the 14 sets and Make your own, with the chosen one pressed', () => {
  const html = colourSection(A());
  assert.equal(Object.keys(PRESETS).length, 14);
  assert.equal((html.match(/data-preset="/g) || []).length, 15);
  assert.match(html, new RegExp(`data-preset="${start.s.colors}" aria-pressed="true"`));
  assert.equal((html.match(/data-preset="[a-z]+" aria-pressed="true"/g) || []).length, 1);
  assert.doesNotMatch(html, /data-custom/, 'the pickers come once Make your own is chosen');
  const own = colourSection(A({ st: choosePreset(start, 'custom') }));
  assert.match(own, /data-preset="custom" aria-pressed="true"/);
  assert.equal((own.match(/data-custom="\d"/g) || []).length, 4);
  assert.equal((own.match(/data-ratio="\d"/g) || []).length, 4);
});

test('ownSwatch and colourSection escape unsafe characters in custom colour values', () => {
  const payload = '#111111"><script>alert(1)</script>';
  const custom = choosePreset(start, 'custom');
  const tainted = { ...custom, customs: { ...custom.customs, dark: [payload, ...custom.customs.dark.slice(1)] } };
  const sw = ownSwatch(tainted, 'dark');
  assert.equal(sw.includes('<script>'), false);
  assert.ok(sw.includes('style="background:#111111&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"'));
  const html = colourSection(A({ st: tainted }));
  assert.equal(html.includes('<script>'), false);
  assert.ok(html.includes('value="#111111&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"'));
});

// ---- Battery style, Layout and More settings (step 7) ----
import { choosePreset } from '../web/state.js';
import { lineHtml as lineOf } from '../web/view.js';

const withLayout = (id) => choose(start, 'layout', id);

test('a style tile draws one battery in the current layout, or in Status bar when the layout draws its own', () => {
  const one = (st, id) => lineOf({ ...st.s, show: ['session'], refills: 'warnings', layout: STYLE_LAYOUTS.includes(st.s.layout) ? st.s.layout : 'bar', battery: id }, view, 60);
  assert.ok(STYLE_LAYOUTS.includes('focus'));
  assert.ok(STYLE_LAYOUTS.includes('stack'));
  for (const [st, id] of [[start, 'sand'], [withLayout('focus'), 'pie'], [withLayout('panel'), 'sand']]) {
    assert.ok(styleSection(A({ st })).includes(one(st, id)), `${st.s.layout} ${id}`);
  }
  assert.equal((styleSection(A()).match(/data-k="battery"/g) || []).length, 26);
  assert.equal(FORM_IDS.length, 20);
});

test('outside Status bar, Tightest first and Two-row, both style groups are disabled and point at the note', () => {
  const ok = styleSection(A());
  assert.doesNotMatch(ok, /disabled|aria-describedby/);
  const html = styleSection(A({ st: withLayout('panel') }));
  assert.equal((html.match(/aria-label="(Battery|Shape)"[^>]*aria-describedby="hint-battery"/g) || []).length, 2);
  assert.equal((html.match(/data-k="battery"[^>]*disabled/g) || []).length, 26);
  assert.match(html, /id="hint-battery">[^<]*Panel keeps its own shapes/);
  assert.match(html, /data-k="layout" data-v="bar">Switch to Status bar/);
});

test('a layout tile is described by its note', () => {
  const html = layoutSection(A());
  assert.equal((html.match(/data-k="layout"/g) || []).length, 7);
  assert.match(html, /data-v="panel"[^>]*aria-describedby="ln-panel"/);
  assert.match(html, /id="ln-panel">One row each, everything spelled out</);
  assert.match(html, /data-v="bar" aria-pressed="true"/);
});

test('More settings has one row per detail with its hint, then the Preview group', () => {
  const html = moreSection(A());
  const hints = [...html.matchAll(/<small id="hint-(\w+)">([^<]+)</g)];
  assert.deepEqual(hints.map((m) => m[1]), DETAILS.map(([k]) => k));
  assert.deepEqual(DETAILS.map(([k]) => k), ['order', 'cost', 'ends', 'marks', 'refills', 'clock', 'resets', 'alerts', 'motion', 'terminal', 'truecolor']);
  assert.ok(hints.every((m) => m[2].length > 10));
  const pg = html.indexOf('class="pg"');
  assert.ok(pg > html.lastIndexOf('id="hint-truecolor"'));
  for (const label of ['Numbers', 'Plan', 'Window width']) assert.ok(html.indexOf(`aria-label="${label}"`) > pg, label);
  assert.ok(html.indexOf('id="pmodel"') > pg);
  assert.ok(html.includes('<option>Gemini 4 Neon</option>'));
  assert.match(html, /Show all the settings/);
  assert.ok(html.includes('&quot;badges&quot;: []'), 'no badges ride along');
});

test('spoken strips ASCII-art battery shapes (tiers, forecast, redline) from screen-reader output', () => {
  for (const shape of ['tiers', 'forecast', 'redline']) {
    const words = spoken({ ...reset().s, battery: shape }, view);
    assert.match(words, /Session 47% resets in 2h 10m/, `${shape}: ${words}`);
    assert.doesNotMatch(words, /[+=#]{2,}|-{3,}|\[.*\]/, `${shape}: ${words}`);
  }
});

test('colourSection links each custom picker with explicit for/id and includes an inline hex input', () => {
  const html = colourSection(A({ st: choosePreset(start, 'custom') }));
  assert.equal((html.match(/<input type="color" id="custom-\d" data-custom="\d"/g) || []).length, 4);
  assert.equal((html.match(/<label for="custom-\d">/g) || []).length, 4);
  assert.equal((html.match(/data-hex="\d"/g) || []).length, 4);
});

test('styleSection and layoutSection still render batteries on Gateway and API key plans, and Two-row renders 2 rows', () => {
  for (const plan of ['gateway', 'payg']) {
    const styleHtml = styleSection(A({ view: { ...view, plan } }));
    assert.match(styleHtml, /Session/, `${plan}: styleSection renders Session battery`);
    const layoutHtml = layoutSection(A({ view: { ...view, plan } }));
    assert.match(layoutHtml, /Session/, `${plan}: layoutSection renders Session battery`);
  }
  const stackTile = layoutSection(A()).match(/data-v="stack"[\s\S]*?<\/button>/)[0];
  assert.equal((stackTile.match(/<div class="ln">/g) || []).length, 2, 'Two-row tile renders both rows');
});

test('under Antigravity, Fable controls are fully disabled with N/A and Budget does not reference Gateway under Preview', () => {
  const html = showSection(A({ view: { ...view, host: 'antigravity', model: 'Gemini 4 Neon' } }));
  const startIdx = html.lastIndexOf('<div class="brow', html.indexOf('data-bat="fable"'));
  const endIdx = html.indexOf('<div class="brow', html.indexOf('data-bat="fable"'));
  const fableRow = html.slice(startIdx, endIdx);
  assert.match(fableRow, /draggable="false"/);
  assert.equal((fableRow.match(/data-move="fable"[^>]*disabled/g) || []).length, 2);
  assert.match(fableRow, /data-show="fable"[^>]*aria-pressed="false"[^>]*disabled>N\/A<\/button>/);
  const budgetDesc = html.match(/id="d-budget">([^<]+)</)[1];
  assert.doesNotMatch(budgetDesc, /Pick Gateway under Preview/);
});

test('moreSection names each control group by its bold title and describes it with its hint', () => {
  const html = moreSection(A());
  for (const [k] of DETAILS) {
    assert.match(html, new RegExp(`<b id="row-${k}">`));
    assert.match(html, new RegExp(`role="group" aria-labelledby="row-${k}" aria-describedby="hint-${k}"`));
  }
});
