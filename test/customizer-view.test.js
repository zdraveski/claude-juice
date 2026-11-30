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
