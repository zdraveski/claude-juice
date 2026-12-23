// Antigravity CLI host support: stdin quota mapping, paths, launcher, setup/restore, doctor, and status line rendering.
import { NOW, strip } from './helpers.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, cpSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { paths, detectHost, isAgyPluginRoot } from '../plugin/src/paths.js';
import { normalize, agyGroupOf, agyQuotaLimits } from '../plugin/src/data.js';
import { remember } from '../plugin/src/lastseen.js';
import { runStatusLine } from '../plugin/src/statusline.js';
import { main } from '../plugin/src/cli.js';
import { install, restore, matchRefresh, overrides } from '../plugin/src/setup.js';
import { doctor } from '../plugin/src/doctor.js';
import { launcherFor, constant, agyPluginOf, upgradeLauncher } from '../plugin/src/launcher-file.js';
import { resolveTarget, turnedOff } from '../plugin/bin/launcher.js';
import { vis } from '../plugin/src/render/ansi.js';
import { addBadge } from '../plugin/src/badges.js';

const ROOT = fileURLToPath(new URL('../plugin', import.meta.url)).replace(/[\\/]$/, '');
const { version } = JSON.parse(readFileSync(new URL('../plugin/package.json', import.meta.url), 'utf8'));

const tmp = (prefix = 'juice-agy-') => mkdtempSync(join(tmpdir(), prefix));

const agyPayload = (extra = {}) => ({
  cwd: '/home/user/project',
  session_id: 'conv-1',
  conversation_id: 'conv-1',
  product: 'antigravity',
  version: '1.5.22',
  model: {
    id: 'Gemini 4 Neon (High)',
    display_name: 'Gemini 4 Neon (High)',
    effort: 'high',
  },
  workspace: { current_dir: '/home/user/project', project_dir: '/home/user/project' },
  context_window: {
    used_percentage: 32.4,
    remaining_percentage: 67.6,
    context_window_size: 1048576,
  },
  quota: {
    'gemini-5h': {
      remaining_fraction: 0.72,
      reset_time: new Date(NOW.getTime() + 2 * 3600e3).toISOString(),
      reset_in_seconds: 7200,
    },
    'gemini-weekly': {
      remaining_fraction: 0.85,
      reset_time: new Date(NOW.getTime() + 4 * 86400e3).toISOString(),
      reset_in_seconds: 4 * 86400,
    },
    '3p-5h': {
      remaining_fraction: 0.40,
      reset_time: new Date(NOW.getTime() + 3600e3).toISOString(),
      reset_in_seconds: 3600,
    },
    '3p-weekly': {
      remaining_fraction: 0.55,
      reset_time: new Date(NOW.getTime() + 3 * 86400e3).toISOString(),
      reset_in_seconds: 3 * 86400,
    },
  },
  plan_tier: 'Pro',
  terminal_width: 110,
  cost: { total_usd: 0.42, subagent_usd: 0, estimated: true },
  ...extra,
});

test('host detection identifies Antigravity from stdin, env, or plugin install path', () => {
  assert.equal(detectHost({}), 'claude');
  assert.equal(detectHost({ CLAUDE_CONFIG_DIR: '/tmp/c', AGY_CONFIG_DIR: '/tmp/a' }), 'claude');
  assert.equal(detectHost({ AGY_CONFIG_DIR: '/tmp/a' }), 'antigravity');
  assert.equal(detectHost({ JUICE_HOST: 'antigravity', CLAUDE_CONFIG_DIR: '/tmp/c' }), 'antigravity');
  assert.equal(detectHost({ CLAUDE_CONFIG_DIR: '/tmp/c' }, { stdin: { product: 'antigravity' } }), 'antigravity');
  assert.equal(isAgyPluginRoot('/home/u/.gemini/config/plugins/juice'), true);
  assert.equal(isAgyPluginRoot('C:\\Users\\u\\.gemini\\config\\plugins\\juice'), true);
  assert.equal(isAgyPluginRoot('/home/u/.claude/plugins/cache/m/juice/1.0.0'), false);
  assert.equal(detectHost({}, { pluginRoot: '/home/u/.gemini/config/plugins/juice' }), 'antigravity');
  assert.equal(detectHost({ CLAUDE_CONFIG_DIR: '/tmp/c' }, { pluginRoot: '/home/u/.gemini/config/plugins/juice' }), 'antigravity');
  assert.equal(detectHost({ AGY_CONFIG_DIR: '/tmp/a' }, { pluginRoot: '/home/u/.claude/plugins/cache/m/juice/1.0.0' }), 'claude');
  assert.equal(detectHost({ AGY_GLOBAL_CONFIG_DIR: '/srv/agy-global' }, { pluginRoot: '/srv/agy-global/plugins/juice' }), 'antigravity');
});

