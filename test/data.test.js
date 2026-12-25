import { NOW, at, fixture } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalize, agyGroupOf } from '../plugin/src/data.js';
import { remember, recall } from '../plugin/src/lastseen.js';
import { sendsPromptCache, toSave, toShow, accountOf } from '../plugin/src/readings.js';
import { SAMPLES, withAccount, withHost } from '../plugin/src/samples.js';

const nowS = Math.floor(NOW / 1000);
// Last seen as lastseen.js answers it: the saved Session and Weekly readings, no other chats.
const seen = (ago = 86400000, five = { used: 30, resetsAt: nowS + 3600 }, seven = { used: 20, resetsAt: nowS + 86400 }) => ({
  subscriberSeenAt: NOW.getTime() - ago,
  session: { saved: five, sent: [] },
  week: { saved: seven, sent: [] },
});
// A chat before its first reply: no rate_limits and nothing spent yet.
const newChat = () => ({ ...fixture('payg'), cost: { total_cost_usd: 0 } });

test('busy subscriber', () => {
  const d = normalize(fixture('busy'), {}, NOW);
  assert.equal(d.account, 'subscriber');
  assert.equal(d.limits.session.used, 47);
  assert.equal(d.limits.session.windowSec, 18000);
  assert.equal(d.limits.session.resetsAt.getTime(), (nowS + 7800) * 1000);
  assert.equal(d.limits.week.windowSec, 604800);
  assert.equal(d.memoryUsed, 64);
  assert.equal(d.effort, 'high');
  assert.equal(d.costUsd, 3.42);
  assert.deepEqual(d.model, { name: 'Opus 5.5', isFable: false });
  assert.equal(d.now, NOW);
});

// Claude Code sends one decimal: 99.6 is nearly out, not out, so it must not show (and act) as used up.
test('a limit shows 100% only when it really is used up', () => {
  const used = (p) => normalize({ rate_limits: { five_hour: { used_percentage: p, resets_at: nowS + 3600 } } }, {}, NOW).limits.session.used;
  assert.deepEqual([99.4, 99.5, 99.6, 99.9, 100, 100.4, 130, 0.4, -3].map(used), [99, 99, 99, 99, 100, 100, 100, 0, 0]);
});

test('this window\'s number beats a saved one that has already ended, even without a reset time', () => {
  const ended = seen(undefined, { used: 30, resetsAt: nowS - 7200 });
  const d = normalize({ rate_limits: { five_hour: { used_percentage: 95 } } }, { lastSeen: ended }, NOW);
  assert.equal(d.limits.session.used, 95, 'not the ended 30%, which would show as an empty battery');
});

test('payg without lastSeen', () => {
  for (const name of ['payg', 'empty-rate-limits']) {
    const d = normalize(fixture(name), { lastSeen: null }, NOW);
    assert.equal(d.account, 'payg');
    assert.equal(d.limits.session, undefined);
    assert.equal(d.limits.week, undefined);
  }
});

test('lastSeen within 30 days makes a subscriber and fills the windows', () => {
  const d = normalize(newChat(), { lastSeen: seen() }, NOW);
  assert.equal(d.account, 'subscriber');
  assert.equal(d.limits.session.used, 30);
  assert.equal(d.limits.week.used, 20);
  assert.equal(d.limits.week.windowSec, 604800);
});

test('after a reply that brought no limits, lastSeen is another account', () => {
  const replied = { ...fixture('payg'), prompt_cache: { warm: true } }; // Claude Code adds prompt_cache after the first reply
  const d = normalize(replied, { lastSeen: seen() }, NOW);
  assert.equal(d.account, 'payg');
  assert.deepEqual(d.limits, {});
});

