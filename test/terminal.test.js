import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { paths } from '../plugin/src/paths.js';
import { DEFAULTS, applySet } from '../plugin/src/schema.js';
import { detectTerminal, readClaudeTheme } from '../plugin/src/terminal.js';
import { remember, recall } from '../plugin/src/lastseen.js';
import { NOW, at, cleanEnv } from './helpers.js';

// The release checklist runs this test card in every terminal, so it must at least start.
test('the terminal test card runs', () => {
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/terminal-check.js', import.meta.url))], { encoding: 'utf8', env: cleanEnv(mkdtempSync(join(tmpdir(), 'juice-'))) });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /juice would pick here on its own: ends/);
});

const det = (env = {}, settings = DEFAULTS, claudeTheme = null) => detectTerminal({ env, settings, claudeTheme: () => claudeTheme });
const tmpPaths = () => paths({ CLAUDE_CONFIG_DIR: mkdtempSync(join(tmpdir(), 'juice-')) });

test('detects everything from env', () => {
  assert.deepEqual(det({ COLUMNS: '80', TERM_PROGRAM: 'vscode', COLORTERM: 'truecolor' }, DEFAULTS, 'dark'),
    { columns: 76, theme: 'dark', ends: 'round', inTmux: false, colorDepth: 'truecolor' }, "four columns stay free for Claude Code's indent");
});
test('columns fallback', () => {
  assert.equal(det({}).columns, 116);
  assert.equal(det({ COLUMNS: 'abc' }).columns, 116);
  assert.equal(det({ COLUMNS: '0' }).columns, 116);
  assert.equal(det({ COLUMNS: '10' }).columns, 6, 'a tiny window still gets a line that fits');
  assert.equal(det({ COLUMNS: '3' }).columns, 1);
});
test('theme', () => {
  assert.equal(det({}, DEFAULTS, 'light-daltonized').theme, 'light');
  assert.equal(det({}, DEFAULTS, 'auto').theme, 'dark');
  assert.equal(det({ COLORFGBG: '0;15' }, DEFAULTS, 'auto').theme, 'light', "Claude's auto theme follows a light terminal");
  assert.equal(det({ COLORFGBG: '0;default;7' }, DEFAULTS, null).theme, 'light');
  assert.equal(det({ COLORFGBG: '15;0' }, DEFAULTS, 'auto').theme, 'dark');
  assert.equal(det({ COLORFGBG: '0;15' }, DEFAULTS, 'dark').theme, 'dark', 'an explicit Claude theme wins');
  assert.equal(det({}, { ...DEFAULTS, terminal: 'light' }, 'dark').theme, 'light');
});
test('ends', () => {
  assert.equal(det({ TERM_PROGRAM: 'iTerm.app' }).ends, 'plain');
  assert.equal(det({ TERM_PROGRAM: 'iTerm.app' }, { ...DEFAULTS, ends: 'round' }).ends, 'round');
});
test('colour depth', () => {
  assert.equal(det({}).colorDepth, '256');
  assert.equal(det({ COLORTERM: '24bit' }).colorDepth, 'truecolor');
  assert.equal(det({ WT_SESSION: 'a1b2' }).colorDepth, 'truecolor');
  assert.equal(det({ NO_COLOR: '1', COLORTERM: 'truecolor' }).colorDepth, 'none');
  assert.equal(det({ NO_COLOR: '' }).colorDepth, '256', 'an empty NO_COLOR does not count');
});
test('the truecolor setting overrides what the terminal announces, but never NO_COLOR', () => {
  assert.equal(det({}, { ...DEFAULTS, truecolor: 'on' }).colorDepth, 'truecolor', 'ssh dropped COLORTERM');
  assert.equal(det({ WT_SESSION: 'a1b2' }, { ...DEFAULTS, truecolor: 'off' }).colorDepth, '256');
  assert.equal(det({ NO_COLOR: '1' }, { ...DEFAULTS, truecolor: 'on' }).colorDepth, 'none');
  assert.equal(det({ COLORTERM: 'truecolor' }, DEFAULTS).colorDepth, 'truecolor');
  assert.equal(applySet(DEFAULTS, ['TrueColor=ON']).settings.truecolor, 'on');
  assert.match(applySet(DEFAULTS, ['truecolor=yes']).warnings.join(), /Use one of: auto, on, off/);
});
test('readClaudeTheme', () => {
  const d = mkdtempSync(join(tmpdir(), 'juice-'));
  assert.equal(readClaudeTheme(join(d, 'nope.json')), null);
  writeFileSync(join(d, 'bad.json'), '{x');
  assert.equal(readClaudeTheme(join(d, 'bad.json')), null);
  writeFileSync(join(d, 'ok.json'), '{"theme":"light"}');
  assert.equal(readClaudeTheme(join(d, 'ok.json')), 'light');
});