test('agyGroupOf distinguishes Gemini models from Claude/GPT third-party models', () => {
  for (const name of ['Gemini 4 Neon (High)', 'Gemini 4 Carbon (Medium)', 'Gemini 4 Hydrogen', 'Orchestrator (Neon)']) {
    assert.equal(agyGroupOf({ id: name, display_name: name }), 'gemini', name);
  }
  for (const name of ['Claude Opus 5.5', 'Claude Sonnet 5.5', 'GPT-5', 'o3-pro']) {
    assert.equal(agyGroupOf({ id: name, display_name: name }), '3p', name);
  }
});

test('normalize maps Antigravity Gemini quota, effort, cost, model name, and hides Fable', () => {
  const fetched = { fable: { used: 41, resetsAt: new Date(NOW.getTime() + 86400e3).toISOString() } };
  const d = normalize(agyPayload(), { fetched }, NOW);
  assert.equal(d.host, 'antigravity');
  assert.equal(d.account, 'subscriber');
  assert.deepEqual(d.model, { name: 'Gemini 4 Neon', isFable: false });
  assert.equal(d.effort, 'high');
  assert.equal(d.memoryUsed, 32);
  assert.equal(d.costUsd, 0.42);
  assert.equal(d.limits.session.used, 28);
  assert.equal(d.limits.session.windowSec, 18000);
  assert.equal(d.limits.session.resetsAt.getTime(), NOW.getTime() + 2 * 3600e3);
  assert.equal(d.limits.week.used, 15);
  assert.equal(d.limits.week.windowSec, 604800);
  assert.equal(d.limits.fable, undefined, 'Fable slot is hidden on Antigravity');
});

test('normalize switches to 3p quota buckets when active model is Claude or GPT', () => {
  const d = normalize(agyPayload({
    model: { id: 'Claude Opus 5.5', display_name: 'Claude Opus 5.5', effort: 'medium' },
  }), {}, NOW);
  assert.equal(d.model.name, 'Claude Opus 5.5');
  assert.equal(d.effort, 'medium');
  assert.equal(d.limits.session.used, 60);
  assert.equal(d.limits.week.used, 45);
});

test('Antigravity quota handles reset_in_seconds fallback, missing reset time, disabled buckets, and group fallback', () => {
  const onlySeconds = agyPayload({
    quota: {
      'gemini-5h': { remaining_fraction: 0.9, reset_in_seconds: 1800 },
      'gemini-weekly': { remaining_fraction: 1 },
    },
  });
  const d1 = normalize(onlySeconds, {}, NOW);
  assert.equal(d1.limits.session.used, 10);
  assert.equal(d1.limits.session.resetsAt.getTime(), NOW.getTime() + 1800e3);
  assert.equal(d1.limits.week.used, 0);
  assert.equal(d1.limits.week.resetsAt, null);

  const disabledAndFallback = agyPayload({
    model: { id: 'Claude Sonnet 5.5', display_name: 'Claude Sonnet 5.5' },
    quota: {
      '3p-5h': { remaining_fraction: 0.1, disabled: true },
      'gemini-weekly': { remaining_fraction: 0.8, reset_time: new Date(NOW.getTime() + 86400e3).toISOString() },
    },
  });
  const q = agyQuotaLimits(disabledAndFallback, NOW);
  assert.equal(q.group, 'gemini');
  assert.equal(q.week.used, 20);
  assert.equal(q.session, undefined);
});