test('on Claude Code before 2.1.251 (no prompt_cache ever), a resumed chat keeps its batteries instead of "spent $"', () => {
  assert.deepEqual(['2.1.250', '2.1.251', '2.2.0', '3.0.0', '1.9.999', undefined, 'x'].map(sendsPromptCache), [false, true, true, true, false, true, true]);
  const resumed = { ...fixture('payg'), version: '2.1.200' }; // cost restored by --resume, no rate_limits yet
  const d = normalize(resumed, { lastSeen: seen() }, NOW);
  assert.equal(d.account, 'subscriber');
  assert.equal(d.limits.session.used, 30);
});

test('a resumed chat (cost restored, no reply yet) still counts as the subscriber it was', () => {
  const resumed = fixture('payg'); // cost 1.25, no rate_limits, no prompt_cache
  const d = normalize(resumed, { lastSeen: seen() }, NOW);
  assert.equal(d.account, 'subscriber');
  assert.equal(d.limits.session.used, 30);
});

test('an idle window shows the newer saved reading, not its own old one', () => {
  const idle = fixture('busy'); // its own Session: 47%, window ends in 2h 10m
  const newer = seen(undefined, { used: 60, resetsAt: nowS + 7800 }); // another session saw 60% since
  assert.equal(normalize(idle, { lastSeen: newer }, NOW).limits.session.used, 60);
  idle.rate_limits.five_hour = { used_percentage: 90, resets_at: nowS - 600 }; // its window already ended
  const nextWindow = seen(undefined, { used: 4, resetsAt: nowS + 17000 });
  assert.equal(normalize(idle, { lastSeen: nextWindow }, NOW).limits.session.used, 4);
});

test('lastSeen older than 30 days is payg', () => {
  const d = normalize(fixture('payg'), { lastSeen: seen(31 * 86400000) }, NOW);
  assert.equal(d.account, 'payg');
  assert.equal(d.limits.session, undefined);
});

test('fresh stdin beats lastSeen', () => {
  const d = normalize(fixture('busy'), { lastSeen: seen() }, NOW);
  assert.equal(d.limits.session.used, 47);
});

test('gateway has a budget and no session/week', () => {
  const d = normalize(fixture('gateway'), {}, NOW);
  assert.equal(d.account, 'gateway');
  assert.equal(d.limits.budget.used, 63);
  assert.equal(d.limits.budget.windowSec, null);
  assert.equal(d.limits.budget.resetsAt.getTime(), (nowS + 864000) * 1000);
  assert.equal(d.limits.session, undefined);
  assert.equal(d.limits.week, undefined);
});

test('spend_limit without used_percentage omits budget', () => {
  const s = fixture('gateway');
  delete s.rate_limits.spend_limit.used_percentage;
  assert.equal(normalize(s, {}, NOW).limits.budget, undefined);
});

// How old a fetched reading may be is readFetched's rule (test/fetched.test.js): here it arrives already counting.
test('fable only from a fetched reading', () => {
  const iso = new Date(NOW.getTime() + 86400000).toISOString();
  const d = normalize(fixture('busy'), { fetched: { fable: { used: 41, resetsAt: iso } } }, NOW);
  assert.equal(d.limits.fable.used, 41);
  assert.equal(d.limits.fable.windowSec, 604800);
  assert.equal(d.limits.fable.resetsAt.toISOString(), iso);
  assert.equal(normalize(fixture('busy'), {}, NOW).limits.fable, undefined);
});

// Live usage from Anthropic (fetched next to the Fable number) keeps idle and brand-new windows current.
const iso = (s) => new Date((nowS + s) * 1000 + 300).toISOString(); // a few hundred ms off, like the real service
const live = (session, week) => ({ session, week });

test('live usage: in the same window the higher reading wins', () => {
  const d = normalize(fixture('busy'), { fetched: live({ used: 60, resetsAt: iso(7800) }, { used: 40, resetsAt: iso(277200) }) }, NOW);
  assert.equal(d.limits.session.used, 60);
  assert.equal(d.limits.week.used, 50);
});

