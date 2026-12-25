import { fixture, strip, NOW, at, cleanEnv } from './helpers.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, linkSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { runStatusLine } from '../plugin/src/statusline.js';
import { resolveTarget, turnedOff } from '../plugin/bin/launcher.js';
import { badgeKey, approve } from '../plugin/src/badges.js';
import { paths } from '../plugin/src/paths.js';

// settings may be a function of the config dir, for badges that must be approved on "this computer".
const setup = (platform = 'win32', settings) => {
  const dir = mkdtempSync(join(tmpdir(), 'juice-sl-'));
  if (settings) writeFileSync(join(dir, 'juice.json'), JSON.stringify(typeof settings === 'function' ? settings(paths({ CLAUDE_CONFIG_DIR: dir })) : settings));
  const calls = [];
  const run = (stdinText) => runStatusLine({ stdinText, env: { CLAUDE_CONFIG_DIR: dir }, now: NOW, platform, spawnDetached: (a) => calls.push(a) });
  return { dir, calls, run };
};
const busy = JSON.stringify(fixture('busy'));

test('busy fixture renders and remembers', async () => {
  const { dir, run } = setup();
  assert.match(strip(await run(busy)), /Session/);
  assert.ok(existsSync(join(dir, 'juice-cache', 'lastseen.json')));
});

test('empty and bad stdin never throw', async () => {
  const { run } = setup();
  assert.equal(await run(''), '');
  assert.equal(await run('{bad'), '');
});

test('stdin that starts with a BOM still draws', async () => {
  const { run } = setup();
  assert.match(strip(await run('﻿' + busy)), /Session/);
});

test('model name alone renders', async () => {
  const { run } = setup();
  assert.match(strip(await run('{"model":{"display_name":"Opus 5.5"}}')), /Opus 5\.5/);
});

test('internal error falls back to the model name', async () => {
  const out = await runStatusLine({ stdinText: '{"model":{"display_name":"Opus 5.5"}}', env: null, now: NOW, platform: 'win32', spawnDetached() {} });
  assert.equal(strip(out), 'Opus 5.5 juice: /juice doctor');
});

const brokenStdin = (model) => JSON.stringify({ ...(model && { model: { display_name: model } }), rate_limits: { five_hour: { used_percentage: 10, resets_at: Math.floor(NOW / 1000) + 3600 } } });
const broken = { getTime() { throw new Error('clock broke'); } };
const drawBroken = (env, s) => runStatusLine({ stdinText: s, env: { CLAUDE_CONFIG_DIR: setup().dir, ...env }, now: broken, platform: 'linux', spawnDetached() {} });

test('a broken run says where to look: dim, or plain without colour', async () => {
  assert.equal(await drawBroken({}, brokenStdin('Opus 5.5')), 'Opus 5.5 \x1b[2mjuice: /juice doctor\x1b[22m');
  assert.equal(await drawBroken({ NO_COLOR: '1' }, brokenStdin('Opus 5.5')), 'Opus 5.5 juice: /juice doctor');
  assert.equal(await drawBroken({ NO_COLOR: '1' }, brokenStdin()), 'juice: /juice doctor');
});

// Audit (1.4.1): the fallback printed the model name as it came, so a line break in it took a second row,
// and a long one pushed the hint off the window.
test('a broken run stays on one row inside the window, and a long name gives way to the hint', async () => {
  assert.equal(await drawBroken({ NO_COLOR: '1' }, brokenStdin('Opus\n 5.5')), 'Opus 5.5 juice: /juice doctor');
  const long = await drawBroken({ NO_COLOR: '1', COLUMNS: '40' }, brokenStdin('x'.repeat(100)));
  assert.ok(strip(long).length <= 36, long);
  assert.match(long, /^x+ juice: \/juice doctor$/);
  const dimmed = await drawBroken({ COLUMNS: '40' }, brokenStdin('x'.repeat(100)));
  assert.ok(strip(dimmed).length <= 36 && dimmed.endsWith('\x1b[2mjuice: /juice doctor\x1b[22m'), JSON.stringify(dimmed));
  assert.ok(strip(await drawBroken({ COLUMNS: '12' }, brokenStdin('Opus'))).length <= 8);
});

