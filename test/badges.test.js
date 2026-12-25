import './helpers.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, utimesSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { paths } from '../plugin/src/paths.js';
import { runStatusLine } from '../plugin/src/statusline.js';
import { fixture } from './helpers.js';
import { writeJsonAtomic, takeLock, readJson } from '../plugin/src/cache.js';
import { loadSettings, updateSettings } from '../plugin/src/settings.js';
const saveSettings = (p, changes) => updateSettings(p, () => ({ changes }));

const busyText = JSON.stringify(fixture('busy'));
import { strip, at, NOW } from './helpers.js';
import { cleanBadge, badgeKey, isBadgeKey, readBadges, refreshBadges, addBadge, badgeList, removeBadge, run, approve, approved, badgeEnv, checkEnv, showCommand, resolveWinExe, spawnSpec } from '../plugin/src/badges.js';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';

// process.getBuiltinModule came in Node 22.3 and 20.16. On an older Node the line still draws, so its badges must still run.
test('a badge runs on a Node without process.getBuiltinModule', async () => {
  const real = process.getBuiltinModule;
  process.getBuiltinModule = undefined;
  try { assert.equal((await run('echo hi', { timeoutMs: 5000 })).stdout.trim(), 'hi'); }
  finally { process.getBuiltinModule = real; }
});

const tmp = () => paths({ CLAUDE_CONFIG_DIR: mkdtempSync(join(tmpdir(), 'juice-badges-')) });
const ok = (stdout) => async () => ({ ok: true, stdout });

test('cleanBadge strips OSC, extra lines and non-SGR CSI', () => {
  assert.equal(cleanBadge('\x1b]8;;http://x\x07link\x1b]8;;\x07'), 'link');
  assert.equal(cleanBadge('a\nb'), 'a');
  assert.equal(cleanBadge('\x1b[2Jhi'), 'hi');
});

test('cleanBadge cuts to 40 columns and keeps colour', () => {
  assert.equal(strip(cleanBadge('x'.repeat(60))).length, 40);
  assert.ok(cleanBadge('\x1b[32mok\x1b[0m').includes('\x1b[32m'));
});

test('badgeKey differs per session', () => {
  const a = badgeKey({ session_id: 'a', workspace: { current_dir: '/x' } });
  assert.ok(isBadgeKey(a), 'refresh-badges accepts every key a draw makes');
  assert.ok(!isBadgeKey('../x') && !isBadgeKey(undefined));
  assert.notEqual(a, badgeKey({ session_id: 'b', workspace: { current_dir: '/x' } }));
});

test('refreshBadges writes cache that readBadges returns', async () => {
  const p = tmp();
  const settings = { badges: [approve(p, 'rtk')] };
  await refreshBadges({ p, settings, key: 'k', stdinText: '{}', runImpl: ok('[RTK 98]\n') });
  assert.deepEqual(readBadges(p, 'k', new Date(), ['rtk']).texts, ['[RTK 98]']);
  assert.equal(readBadges(p, 'k', new Date(), ['rtk']).stale, false);
  assert.equal(readBadges(p, 'k', new Date(Date.now() + 20000), ['rtk']).stale, false, 'fresh for 30 s, so commands do not re-run on every redraw');
  assert.equal(readBadges(p, 'k', new Date(Date.now() + 31000), ['rtk']).stale, true);
  assert.deepEqual(readBadges(p, 'none', NOW, ['rtk']), { texts: [''], left: [''], right: [], stale: true, minFresh: 30000 });
});

test('a failed run keeps the previous text', async () => {
  const p = tmp();
  const settings = { badges: [approve(p, 'a'), approve(p, 'b')] };
  await refreshBadges({ p, settings, key: 'k', stdinText: '', runImpl: ok('one') });
  await refreshBadges({ p, settings, key: 'k', stdinText: '', runImpl: async (c) => (c === 'a' ? { ok: false, stdout: '' } : { ok: true, stdout: 'two' }) });
  assert.deepEqual(readBadges(p, 'k', new Date(), ['a', 'b']).texts, ['one', 'two']);
});

