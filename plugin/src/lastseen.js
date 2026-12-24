import { join } from 'node:path';
import { readJson, writeJsonAtomic, HOT_WRITE } from './cache.js';
import { toSave, toMs } from './readings.js';
import { agyQuotaLimits } from './data.js';

const HOUR = 3600e3;
const TOLERANCE = 60000;
const MAX_SESSIONS = 20;
const MAX_HISTORY = 12;
const HISTORY_SPAN = { session: 2 * HOUR, week: 24 * HOUR };
const file = (p) => join(p.cacheDir, 'lastseen.json');
const isObj = (r) => !!r && typeof r === 'object' && !Array.isArray(r);
const roundPct = (v) => (typeof v === 'number' && Number.isFinite(v) ? (v >= 100 ? 100 : Math.min(99, Math.round(Math.max(0, v)))) : null);
const sameReading = (a, b) => {
  if (!a && !b) return true;
  if (!a || !b) return false;
  if (roundPct(a.used) !== roundPct(b.used)) return false;
  const ta = Number.isFinite(a.resetsAt) && a.resetsAt > 0 ? toMs(a.resetsAt) : null;
  const tb = Number.isFinite(b.resetsAt) && b.resetsAt > 0 ? toMs(b.resetsAt) : null;
  if (ta === null || tb === null) return ta === tb;
  return Math.abs(ta - tb) <= TOLERANCE;
};
const parseTuple = (s) => {
  if (typeof s !== 'string') return null;
  try { const a = JSON.parse(s); return Array.isArray(a) ? a : null; } catch { return null; }
};

function cleanHistory(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((e) => Array.isArray(e) && e.length >= 3 && Number.isFinite(e[0]) && Number.isFinite(e[1]) && Number.isFinite(e[2])).slice(-MAX_HISTORY);
}

// Appends a bounded (tNow, used, resetsAtMs) point for rolling burst-pace detection and the sparkline shape.
function pushHistory(prevList, reading, kind, nowMs) {
  const prev = cleanHistory(prevList);
  if (!reading || !Number.isFinite(reading.used) || !Number.isFinite(reading.resetsAt) || reading.resetsAt <= 0) return prev;
  const resetsAtMs = toMs(reading.resetsAt);
  if (resetsAtMs <= nowMs) return [];
  const used = roundPct(reading.used);
  const maxAge = HISTORY_SPAN[kind] ?? 2 * HOUR;
  const kept = prev.filter(([t, , r]) => t <= nowMs && nowMs - t <= maxAge && Math.abs(r - resetsAtMs) <= TOLERANCE);
  const last = kept.at(-1);
  if (!last || (nowMs - last[0] >= 60_000 && last[1] !== used)) {
    kept.push([nowMs, used, resetsAtMs]);
  }
  return kept.slice(-MAX_HISTORY);
}

function read(p) {
  const r = readJson(file(p));
  return isObj(r) ? r : null;
}

// What callers get instead of the file: per battery, the saved reading, each chat's last-sent one, and rolling history.
// Values pass through unchecked: data.js's limit() vets every reading alike.
function answer(rec) {
  if (!rec) return null;
  const sent = Object.values(isObj(rec.sessions) ? rec.sessions : {}).map(parseTuple).filter(Boolean);
  const hist = isObj(rec.history) ? rec.history : {};
  const side = (saved, i, list = sent, h = []) => ({ saved, sent: list.map((s) => s[i]), history: cleanHistory(h) });
  const out = { subscriberSeenAt: rec.subscriberSeenAt, session: side(rec.fiveHour, 0, sent, hist.session), week: side(rec.sevenDay, 1, sent, hist.week) };
  if (isObj(rec.groups)) {
    const gs = isObj(rec.groupSessions) ? rec.groupSessions : {};
    out.groups = Object.fromEntries(Object.entries(rec.groups).map(([g, v]) => {
      const gSent = Object.entries(gs).filter(([k]) => k.endsWith(`:${g}`)).map(([, s]) => parseTuple(s)).filter(Boolean);
      const gh = isObj(v?.history) ? v.history : {};
      return [g, { session: side(isObj(v) ? v.fiveHour : undefined, 0, gSent, gh.session), week: side(isObj(v) ? v.sevenDay : undefined, 1, gSent, gh.week) }];
    }));
  }
  return out;
}

export const recall = (p) => answer(read(p));

const limit = (w) => Number.isFinite(w?.used_percentage) && Number.isFinite(w?.resets_at) && w.resets_at > 0
  ? { used: w.used_percentage, resetsAt: w.resets_at } : undefined;
