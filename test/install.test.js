// juice installed into a Claude folder, the way Claude Code runs it: the launcher, the plugin store, links.
import { fixture, cleanEnv } from './helpers.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync, lstatSync, cpSync, existsSync, readdirSync, utimesSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { paths, detectHost, isAgyPluginRoot, isClaudePluginRoot } from '../plugin/src/paths.js';
import { install, restore, overrides } from '../plugin/src/setup.js';
import { inspectInstall, isJuice, juiceCommand } from '../plugin/src/install.js';
import { launcherFor, cliLauncherFor, constant, fwd, agyPluginOf, upgradeLauncher } from '../plugin/src/launcher-file.js';
import { resolveTarget, turnedOff } from '../plugin/bin/launcher.js';

const ROOT = fileURLToPath(new URL('../plugin', import.meta.url)).replace(/[\\/]$/, '');
const tmp = () => mkdtempSync(join(tmpdir(), 'juice-install-'));
const busyText = JSON.stringify(fixture('busy'));
// Always a temp CLAUDE_CONFIG_DIR: juice must never see the real login.
const node = (args, dir, input = '') => spawnSync(process.execPath, args, { input, encoding: 'utf8', env: cleanEnv(dir) });
const installed = () => {
  const d = tmp();
  const p = paths({ CLAUDE_CONFIG_DIR: d });
  install(p, { pluginRoot: ROOT.replaceAll('\\', '/') });
  return { d, p };
};

test('installed launcher is a .mjs and runs end to end', () => {
  const { d, p } = installed();
  assert.match(p.launcherFile, /juice-statusline\.mjs$/);
  const r = node([p.launcherFile], d, busyText);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /Session/);
  assert.equal(r.stderr, '');
  // Node 18 and 20.0-20.9 reject this flag; they never guess the module type anyway.
  if (!process.allowedNodeEnvironmentFlags.has('--no-experimental-detect-module')) return;
  const old = node(['--no-experimental-detect-module', p.launcherFile], d, busyText);
  assert.equal(old.status, 0);
  assert.match(old.stdout, /Session/);
  assert.equal(old.stderr, '');
});

test('installed from the plugin store and turned off in /plugin, the launcher says so instead of drawing', () => {
  const d = tmp();
  const root = join(d, 'plugins', 'cache', 'mkt', 'juice', '1.2.3');
  for (const f of ['bin', 'src', 'package.json']) cpSync(join(ROOT, f), join(root, f), { recursive: true });
  const p = paths({ CLAUDE_CONFIG_DIR: d });
  install(p, { pluginRoot: root.replaceAll('\\', '/') });
  assert.match(node([p.launcherFile], d, busyText).stdout, /Session/, 'on: it draws');
  const s = JSON.parse(readFileSync(join(d, 'settings.json'), 'utf8'));
  writeFileSync(join(d, 'settings.json'), JSON.stringify({ ...s, enabledPlugins: { 'juice@mkt': false } }));
  const off = node([p.launcherFile], d, busyText);
  // /juice restore only works once juice is on again, so the message says it in that order.
  assert.equal(off.stdout.trim(), 'juice is turned off. Turn it on in /plugin. Then /juice restore can bring back your old line.');
  assert.ok(off.stdout.trim().length <= 100, 'a status line is cut at the window edge, so the whole message must fit');
  assert.doesNotMatch(off.stdout, /Session/);
});

test('launcher works through a junction or symlink', (t) => {
  const { d } = installed();
  const link = join(tmp(), 'link');
  try { symlinkSync(d, link, 'junction'); } catch (e) { if (process.env.CI) throw e; return t.skip('cannot create a link here'); } // on CI a missing link would hide the very thing tested
  const r = node([join(link, 'juice-statusline.mjs')], d, busyText);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /Session/);
});

test('launcher says how to get back when juice is gone', () => {
  const r = node([join(ROOT, 'bin', 'launcher.js')], tmp(), busyText);
  assert.equal(r.status, 0);
  // Uninstalled, /juice restore cannot run, so the line says what can be done.
  assert.equal(r.stdout.trim(), 'juice is not installed. Reinstall it and type /juice restore, or delete statusLine in settings.json.');
  assert.ok(r.stdout.trim().length <= 100, 'a status line is cut at the window edge, so the whole message must fit');
});

