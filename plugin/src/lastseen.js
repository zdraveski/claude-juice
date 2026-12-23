import { join } from 'node:path';
import { readJson, writeJsonAtomic, HOT_WRITE } from './cache.js';
import { toSave, toMs } from './readings.js';
import { agyQuotaLimits } from './data.js';

const HOUR = 3600e3;
const TOLERANCE = 60000;
const MAX_SESSIONS = 20;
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

function read(p) {
  const r = readJson(file(p));
  return isObj(r) ? r : null;
}

// What callers get instead of the file: per battery, the saved reading and each chat's last-sent one, as Claude Code
// sent them (reset times in seconds). Values pass through unchecked: data.js's limit() vets every reading alike.
function answer(rec) {
  if (!rec) return null;
  const sent = Object.values(isObj(rec.sessions) ? rec.sessions : {}).map(parseTuple).filter(Boolean);
  const side = (saved, i, list = sent) => ({ saved, sent: list.map((s) => s[i]) });
  const out = { subscriberSeenAt: rec.subscriberSeenAt, session: side(rec.fiveHour, 0), week: side(rec.sevenDay, 1) };
  if (isObj(rec.groups)) {
    const gs = isObj(rec.groupSessions) ? rec.groupSessions : {};
    out.groups = Object.fromEntries(Object.entries(rec.groups).map(([g, v]) => {
      const gSent = Object.entries(gs).filter(([k]) => k.endsWith(`:${g}`)).map(([, s]) => parseTuple(s)).filter(Boolean);
      return [g, { session: side(isObj(v) ? v.fiveHour : undefined, 0, gSent), week: side(isObj(v) ? v.sevenDay : undefined, 1, gSent) }];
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

function mergeAgy(base, agy, sid, now) {
  const sKey = `${sid}:${agy.group}`;
  const groupSessions = isObj(base?.groupSessions) ? { ...base.groupSessions } : {};
  const known = Object.hasOwn(groupSessions, sKey);
  const prevTuple = known ? parseTuple(groupSessions[sKey]) : null;
  const curFive = agy.five && Number.isFinite(agy.five.used) ? agy.five : null;
  const curSeven = agy.seven && Number.isFinite(agy.seven.used) ? agy.seven : null;
  const news = known && (!prevTuple || !sameReading(prevTuple[0], curFive) || !sameReading(prevTuple[1], curSeven));

  const groups = isObj(base?.groups) ? { ...base.groups } : {};
  const prev = isObj(groups[agy.group]) ? groups[agy.group] : {};
  const tNow = now.getTime();
  const nextBucket = (raw, keptRaw) => {
    const kept = valid(keptRaw) && toMs(keptRaw.resetsAt) > tNow ? keptRaw : undefined;
    if (raw && raw.resetsAt === null) return known && !news ? kept : undefined;
    const live = valid(raw) && toMs(raw.resetsAt) > tNow ? raw : undefined;
    if (!live) return kept;
    return toSave(ms(kept), ms(live), { known, news }, now)?.saved;
  };
  const next = {};
  const fiveHour = nextBucket(agy.five, prev.fiveHour);
  const sevenDay = nextBucket(agy.seven, prev.sevenDay);
  if (fiveHour) next.fiveHour = fiveHour;
  if (sevenDay) next.sevenDay = sevenDay;

  const age = tNow - base?.subscriberSeenAt;
  const same = sameReading(prev.fiveHour, next.fiveHour) && sameReading(prev.sevenDay, next.sevenDay);
  if (known && !news && same && age >= 0 && age < HOUR) return null;

  delete groupSessions[sKey];
  groupSessions[sKey] = JSON.stringify([curFive, curSeven]);
  for (const id of Object.keys(groupSessions).slice(0, -MAX_SESSIONS)) delete groupSessions[id];
  groups[agy.group] = next;
  return { ...(isObj(base) ? base : {}), subscriberSeenAt: tNow, groups, groupSessions };
}

function updateAgy(stdin, old, p, now) {
  const agy = agyQuotaLimits(stdin, now);
  if (!agy.hasQuota) return old;
  const sid = typeof stdin?.session_id === 'string' && stdin.session_id
    ? stdin.session_id : typeof stdin?.conversation_id === 'string' ? stdin.conversation_id : '';
  let rec = mergeAgy(old, agy, sid, now);
  if (!rec) return old;
  // Non-blocking re-read before write so concurrent refreshes for other groups/sessions aren't dropped.
  const latest = read(p);
  if (latest && latest.subscriberSeenAt !== old?.subscriberSeenAt) {
    rec = mergeAgy(latest, agy, sid, now) ?? latest;
  }
  try { writeJsonAtomic(file(p), rec, HOT_WRITE); } catch {}
  return rec;
}

function mergeClaude(base, seenFive, seenSeven, sid, sig, now) {
  const sessions = isObj(base?.sessions) ? { ...base.sessions } : {};
  const known = Object.hasOwn(sessions, sid), news = known && sessions[sid] !== sig;
  // The file keeps reset times as sent; readings.js takes milliseconds. `saved` is the file's own entry.
  const keep = (kept, seen) => toSave(ms(kept), ms(seen), { known, news }, now)?.saved;
  const fiveHour = keep(valid(base?.fiveHour), seenFive);
  const sevenDay = keep(valid(base?.sevenDay), seenSeven);
  const age = now.getTime() - base?.subscriberSeenAt;
  const same = JSON.stringify([base?.fiveHour, base?.sevenDay]) === JSON.stringify([fiveHour, sevenDay]);
  // A session seen for the first time is always recorded, even when it changes nothing: else it stays a stranger
  // and its real news never counts. A stamp from the future (clock was ahead) is rewritten too.
  if (known && !news && same && age >= 0 && age < HOUR) return null;

  delete sessions[sid];
  sessions[sid] = sig; // newest last, so the oldest go first
  for (const id of Object.keys(sessions).slice(0, -MAX_SESSIONS)) delete sessions[id];
  const rec = { subscriberSeenAt: now.getTime(), sessions };
  if (fiveHour) rec.fiveHour = fiveHour;
  if (sevenDay) rec.sevenDay = sevenDay;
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
    if (latest && latest.subscriberSeenAt !== old?.subscriberSeenAt) {
      rec = mergeClaude(latest, seenFive, seenSeven, sid, sig, now) ?? latest;
    }
    try { writeJsonAtomic(file(p), rec, HOT_WRITE); } catch {} // unsaved this time; still right for this refresh
    return rec;
  } catch { return old; }
}