test('a failed run keeps the old text only for a few minutes, then shows nothing until it works', async () => {
  const p = tmp();
  const settings = { badges: [approve(p, 'a')] };
  const fail = async () => ({ ok: false, stdout: '' });
  const t0 = NOW.getTime();
  await refreshBadges({ p, settings, key: 'k', stdinText: '', runImpl: ok('main'), now: t0 });
  await refreshBadges({ p, settings, key: 'k', stdinText: '', runImpl: fail, now: t0 + 60000 });
  assert.deepEqual(readBadges(p, 'k', at(60), ['a']).texts, ['main'], 'one bad run is no reason to blank it');
  await refreshBadges({ p, settings, key: 'k', stdinText: '', runImpl: fail, now: t0 + 61000 });
  await refreshBadges({ p, settings, key: 'k', stdinText: '', runImpl: fail, now: t0 + 6 * 60000 });
  assert.deepEqual(readBadges(p, 'k', at(360), ['a']).texts, [''], 'six minutes of failures: the old branch name is not current any more');
  await refreshBadges({ p, settings, key: 'k', stdinText: '', runImpl: ok('dev'), now: t0 + 7 * 60000 });
  assert.deepEqual(readBadges(p, 'k', at(420), ['a']).texts, ['dev']);
});

test('badge text read back from the cache is cleaned again, so a tampered file cannot reach the terminal', () => {
  const p = tmp();
  writeJsonAtomic(join(p.cacheDir, 'badges', 'k.json'), { texts: ['\x1b]52;c;AAAA\x07hi', '\x1b[2Jok', 'x'.repeat(200), 7], commands: ['a', 'b', 'c', 'd'], at: NOW.getTime() });
  const { texts } = readBadges(p, 'k', NOW, ['a', 'b', 'c', 'd']);
  assert.deepEqual(texts.slice(0, 2), ['hi', 'ok']);
  assert.equal(strip(texts[2]).length, 40);
  assert.equal(texts[3], '');
});

test('a badge cache that cannot be written holds the refresher back for minutes, not seconds', async () => {
  const p = tmp();
  mkdirSync(join(p.cacheDir, 'badges', 'k.json'), { recursive: true }); // a folder where the file should be
  const t0 = NOW.getTime();
  await refreshBadges({ p, settings: { badges: [approve(p, 'a')] }, key: 'k', stdinText: '', runImpl: ok('x'), now: t0 });
  assert.equal(takeLock(p, 'badges-k', new Date(t0 + 3000), 2500), false);
  assert.equal(takeLock(p, 'badges-k', new Date(t0 + 301000), 2500), true);
});

test('the sweep removes old temp files in the badge folder too, and keeps new ones', async () => {
  const p = tmp();
  const dir = join(p.cacheDir, 'badges');
  mkdirSync(dir, { recursive: true });
  for (const f of ['old.json.1.a.tmp', 'new.json.1.b.tmp']) writeFileSync(join(dir, f), '');
  utimesSync(join(dir, 'old.json.1.a.tmp'), 1, 1);
  await refreshBadges({ p, settings: { badges: [] }, key: 'k', stdinText: '' });
  assert.ok(!existsSync(join(dir, 'old.json.1.a.tmp')));
  assert.ok(existsSync(join(dir, 'new.json.1.b.tmp')));
});

test('after a removal, texts follow their command, not their position', async () => {
  const p = tmp();
  await refreshBadges({ p, settings: { badges: [approve(p, 'a'), approve(p, 'b')] }, key: 'k', stdinText: '', runImpl: async (c) => ({ ok: true, stdout: c.toUpperCase() }) });
  assert.deepEqual(readBadges(p, 'k', new Date(), ['b']).texts, ['B']); // before the next refresh, A's text is gone
  await refreshBadges({ p, settings: { badges: [approve(p, 'b')] }, key: 'k', stdinText: '', runImpl: async () => ({ ok: false, stdout: '' }) });
  assert.deepEqual(readBadges(p, 'k', new Date(), ['b']).texts, ['B']); // a failed run keeps B's own text, not A's
});

test('add, list and remove badges', () => {
  const p = tmp();
  addBadge(p, 'echo hi');
  addBadge(p, 'echo yo');
  assert.deepEqual(badgeList(p).map((b) => b.command), ['echo hi', 'echo yo']);
  assert.throws(() => addBadge(p, ''), /1 to 500 characters/);
  assert.throws(() => addBadge(p, 'x'.repeat(501)), Error);
  removeBadge(p, 1);
  assert.deepEqual(badgeList(p).map((b) => b.command), ['echo yo']);
});

// The sweep runs only from a badge refresh, so with no badges left nothing else would ever clear the saved session details.
test('removing the last badge deletes its saved outputs and session details', async () => {
  const p = tmp();
  addBadge(p, 'echo hi');
  addBadge(p, 'echo yo');
  // A copy from another computer's juice.json: it never runs, so it must not keep the folder alive.
  saveSettings(p, { badges: [...loadSettings(p).settings.badges, { command: 'echo copied', sig: '0'.repeat(64) }] });
  await refreshBadges({ p, settings: loadSettings(p).settings, key: 'k', stdinText: '', runImpl: ok('HI') });
  writeFileSync(join(p.cacheDir, 'badges', 'k.stdin.json'), '{"session_id":"s"}');
  removeBadge(p, 1);
  removeBadge(p, 1);
  assert.equal(existsSync(join(p.cacheDir, 'badges')), false);
});