test('a broken juice folder gives the doctor hint, not a blank line', () => {
  const d = tmp();
  const bin = join(d, 'plugins', 'cache', 'm', 'juice', '1.0.0', 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'juice-statusline.js'), 'import "./missing-file.js";');
  const run = (extra) => spawnSync(process.execPath, [join(ROOT, 'bin', 'launcher.js')], { input: busyText, encoding: 'utf8', env: cleanEnv(d, extra) });
  const r = run({});
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), '\x1b[2mjuice: /juice doctor\x1b[22m');
  assert.equal(run({ NO_COLOR: '1' }).stdout.trim(), 'juice: /juice doctor');
});

test('setup and restore write through a symlinked settings.json', (t) => {
  const d = tmp(), real = join(tmp(), 'real.json');
  writeFileSync(real, JSON.stringify({ theme: 'dark', statusLine: { type: 'command', command: 'old' } }));
  try { symlinkSync(real, join(d, 'settings.json'), 'file'); } catch (e) { if (process.env.CI) throw e; return t.skip('cannot create a symlink here'); }
  const p = paths({ CLAUDE_CONFIG_DIR: d });
  install(p, { pluginRoot: ROOT.replaceAll('\\', '/') });
  assert.ok(lstatSync(join(d, 'settings.json')).isSymbolicLink());
  assert.match(JSON.parse(readFileSync(real, 'utf8')).statusLine.command, /juice-statusline\.mjs/);
  restore(p);
  assert.ok(lstatSync(join(d, 'settings.json')).isSymbolicLink());
  assert.equal(JSON.parse(readFileSync(real, 'utf8')).statusLine.command, 'old');
});

test('the launcher follows updates when the plugins folder is a link, and stays pinned for a checkout', () => {
  // A symlinked or junctioned plugins folder shows the running copy at its real place, with no /plugins/cache/ in it.
  const linked = launcherFor('D:/shared/claude-plugins/cache/my-market/juice/1.3.1');
  assert.equal(constant(linked, 'MARKET'), 'my-market');
  assert.equal(constant(linked, 'PINNED'), null);
  assert.equal(constant(launcherFor('C:\\Users\\a\\.claude\\plugins\\cache\\m2\\juice\\41f619d61b99', 'win32'), 'MARKET'), 'm2');
  assert.equal(constant(launcherFor('/home/a/.claude/plugins/cache/m3/juice/1.0.0'), 'MARKET'), 'm3');
  // A checkout, even one with juice in its path, is not a plugin version folder.
  for (const checkout of ['/home/a/code/juice', '/home/a/dev/juice/main']) {
    assert.equal(constant(launcherFor(checkout), 'PINNED'), checkout);
    assert.equal(constant(launcherFor(checkout), 'MARKET'), null);
  }
});

test('a backslash in a Linux or macOS folder name stays a backslash; only Windows paths get slashes', () => {
  assert.equal(fwd('/home/a/we\\ird/.claude', 'linux'), '/home/a/we\\ird/.claude');
  assert.equal(fwd('C:\\Users\\a\\.claude', 'win32'), 'C:/Users/a/.claude');
  assert.equal(constant(launcherFor('/home/a/we\\ird/juice', 'darwin'), 'PINNED'), '/home/a/we\\ird/juice');
});

// Final review (1.4.1): setup wrote the launcher before saving the old status line, so a save that failed left the
// launcher pointing at this copy of juice while settings.json still pointed elsewhere.
test('a backup juice cannot save leaves the launcher as it was, or absent on a first setup', () => {
  for (const launcher of ['an older launcher', null]) {
    const d = tmp(), p = paths({ CLAUDE_CONFIG_DIR: d });
    writeFileSync(join(d, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: 'other' } }));
    if (launcher) writeFileSync(p.launcherFile, launcher);
    writeFileSync(join(d, 'a-file'), '');
    const blocked = { ...p, backupFile: join(d, 'a-file', 'juice-backup.json') }; // a folder inside a file: never made
    assert.throws(() => install(blocked, { pluginRoot: ROOT.replaceAll('\\', '/') }));
    let now = null;
    try { now = readFileSync(p.launcherFile, 'utf8'); } catch {}
    assert.equal(now, launcher);
  }
});