const valid = (w) => (Number.isFinite(w?.used) && Number.isFinite(w?.resetsAt) && w.resetsAt > 0 ? w : undefined);
const ms = (w) => w && { used: w.used, resetsAt: toMs(w.resetsAt), saved: w };

// Saves the best Session and Weekly numbers any session has sent; readings.js toSave() decides which. Claude Code
// re-sends a session's last numbers on every redraw, so only a change from what a session it already knows sent
// before is news: that is what the per-session signatures here are for.
// Runs before drawing and returns the answer, so this refresh already uses what it just saw. Never throws.
export const remember = (stdin, p, now) => answer(update(stdin, p, now));

function mergeAgyGroup(base, group, fiveRaw, sevenRaw, sid, now) {
  const sKey = `${sid}:${group}`;
  const groupSessions = isObj(base?.groupSessions) ? { ...base.groupSessions } : {};
  const prevGroupSessions = isObj(base?.prevGroupSessions) ? { ...base.prevGroupSessions } : {};
  const known = Object.hasOwn(groupSessions, sKey);
  const prevTuple = known ? parseTuple(groupSessions[sKey]) : null;
  const curFive = fiveRaw && Number.isFinite(fiveRaw.used) ? fiveRaw : null;
  const curSeven = sevenRaw && Number.isFinite(sevenRaw.used) ? sevenRaw : null;
  const sig = JSON.stringify([curFive, curSeven]);
  const news = known && (!prevTuple || !sameReading(prevTuple[0], curFive) || !sameReading(prevTuple[1], curSeven));
  const prevBounceTuple = news ? parseTuple(prevGroupSessions[sKey]) : null;
  const bounce = news && !!prevBounceTuple && sameReading(prevBounceTuple[0], curFive) && sameReading(prevBounceTuple[1], curSeven);

  const groups = isObj(base?.groups) ? { ...base.groups } : {};
  const prev = isObj(groups[group]) ? groups[group] : {};
  const tNow = now.getTime();
  const nextBucket = (raw, keptRaw) => {
    const kept = valid(keptRaw) && toMs(keptRaw.resetsAt) > tNow ? keptRaw : undefined;
    if (raw && raw.resetsAt === null) return known && !news ? kept : undefined;
    const live = valid(raw) && toMs(raw.resetsAt) > tNow ? raw : undefined;
    if (!live) return kept;
    return toSave(ms(kept), ms(live), { known, news, bounce }, now)?.saved;
  };
  const next = {};
  const fiveHour = nextBucket(fiveRaw, prev.fiveHour);
  const sevenDay = nextBucket(sevenRaw, prev.sevenDay);
  if (fiveHour) next.fiveHour = fiveHour;
  if (sevenDay) next.sevenDay = sevenDay;
  const prevHist = isObj(prev.history) ? prev.history : {};
  const nextHist = {
    session: pushHistory(prevHist.session, fiveHour, 'session', tNow),
    week: pushHistory(prevHist.week, sevenDay, 'week', tNow),
  };
  if (nextHist.session.length || nextHist.week.length) next.history = nextHist;

  const age = tNow - base?.subscriberSeenAt;
  const same = sameReading(prev.fiveHour, next.fiveHour) && sameReading(prev.sevenDay, next.sevenDay)
    && JSON.stringify(prevHist.session ?? []) === JSON.stringify(nextHist.session)
    && JSON.stringify(prevHist.week ?? []) === JSON.stringify(nextHist.week);
  if (known && !news && same && age >= 0 && age < HOUR) return null;

  if (news && known) {
    delete prevGroupSessions[sKey];
    prevGroupSessions[sKey] = groupSessions[sKey];
    for (const id of Object.keys(prevGroupSessions).slice(0, -MAX_SESSIONS)) delete prevGroupSessions[id];
  }
  delete groupSessions[sKey];
  groupSessions[sKey] = sig;
  for (const id of Object.keys(groupSessions).slice(0, -MAX_SESSIONS)) delete groupSessions[id];
  groups[group] = next;
  return { ...(isObj(base) ? base : {}), subscriberSeenAt: tNow, groups, groupSessions, ...(Object.keys(prevGroupSessions).length ? { prevGroupSessions } : {}) };
}

function mergeAgy(base, agy, sid, now) {
  let cur = base, changed = false;
  const first = mergeAgyGroup(cur, agy.group, agy.five, agy.seven, sid, now);
  if (first) { cur = first; changed = true; }
  if (agy.otherFive || agy.otherSeven) {
    const second = mergeAgyGroup(cur, agy.otherGroup, agy.otherFive, agy.otherSeven, sid, now);
    if (second) { cur = second; changed = true; }
  }
  return changed ? cur : null;
}