// Resets in the future of NOW: a reading from a window that has already ended never replaces anything.
const R5 = Math.floor(NOW / 1000) + 18000, R7 = R5 + 86400;
const busy = { rate_limits: { five_hour: { used_percentage: 47, resets_at: R5 }, seven_day: { used_percentage: 12, resets_at: R7 } } };
test('remember then recall; payg leaves file alone', () => {
  const p = tmpPaths();
  assert.equal(recall(p), null);
  remember(busy, p, NOW);
  const r = recall(p);
  assert.deepEqual([r.session.saved, r.week.saved, r.subscriberSeenAt], [{ used: 47, resetsAt: R5 }, { used: 12, resetsAt: R7 }, NOW.getTime()]);
  remember({}, p, at(60));
  remember({ rate_limits: {} }, p, at(60));
  assert.deepEqual(recall(p), r);
});
test('unchanged values within the hour do not rewrite; later they refresh the stamp', () => {
  const p = tmpPaths();
  remember(busy, p, NOW);
  const file = join(p.cacheDir, 'lastseen.json');
  const m = statSync(file).mtimeMs;
  remember(busy, p, at(600));
  assert.equal(statSync(file).mtimeMs, m);
  assert.equal(recall(p).subscriberSeenAt, NOW.getTime());
  remember(busy, p, at(3700));
  assert.equal(recall(p).subscriberSeenAt, at(3700).getTime());
  remember({ rate_limits: { five_hour: { used_percentage: 50, resets_at: R5 } } }, p, at(3800));
  assert.equal(recall(p).session.saved.used, 50);
});
test('an idle window repeating old numbers never overwrites newer ones; real news does, even when lower', () => {
  const p = tmpPaths();
  const reading = (session_id, used, resets_at) => ({ session_id, rate_limits: { five_hour: { used_percentage: used, resets_at } } });
  remember(reading('idle', 20, R5), p, NOW); // the idle session's last reply
  remember(reading('busy', 60, R5), p, at(30)); // the busy session's newer reply
  remember(reading('idle', 20, R5), p, at(60)); // the idle session redraws its old numbers
  assert.equal(recall(p).session.saved.used, 60);
  remember(reading('busy', 19, R5), p, at(90)); // plan upgraded mid-window: lower, but real news
  assert.equal(recall(p).session.saved.used, 19);
  remember(reading('idle', 95, R5 + 1), p, at(100)); // the idle session gets a reply too: its new numbers are news
  assert.equal(recall(p).session.saved.used, 95);
  remember(reading('busy', 5, R5 + 18000), p, at(120)); // the window reset
  assert.deepEqual(recall(p).session.saved, { used: 5, resetsAt: R5 + 18000 });
});

test('a session seen for the first time (after /clear, or an upgrade) cannot lower the saved reading', () => {
  const p = tmpPaths();
  const reading = (session_id, used, resets_at) => ({ session_id, rate_limits: { five_hour: { used_percentage: used, resets_at } } });
  remember(reading('a', 40, R5), p, NOW);
  remember(reading('a', 60, R5), p, at(10));
  remember(reading('a-cleared', 40, R5), p, at(20)); // same process, new session id, its old numbers
  assert.equal(recall(p).session.saved.used, 60);
  remember(reading('new-chat', 70, R5), p, at(30)); // a new chat's first reply is higher: it counts
  assert.equal(recall(p).session.saved.used, 70);
});

test('a new session is recorded the first time, so its next reply counts even when lower', () => {
  const p = tmpPaths();
  const reading = (session_id, used) => ({ session_id, rate_limits: { five_hour: { used_percentage: used, resets_at: R5 } } });
  remember(reading('A', 81), p, NOW);
  remember(reading('B', 10), p, at(60)); // first sighting: lower, so ignored, but B is now known
  assert.equal(recall(p).session.saved.used, 81);
  remember(reading('B', 12), p, at(120)); // B's next reply is real news
  assert.equal(recall(p).session.saved.used, 12);
});

test('after an account switch, the idle window of the old account cannot bring its numbers back', () => {
  const p = tmpPaths();
  const reading = (session_id, used, resets_at) => ({ session_id, rate_limits: { five_hour: { used_percentage: used, resets_at } } });
  remember(reading('s1', 40, R5 + 7200), p, NOW); // account A
  remember(reading('s2', 40, R5 + 7200), p, at(5)); // account A, another window
  remember(reading('s1', 10, R5), p, at(10)); // s1 switched to account B and replied
  remember(reading('s2', 40, R5 + 7200), p, at(15)); // s2 still repeats A: its window is later, but B's is running
  assert.deepEqual(recall(p).session.saved, { used: 10, resetsAt: R5 });
});