test('default run captures stdout and honours the timeout', async () => {
  // Generous: starting Node through cmd takes over 5 s on a busy Windows machine running tests in parallel.
  assert.deepEqual(await run(`node -e "process.stdout.write('hi')"`, { input: '', timeoutMs: 15000 }), { ok: true, stdout: 'hi' });
});

test('the timeout is what ends a command that runs too long, and refreshes give a badge 2 s', async () => {
  // A command that fails at once gives the same ok: false, so tell them apart by when it returns: after the timeout,
  // long before the command would have finished by itself.
  const t0 = Date.now();
  const r = await run(`node -e "setTimeout(()=>{},20000)"`, { input: '', timeoutMs: 600 });
  const took = Date.now() - t0;
  assert.deepEqual(r, { ok: false, stdout: '' });
  assert.ok(took >= 550 && took < 12000, `returned after ${took} ms, wanted about 600`);
  const seen = [], p = tmp();
  await refreshBadges({ p, settings: { badges: [approve(p, 'x')] }, key: 'k', stdinText: '', runImpl: async (c, o) => { seen.push(o.timeoutMs); return { ok: true, stdout: '' }; } });
  assert.equal(seen.at(-1), 2000, 'a hung badge may stall a refresh for 2 s, no more');
});

test('a failing command is not ok, so the badge keeps its last good text', async () => {
  assert.equal((await run('exit 3', { input: '', timeoutMs: 5000 })).ok, false);
});

test('a command that leaves a helper running still counts, and does not keep us waiting', async () => {
  const t0 = Date.now();
  // The helper inherits stdout and stderr and lives 20 s after the command itself has exited. ok: true means the
  // command's own exit counted (waiting out the 15 s limit would be ok: false); well under 20 s means we never waited.
  const cmd = `node -e "require('child_process').spawn(process.execPath,['-e','setTimeout(()=>{},20000)'],{stdio:'inherit'}).unref(); process.stdout.write('hi')"`;
  const r = await run(cmd, { input: '', timeoutMs: 15000 });
  assert.deepEqual(r, { ok: true, stdout: 'hi' });
  assert.ok(Date.now() - t0 < 12000, `took ${Date.now() - t0}ms`);
});

test('an empty or half-written badge secret is replaced, so a new badge really runs', () => {
  const p = tmp();
  mkdirSync(p.cacheDir, { recursive: true });
  writeFileSync(join(p.cacheDir, 'badge-secret'), '');
  const b = approve(p, 'echo hi');
  assert.deepEqual(approved(p, [b]), [b]);
  writeFileSync(join(p.cacheDir, 'badge-secret'), 'abc'); // half a key: nothing signed with it counts
  assert.deepEqual(approved(p, [b]), []);
});

test('C1 control characters never reach the terminal', () => {
  assert.equal(cleanBadge('main \u009b31mX'), 'main X');
  assert.equal(strip('a\u0085b\u009bc'), 'ab');
  assert.equal(strip('a\u0085b\u0086c'), 'abc');
});

test('cleanBadge strips ESC-backslash OSC and unterminated OSC', () => {
  assert.equal(cleanBadge('\x1b]8;;http://x\x1b\\link\x1b]8;;\x1b\\'), 'link');
  assert.equal(cleanBadge('hi\x1b]0;title'), 'hi');
});

test('timeout kills a hung grandchild and resolves promptly', async () => {
  const t0 = Date.now();
  const cmd = `node -e "require('child_process').spawnSync(process.execPath,['-e','setTimeout(()=>{},20000)'],{stdio:'inherit'})"`;
  const r = await run(cmd, { input: '', timeoutMs: 300 });
  assert.equal(r.ok, false);
  assert.ok(Date.now() - t0 < 10000, `took ${Date.now() - t0}ms: it waited for the grandchild (20 s)`);
});

test('badges refresh again after 6 s, not after 1 s', async () => {
  const dir = tmp().config;
  const calls = [];
  const go = (s) => runStatusLine({ stdinText: busyText, env: { CLAUDE_CONFIG_DIR: dir }, now: at(s), platform: 'darwin', spawnDetached: (a) => calls.push(a) });
  writeFileSync(join(dir, 'juice.json'), JSON.stringify({ badges: [approve(paths({ CLAUDE_CONFIG_DIR: dir }), 'echo hi')] }));
  await go(0);
  await go(1);
  assert.equal(calls.length, 1);
  await go(5);
  assert.equal(calls.length, 1);
  await go(7);
  assert.equal(calls.length, 2);
});

