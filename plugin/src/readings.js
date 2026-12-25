// Every rule about which Session and Weekly numbers juice saves and shows, and which account it is looking at.
// A number can come from three places:
// - this window: what Claude Code sent with this refresh. It re-sends a window's last numbers on every redraw,
//   so an idle window's numbers can be hours old.
// - saved: the best number any session has sent, kept in lastseen.json (lastseen.js reads and writes it).
// - fetched: Anthropic's usage service (fable.js), counted for up to an hour.
// A reading is { used, resetsAt } with resetsAt a Date, epoch milliseconds, or null when unknown.

// Claude Code sends reset times in epoch seconds; a value above 1e11 is already milliseconds.
export const toMs = (t) => (t > 1e11 ? t : t * 1000);

const DAY = 86400000;
const TOLERANCE = 60000; // sources disagree on a reset time by a few seconds
const time = (r) => {
  const t = typeof r?.resetsAt === 'number' ? r.resetsAt
    : typeof r?.resetsAt === 'string' ? Date.parse(r.resetsAt)
    : r?.resetsAt?.getTime?.();
  return Number.isFinite(t) && t > 0 ? t : null;
};
const sameWindow = (a, b) => {
  const ta = time(a), tb = time(b);
  return ta !== null && tb !== null && Math.abs(ta - tb) <= TOLERANCE;
};
const ended = (r, now) => {
  const t = time(r);
  return t !== null && t <= now.getTime();
};

// What to save after a session sends `seen`. `news`: a session juice knows sent something different from last
// time, so it is really new and wins even when lower (a new plan, another account). `bounce`: this session
// alternated back to its previous signature (same chat open in two windows via `claude -c`), so within the same
// window the higher reading wins instead of flip-flopping on every redraw. Anything else (an idle window repeating
// itself, or a session seen for the first time, which may carry old numbers after /clear or an upgrade) only fills
// a gap, raises the same window, or brings a later window once the saved one has ended. A reading from a window
// that has already ended never replaces anything.
export function toSave(kept, seen, { known, news, bounce = false }, now) {
  if (!seen) return kept;
  if (!kept) return seen;
  if (ended(seen, now)) return kept;
  if (news) {
    if (bounce && sameWindow(seen, kept)) return seen.used > kept.used ? seen : kept;
    return seen;
  }
  if (sameWindow(seen, kept)) return known || seen.used <= kept.used ? kept : seen;
  const ts = time(seen), tk = time(kept);
  return ended(kept, now) && (ts === null || (tk !== null && ts > tk)) ? seen : kept;
}

// What to show. The saved number already counts this window's own, so it wins unless this window has not ended and its
// reset time is more than a minute from the saved one's (an account has one current window, so the saved one is
// another account's), or the saved one has already ended (this window's may lack a reset time, and an ended reading says nothing about now).
// A fetched number then refines it: within one window usage only grows, so the higher wins. A later window
// replaces ours only once ours has ended; while both are current they disagree, as when the fetch used another
// account's login.
// `sent`: each session's last reading. Only one window per limit is saved, so after an account switch this window's may
// be the unsaved one, and a /clear window's old copy would beat a higher number another session just sent for it.
// shortcut: a plan change that lowered usage mid-window loses to an idle session's older, higher reading here (saved
// handles that case; this path only runs while the saved reading is another window). Fix if people report it.
export function toShow({ own, saved, fetched, sent = [] }, now) {
  if (own) own = sent.reduce((r, s) => (sameWindow(s, r) && s.used > r.used ? { ...r, used: s.used } : r), own);
  const ours = !saved ? own : !own ? saved : ended(saved, now) || (!ended(own, now) && !sameWindow(saved, own)) ? own : saved;
  if (!ours || !fetched) return ours || fetched;
  if (sameWindow(ours, fetched)) {
    const [high, low] = fetched.used > ours.used ? [fetched, ours] : [ours, fetched];
    // They disagree on the reset by a few seconds: until both have passed it, the window still runs.
    return ended(high, now) && !ended(low, now) ? { ...high, resetsAt: low.resetsAt } : high;
  }
  const to = time(ours), tf = time(fetched);
  if (to === null || tf === null) return ended(ours, now) && !ended(fetched, now) ? fetched : ours;
  const [early, late] = to < tf ? [ours, fetched] : [fetched, ours];
  return ended(early, now) ? late : ours;
}

// prompt_cache arrived in Claude Code 2.1.251. A missing or odd version counts as new: current versions send it.
export function sendsPromptCache(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(typeof version === 'string' ? version : '');
  if (!m) return true;
  const [a, b, c] = m.slice(1).map(Number);
  return a > 2 || (a === 2 && (b > 1 || (b === 1 && c >= 251)));
}

// 'subscriber' (has Session/Weekly limits), 'gateway' (a spend limit) or 'payg' (an API key).
// Claude Code sends prompt_cache only after this run's first reply, and subscribers have rate_limits by then,
// so a reply without them means the saved readings are another account's. (Cost can't tell: --resume restores it.)
// Versions before 2.1.251 never send prompt_cache, and there a cost can't tell either: a resumed chat has one
// before any reply. So there the saved readings count: a subscriber resuming a chat is far more common than
// someone who switched to an API key, and old batteries are less alarming than a "spent $" they never paid.
export function accountOf({ input, hasLimits, subscriberSeenAt, spendLimit }, now) {
  const replied = sendsPromptCache(input.version) && Object.hasOwn(input, 'prompt_cache');
  const age = subscriberSeenAt !== null ? now.getTime() - subscriberSeenAt : Infinity;
  const recent = !replied && age >= 0 && age <= 30 * DAY;
  return hasLimits ? 'subscriber' : spendLimit ? 'gateway' : recent ? 'subscriber' : 'payg';
}
