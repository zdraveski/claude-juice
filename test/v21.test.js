import './helpers.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, unlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { paths } from '../plugin/src/paths.js';
import { DEFAULTS, VISUAL_KEYS, encodeLink, parseLink, applySet, sanitize } from '../plugin/src/schema.js';
import { remember } from '../plugin/src/lastseen.js';
import { listProfiles, saveProfile, useProfile, deleteProfile, MAX_PROFILES } from '../plugin/src/profiles.js';
import { renderCurve, analyzeBucket, historyReport } from '../plugin/src/history.js';
import { evaluateAlerts, sanitizeAlertText, formatAlertPayload, sendNotifications, WIN_TOAST_AUMID } from '../plugin/src/notify.js';
import { refreshFable } from '../plugin/src/fable.js';
import { readFetched } from '../plugin/src/fetched.js';
import { normalize } from '../plugin/src/data.js';
import { clock } from '../plugin/src/render/words.js';
import { statusCommand } from '../plugin/src/status.js';
import { runStatusLine } from '../plugin/src/statusline.js';
import { install } from '../plugin/src/setup.js';
import { doctor, doctorJson } from '../plugin/src/doctor.js';
import { main as cli } from '../plugin/src/cli.js';
import { sampleOf, simTelemetry, importCommand, reset as resetWeb, SIM_DEFAULTS } from '../web/state.js';
import { simReadoutHtml } from '../web/view.js';
import { strip, NOW, at } from './helpers.js';

const tmpDir = (pfx = 'juice-v21-') => mkdtempSync(join(tmpdir(), pfx));
const runCli = async (argv, env = {}, opts = {}) => {
  const out = [], err = [];
  const code = await cli(argv, { out: (l) => out.push(l), err: (l) => err.push(l), env, now: NOW, platform: process.platform, open: () => {}, ...opts });
  return { code, out: out.join('\n'), err: err.join('\n') };
};

