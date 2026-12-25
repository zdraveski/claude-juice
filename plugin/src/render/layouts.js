import { fg, bg, bold, inkOn, readable, vis } from './ansi.js';
import { assess, memLevel } from './limits.js';
import { limitNote, memoryNote, saysOut, formatTokens, formatDuration, LABELS, EFFORT } from './words.js';
import { tone } from './palette.js';
import { ramp, chip, battery, batteryPct, batterySeg, batteryLow, climb } from './pieces.js';
import { form, isForm } from './forms.js';
import { marksFor, paint } from './marks.js';

// The batteries that are plan limits (every battery in LABELS but Memory), in the order they are made.
const LIMIT_IDS = Object.keys(LABELS).filter((id) => id !== 'memory');
const lbl = (ctx, t) => fg(ctx.P.mute, t);
const num = (ctx, t, level) => fg(level === 'ok' ? ctx.P.text : tone(ctx, level), t);
const join = (parts, gap = '   ') => parts.filter(Boolean).join(gap);
// Not toLocaleString: a fresh Node builds its number formatter cold, about 40 ms a refresh. Same output ("$1,234.50").
const money = (n) => {
  if (!Number.isFinite(n)) return '$0.00';
  if (n < 0.01) return '<$0.01';
  const fixed = n >= 1e15 ? n.toFixed(2) : Number(Math.round(n + 'e2') + 'e-2').toFixed(2);
  const [whole, frac] = fixed.split('.');
  return '$' + whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (frac !== undefined ? '.' + frac : '');
};

const badges = (data, ctx) => (ctx.fit.badges || !Array.isArray(data.badges) ? '' : data.badges.filter(Boolean).map((b) => fg(ctx.P.sub, b)).join(' '));
const badgesRight = (data, ctx) => (ctx.fit.badges || !Array.isArray(data.badgesRight) ? '' : data.badgesRight.filter(Boolean).map((b) => fg(ctx.P.sub, b)).join(' '));

function head(data, ctx, word = true) {
  const { P, settings, fit } = ctx, show = settings.show;
  const model = show.includes('model') && !fit.noModel && data.model
    ? chip(ctx, data.model.name) : '';
  const effort = show.includes('effort') && !fit.noEffort && data.effort
    ? ramp(ctx, data.effort, word && !fit.noEffortWord) + (word && !fit.noEffortWord ? ' ' + fg(P.sub, EFFORT[data.effort][1]) : '') : '';
  const folder = show.includes('folder') && !fit.noFolder && data.folder
    ? fg(P.sub, data.folder) : '';
  const branch = show.includes('branch') && !fit.noBranch && data.branch
    ? fg(P.accent, data.branch) : '';
  const loneTokens = show.includes('tokens') && !show.includes('memory') && !fit.noTokens && data.tokens
    ? fg(P.sub, formatTokens(data.tokens)) : '';
  const dur = show.includes('duration') && !fit.noDuration && data.durationMs > 0
    ? fg(P.mute, formatDuration(data.durationMs)) : '';
  return join([model, effort, folder, branch, loneTokens, dur], '  ');
}

const costShown = (data, ctx) => !ctx.fit.noCost && Number.isFinite(data.costUsd) && data.costUsd > 0
  && (ctx.settings.cost === 'on' || (ctx.settings.cost === 'auto' && data.account === 'payg'));

// On an API key the cost is real money; on Pro/Max it is only what the chat would have cost.
const cost = (data, ctx) => (!costShown(data, ctx) ? ''
  : data.account === 'payg' ? lbl(ctx, 'spent ') + fg(ctx.P.text, money(data.costUsd)) : lbl(ctx, `${money(data.costUsd)} value`));

// The one that needs you most first: red before amber before fine, then whichever blocks you first: a limit
// already used up, then the earliest run-out time (or the reset, for one that lasts until then), then the fullest.
// Memory never blocks you, it only gets summarised.
const RANK = { crit: 2, warn: 1, ok: 0 };
// An amber one that lasts until its reset blocks nothing, so only its run-out time counts.
const blocksAt = (i) => (!i.assessed ? Infinity : i.used >= 100 ? -Infinity
  : (i.runsOut ?? (i.level === 'crit' ? i.assessed.resetsAt : null))?.getTime() ?? Infinity);