test('a reading from a window that has already ended never replaces the current one', () => {
  const p = tmpPaths();
  const reading = (session_id, used, resets_at) => ({ session_id, rate_limits: { five_hour: { used_percentage: used, resets_at } } });
  remember(reading('a', 5, R5), p, NOW);
  remember(reading('old', 90, Math.floor(NOW / 1000) - 60), p, at(5));
  assert.equal(recall(p).session.saved.used, 5);
});

test('lastseen.json remembers only the 20 most recent chats, so it never grows without end', () => {
  const p = tmpPaths();
  for (let i = 1; i <= 25; i++) {
    remember({ session_id: `s${i}`, rate_limits: { five_hour: { used_percentage: i, resets_at: R5 } } }, p, at(i));
  }
  const file = JSON.parse(readFileSync(join(p.cacheDir, 'lastseen.json'), 'utf8'));
  assert.deepEqual(Object.keys(file.sessions), Array.from({ length: 20 }, (_, i) => `s${i + 6}`));
  assert.deepEqual(recall(p).session.sent.map((r) => r.used), Array.from({ length: 20 }, (_, i) => i + 6));
});

test('recall gives each chat\'s last-sent readings per battery, and skips a damaged entry', () => {
  const p = tmpPaths();
  remember({ session_id: 'a', ...busy }, p, NOW);
  remember({ session_id: 'b', rate_limits: { seven_day: { used_percentage: 30, resets_at: R7 } } }, p, at(5));
  const file = join(p.cacheDir, 'lastseen.json');
  const rec = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...rec, sessions: { ...rec.sessions, broken: '{x' } }));
  const r = recall(p);
  assert.deepEqual(r.session.sent, [{ used: 47, resetsAt: R5 }, null]);
  assert.deepEqual(r.week.sent, [{ used: 12, resetsAt: R7 }, { used: 30, resetsAt: R7 }]);
});

test('remember returns what it saved, so the refresh that saw it already uses it', () => {
  const p = tmpPaths();
  assert.equal(remember(busy, p, NOW).session.saved.used, 47);
  assert.equal(remember({}, p, at(5)).session.saved.used, 47, 'nothing new: the saved record');
});

test('a stamp from the future is rewritten, not kept', () => {
  const p = tmpPaths();
  remember(busy, p, at(7200)); // clock 2 hours ahead
  remember(busy, p, at(60)); // clock corrected
  assert.equal(recall(p).subscriberSeenAt, at(60).getTime());
});

test('reset times sent in milliseconds count like seconds, so a window that ended still ends', () => {
  const p = tmpPaths();
  const reading = (session_id, used, resets_at) => ({ session_id, rate_limits: { five_hour: { used_percentage: used, resets_at } } });
  remember(reading('a', 80, NOW.getTime() + 60000), p, NOW); // this window ends a minute from now
  remember(reading('b', 5, NOW.getTime() + 18000000), p, at(120)); // a new chat, once it has ended
  assert.equal(recall(p).session.saved.used, 5);
});

test('remember never throws; recall of corrupt file is null', () => {
  const p = tmpPaths();
  writeFileSync(join(p.config, 'juice-cache'), 'a file where the dir should be');
  assert.doesNotThrow(() => remember(busy, p, NOW));
  const q = tmpPaths();
  remember(busy, q, NOW);
  writeFileSync(join(q.cacheDir, 'lastseen.json'), '[1]');
  assert.equal(recall(q), null);
  assert.equal(recall({ cacheDir: '/nonexistent/x' }), null);
});

test('COLUMNS is a whole positive number or it is ignored', () => {
  assert.equal(det({ COLUMNS: '1e9' }).columns, 1e9 - 4, 'not read as 1');
  assert.equal(det({ COLUMNS: '80px' }).columns, 116);
  assert.equal(det({ COLUMNS: '80.5' }).columns, 116);
  assert.equal(det({ COLUMNS: ' 90 ' }).columns, 86);
});

test('with no colour the rounded ends become plain ones, so no bare cap glyphs print', () => {
  assert.equal(det({ TERM_PROGRAM: 'vscode', NO_COLOR: '1' }).ends, 'plain');
  assert.equal(det({ TERM_PROGRAM: 'vscode' }).ends, 'round');
});

test('Claude Code settings are read only when the theme needs them', () => {
  const boom = () => { throw new Error('read'); };
  for (const terminal of ['dark', 'light']) detectTerminal({ env: {}, settings: { ...DEFAULTS, terminal }, claudeTheme: boom });
  assert.equal(detectTerminal({ env: {}, settings: { ...DEFAULTS, terminal: 'auto' }, claudeTheme: () => 'light' }).theme, 'light');
});