function updateAgy(stdin, old, p, now) {
  const agy = agyQuotaLimits(stdin, now);
  if (!agy.hasQuota) return old;
  const sid = typeof stdin?.session_id === 'string' && stdin.session_id
    ? stdin.session_id : typeof stdin?.conversation_id === 'string' ? stdin.conversation_id : '';
  let rec = mergeAgy(old, agy, sid, now);
  if (!rec) return old;
  // Non-blocking re-read comparing full record so concurrent refreshes within the same ms/hour aren't dropped.
  const latest = read(p);
  if (latest && JSON.stringify(latest) !== JSON.stringify(old)) {
    const merged = mergeAgy(latest, agy, sid, now);
    if (!merged) return latest;
    rec = merged;
  }
  try { writeJsonAtomic(file(p), rec, HOT_WRITE); } catch {}
  return rec;
}

function mergeClaude(base, seenFive, seenSeven, sid, sig, now) {
  const sessions = isObj(base?.sessions) ? { ...base.sessions } : {};
  const prevSessions = isObj(base?.prevSessions) ? { ...base.prevSessions } : {};
  const known = Object.hasOwn(sessions, sid), news = known && sessions[sid] !== sig;
  const bounce = news && prevSessions[sid] === sig;
  // The file keeps reset times as sent; readings.js takes milliseconds. `saved` is the file's own entry.
  const keep = (kept, seen) => toSave(ms(kept), ms(seen), { known, news, bounce }, now)?.saved;
  const fiveHour = keep(valid(base?.fiveHour), seenFive);
  const sevenDay = keep(valid(base?.sevenDay), seenSeven);
  const tNow = now.getTime();
  const prevHist = isObj(base?.history) ? base.history : {};
  const nextHist = {
    session: pushHistory(prevHist.session, fiveHour, 'session', tNow),
    week: pushHistory(prevHist.week, sevenDay, 'week', tNow),
  };
  const age = tNow - base?.subscriberSeenAt;
  const same = JSON.stringify([base?.fiveHour, base?.sevenDay]) === JSON.stringify([fiveHour, sevenDay])
    && JSON.stringify(prevHist.session ?? []) === JSON.stringify(nextHist.session)
    && JSON.stringify(prevHist.week ?? []) === JSON.stringify(nextHist.week);
  // A session seen for the first time is always recorded, even when it changes nothing: else it stays a stranger
  // and its real news never counts. A stamp from the future (clock was ahead) is rewritten too.
  if (known && !news && same && age >= 0 && age < HOUR) return null;

  if (news && known) {
    delete prevSessions[sid];
    prevSessions[sid] = sessions[sid];
    for (const id of Object.keys(prevSessions).slice(0, -MAX_SESSIONS)) delete prevSessions[id];
  }
  delete sessions[sid];
  sessions[sid] = sig; // newest last, so the oldest go first
  for (const id of Object.keys(sessions).slice(0, -MAX_SESSIONS)) delete sessions[id];
  const rec = { subscriberSeenAt: tNow, sessions };
  if (Object.keys(prevSessions).length) rec.prevSessions = prevSessions;
  if (fiveHour) rec.fiveHour = fiveHour;
  if (sevenDay) rec.sevenDay = sevenDay;
  if (nextHist.session.length || nextHist.week.length) rec.history = nextHist;
  return rec;
}

function update(stdin, p, now) {
  const old = read(p);
  try {
    if (stdin?.product === 'antigravity' || p?.host === 'antigravity') return updateAgy(stdin, old, p, now);
    const seenFive = limit(stdin?.rate_limits?.five_hour);
    const seenSeven = limit(stdin?.rate_limits?.seven_day);
    if (!seenFive && !seenSeven) return old;
    const sid = typeof stdin?.session_id === 'string' ? stdin.session_id : '';
    const sig = JSON.stringify([seenFive ?? null, seenSeven ?? null]);
    let rec = mergeClaude(old, seenFive, seenSeven, sid, sig, now);
    if (!rec) return old;
    const latest = read(p);
    if (latest && JSON.stringify(latest) !== JSON.stringify(old)) {
      const merged = mergeClaude(latest, seenFive, seenSeven, sid, sig, now);
      if (!merged) return latest;
      rec = merged;
    }
    try { writeJsonAtomic(file(p), rec, HOT_WRITE); } catch {} // unsaved this time; still right for this refresh
    return rec;
  } catch { return old; }
}