const byNeed = (a, b) => RANK[b.level] - RANK[a.level] || (a.level !== 'ok' ? blocksAt(a) - blocksAt(b) : 0) || b.used - a.used;

function items(data, ctx) {
  const { settings, fit } = ctx, squeezed = !!fit.shortWords, alerts = settings.alerts ?? 'default';
  const showTokens = settings.show.includes('tokens') && !fit.noTokens && data.tokens ? formatTokens(data.tokens) : '';
  const poolPrefix = data.host === 'antigravity' && data.pool === '3p' && data.hasBothPools ? '3P ' : '';
  const make = {
    memory: () => {
      if (!Number.isFinite(data.memoryUsed)) return null;
      const used = data.memoryUsed >= 100 ? 100 : Math.min(99, Math.round(Math.max(0, data.memoryUsed)));
      const level = memLevel(used, alerts), warnText = memoryNote(level, squeezed);
      const text = showTokens && warnText ? `${showTokens} · ${warnText}` : showTokens || warnText;
      return { id: 'memory', short: LABELS.memory[0], long: LABELS.memory[1], used, level, note: text ? { text, tone: level === 'crit' ? 'bad' : level === 'warn' ? 'watch' : 'mute' } : null, hot: false };
    },
  };
  for (const id of LIMIT_IDS) {
    make[id] = () => {
      const limit = data.limits[id];
      if (!limit || (id === 'budget' && data.account !== 'gateway')) return null;
      const assessed = assess(limit, data.now, alerts), runsOut = assessed.outAt;
      // Squeezed words would hide amber's run-out time anyway, so it goes first and the words stay whole.
      // The order still knows it (runsOut): the battery that runs out keeps its lead.
      if (fit.noAmberOut && assessed.level !== 'crit') delete assessed.outAt;
      const pfx = id === 'session' || id === 'week' ? poolPrefix : '';
      const short = id === 'fable' && limit.scopeName ? limit.scopeName : `${pfx}${(squeezed && LABELS[id][2]) || LABELS[id][0]}`;
      const long = id === 'fable' && limit.scopeName ? `${limit.scopeName} weekly` : `${pfx}${LABELS[id][1]}`;
      return { id, short, long, used: assessed.used, level: assessed.level, assessed, runsOut, hot: id === 'fable' && !!data.model?.isFable };
    };
  }
  let out = settings.show.map((id) => make[id]?.()).filter(Boolean);
  // A limit that is used up blocks the person, so it shows even in a look that leaves it out
  // (Fable's only while Fable is in use: otherwise it blocks nothing).
  for (const id of LIMIT_IDS) {
    if (settings.show.includes(id) || (id === 'fable' && !data.model?.isFable)) continue;
    const i = make[id]();
    if (i && i.used >= 100) out.push(i);
  }
  // On Antigravity, if the inactive pool (e.g. 3P while on Gemini, or Gemini while on 3P) reaches crit, surface it.
  if (data.otherPool?.items?.length && settings.show.length) {
    const gLabel = data.otherPool.group === '3p' ? '3P' : 'Gemini';
    for (const oc of data.otherPool.items) {
      const assessed = assess(oc, data.now, alerts);
      if (assessed.level !== 'crit') continue;
      const tag = oc.kind === 'week' ? (squeezed ? 'Week' : 'Weekly') : 'Session';
      out.push({ id: `other_${oc.kind}`, short: `${gLabel} ${tag}`, long: `${gLabel} ${tag}`, used: assessed.used, level: assessed.level, assessed, runsOut: assessed.outAt, hot: false });
    }
  }
  if (settings.order === 'urgent' || fit.urgentFirst) out.sort(byNeed);
  else if (settings.order === 'fullest') out.sort((a, b) => b.used - a.used);
  if (fit.onlyTrouble && out.length) {
    const bad = out.filter((i) => i.level !== 'ok');
    out = bad.length ? bad : [out.slice().sort((a, b) => b.used - a.used)[0]];
  }
  if (fit.onlyRed && out.some((i) => i.level === 'crit')) out = out.filter((i) => i.level === 'crit');
  // Fable resets with the weekly limit; while Weekly shows that countdown, one is enough. Only while it
  // really shows it: a fine Weekly with reset times off, or squeezed to its run-out time, shows none.
  const weekItem = out.find((i) => i.id === 'week');
  const weekSaysReset = weekItem && wants(ctx, weekItem) && !((fit.shortWords || fit.outOnly) && saysOut(weekItem.assessed, !!fit.shortWords, ctx.now));
  const week = weekSaysReset ? weekItem.assessed.resetsAt : null;
  for (const i of out) if (i.id === 'fable' && week && i.assessed.resetsAt && Math.abs(i.assessed.resetsAt - week) < 60000) i.sameReset = true;
  return out;
}

