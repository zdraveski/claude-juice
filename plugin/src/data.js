import { strip } from './render/ansi.js';
import { toShow, accountOf, toMs } from './readings.js';

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
// Whole percents, but 100 only when really used up: 99.6% rounds to 99, not to a "used up" that would block nothing.
const pct = (v) => { const n = num(v); return n === null ? null : n >= 100 ? 100 : Math.min(99, Math.round(Math.max(0, n))); };
const obj = (v) => (v && typeof v === 'object' ? v : {});
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const SESSION_SEC = 18000, WEEK_SEC = 604800;
const DAY = 86400000;
const THIRD_PARTY_MODEL = /(?:^|[^a-z])(?:claude|opus|sonnet|haiku|fable|gpt|chatgpt|openai)(?:[^a-z]|$)|(?:^|[^a-z0-9])o[134](?:[-_ ]?(?:mini|pro|preview))?(?:[^a-z0-9]|$)/i;
const AGY_EFFORT_SUFFIX = /\s*\((?:none|low|medium|high|extra(?:\s+high)?|xhigh|max)\)\s*$/i;

// resetsAt in epoch seconds, or an ISO string for the Fable extra or Antigravity quota.
function limit(used, resetsAt, windowSec) {
  used = pct(used);
  if (used === null) return undefined;
  const t = typeof resetsAt === 'string' ? Date.parse(resetsAt) : num(resetsAt) === null ? NaN : toMs(resetsAt);
  const d = new Date(t > 0 ? t : NaN); // out-of-range values (1e20) give an Invalid Date; zero or below is "unknown", not "long ago"
  return { used, resetsAt: Number.isNaN(d.getTime()) ? null : d, windowSec };
}

export function agyGroupOf(model) {
  const m = obj(model);
  const text = `${typeof m.id === 'string' ? m.id : ''} ${typeof m.display_name === 'string' ? m.display_name : ''}`;
  return THIRD_PARTY_MODEL.test(text) ? '3p' : 'gemini';
}

function agyBucket(raw, now) {
  const b = obj(raw);
  if (b.disabled === true) return null;
  const rem = num(b.remaining_fraction);
  if (rem === null) return null;
  // Round to 4 decimal places so IEEE-754 drift (e.g. (1 - 0.9) * 100 = 9.999999999999998) never leaks into lastseen.
  const used = Math.round((1 - Math.max(0, Math.min(1, rem))) * 1e6) / 1e4;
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
  let chosen = order.map(pick).find(Boolean) ?? null;
  if (!chosen && entries.length) {
    const five = entries.find(([k]) => /(?:^|-)5h$/i.test(k))?.[1] ?? null;
    const seven = entries.find(([k]) => /(?:^|-)weekly$/i.test(k))?.[1] ?? null;
    if (five || seven) chosen = { group: preferred, five, seven };
  }
  return {
    group: chosen?.group ?? preferred,
    hasQuota: entries.length > 0,
    five: chosen?.five ?? null,
    seven: chosen?.seven ?? null,
    session: chosen?.five ? limit(chosen.five.used, chosen.five.resetsAt, SESSION_SEC) : undefined,
    week: chosen?.seven ? limit(chosen.seven.used, chosen.seven.resetsAt, WEEK_SEC) : undefined,
  };
}

export function normalize(stdin, extras, now) {
  const input = obj(stdin);
  const ex = obj(extras);
  const isAgy = input.product === 'antigravity' || ex.host === 'antigravity';
  // fetched: readFetched's reading, present only while it counts.
  const { lastSeen, fetched, badges } = ex;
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
  const budget = limit(spend.used_percentage, spend.resets_at, null);
  const subAt = num(seen.subscriberSeenAt);
  const subAge = subAt !== null ? now.getTime() - subAt : Infinity;
  const account = isAgy
    ? (fresh.session || fresh.week || agy.hasQuota || (subAge >= 0 && subAge <= 30 * DAY && !/\b(?:payg|api)\b/i.test(String(input.plan_tier ?? ''))) ? 'subscriber' : 'payg')
    : accountOf({ input, hasLimits: !!(fresh.session || fresh.week), subscriberSeenAt: subAt, spendLimit: rl.spend_limit }, now);

  const limits = {};
  const live = !isAgy && !!fetched;
  const f = obj(fetched);
  // Fetched readings only refine a known subscriber, so an API-key user who is also logged in never gets limits.
  const reading = (r, sec) => limit(obj(r).used, obj(r).resetsAt, sec);
  if (account === 'subscriber') {
    const show = (own, side, got, sec) => {
      const { saved, sent } = obj(side);
      return toShow({ own, saved: reading(saved, sec), fetched: live ? reading(got, sec) : undefined, sent: (Array.isArray(sent) ? sent : []).map((s) => reading(s, sec)).filter(Boolean) }, now);
    };
    const side = isAgy ? obj(obj(seen.groups)[agy.group]) : seen;
    const session = show(fresh.session, side.session, f.session, SESSION_SEC);
    const week = show(fresh.week, side.week, f.week, WEEK_SEC);
    if (session) limits.session = session;
    if (week) limits.week = week;
    const fableLimit = live ? limit(obj(f.fable).used, obj(f.fable).resetsAt, WEEK_SEC) : undefined;
    if (fableLimit) limits.fable = fableLimit;
  }
  if (budget) limits.budget = budget;

  let memoryUsed = pct(cw.used_percentage);
  const u = obj(cw.current_usage), size = num(cw.context_window_size);
  if (memoryUsed === null && size > 0) {
    const parts = [u.input_tokens, u.cache_creation_input_tokens, u.cache_read_input_tokens].map(num);
    if (parts.some((p) => p !== null)) memoryUsed = pct(((parts[0] ?? 0) + (parts[1] ?? 0) + (parts[2] ?? 0)) / size * 100);
  }

  const rawEffort = obj(input.effort).level ?? (typeof m.effort === 'string' ? m.effort.toLowerCase() : null);
  const effort = EFFORTS.includes(rawEffort) ? rawEffort : null;
  let name = typeof m.display_name === 'string' ? strip(m.display_name.replace(/[\r\n\t]+/g, ' ')).trim() : '';
  if (isAgy && effort && name) {
    const stripped = name.replace(AGY_EFFORT_SUFFIX, '').trim();
    if (stripped) name = stripped;
  }
  return {
    now,
    ...(isAgy ? { host: 'antigravity' } : {}),
    model: name ? { name, isFable: !isAgy && /fable/i.test(typeof m.id === 'string' ? m.id : name) } : null,
    effort,
    memoryUsed,
    costUsd: num(obj(input.cost).total_cost_usd) ?? (isAgy ? num(obj(input.cost).total_usd) : null),
    account,
    limits,
    badges: Array.isArray(badges) ? badges.filter((b) => typeof b === 'string') : [],
  };
}