test('live usage: a newer window wins even with a lower number, once ours has ended', () => {
  const s = fixture('busy');
  s.rate_limits.five_hour.resets_at = nowS - 60; // an idle window still showing the window that just ended
  const d = normalize(s, { fetched: live({ used: 3, resetsAt: iso(18000 - 60) }) }, NOW);
  assert.equal(d.limits.session.used, 3);
  assert.equal(d.limits.session.windowSec, 18000);
});

test('live usage: at the reset, a window one source says still runs is not shown as reset', () => {
  const s = fixture('busy');
  s.rate_limits.five_hour = { used_percentage: 28, resets_at: nowS }; // this window says it resets right now
  const d = normalize(s, { fetched: live({ used: 28, resetsAt: iso(6) }) }, NOW); // the service: 6 seconds more
  assert.equal(d.limits.session.used, 28);
  assert.ok(d.limits.session.resetsAt > NOW, 'not drawn as refilled while the service still counts it');
});

test('live usage from another window while ours is still running is another account, so ours stays', () => {
  const d = normalize(fixture('busy'), { fetched: live({ used: 80, resetsAt: iso(7800 + 9000) }, { used: 70, resetsAt: iso(500000) }) }, NOW);
  assert.equal(d.limits.session.used, 47);
  assert.equal(d.limits.week.used, 50);
});

test('a new chat with no numbers yet shows live usage', () => {
  const d = normalize(newChat(), { lastSeen: seen(), fetched: live({ used: 33, resetsAt: iso(3600) }, { used: 25, resetsAt: iso(86400) }) }, NOW);
  assert.equal(d.account, 'subscriber');
  assert.equal(d.limits.session.used, 33);
  assert.equal(d.limits.week.used, 25);
});

test('live usage never makes an API-key user a subscriber', () => {
  const d = normalize(fixture('payg'), { fetched: live({ used: 33, resetsAt: iso(3600) }) }, NOW);
  assert.equal(d.account, 'payg');
  assert.equal(d.limits.session, undefined);
});

test('API-key and gateway users never get a Fable battery, even with a fresh Fable reading', () => {
  const fetched = { fable: { used: 41, resetsAt: new Date(NOW.getTime() + 86400000).toISOString() } };
  for (const name of ['payg', 'gateway']) assert.equal(normalize(fixture(name), { fetched }, NOW).limits.fable, undefined, name);
  assert.equal(normalize(fixture('busy'), { fetched }, NOW).limits.fable.used, 41, 'subscribers still get it');
});

test('model name is stripped; fable detected by id then name', () => {
  const s = fixture('busy');
  s.model.display_name = '\x1b[31mOpus\x1b[0m';
  assert.equal(normalize(s, {}, NOW).model.name, 'Opus');
  s.model = { id: 'claude-fable-5-1', display_name: 'X' };
  assert.equal(normalize(s, {}, NOW).model.isFable, true);
  s.model = { display_name: 'Fable 5.1' };
  assert.equal(normalize(s, {}, NOW).model.isFable, true);
  s.model = { id: 'x' };
  assert.equal(normalize(s, {}, NOW).model, null);
});

test('memoryUsed falls back to current_usage, else null', () => {
  const s = fixture('busy');
  s.context_window.used_percentage = null;
  s.context_window.current_usage = { input_tokens: 20000, cache_creation_input_tokens: 40000, cache_read_input_tokens: 60000 };
  assert.equal(normalize(s, {}, NOW).memoryUsed, 60);
  s.context_window.current_usage = null;
  assert.equal(normalize(s, {}, NOW).memoryUsed, null);
  s.context_window = { context_window_size: 1000000, used_percentage: 12 };
  assert.equal(normalize(s, {}, NOW).memoryUsed, 12);
});

