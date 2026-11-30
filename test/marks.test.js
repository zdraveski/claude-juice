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

test('MARK_PARTS match every mark text, as regex source', () => {
  const G = String.fromCharCode, shapes = [G(0x25cb), G(0x25c6), G(0x25b2)];
  const leads = new RegExp('^(?:' + MARK_PARTS.leads.join('|') + ')$');
  for (const t of [...shapes, G(0x258a)]) assert.match(t, leads);
  assert.doesNotMatch('!', leads);
  const tails = new RegExp('^(?:' + MARK_PARTS.tails.join('|') + ')$');
  for (const t of ['!', '!!', '(^_^)', '(-_-;)', '(@_@)']) assert.match(t, tails);
  assert.doesNotMatch('!!!', tails);
  assert.doesNotMatch('(^_^', tails);
});

const withMarks = (marks, fit = {}) => ({ ...ctx, settings: { ...ctx.settings, marks }, fit });
const fable = { id: 'fable', level: 'ok' };

test('faces replace ! and !!', () => {
  const faces = withMarks('faces');
  for (const [item, face, level] of [[ok, '(^_^)', 'ok'], [warn, '(-_-;)', 'warn'], [crit, '(@_@)', 'crit'], [fable, '(^_^)', 'fable']]) {
    assert.deepEqual(marksFor(faces, item, { where: 'glued' }), { lead: '', tail: ' ' + fg(tone(ctx, level), face), close: '', room: 7 }, level);
  }
  assert.notEqual(tone(ctx, 'fable'), tone(ctx, 'ok'), 'Fable fine is violet, not green');
  const tail = (c, item, where) => marksFor(c, item, { where }).tail;
  const red = fg(tone(ctx, 'crit'), '(@_@)');
  assert.equal(tail(faces, crit, 'spaced'), ' ' + red);
  assert.equal(tail(withMarks('faces', { shortWords: true }), crit, 'spaced'), ' ' + red, 'squeezed words still keep the space');
  assert.equal(tail(withMarks('faces', { shortWords: true }), crit, 'glued'), ' ' + red);
  assert.equal(tail(faces, crit, 'afterWord'), red, 'that word already brings its space');
  assert.equal(marksFor(faces, crit, { plain: true, where: 'afterWord' }).tail, '(@_@)', 'plain: no escape codes');
});

test('at tight a fine face goes and an amber or red face stays', () => {
  const tight = withMarks('faces', { tight: true });
  assert.equal(marksFor(tight, ok).tail, '');
  assert.equal(marksFor(tight, fable).tail, '');
  assert.equal(marksFor(tight, warn).tail, ' ' + fg(tone(ctx, 'warn'), '(-_-;)'));
  assert.equal(marksFor(tight, crit).tail, ' ' + fg(tone(ctx, 'crit'), '(@_@)'));
  assert.equal(marksFor(tight, ok).room, 7, 'Panel still pads every row to the same room');
});

test('shapes lead the name', () => {
  const shapes = withMarks('shapes'), G = String.fromCharCode;
  for (const [item, glyph, level] of [[ok, 0x25cb, 'ok'], [warn, 0x25c6, 'warn'], [crit, 0x25b2, 'crit'], [fable, 0x25cb, 'fable']]) {
    assert.deepEqual(marksFor(shapes, item), { lead: fg(tone(ctx, level), G(glyph)) + ' ', tail: '', close: '', room: 1 }, level);
  }
  assert.deepEqual(marksFor(withMarks('shapes', { tight: true }), crit), marksFor(shapes, crit), 'unchanged at tight');
  assert.deepEqual(marksFor(withMarks('shapes', { shortWords: true }), warn), marksFor(shapes, warn), 'unchanged when words are squeezed');
  assert.equal(marksFor(shapes, crit, { plain: true }).lead, G(0x25b2) + ' ', 'plain: no escape codes');
});

test('spine wraps each reading and keeps ! and !!', () => {
  const spine = withMarks('spine'), G = String.fromCharCode, edge = G(0x258a), thin = G(0x258e);
  const closeOf = (c) => fg(c.P.groove, thin);
  assert.deepEqual(marksFor(spine, ok), { lead: fg(tone(ctx, 'ok'), edge), tail: '', close: closeOf(ctx), room: 3 });
  assert.deepEqual(marksFor(spine, warn), { lead: fg(tone(ctx, 'warn'), edge), tail: fg(tone(ctx, 'warn'), '!'), close: closeOf(ctx), room: 3 });
  assert.deepEqual(marksFor(spine, crit, { where: 'spaced' }), { lead: fg(tone(ctx, 'crit'), edge), tail: ' ' + fg(tone(ctx, 'crit'), '!!'), close: closeOf(ctx), room: 3 });
  assert.equal(marksFor(spine, fable).lead, fg(tone(ctx, 'fable'), edge), 'Fable fine edge is violet');
  const tight = marksFor(withMarks('spine', { tight: true }), crit);
  assert.equal(tight.close, '', 'the thin edge goes at tight');
  assert.equal(tight.lead, marksFor(spine, crit).lead, 'the thick edge stays');
  assert.equal(tight.tail, marksFor(spine, crit).tail);
  assert.deepEqual(marksFor(spine, crit, { outside: true }), { lead: fg(tone(ctx, 'crit'), edge), tail: '', close: closeOf(ctx), room: 3 }, 'what a capsule wears outside');
  assert.deepEqual(marksFor(spine, crit, { plain: true }), { lead: '', tail: '!!', close: '', room: 3 }, 'inside a capsule: no edges, no colour');
  assert.deepEqual(marksFor(withMarks('shapes'), crit, { outside: true }), { lead: '', tail: '', close: '', room: 3 }, 'a shape stays inside the capsule');
});