test('badge output stamped in the future counts as stale', async () => {
  const p = tmp();
  await refreshBadges({ p, settings: { badges: [approve(p, 'x')] }, key: 'k', stdinText: '', runImpl: async () => ({ ok: true, stdout: 'a' }) });
  assert.equal(readBadges(p, 'k', new Date(Date.now() - 60000), ['x']).stale, true);
});

test('badge output is capped at 4096 characters', async () => {
  const r = await run('node -e "process.stdout.write(\'x\'.repeat(100000))"', { input: '', timeoutMs: 5000 });
  assert.ok(r.stdout.length <= 4096, `got ${r.stdout.length}`);
});

test('refresh-badges sweeps old cache files only', async () => {
  const p = tmp();
  mkdirSync(join(p.cacheDir, 'badges'), { recursive: true });
  const old = new Date(Date.now() - 8 * 86400000);
  const mk = (f, aged) => { const x = join(p.cacheDir, f); writeFileSync(x, '1'); if (aged) utimesSync(x, old, old); return x; };
  // A session's last stale-lock marker is never swept by takeLock, whose sweep only runs for that session's lock.
  const gone = [mk('badges/old.json', 1), mk('badges-abc.lock', 1), mk('x.json.1.tmp', 1), mk('badges-abc.lock.1700000000000.5.steal', 1)];
  const kept = [mk('badges/new.json', 0), mk('fable.json', 1), mk('lastseen.json', 1), mk('badges-new.lock', 0), mk('badges-new.lock.1.steal', 0)];
  await refreshBadges({ p, settings: { badges: [] }, key: 'k', stdinText: '', runImpl: async () => ({ ok: true, stdout: '' }) });
  gone.forEach((f) => assert.equal(existsSync(f), false, f));
  kept.forEach((f) => assert.equal(existsSync(f), true, f));
});

test('badge text loses bidi overrides and zero-width marks', () => {
  assert.equal(cleanBadge('a\u202eb\u200bc'), 'abc');
});

test('a helper a badge starts in the background is stopped once the badge has printed', { skip: process.platform === 'win32' && 'POSIX process groups only' }, async () => {
  const r = await run('sleep 30 & echo $!', { input: '', timeoutMs: 5000 });
  const pid = Number(r.stdout.trim());
  assert.ok(pid > 0, r.stdout);
  const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (let i = 0; i < 100 && alive(); i++) await new Promise((res) => setTimeout(res, 50));
  assert.equal(alive(), false, 'the background sleep is gone');
});

test('a badge runs in the folder Claude Code is in, not the refresher\'s own', async () => {
  const p = tmp(), dir = realpathSync(mkdtempSync(join(tmpdir(), 'juice-badge-cwd-')));
  const seen = [];
  const spy = async (c, o) => { seen.push(o.cwd); return { ok: true, stdout: 'x' }; };
  const go = (current_dir) => refreshBadges({ p, settings: { badges: [approve(p, 'rtk')] }, key: 'k', stdinText: JSON.stringify({ workspace: { current_dir } }), runImpl: spy });
  await go(dir);
  await go(join(dir, 'gone'));
  await go(7);
  assert.deepEqual(seen, [dir, undefined, undefined], 'a folder that is not there is left to the refresher\'s own');
  const r = await run('node -p "process.cwd()"', { timeoutMs: 5000, cwd: dir });
  assert.equal(realpathSync(r.stdout.trim()), dir);
});

// A badge sees only what a shell and common tools need, so a pasted command can't read keys and tokens it was never meant to see.
test('a badge gets only basic environment variables, plus the ones it was added with', () => {
  const env = { Path: '/bin', SystemRoot: 'C:\\Windows', HOME: '/h', LC_ALL: 'C', TERM: 'xterm', ANTHROPIC_API_KEY: 'k', GITHUB_TOKEN: 't', CLAUDE_CODE_OAUTH_TOKEN: 'o', GH_TOKEN: 'g', AWS_PROFILE: 'dev' };
  assert.deepEqual(badgeEnv(env, [], 'linux'), { Path: '/bin', SystemRoot: 'C:\\Windows', HOME: '/h', LC_ALL: 'C', TERM: 'xterm' });
  assert.deepEqual(badgeEnv(env, ['GH_TOKEN', 'AWS_PROFILE'], 'linux'), { Path: '/bin', SystemRoot: 'C:\\Windows', HOME: '/h', LC_ALL: 'C', TERM: 'xterm', GH_TOKEN: 'g', AWS_PROFILE: 'dev' });
});