test('Antigravity lastseen keeps Gemini and 3p groups isolated', () => {
  const dir = tmp();
  const p = paths({ AGY_CONFIG_DIR: dir });
  const gPayload = agyPayload();
  const gSeen = remember(gPayload, p, NOW);
  assert.equal(normalize(gPayload, { lastSeen: gSeen }, NOW).limits.session.used, 28);

  // Switching to Claude with 100% remaining (0% used, no reset time) must not inherit Gemini's 28%.
  const cPayload = agyPayload({
    model: { id: 'Claude Opus 5.5', display_name: 'Claude Opus 5.5' },
    quota: {
      'gemini-5h': gPayload.quota['gemini-5h'],
      '3p-5h': { remaining_fraction: 1 },
      '3p-weekly': { remaining_fraction: 1 },
    },
  });
  const cSeen = remember(cPayload, p, NOW);
  const cd = normalize(cPayload, { lastSeen: cSeen }, NOW);
  assert.equal(cd.limits.session.used, 0);
  assert.equal(cd.limits.week.used, 0);

  // Fresh reading without reset_time must replace prior saved quota instead of resurrecting stale 28%.
  const refreshed = agyPayload({
    session_id: 'conv-2',
    quota: {
      'gemini-5h': { remaining_fraction: 0.05 },
      'gemini-weekly': { remaining_fraction: 1 },
    },
  });
  const rSeen = remember(refreshed, p, NOW);
  const rd = normalize(refreshed, { lastSeen: rSeen }, NOW);
  assert.equal(rd.limits.session.used, 95);
  assert.equal(rd.limits.week.used, 0);

  // Expired or stale idle-window readings must not overwrite newer live quota in lastseen.json.
  const dir2 = tmp();
  const p2 = paths({ AGY_CONFIG_DIR: dir2 });
  const live = agyPayload({
    session_id: 'win-b',
    quota: {
      'gemini-5h': { remaining_fraction: 0.2, reset_time: new Date(NOW.getTime() + 4 * 3600e3).toISOString() },
    },
  });
  remember(live, p2, NOW);
  const expired = agyPayload({
    session_id: 'win-a',
    quota: {
      'gemini-5h': { remaining_fraction: 0.9, reset_time: new Date(NOW.getTime() - 600e3).toISOString() },
    },
  });
  const afterExp = remember(expired, p2, NOW);
  assert.equal(afterExp.groups.gemini.session.saved.used, 80);

  // Legacy pre-group lastseen.json without groups does not leak into Antigravity groups.
  const dir3 = tmp();
  const p3 = paths({ AGY_CONFIG_DIR: dir3 });
  mkdirSync(p3.cacheDir, { recursive: true });
  writeFileSync(join(p3.cacheDir, 'lastseen.json'), JSON.stringify({
    fiveHour: { used: 77, resetsAt: NOW.getTime() + 3600e3 },
    at: NOW.getTime(),
  }));
  const migrated = remember(agyPayload({ quota: { '3p-5h': { remaining_fraction: 0.9, reset_time: new Date(NOW.getTime() + 3600e3).toISOString() } }, model: { id: 'Claude Opus 5.5', display_name: 'Claude Opus 5.5' } }), p3, NOW);
  assert.equal(Math.round(migrated.groups['3p'].session.saved.used), 10);
  assert.equal(migrated.groups.gemini, undefined);
});

test('runStatusLine on Antigravity uses terminal_width over COLUMNS, renders batteries, and never spawns Fable refresh', async () => {
  const dir = tmp();
  writeFileSync(join(dir, 'juice.json'), JSON.stringify({ fable: 'on', motion: 'on' }));
  const calls = [];
  const out = await runStatusLine({
    stdinText: JSON.stringify(agyPayload({ terminal_width: 58 })),
    env: { AGY_CONFIG_DIR: dir, JUICE_HOST: 'antigravity', COLUMNS: '200', NO_COLOR: '1' },
    now: NOW,
    platform: 'win32',
    spawnDetached: (a) => calls.push(a),
  });
  const clean = strip(out);
  assert.ok(vis(out) <= 58, `expected rendered width <= 58 (terminal_width), got ${vis(out)}: ${clean}`);
  assert.match(clean, /Session/);
  assert.doesNotMatch(clean, /Fable/);
  assert.equal(calls.length, 0, 'Antigravity never fetches Anthropic Fable endpoint');

  // Verify wider terminal_width renders full model + Session + Weekly.
  const wide = await runStatusLine({
    stdinText: JSON.stringify(agyPayload({ terminal_width: 110 })),
    env: { AGY_CONFIG_DIR: dir, JUICE_HOST: 'antigravity', COLUMNS: '40', NO_COLOR: '1' },
    now: NOW,
    platform: 'win32',
    spawnDetached: (a) => calls.push(a),
  });
  const wideClean = strip(wide);
  assert.ok(vis(wide) <= 110);
  assert.ok(vis(wide) > 58, 'terminal_width=110 overrides smaller COLUMNS=40');
  assert.match(wideClean, /Gemini 4 Neon/);
  assert.match(wideClean, /Session/);
  assert.match(wideClean, /Weekly/);

  // Verify refresh-badges spawns with --host antigravity.
  const p = paths({ AGY_CONFIG_DIR: dir, JUICE_HOST: 'antigravity' });
  addBadge(p, 'echo agy-badge');
  const badgeCalls = [];
  await runStatusLine({
    stdinText: JSON.stringify(agyPayload({ terminal_width: 110 })),
    env: { AGY_CONFIG_DIR: dir, JUICE_HOST: 'antigravity', NO_COLOR: '1' },
    now: NOW,
    platform: 'win32',
    spawnDetached: (a) => badgeCalls.push(a),
  });
  assert.equal(badgeCalls.length, 1);
  assert.equal(badgeCalls[0][0], '--host');
  assert.equal(badgeCalls[0][1], 'antigravity');
  assert.equal(badgeCalls[0][2], 'refresh-badges');
});