// One look at the Install, in every state setup acts on and the doctor reports.
test('inspectInstall names whose status line it is, and what its launcher and backup look like', () => {
  const look = ({ settings, launcher, backup, store }) => {
    const d = tmp(), p = paths({ CLAUDE_CONFIG_DIR: d });
    if (settings !== undefined) writeFileSync(p.claudeSettings, typeof settings === 'string' ? settings : JSON.stringify(settings(p)));
    if (launcher !== undefined) writeFileSync(p.launcherFile, launcher);
    if (backup !== undefined) writeFileSync(p.backupFile, backup);
    for (const [market, version] of store ?? []) {
      mkdirSync(join(d, 'plugins', 'cache', market, 'juice', version, 'bin'), { recursive: true });
      writeFileSync(join(d, 'plugins', 'cache', market, 'juice', version, 'bin', 'juice-statusline.js'), '');
    }
    return inspectInstall(p, { platform: 'linux', env: {} });
  };
  const line = (command) => () => ({ statusLine: { type: 'command', command } });
  const ours = (pre = '') => (p) => ({ statusLine: { type: 'command', command: `${pre}node "${fwd(p.launcherFile)}"` } });

  assert.equal(look({}).owner, 'none');
  assert.equal(look({ settings: line('node old.js') }).owner, 'other');
  assert.equal(look({ settings: line('node "/far/away/juice-statusline.mjs"') }).owner, 'elsewhere');
  let s = look({ settings: ours() });
  assert.deepEqual([s.owner, s.current, s.pinGone], ['here', true, false]);
  s = look({ settings: ours('PATH="/no/such/node/folder:$PATH" ') });
  assert.deepEqual([s.owner, s.current, s.pinGone], ['here', false, true], 'an older way of finding Node, and that Node is gone');

  s = look({ settings: '{ "statusLine": ' });
  assert.deepEqual([s.owner, s.settings, s.error?.constructor], [null, null, Error], 'a mistake in settings.json comes back, never thrown');
  s = look({ settings: () => ({ statusLine: 'echo hi' }) });
  assert.deepEqual([s.owner, s.restorable], ['other', false], 'a text line is no object: restore would never put it back');
  assert.equal(look({ settings: line('node old.js') }).restorable, true);

  assert.deepEqual(look({}).launcher.text, null);
  s = look({ launcher: 'const OTHER = 1;' }).launcher;
  assert.deepEqual([s.pinned, s.market, s.found], [null, null, false], 'damaged or from before 0.2.1');
  s = look({ launcher: 'const MARKET = "m";', store: [['m', '1.2.3']] }).launcher;
  assert.deepEqual([s.found, s.runs, s.off, s.movedTo], [true, '1.2.3', false, null]);
  s = look({ launcher: 'const MARKET = "m";', store: [['m', '1.2.3']], settings: () => ({ enabledPlugins: { 'juice@m': false } }) }).launcher;
  assert.equal(s.off, true, 'turned off in /plugin');
  s = look({ launcher: 'const MARKET = "old";', store: [['new', '1.0.0']] }).launcher;
  assert.deepEqual([s.found, s.movedTo], [false, 'new'], 'the marketplace was renamed');
  assert.equal(look({ launcher: 'const PINNED = "D:/shared/plugins/cache/m/juice/1.3.1";' }).launcher.stuck, true);
  assert.equal(look({ launcher: 'const PINNED = "/home/a/code/juice";' }).launcher.stuck, false, 'a checkout pinned on purpose');

  assert.deepEqual(look({}).backup, { there: false, value: null, usable: false });
  assert.equal(look({ backup: '{"statusLine":null}' }).backup.usable, true);
  assert.equal(look({ backup: '{"statusLine":{"command":"x"}}' }).backup.usable, true);
  for (const b of ['{"statusLine":"x"}', '"x"', '5', '{', '{}']) {
    const { there, usable } = look({ backup: b }).backup;
    assert.deepEqual([there, usable], [true, false], b);
  }
});