// cmd.exe looks in the current folder before PATH, and a badge runs in the project folder: a git.bat planted in a cloned repo would run.
test('on Windows a badge never runs a program from the folder it is in', () => {
  const env = { PATH: 'p', GH_TOKEN: 'g', NoDefaultCurrentDirectoryInExePath: '0' };
  assert.equal(badgeEnv(env, [], 'win32').NoDefaultCurrentDirectoryInExePath, '1');
  assert.equal(badgeEnv(env, ['GH_TOKEN'], 'win32').NoDefaultCurrentDirectoryInExePath, '1');
  assert.equal('NoDefaultCurrentDirectoryInExePath' in badgeEnv({ PATH: 'p' }, [], 'linux'), false);
});

test('refreshBadges gives each badge only its own extra variables', async () => {
  const p = tmp(), seen = {};
  const settings = { badges: [approve(p, 'a'), approve(p, 'b', { env: ['GH_TOKEN'] })] };
  const runImpl = async (command, { env }) => { seen[command] = env; return { ok: true, stdout: command }; };
  await refreshBadges({ p, settings, key: 'k', stdinText: '{}', runImpl, env: { PATH: '/bin', GH_TOKEN: 'g', GITHUB_TOKEN: 't' } });
  const win = process.platform === 'win32' ? { NoDefaultCurrentDirectoryInExePath: '1' } : {};
  assert.deepEqual(seen, { a: { PATH: '/bin', ...win }, b: { PATH: '/bin', GH_TOKEN: 'g', ...win } });
});

test('the environment a badge is given is the one its command sees', async () => {
  const cmd = `"${process.execPath}" -p "process.env.JUICE_SEEN || 'none'"`;
  const base = badgeEnv(process.env);
  assert.equal((await run(cmd, { timeoutMs: 5000, env: base })).stdout.trim(), 'none');
  assert.equal((await run(cmd, { timeoutMs: 5000, env: { ...base, JUICE_SEEN: 'yes' } })).stdout.trim(), 'yes');
});

test('addBadge keeps valid extra variable names and updates them when the same command is added again', () => {
  const p = tmp();
  addBadge(p, 'gh pr status', ['GH_TOKEN']);
  assert.deepEqual(loadSettings(p).settings.badges.map((b) => b.env), [['GH_TOKEN']]);
  addBadge(p, 'gh pr status', ['GH_TOKEN', 'GH_HOST']);
  assert.deepEqual(loadSettings(p).settings.badges.map((b) => b.env), [['GH_TOKEN', 'GH_HOST']]);
  addBadge(p, 'gh pr status');
  assert.deepEqual(loadSettings(p).settings.badges.map((b) => b.env), [undefined]);
  assert.equal(approved(p, loadSettings(p).settings.badges).length, 1);
  assert.throws(() => addBadge(p, 'x', ['BAD NAME']), /variable name/);
});

test('adding and removing a badge leaves entries this version cannot read, and their extra fields, as they are', () => {
  const p = tmp();
  const odd = { command: 5, x: 1 }, newer = { command: 'echo n', future: true };
  saveSettings(p, { badges: [{ command: 'echo a' }, odd, newer] });
  addBadge(p, 'echo b');
  let raw = readJson(p.settingsFile).badges;
  assert.deepEqual(raw.map((b) => b.command), ['echo a', 5, 'echo n', 'echo b']);
  assert.deepEqual(raw[1], odd);
  assert.equal(raw[2].future, true);
  addBadge(p, 'echo n'); // approved where it stands; its other fields stay
  raw = readJson(p.settingsFile).badges;
  assert.equal(raw[2].future, true);
  assert.ok(raw[2].sig);
  removeBadge(p, 3); // the third badge juice can read, which is echo b
  raw = readJson(p.settingsFile).badges;
  assert.deepEqual(raw.map((b) => b.command), ['echo a', 5, 'echo n']);
  assert.deepEqual(raw[1], odd);
});

test('removing a badge deletes the saved outputs even when another badge stays, since they hold the command text', async () => {
  const p = tmp();
  addBadge(p, 'echo hi');
  addBadge(p, 'echo yo');
  await refreshBadges({ p, settings: loadSettings(p).settings, key: 'k', stdinText: '', runImpl: ok('HI') });
  removeBadge(p, 1);
  assert.equal(existsSync(join(p.cacheDir, 'badges')), false);
});

test('killTree runs taskkill from System32, never found by bare name in the project folder', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../plugin/src/badges.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /spawn\('taskkill'/);
  assert.match(src, /System32', 'taskkill\.exe'/);
});