// ---------- 1. Named Profiles ----------
test('profiles: save, list, use, delete, active marker, and preservation of fable/notify/badges', async () => {
  const dir = tmpDir('juice-prof-');
  const env = { CLAUDE_CONFIG_DIR: dir };
  const p = paths(env);
  try {
    await runCli(['set', 'look=dev', 'fable=on', 'notify=bell'], env);
    await runCli(['badges', 'add', 'echo hi', '--yes'], env);

    const saved = await runCli(['profile', 'save', 'Work_Desk'], env);
    assert.equal(saved.code, 0, saved.err);
    assert.match(saved.out, /Saved profile 'work_desk'/);

    await runCli(['set', 'look=basics'], env);
    const saved2 = await runCli(['profile', 'save', 'laptop'], env);
    assert.equal(saved2.code, 0);

    const listed = await runCli(['profile', 'list'], env);
    assert.equal(listed.code, 0);
    assert.match(listed.out, /laptop \(active\)/);
    assert.match(listed.out, /work_desk - Two-row/);

    const listJson = JSON.parse((await runCli(['profile', 'list', '--json'], env)).out);
    assert.equal(listJson.profiles.length, 2);
    assert.equal('fable' in listJson.profiles[0].settings, false);
    assert.equal('notify' in listJson.profiles[0].settings, false);
    assert.equal('badges' in listJson.profiles[0].settings, false);

    // Switching back to work_desk restores visual layout while keeping fable=on, notify=bell, and badges.
    const used = await runCli(['profile', 'use', 'WORK_DESK'], env);
    assert.equal(used.code, 0, used.err);
    assert.match(used.out, /Switched to profile 'work_desk'/);
    const cur = JSON.parse((await runCli(['get'], env)).out);
    assert.equal(cur.layout, 'stack');
    assert.equal(cur.fable, 'on');
    assert.equal(cur.notify, 'bell');
    assert.equal(cur.badges, 1);

    // Delete requires --yes.
    assert.equal((await runCli(['profile', 'delete', 'laptop'], env)).code, 2);
    const del = await runCli(['profile', 'delete', 'laptop', '--yes'], env);
    assert.equal(del.code, 0);
    assert.equal(listProfiles(p).length, 1);

    // Invalid and forbidden profile names are rejected.
    for (const bad of ['', '-bad', '__proto__', 'constructor', 'a b', 'x'.repeat(33)]) {
      assert.throws(() => saveProfile(p, bad), /profile name/);
    }
    assert.throws(() => useProfile(p, 'missing'), /No profile named 'missing'/);
    assert.throws(() => deleteProfile(p, 'missing'), /No profile named 'missing'/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('profiles: enforces MAX_PROFILES cap while allowing updates to existing profiles', () => {
  const dir = tmpDir('juice-prof-cap-');
  const p = paths({ CLAUDE_CONFIG_DIR: dir });
  try {
    for (let i = 0; i < MAX_PROFILES; i++) saveProfile(p, `p${i}`, NOW);
    assert.throws(() => saveProfile(p, 'overflow', NOW), /already have 32/);
    assert.equal(saveProfile(p, 'p0', NOW).updated, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- 2. Upgraded status dashboard (visual bars, --all, --check, --history, --watch) ----------
test('status 2.1: draws visual battery bars, supports --all dual-host, --check exit codes, --history, and --watch', async () => {
  const root = tmpDir('juice-st21-');
  const cDir = join(root, 'claude'), aDir = join(root, 'agy');
  mkdirSync(cDir, { recursive: true });
  mkdirSync(aDir, { recursive: true });
  const env = { CLAUDE_CONFIG_DIR: cDir, AGY_CONFIG_DIR: aDir };
  const cp = paths(env, { host: 'claude' });
  const ap = paths(env, { host: 'antigravity' });
  try {
    // Claude Code: ok (30% used, 3h left in 5h window) with gentle on-pace rolling history points.
    const cRes = Math.floor(at(10800).getTime() / 1000);
    remember({ session_id: 's1', rate_limits: { five_hour: { used_percentage: 26, resets_at: cRes } } }, cp, at(-1800));
    remember({ session_id: 's1', rate_limits: { five_hour: { used_percentage: 28, resets_at: cRes } } }, cp, at(-900));
    remember({ session_id: 's1', rate_limits: { five_hour: { used_percentage: 30, resets_at: cRes } } }, cp, NOW);

    const okCheck = await runCli(['status', '--check'], env);
    assert.equal(okCheck.code, 0);
    // Visual battery bar rendered beside percentage (ends with nub ■).
    assert.match(okCheck.out, /Session\s+30%\s+.*■/);

    // Antigravity: critical (95% used) -> --check on antigravity returns exit code 2.
    remember({
      product: 'antigravity', conversation_id: 'a1', model: { id: 'gemini-3-pro' },
      quota: { 'gemini-5h': { remaining_fraction: 0.05, reset_in_seconds: 3600 } },
    }, ap, NOW);
    const critCheck = await runCli(['--host', 'antigravity', 'status', '--check'], env);
    assert.equal(critCheck.code, 2);

    // --all combines both hosts in dashboard, --json, --oneline, --tmux, and --check (worst = 2).
    const allDash = await runCli(['status', '--all', '--history', '--check'], env);
    assert.equal(allDash.code, 2);
    assert.match(allDash.out, /juice status \(Claude Code\)/);
    assert.match(allDash.out, /juice status \(Antigravity\)/);
    assert.match(allDash.out, /Burn timeline:/);

    const allJson = JSON.parse((await runCli(['status', '--all', '--json'], env)).out);
    assert.equal(allJson.host, 'all');
    assert.equal(allJson.worstLevel, 'crit');
    assert.equal(allJson.hosts.length, 2);

    const allOne = strip((await runCli(['status', '--all', '--oneline'], env)).out);
    assert.match(allOne, /Claude .*30%.*│.*Agy .*95%/);

    // Warning level returns exit code 1.
    const wDir = join(root, 'warn');
    mkdirSync(wDir, { recursive: true });
    const wEnv = { CLAUDE_CONFIG_DIR: wDir };
    const wp = paths(wEnv, { host: 'claude' });
    // 55% used with 2h left in 5h window (3h elapsed -> projected 91.7% >= 85% warn, < 100% crit).
    remember({ session_id: 'w1', rate_limits: { five_hour: { used_percentage: 55, resets_at: Math.floor(at(7200).getTime() / 1000) } } }, wp, NOW);
    assert.equal((await runCli(['status', '--check'], wEnv)).code, 1);

    // --watch uses injectable watch hook and rejects invalid intervals or conflicting flags.
    let watched = null;
    const wRes = await runCli(['status', '--watch', '3', '--all'], env, {
      watch: async ({ intervalSec, renderFrame }) => { watched = { intervalSec, frame: renderFrame(NOW).join('\n') }; },
    });
    assert.equal(wRes.code, 0);
    assert.equal(watched.intervalSec, 3);
    assert.match(watched.frame, /Refreshing every 3s/);
    assert.match(watched.frame, /juice status \(Antigravity\)/);
    assert.equal((await runCli(['status', '--watch', '0'], env)).code, 1);
    assert.equal((await runCli(['status', '--watch', '--check'], env)).code, 1);
    assert.equal((await runCli(['status', '--watch', '--json'], env)).code, 1);
    assert.equal((await runCli(['status', '--bogus'], env)).code, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 3. Burn Timeline & Usage Analytics ----------
test('history: renderCurve, analyzeBucket, and CLI juice history (--all, --json)', async () => {
  assert.equal(renderCurve([10, 30, 60, 90], { ascii: true }), '.-+%');
  assert.equal(renderCurve([10, 20, 30, 40], { ascii: false }).length, 4);

  const rMs = at(10800).getTime();
  const side = {
    saved: { used: 42, resetsAt: rMs },
    history: [
      [at(-3600).getTime(), 12, rMs],
      [at(-1800).getTime(), 24, rMs],
      [at(-600).getTime(), 36, rMs],
      [NOW.getTime(), 42, rMs],
    ],
  };
  const b = analyzeBucket({ label: 'Session', side, windowSec: 18000, now: NOW, ascii: true });
  assert.equal(b.delta, 30);
  assert.equal(b.points, 4);
  assert.equal(b.avgRatePerHr, 30);
  assert.ok(b.peakRatePerHr >= 36);

  const dir = tmpDir('juice-hist-');
  const env = { CLAUDE_CONFIG_DIR: dir };
  const p = paths(env);
  try {
    const resSec = Math.floor(rMs / 1000);
    remember({ session_id: 'h1', rate_limits: { five_hour: { used_percentage: 12, resets_at: resSec } } }, p, at(-1800));
    remember({ session_id: 'h1', rate_limits: { five_hour: { used_percentage: 36, resets_at: resSec } } }, p, NOW);

    const out = await runCli(['history'], env);
    assert.equal(out.code, 0);
    assert.match(out.out, /juice history \(Claude Code\)/);
    assert.match(out.out, /\+24% in 30m/);
    assert.match(out.out, /avg 48%\/hr/);

    const j = JSON.parse((await runCli(['history', '--json'], env)).out);
    assert.equal(j.host, 'claude');
    assert.equal(j.buckets[0].delta, 24);
    assert.equal(j.buckets[0].avgRatePerHr, 48);

    const allJ = JSON.parse((await runCli(['history', '--all', '--json'], env)).out);
    assert.equal(allJ.host, 'all');
    assert.equal(allJ.hosts.length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- 4. Proactive Edge-Triggered Threshold Alerts ----------
test('notify: edge-triggered escalation fires once, never spams, re-fires on crit or new window, and sanitizes payloads', async () => {
  const dir = tmpDir('juice-notify-');
  const p = paths({ CLAUDE_CONFIG_DIR: dir });
  try {
    const r1 = at(7200).getTime();
    const mk = (level, used, resetsAtMs = r1) => [{ key: 'claude:session', label: 'Session', used, level, resetsAtMs, note: 'resets in 2h 0m' }];

    // ok -> no alert.
    assert.deepEqual(evaluateAlerts(p, mk('ok', 20), NOW), []);
    // ok -> warn: fires once.
    const t1 = evaluateAlerts(p, mk('warn', 72), NOW);
    assert.equal(t1.length, 1);
    assert.equal(t1[0].from, 'ok');
    assert.equal(t1[0].to, 'warn');
    // staying at warn: zero spam.
    assert.deepEqual(evaluateAlerts(p, mk('warn', 75), at(60)), []);
    // warn -> crit: fires once.
    const t2 = evaluateAlerts(p, mk('crit', 92), at(120));
    assert.equal(t2.length, 1);
    assert.equal(t2[0].from, 'warn');
    assert.equal(t2[0].to, 'crit');
    // staying at crit: zero spam.
    assert.deepEqual(evaluateAlerts(p, mk('crit', 95), at(180)), []);
    // new reset window -> warn fires again!
    const t3 = evaluateAlerts(p, mk('warn', 70, at(25000).getTime()), at(240));
    assert.equal(t3.length, 1);
    assert.equal(t3[0].to, 'warn');
    // drop to ok clears edge -> rising to warn fires again.
    assert.deepEqual(evaluateAlerts(p, mk('ok', 10, at(25000).getTime()), at(300)), []);
    assert.equal(evaluateAlerts(p, mk('warn', 70, at(25000).getTime()), at(360)).length, 1);

    // Payload sanitization strips control chars, ANSI, quotes, backticks, $.
    assert.equal(sanitizeAlertText('\x1b[31mHi\x1b[0m `$(rm)` "x"\nnext'), 'Hi (rm) x next');
    const payload = formatAlertPayload(t2);
    assert.equal(payload.urgency, 'critical');
    assert.match(payload.body, /Session 92%!!/);

    // Bell mode writes BEL without spawning.
    const bells = [];
    assert.equal(sendNotifications(t2, { mode: 'bell', writeBell: (s) => bells.push(s) }), true);
    assert.deepEqual(bells, ['\x07']);

    // OS mode uses safe argv/env per platform (no shell interpolation).
    const calls = [];
    const fakeSpawn = (cmd, args, opts) => { calls.push({ cmd, args, opts }); return { on() {}, unref() {} }; };
    sendNotifications(t2, { mode: 'os', platform: 'darwin', spawnImpl: fakeSpawn });
    assert.equal(calls.at(-1).cmd, 'osascript');
    assert.ok(calls.at(-1).args.includes('--'));

    sendNotifications(t2, { mode: 'os', platform: 'linux', spawnImpl: fakeSpawn });
    assert.equal(calls.at(-1).cmd, 'notify-send');
    assert.ok(calls.at(-1).args.includes('--urgency=critical'));

    sendNotifications(t2, { mode: 'os', platform: 'win32', env: { SystemRoot: 'C:\\Windows' }, spawnImpl: fakeSpawn });
    assert.match(calls.at(-1).cmd, /powershell\.exe$/i);
    assert.equal(calls.at(-1).opts.env.JUICE_NOTIFY_TITLE, payload.title);

    // notify is excluded from VISUAL_KEYS, encodeLink, parseLink, and CLI import/export.
    assert.equal(VISUAL_KEYS.includes('notify'), false);
    const link = encodeLink({ ...DEFAULTS, notify: 'os' });
    assert.equal(parseLink(link).notify, 'off');
    assert.equal(sanitize({ notify: 'bogus' }, { allowBadges: true }).settings.notify, 'off');
    assert.equal(applySet(DEFAULTS, ['notify=os']).settings.notify, 'os');

    // status --notify fires edge alert cleanly via CLI.
    const rSec = Math.floor(at(3600).getTime() / 1000);
    remember({ session_id: 'n1', rate_limits: { five_hour: { used_percentage: 94, resets_at: rSec } } }, p, NOW);
    const bellOut = [];
    const stRes = statusCommand(p, { env: { CLAUDE_CONFIG_DIR: dir }, platform: 'linux', now: NOW, notify: 'bell', writeBell: (s) => bellOut.push(s) });
    assert.equal(stRes.transitions.length, 1);
    assert.deepEqual(bellOut, ['\x07']);

    // statusline.js triggers notify when notify=bell is enabled.
    const dir2 = tmpDir('juice-sl-notify-');
    try {
      await runCli(['set', 'notify=bell'], { CLAUDE_CONFIG_DIR: dir2 });
      const stdinText = JSON.stringify({ model: { display_name: 'Opus 5.5' }, rate_limits: { five_hour: { used_percentage: 95, resets_at: rSec } } });
      await runStatusLine({ stdinText, env: { CLAUDE_CONFIG_DIR: dir2 }, now: NOW, platform: 'linux', spawnDetached() {} });
      // Verify alerts.json recorded the crit state.
      const again = evaluateAlerts(paths({ CLAUDE_CONFIG_DIR: dir2 }), [{ key: 'claude:session', label: 'Session', used: 95, level: 'crit', resetsAtMs: rSec * 1000 }], NOW);
      assert.equal(again.length, 0, 'statusline already recorded crit edge');
    } finally {
      rmSync(dir2, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- 5. 2.0.2 Hardening: doctor checks juice.mjs health ----------
test('doctor: checks standalone CLI launcher (juice.mjs) health, missing, and wrong host', () => {
  const dir = tmpDir('juice-doc-cli-');
  const p = paths({ CLAUDE_CONFIG_DIR: dir });
  try {
    install(p, { pluginRoot: '/home/u/code/juice', platform: 'linux', env: { CLAUDE_CONFIG_DIR: dir }, cwd: dir });
    const okDoc = doctor(p, { env: { CLAUDE_CONFIG_DIR: dir }, platform: 'linux', now: NOW, cwd: dir, version: '2.1.0' }).join('\n');
    assert.match(okDoc, /^✓ Standalone CLI launcher ready \(/m);
    const okJson = doctorJson(p, { env: { CLAUDE_CONFIG_DIR: dir }, platform: 'linux', now: NOW, cwd: dir, version: '2.1.0' });
    assert.equal(okJson.install.cliLauncher.ok, true);
    assert.equal(okJson.install.cliLauncher.exists, true);

    // Missing juice.mjs flagged as ! issue.
    unlinkSync(p.cliLauncherFile);
    const missDoc = doctor(p, { env: { CLAUDE_CONFIG_DIR: dir }, platform: 'linux', now: NOW, cwd: dir, version: '2.1.0' }).join('\n');
    assert.match(missDoc, /^! Standalone CLI launcher \(juice\.mjs\) is missing/m);
    assert.equal(doctorJson(p, { env: { CLAUDE_CONFIG_DIR: dir }, platform: 'linux', now: NOW, cwd: dir, version: '2.1.0' }).install.cliLauncher.exists, false);

    // Wrong host in juice.mjs flagged.
    writeFileSync(p.cliLauncherFile, 'const HOST = "antigravity";\nconst PINNED = "/home/u/code/juice";\nconst TARGET = [\'bin\', \'juice.js\'];');
    const wrongDoc = doctor(p, { env: { CLAUDE_CONFIG_DIR: dir }, platform: 'linux', now: NOW, cwd: dir, version: '2.1.0' }).join('\n');
    assert.match(wrongDoc, /^! Standalone CLI launcher \(juice\.mjs\) is set up for the wrong app/m);
    assert.equal(doctorJson(p, { env: { CLAUDE_CONFIG_DIR: dir }, platform: 'linux', now: NOW, cwd: dir, version: '2.1.0' }).install.cliLauncher.wrongHost, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- 6. Web Customizer Quota & Pace Simulator ----------
test('web state/view: Quota & Pace Simulator overrides sample, triggers burst/alerts, and importCommand blocks notify', () => {
  const baseView = { host: 'claude', state: 'busy', term: 'dark', width: 'wide', cols: null, plan: 'max', model: 'Opus 5.5', badge: false, sim: null };
  const s = resetWeb().s;

  // Normal simulation at 25% used with 2h left -> ok.
  const quietSim = { ...baseView, sim: { ...SIM_DEFAULTS, memory: 40, session: 25, sessionLeftMin: 120, week: 20, weekLeftHr: 120, burst: false } };
  const tOk = simTelemetry(s, quietSim);
  assert.equal(tOk.memory.level, 'ok');
  assert.equal(tOk.session.level, 'ok');
  assert.equal(sampleOf(quietSim).memoryUsed, 40);

  // Turning on burst spike with 35% used and 4h left pushes Session into warn with burst=true.
  const burstSim = { ...baseView, sim: { ...SIM_DEFAULTS, session: 35, sessionLeftMin: 240, burst: true } };
  const tBurst = simTelemetry(s, burstSim);
  assert.equal(tBurst.session.burst, true);
  assert.notEqual(tBurst.session.level, 'ok');
  assert.match(simReadoutHtml(s, burstSim), /burst \+/);

  // Alert sensitivity early vs late changes threshold at 82% memory / 82% session.
  const edgeSim = { ...baseView, sim: { ...SIM_DEFAULTS, memory: 82, session: 82, sessionLeftMin: 120, burst: false } };
  assert.equal(simTelemetry({ ...s, alerts: 'early' }, edgeSim).session.level, 'crit');
  assert.equal(simTelemetry({ ...s, alerts: 'late' }, edgeSim).memory.level, 'warn');

  // importCommand blocks notify=os just like fable=on.
  const impOnly = importCommand(resetWeb(), '/juice set notify=os');
  assert.equal(impOnly.ok, false);
  assert.match(impOnly.error, /notify/);
  const impMixed = importCommand(resetWeb(), '/juice set layout=stack notify=os');
  assert.equal(impMixed.ok, true);
  assert.equal(impMixed.st.s.notify, 'off');
  assert.match(impMixed.warnings[0], /Skipped fable\/badges\/notify/);
});

// ---------- 7. 2.1.1 Hardening & Polish ----------
test('2.1.1: Windows toast uses registered AUMID and juice notify test verifies alerts cleanly', async () => {
  const calls = [];
  const fakeSpawn = (cmd, args, opts) => { calls.push({ cmd, args, opts }); return { on() {}, unref() {} }; };
  const transitions = [{ key: 'claude:session', label: 'Session', from: 'ok', to: 'warn', used: 80, note: 'resets in 1h' }];
  sendNotifications(transitions, { mode: 'os', platform: 'win32', env: { SystemRoot: 'C:\\Windows' }, spawnImpl: fakeSpawn });
  const psCmd = calls.at(-1).args[calls.at(-1).args.indexOf('-Command') + 1];
  assert.ok(psCmd.includes(WIN_TOAST_AUMID), 'Windows toast uses registered PowerShell AUMID');
  assert.doesNotMatch(psCmd, /CreateToastNotifier\("juice"\)/);

  const dir = tmpDir('juice-notify-test-');
  const env = { CLAUDE_CONFIG_DIR: dir };
  try {
    // When notify=off and no mode is passed, refuses cleanly with guidance.
    const offRes = await runCli(['notify', 'test'], env);
    assert.equal(offRes.code, 1);
    assert.match(offRes.err, /Proactive alerts are off/);

    // Explicit bell & os modes work without enabling notify in juice.json.
    const bells = [];
    const bellRes = await runCli(['notify', 'test', 'bell'], env, { writeBell: (s) => bells.push(s) });
    assert.equal(bellRes.code, 0, bellRes.err);
    assert.deepEqual(bells, ['\x07']);
    assert.match(bellRes.out, /Sent test terminal bell/);

    const osCalls = [];
    const osRes = await runCli(['notify', 'test', '--mode=os'], env, {
      platform: 'linux',
      spawnImpl: (cmd, args, opts) => { osCalls.push({ cmd, args, opts }); return { on() {}, unref() {} }; },
    });
    assert.equal(osRes.code, 0, osRes.err);
    assert.equal(osCalls.length, 1);
    assert.equal(osCalls[0].cmd, 'notify-send');

    // Uses saved notify setting when no mode arg is passed.
    await runCli(['set', 'notify=bell'], env);
    const bells2 = [];
    const savedRes = await runCli(['notify', 'test'], env, { writeBell: (s) => bells2.push(s) });
    assert.equal(savedRes.code, 0, savedRes.err);
    assert.deepEqual(bells2, ['\x07']);

    // Rejects unknown subcommands and invalid flags.
    assert.equal((await runCli(['notify', 'bogus'], env)).code, 1);
    assert.equal((await runCli(['notify', 'test', '--bogus'], env)).code, 1);
    assert.equal((await runCli(['notify', 'test', 'sms'], env)).code, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('2.1.1: profile CLI rejects unknown flags and doctor checks juice-profiles.json health', async () => {
  const dir = tmpDir('juice-prof-211-');
  const env = { CLAUDE_CONFIG_DIR: dir };
  const p = paths(env);
  try {
    assert.equal((await runCli(['profile', 'list', '--bogus'], env)).code, 1);
    assert.equal((await runCli(['profile', 'save', 'desk', '--bogus'], env)).code, 1);
    assert.equal((await runCli(['profile', 'save', 'desk', 'extra'], env)).code, 1);
    assert.equal((await runCli(['profile', 'use', 'desk', '--bogus'], env)).code, 1);
    assert.equal((await runCli(['profile', 'delete', 'desk', '--bogus'], env)).code, 1);

    await runCli(['profile', 'save', 'desk'], env);
    install(p, { pluginRoot: '/home/u/code/juice', platform: 'linux', env, cwd: dir });
    const okDoc = doctor(p, { env, platform: 'linux', now: NOW, cwd: dir, version: '2.1.1' }).join('\n');
    assert.match(okDoc, /^· 1 saved profile$/m);
    const okJson = doctorJson(p, { env, platform: 'linux', now: NOW, cwd: dir, version: '2.1.1' });
    assert.deepEqual(okJson.profiles, { count: 1, error: null });

    // Corrupted juice-profiles.json is surfaced by doctor and doctor --json.
    writeFileSync(p.profilesFile, '{broken-json');
    const badDoc = doctor(p, { env, platform: 'linux', now: NOW, cwd: dir, version: '2.1.1' }).join('\n');
    assert.match(badDoc, /^! juice profiles: juice-profiles\.json in your Claude folder can't be read/m);
    const badJson = doctorJson(p, { env, platform: 'linux', now: NOW, cwd: dir, version: '2.1.1' });
    assert.equal(badJson.ok, false);
    assert.deepEqual(badJson.profiles, { count: 0, error: 'broken' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('2.1.1: Fable tracks rolling history across refreshFable, readFetched, normalize, status, and history', async () => {
  const dir = tmpDir('juice-fable-hist-');
  const env = { CLAUDE_CONFIG_DIR: dir };
  const p = paths(env);
  try {
    writeFileSync(join(dir, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'tok-fable' } }));
    await runCli(['set', 'fable=on'], env);
    const resetsIso = at(5 * 86400).toISOString();
    const mkFetch = (percent) => async () => ({
      ok: true,
      json: async () => ({
        limits: [{ kind: 'weekly_scoped', scope: { model: { display_name: 'Fable' } }, percent, resets_at: resetsIso }],
      }),
    });

    await refreshFable({ p, platform: 'linux', env, fetchImpl: mkFetch(20), now: at(-1800), version: '2.1.1' });
    // Unchanged reading within next refresh does not duplicate history point.
    await refreshFable({ p, platform: 'linux', env, fetchImpl: mkFetch(20), now: at(-1200), version: '2.1.1' });
    await refreshFable({ p, platform: 'linux', env, fetchImpl: mkFetch(32), now: NOW, version: '2.1.1' });
    // Subsequent failure preserves history.
    await refreshFable({ p, platform: 'linux', env, fetchImpl: async () => ({ ok: false, status: 503 }), now: at(300), version: '2.1.1' });

    const fetched = readFetched(p, 'on', 'linux', at(300));
    assert.equal(fetched.reading.fable.history.length, 2);
    assert.equal(fetched.reading.fable.history[0][1], 20);
    assert.equal(fetched.reading.fable.history[1][1], 32);

    // normalize forwards Fable history to limits.fable.
    const norm = normalize({ model: { display_name: 'Opus 5.5' }, rate_limits: { five_hour: { used_percentage: 10, resets_at: Math.floor(at(7200).getTime() / 1000) } } }, { fetched: fetched.reading }, at(300));
    assert.equal(norm.limits.fable.history.length, 2);

    // historyReport includes Fable weekly bucket with delta and rate.
    const histOut = historyReport(p, { env, platform: 'linux', now: at(300), all: false, json: false, color: false }).join('\n');
    assert.match(histOut, /Fable weekly/);
    assert.match(histOut, /\+12% in 30m/);
    assert.match(histOut, /avg 24%\/hr/);

    const histJson = JSON.parse(historyReport(p, { env, platform: 'linux', now: at(300), all: false, json: true, color: false }).join('\n'));
    const fb = histJson.buckets.find((b) => b.label === 'Fable weekly');
    assert.ok(fb, 'Fable weekly present in history --json');
    assert.equal(fb.delta, 12);
    assert.equal(fb.avgRatePerHr, 24);
    assert.equal('isFable' in fb, false);
    assert.equal(histJson.fetchedAt, NOW.toISOString());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('2.1.1: status and history format footer timestamps in local clock mode while keeping ISO in JSON', async () => {
  const dir = tmpDir('juice-clock-211-');
  const env = { CLAUDE_CONFIG_DIR: dir };
  const p = paths(env);
  try {
    const rSec = Math.floor(at(10800).getTime() / 1000);
    const seenAt = at(-600);
    remember({ session_id: 'c1', rate_limits: { five_hour: { used_percentage: 25, resets_at: rSec } } }, p, seenAt);

    // Default 12h clock.
    const st12 = (await runCli(['status'], env)).out;
    const h12 = (await runCli(['history'], env)).out;
    const expected12 = clock(seenAt, NOW, 'auto');
    assert.ok(st12.includes(`last seen ${expected12}`), `status 12h missing ${expected12}: ${st12}`);
    assert.ok(h12.includes(`last seen ${expected12}`), `history 12h missing ${expected12}: ${h12}`);
    assert.doesNotMatch(st12, /\d{4}-\d{2}-\d{2} \d{2}:\d{2}Z/);

    // 24h clock.
    await runCli(['set', 'clock=24h'], env);
    const st24 = (await runCli(['status'], env)).out;
    const h24 = (await runCli(['history'], env)).out;
    const expected24 = clock(seenAt, NOW, '24h');
    assert.ok(st24.includes(`last seen ${expected24}`), `status 24h missing ${expected24}: ${st24}`);
    assert.ok(h24.includes(`last seen ${expected24}`), `history 24h missing ${expected24}: ${h24}`);

    // JSON keeps ISO-8601 UTC.
    const stJson = JSON.parse((await runCli(['status', '--json'], env)).out);
    assert.equal(stJson.updatedAt, seenAt.toISOString());
    const hJson = JSON.parse((await runCli(['history', '--json'], env)).out);
    assert.equal(hJson.updatedAt, seenAt.toISOString());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
