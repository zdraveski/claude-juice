import { fg } from './ansi.js';
import { tone } from './palette.js';

// What a layout draws beside an item to say it needs you, so the warning never depends on colour alone.
// Only classic exists for now: nothing while fine, ! while going fast, !! when about to run out.
const CLASSIC = { ok: '', warn: '!', crit: '!!' };
// The mark texts as regex source, for the fit sweeps.
export const MARK_PARTS = { leads: [], tails: ['!!', '!'] };

// { lead, tail, close, room }: lead goes before the name, tail after the number, close after the item's last part.
// where says how the tail meets what is before it: 'spaced' (one space, none once the words are squeezed),
// 'glued', or 'afterWord' (that word already brings its space). plain: no colour, for a capsule's own ink.
// room is the widest tail plus 1, the column Panel pads to.
export function marksFor(ctx, item, { where = 'glued', plain = false } = {}) {
  const text = CLASSIC[item.level];
  if (!text) return { lead: '', tail: '', close: '', room: 3 };
  const space = where === 'spaced' && !ctx.fit.shortWords ? ' ' : '';
  return { lead: '', tail: space + (plain ? text : fg(tone(ctx, item.level), text)), close: '', room: 3 };
}
