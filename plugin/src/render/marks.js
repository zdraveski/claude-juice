import { fg } from './ansi.js';
import { tone } from './palette.js';

// What a layout draws beside an item to say it needs you, so the warning never depends on colour alone.
// classic: nothing while fine, ! while going fast, !! when about to run out. faces and shapes replace those;
// spine keeps them and wraps the item in a coloured edge.
const G = String.fromCharCode;
const CLASSIC = { ok: '', warn: '!', crit: '!!' };
const FACES = { ok: '(^_^)', warn: '(-_-;)', crit: '(@_@)' };
const SHAPES = { ok: G(0x25cb), warn: G(0x25c6), crit: G(0x25b2) };
const EDGE = G(0x258a), THIN = G(0x258e);
const esc = (s) => s.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
// The mark texts as regex source, for the fit sweeps. The lead shapes and the spine's edge come before the name,
// the tails after the number; the faces come first so a face is not cut at its own "(".
export const MARK_PARTS = { leads: [...Object.values(SHAPES), EDGE], tails: [...Object.values(FACES).map(esc), '!!', '!'] };

// The battery's own paint: Fable's bar has its own colour while fine, and the level otherwise.
export const paint = (i) => (i.id === 'fable' && i.level === 'ok' ? 'fable' : i.level);

// { lead, tail, close, room }: lead goes before the name, tail after the number, close after the item's last part.
// where says how the tail meets what is before it: 'spaced' (one space, none once the words are squeezed),
// 'glued', or 'afterWord' (that word already brings its space). Faces keep their one space even squeezed.
// plain: no colour and no edge, for a capsule's own ink. outside: only the edge, for what a capsule wears outside.
// room is the widest tail plus 1, the column Panel pads to. At tight the fine faces and the spine's close go.
export function marksFor(ctx, item, { where = 'glued', plain = false, outside = false } = {}) {
  const { level } = item, kind = ctx.settings.marks, tight = !!ctx.fit.tight;
  const ink = (colour, text) => (plain ? text : fg(colour, text));
  const own = tone(ctx, paint(item));
  if (kind === 'faces' && !outside) {
    const tail = level === 'ok' && tight ? '' : (where === 'afterWord' ? '' : ' ') + ink(own, FACES[level]);
    return { lead: '', tail, close: '', room: 7 };
  }
  if (kind === 'shapes' && !outside) return { lead: ink(own, SHAPES[level]) + ' ', tail: '', close: '', room: 1 };
  const spine = kind === 'spine';
  if (outside && !spine) return { lead: '', tail: '', close: '', room: 3 };
  const text = outside ? '' : CLASSIC[level];
  const space = where === 'spaced' && !ctx.fit.shortWords ? ' ' : '';
  return {
    lead: spine && !plain ? fg(own, EDGE) : '',
    tail: text ? space + ink(tone(ctx, level), text) : '',
    close: spine && !plain && !tight ? fg(ctx.P.groove, THIN) : '',
    room: 3,
  };
}
