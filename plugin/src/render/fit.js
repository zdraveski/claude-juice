import { vis, cut, strip } from './ansi.js';
import { MARK_PARTS } from './marks.js';

// [ctx.fit flag, label shown to the user], least important first. The batteries are what juice is for,
// so hiding the ones that are fine is the very last step, after every word and space has given way.
export const FIT_STEPS = [['badges', 'badges'], ['noDuration', 'session duration'], ['noFolder', 'the folder name'],
  ['noTokens', 'token count'], ['noBranch', 'the git branch'], ['noRefills', 'reset times'], ['noEffortWord', 'the effort word'], ['noCost', 'cost'],
  ['noEffort', 'the effort level'], ['noModel', 'the model name'], ['tight', 'spacing'], ['small', 'battery size'],
  ['noAmberOut', 'amber run-out times'], ['outOnly', 'reset times beside a run-out time'], ['shortWords', 'warning words'],
  ['bare', 'battery pictures'], ['onlyTrouble', 'batteries that are fine'], ['onlyRed', 'batteries going a bit fast'],
  ['noNotes', 'run-out and reset times']];
// After hiding the fine batteries, the amber ones go; then even a red one's words ("out ~2:44 PM") go before a red
// battery itself is lost to the last-resort cut.

// Claude Code sets COLUMNS to the whole terminal, then indents the status line, so a line that full gets cut.
// shortcut: a fixed few columns; a notice Claude Code shows on the same row can still cut a long line.
export const RESERVE = 4;
// 'bare' draws each battery as words ("Session 88%!! out ~2:44 PM"): every battery as words beats hiding some,
// and a red one keeps its warning and time in any window wide enough for the words. Like every squeeze it is
// undone if hiding the fine batteries freed enough room for the pictures.

// Steps that make things smaller without hiding any of them.
const SQUEEZES = ['tight', 'small', 'shortWords', 'bare'];
const BATTERY_HIDE = new Set(['onlyTrouble', 'onlyRed']);
const SUBSUMED_BY = { onlyTrouble: ['onlyRed'] };

const widest = (t) => Math.max(...t.split('\n').map(vis));
const overSum = (t, cols) => t.split('\n').reduce((n, ln) => n + Math.max(0, vis(ln) - cols), 0);

// The last resort cuts between items, never through a number or a time. Items are two or more spaces apart, or
// " │ " and " · " in the spotlight layout. The last item keeps as much as is whole: its name, number and mark
// ("Week 95%!!", "Week 5% left!!") if they fit, else it goes; a first item too long for the window keeps the same.
// Only an item without even that much room is cut mid-way.
const GAP = / {2,}| [│·] /g;
// An item's head: an optional lead (a shape or the spine's edge), the name (up to 6 words), the number, " used" or " left", then the mark.
const HEAD = new RegExp(`^(?: [│·] | *)(?:(?:${MARK_PARTS.leads.join('|')}) ?)?(?:[^\\s%│·]+ ){0,6}\\d+%(?: used| left)?(?: ?(?:${MARK_PARTS.tails.join('|')}))?`);
function wholeItems(ln, columns) {
  const plain = strip(ln);
  const gap = Math.max(0, ...[...plain.matchAll(GAP)].map((m) => m.index).filter((i) => i > 0 && vis(plain.slice(0, i)) <= columns - 2));
  // The name may sit before the gap (the panel pads between "Session" and "88% used !!"), so it is optional.
  // " left" stays with its number (the tank layout): "12%" alone would read as used.
  const head = HEAD.exec(plain.slice(gap))?.[0];
  const end = head && vis(plain.slice(0, gap + head.length)) <= columns - 2 ? gap + head.length : gap;
  if (!end && head?.includes(' left')) return 0; // a number cut off from its "left" would read as used
  return end ? vis(plain.slice(0, end)) + 1 : columns - 1; // keeps the space after it, before the '…'
}

const without = (flags, ...drop) => { const rest = { ...flags }; for (const f of drop) delete rest[f]; return rest; };

export function fit(layoutFn, data, ctx, columns) {
  const draw = (flags) => layoutFn(data, { ...ctx, fit: flags });
  let flags = {}, text = draw(flags);
  for (let idx = 0; idx < FIT_STEPS.length; idx++) {
    if (widest(text) <= columns) break;
    const [flag] = FIT_STEPS[idx];
    let nextFlags = { ...flags, [flag]: true }, nextText = draw(nextFlags);
    // On multi-row layouts (stack, panel), do not keep a hiding flag that only strips a row that already fits.
    if (text.includes('\n') && nextText !== text && overSum(nextText, columns) >= overSum(text, columns)) continue;
    // Once a battery itself must be hidden, drop any skipped lesser metadata too so nothing less important outlives it.
    if (BATTERY_HIDE.has(flag) && text.includes('\n') && nextText !== text) {
      for (let j = 0; j < idx; j++) if (!SQUEEZES.includes(FIT_STEPS[j][0])) nextFlags[FIT_STEPS[j][0]] = true;
      nextText = draw(nextFlags);
    }
    flags = nextFlags;
    text = nextText;
  }
  if (widest(text) > columns && !FIT_STEPS.every(([f]) => flags[f])) {
    const allFlags = { ...flags };
    for (const [f] of FIT_STEPS) allFlags[f] = true;
    flags = allFlags;
    text = draw(flags);
  }
  // Hiding follows the order strictly and is never undone: nothing less important comes back while something
  // more important is hidden. Squeezing hides nothing, so once a later step has freed room, each squeeze that
  // still fits is undone, most important first.
  if (widest(text) <= columns) {
    for (const [flag] of [...FIT_STEPS].reverse()) {
      if (!flags[flag] || !SQUEEZES.includes(flag)) continue;
      const next = draw(without(flags, flag));
      if (widest(next) <= columns) { flags = without(flags, flag); text = next; }
    }
  }
  const fitted = text, cutEnd = widest(text) > columns;
  if (cutEnd) {
    // The cut keeps the start of the line, so the battery that blocks you first moves to the start.
    text = draw({ ...flags, urgentFirst: true }).split('\n').map((ln) => (vis(ln) > columns ? cut(ln, wholeItems(ln, columns)) + '…' : ln)).join('\n');
  }
  let dropped;
  return { text, get dropped() {
    dropped ??= FIT_STEPS.filter(([flag]) => {
      if (!flags[flag]) return false;
      const later = SUBSUMED_BY[flag]?.filter((f) => flags[f]);
      if (later?.length) return draw(without(flags, flag, ...later)) !== draw(without(flags, ...later));
      return draw(without(flags, flag)) !== fitted;
    }).map(([, label]) => label)
      .concat(cutEnd ? ['the end of the line'] : []);
    return dropped;
  } };
}