test('Antigravity setup, doctor, launcher resolution, disabled detection, and restore work end to end', async () => {
  const home = tmp('juice-agy-home-');
  const agyDir = join(home, '.gemini', 'antigravity-cli');
  const globalDir = join(home, '.gemini', 'config');
  const pluginDir = join(globalDir, 'plugins', 'juice');
  mkdirSync(agyDir, { recursive: true });
  for (const f of ['bin', 'src', 'package.json']) cpSync(join(ROOT, f), join(pluginDir, f), { recursive: true });

  const env = { AGY_CONFIG_DIR: agyDir, AGY_GLOBAL_CONFIG_DIR: globalDir, JUICE_HOST: 'antigravity' };
  const p = paths(env);
  assert.equal(p.host, 'antigravity');
  assert.equal(agyPluginOf(pluginDir.replaceAll('\\', '/')), 'juice');

  // Setup writes Antigravity statusLine without Claude-only refreshInterval.
  writeFileSync(join(agyDir, 'settings.json'), JSON.stringify({ altScreenMode: 'always' }));
  const setupLines = install(p, { pluginRoot: pluginDir, platform: process.platform, env });
  assert.match(setupLines.join('\n'), /Antigravity/);
  const saved = JSON.parse(readFileSync(join(agyDir, 'settings.json'), 'utf8'));
  assert.equal(saved.altScreenMode, 'always');
  assert.equal(saved.statusLine.type, 'command');
  assert.equal('refreshInterval' in saved.statusLine, false, 'Antigravity settings do not write refreshInterval');
  assert.equal(matchRefresh(p), null);
  assert.deepEqual(overrides(p, { disableAllHooks: true }, agyDir, process.platform), []);

  // Launcher records HOST=antigravity and AGY_PLUGIN=juice.
  const launcherText = readFileSync(p.launcherFile, 'utf8');
  assert.equal(constant(launcherText, 'HOST'), 'antigravity');
  assert.equal(constant(launcherText, 'AGY_PLUGIN'), 'juice');
  assert.equal(constant(launcherText, 'PINNED'), null);
  assert.equal(resolveTarget(agyDir, null, null, 'juice', globalDir), join(pluginDir, 'bin', 'juice-statusline.js'));

  // Installed launcher runs end-to-end with Antigravity stdin JSON.
  const runLauncher = () => spawnSync(process.execPath, [p.launcherFile], {
    input: JSON.stringify(agyPayload()),
    encoding: 'utf8',
    env: { ...process.env, ...env, NO_COLOR: '1' },
  });
  const okRun = runLauncher();
  assert.equal(okRun.status, 0, okRun.stderr);
  assert.match(okRun.stdout, /Gemini 4 Neon/);
  assert.match(okRun.stdout, /Session/);
  assert.match(okRun.stdout, /Weekly/);

  // Doctor reports healthy Antigravity install without Fable or refreshInterval noise.
  const report = doctor(p, { env, platform: process.platform, now: NOW, cwd: agyDir, version }).join('\n');
  assert.match(report, /^✓ juice is your status line$/m);
  assert.match(report, new RegExp(`^✓ The status line runs juice ${version.replaceAll('.', '\\.')}$`, 'm'));
  assert.match(report, /Everything looks fine\./);
  assert.doesNotMatch(report, /Fable battery/);
  assert.doesNotMatch(report, /Claude Code/);

  // Turning off plugin in ~/.gemini/config/config.json disables drawing cleanly.
  writeFileSync(join(globalDir, 'config.json'), JSON.stringify({ plugins: { juice: { enabled: false } } }));
  assert.equal(turnedOff(agyDir, null, 'juice', globalDir), true);
  const offRun = runLauncher();
  assert.equal(offRun.status, 0);
  assert.equal(offRun.stdout.trim(), 'juice is turned off. Turn it on in /plugin. Then /juice restore can bring back your old line.');
  const offReport = doctor(p, { env, platform: process.platform, now: NOW, cwd: agyDir, version }).join('\n');
  assert.match(offReport, /turned off in \/plugin/);

  // Re-enable and verify CLI `get` reports host=antigravity and fableOn=false.
  writeFileSync(join(globalDir, 'config.json'), JSON.stringify({ plugins: { juice: { enabled: true } } }));
  const got = [];
  const code = await main(['--host', 'antigravity', 'get'], {
    out: (l) => got.push(l), err: () => {}, env: { AGY_CONFIG_DIR: agyDir, AGY_GLOBAL_CONFIG_DIR: globalDir },
    now: NOW, platform: process.platform, open() {},
  });
  assert.equal(code, 0);
  const parsed = JSON.parse(got.join('\n'));
  assert.equal(parsed.host, 'antigravity');
  assert.equal(parsed.fableOn, false);

  // Restore removes juice statusLine cleanly.
  const restored = restore(p).join('\n');
  assert.match(restored, /Removed juice/);
  assert.equal('statusLine' in JSON.parse(readFileSync(join(agyDir, 'settings.json'), 'utf8')), false);
  assert.equal(existsSync(p.launcherFile), false);
});