// H2: shell metacharacters in PATH, node path, or launcher path must never pass as juice's own command.
test('isJuice rejects shell metacharacters and triggers overrides() and non-here in inspectInstall()', () => {
  const d = tmp(), p = paths({ CLAUDE_CONFIG_DIR: d });
  const launcher = fwd(p.launcherFile);
  const malicious = [
    `PATH="$(echo side_effect)" node "${launcher}"`,
    `PATH="$(echo side_effect):$PATH" node "${launcher}"`,
    `PATH="\`id\`:$PATH" node "${launcher}"`,
    `PATH="/bin;evil:$PATH" node "${launcher}"`,
    `PATH="/bin|evil:$PATH" node "${launcher}"`,
    `PATH="/bin<x:$PATH" node "${launcher}"`,
    `PATH="/bin>x:$PATH" node "${launcher}"`,
    `PATH="/bin\\x:$PATH" node "${launcher}"`,
    `PATH="/bin%x:$PATH" node "${launcher}"`,
    `PATH="/bin!x:$PATH" node "${launcher}"`,
    `x;echo;/node "${launcher}"`,
    `$(id)/node "${launcher}"`,
    `"/tmp/a$(id)/node" "${launcher}"`,
    `node "/tmp/a$(id)/juice-statusline.mjs"`,
    `node "/tmp/a\`id\`/juice-statusline.mjs"`,
    `node "/tmp/a!b/juice-statusline.mjs"`,
    `node "/tmp/a%b/juice-statusline.mjs"`,
    `node\n"${launcher}"`,
    `node "/tmp/a\r/juice-statusline.mjs"`,
    `node "/tmp/a\0/juice-statusline.mjs"`,
  ];
  const proj = tmp();
  mkdirSync(join(proj, '.claude'), { recursive: true });
  for (const command of malicious) {
    assert.equal(isJuice({ command }), false, command);
    writeFileSync(p.claudeSettings, JSON.stringify({ statusLine: { type: 'command', command } }));
    assert.equal(inspectInstall(p, { platform: 'linux', env: {} }).owner, 'other', command);
    writeFileSync(join(proj, '.claude', 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command } }));
    const warn = overrides(p, {}, proj, 'linux');
    assert.equal(warn.length, 1, `overrides() should warn for: ${command}`);
  }
});

