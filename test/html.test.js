import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ansiToHtml } from '../plugin/src/render/html.js';
import { render } from '../plugin/src/render/index.js';
import { DEFAULTS, SHOW_IDS, LOOKS } from '../plugin/src/schema.js';
import { SAMPLES } from '../plugin/src/samples.js';

// The visible text: what sits between the tags.
const text = (html) => [...html.matchAll(/>([^<]*)</g)].map((m) => m[1]).join('');
// Block cells, the pace tick and the round ends: the customizer draws these itself, never with the browser's font.
const DRAWN = /[▀-▏│]/;

test('html: every look draws with no escape code left and every battery glyph as a cell', () => {
  for (const l of LOOKS) for (const theme of ['dark', 'light']) for (const colors of [l.set.colors, 'terminal']) {
    const st = { ...DEFAULTS, show: [...SHOW_IDS], badges: [], ...l.set, colors };
    const t = render(SAMPLES.busy, st, { columns: 400, theme, ends: 'round', colorDepth: 'truecolor' }).text;
    const html = ansiToHtml(t, '#cccccc');
    const seen = text(html);
    assert.doesNotMatch(seen, /\x1b/, `${l.id} ${theme} ${colors}`);
    assert.doesNotMatch(seen, DRAWN, `${l.id} ${theme} ${colors}`);
    assert.equal((html.match(/class="ln"/g) ?? []).length, t.split('\n').length);
  }
});

test('html: the top half block is drawn as a top-half cell', () => {
  const html = ansiToHtml('\x1b[38;2;255;0;0m\u2580', '#cccccc');
  assert.match(html, /<span class="cell" style="background:linear-gradient\(180deg,rgb\(255,0,0\) 50%,transparent 50%\)"><\/span>/);
  assert.doesNotMatch(text(html), /\u2580/);
});

test('html: words are escaped, and the 16 colours, bold and a reset carry over', () => {
  const html = ansiToHtml('\x1b[1;31m<a&b>\x1b[0m"x"', '#eeeeee');
  assert.equal(html, '<div class="ln"><span style="color:#cd3131;font-weight:700">&lt;a&amp;b&gt;</span><span style="color:#eeeeee">&quot;x&quot;</span></div>');
  assert.match(ansiToHtml('\x1b[38;2;1;2;3;48;2;4;5;6mz', '#fff'), /color:rgb\(1,2,3\);background:rgb\(4,5,6\)/);
});

test('html: 256-colour SGR codes map 0..15, 6x6x6 cube, and grey ramp, and truncated codes are ignored', () => {
  assert.match(ansiToHtml('\x1b[38;5;1ma', '#fff'), /color:#cd3131/);
  assert.match(ansiToHtml('\x1b[48;5;15ma', '#fff'), /background:#ffffff/);
  assert.match(ansiToHtml('\x1b[38;5;196;48;5;21ma', '#fff'), /color:rgb\(255,0,0\);background:rgb\(0,0,255\)/);
  assert.match(ansiToHtml('\x1b[38;5;232;48;5;255ma', '#fff'), /color:rgb\(8,8,8\);background:rgb\(238,238,238\)/);
  assert.match(ansiToHtml('\x1b[38;5;999ma', '#fff'), /color:rgb\(238,238,238\)/);
  // Truncated 256-colour and truecolor sequences must not emit undefined or corrupt styles.
  for (const bad of ['\x1b[38;5mx', '\x1b[38;5;mx', '\x1b[48;5mx', '\x1b[38;2;10mx', '\x1b[38;2;10;20;mx', '\x1b[48;2;1;2mx']) {
    const html = ansiToHtml(bad, '#cccccc');
    assert.ok(!html.includes('undefined') && !html.includes('NaN'), `${JSON.stringify(bad)} -> ${html}`);
    assert.equal(html, '<div class="ln"><span style="color:#cccccc">x</span></div>');
  }
});

test('SEC-06 & FUZZ-06: ansiToHtml defaults and validates termFg, strips non-SGR escapes, and clamps huge 256 indices', () => {
  assert.equal(ansiToHtml('hi'), '<div class="ln"><span style="color:currentColor">hi</span></div>');
  assert.equal(ansiToHtml('hi', 'red;background:url(x)'), '<div class="ln"><span style="color:currentColor">hi</span></div>');
  assert.equal(ansiToHtml('hi', '" onclick="alert(1)'), '<div class="ln"><span style="color:currentColor">hi</span></div>');
  assert.equal(ansiToHtml('hi', 'rgb(10, 20, 30)'), '<div class="ln"><span style="color:rgb(10, 20, 30)">hi</span></div>');
  assert.equal(ansiToHtml('a\x1b]0;title\x07b\x1b[2Jc\x1bP1$q\x1b\\d\x9b31me\u202ef', '#cccccc'), '<div class="ln"><span style="color:#cccccc">abcdef</span></div>');
  assert.match(ansiToHtml('\x1b[38;5;3000000000ma', '#fff'), /color:rgb\(238,238,238\)/);
});