test('showCommand visibly escapes control, BiDi, and invisible characters while keeping normal commands intact', () => {
  assert.equal(showCommand('echo hi'), 'echo hi');
  assert.equal(showCommand('git branch --show-current'), 'git branch --show-current');
  assert.equal(showCommand('echo \x1b]0;evil\x07; rm -rf /'), 'echo \\x1b]0;evil\\x07; rm -rf /');
  assert.equal(showCommand('a\rb\nc\td\x00e\x9bf'), 'a\\rb\\nc\\td\\x00e\\x9bf');
  assert.equal(showCommand('a\u202eb\u200bc\ufeffd'), 'a\\u202eb\\u200bc\\ufeffd');
  assert.throws(() => checkEnv(['BAD\x1b]0;hidden']), /BAD\\x1b\]0;hidden isn't a variable name/);
});

test('a future okAt timestamp does not bypass the failure grace window', async () => {
  const p = tmp();
  const settings = { badges: [approve(p, 'a')] };
  const t0 = NOW.getTime();
  writeJsonAtomic(join(p.cacheDir, 'badges', 'k.json'), {
    texts: ['stale-future'], commands: ['a'], okAt: [t0 + 60000], at: t0,
  });
  await refreshBadges({ p, settings, key: 'k', stdinText: '', runImpl: async () => ({ ok: false, stdout: '' }), now: t0 });
  assert.deepEqual(readBadges(p, 'k', NOW, ['a']).texts, ['']);
});

test('10 trials x 6 concurrent addBadge on a fresh dir never leave an unapproved or lost badge', async () => {
  const url = new URL('../plugin/src/badges.js', import.meta.url).href;
  for (let trial = 0; trial < 10; trial++) {
    const p = tmp();
    const go = Date.now() + 250;
    const runChild = (i) => new Promise((res, rej) => {
      const code = `import(${JSON.stringify(url)}).then(m=>{while(Date.now()<${go});m.addBadge(${JSON.stringify(p)},'echo b'+${i})})`;
      const c = spawn(process.execPath, ['-e', code], { stdio: 'inherit' });
      c.on('exit', (st) => (st ? rej(new Error(`trial ${trial} child ${i} exit ${st}`)) : res()));
    });
    await Promise.all(Array.from({ length: 6 }, (_, i) => runChild(i)));
    const list = badgeList(p);
    assert.equal(list.length, 6, `trial ${trial}: expected 6 badges, got ${list.length}`);
    assert.equal(list.filter((b) => b.approved).length, 6, `trial ${trial}: unapproved badge found: ${JSON.stringify(list)}`);
  }
});