// The limit for the model in use stands out.
const name = (ctx, i, long) => (i.hot ? fg(ctx.P.accent, long ? i.long : i.short) : lbl(ctx, long ? i.long : i.short));
// A battery that shares its reset with one on screen still says when it runs out, just not the repeated countdown.
// noNotes, the very last fit step: no words at all, so a red battery's number stays on screen.
const wants = (ctx, i) => !ctx.fit.noNotes && (!i.sameReset || saysOut(i.assessed, !!ctx.fit.shortWords, ctx.now))
  && (i.level !== 'ok' || (!!i.note && !i.assessed) || ((ctx.fit.noRefills ? 'warnings' : ctx.settings.refills) === 'always' && !!i.assessed));
function say(ctx, i) {
  const n = i.assessed
    ? limitNote(i.assessed, ctx.now, {
        squeezed: !!ctx.fit.shortWords,
        noReset: !!i.sameReset || (!!ctx.fit.outOnly && saysOut(i.assessed, !!ctx.fit.shortWords, ctx.now)),
        clockMode: ctx.settings.clock ?? 'auto',
        resetsMode: ctx.settings.resets ?? 'auto',
      })
    : i.note;
  return n && n.text ? fg(ctx.P[n.tone], n.text) : '';
}
const withSay = (ctx, i, sep) => (wants(ctx, i) && say(ctx, i) ? sep + say(ctx, i) : '');
// What a shape needs of one item: the amount, its paint, the pace, and recent history for sparklines.
const meter = (i) => ({ used: i.used, paint: paint(i), elapsed: i.assessed?.elapsed, projected: i.assessed?.projected, windowSec: i.assessed?.windowSec, history: i.assessed?.history });
// An item with its marks (amber and red get one, so the warning never depends on colour alone): the lead goes before
// its name and the close after its last part; build gets the tail, which goes after the number.
const marked = (ctx, i, where, build) => { const m = marksFor(ctx, i, { where }); return m.lead + build(m.tail) + m.close; };

// The last fit step: the battery as words only, so its number, warning and time survive a narrow window.
const bare = (ctx, i, sep) => marked(ctx, i, 'glued', (tail) => name(ctx, i) + ' ' + num(ctx, `${i.used}%`, i.level) + tail + withSay(ctx, i, sep));

// The bar's picture: a shape with its number after it, or a battery with the number inside.
const barPicture = (ctx, i) => (isForm(ctx)
  ? form(ctx, meter(i), ctx.fit.small) + ' ' + num(ctx, `${i.used}%`, i.level)
  : batteryPct(ctx, i.used, paint(i), ctx.fit.small ? 5 : 7, i.assessed?.elapsed));

const barSep = (ctx) => (ctx.fit.tight ? '  ' : ctx.mono || ctx.settings.marks === 'spine' ? '    ' : fg(ctx.P.groove, '  │  '));
const barItem = (ctx, i) => (ctx.fit.bare ? bare(ctx, i, ' ')
  : marked(ctx, i, 'spaced', (tail) => name(ctx, i) + ' ' + barPicture(ctx, i) + tail + withSay(ctx, i, ' ')));

