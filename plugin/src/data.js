import { strip } from './render/ansi.js';
import { toShow, accountOf, toMs } from './readings.js';

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const nonNeg = (v) => { const n = num(v); return n !== null && n >= 0 ? n : null; };
// Whole percents, but 100 only when really used up: 99.6% rounds to 99, not to a "used up" that would block nothing.
const pct = (v) => { const n = num(v); return n === null ? null : n >= 100 ? 100 : Math.min(99, Math.round(Math.max(0, n))); };
const obj = (v) => (v && typeof v === 'object' ? v : {});
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const SESSION_SEC = 18000, WEEK_SEC = 604800;
const DAY = 86400000;
// Match third-party model families explicitly (Claude, GPT/OpenAI, DeepSeek, Qwen, Llama, Mistral, Kimi, GLM, MiniMax, Grok, Cohere)
// so Google/Gemini first-party IDs and internal codenames (e.g. pro1, neo3) stay in the gemini quota pool.
const THIRD_PARTY_MODEL = /(?:^|[^a-z0-9])(?:claude|anthropic|sonnet|opus|haiku|fable|openai|chatgpt|gpt|codex|o[134](?![0-9])|deepseek|qwen|qwq|llama|codellama|mistral|mixtral|codestral|devstral|pixtral|ministral|kimi|moonshot|glm|zhipu|minimax|grok|xai|cohere|command-?[ar])(?:[^a-z]|$)/i;
const AGY_EFFORT_SUFFIX = /\s*\((?:none|low|medium|high|extra(?:\s+high)?|xhigh|max)\)\s*$/i;
const folderOf = (p) => {
  if (typeof p !== 'string') return null;
  const trimmed = p.replace(/[\\/]+$/, '');
  if (!trimmed || /^[A-Za-z]:$/.test(trimmed)) return null;
  const base = trimmed.split(/[\\/]/).pop() ?? '';
  const clean = strip(base.replace(/[\r\n\t]+/g, ' ')).trim();
  return clean || null;
};

// resetsAt in epoch seconds, or an ISO string for the Fable extra or Antigravity quota.
function limit(used, resetsAt, windowSec, extra) {
  used = pct(used);
  if (used === null) return undefined;
  const t = typeof resetsAt === 'string' ? Date.parse(resetsAt) : num(resetsAt) === null ? NaN : toMs(resetsAt);
  const d = new Date(t > 0 ? t : NaN); // out-of-range values (1e20) give an Invalid Date; zero or below is "unknown", not "long ago"
  return { used, resetsAt: Number.isNaN(d.getTime()) ? null : d, windowSec, ...(extra || {}) };
}

export function agyGroupOf(model) {
  const m = obj(model);
  const text = `${typeof m.id === 'string' ? m.id : ''} ${typeof m.display_name === 'string' ? m.display_name : ''}`.trim();
  if (!text) return 'gemini';
  return THIRD_PARTY_MODEL.test(text) ? '3p' : 'gemini';
}

function agyBucket(raw, now) {
  const b = obj(raw);
  if (b.disabled === true) return null;
  const rem = num(b.remaining_fraction);
  if (rem === null) return null;
  const clamped = Math.max(0, Math.min(1, rem));
  // Round to 4 decimal places so IEEE-754 drift (e.g. (1 - 0.9) * 100 = 9.999999999999998) never leaks into lastseen.
  // Reserve 100 strictly for rem <= 0 so a tiny positive remaining_fraction never renders as "used up".
  const rawUsed = Math.round((1 - clamped) * 1e6) / 1e4;
  const used = clamped > 0 ? Math.min(99.9999, rawUsed) : 100;
  let resetsAt = null;
  if (typeof b.reset_time === 'string' && b.reset_time.trim()) {
    const parsed = Date.parse(b.reset_time);
    if (parsed > 0) resetsAt = parsed;
  }
  if (resetsAt === null) {
    const sec = num(b.reset_in_seconds);
    if (sec !== null && sec > 0) resetsAt = now.getTime() + sec * 1000;
  }
  return { used, resetsAt };
}

