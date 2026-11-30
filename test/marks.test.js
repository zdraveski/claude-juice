import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fg } from '../plugin/src/render/ansi.js';
import { DEFAULTS } from '../plugin/src/schema.js';
import { makeCtx, tone } from '../plugin/src/render/palette.js';
import { marksFor, MARK_PARTS } from '../plugin/src/render/marks.js';
import { SAMPLES } from '../plugin/src/samples.js';

const ctx = makeCtx(SAMPLES.busy, DEFAULTS, { theme: 'dark' });
const squeezed = { ...ctx, fit: { shortWords: true } };
const warn = { level: 'warn' }, crit = { level: 'crit' }, ok = { level: 'ok' };

test("classic marks are today's ! and !!", () => {
  assert.deepEqual(marksFor(ctx, ok), { lead: '', tail: '', close: '', room: 3 });
  assert.deepEqual(marksFor(ctx, warn), { lead: '', tail: fg(tone(ctx, 'warn'), '!'), close: '', room: 3 });
  assert.deepEqual(marksFor(ctx, crit), { lead: '', tail: fg(tone(ctx, 'crit'), '!!'), close: '', room: 3 });
});

test('classic marks sit after a space, glued, or after a word that brings its own space', () => {
  const tail = (c, item, where) => marksFor(c, item, { where }).tail;
  assert.equal(tail(ctx, crit, 'spaced'), ' ' + fg(tone(ctx, 'crit'), '!!'));
  assert.equal(tail(squeezed, crit, 'spaced'), fg(tone(ctx, 'crit'), '!!'), 'squeezed words glue it');
  assert.equal(tail(ctx, ok, 'spaced'), '', 'nothing to say, no space');
  assert.equal(tail(ctx, crit, 'glued'), fg(tone(ctx, 'crit'), '!!'));
  assert.equal(tail(ctx, crit, 'afterWord'), fg(tone(ctx, 'crit'), '!!'));
  assert.equal(marksFor(ctx, crit).tail, tail(ctx, crit, 'glued'), 'glued is the default');
});

test('plain marks carry no colour, for a capsule that has its own ink', () => {
  assert.deepEqual(marksFor(ctx, warn, { plain: true }), { lead: '', tail: '!', close: '', room: 3 });
  assert.equal(marksFor(ctx, crit, { plain: true, where: 'spaced' }).tail, ' !!');
});

test('an unknown marks setting draws classic', () => {
  const odd = { ...ctx, settings: { ...ctx.settings, marks: 'nope' } };
  assert.deepEqual(marksFor(odd, crit), marksFor(ctx, crit));
});

test('MARK_PARTS match the classic tails, as regex source', () => {
  assert.deepEqual(MARK_PARTS.leads, []);
  const tails = new RegExp('^(?:' + MARK_PARTS.tails.join('|') + ')$');
  for (const t of ['!', '!!']) assert.match(t, tails);
  assert.doesNotMatch('!!!', tails);
});