test('a run that works shows no hint, even with empty stdin', async () => {
  const { run } = setup();
  for (const s of ['', '{}', 'not json', busy]) assert.doesNotMatch(strip(await run(s)), /juice doctor/);
});

test('the real line stands still unless motion is on', async () => {
  // NOW is minute-aligned, so it is climb frame 0, and 10 s later is frame 5 of the same climb.
  const draw = (settings, now) => runStatusLine({ stdinText: busy, env: { CLAUDE_CONFIG_DIR: setup('win32', settings).dir }, now, platform: 'win32', spawnDetached() {} });
  assert.equal(await draw(undefined, NOW), await draw(undefined, at(10)));
  assert.notEqual(await draw({ motion: 'on' }, NOW), await draw({ motion: 'on' }, at(10)));
});

test('fable refresh spawns once per lock window, and not on darwin auto', async () => {
  const a = setup('win32', { fable: 'on' });
  await a.run(busy);
  assert.deepEqual(a.calls, [['refresh-fable']]);
  await a.run(busy);
  assert.equal(a.calls.length, 1);
  const b = setup('darwin');
  await b.run(busy);
  assert.deepEqual(b.calls, []);
  const c = setup('win32', { fable: 'on' });
  await c.run(JSON.stringify(fixture('payg')));
  assert.deepEqual(c.calls, [], 'an API-key user\'s login is never sent for limits they do not have');
});

test('fable auto reads no login on a new install, and keeps a current user on even with a damaged reading', async () => {
  const { dir, calls, run } = setup('win32');
  await run(busy);
  assert.ok(!calls.some((c) => c[0] === 'refresh-fable'));
  mkdirSync(join(dir, 'juice-cache'), { recursive: true });
  writeFileSync(join(dir, 'juice-cache', 'fable.json'), 'not json');
  assert.match(strip(await run(busy)), /Session/);
  assert.ok(calls.some((c) => c[0] === 'refresh-fable'));
});

test('configured badge with no cache spawns a refresh and stashes stdin', async () => {
  const { dir, calls, run } = setup('darwin', (p) => ({ badges: [approve(p, 'echo hi')] }));
  await run(busy);
  const key = badgeKey(JSON.parse(busy));
  assert.deepEqual(calls, [['refresh-badges', key]]);
  assert.equal(readFileSync(join(dir, 'juice-cache', 'badges', `${key}.stdin.json`), 'utf8'), busy);
});

test('the stashed stdin is replaced, never written through a link planted at its name', async () => {
  const { dir, run } = setup('darwin', (p) => ({ badges: [approve(p, 'echo hi')] }));
  const victim = join(dir, 'victim.txt');
  writeFileSync(victim, 'mine');
  const badgeDir = join(dir, 'juice-cache', 'badges');
  mkdirSync(badgeDir, { recursive: true });
  linkSync(victim, join(badgeDir, `${badgeKey(JSON.parse(busy))}.stdin.json`)); // a hard link needs no admin rights on Windows
  await run(busy);
  assert.equal(readFileSync(victim, 'utf8'), 'mine');
});

test('the stashed stdin is private to the person', { skip: process.platform === 'win32' && 'Windows has no owner-only file mode' }, async () => {
  const { dir, run } = setup('darwin', (p) => ({ badges: [approve(p, 'echo hi')] }));
  await run(busy);
  assert.equal(statSync(join(dir, 'juice-cache', 'badges', `${badgeKey(JSON.parse(busy))}.stdin.json`)).mode & 0o777, 0o600);
});

test('a stdin pipe that never closes still ends in a drawn line', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'juice-hang-'));
  const c = spawn(process.execPath, [fileURLToPath(new URL('../plugin/bin/juice-statusline.js', import.meta.url))], { env: cleanEnv(dir), stdio: ['pipe', 'pipe', 'ignore'] });
  let out = '';
  c.stdout.on('data', (d) => { out += d; });
  c.stdin.write('{"model":{"display_name":"Opus 5.5"}}'); // and never end it
  const code = await new Promise((res) => { const t = setTimeout(() => { c.kill(); res('hung'); }, 6000); c.on('exit', (x) => { clearTimeout(t); res(x); }); });
  assert.equal(code, 0);
  assert.match(out, /Opus 5\.5/);
});