// Antigravity sends quota buckets keyed by model group (gemini-5h, gemini-weekly, 3p-5h, 3p-weekly).
// Follow the active model's group; fall back to the other group only if the active group has no buckets.
export function agyQuotaLimits(input, now) {
  const quota = obj(input?.quota);
  const preferred = agyGroupOf(input?.model);
  const order = preferred === '3p' ? ['3p', 'gemini'] : ['gemini', '3p'];
  const entries = Object.entries(quota)
    .map(([k, v]) => [k, agyBucket(v, now)])
    .filter(([, b]) => b !== null);
  const byKey = Object.fromEntries(entries);
  const pick = (g) => {
    const s = byKey[`${g}-5h`] ?? null;
    const w = byKey[`${g}-weekly`] ?? null;
    return s || w ? { group: g, five: s, seven: w } : null;
  };
  const gem = pick('gemini'), tp = pick('3p');
  const hasBothGroups = !!(gem && tp);
  let chosen = order.map(pick).find(Boolean) ?? null;
  if (!chosen && entries.length) {
    const five = entries.find(([k]) => /(?:^|-)5h$/i.test(k))?.[1] ?? null;
    const seven = entries.find(([k]) => /(?:^|-)weekly$/i.test(k))?.[1] ?? null;
    if (five || seven) chosen = { group: preferred, five, seven };
  }
  const toPool = (p) => (p ? {
    session: p.five ? limit(p.five.used, p.five.resetsAt, SESSION_SEC) : undefined,
    week: p.seven ? limit(p.seven.used, p.seven.resetsAt, WEEK_SEC) : undefined,
  } : null);
  const group = chosen?.group ?? preferred;
  const otherGroup = group === '3p' ? 'gemini' : '3p';
  const otherRaw = otherGroup === '3p' ? tp : gem;
  return {
    group,
    otherGroup,
    hasBothGroups,
    hasQuota: entries.length > 0,
    five: chosen?.five ?? null,
    seven: chosen?.seven ?? null,
    otherFive: otherRaw?.five ?? null,
    otherSeven: otherRaw?.seven ?? null,
    session: chosen?.five ? limit(chosen.five.used, chosen.five.resetsAt, SESSION_SEC) : undefined,
    week: chosen?.seven ? limit(chosen.seven.used, chosen.seven.resetsAt, WEEK_SEC) : undefined,
    other: toPool(otherRaw),
    pools: { gemini: toPool(gem), '3p': toPool(tp) },
  };
}