// H3: launcher pins JUICE_HOST and detectHost checks unmistakable plugin roots before ambient config env vars.
test('Claude launcher pins JUICE_HOST=claude against ambient AGY env, and detectHost prioritizes plugin roots', () => {
  const { d, p } = installed();
  const r = spawnSync(process.execPath, [p.launcherFile], {
    input: busyText,
    encoding: 'utf8',
    env: cleanEnv(d, { AGY_CONFIG_DIR: tmp(), JUICE_HOST: 'antigravity', NO_COLOR: '1' }),
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Session/, 'Claude launcher still runs Claude mode');

  assert.equal(isClaudePluginRoot('/home/u/.claude/plugins/cache/mkt/juice/1.2.3'), true);
  assert.equal(isClaudePluginRoot('C:\\Users\\u\\.claude\\plugins\\cache\\mkt\\juice'), true);
  assert.equal(isClaudePluginRoot('/home/u/code/juice'), false);

  assert.equal(isAgyPluginRoot('/home/u/.agents/plugins/juice'), true);
  assert.equal(isAgyPluginRoot('/home/u/.agent/plugins/juice'), true);
  assert.equal(isAgyPluginRoot('/custom/agy/plugins/juice', { AGY_GLOBAL_CONFIG_DIR: '/custom/agy' }), true);
  assert.equal(isAgyPluginRoot('/custom/agy/plugins/juice/sub', { AGY_GLOBAL_CONFIG_DIR: '/custom/agy' }), false);

  // Unmistakable plugin roots beat ambient CLAUDE_CONFIG_DIR / AGY_CONFIG_DIR.
  assert.equal(detectHost({ CLAUDE_CONFIG_DIR: '/tmp/c' }, { pluginRoot: '/home/u/.gemini/config/plugins/juice' }), 'antigravity');
  assert.equal(detectHost({ CLAUDE_CONFIG_DIR: '/tmp/c' }, { pluginRoot: '/home/u/.agents/plugins/juice' }), 'antigravity');
  assert.equal(detectHost({ CLAUDE_CONFIG_DIR: '/tmp/c', AGY_GLOBAL_CONFIG_DIR: '/custom/agy' }, { pluginRoot: '/custom/agy/plugins/juice' }), 'antigravity');
  assert.equal(detectHost({ AGY_CONFIG_DIR: '/tmp/a' }, { pluginRoot: '/home/u/.claude/plugins/cache/m/juice/1.0.0' }), 'claude');
  assert.equal(detectHost({ AGY_GLOBAL_CONFIG_DIR: '/tmp/g' }), 'antigravity');
  // Explicit JUICE_HOST and stdin.product still win over plugin root.
  assert.equal(detectHost({ JUICE_HOST: 'claude' }, { pluginRoot: '/home/u/.gemini/config/plugins/juice' }), 'claude');
  assert.equal(detectHost({ JUICE_HOST: 'antigravity' }, { pluginRoot: '/home/u/.claude/plugins/cache/m/juice/1.0.0' }), 'antigravity');
  assert.equal(detectHost({}, { pluginRoot: '/home/u/.claude/plugins/cache/m/juice/1.0.0', stdin: { product: 'antigravity' } }), 'antigravity');
});

// M1: all four Antigravity plugin roots agree across launcher-file, launcher, setup, and inspectInstall.
test('Antigravity plugin store layout works for .gemini/config, .agents, .agent, and custom globalConfig', () => {
  const home = tmp();
  const agyDir = join(home, 'agy-cli');
  const customGlobal = join(home, 'custom-global');
  mkdirSync(agyDir, { recursive: true });
  mkdirSync(customGlobal, { recursive: true });

  const roots = [
    { label: '.gemini/config', dir: join(home, '.gemini', 'config', 'plugins', 'juice'), globalDir: join(home, '.gemini', 'config') },
    { label: '.agents', dir: join(home, '.agents', 'plugins', 'juice'), globalDir: customGlobal },
    { label: '.agent', dir: join(home, '.agent', 'plugins', 'juice'), globalDir: customGlobal },
    { label: 'custom globalConfig', dir: join(customGlobal, 'plugins', 'juice'), globalDir: customGlobal },
  ];

  for (const { label, dir, globalDir } of roots) {
    mkdirSync(join(dir, 'bin'), { recursive: true });
    writeFileSync(join(dir, 'bin', 'juice-statusline.js'), '');
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ version: '1.9.9' }));
    mkdirSync(globalDir, { recursive: true });
    writeFileSync(join(globalDir, 'config.json'), JSON.stringify({ plugins: { juice: { enabled: true } } }));

    const cfgDir = tmp();
    const env = { AGY_CONFIG_DIR: cfgDir, AGY_GLOBAL_CONFIG_DIR: globalDir, JUICE_HOST: 'antigravity' };
    const p = paths(env);
    assert.equal(agyPluginOf(dir, globalDir), 'juice', label);

    install(p, { pluginRoot: dir, platform: process.platform, env });
    const ltext = readFileSync(p.launcherFile, 'utf8');
    assert.equal(constant(ltext, 'HOST'), 'antigravity', label);
    assert.equal(constant(ltext, 'AGY_PLUGIN'), 'juice', label);
    assert.equal(constant(ltext, 'PINNED'), null, label);

    const ins = inspectInstall(p, { platform: process.platform, env });
    assert.equal(ins.launcher.found, true, label);
    assert.equal(ins.launcher.runs, '1.9.9', label);
    assert.equal(ins.launcher.off, false, label);
    assert.equal(ins.launcher.stuck, false, label);
    assert.equal(ins.launcher.wrongHost, false, label);

    // Turning off in config.json disables all 4 roots.
    writeFileSync(join(globalDir, 'config.json'), JSON.stringify({ plugins: { juice: { enabled: false } } }));
    assert.equal(turnedOff(cfgDir, null, 'juice', globalDir), true, label);
    assert.equal(inspectInstall(p, { platform: process.platform, env }).launcher.off, true, label);

    // A launcher that erroneously pinned any of these plugin store roots is flagged as stuck.
    writeFileSync(p.launcherFile, `const HOST = "antigravity";\nconst PINNED = ${JSON.stringify(fwd(dir))};`);
    assert.equal(inspectInstall(p, { platform: process.platform, env }).launcher.stuck, true, `${label} pinned is stuck`);
  }
});