test('L20: TERM=dumb disables colour and rounded ends; COLORFGBG trims whitespace and trailing semicolons', () => {
  assert.equal(det({ TERM: 'dumb', COLORTERM: 'truecolor' }, { ...DEFAULTS, truecolor: 'on' }).colorDepth, 'none');
  assert.equal(det({ TERM: 'dumb', TERM_PROGRAM: 'vscode' }).ends, 'plain');
  assert.equal(det({ COLORFGBG: '0;15 ' }, DEFAULTS, 'auto').theme, 'light');
  assert.equal(det({ COLORFGBG: '0;15;' }, DEFAULTS, 'auto').theme, 'light');
  assert.equal(det({ COLORFGBG: '0;7 ; ' }, DEFAULTS, null).theme, 'light');
});

test('H4 & M3 & L6 & M6: lastseen rejects resets_at<=0, clears stale agy bucket on null reset, rejects expired, protects against idle window, throttles reset_in_seconds jitter', () => {
  // H4: limit() requires resets_at > 0
  const p0 = tmpPaths();
  remember({ rate_limits: { five_hour: { used_percentage: 40, resets_at: 0 } } }, p0, NOW);
  assert.equal(recall(p0), null);
  remember({ rate_limits: { five_hour: { used_percentage: 40, resets_at: -5 } } }, p0, NOW);
  assert.equal(recall(p0), null);

  // M6: p.host='antigravity' routes to updateAgy even without stdin.product
  const agyDir = mkdtempSync(join(tmpdir(), 'juice-agy-ls-'));
  const p = paths({ AGY_CONFIG_DIR: agyDir });
  const futureIso = new Date(NOW.getTime() + 7200e3).toISOString();
  const pastIso = new Date(NOW.getTime() - 60e3).toISOString();
  const agy = (session_id, rem, opts = {}) => ({
    session_id,
    model: { id: 'Gemini 4 Neon', display_name: 'Gemini 4 Neon' },
    quota: { 'gemini-5h': { remaining_fraction: rem, ...opts } },
  });

  // M3: expired bucket is never saved or allowed to overwrite live quota
  remember(agy('s1', 0.2, { reset_time: pastIso }), p, NOW);
  assert.equal(recall(p)?.groups?.gemini?.session?.saved, undefined);

  // Save live 30% from s1, then 60% from s2; idle s1 repeating 30% must not overwrite 60%.
  remember(agy('s1', 0.7, { reset_time: futureIso }), p, NOW);
  assert.equal(Math.round(recall(p).groups.gemini.session.saved.used), 30);
  remember(agy('s2', 0.4, { reset_time: futureIso }), p, at(10));
  assert.equal(Math.round(recall(p).groups.gemini.session.saved.used), 60);
  remember(agy('s1', 0.7, { reset_time: futureIso }), p, at(20));
  assert.equal(Math.round(recall(p).groups.gemini.session.saved.used), 60, 'idle window cannot lower newer reading');
  remember(agy('s2', 0.1, { reset_time: pastIso }), p, at(25));
  assert.equal(Math.round(recall(p).groups.gemini.session.saved.used), 60, 'expired bucket cannot overwrite live quota');

  // L6: reset_in_seconds redraw jitter within 60s respects the 1-hour write throttle
  const p2 = paths({ AGY_CONFIG_DIR: mkdtempSync(join(tmpdir(), 'juice-agy-throttle-')) });
  remember(agy('s1', 0.7, { reset_in_seconds: 7200 }), p2, NOW);
  const lsFile = join(p2.cacheDir, 'lastseen.json');
  const mtime = statSync(lsFile).mtimeMs;
  remember(agy('s1', 0.7, { reset_in_seconds: 7192 }), p2, at(10));
  assert.equal(statSync(lsFile).mtimeMs, mtime, 'jitter within 60s must not rewrite lastseen.json');

  // H4: fresh reading arriving with resetsAt === null clears stale prev.fiveHour
  remember(agy('s1', 1), p2, at(20));
  assert.equal(recall(p2).groups.gemini.session.saved, undefined);
});

test('RENDER-06: truecolor auto-detection for iTerm.app/vscode/WezTerm, round ends for WezTerm, and COLORFGBG requires >= 2 parts', () => {
  for (const tp of ['iTerm.app', 'vscode', 'WezTerm']) {
    assert.equal(det({ TERM_PROGRAM: tp }).colorDepth, 'truecolor', tp);
  }
  assert.equal(det({ TERM_PROGRAM: 'WezTerm' }).ends, 'round');
  assert.equal(det({ COLORFGBG: '15' }, DEFAULTS, 'auto').theme, 'dark');
  assert.equal(det({ COLORFGBG: '7' }, DEFAULTS, null).theme, 'dark');
  assert.equal(det({ COLORFGBG: '15;' }, DEFAULTS, 'auto').theme, 'dark');
});