export function normalize(stdin, extras, now) {
  const input = obj(stdin);
  const ex = obj(extras);
  const isAgy = input.product === 'antigravity' || ex.host === 'antigravity';
  // fetched: readFetched's reading, present only while it counts.
  const { lastSeen, fetched, badges, branch } = ex;
  const rl = obj(input.rate_limits);
  const seen = obj(lastSeen);
  const m = obj(input.model);
  const cw = obj(input.context_window);

  const agy = isAgy ? agyQuotaLimits(input, now) : null;
  const fresh = isAgy
    ? { session: agy.session, week: agy.week }
    : {
        session: limit(obj(rl.five_hour).used_percentage, obj(rl.five_hour).resets_at, SESSION_SEC),
        week: limit(obj(rl.seven_day).used_percentage, obj(rl.seven_day).resets_at, WEEK_SEC),
      };
  const spend = isAgy ? {} : obj(rl.spend_limit);
  const spendExtra = {};
  const spendUsed = num(spend.used_usd), spendLimit = num(spend.limit_usd);
  if (spendUsed !== null && spendUsed >= 0) spendExtra.usedUsd = spendUsed;
  if (spendLimit !== null && spendLimit > 0) spendExtra.limitUsd = spendLimit;
  if (typeof spend.period === 'string' && spend.period.trim()) {
    const period = strip(spend.period).replace(/[\r\n\t]+/g, ' ').trim().slice(0, 20);
    if (period) spendExtra.period = period;
  }
  const budget = limit(spend.used_percentage, spend.resets_at, null, Object.keys(spendExtra).length ? spendExtra : undefined);
  const subAt = num(seen.subscriberSeenAt);
  const subAge = subAt !== null ? now.getTime() - subAt : Infinity;
  const isPaygTier = isAgy && /(?:^|[^a-z0-9])(?:payg|api|pay[-_\s]*as[-_\s]*you[-_\s]*go)(?:[^a-z0-9]|$)/i.test(String(input.plan_tier ?? ''));
  const account = isAgy
    ? (!isPaygTier && (fresh.session || fresh.week || agy.hasQuota || (subAge >= 0 && subAge <= 30 * DAY)) ? 'subscriber' : 'payg')
    : accountOf({ input, hasLimits: !!(fresh.session || fresh.week), subscriberSeenAt: subAt, spendLimit: !!budget }, now);

  const limits = {};
  const live = !isAgy && !!fetched;
  const f = obj(fetched);
  // Fetched readings only refine a known subscriber, so an API-key user who is also logged in never gets limits.
  const reading = (r, sec) => limit(obj(r).used, obj(r).resetsAt, sec);
  if (account === 'subscriber') {
    const show = (own, side, got, sec) => {
      const { saved, sent, history } = obj(side);
      const res = toShow({ own, saved: reading(saved, sec), fetched: live ? reading(got, sec) : undefined, sent: (Array.isArray(sent) ? sent : []).map((s) => reading(s, sec)).filter(Boolean) }, now);
      if (res && Array.isArray(history) && history.length) return { ...res, history };
      return res;
    };
    const side = isAgy ? obj(obj(seen.groups)[agy.group]) : seen;
    const session = show(fresh.session, side.session, f.session, SESSION_SEC);
    const week = show(fresh.week, side.week, f.week, WEEK_SEC);
    if (session) limits.session = isAgy ? { ...session, pool: agy.group } : session;
    if (week) limits.week = isAgy ? { ...week, pool: agy.group } : week;
    const scopeName = typeof f.scopeName === 'string' ? strip(f.scopeName).replace(/[\r\n\t]+/g, ' ').trim().slice(0, 24) : '';
    const fableHistory = Array.isArray(f.fable?.history) && f.fable.history.length ? f.fable.history : null;
    const fableExtra = { ...(scopeName ? { scopeName } : {}), ...(fableHistory ? { history: fableHistory } : {}) };
    const fableLimit = live ? limit(obj(f.fable).used, obj(f.fable).resetsAt, WEEK_SEC, Object.keys(fableExtra).length ? fableExtra : undefined) : undefined;
    if (fableLimit) limits.fable = fableLimit;
  }
  if (budget) limits.budget = budget;

  const rawPct = num(cw.used_percentage) ?? (num(cw.remaining_percentage) !== null ? 100 - cw.remaining_percentage : null);
  let memoryUsed = pct(rawPct);
  const u = obj(cw.current_usage), size = num(cw.context_window_size);
  const parts = [u.input_tokens, u.cache_creation_input_tokens, u.cache_read_input_tokens].map(nonNeg);
  const hasUsageParts = parts.some((p) => p !== null);
  const usageSum = hasUsageParts ? (parts[0] ?? 0) + (parts[1] ?? 0) + (parts[2] ?? 0) : null;
  if (memoryUsed === null && size > 0 && usageSum !== null) {
    memoryUsed = pct(usageSum / size * 100);
  }
  const clampedPct = rawPct !== null ? Math.min(100, Math.max(0, rawPct)) : null;
  const tokensUsed = usageSum !== null ? usageSum : (size > 0 && clampedPct !== null ? Math.round((clampedPct / 100) * size) : null);
  const tokens = size > 0 && tokensUsed !== null ? { used: tokensUsed, size } : null;
  const cacheHitPct = usageSum > 0 && parts[2] !== null ? Math.min(100, Math.max(0, Math.round((parts[2] / usageSum) * 100))) : null;

  const inputEffort = obj(input.effort).level;
  const rawEffort = typeof inputEffort === 'string' ? inputEffort.toLowerCase()
    : typeof m.effort === 'string' ? m.effort.toLowerCase() : null;
  const effort = EFFORTS.includes(rawEffort) ? rawEffort : null;
  let name = typeof m.display_name === 'string' ? strip(m.display_name.replace(/[\r\n\t]+/g, ' ')).trim() : '';
  if (isAgy && (effort || rawEffort === 'none') && name) {
    const stripped = name.replace(AGY_EFFORT_SUFFIX, '').trim();
    if (stripped) name = stripped;
  }
  const costObj = obj(input.cost);
  const wsDir = typeof obj(input.workspace).current_dir === 'string' && obj(input.workspace).current_dir
    ? obj(input.workspace).current_dir : typeof input.cwd === 'string' ? input.cwd : null;
  const cleanBranch = typeof branch === 'string' && branch.trim() ? strip(branch).replace(/[\r\n\t]+/g, ' ').trim() : null;
  const otherItems = isAgy && agy.other && account === 'subscriber'
    ? [agy.other.session && { kind: 'session', ...agy.other.session }, agy.other.week && { kind: 'week', ...agy.other.week }]
      .filter((x) => x && (!x.resetsAt || x.resetsAt.getTime() > now.getTime()))
    : [];

  return {
    now,
    ...(isAgy ? { host: 'antigravity', pool: agy.group, hasBothPools: agy.hasBothGroups, pools: agy.pools } : {}),
    ...(otherItems.length ? { otherPool: { group: agy.otherGroup, items: otherItems } } : {}),
    model: name ? { name, isFable: !isAgy && /fable/i.test(typeof m.id === 'string' ? m.id : name) } : null,
    effort,
    folder: folderOf(wsDir),
    branch: cleanBranch,
    memoryUsed,
    tokens,
    cacheHitPct,
    durationMs: num(costObj.total_duration_ms),
    costUsd: num(costObj.total_cost_usd) ?? (isAgy ? num(costObj.total_usd) : null),
    subagentCostUsd: isAgy ? num(costObj.subagent_usd) : null,
    account,
    limits,
    badges: Array.isArray(badges) ? badges.filter((b) => typeof b === 'string') : [],
    ...(Array.isArray(ex.badgesRight) ? { badgesRight: ex.badgesRight.filter((b) => typeof b === 'string') } : {}),
  };
}