test('BADGE-001 & BADGE-004: resolveWinExe skips relative/dot PATH entries and spawnSpec resolves absolute pwsh/bash with WSLENV', () => {
  const files = new Set([
    'C:\\Tools\\pwsh.exe',
    'C:\\Program Files\\Git\\bin\\bash.exe',
    'C:\\CustomGit\\bin\\bash.exe',
    'C:\\Windows\\System32\\bash.exe',
  ]);
  const isFile = (f) => files.has(f);

  // Relative, empty, and '.' PATH entries are skipped; absolute entry resolves.
  assert.equal(resolveWinExe(['pwsh.exe'], { PATH: '.;relative\\bin;;C:\\Tools' }, { isFile }), 'C:\\Tools\\pwsh.exe');
  assert.equal(resolveWinExe(['pwsh.exe'], { PATH: '.;relative\\bin' }, { isFile }), null);

  // pwsh on win32 resolves absolute path or fails closed (null), never bare 'pwsh.exe'.
  const pw = spawnSpec('1+1', 'pwsh', 'win32', { Path: 'C:\\Tools' }, { isFile });
  assert.equal(pw.file, 'C:\\Tools\\pwsh.exe');
  assert.equal(spawnSpec('1+1', 'pwsh', 'win32', { Path: '.;C:\\Empty' }, { isFile }), null);

  // bash on win32 prefers CLAUDE_CODE_GIT_BASH_PATH > ProgramFiles\Git\bin\bash.exe > non-System32 PATH > WSL System32.
  const bExplicit = spawnSpec('echo hi', 'bash', 'win32', { CLAUDE_CODE_GIT_BASH_PATH: 'C:\\CustomGit\\bin\\bash.exe', ProgramFiles: 'C:\\Program Files' }, { isFile });
  assert.equal(bExplicit.file, 'C:\\CustomGit\\bin\\bash.exe');

  const bGit = spawnSpec('echo hi', 'bash', 'win32', { ProgramFiles: 'C:\\Program Files', PATH: 'C:\\Windows\\System32' }, { isFile });
  assert.equal(bGit.file, 'C:\\Program Files\\Git\\bin\\bash.exe');
  assert.equal(bGit.env.WSLENV, undefined);

  const wslOnly = new Set(['C:\\Windows\\System32\\bash.exe']);
  const bWsl = spawnSpec('echo hi', 'bash', 'win32', { SystemRoot: 'C:\\Windows', PATH: 'C:\\Windows\\System32', GH_TOKEN: 'secret', wslenv: 'EXISTING/u' }, { extraEnv: ['GH_TOKEN', 'AWS_PROFILE'], isFile: (f) => wslOnly.has(f) });
  assert.equal(bWsl.file, 'C:\\Windows\\System32\\bash.exe');
  assert.equal(bWsl.env.WSLENV, 'EXISTING/u:GH_TOKEN:AWS_PROFILE');
  assert.equal(spawnSpec('echo hi', 'bash', 'win32', { PATH: '' }, { isFile: () => false }), null);

  // BADGE-007: case-insensitive ComSpec/SystemRoot and NoDefaultCurrentDirectoryInExePath dedup.
  const cmdSpec = spawnSpec('echo hi', 'cmd', 'win32', { comspec: 'C:\\Custom\\cmd.exe' });
  assert.equal(cmdSpec.shellOpt, 'C:\\Custom\\cmd.exe');
  const cmdRel = spawnSpec('echo hi', 'cmd', 'win32', { comspec: 'relative\\cmd.exe', systemroot: 'D:\\Win' });
  assert.equal(cmdRel.shellOpt, 'D:\\Win\\System32\\cmd.exe');
  const envOut = badgeEnv({ PATH: 'C:\\Bin', nodefaultcurrentdirectoryinexepath: '0' }, ['nodefaultcurrentdirectoryinexepath'], 'win32');
  assert.equal(envOut.NoDefaultCurrentDirectoryInExePath, '1');
  assert.equal('nodefaultcurrentdirectoryinexepath' in envOut, false);
});

test('BADGE-001: on Windows, planted pwsh.exe/bash.exe in cwd is never executed when absent from PATH', { skip: process.platform !== 'win32' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'juice-cwd-hijack-'));
  writeFileSync(join(dir, 'pwsh.exe'), 'not-an-exe');
  writeFileSync(join(dir, 'bash.exe'), 'not-an-exe');
  const emptyEnv = { PATH: '.', ProgramFiles: dir, 'ProgramFiles(x86)': dir, ProgramW6432: dir, SystemRoot: dir };
  assert.deepEqual(await run('echo pwned', { cwd: dir, env: emptyEnv, shell: 'pwsh', timeoutMs: 2000 }), { ok: false, stdout: '' });
  assert.deepEqual(await run('echo pwned', { cwd: dir, env: emptyEnv, shell: 'bash', timeoutMs: 2000 }), { ok: false, stdout: '' });
});

test('BADGE-002 & BADGE-005: rejects NUL in commands and HMAC v3 rejects tampering of any badge field', () => {
  const p = tmp();
  assert.throws(() => addBadge(p, 'echo \0evil'), /NUL/);

  addBadge(p, 'echo hi', ['GH_TOKEN'], { interval: 60, position: 'right', label: 'GIT', shell: 'bash' });
  const [b] = loadSettings(p).settings.badges;
  assert.equal(approved(p, [b]).length, 1);

  // Tampering ANY field invalidates the v3 HMAC.
  const tampers = [
    { ...b, command: 'echo evil' },
    { ...b, shell: 'pwsh' },
    { ...b, shell: undefined },
    { ...b, env: ['GH_TOKEN', 'AWS_SECRET_ACCESS_KEY'] },
    { ...b, env: [] },
    { ...b, interval: 5 },
    { ...b, position: 'left' },
    { ...b, label: 'FAKE' },
  ];
  for (const t of tampers) {
    assert.equal(approved(p, [t]).length, 0, `expected tamper to fail: ${JSON.stringify(t)}`);
  }

  // Legacy plain v1 signature still passes untampered, but fails if any extra field is injected.
  const key = readFileSync(join(p.cacheDir, 'badge-secret'), 'utf8').trim();
  const v1 = { command: 'uptime', sig: createHmac('sha256', key).update('uptime').digest('hex') };
  assert.equal(approved(p, [v1]).length, 1);
  for (const t of [
    { ...v1, env: ['AWS_SECRET_ACCESS_KEY'] },
    { ...v1, shell: 'pwsh' },
    { ...v1, interval: 10 },
    { ...v1, position: 'right' },
    { ...v1, label: 'X' },
  ]) {
    assert.equal(approved(p, [t]).length, 0, `legacy v1 tamper must fail: ${JSON.stringify(t)}`);
  }
});

