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

test('a chip shows only its looks and always the Yours row; All shows all 15', () => {
  assert.equal(ids(lookRows(args())).length, LOOKS.length);
  assert.equal(LOOKS.length, 15);
  for (const c of CHIPS) {
    const got = ids(lookRows(args({ filter: c.id, yours: true })));
    assert.deepEqual(got, ['yours', ...LOOKS.map((l) => l.id).filter((id) => c.looks.includes(id))], c.id);
  }
  assert.equal(ids(lookRows(args({ yours: true }))).length, 16);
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
