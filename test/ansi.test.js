import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fg, bg, bold, dim, strip, vis, cut, contrast, inkOn, readable, to256, to16, toTmux, NON_SGR } from '../plugin/src/render/ansi.js';
import { render } from '../plugin/src/render/index.js';
import { makeCtx } from '../plugin/src/render/palette.js';
import { batteryPct } from '../plugin/src/render/pieces.js';
import { SAMPLES } from '../plugin/src/samples.js';
import { DEFAULTS } from '../plugin/src/schema.js';

test('strip removes escapes', () => assert.equal(strip(fg('#ff0000', 'hi')), 'hi'));
test('vis ignores escapes', () => assert.equal(vis(fg('#ff0000', 'abc')), 3));
test('vis counts emoji as 2 columns', () => {
  assert.equal(vis('🧠 x'), 4);
  assert.equal(vis('⚠️'), 2);
});
test('cut keeps escapes and resets', () => {
  const s = cut(fg('#fff', 'abcdef'), 3);
  assert.equal(strip(s), 'abc');
  assert.ok(s.endsWith('\x1b[0m'));
});
test('cut never exceeds n columns with wide characters', () => assert.equal(strip(cut('a🧠b', 2)), 'a'));
test('contrast and inkOn', () => {
  assert.equal(Math.round(contrast('#000000', '#ffffff')), 21);
  assert.equal(inkOn('#7fd8a0'), '#141312');
  assert.equal(inkOn('#1d8a4e'), '#ffffff');
});
test('to256 maps truecolor to xterm-256', () => {
  assert.equal(to256('\x1b[38;2;255;0;0mx'), '\x1b[38;5;196mx');
  const g = Number(/48;5;(\d+)m/.exec(to256('\x1b[48;2;24;24;24mx'))[1]);
  assert.ok(g >= 232 && g <= 255);
});
// Final review (1.4.1): to256 finds the nearest without searching all 240 colours each time (a refresh draws ~160).
// It must pick what the search picks, ties included, on words and fills, with and without a background.
test('to256 picks what searching all 240 colours picks', () => {
  const L = [0, 95, 135, 175, 215, 255];
  const lumOf = (rgb) => { const [r, g, b] = rgb.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const all = Array.from({ length: 240 }, (_, i) => {
    const v = i < 216 ? [L[Math.floor(i / 36)], L[Math.floor(i / 6) % 6], L[i % 6]] : Array(3).fill(8 + (i - 216) * 10);
    return { n: 16 + i, v, y: lumOf(v) };
  });
  const search = (rgb, away) => {
    const y = lumOf(rgb);
    let best = 16, d0 = Infinity;
    for (const c of all) {
      const d = (c.v[0] - rgb[0]) ** 2 + (c.v[1] - rgb[1]) ** 2 + (c.v[2] - rgb[2]) ** 2;
      if (d < d0 && away * (c.y - y) >= 0) { d0 = d; best = c.n; }
    }
    return best;
  };
  // Every 51st value, the halfway points between cube levels, and greys halfway between two greys.
  const vals = [...Array.from({ length: 6 }, (_, i) => i * 51), 13, 23, 47, 48, 114, 115, 116, 123, 154, 155, 156, 194, 195, 196, 233, 235, 236];
  const wrong = [];
  for (const [bg, bgRgb] of [[undefined], ['#1e1e1e', [30, 30, 30]], ['#fafafa', [250, 250, 250]]]) {
    for (const r of vals) for (const g of vals) for (const b of vals) {
      const rgb = [r, g, b], hex = '#' + rgb.map((v) => v.toString(16).padStart(2, '0')).join('');
      const word = bg ? Math.sign(lumOf(rgb) - lumOf(bgRgb)) : 0, fill = bg ? (contrast(hex, '#ffffff') >= 4.5 ? -1 : 1) : 0;
      const got = to256(`\x1b[38;2;${r};${g};${b}m`, bg) + to256(`\x1b[48;2;${r};${g};${b}m`, bg), want = `\x1b[38;5;${search(rgb, word)}m\x1b[48;5;${search(rgb, fill)}m`;
      if (got !== want && wrong.length < 5) wrong.push(`${hex} on ${bg}: ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
    }
  }
  assert.deepEqual(wrong, []);
});
// Re-review (1.4.1): a round end is a word in the battery's casing colour and the battery a fill of it. In 256 colours
// the word moved away from the background and the fill away from its ink, so they met with a seam (237 beside 236).
test('in 256 colours a round end and the battery it closes get the same colour', () => {
  for (const [back, casing] of [['#1e1e1e', '#353535'], ['#fafafa', '#e6e6e6']]) {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(casing.slice(i, i + 2), 16));
    const out = to256(`${fg(casing, '')}\x1b[48;2;${r};${g};${b}m 42% \x1b[49m${fg(casing, '')}`, back);
    const [left, body, right] = [...out.matchAll(/[34]8;5;(\d+)/g)].map((m) => m[1]);
    assert.equal(left, body, `${casing} on ${back}: ${JSON.stringify(out)}`);
    assert.equal(right, body, `${casing} on ${back}: ${JSON.stringify(out)}`);
  }
});
// Re-review (1.4.1): only a round end may map the fill's way. A faint colour of your own that the line also fills with
// moved its words toward their background (#073397 on #181818: 1.63:1 in full colour, 1.14:1 in 256).
test('in 256 colours a word maps by what it sits on, even when the line also fills with its colour', () => {
  for (const [back, c] of [['#ffffff', '#928828'], ['#181818', '#073397']]) {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
    const alone = to256(fg(c, 'abc'), back), withFill = to256(`${fg(c, 'abc')} \x1b[48;2;${r};${g};${b}m 42% \x1b[49m`, back);
    assert.ok(withFill.startsWith(alone), `${c} on ${back}: ${JSON.stringify(withFill)} vs ${JSON.stringify(alone)}`);
  }
});
// Re-review (1.4.1): the cells of a battery are drawn as a colour on its casing, the band behind its number as a fill of
// that colour. Mapping only round ends the fill's way split them: Claude dark, pace, 82% gave cells 65 and band 242.
test('in 256 colours a battery\'s cells and the band behind its number get one colour', () => {
  for (const theme of ['dark', 'light']) for (const ends of ['round', 'plain']) {
    const ctx = makeCtx(SAMPLES.busy, { ...DEFAULTS, battery: 'pace', colors: 'claude' }, { theme, ends });
    const s = batteryPct(ctx, 82, 'ok', 7, 0.6), out = to256(s, ctx.P.bg);
    const full = [...s.matchAll(/\x1b\[[0-9;]*m/g)], mapped = [...out.matchAll(/\x1b\[[0-9;]*m/g)];
    const seen = {}; // rgb -> { fill: Set, ink: Set } of the 256 colours it became
    full.forEach((m, i) => {
      const c = m[0].match(/([34]8);2;(\d+;\d+;\d+)/), n = mapped[i][0].match(/[34]8;5;(\d+)/);
      if (c) ((seen[c[2]] ??= { fill: new Set(), ink: new Set() })[c[1] === '48' ? 'fill' : 'ink']).add(n[1]);
    });
    const fills = Object.entries(seen).filter(([, v]) => v.fill.size);
    assert.ok(fills.length, `${theme}/${ends}: no fill in ${JSON.stringify(s)}`);
    for (const [rgb, v] of fills) assert.deepEqual([...new Set([...v.fill, ...v.ink])], [...v.fill], `${theme}/${ends} ${rgb}: ${JSON.stringify(out)}`);
  }
});
test('strip removes every escape sequence and control char but keeps newlines', () => {
  assert.equal(strip('\x1b]0;x\x07hi'), 'hi');
  assert.equal(strip('\x1b]0;x\x1b\\hi'), 'hi');
  assert.equal(strip('a\x1b[2Jb\x1b[31mc\x1b[0m'), 'abc');
  assert.equal(strip('a\x07b\x7fc\x00'), 'abc');
  assert.equal(strip('a\x1bMb'), 'ab');
  assert.equal(strip('a\nb'), 'a\nb');
});

test('CJK characters count as 2 columns', () => {
  assert.equal(vis('日本語'), 6);
  assert.equal(vis('한글'), 4);
  assert.equal(vis('ａ'), 2);
  assert.equal(vis('abc'), 3);
});

test('vis: ♥ and ▪ draw one column (text presentation)', () => {
  assert.equal(vis('♥▪'), 2);
});

test('strip removes bidi overrides and zero-width marks but keeps joiners for emoji', () => {
  assert.equal(strip('a\u202eb\u200bc\u200e\u200f\u202a\u2066\u2069\u2028\u2029\ufeffd'), 'abcd');
  assert.equal(strip('\u{1F468}\u200d\u{1F469}\u200c'), '\u{1F468}\u200d\u{1F469}\u200c');
});

test('strip removes the other invisible marks too: Arabic letter mark, word joiners, soft hyphen, tag characters', () => {
  assert.equal(strip('a؜b⁠c⁤d­e᠎f￹g\u{e0041}\u{e007f}h'), 'abcdefgh');
});

// A badge can colour itself with one combined code (bold and red together), which kept its 24-bit colour (1.4.0).
test('to256 rewrites 24-bit colour wherever it sits in the code, and leaves 256-colour codes alone', () => {
  assert.equal(to256('\x1b[1;38;2;255;0;0;48;2;0;0;255m'), '\x1b[1;38;5;196;48;5;21m');
  assert.equal(to256('\x1b[38;5;38;1m'), '\x1b[38;5;38;1m');
});

// Terminals draw these two columns wide; counting them as one let a line overrun its width (1.4.0).
test('the less common wide characters count as 2 columns too', () => {
  for (const ch of ['\u2329', '\ufe10', '\ufe50', '\ua960', '\u{16fe0}', '\u{17000}', '\u{18b00}', '\u{1b000}', '\u{1f200}', '\u{1f260}']) {
    assert.equal(vis(ch), 2, ch.codePointAt(0).toString(16));
  }
});

// colors=terminal: juice's own colours become the terminal's 16, so a palette you remapped shows through.
test('to16 names each hue by its terminal colour: bright on a dark terminal, plain on a light one', () => {
  for (const [hex, dark, plain] of [['#7fd8a0', 92, 32], ['#f3c467', 93, 33], ['#ff9e64', 93, 33], ['#ff7f86', 91, 31], ['#88c0d0', 96, 36], ['#60a5fa', 94, 34], ['#a78bfa', 95, 35]]) {
    const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(';');
    assert.equal(to16(`\x1b[38;2;${rgb}mx`, true), `\x1b[${dark};49mx`, hex);
    assert.equal(to16(`\x1b[38;2;${rgb}mx`, false), `\x1b[${plain};49mx`, hex);
  }
});

test('to16 gives a grey the grey of its lightness, never the one that is usually the background', () => {
  const grey = (v, dark) => to16(`\x1b[38;2;${v};${v};${v}mx`, dark);
  assert.deepEqual([0x18, 0x7a, 0xcc, 0xff].map((v) => grey(v, true)), ['\x1b[90;49mx', '\x1b[90;49mx', '\x1b[37;49mx', '\x1b[97;49mx']);
  assert.deepEqual([0x18, 0x7a, 0xcc, 0xff].map((v) => grey(v, false)), ['\x1b[30;49mx', '\x1b[90;49mx', '\x1b[37;49mx', '\x1b[37;49mx']);
});

test('to16 puts black or white words on a fill, but a battery cell keeps its colour', () => {
  assert.equal(to16('\x1b[48;2;255;255;0m 5% \x1b[0m', true), '\x1b[30;103m 5% \x1b[0;39;49m');
  assert.equal(to16('\x1b[38;2;255;255;0;48;2;40;40;40m█', true), '\x1b[93;100m█');
});

test('to16 keeps other codes and the 16 colours a badge sends, and maps its 256 colours', () => {
  assert.equal(to16('\x1b[1;31mx\x1b[22;39m', true), '\x1b[1;31;49mx\x1b[22;39;49m');
  assert.equal(to16('\x1b[38;5;196mx\x1b[38;5;9mx', false), '\x1b[31;49mx\x1b[91;49mx');
});

test('colors=terminal draws with no 24-bit or 256-colour codes', () => {
  for (const colorDepth of ['truecolor', '256']) for (const layout of ['bar', 'pills']) {
    const out = render(SAMPLES.busy, { ...DEFAULTS, layout, colors: 'terminal' }, { columns: 200, theme: 'dark', ends: 'round', colorDepth }).text;
    assert.ok(/\x1b\[[0-9;]*m/.test(out) && !/\x1b\[[0-9;]*[34]8;[25];/.test(out), `${colorDepth} ${layout}`);
  }
});

test('to16 on a light terminal: black words on plain green and yellow fills, white on red; a second pass changes nothing', () => {
  assert.equal(to16('\x1b[48;2;0;160;0mx', false), '\x1b[30;42mx');
  assert.equal(to16('\x1b[48;2;160;160;0mx', false), '\x1b[30;43mx');
  assert.equal(to16('\x1b[48;2;160;0;0mx', false), '\x1b[97;41mx');
  const once = render(SAMPLES.busy, { ...DEFAULTS, layout: 'pills', colors: 'terminal' }, { columns: 200, theme: 'light', ends: 'round', colorDepth: 'truecolor' }).text;
  assert.equal(to16(once, false), once);
});

test('vis handles combining marks, ZWJ emoji, skin tones, flags, and keycaps without overcounting', () => {
  assert.equal(vis('e\u0301'), 1);
  assert.equal(vis('e\u0301\u0327'), 1);
  assert.equal(vis('👨‍👩‍👧‍👦'), 2);
  assert.equal(vis('👩‍💻'), 2);
  assert.equal(vis('🏳️‍🌈'), 2);
  assert.equal(vis('🏃‍♀️'), 2);
  assert.equal(vis('👍🏽'), 2);
  assert.equal(vis('1️⃣'), 2);
  assert.equal(vis('1\u20e3'), 2);
  assert.equal(vis('#️⃣'), 2);
  assert.equal(vis('🇺🇸'), 2);
  assert.equal(vis('각'), 2);
  assert.equal(vis('♥️'), 2);
  assert.equal(vis('▪️'), 2);
  assert.equal(vis('♥♡▪'), 3);
  assert.equal(vis('\ufe0f\u200d\u0301'), 0);
});

test('cut strips non-SGR escapes and lone trailing ESC instead of half-cutting or corrupting reset', () => {
  assert.equal(cut('abc\x1b', 5), 'abc\x1b[0m');
  assert.equal(cut('ab\x1b[31', 5), 'ab\x1b[0m');
  assert.equal(cut('ab\x1b]0;title\x07cd', 3), 'abc\x1b[0m');
  assert.equal(cut('ab\x1b]8;;https://x\x1b\\cd', 3), 'abc\x1b[0m');
  assert.equal(cut('a\x1b[2Jb\x1b[31mc\x1b[0m', 2), 'ab\x1b[31m\x1b[0m');
  assert.equal(cut('a\x1b[31mb\x1b]0;hi\x07c\x1b[0m', 10), 'a\x1b[31mbc\x1b[0m\x1b[0m');
});

test('to256 skips malformed truncated 256-colour codes and clamps indices to 0..255', () => {
  assert.equal(to256('\x1b[38;5mx'), 'x');
  assert.equal(to256('\x1b[38;5;mx'), 'x');
  assert.equal(to256('\x1b[48;5mx'), 'x');
  assert.equal(to256('\x1b[1;38;5mx'), '\x1b[1mx');
  assert.equal(to256('\x1b[38;5;999mx'), '\x1b[38;5;255mx');
  assert.equal(to256('\x1b[48;5;0mx'), '\x1b[48;5;0mx');
  assert.equal(to256('\x1b[mx'), '\x1b[mx');
});

test('SEC-04: strip, NON_SGR and cut remove DCS/SOS/PM/APC, 8-bit C1 sequences, ST \\x9c, and U+2060-U+206F', () => {
  assert.equal(strip('a\x1bP1$q\x1b\\b\x1bXsos\x1b\\c\x1b^pm\x1b\\d\x1b_apc\x1b\\e'), 'abcde');
  assert.equal(strip('a\x1b]0;title\x9cb'), 'ab');
  assert.equal(strip('a\x9b31mb\x9d0;title\x9cc\x90dcs\x9cd\x98sos\x9ce\x9epm\x9cf\x9fapc\x9cg'), 'abcdefg');
  assert.equal(strip('a\u2065b\u206ac\u206fd'), 'abcd');
  assert.equal(cut('a\x9b31mb\u202ec\x1bP1$q\x1b\\d', 10), 'abcd\x1b[0m');
  assert.equal('a\x1b[31mb\x1b_G=1\x1b\\c'.replace(NON_SGR, (m, bad) => (bad ? '' : m)), 'a\x1b[31mbc');
});

test('RENDER-05 & FUZZ-02: vis uses Emoji_Presentation, respects VS15/VS16, and vis(cut(s, n)) <= n across SGR boundaries', () => {
  assert.equal(vis('\u2600'), 1); // sun bare (text presentation)
  assert.equal(vis('\u2600\ufe0f'), 2); // sun + VS16
  assert.equal(vis('\u26a0'), 1); // warning bare
  assert.equal(vis('\u26a0\ufe0f'), 2); // warning + VS16
  assert.equal(vis('\u{1F600}\ufe0e'), 1); // Emoji_Presentation + VS15 -> 1
  assert.equal(vis('\u26a1\ufe0e'), 1); // lightning + VS15 -> 1
  assert.equal(vis('日\ufe0e'), 2); // CJK + VS15 stays 2
  assert.equal(vis('a\ufe0f'), 1); // ASCII + VS16 never widens
  assert.equal(vis(' \ufe0f'), 1); // space + VS16 never widens
  for (const s of ['a\x1b[31m\ufe0fb', ' \x1b[31m\ufe0fb', '♥\x1b[31m\ufe0fb', '1\x1b[31m\u20e3b', '\u{1F1FA}\x1b[31m\u{1F1F8}b']) {
    for (let n = 0; n <= 4; n++) {
      const out = cut(s, n);
      assert.ok(vis(out) <= n, `cut(${JSON.stringify(s)}, ${n}) -> ${JSON.stringify(out)} had vis ${vis(out)}`);
    }
  }
});

test('RENDER-03: to256 aligns fill polarity with readable() for mid-luminance pace fills', () => {
  const L = [0, 95, 135, 175, 215, 255];
  const xhex = (n) => '#' + (n >= 232 ? Array(3).fill(8 + (n - 232) * 10) : [L[Math.floor((n - 16) / 36)], L[Math.floor((n - 16) / 6) % 6], L[(n - 16) % 6]]).map((v) => v.toString(16).padStart(2, '0')).join('');
  for (const fillHex of ['#5a8166', '#927352', '#917433', '#677d7f']) {
    const inkHex = readable(inkOn(fillHex), fillHex);
    const out = to256(bg(fillHex, fg(inkHex, '42%')), '#181818');
    const qFill = xhex(Number(/48;5;(\d+)/.exec(out)[1]));
    const qInk = xhex(Number(/38;5;(\d+)/.exec(out)[1]));
    assert.ok(contrast(qInk, qFill) >= 4.5, `${fillHex}: ${qInk} on ${qFill} = ${contrast(qInk, qFill).toFixed(2)}:1`);
  }
});

test('FUZZ-05: to256 and to16 handle leading-zero SGR params and truncated 38;5', () => {
  assert.equal(to256('\x1b[038;02;255;0;0mx'), '\x1b[38;5;196mx');
  assert.equal(to256('\x1b[048;05;196mx'), '\x1b[48;5;196mx');
  assert.equal(to16('\x1b[038;02;255;0;0mx', true), '\x1b[91;49mx');
  assert.equal(to16('\x1b[048;05;196mx', false), '\x1b[97;41mx');
  assert.equal(to16('\x1b[38;5mx', true), '\x1b[39;49mx');
});

test('RENDER-01: to16 avoids fg/bg collision on shade glyphs in dark and light themes', () => {
  const darkShade = to16(bg('#3b3936', fg('#4a4743', '░')), true);
  assert.match(darkShade, /\x1b\[30;100m░/, darkShade);
  assert.equal(to16(darkShade, true), darkShade, 'idempotent dark');
  const lightShade = to16(bg('#e2ded7', fg('#d2cdc5', '░')), false);
  assert.match(lightShade, /\x1b\[90;47m░/, lightShade);
  assert.equal(to16(lightShade, false), lightShade, 'idempotent light');
});

test('RENDER-04, FUZZ-07, SEC-05: toTmux tracks dim/nodim, strips non-SGR/controls/newlines, and ignores truncated color runs', () => {
  const d = toTmux(dim('faint') + 'normal');
  assert.match(d, /dim,.*\]faint#\[nodim,/);
  assert.match(toTmux('\x1b[2ma\x1b[0mb'), /dim,.*\]a#\[nodim,/);

  // Truncated 38;2 with RGB byte 1 or 2 must NOT toggle bold or dim.
  const truncRgb = toTmux('\x1b[38;2;1;2mx');
  assert.ok(!truncRgb.includes(',bold]') && !truncRgb.includes('[dim,'), truncRgb);
  assert.ok(truncRgb.includes('fg=default'), truncRgb);

  // Empty params in 38;5 and 38;2 must be ignored.
  assert.ok(toTmux('\x1b[38;5;mx').includes('fg=default'));
  assert.ok(toTmux('\x1b[38;2;;1;2mx').includes('fg=default'));

  // Non-SGR escapes, C0/C1, BiDi, and newlines are stripped cleanly.
  const hostile = toTmux('a\x1b]0;pwn\x07b\x1b[2Jc\x9b31md\u202ee\nf\x00g');
  assert.equal(hostile, 'abcdefg#[default]');

  // Huge color index clamps to 255 without 32-bit overflow.
  assert.match(toTmux('\x1b[38;5;3000000000mx'), /fg=colour255/);
});

test('ANSI-CUT-01: cut never exceeds n across SGR boundaries with skin-tone modifiers or combining+VS16 clusters', () => {
  for (const s of [
    '\u261d\x1b[31m\u{1F3FB}',
    '\u2665\x1b[31m\u{1F3FB}',
    '\u2665\x1b[31m\u0301\ufe0f',
    '\u2665\x1b[31m\u0301\u20e3',
    '\u2665\x1b[31m\u3099',
  ]) {
    assert.ok(vis(cut(s, 1)) <= 1, `overflow for ${JSON.stringify(s)}: vis=${vis(cut(s, 1))}`);
  }
});