test('odd input hides pieces and clamps', () => {
  const s = fixture('busy');
  s.context_window.used_percentage = 140;
  s.rate_limits.five_hour.used_percentage = NaN;
  s.rate_limits.seven_day.used_percentage = -5;
  s.effort.level = 'turbo';
  s.cost.total_cost_usd = 'x';
  const d = normalize(s, { badges: ['ok', 3, null] }, NOW);
  assert.equal(d.memoryUsed, 100);
  assert.equal(d.limits.session, undefined);
  assert.equal(d.limits.week.used, 0);
  assert.equal(d.effort, null);
  assert.equal(d.costUsd, null);
  assert.deepEqual(d.badges, ['ok']);
});

test('null stdin', () => {
  const d = normalize(null, {}, NOW);
  assert.equal(d.model, null);
  assert.equal(d.effort, null);
  assert.equal(d.memoryUsed, null);
  assert.deepEqual(d.limits, {});
  assert.equal(d.account, 'payg');
  assert.deepEqual(d.badges, []);
});

test('unusable reset times become null, not Invalid Date', () => {
  const s = fixture('busy');
  s.rate_limits.five_hour.resets_at = 1e20;
  assert.equal(normalize(s, {}, NOW).limits.session.resetsAt, null);
  const f = normalize(fixture('busy'), { fetched: { fable: { used: 5, resetsAt: 'garbage' } } }, NOW);
  assert.equal(f.limits.fable.resetsAt, null);
  const l = normalize(newChat(), { lastSeen: seen(undefined, { used: 30, resetsAt: 1e20 }) }, NOW);
  assert.equal(l.limits.session.resetsAt, null);
});

test('model name loses OSC sequences and line breaks', () => {
  const s = fixture('busy');
  s.model.display_name = '\x1b]0;x\x07\x1b[31mhi';
  assert.equal(normalize(s, {}, NOW).model.name, 'hi');
  s.model.display_name = ' a\nb\tc ';
  assert.equal(normalize(s, {}, NOW).model.name, 'a b c');
});

test('a window signed into another account shows its own numbers, not the saved account\'s later window', () => {
  const s = fixture('busy'); // own Session 47%, resets in 2h 10m; own Weekly too
  const other = seen(undefined, { used: 80, resetsAt: nowS + 17000 }, { used: 90, resetsAt: s.rate_limits.seven_day.resets_at + 86400 });
  const d = normalize(s, { lastSeen: other }, NOW);
  assert.equal(d.limits.session.used, 47);
  assert.equal(d.limits.week.used, s.rate_limits.seven_day.used_percentage);
});