// M8: inspectInstall reports wrongHost when launcher HOST differs from p.host.
test('inspectInstall flags wrongHost when launcher targets the other host', () => {
  const d = tmp();
  const pClaude = paths({ CLAUDE_CONFIG_DIR: d });
  writeFileSync(pClaude.launcherFile, launcherFor('/home/u/code/juice', 'linux', 'antigravity'));
  assert.equal(inspectInstall(pClaude, { platform: 'linux', env: {} }).launcher.wrongHost, true);

  const pAgy = paths({ AGY_CONFIG_DIR: d });
  writeFileSync(pAgy.launcherFile, launcherFor('/home/u/code/juice', 'linux', 'claude'));
  assert.equal(inspectInstall(pAgy, { platform: 'linux', env: {} }).launcher.wrongHost, true);

  writeFileSync(pAgy.launcherFile, launcherFor('/home/u/code/juice', 'linux', 'antigravity'));
  assert.equal(inspectInstall(pAgy, { platform: 'linux', env: {} }).launcher.wrongHost, false);
});

// L3: SHELL_UNSAFE rejects !, \r, \n, \0 and nodeCommand skips PATH dirs with !.
test('setup rejects ! and control chars in launcher path, and nodeCommand skips unsafe PATH dirs', () => {
  for (const bad of ['a!b', 'a\rb', 'a\nb', 'a\0b']) {
    const p = { ...paths({ CLAUDE_CONFIG_DIR: tmp() }), launcherFile: `/tmp/${bad}/juice-statusline.mjs` };
    assert.throws(() => install(p, { pluginRoot: ROOT.replaceAll('\\', '/'), platform: 'linux', env: {} }), /would break the status line/);
  }
  const bangBin = join(tmp(), 'node!bin');
  mkdirSync(bangBin, { recursive: true });
  writeFileSync(join(bangBin, 'node'), '');
  const cmd = juiceCommand('/tmp/c/juice-statusline.mjs', { platform: 'linux', env: { PATH: bangBin.replaceAll('\\', '/') } });
  assert.equal(cmd, 'node "/tmp/c/juice-statusline.mjs"');
});

// L5: Antigravity setup strips leftover refreshInterval instead of saying Nothing changed.
test('Antigravity setup strips leftover refreshInterval from a current status line', () => {
  const d = tmp();
  const env = { AGY_CONFIG_DIR: d, JUICE_HOST: 'antigravity' };
  const p = paths(env);
  install(p, { pluginRoot: ROOT, platform: process.platform, env });
  const saved = JSON.parse(readFileSync(p.claudeSettings, 'utf8'));
  writeFileSync(p.claudeSettings, JSON.stringify({ ...saved, statusLine: { ...saved.statusLine, refreshInterval: 60 } }));
  const out = install(p, { pluginRoot: ROOT, platform: process.platform, env }).join('\n');
  assert.doesNotMatch(out, /Nothing changed/);
  assert.equal('refreshInterval' in JSON.parse(readFileSync(p.claudeSettings, 'utf8')).statusLine, false);
  const again = install(p, { pluginRoot: ROOT, platform: process.platform, env }).join('\n');
  assert.match(again, /Nothing changed/);
});