test('launcherFor pins a local checkout for Antigravity', () => {
  const code = launcherFor('/home/u/code/juice/plugin', 'linux', 'antigravity');
  assert.equal(constant(code, 'HOST'), 'antigravity');
  assert.equal(constant(code, 'PINNED'), '/home/u/code/juice/plugin');
  assert.equal(constant(code, 'AGY_PLUGIN'), null);
});

test('Antigravity setup cleans enabled=false and stale refreshInterval, upgrades launcher, and detects wrongHost', () => {
  const home = tmp('juice-agy-edge-');
  const agyDir = join(home, '.gemini', 'antigravity-cli');
  const globalDir = join(home, '.gemini', 'config');
  const pluginDir = join(globalDir, 'plugins', 'juice');
  mkdirSync(agyDir, { recursive: true });
  for (const f of ['bin', 'src', 'package.json']) cpSync(join(ROOT, f), join(pluginDir, f), { recursive: true });

  const env = { AGY_CONFIG_DIR: agyDir, AGY_GLOBAL_CONFIG_DIR: globalDir, JUICE_HOST: 'antigravity' };
  const p = paths(env);
  install(p, { pluginRoot: pluginDir, platform: process.platform, env });

  // Stale refreshInterval + enabled: false are both stripped on re-run of setup.
  const s = JSON.parse(readFileSync(p.claudeSettings, 'utf8'));
  s.statusLine.refreshInterval = 60;
  s.statusLine.enabled = false;
  writeFileSync(p.claudeSettings, JSON.stringify(s));
  install(p, { pluginRoot: pluginDir, platform: process.platform, env });
  const after = JSON.parse(readFileSync(p.claudeSettings, 'utf8'));
  assert.equal('refreshInterval' in after.statusLine, false);
  assert.equal('enabled' in after.statusLine, false);

  // upgradeLauncher preserves HOST=antigravity and AGY_PLUGIN=juice.
  const old = new Date(1000000000);
  utimesSync(p.launcherFile, old, old);
  assert.equal(upgradeLauncher(p, pluginDir), true);
  const upgraded = readFileSync(p.launcherFile, 'utf8');
  assert.equal(constant(upgraded, 'HOST'), 'antigravity');
  assert.equal(constant(upgraded, 'AGY_PLUGIN'), 'juice');

  // Wrong-host launcher (HOST=claude in Antigravity config) is flagged by doctor.
  writeFileSync(p.launcherFile, launcherFor(pluginDir, process.platform, 'claude'));
  const badReport = doctor(p, { env, platform: process.platform, now: NOW, cwd: agyDir, version }).join('\n');
  assert.match(badReport, /^! .*wrong/mi);
});