// Plays refreshes through remember() then normalize(), as the status line does, and returns what the last one shows.
function play(refreshes) {
  const dir = mkdtempSync(join(tmpdir(), 'juice-data-'));
  try {
    let d;
    for (const [stdin, t] of refreshes) d = normalize(stdin, { lastSeen: remember(stdin, { cacheDir: dir }, t) }, t);
    return d;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('after an account switch, a /clear window\'s old copy cannot lower what a new chat just sent for the same week', () => {
  const weekA = nowS + 5 * 86400, weekB = nowS + 86400; // two accounts, both weeks still running
  const week = (session_id, used, resets_at) => ({ session_id, rate_limits: { seven_day: { used_percentage: used, resets_at } } });
  const b = week('b', 10, weekB), a = week('a-new', 40, weekA), cleared = week('a-cleared', 22, weekA);
  assert.equal(play([[b, NOW], [a, at(10)]]).limits.week.used, 40);
  assert.equal(play([[b, NOW], [a, at(10)], [cleared, at(20)]]).limits.week.used, 40, 'not the 22% the cleared window still carries');
});

test('a reset time sent in milliseconds is not stretched a thousand times', () => {
  const s = fixture('busy');
  s.rate_limits.five_hour.resets_at = (nowS + 7800) * 1000;
  assert.equal(normalize(s, {}, NOW).limits.session.resetsAt.getTime(), (nowS + 7800) * 1000);
});

test('a reset time of zero or below is unknown, not a window that already ended', () => {
  const lim = (resets_at) => normalize({ rate_limits: { five_hour: { used_percentage: 95, resets_at } } }, {}, NOW).limits.session;
  for (const r of [0, -5, '1970-01-01T00:00:00Z', '1969-06-01T00:00:00Z']) {
    assert.equal(lim(r).resetsAt, null, String(r));
    assert.equal(lim(r).used, 95, String(r));
  }
});

test('H4: unknown reset time (null) is never treated as ended in 1970 or sameWindow as another null', () => {
  // Live own with resetsAt: null beats a running saved reading.
  const running = seen(undefined, { used: 20, resetsAt: nowS + 3600 });
  const d1 = normalize({ rate_limits: { five_hour: { used_percentage: 80, resets_at: 0 } } }, { lastSeen: running }, NOW);
  assert.equal(d1.limits.session.used, 80);
  assert.equal(d1.limits.session.resetsAt, null);

  // Own with resetsAt: null is never replaced by a fetched reading as if own had ended in 1970.
  const d2 = normalize(
    { rate_limits: { five_hour: { used_percentage: 80, resets_at: 0 } } },
    { fetched: live({ used: 15, resetsAt: iso(7200) }) },
    NOW,
  );
  assert.equal(d2.limits.session.used, 80);
  assert.equal(d2.limits.session.resetsAt, null);

  // Two null-reset readings in own and sent are not sameWindow.
  const shown = toShow({ own: { used: 10, resetsAt: null }, sent: [{ used: 90, resetsAt: null }] }, NOW);
  assert.equal(shown.used, 10);

  // toSave: seen with null resetsAt replaces an ended kept reading, and is not treated as ended or sameWindow with null.
  const past = { used: 50, resetsAt: NOW.getTime() - 60000 };
  const unknown = { used: 0, resetsAt: null };
  assert.deepEqual(toSave(past, unknown, { known: false, news: false }, NOW), unknown);
  assert.deepEqual(toSave({ used: 10, resetsAt: null }, { used: 90, resetsAt: null }, { known: false, news: false }, NOW), { used: 10, resetsAt: null });
  assert.deepEqual(toSave({ used: 10, resetsAt: null }, { used: 90, resetsAt: null }, { known: true, news: true }, NOW), { used: 90, resetsAt: null });
});

test('M5: agyGroupOf classifies underscored/compact 3p model IDs and Fable as 3p without falsely matching Gemini', () => {
  for (const id of [
    'MODEL_CLAUDE_4_5_SONNET', 'claude_opus_4_6', 'gpt4o', 'gpt5', 'openai_o3',
    'o3_pro', 'o4-mini', 'o1_preview', 'fable-5-1', 'Fable 5.1', 'haiku-4.5',
  ]) {
    assert.equal(agyGroupOf({ id, display_name: '' }), '3p', id);
  }
  for (const id of [
    'gemini-2.5-pro', 'gemini-3-flash', 'Gemini 4 Neon', 'MODEL_GEMINI_2_5_PRO',
    'pro1', 'neo3', 'v2o4', 'o30', 'octopus', 'fabled',
  ]) {
    assert.equal(agyGroupOf({ id, display_name: '' }), 'gemini', id);
  }
});

test('M6 & L27: extras.host=antigravity, Extra High suffix, and word-bounded payg/api plan_tier', () => {
  const base = {
    model: { id: 'Gemini 4 Neon', display_name: 'Gemini 4 Neon (Extra High)', effort: 'xhigh' },
    quota: { 'gemini-5h': { remaining_fraction: 0.75, reset_in_seconds: 3600 } },
    cost: { total_usd: 1.5 },
  };
  const d = normalize(base, { host: 'antigravity', fetched: { fable: { used: 50, resetsAt: iso(86400) } } }, NOW);
  assert.equal(d.host, 'antigravity');
  assert.equal(d.model.name, 'Gemini 4 Neon');
  assert.equal(d.limits.session.used, 25);
  assert.equal(d.limits.fable, undefined);
  assert.equal(d.costUsd, 1.5);

  for (const tier of ['Rapid', 'Capital', 'Pro']) {
    const r = normalize({ product: 'antigravity', plan_tier: tier }, { lastSeen: seen() }, NOW);
    assert.equal(r.account, 'subscriber', tier);
  }
  for (const tier of ['PAYG', 'API', 'API Key']) {
    const r = normalize({ product: 'antigravity', plan_tier: tier }, { lastSeen: seen() }, NOW);
    assert.equal(r.account, 'payg', tier);
  }
});

test('M9: agyBucket falls back to reset_in_seconds when reset_time is unparseable or epoch-0', () => {
  for (const bad of ['not-a-date', '1970-01-01T00:00:00Z', '1969-01-01T00:00:00Z']) {
    const d = normalize({
      product: 'antigravity',
      quota: { 'gemini-5h': { remaining_fraction: 0.6, reset_time: bad, reset_in_seconds: 1800 } },
    }, {}, NOW);
    assert.equal(d.limits.session.used, 40, bad);
    assert.equal(d.limits.session.resetsAt.getTime(), NOW.getTime() + 1800e3, bad);
  }
});

test('L12: future subscriberSeenAt (clock ahead) does not grant subscriber status', () => {
  const futureSeen = seen(-60000); // 1 minute in the future
  assert.equal(normalize(newChat(), { lastSeen: futureSeen }, NOW).account, 'payg');
  assert.equal(normalize({ product: 'antigravity', plan_tier: 'Pro' }, { lastSeen: futureSeen }, NOW).account, 'payg');
});

test('memoryUsed fallback handles partial current_usage and agyBucket avoids IEEE-754 float drift', () => {
  const s1 = { context_window: { context_window_size: 200000, current_usage: { input_tokens: 80000 } } };
  assert.equal(normalize(s1, {}, NOW).memoryUsed, 40);
  const s2 = { context_window: { context_window_size: 200000, current_usage: { input_tokens: 50000, cache_read_input_tokens: 30000 } } };
  assert.equal(normalize(s2, {}, NOW).memoryUsed, 40);
  const s3 = { context_window: { context_window_size: 200000, current_usage: {} } };
  assert.equal(normalize(s3, {}, NOW).memoryUsed, null);

  for (const [rem, exact] of [[0.34, 66], [0.41, 59], [0.55, 45], [0.9, 10]]) {
    const d = normalize({ product: 'antigravity', quota: { 'gemini-5h': { remaining_fraction: rem, reset_in_seconds: 3600 } } }, {}, NOW);
    assert.equal(d.limits.session.used, exact);
  }
});

test('FUZZ-03: readings time() handles string and non-Date resetsAt without throwing', () => {
  const futureIso = new Date(NOW.getTime() + 3600e3).toISOString();
  const pastIso = new Date(NOW.getTime() - 3600e3).toISOString();
  assert.equal(toShow({ own: { used: 20, resetsAt: futureIso }, fetched: { used: 45, resetsAt: futureIso } }, NOW).used, 45);
  assert.equal(toSave({ used: 50, resetsAt: pastIso }, { used: 10, resetsAt: futureIso }, { known: false, news: false }, NOW).used, 10);
  assert.equal(toShow({ own: { used: 30, resetsAt: {} }, saved: { used: 50, resetsAt: true } }, NOW).used, 30);
});

test('DATA-01: live spend_limit beats cached recent subscriber; empty spend_limit stays payg', () => {
  const gw = fixture('gateway'); // has valid spend_limit, no prompt_cache
  assert.equal(normalize(gw, { lastSeen: seen() }, NOW).account, 'gateway');
  assert.equal(accountOf({ input: {}, hasLimits: false, subscriberSeenAt: NOW.getTime() - 1000, spendLimit: true }, NOW), 'gateway');

  // Empty spend_limit: {} has no valid budget and must not suppress PAYG cost.
  const emptySpend = { rate_limits: { spend_limit: {} }, cost: { total_cost_usd: 1.5 } };
  const d = normalize(emptySpend, {}, NOW);
  assert.equal(d.account, 'payg');
  assert.equal(d.limits.budget, undefined);
});

test('DATA-02..06, MATH-006/007, SEC-03: period flattening, nonNeg tokens, unrounded fallback, agyBucket 100 reserve, plan_tier, 3P models, effort', () => {
  // spend_limit.period flattens CR/LF/tab and strips ANSI.
  const gw = normalize({
    rate_limits: { spend_limit: { used_percentage: 40, period: '\x1b[31mper\n\tmonth\r\n\x1b[0m' } },
  }, {}, NOW);
  assert.equal(gw.limits.budget.period, 'per month');

  // Negative current_usage token counts are rejected.
  const negTok = normalize({
    context_window: {
      context_window_size: 200000,
      current_usage: { input_tokens: -500, cache_creation_input_tokens: -100, cache_read_input_tokens: -50 },
    },
  }, {}, NOW);
  assert.equal(negTok.memoryUsed, null);
  assert.equal(negTok.tokens, null);
  assert.equal(negTok.cacheHitPct, null);

  const partialNeg = normalize({
    context_window: {
      context_window_size: 200000,
      current_usage: { input_tokens: 50000, cache_read_input_tokens: -1000 },
    },
  }, {}, NOW);
  assert.equal(partialNeg.tokens.used, 50000);
  assert.equal(partialNeg.cacheHitPct, null);

  // Fallback tokensUsed uses raw unrounded percentage instead of rounded memoryUsed.
  const rawUsed = normalize({ context_window: { context_window_size: 1000000, used_percentage: 32.4 } }, {}, NOW);
  assert.equal(rawUsed.memoryUsed, 32);
  assert.equal(rawUsed.tokens.used, 324000);
  const rawRem = normalize({ context_window: { context_window_size: 1000000, remaining_percentage: 67.6 } }, {}, NOW);
  assert.equal(rawRem.memoryUsed, 32);
  assert.equal(rawRem.tokens.used, 324000);

  // agyBucket reserves 100 strictly for rem <= 0.
  const tinyRem = normalize({
    product: 'antigravity',
    quota: { 'gemini-5h': { remaining_fraction: 1e-7, reset_in_seconds: 3600 } },
  }, {}, NOW);
  assert.equal(tinyRem.limits.session.used, 99);
  const zeroRem = normalize({
    product: 'antigravity',
    quota: { 'gemini-5h': { remaining_fraction: 0, reset_in_seconds: 3600 } },
  }, {}, NOW);
  assert.equal(zeroRem.limits.session.used, 100);

  // plan_tier PAYG regex handles underscores and pay-as-you-go variants.
  for (const tier of ['API_KEY', 'pay_as_you_go', 'Pay-as-you-go', 'Pay As You Go', 'PAYG']) {
    assert.equal(normalize({ product: 'antigravity', plan_tier: tier }, { lastSeen: seen() }, NOW).account, 'payg', tier);
  }
  for (const tier of ['Rapid', 'Capital', 'Pro']) {
    assert.equal(normalize({ product: 'antigravity', plan_tier: tier }, { lastSeen: seen() }, NOW).account, 'subscriber', tier);
  }

  // Extended THIRD_PARTY_MODEL families vs Google/Gemini codenames.
  for (const id of ['chatgpt-4o-latest', 'codellama-34b', 'codestral-latest', 'devstral-small', 'pixtral-12b', 'ministral-8b', 'qwq-32b']) {
    assert.equal(agyGroupOf({ id }), '3p', id);
  }
  for (const id of ['pro1', 'neo3', 'gemma-3-27b', 'gemini-3.1-pro', 'orchestrator']) {
    assert.equal(agyGroupOf({ id }), 'gemini', id);
  }

  // Lowercase input.effort.level and strip (None) suffix when rawEffort === 'none'.
  const hi = normalize({ effort: { level: 'High' }, model: { display_name: 'Opus 5.5' } }, {}, NOW);
  assert.equal(hi.effort, 'high');
  const noneAgy = normalize({
    product: 'antigravity',
    effort: { level: 'None' },
    model: { id: 'Gemini 4 Neon', display_name: 'Gemini 4 Neon (None)' },
  }, {}, NOW);
  assert.equal(noneAgy.effort, null);
  assert.equal(noneAgy.model.name, 'Gemini 4 Neon');
});

test('SM-01 & SM-03: Claude lastseen computes news per bucket, ignores 1s reset jitter, and prunes stale history', () => {
  const dir = mkdtempSync(join(tmpdir(), 'juice-sm01-'));
  const p = { cacheDir: dir };
  try {
    const r5 = nowS + 7200, r7 = nowS + 5 * 86400;
    // s1 sends 5h=40%, 7d=30%.
    remember({ session_id: 's1', rate_limits: { five_hour: { used_percentage: 40, resets_at: r5 }, seven_day: { used_percentage: 30, resets_at: r7 } } }, p, NOW);
    // s2 raises 7d to 60%.
    remember({ session_id: 's2', rate_limits: { five_hour: { used_percentage: 40, resets_at: r5 }, seven_day: { used_percentage: 60, resets_at: r7 } } }, p, at(10));
    // s1 updates ONLY 5h to 45% while still repeating 7d=30%: must NOT clobber 7d=60%!
    const after = remember({ session_id: 's1', rate_limits: { five_hour: { used_percentage: 45, resets_at: r5 }, seven_day: { used_percentage: 30, resets_at: r7 } } }, p, at(20));
    assert.equal(after.session.saved.used, 45);
    assert.equal(after.week.saved.used, 60);

    // 1s resets_at jitter in s1 must NOT fabricate news or clobber s2's higher 5h.
    remember({ session_id: 's2', rate_limits: { five_hour: { used_percentage: 55, resets_at: r5 }, seven_day: { used_percentage: 60, resets_at: r7 } } }, p, at(30));
    const jitter = remember({ session_id: 's1', rate_limits: { five_hour: { used_percentage: 45, resets_at: r5 + 1 }, seven_day: { used_percentage: 30, resets_at: r7 - 1 } } }, p, at(40));
    assert.equal(jitter.session.saved.used, 55);
    assert.equal(jitter.week.saved.used, 60);

    // SM-03: when five_hour reading is missing/expired, expired history entries are pruned instead of kept forever.
    const later = at(3 * 3600); // past r5 (2h)
    remember({ session_id: 's2', rate_limits: { seven_day: { used_percentage: 65, resets_at: r7 } } }, p, later);
    const pruned = recall(p);
    assert.deepEqual(pruned.session.history, []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('SAMP-01: withAccount gateway varies by sample state and is ignored for Antigravity', () => {
  const q = withAccount(SAMPLES.quiet, 'gateway');
  const b = withAccount(SAMPLES.busy, 'gateway');
  const t = withAccount(SAMPLES.trouble, 'gateway');
  assert.equal(q.account, 'gateway');
  assert.equal(q.limits.budget.used, 22);
  assert.equal(q.limits.budget.usedUsd, 110);
  assert.equal(b.limits.budget.used, 63);
  assert.equal(b.limits.budget.usedUsd, 314.12);
  assert.equal(t.limits.budget.used, 94);
  assert.equal(t.limits.budget.usedUsd, 470);

  const agy = withAccount(withHost(SAMPLES.busy, 'antigravity'), 'gateway');
  assert.equal(agy.account, 'subscriber');
  assert.equal(agy.limits.budget, undefined);
  assert.ok(agy.limits.session && agy.limits.week);
});