// L7: when writeSettings fails, setup rolls back newly created backup and restores renamed aside backup.
test('setup rolls back backup creation and aside rename if saving settings.json fails', (t) => {
  // First setup: no backup existed before; settings path is blocked by a file so writeSettings fails.
  const d1 = tmp(), p1 = paths({ CLAUDE_CONFIG_DIR: d1 });
  const blocked1 = { ...p1, claudeSettings: join(d1, 'blocker', 'settings.json') };
  writeFileSync(join(d1, 'blocker'), '');
  assert.throws(() => install(blocked1, { pluginRoot: ROOT.replaceAll('\\', '/') }));
  assert.equal(existsSync(p1.backupFile), false, 'newly created backup rolled back');
  assert.equal(existsSync(p1.launcherFile), false, 'newly created launcher rolled back');
  assert.equal(existsSync(p1.cliLauncherFile), false, 'newly created CLI launcher rolled back');

  // Stale backup with --yes: old backup was renamed aside, new backup written, then writeSettings fails -> old backup restored.
  const d2 = tmp(), p2 = paths({ CLAUDE_CONFIG_DIR: d2 });
  const origBackup = JSON.stringify({ statusLine: { type: 'command', command: 'very-old' }, savedAt: '2026-01-01T00:00:00Z' });
  writeFileSync(p2.backupFile, origBackup);
  writeFileSync(p2.claudeSettings, JSON.stringify({ statusLine: { type: 'command', command: 'newer-other' } }));
  const realRename = fs.renameSync;
  t.mock.method(fs, 'renameSync', function (from, to) {
    if (String(to) === p2.claudeSettings) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
    return realRename.call(this, from, to);
  });
  syncBuiltinESMExports();
  try {
    assert.throws(() => install(p2, { pluginRoot: ROOT.replaceAll('\\', '/'), yes: true }), /disk full/);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  assert.equal(readFileSync(p2.backupFile, 'utf8'), origBackup, 'aside backup restored to juice-backup.json');
  assert.equal(readdirSync(d2).some((f) => /^juice-backup-\d+\.json$/.test(f)), false, 'no leftover aside backup file');
  assert.equal(existsSync(p2.launcherFile), false, 'newly created launcher rolled back');
  assert.equal(existsSync(p2.cliLauncherFile), false, 'newly created CLI launcher rolled back');
});

// L22: upgradeLauncher compares launcherTarget case-insensitively on Windows.
test('upgradeLauncher treats Windows launcher targets differing only in case as the same target', () => {
  const d = tmp(), p = paths({ CLAUDE_CONFIG_DIR: d });
  const lower = 'c:/users/test/juice';
  const upper = 'C:/Users/Test/juice';
  writeFileSync(p.launcherFile, `const PINNED = "${lower}";\n// outdated template\n`);
  utimesSync(p.launcherFile, new Date(0), new Date(0));
  assert.equal(upgradeLauncher(p, upper, 'win32'), true);
  const updated = readFileSync(p.launcherFile, 'utf8');
  assert.equal(constant(updated, 'PINNED'), upper);
  assert.doesNotMatch(updated, /outdated template/);
});

// L28: setup passes the platform option to launcherFor instead of process.platform.
test('install passes the platform option to launcherFor', () => {
  const dWin = tmp(), pWin = paths({ CLAUDE_CONFIG_DIR: dWin });
  install(pWin, { pluginRoot: 'C:\\Users\\a\\code\\juice', platform: 'win32', env: {} });
  assert.equal(constant(readFileSync(pWin.launcherFile, 'utf8'), 'PINNED'), 'C:/Users/a/code/juice');

  const dLin = tmp(), pLin = paths({ CLAUDE_CONFIG_DIR: dLin });
  install(pLin, { pluginRoot: '/home/a/we\\ird/juice', platform: 'linux', env: {} });
  assert.equal(constant(readFileSync(pLin.launcherFile, 'utf8'), 'PINNED'), '/home/a/we\\ird/juice');
});

test('isJuice accepts real quoted Windows and POSIX paths with apostrophes, ampersands, and parentheses while rejecting metacharacters', () => {
  assert.equal(isJuice({ command: 'node "C:/Users/O\'Brien/.claude/juice-statusline.mjs"' }), true);
  assert.equal(isJuice({ command: '"C:/Program Files (x86)/nodejs/node.exe" "C:/Users/me (work)/.claude/juice-statusline.mjs"' }), true);
  assert.equal(isJuice({ command: 'PATH="/tmp/Zoë O\'Brien & Co (1)/old-node/bin:$PATH" node "/tmp/Zoë O\'Brien & Co (1)/.claude/juice-statusline.mjs"' }), true);
  assert.equal(isJuice({ command: 'PATH="$(echo side_effect):$PATH" node "/home/u/.claude/juice-statusline.mjs"' }), false);
  assert.equal(isJuice({ command: 'x;echo;/node "/home/u/.claude/juice-statusline.mjs"' }), false);
});

test('setup writes standalone CLI launcher juice.mjs that runs commands, survives plugin updates, and is removed by restore', () => {
  const d = tmp();
  const v1 = join(d, 'plugins', 'cache', 'mkt', 'juice', '1.0.0');
  const v2 = join(d, 'plugins', 'cache', 'mkt', 'juice', '2.0.0');
  for (const f of ['bin', 'src', 'package.json']) cpSync(join(ROOT, f), join(v1, f), { recursive: true });
  const p = paths({ CLAUDE_CONFIG_DIR: d });
  install(p, { pluginRoot: v1.replaceAll('\\', '/') });

  assert.match(p.cliLauncherFile, /juice\.mjs$/);
  const src = readFileSync(p.cliLauncherFile, 'utf8');
  assert.ok(src.startsWith('#!/usr/bin/env node\n'), 'has node shebang');
  assert.equal(constant(src, 'MARKET'), 'mkt');

  // Runs CLI commands end-to-end.
  const r1 = node([p.cliLauncherFile, 'status', '--json'], d);
  assert.equal(r1.status, 0, r1.stderr);
  assert.equal(JSON.parse(r1.stdout).host, 'claude');

  // Follows a plugin update when 1.0.0 is orphaned and 2.0.0 is installed.
  for (const f of ['bin', 'src', 'package.json']) cpSync(join(ROOT, f), join(v2, f), { recursive: true });
  writeFileSync(join(v1, '.orphaned_at'), '2026-12-26T00:00:00Z');
  const r2 = node([p.cliLauncherFile, 'get'], d);
  assert.equal(r2.status, 0, r2.stderr);
  assert.equal(JSON.parse(r2.stdout).layout, 'bar');

  // Turned off in /plugin: exits non-zero on stderr rather than printing status-line text to stdout.
  const s = JSON.parse(readFileSync(join(d, 'settings.json'), 'utf8'));
  writeFileSync(join(d, 'settings.json'), JSON.stringify({ ...s, enabledPlugins: { 'juice@mkt': false } }));
  const off = node([p.cliLauncherFile, 'status'], d);
  assert.equal(off.status, 1);
  assert.equal(off.stdout, '');
  assert.match(off.stderr, /turned off/);

  // Re-enable, then restore removes both launchers.
  writeFileSync(join(d, 'settings.json'), JSON.stringify(s));
  restore(p);
  assert.equal(existsSync(p.launcherFile), false);
  assert.equal(existsSync(p.cliLauncherFile), false);
});

test('standalone CLI launcher reports missing plugin on stderr with exit code 1', () => {
  const d = tmp();
  const shim = join(d, 'juice.mjs');
  writeFileSync(shim, cliLauncherFor(join(d, 'plugins', 'cache', 'mkt', 'juice', '2.0.0').replaceAll('\\', '/')));
  const r = node([shim, 'status'], d);
  assert.equal(r.status, 1);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /not installed/);
});