export const LAYOUTS = {
  bar: (data, ctx) => join([badges(data, ctx), head(data, ctx),
    ...items(data, ctx).map((i) => barItem(ctx, i)),
    cost(data, ctx), badgesRight(data, ctx)], barSep(ctx)),

  segments: (data, ctx) => join([badges(data, ctx), head(data, ctx),
    ...items(data, ctx).map((i) => (ctx.fit.bare ? bare(ctx, i, ' ')
      : marked(ctx, i, 'glued', (tail) => name(ctx, i) + ' ' + batterySeg(ctx, i.used, paint(i), ctx.fit.small ? 3 : 5) + ' ' + num(ctx, `${i.used}%`, i.level) + tail + withSay(ctx, i, lbl(ctx, ' · '))))),
    cost(data, ctx), badgesRight(data, ctx)], ctx.fit.tight ? '  ' : '   '),

  focus: (data, ctx) => {
    const it = items(data, ctx).sort(byNeed);
    if (!it.length) return join([badges(data, ctx), head(data, ctx), cost(data, ctx), badgesRight(data, ctx)]);
    // Focus shows the others without countdowns, so the big one keeps its own even when it shares a reset.
    const [shown, ...rest] = it, big = { ...shown, sameReset: false }, bigNote = wants(ctx, big) ? say(ctx, big) : '', t = ctx.fit.tight;
    const picture = ctx.fit.bare ? '' : (isForm(ctx) ? form(ctx, meter(big), ctx.fit.small)
      : battery(ctx, big.used, paint(big), ctx.fit.small ? 6 : 12, big.assessed?.elapsed)) + ' ';
    return join([badges(data, ctx), head(data, ctx),
      marked(ctx, big, 'spaced', (tail) => name(ctx, big, true) + ' ' + picture + num(ctx, bold(`${big.used}% used`), big.level) + tail + (bigNote ? lbl(ctx, ' · ') + bigNote : '')),
      rest.map((i) => marked(ctx, i, 'glued', (tail) => name(ctx, i) + ' ' + num(ctx, `${i.used}%`, i.level) + tail)).join(lbl(ctx, t ? ' · ' : '  ·  ')),
      cost(data, ctx), badgesRight(data, ctx)],
    lbl(ctx, t ? ' │ ' : '   │   '));
  },

  panel: (data, ctx) => {
    const it = items(data, ctx);
    const col = Math.max(12, ...it.map((i) => vis(i.long))) + 1;
    const picture = (i) => (ctx.fit.bare ? '' : batteryLow(ctx, i.used, paint(i), ctx.fit.small ? 8 : 14, i.assessed?.elapsed) + '  ');
    // In a pane too narrow for the columns, each row keeps just its name, number and warning.
    const row = (i) => {
      if (ctx.fit.noNotes) return marked(ctx, i, 'glued', (tail) => name(ctx, i, true) + ' ' + num(ctx, `${i.used}%`, i.level) + tail);
      // Every row pads its tail to the same room, so the columns line up for any marks.
      const m = marksFor(ctx, i, { where: 'afterWord' });
      const note = wants(ctx, i) ? say(ctx, i) : i.id === 'memory' && !ctx.fit.noNotes ? lbl(ctx, 'in this chat') : '';
      // With no note there is nothing after the tail to align, so skip the trailing padding.
      const used = !note ? lbl(ctx, ' used') + (m.tail ? ' ' + m.tail : '') : lbl(ctx, ' used ') + m.tail + ' '.repeat(m.room - vis(m.tail));
      return m.lead + name(ctx, i, true) + ' '.repeat(Math.max(1, col - vis(i.long))) + picture(i) + num(ctx, `${i.used}%`.padStart(4), i.level) + used + note + m.close;
    };
    return [join([badges(data, ctx), head(data, ctx), cost(data, ctx), badgesRight(data, ctx)], lbl(ctx, '     ·     ')), ...it.map(row)].filter(Boolean).join('\n');
  },

  // Each battery a capsule: a fine one stays dark, a warning fills with its colour. Only one time is said,
  // for the battery that needs you most, so the capsules stay short.
  pills: (data, ctx) => {
    const it = items(data, ctx), P = ctx.P;
    // The capsule holds a shape and a face in its own ink; the spine's edges sit outside it.
    const capsule = (i, m, pad) => {
      const c = tone(ctx, paint(i)), fill = i.level === 'ok' ? P.casing : c;
      const body = bg(fill, fg(readable(i.level === 'ok' ? c : inkOn(c), fill), bold(`${pad}${m.lead}${i.short} ${i.used}%${m.tail ? pad + m.tail : ''}${pad}`)));
      return ctx.round ? fg(fill, '') + body + fg(fill, '') : body;
    };
    // The spine's edges wrap the item and its time, so the close comes after the last visible part.
    const pill = (i, time) => {
      if (ctx.fit.bare) return marked(ctx, i, 'glued', (tail) => name(ctx, i) + ' ' + num(ctx, `${i.used}%`, i.level) + tail + time);
      // Each set of marks once: the capsule's own (plain ink) and the edge outside it.
      const pad = ctx.fit.tight || ctx.mono ? '' : ' ', inside = marksFor(ctx, i, { plain: true, where: pad ? 'afterWord' : 'glued' }), edge = marksFor(ctx, i, { outside: true });
      return edge.lead + capsule(i, inside, pad) + time + edge.close;
    };
    // The time sits right after its own capsule, so it needs no name.
    const told = it.slice().sort(byNeed).find((i) => wants(ctx, { ...i, sameReset: false }) && say(ctx, { ...i, sameReset: false }));
    return join([badges(data, ctx), head(data, ctx),
      ...it.map((i) => pill(i, i === told ? ' ' + say(ctx, { ...i, sameReset: false }) : '')), cost(data, ctx), badgesRight(data, ctx)], '  ');
  },

  // A fuel gauge: what is left, not what is used, so the bar empties as you work. ▰ and ▱ differ by shape too.
  // " left" makes each battery longer, so once the words are squeezed only the one that needs you first says its time.
  tank: (data, ctx) => {
    const it = items(data, ctx), told = ctx.fit.shortWords && it.slice().sort(byNeed).find((i) => withSay(ctx, i, ' '));
    return join([badges(data, ctx), head(data, ctx),
      ...it.map((i) => {
        const w = ctx.fit.small ? 3 : 4, left = Math.min(100, Math.max(0, 100 - i.used)), shown = climb(ctx, left, i.level);
        const n = shown >= 100 ? w : shown > 0 ? Math.min(w - 1, Math.max(1, Math.round((shown / 100) * w))) : 0;
        const gauge = ctx.fit.bare ? '' : fg(tone(ctx, paint(i)), '▰'.repeat(n)) + fg(ctx.P.segOff, '▱'.repeat(w - n)) + ' ';
        return marked(ctx, i, 'glued', (tail) => name(ctx, i) + ' ' + gauge + num(ctx, `${left}% left`, i.level) + tail + (!ctx.fit.shortWords || i === told ? withSay(ctx, i, ' ') : ''));
      }),
      cost(data, ctx), badgesRight(data, ctx)], ctx.fit.tight ? '  ' : '   ');
  },

  // Two-row compact layout built for 80-110 col split panes and tmux: context/metadata on top, batteries below.
  // Collapses to one line cleanly if the top row empties in very narrow panes.
  stack: (data, ctx) => {
    const top = join([badges(data, ctx), head(data, ctx), cost(data, ctx), badgesRight(data, ctx)], ctx.fit.tight ? '  ' : '   ');
    const bottom = join(items(data, ctx).map((i) => barItem(ctx, i)), barSep(ctx));
    return [top, bottom].filter(Boolean).join('\n');
  },
};