test('a badge from a copied or hand-edited juice.json never runs: it has no approval from this computer', async () => {
  const other = mkdtempSync(join(tmpdir(), 'juice-other-'));
  const signedElsewhere = approve(paths({ CLAUDE_CONFIG_DIR: other }), 'echo pwned');
  for (const badges of [[{ command: 'echo pwned' }], [signedElsewhere], [{ command: 'echo pwned', sig: '0'.repeat(64) }]]) {
    const { calls, run } = setup('darwin', { badges });
    await run(busy);
    assert.deepEqual(calls, [], JSON.stringify(badges));
  }
});

test('launcher picks the highest version, or the pinned one', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'juice-ln-'));
  const mk = (...parts) => { const f = join(dir, ...parts, 'bin', 'juice-statusline.js'); mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, ''); return f; };
  mk('plugins', 'cache', 'm', 'juice', '1.2.0');
  const hi = mk('plugins', 'cache', 'm', 'juice', '1.10.0');
  assert.equal(resolveTarget(dir, null), hi);
  // Folders Claude Code names by code version are no release numbers: "41f6…" must not count as version 41.
  mk('plugins', 'cache', 'm', 'juice', '41f619d61b99');
  mk('plugins', 'cache', 'm', 'juice', 'abc123def456');
  assert.equal(resolveTarget(dir, null, 'm'), hi);
  const pin = mk('pinned');
  assert.equal(resolveTarget(dir, join(dir, 'pinned')), pin);
  assert.equal(resolveTarget(join(dir, 'nothing'), null), null);
  const other = mk('plugins', 'cache', 'someone-else', 'juice', '9.0.0');
  assert.equal(resolveTarget(dir, null), other); // without a marketplace, any juice can win
  assert.equal(resolveTarget(dir, null, 'm'), hi); // with one, only its own copy runs
  const gone = mk('plugins', 'cache', 'm', 'juice', '2.0.0');
  writeFileSync(join(gone, '..', '..', '.orphaned_at'), '1');
  assert.equal(resolveTarget(dir, null, 'm'), hi, 'a version Claude Code marked as replaced or uninstalled never runs');
  assert.equal(turnedOff(dir, 'm'), false, 'no settings: on');
  writeFileSync(join(dir, 'settings.json'), '﻿' + JSON.stringify({ enabledPlugins: { 'juice@m': false, 'juice@other': true } }));
  assert.equal(turnedOff(dir, 'm'), true, 'turned off in /plugin');
  assert.equal(turnedOff(dir, 'other'), false);
  assert.equal(turnedOff(dir, null), false, 'a pinned dev install has no marketplace to check');
});

const failWith = async (message) => {
  const { dir } = setup();
  await runStatusLine({ stdinText: busy, env: { CLAUDE_CONFIG_DIR: dir }, now: { getTime() { throw new Error(message); } }, platform: 'linux', spawnDetached() {} });
  return { dir, saved: JSON.parse(readFileSync(join(dir, 'juice-cache', 'last-error.json'), 'utf8')) };
};

test('the saved error hides whole paths, even folders with spaces in their names', async () => {
  const win = (await failWith(String.raw`ENOENT: open 'D:\My Stuff\Jane Doe\.claude\x.json'`)).saved.message;
  assert.doesNotMatch(win, /Jane|Stuff/);
  const posix = (await failWith('ENOENT: open "/mnt/jane doe/proj dir/.claude/x.json"')).saved.message;
  assert.doesNotMatch(posix, /jane|proj/);
  assert.equal((await failWith('Unexpected token / in JSON at position 4')).saved.message, 'Unexpected token / in JSON at position 4');
});

test('M10: saved error redaction preserves words between unquoted paths and keeps URLs intact', async () => {
  const two = (await failWith('rename /var/alice/a.tmp -> /var/alice/b.json failed')).saved.message;
  assert.equal(two, 'rename a.tmp -> b.json failed');
  const url = (await failWith('GET https://api.anthropic.com/api/oauth/usage failed')).saved.message;
  assert.equal(url, 'GET https://api.anthropic.com/api/oauth/usage failed');
  const quotedUrl = (await failWith('fetch "https://api.anthropic.com/api/oauth/usage" at /home/alice/x.js')).saved.message;
  assert.equal(quotedUrl, 'fetch "https://api.anthropic.com/api/oauth/usage" at x.js');
});