test('Antigravity CLI launcher defaults to antigravity host and honours explicit --host claude override', () => {
  const dAgy = tmp(), dClaude = tmp();
  const pAgy = paths({ AGY_CONFIG_DIR: dAgy, AGY_GLOBAL_CONFIG_DIR: dAgy }, { host: 'antigravity' });
  install(pAgy, { pluginRoot: ROOT.replaceAll('\\', '/') });
  const env = { ...cleanEnv(dClaude), AGY_CONFIG_DIR: dAgy, AGY_GLOBAL_CONFIG_DIR: dAgy };

  const rAgy = spawnSync(process.execPath, [pAgy.cliLauncherFile, 'status', '--json'], { encoding: 'utf8', env });
  assert.equal(rAgy.status, 0, rAgy.stderr);
  assert.equal(JSON.parse(rAgy.stdout).host, 'antigravity');

  const rClaude = spawnSync(process.execPath, [pAgy.cliLauncherFile, '--host', 'claude', 'status', '--json'], { encoding: 'utf8', env });
  assert.equal(rClaude.status, 0, rClaude.stderr);
  assert.equal(JSON.parse(rClaude.stdout).host, 'claude');
});

test('upgradeLauncher backfills missing juice.mjs for matching installs and leaves other installs untouched', () => {
  const d1 = tmp(), p1 = paths({ CLAUDE_CONFIG_DIR: d1 });
  writeFileSync(p1.launcherFile, `const PINNED = ${JSON.stringify(fwd(ROOT))};\n// old\n`);
  utimesSync(p1.launcherFile, new Date(0), new Date(0));
  assert.equal(existsSync(p1.cliLauncherFile), false);
  assert.equal(upgradeLauncher(p1, ROOT), true);
  assert.equal(existsSync(p1.cliLauncherFile), true);
  assert.match(readFileSync(p1.cliLauncherFile, 'utf8'), /juice\.js/);

  // Status line launcher points to another copy of juice: do not overwrite cliLauncherFile.
  const d2 = tmp(), p2 = paths({ CLAUDE_CONFIG_DIR: d2 });
  writeFileSync(p2.launcherFile, 'const PINNED = "/somewhere/else/juice";\n// old\n');
  utimesSync(p2.launcherFile, new Date(0), new Date(0));
  assert.equal(upgradeLauncher(p2, ROOT), true);
  assert.equal(existsSync(p2.cliLauncherFile), false);
});
