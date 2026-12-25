import './helpers.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { paths } from '../plugin/src/paths.js';
import { DEFAULTS, applySet } from '../plugin/src/schema.js';
import { readGitBranch } from '../plugin/src/git.js';
import { normalize, agyGroupOf } from '../plugin/src/data.js';
import { remember, recall } from '../plugin/src/lastseen.js';
import { assess, memLevel, ALERT_PRESETS } from '../plugin/src/render/limits.js';
import { clock, resetWhen, limitNote, formatTokens, formatDuration } from '../plugin/src/render/words.js';
import { form } from '../plugin/src/render/forms.js';
import { render } from '../plugin/src/render/index.js';
import { toTmux, to16, fg, bg, bold } from '../plugin/src/render/ansi.js';
import { detectTerminal } from '../plugin/src/terminal.js';
import { addBadge, badgeKey, readBadges, refreshBadges, approved, run } from '../plugin/src/badges.js';
import { fetchFable, refreshFable } from '../plugin/src/fable.js';
import { readFetched } from '../plugin/src/fetched.js';
import { statusReport } from '../plugin/src/status.js';
import { doctor, doctorJson } from '../plugin/src/doctor.js';
import { main as cli } from '../plugin/src/cli.js';
import { SAMPLES } from '../plugin/src/samples.js';
import { writeJsonAtomic } from '../plugin/src/cache.js';
import { strip, cells, rgb, sk, NOW, at } from './helpers.js';

const tmpDir = (pfx = 'juice-v2-') => mkdtempSync(join(tmpdir(), pfx));
const tmpPaths = (extra = {}) => paths({ CLAUDE_CONFIG_DIR: tmpDir(), ...extra });
const runCli = async (argv, env = {}, opts = {}) => {
  const out = [], err = [];
  const code = await cli(argv, { out: (l) => out.push(l), err: (l) => err.push(l), env, now: NOW, platform: process.platform, open: () => {}, ...opts });
  return { code, out: out.join('\n'), err: err.join('\n') };
};