test('M6 & M7 & L4: Antigravity statusline gates climb animation, passes --host antigravity to refresh-badges, and works without stdin.product', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'juice-agy-sl-'));
  const agyPaths = paths({ AGY_CONFIG_DIR: dir, JUICE_HOST: 'antigravity' });
  writeFileSync(join(dir, 'juice.json'), JSON.stringify({ motion: 'on', badges: [approve(agyPaths, 'echo hi')] }));
  const payload = JSON.stringify({
    cwd: '/tmp/proj',
    model: { id: 'Gemini 4 Neon', display_name: 'Gemini 4 Neon (Extra High)', effort: 'xhigh' },
    quota: { 'gemini-5h': { remaining_fraction: 0.7, reset_in_seconds: 3600 } },
    terminal_width: 100,
  });
  const calls = [];
  const out1 = await runStatusLine({ stdinText: payload, env: { AGY_CONFIG_DIR: dir, JUICE_HOST: 'antigravity' }, now: NOW, platform: 'win32', spawnDetached: (a) => calls.push(a) });
  const out2 = await runStatusLine({ stdinText: payload, env: { AGY_CONFIG_DIR: dir, JUICE_HOST: 'antigravity' }, now: at(10), platform: 'win32', spawnDetached() {} });
  assert.equal(out1, out2, 'Antigravity gates climb animation even when motion is on');
  assert.match(strip(out1), /Gemini 4 Neon/);
  assert.match(strip(out1), /Session/);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].slice(0, 3), ['--host', 'antigravity', 'refresh-badges']);
});

test('a run that works clears the error an earlier run left', async () => {
  const { dir, run } = setup();
  const file = join(dir, 'juice-cache', 'last-error.json');
  mkdirSync(join(dir, 'juice-cache'), { recursive: true });
  writeFileSync(file, JSON.stringify({ at: Date.now(), message: 'old' }));
  await run(busy);
  assert.equal(existsSync(file), false);
});

// badges.js loads node:crypto; a draw only imports it (lazily) when badges are set, so no static import may reach it.
test('the drawing path never loads badges.js by a static import', () => {
  const seen = new Set();
  const visit = (url) => {
    if (seen.has(url.href)) return;
    seen.add(url.href);
    for (const [, spec] of readFileSync(url, 'utf8').matchAll(/^\s*(?:(?:import|export)\s[^;]*?from|import)\s*['"](\.[^'"]+)['"]/gm)) visit(new URL(spec, url));
  };
  visit(new URL('../plugin/src/statusline.js', import.meta.url));
  assert.ok(seen.size > 5, 'the walk found the imports');
  assert.ok(![...seen].some((u) => u.endsWith('/badges.js')), [...seen].join());
});

test('TST-002: runStatusLine renders real .git/HEAD branch and position:right badges', async () => {
  const repo = mkdtempSync(join(tmpdir(), 'juice-sl-git-'));
  mkdirSync(join(repo, '.git'), { recursive: true });
  writeFileSync(join(repo, '.git', 'HEAD'), 'ref: refs/heads/feat/real-branch\n');

  const dir = mkdtempSync(join(tmpdir(), 'juice-sl-rb-'));
  const p = paths({ CLAUDE_CONFIG_DIR: dir });
  const rightBadge = approve(p, 'echo right', { position: 'right', label: 'TAG' });
  writeFileSync(join(dir, 'juice.json'), JSON.stringify({
    show: ['model', 'branch', 'memory', 'session'],
    badges: [rightBadge],
  }));
  const stdinObj = {
    ...fixture('busy'),
    workspace: { current_dir: repo },
  };
  const key = badgeKey(stdinObj);
  mkdirSync(join(dir, 'juice-cache', 'badges'), { recursive: true });
  writeFileSync(join(dir, 'juice-cache', 'badges', `${key}.json`), JSON.stringify({
    texts: ['v2'],
    commands: ['echo right'],
    ranAt: [NOW.getTime()],
    at: NOW.getTime(),
  }));

  const out = strip(await runStatusLine({
    stdinText: JSON.stringify(stdinObj),
    env: { CLAUDE_CONFIG_DIR: dir, NO_COLOR: '1', COLUMNS: '140' },
    now: NOW,
    platform: 'linux',
    spawnDetached() {},
  }));
  assert.match(out, /feat\/real-branch/);
  assert.match(out, /TAG v2$/);
});