test('BADGE-003, BADGE-006, BADGE-008: uncached badge is stale, option updates invalidate cache, SGR-only drops, long-interval grace scales', async () => {
  const p = tmp();
  const t0 = NOW.getTime();
  addBadge(p, 'a');
  await refreshBadges({ p, settings: loadSettings(p).settings, key: 'k', stdinText: '', runImpl: ok('A'), now: t0 });

  // BADGE-003: newly added badge not in cache is immediately stale even while cache.at is fresh.
  const rNew = readBadges(p, 'k', NOW, [{ command: 'a' }, { command: 'newly-added' }]);
  assert.equal(rNew.stale, true);

  // BADGE-006: updating an existing badge's options invalidates cacheDir/badges.
  assert.equal(existsSync(join(p.cacheDir, 'badges')), true);
  addBadge(p, 'a', ['GH_TOKEN'], { label: 'NEW' });
  assert.equal(existsSync(join(p.cacheDir, 'badges')), false);

  // BADGE-008: SGR-only output returns '' and never prepends a dangling label.
  writeJsonAtomic(join(p.cacheDir, 'badges', 'k.json'), {
    texts: ['\x1b[32m\x1b[0m', '\x1b[32m   \x1b[0m'],
    commands: ['sgr1', 'sgr2'],
    ranAt: [t0, t0],
    at: t0,
  });
  const sgrRes = readBadges(p, 'k', NOW, [{ command: 'sgr1', label: 'LBL' }, { command: 'sgr2', label: 'LBL' }]);
  assert.deepEqual(sgrRes.texts, ['', '']);

  // BADGE-008: --interval 300 survives a transient failure after 300s (grace = 2 * 300s = 600s).
  const p2 = tmp();
  addBadge(p2, 'slow', [], { interval: 300 });
  const settings2 = loadSettings(p2).settings;
  await refreshBadges({ p: p2, settings: settings2, key: 'k2', stdinText: '', runImpl: ok('good'), now: t0 });
  await refreshBadges({ p: p2, settings: settings2, key: 'k2', stdinText: '', runImpl: async () => ({ ok: false, stdout: '' }), now: t0 + 350000 });
  assert.deepEqual(readBadges(p2, 'k2', new Date(t0 + 350000), settings2.badges).texts, ['good']);
  await refreshBadges({ p: p2, settings: settings2, key: 'k2', stdinText: '', runImpl: async () => ({ ok: false, stdout: '' }), now: t0 + 650000 });
  assert.deepEqual(readBadges(p2, 'k2', new Date(t0 + 650000), settings2.badges).texts, ['']);
});

test('RT-BADGE-01 & RT-BADGE-02: forward-slash WSL bash, quoted ProgramFiles, non-array env, and interval 0 in approved()', () => {
  const isWsl = (f) => f.replaceAll('/', '\\').toLowerCase() === 'c:\\windows\\system32\\bash.exe';
  const wslSpec = spawnSpec('echo hi', 'bash', 'win32', {
    CLAUDE_CODE_GIT_BASH_PATH: 'C:/Windows/System32/bash.exe',
    SystemRoot: 'C:\\Windows',
    GH_TOKEN: 'sec',
  }, { extraEnv: ['GH_TOKEN'], isFile: isWsl });
  assert.equal(wslSpec.env.WSLENV, 'GH_TOKEN');

  const isQuotedPf = (f) => f.replaceAll('/', '\\').toLowerCase() === 'c:\\program files\\git\\bin\\bash.exe';
  const pfSpec = spawnSpec('echo hi', 'bash', 'win32', {
    ProgramFiles: '"C:\\Program Files"',
    SystemRoot: 'C:\\Windows',
  }, { isFile: isQuotedPf });
  assert.equal(pfSpec.file.toLowerCase(), 'c:\\program files\\git\\bin\\bash.exe');

  const p = tmp();
  const b = approve(p, 'uptime');
  const key = readFileSync(join(p.cacheDir, 'badge-secret'), 'utf8').trim();
  const v1Sig = createHmac('sha256', key).update('uptime').digest('hex');
  assert.equal(approved(p, [{ command: 'uptime', env: 123, sig: b.sig }]).length, 0);
  assert.equal(approved(p, [{ command: 'uptime', env: 'GH_TOKEN', sig: b.sig }]).length, 0);
  assert.equal(approved(p, [{ command: 'uptime', interval: 0, sig: v1Sig }]).length, 0);
});