// ---------- 1. Zero-spawn git branch reader ----------
test('git.js: reads normal branch, slash branch, detached SHA-1/SHA-256, worktree gitdir, and strips escapes', () => {
  const root = tmpDir('juice-git-');
  try {
    const repo = join(root, 'repo'), sub = join(repo, 'a', 'b');
    mkdirSync(join(repo, '.git'), { recursive: true });
    mkdirSync(sub, { recursive: true });
    writeFileSync(join(repo, '.git', 'HEAD'), 'ref: refs/heads/feat/juice-2.0\n');
    assert.equal(readGitBranch(sub), 'feat/juice-2.0');

    // Escapes and overly long names are stripped and capped at 24 cols.
    writeFileSync(join(repo, '.git', 'HEAD'), 'ref: refs/heads/\x1b]52;c;evil\x07feature/very-long-branch-name-exceeding-limit\n');
    const long = readGitBranch(repo);
    assert.ok(!long.includes('\x1b') && long.length <= 24, long);

    // Detached SHA-1 and SHA-256 HEADs.
    writeFileSync(join(repo, '.git', 'HEAD'), 'abcdef1234567890abcdef1234567890abcdef12\n');
    assert.equal(readGitBranch(repo), '@abcdef1');
    writeFileSync(join(repo, '.git', 'HEAD'), '1234567890abcdef'.repeat(4) + '\n');
    assert.equal(readGitBranch(repo), '@1234567');

    // Worktree .git pointer file.
    const wt = join(root, 'wt'), wtGit = join(root, 'wt-gitdir');
    mkdirSync(wt, { recursive: true });
    mkdirSync(wtGit, { recursive: true });
    writeFileSync(join(wtGit, 'HEAD'), 'ref: refs/heads/worktree-branch\n');
    writeFileSync(join(wt, '.git'), `gitdir: ../wt-gitdir\n`);
    assert.equal(readGitBranch(wt), 'worktree-branch');

    // Non-git directory returns null.
    const plain = join(root, 'plain');
    mkdirSync(plain, { recursive: true });
    assert.equal(readGitBranch(plain), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('git.js: rejects UNC paths (including mixed slashes), control chars, and oversized files', () => {
  for (const unc of ['\\\\attacker\\share\\repo', '//attacker/share/repo', '/\\attacker\\share', '\\/attacker/share']) {
    assert.equal(readGitBranch(unc), null, `cwd=${unc}`);
  }
  const root = tmpDir('juice-git-sec-');
  try {
    for (const target of ['\\\\attacker\\share', '//attacker/share', '/\\attacker\\share', '\\/attacker/share', 'bad\x00path']) {
      const d = join(root, `case-${Math.random().toString(36).slice(2)}`);
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, '.git'), `gitdir: ${target}\n`);
      assert.equal(readGitBranch(d), null, `gitdir=${target}`);
    }
    const big = join(root, 'big');
    mkdirSync(join(big, '.git'), { recursive: true });
    writeFileSync(join(big, '.git', 'HEAD'), 'ref: refs/heads/' + 'a'.repeat(5000));
    assert.equal(readGitBranch(big), null);

    // SEC-01: reject symlink/junction .git directory and gitdir target pointing to a symlink/junction.
    const realGit = join(root, 'real-git');
    mkdirSync(realGit, { recursive: true });
    writeFileSync(join(realGit, 'HEAD'), 'ref: refs/heads/secret-branch\n');
    const linkTarget = join(root, 'git-junction');
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    symlinkSync(realGit, linkTarget, linkType);

    const wtLink = join(root, 'wt-link');
    mkdirSync(wtLink, { recursive: true });
    writeFileSync(join(wtLink, '.git'), `gitdir: ../git-junction\n`);
    assert.equal(readGitBranch(wtLink), null, 'gitdir pointing at symlink/junction must be rejected');

    const dotGitLink = join(root, 'dotgit-link');
    mkdirSync(dotGitLink, { recursive: true });
    symlinkSync(realGit, join(dotGitLink, '.git'), linkType);
    assert.equal(readGitBranch(dotGitLink), null, '.git symlink/junction must be rejected');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 2. Readings bounce guard, rolling history & Antigravity dual-pool ----------
test('lastseen: A->B->A same-session bounce keeps higher reading; genuine plan drop lowers cleanly', () => {
  const p = tmpPaths();
  const res = Math.floor(at(7200).getTime() / 1000);
  const send = (used, dt) => remember({ session_id: 's1', rate_limits: { five_hour: { used_percentage: used, resets_at: res } } }, p, at(dt));
  // First reading 50% -> second reading 35% (genuine drop, e.g. plan upgrade) -> accepted.
  assert.equal(send(50, 0).session.saved.used, 50);
  assert.equal(send(35, 10).session.saved.used, 35);
  // Now flip-flop back to 50% (A) -> bounces back up, then back to 35% (B = prevSessions) -> bounce guard keeps 50%.
  assert.equal(send(50, 20).session.saved.used, 50);
  assert.equal(send(35, 30).session.saved.used, 50);
});

test('lastseen: rolling history appends only on used change after 60s and caps at 12 without idle rewrites', () => {
  const p = tmpPaths();
  const res = Math.floor(at(7200).getTime() / 1000);
  const send = (used, dt) => remember({ session_id: 's1', rate_limits: { five_hour: { used_percentage: used, resets_at: res } } }, p, at(dt));
  send(10, 0);
  // Same used 10 minutes later: history must NOT add a duplicate point.
  const idle = send(10, 600);
  assert.equal(idle.session.history.length, 1);
  // 15 distinct updates 2 minutes apart -> capped at 12.
  for (let i = 1; i <= 15; i++) send(10 + i * 2, i * 120);
  const final = recall(p);
  assert.equal(final.session.history.length, 12);
  assert.equal(final.session.history.at(-1)[1], 40);
});

test('lastseen: Antigravity persists both active and inactive pools and tolerates reset_in_seconds jitter', () => {
  const p = paths({ AGY_CONFIG_DIR: tmpDir('juice-agy-'), JUICE_HOST: 'antigravity' });
  const stdin = {
    product: 'antigravity',
    conversation_id: 'c1',
    model: { id: 'gemini-3-pro', display_name: 'Gemini 3 Pro' },
    quota: {
      'gemini-5h': { remaining_fraction: 0.7, reset_in_seconds: 3600 },
      '3p-5h': { remaining_fraction: 0.2, reset_in_seconds: 7200 },
    },
  };
  const saved = remember(stdin, p, NOW);
  assert.equal(saved.groups.gemini.session.saved.used, 30);
  assert.equal(saved.groups['3p'].session.saved.used, 80);
});

// ---------- 3. Rolling burst pace & alert sensitivity presets ----------
test('limits: rolling burst catches sudden spike after idle, ignores mid-window drops and stale spikes', () => {
  const resetsAt = at(4 * 86400); // 4 days left in a 7-day window (3 days elapsed)
  const rMs = resetsAt.getTime();
  // 30% used in 3 days = ~70% linear projected (fine), but burned +15% in last 15 minutes -> burst!
  const history = [
    [at(-900).getTime(), 15, rMs],
    [at(-300).getTime(), 25, rMs],
    [NOW.getTime(), 30, rMs],
  ];
  const burst = assess({ used: 30, resetsAt, windowSec: 604800, history }, NOW);
  assert.equal(burst.burst, true);
  assert.equal(burst.level, 'warn');
  assert.ok(burst.outAt instanceof Date && burst.burstRatePerHr >= 55);

  // Mid-window drop (used=20 < newest=30) must NOT trigger a phantom burst.
  const dropped = assess({ used: 20, resetsAt, windowSec: 604800, history }, NOW);
  assert.equal(dropped.burst, undefined);
  assert.equal(dropped.level, 'ok');

  // Stale spike from 2 hours ago (newest > 30m old) must NOT trigger an active burst.
  const staleHist = [[at(-8100).getTime(), 15, rMs], [at(-7200).getTime(), 30, rMs]];
  const stale = assess({ used: 30, resetsAt, windowSec: 604800, history: staleHist }, NOW);
  assert.equal(stale.burst, undefined);
});

test('limits: ALERT_PRESETS early and late shift memory and limit thresholds', () => {
  assert.deepEqual(Object.keys(ALERT_PRESETS), ['default', 'early', 'late']);
  assert.equal(memLevel(60, 'default'), 'ok');
  assert.equal(memLevel(60, 'early'), 'warn');
  assert.equal(memLevel(78, 'late'), 'ok');
  assert.equal(assess({ used: 82 }, NOW, 'early').level, 'crit');
  assert.equal(assess({ used: 91 }, NOW, 'late').level, 'ok');
  assert.equal(assess({ used: 92 }, NOW, 'late').level, 'warn');
  assert.equal(assess({ used: 95 }, NOW, 'late').level, 'crit');
});

// ---------- 4. Data, 3P models, Gateway USD, Antigravity otherPool & Fable scope/extraUsage ----------
test('data: agyGroupOf routes extended 3P families to 3p while keeping Google codenames in gemini', () => {
  for (const id of ['deepseek-r1', 'qwen3-coder', 'llama-3.3-70b', 'mistral-large', 'kimi-k2', 'glm-4', 'minimax-m1', 'grok-3', 'command-r']) {
    assert.equal(agyGroupOf({ id }), '3p', id);
  }
  for (const id of ['gemini-3.1-pro', 'pro1', 'neo3', 'orchestrator']) {
    assert.equal(agyGroupOf({ id }), 'gemini', id);
  }
});

test('data: PAYG tier precedence, remaining_percentage fallback, folder/tokens/duration, Gateway USD guard', () => {
  const d = normalize({
    product: 'antigravity',
    plan_tier: 'PAYG',
    cwd: '/Users/dev/projects/juice/',
    model: { id: 'gemini-3-pro', display_name: 'Gemini 3 Pro (High)', effort: 'high' },
    quota: { 'gemini-5h': { remaining_fraction: 0.5, reset_in_seconds: 3600 } },
    context_window: { remaining_percentage: 35, context_window_size: 200000 },
    cost: { total_usd: 2.5, subagent_usd: 0.4, total_duration_ms: 840000 },
  }, { host: 'antigravity', branch: 'release/2.0.0' }, NOW);
  assert.equal(d.account, 'payg');
  assert.equal(d.memoryUsed, 65);
  assert.equal(d.folder, 'juice');
  assert.equal(d.branch, 'release/2.0.0');
  assert.deepEqual(d.tokens, { used: 130000, size: 200000 });
  assert.equal(d.durationMs, 840000);
  assert.equal(d.subagentCostUsd, 0.4);

  // Gateway spend_limit keeps valid USD/period and rejects negative used_usd.
  const gw = normalize({
    rate_limits: { spend_limit: { used_percentage: 42, used_usd: 42.5, limit_usd: 100, period: 'monthly', resets_at: Math.floor(at(86400).getTime() / 1000) } },
  }, {}, NOW);
  assert.equal(gw.account, 'gateway');
  assert.equal(gw.limits.budget.usedUsd, 42.5);
  assert.equal(gw.limits.budget.limitUsd, 100);
  assert.equal(gw.limits.budget.period, 'monthly');

  const neg = normalize({
    rate_limits: { spend_limit: { used_percentage: 10, used_usd: -5, limit_usd: 0 } },
  }, {}, NOW);
  assert.equal(neg.limits.budget.usedUsd, undefined);
  assert.equal(neg.limits.budget.limitUsd, undefined);
});

test('layouts: Antigravity surfaces active 3P prefix and inactive critical pool (ignoring expired ones)', () => {
  const d = normalize({
    product: 'antigravity',
    model: { id: 'gemini-3-pro', display_name: 'Gemini 3 Pro' },
    quota: {
      'gemini-5h': { remaining_fraction: 0.6, reset_in_seconds: 7200 },
      '3p-5h': { remaining_fraction: 0.05, reset_in_seconds: 3600 },
      '3p-weekly': { remaining_fraction: 0.02, reset_time: at(-60).toISOString() }, // expired!
    },
  }, { host: 'antigravity' }, NOW);
  const out = strip(render(d, DEFAULTS, { columns: 140, theme: 'dark', ends: 'plain', colorDepth: 'none' }).text);
  assert.match(out, /3P Session .*95%/);
  assert.doesNotMatch(out, /3P Weekly/);

  // Even in narrow widths (fit.onlyRed), inactive critical pool survives.
  const narrow = strip(render(d, DEFAULTS, { columns: 36, theme: 'dark', ends: 'plain', colorDepth: 'none' }).text);
  assert.match(narrow, /3P Session .*95%.*!!/);
});

test('fable: strips ANSI from scopeName, preserves scopeName and extraUsage across fetch failure', async () => {
  const p = tmpPaths();
  const payload = {
    five_hour: { utilization: 20, resets_at: at(3600).toISOString() },
    seven_day: { utilization: 30, resets_at: at(86400).toISOString() },
    limits: [{ kind: 'weekly_scoped', percent: 45, resets_at: at(86400).toISOString(), scope: { model: { display_name: '\x1b]52;c;x\x07Opus 5' } } }],
    extra_usage: { is_enabled: true, utilization: 18, used_credits: 180, monthly_limit: 1000 },
  };
  const got = await fetchFable('tok', async () => ({ ok: true, json: async () => payload, text: async () => JSON.stringify(payload) }), '2.0.0');
  assert.equal(got.scopeName, 'Opus 5');
  assert.deepEqual(got.extraUsage, { used: 18, usedCredits: 180, monthlyLimit: 1000 });

  writeJsonAtomic(p.fableFile, { ...got, fetchedAt: NOW.getTime() });
  writeJsonAtomic(join(p.config, '.credentials.json'), {
    claudeAiOauth: { accessToken: 'tok', expiresAt: at(3600).getTime() },
  });
  // Transient 500 failure must actually invoke fetchImpl, mark why='busy', and keep scopeName and extraUsage.
  let fetchCalls = 0;
  await refreshFable({
    p, platform: 'linux', env: {},
    fetchImpl: async () => { fetchCalls += 1; return { ok: false, status: 500 }; },
    now: at(400), version: '2.0.0',
  });
  assert.equal(fetchCalls, 1);
  const cached = readFetched(p, 'on', 'linux', at(401));
  assert.equal(cached.failed?.why, 'busy');
  assert.equal(cached.reading.scopeName, 'Opus 5');
  assert.deepEqual(cached.reading.extraUsage, { used: 18, usedCredits: 180, monthlyLimit: 1000 });
});

// ---------- 5. New shapes, stack layout, 24h clock, resets mode, toTmux ----------
test('forms: spark, vu, fuse and ascii render cleanly and vu never paints amber inside crit', () => {
  const sparkHist = [[1, 10, 9], [2, 20, 9], [3, 45, 9], [4, 70, 9]];
  assert.equal(strip(form(sk('spark'), { used: 50, paint: 'ok', history: sparkHist }, false)).length, 8);
  assert.equal(strip(form(sk('ascii'), { used: 0, paint: 'ok' }, false)), '[--------]');
  assert.equal(strip(form(sk('ascii'), { used: 100, paint: 'crit' }, false)), '[========]');
  assert.match(strip(form(sk('ascii'), { used: 50, paint: 'ok' }, false)), /^\[=+>-+\]$/);
  assert.equal(strip(form(sk('fuse'), { used: 0, paint: 'ok' }, false)), '────────○');
  assert.equal(strip(form(sk('fuse'), { used: 100, paint: 'crit' }, false)), '━━━━━━━━●');

  // VU at crit must paint ALL lit cells in P.bad (never amber P.watch in cell 5).
  const ctx = sk('vu');
  const vuCells = cells(form(ctx, { used: 92, paint: 'crit' }, false)).filter((x) => x.ch !== '·');
  assert.ok(vuCells.every((x) => x.fg === rgb(ctx.P.bad, 38)), 'crit VU cells must all be red');
});

test('layouts & words: stack two-row, empty-row-1 collapse, 24h clock, resets mode, tokens/duration', () => {
  const devSettings = applySet(DEFAULTS, ['look=dev', 'clock=24h', 'resets=countdown']).settings;
  const out = strip(render(SAMPLES.busy, devSettings, { columns: 140, theme: 'dark', ends: 'plain', colorDepth: 'none' }).text);
  const lines = out.split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /checkout-app/);
  assert.match(lines[0], /main/);
  assert.match(lines[1], /128k\/200k/);

  // Empty row-1 in stack collapses cleanly to 1 row.
  const oneRow = strip(render(SAMPLES.busy, { ...DEFAULTS, layout: 'stack', show: ['session', 'week'], cost: 'off' }, { columns: 120, theme: 'dark', ends: 'plain', colorDepth: 'none' }).text);
  assert.equal(oneRow.includes('\n'), false);

  assert.match(clock(at(3600), NOW, '24h'), /^\d{2}:\d{2}/);
  assert.match(resetWhen(at(3 * 86400), NOW, false, { resetsMode: 'countdown' }), /^in 3d/);
  assert.match(resetWhen(at(3600), NOW, false, { resetsMode: 'clock', clockMode: '24h' }), /^\d{2}:\d{2}/);
  assert.equal(limitNote({ used: 50, level: 'ok', usedUsd: 42.5, limitUsd: 100, period: 'monthly', resetsAt: null }, NOW).text, '$42.50/$100 monthly');
  assert.equal(formatTokens({ used: 330000, size: 1000000 }), '330k/1M');
  assert.equal(formatDuration(5000000), '1h 23m');
});

test('ansi.toTmux converts truecolor, 256-color, and 16-color SGR codes and escapes #', () => {
  const tc = toTmux(bold(fg('#ff8a4c', 'a#b')) + bg('#12121a', 'c'));
  assert.match(tc, /fg=#ff8a4c,bg=default,bold\]a##b/);
  assert.match(tc, /bg=#12121a/);
  const s16 = to16(fg('#ff5555', 'red'), true);
  const tm16 = toTmux(s16);
  assert.match(tm16, /fg=colour9/);
  assert.doesNotMatch(tm16, /\x1b/);
});

test('terminal.js detects Ghostty, Kitty, WezTerm rounded ends and truecolor, plus inTmux', () => {
  assert.equal(detectTerminal({ env: { TERM_PROGRAM: 'ghostty' }, settings: DEFAULTS, claudeTheme: () => null }).ends, 'round');
  assert.equal(detectTerminal({ env: { KITTY_WINDOW_ID: '1' }, settings: DEFAULTS, claudeTheme: () => null }).colorDepth, 'truecolor');
  assert.equal(detectTerminal({ env: { WEZTERM_EXECUTABLE: '/bin/wezterm', TMUX: '/tmp/tmux' }, settings: DEFAULTS, claudeTheme: () => null }).inTmux, true);
});

// ---------- 6. Badges v2 (HMAC v2, intervals, right position, label, mixed intervals, Windows cmd) ----------
test('badges v2: HMAC v2 signs non-auto shell, respects >30s interval, right position, label, and mixed intervals', async () => {
  const p = tmpPaths();
  addBadge(p, 'fast', [], { interval: 10, label: 'CPU' });
  addBadge(p, 'slow', [], { interval: 120, position: 'right', shell: 'bash' });
  const { settings } = (await import('../plugin/src/settings.js')).loadSettings(p);
  assert.equal(approved(p, settings.badges).length, 2);

  // Tampering shell on a v2-signed badge invalidates its signature.
  const tampered = settings.badges.map((b) => (b.command === 'slow' ? { ...b, shell: 'pwsh' } : b));
  assert.equal(approved(p, tampered).length, 1);

  // Mixed-interval refresh: run at t=0, then at t=15s only `fast` (10s) should execute while `slow` (120s) stays cached.
  const calls = [];
  const spy = async (cmd) => { calls.push(cmd); return { ok: true, stdout: `${cmd}-${calls.length}` }; };
  const t0 = NOW.getTime();
  await refreshBadges({ p, settings, key: '0123456789abcdef', stdinText: '{}', runImpl: spy, now: t0 });
  assert.deepEqual(calls.sort(), ['fast', 'slow']);
  // At t+60s slow alone is still fresh (interval 120s > 30s).
  const slowOnly = readBadges(p, '0123456789abcdef', new Date(t0 + 60000), [settings.badges[1]]);
  assert.equal(slowOnly.stale, false);
  assert.deepEqual(slowOnly.right, ['slow-2']);
  // At t+15s fast is stale, slow is fresh -> refresh runs ONLY fast.
  calls.length = 0;
  await refreshBadges({ p, settings, key: '0123456789abcdef', stdinText: '{}', runImpl: spy, now: t0 + 15000 });
  assert.deepEqual(calls, ['fast']);
  const both = readBadges(p, '0123456789abcdef', new Date(t0 + 16000), settings.badges);
  assert.deepEqual(both.left, ['CPU fast-1']);
  assert.deepEqual(both.right, ['slow-2']);
  assert.equal(both.stale, false);

  // Antigravity fallback key uses conversation_id and cwd.
  assert.notEqual(badgeKey({ conversation_id: 'a', cwd: '/x' }), badgeKey({ conversation_id: 'b', cwd: '/x' }));
});

test('badges v2: --shell cmd preserves quoted arguments on Windows', { skip: process.platform !== 'win32' }, async () => {
  const r = await run('node -e "console.log(1+1)"', { timeoutMs: 5000, shell: 'cmd', env: process.env });
  assert.equal(r.ok, true);
  assert.equal(r.stdout.trim(), '2');
});

// ---------- 7. Standalone status, preview, reset, export/import, doctor --json, badges CLI ----------
test('status.js: dashboard, --oneline, --tmux, --json, NO_COLOR, and Antigravity non-mixing pools', () => {
  const p = tmpPaths();
  remember({ session_id: 's1', rate_limits: { five_hour: { used_percentage: 42, resets_at: Math.floor(at(7200).getTime() / 1000) } } }, p, NOW);
  const dash = statusReport(p, { env: {}, platform: 'linux', now: NOW }).join('\n');
  assert.match(dash, /juice status \(Claude Code\)/);
  assert.match(dash, /Session\s+42%/);

  const json = JSON.parse(statusReport(p, { env: {}, platform: 'linux', now: NOW, json: true })[0]);
  assert.equal(json.host, 'claude');
  assert.equal(json.limits[0].used, 42);

  const plain = statusReport(p, { env: { NO_COLOR: '1' }, platform: 'linux', now: NOW, oneline: true, color: true })[0];
  assert.doesNotMatch(plain, /\x1b/);
  assert.match(plain, /Session .*42%/);

  const tm = statusReport(p, { env: {}, platform: 'linux', now: NOW, tmux: true })[0];
  assert.match(tm, /#\[/);
  assert.doesNotMatch(tm, /\x1b/);

  // Antigravity: if gemini has only week and 3p has only session, --oneline must NOT mix pools.
  const ap = paths({ AGY_CONFIG_DIR: tmpDir('juice-agy-st-'), JUICE_HOST: 'antigravity' });
  remember({
    product: 'antigravity', conversation_id: 'c1', model: { id: 'gemini-3-pro' },
    quota: { 'gemini-weekly': { remaining_fraction: 0.5, reset_in_seconds: 86400 }, '3p-5h': { remaining_fraction: 0.2, reset_in_seconds: 3600 } },
  }, ap, NOW);
  const agyOne = strip(statusReport(ap, { env: {}, platform: 'linux', now: NOW, oneline: true })[0]);
  assert.match(agyOne, /Weekly .*50%/);
  assert.doesNotMatch(agyOne, /Session/);

  // FUZZ-01: out-of-range subscriberSeenAt (9e15) never throws RangeError.
  const fp = tmpPaths();
  writeJsonAtomic(join(fp.cacheDir, 'lastseen.json'), { subscriberSeenAt: 9e15 });
  const fuzzJson = JSON.parse(statusReport(fp, { env: {}, platform: 'linux', now: NOW, json: true })[0]);
  assert.equal(fuzzJson.updatedAt, null);

  // CLI-01: expired cached readings are filtered out (expired Gemini pool does not shadow active 3P pool).
  const ep = paths({ AGY_CONFIG_DIR: tmpDir('juice-agy-exp-'), JUICE_HOST: 'antigravity' });
  writeJsonAtomic(join(ep.cacheDir, 'lastseen.json'), {
    subscriberSeenAt: NOW.getTime(),
    groups: {
      gemini: { fiveHour: { used: 90, resetsAt: at(-60).getTime() } },
      '3p': { fiveHour: { used: 40, resetsAt: at(3600).getTime() } },
    },
  });
  const expJson = JSON.parse(statusReport(ep, { env: {}, platform: 'linux', now: NOW, json: true })[0]);
  assert.equal(expJson.limits.length, 1);
  assert.equal(expJson.limits[0].pool, '3p');
  assert.equal(expJson.limits[0].used, 40);
  const expOne = strip(statusReport(ep, { env: {}, platform: 'linux', now: NOW, oneline: true })[0]);
  assert.match(expOne, /Session .*40%/);

  // CLI-03: Antigravity critical secondary pool surfaces in --oneline and --tmux.
  const cp = paths({ AGY_CONFIG_DIR: tmpDir('juice-agy-crit-'), JUICE_HOST: 'antigravity' });
  remember({
    product: 'antigravity', conversation_id: 'c2', model: { id: 'gemini-3-pro' },
    quota: {
      'gemini-5h': { remaining_fraction: 0.7, reset_in_seconds: 7200 },
      '3p-5h': { remaining_fraction: 0.05, reset_in_seconds: 3600 },
    },
  }, cp, NOW);
  const critOne = strip(statusReport(cp, { env: {}, platform: 'linux', now: NOW, oneline: true })[0]);
  assert.match(critOne, /3P Session .*95%.*!!/);
  const critTmux = statusReport(cp, { env: {}, platform: 'linux', now: NOW, tmux: true })[0];
  assert.match(critTmux, /3P Session/);

  // CLI-08: dashboard color output respects colors=terminal (to16) and truecolor=off (to256).
  writeJsonAtomic(p.settingsFile, { colors: 'terminal' });
  const dash16 = statusReport(p, { env: { COLORTERM: 'truecolor' }, platform: 'linux', now: NOW, color: true }).join('\n');
  assert.doesNotMatch(dash16, /\x1b\[38;2;/);
  assert.match(dash16, /\x1b\[(?:[39][0-7]|1;)/);
  writeJsonAtomic(p.settingsFile, { colors: 'claude', truecolor: 'off' });
  const dash256 = statusReport(p, { env: { COLORTERM: 'truecolor' }, platform: 'linux', now: NOW, color: true }).join('\n');
  assert.doesNotMatch(dash256, /\x1b\[38;2;/);
  assert.match(dash256, /\x1b\[38;5;/);
});

test('cli 2.0 commands: preview, looks --color, reset, export, import, doctor --json, badges add flags', async () => {
  const dir = tmpDir('juice-cli2-');
  const env = { CLAUDE_CONFIG_DIR: dir };

  // preview + missing --width error
  assert.equal((await runCli(['preview', '--width'], env)).code, 1);
  const pv = await runCli(['preview', '--width', '70', '--plan', 'gateway', '--plain'], env);
  assert.equal(pv.code, 0);
  assert.match(pv.out, /Budget/);

  // looks --color emits ANSI
  const lk = await runCli(['looks', '--color'], { ...env, COLORTERM: 'truecolor' });
  assert.equal(lk.code, 0);
  assert.match(lk.out, /\x1b\[/);

  // export & import (keeps fable & badges; warns on bad JSON values)
  await runCli(['set', 'look=dev', 'fable=on'], env);
  const expUrl = await runCli(['export'], env);
  assert.match(expUrl.out, /^https:\/\/.*#c=/);
  const expJson = JSON.parse((await runCli(['export', '--json'], env)).out);
  assert.equal(expJson.layout, 'stack');
  assert.equal('fable' in expJson, false);

  // reset asks first, then resets visuals while keeping fable=on
  assert.equal((await runCli(['reset'], env)).code, 2);
  assert.equal((await runCli(['reset', '--yes'], env)).code, 0);
  const afterReset = JSON.parse((await runCli(['get'], env)).out);
  assert.equal(afterReset.layout, 'bar');
  assert.equal(afterReset.fable, 'on');

  // import from link + from JSON with warning
  assert.equal((await runCli(['import', expUrl.out], env)).code, 2);
  assert.equal((await runCli(['import', expUrl.out, '--yes'], env)).code, 0);
  assert.equal(JSON.parse((await runCli(['get'], env)).out).layout, 'stack');
  const badJson = await runCli(['import', '{"layout":"nope","clock":"24h"}', '--yes'], env);
  assert.equal(badJson.code, 0);
  assert.match(badJson.out, /Warning: layout:/);

  // doctor --json
  const docJ = JSON.parse((await runCli(['doctor', '--json'], env)).out);
  assert.equal(docJ.host, 'claude');
  assert.equal(typeof docJ.ok, 'boolean');
  assert.equal(docJ.settings.clock, '24h');

  // badges add: --flag=val, repeated flag last-wins, rejects dangling flags
  assert.equal((await runCli(['badges', 'add', 'echo hi', '--interval', '--yes'], env)).code, 1);
  const bAdd = await runCli(['badges', 'add', 'echo hi', '--interval=10', '--interval', '25', '--position=right', '--label=GIT', '--yes'], env);
  assert.equal(bAdd.code, 0, bAdd.err);
  const bList = await runCli(['badges', 'list'], env);
  assert.match(bList.out, /\[25s, right, label:GIT\]/);

  // Antigravity doctor mentions Antigravity (not Claude) for project override + tmux hint
  const agyDir = tmpDir('juice-agy-doc-');
  const proj = join(agyDir, 'proj');
  mkdirSync(join(proj, '.gemini'), { recursive: true });
  writeFileSync(join(proj, '.gemini', 'settings.json'), JSON.stringify({ statusLine: { command: 'echo x' } }));
  const ap = paths({ AGY_CONFIG_DIR: agyDir, JUICE_HOST: 'antigravity' });
  writeJsonAtomic(ap.claudeSettings, { statusLine: { command: 'echo y' } });
  const agyDoc = doctor(ap, { env: { TMUX: '/tmp/tmux' }, platform: 'linux', now: NOW, cwd: proj, version: '2.0.0' }).join('\n');
  assert.match(agyDoc, /Antigravity can do it for you/);
  assert.match(agyDoc, /Inside tmux, COLORTERM/);
  const agyDocJ = doctorJson(ap, { env: { TMUX: '/tmp/tmux' }, platform: 'linux', now: NOW, cwd: proj, version: '2.0.0' });
  assert.equal(agyDocJ.host, 'antigravity');
  assert.equal(agyDocJ.terminal.inTmux, true);
});

test('RT-GIT-01: git.js rejects intermediate symlink/junction component inside gitdir path', () => {
  const root = tmpDir('juice-git-junc-');
  const realParent = join(root, 'real-parent');
  const subGit = join(realParent, 'sub-git');
  const repo = join(root, 'repo');
  mkdirSync(subGit, { recursive: true });
  mkdirSync(repo, { recursive: true });
  writeFileSync(join(subGit, 'HEAD'), 'ref: refs/heads/escaped-via-junction\n');
  const link = join(repo, 'junc');
  try {
    symlinkSync(realParent, link, process.platform === 'win32' ? 'junction' : 'dir');
  } catch {
    rmSync(root, { recursive: true, force: true });
    return;
  }
  writeFileSync(join(repo, '.git'), 'gitdir: ./junc/sub-git\n');
  try {
    assert.equal(readGitBranch(repo), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
