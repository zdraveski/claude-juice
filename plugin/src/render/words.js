// Plain-language wording: when limits reset, and warnings.

// Time until t: "31m", "1h 31m" or "2d 5h". Rounded, because resets arrive a few ms either side of the minute.
export function countdown(t, now) {
  const m = Math.max(1, Math.round((t.getTime() - now.getTime()) / 60000));
  if (m >= 1440) { // past a day the minutes are dropped, so the hours are rounded, not cut
    const hours = Math.round(m / 60), d = Math.floor(hours / 24), h = hours % 24;
    return h ? `${d}d ${h}h` : `${d}d`;
  }
  const h = Math.floor(m / 60), min = m % 60;
  return h ? (min ? `${h}h ${min}m` : `${h}h`) : `${min}m`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const toMinute = (t) => new Date(Math.round(t.getTime() / 60000) * 60000);
// A server, container or SSH session often runs on UTC rather than the person's own clock, so say so there:
// zero hours from UTC in both January and July. (Asking for the zone's name costs ~25 ms on every refresh.)
const zone = () => {
  const y = new Date().getFullYear();
  return new Date(y, 0, 1).getTimezoneOffset() === 0 && new Date(y, 6, 1).getTimezoneOffset() === 0 ? ' UTC' : '';
};
const timeOfDay = (d, clockMode = 'auto') => {
  if (clockMode === '24h') return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}${zone()}`;
  return `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'AM' : 'PM'}${zone()}`;
};
const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

// "2:44 PM" (or "14:44") today, "Sat 7:20 PM" later this week, "next Wed 2:19 PM" a week from today, "Nov 10, 6:23 PM" further
// (or earlier). Days count on the calendar, not in 24-hour steps, so a daylight-saving night never shifts the day.
export function clock(t, now, clockMode = 'auto') {
  const d = toMinute(t), days = Math.round((midnight(d) - midnight(now)) / 86400000);
  if (days === 0) return timeOfDay(d, clockMode);
  if (days > 0 && days < 7) return `${DAYS[d.getDay()]} ${timeOfDay(d, clockMode)}`;
  if (days === 7) return `next ${DAYS[d.getDay()]} ${timeOfDay(d, clockMode)}`;
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${timeOfDay(d, clockMode)}`;
}

// When a limit resets: under a day, how long ("in 2h 10m"); otherwise when, as clock() says it ("Sat 7:20 PM").
// Squeezed into a narrow window it is always the countdown ("3d 5h"): the day and time are longer.
export function resetWhen(t, now, squeezed = false, { clockMode = 'auto', resetsMode = 'auto' } = {}) {
  if (squeezed) return countdown(t, now);
  if (resetsMode === 'countdown') return `in ${countdown(t, now)}`;
  if (resetsMode === 'clock') return clock(t, now, clockMode);
  if (Math.round((t.getTime() - now.getTime()) / 60000) < 1440) return `in ${countdown(t, now)}`;
  return clock(t, now, clockMode);
}

const TONE = { ok: 'mute', warn: 'watch', crit: 'bad' };
const compactUsd = (n) => (Math.round(n * 100) >= 10000 ? `$${Math.round(n)}` : `$${n.toFixed(n % 1 === 0 ? 0 : 2)}`);

// The countdown is always shown and its colour does the warning; amber and red also say when it runs out at this pace.
// noReset: another battery on screen already counts down to the same reset, so only the run-out time is said.
// A narrow window keeps the run-out time for red only: amber keeps its reset, so it never crowds out every time.
function effectiveOutAt(a, now, squeezed) {
  if (!a?.outAt || (squeezed && a.level !== 'crit')) return null;
  const outAt = now && toMinute(a.outAt).getTime() <= now.getTime() && a.outAt.getTime() > now.getTime()
    ? new Date(Math.ceil(a.outAt.getTime() / 60000) * 60000) : a.outAt;
  if (a.resetsAt && toMinute(outAt).getTime() >= toMinute(a.resetsAt).getTime()) return null;
  return outAt;
}
export const saysOut = (a, squeezed, now) => !!effectiveOutAt(a, now, squeezed);
export function limitNote(a, now, { squeezed = false, noReset = false, clockMode = 'auto', resetsMode = 'auto' } = {}) {
  const spendTag = Number.isFinite(a.usedUsd) && Number.isFinite(a.limitUsd) && a.limitUsd > 0
    ? `${compactUsd(a.usedUsd)}/${compactUsd(a.limitUsd)}${!squeezed && a.period ? ` ${a.period}` : ''}` : '';
  if (a.resetsAt) {
    const left = `resets ${resetWhen(a.resetsAt, now, squeezed, { clockMode, resetsMode })}`;
    const outAt = effectiveOutAt(a, now, squeezed);
    const out = outAt ? `${squeezed ? 'out' : 'runs out'} ~${clock(outAt, now, clockMode)}` : '';
    // Squeezed, only one half fits, and when red runs out before the reset that is the half that matters.
    const core = noReset ? out : squeezed ? out || left : out ? `${out} · ${left}` : left;
    const text = spendTag && core ? (squeezed ? spendTag : `${spendTag} · ${core}`) : spendTag || core;
    return { text, tone: TONE[a.level] };
  }
  if (spendTag) return { text: spendTag, tone: TONE[a.level] };
  if (a.level === 'crit') return { text: a.used >= 100 ? 'used up' : squeezed ? 'low' : 'almost empty', tone: 'bad' };
  if (a.level === 'warn') return { text: squeezed ? 'fast' : 'a bit fast', tone: 'watch' };
  return { text: '', tone: 'mute' };
}

// Compact token count: "128k/200k", "330k/1M", "850/200k".
export function formatTokens(tokens) {
  if (!tokens || !Number.isFinite(tokens.used) || !Number.isFinite(tokens.size) || tokens.size <= 0) return '';
  const fmt = (n) => (n >= 999500 ? `${+(n / 1e6).toFixed(n % 1e6 === 0 ? 0 : 1)}M`
    : n >= 1000 ? `${Math.round(n / 1000)}k` : String(Math.round(Math.max(0, n))));
  return `${fmt(tokens.used)}/${fmt(tokens.size)}`;
}

// Session duration from total_duration_ms: "<1m", "14m", "1h 20m".
export function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const m = Math.floor(ms / 60000);
  if (m < 1) return '<1m';
  const h = Math.floor(m / 60), min = m % 60;
  return h ? (min ? `${h}h ${min}m` : `${h}h`) : `${min}m`;
}

// In a tight window the ! mark carries the warning, so the words go.
export function memoryNote(level, squeezed) {
  if (squeezed) return '';
  if (level === 'crit') return 'summary soon';
  if (level === 'warn') return 'filling up';
  return '';
}

// [one-line layouts, panel, optional shorter one for a tight window]
export const LABELS = {
  memory: ['Memory', 'Memory'], session: ['Session', 'Session'], week: ['Weekly', 'Weekly', 'Week'],
  fable: ['Fable', 'Fable weekly'], budget: ['Budget', 'Budget'],
};
export const EFFORT = {
  low: [1, 'low'], medium: [2, 'medium'], high: [3, 'high'], xhigh: [4, 'extra high'], max: [5, 'max'],
};
