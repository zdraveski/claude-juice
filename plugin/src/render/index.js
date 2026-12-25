import { makeCtx } from './palette.js';
import { LAYOUTS } from './layouts.js';
import { fit } from './fit.js';
import { fg, to256, to16, strip, vis } from './ansi.js';

const WAIT = "batteries appear after Claude's first reply";
const WAIT_AGY = 'batteries appear after the first reply';

// colorDepth 'none' (NO_COLOR, or the plain-text previews of /juice looks) gives text with no escape codes at all.
export function render(data, settings, terminal) {
  const ctx = makeCtx(data, settings, terminal);
  const cols = Number.isFinite(terminal.columns) && terminal.columns > 0 ? terminal.columns : 120;
  const layoutFn = Object.hasOwn(LAYOUTS, settings.layout) ? LAYOUTS[settings.layout] : LAYOUTS.bar;
  const fitted = fit(layoutFn, data, ctx, cols);
  let { text } = fitted;
  // A new chat has no numbers until the first reply (memory comes with it, for every kind of account),
  // so the line says why it is short instead of looking broken. Only after something shown (empty or bad input
  // stays empty) and only when it fits: it is the least important part.
  const [first, ...rest] = text.split('\n'), add = '    ' + (data.host === 'antigravity' ? WAIT_AGY : WAIT);
  const batteries = settings.show.some((id) => !['model', 'effort', 'folder', 'branch', 'tokens', 'duration'].includes(id));
  if (batteries && data.memoryUsed === null && !Object.keys(data.limits).length && vis(first) && vis(first) + vis(add) <= cols) {
    text = [first + fg(ctx.P.sub, add), ...rest].join('\n');
  }
  const out = terminal.colorDepth === 'none' ? strip(text) : settings.colors === 'terminal' ? to16(text, ctx.dark) : terminal.colorDepth === '256' ? to256(text, ctx.P.bg) : text;
  return { text: out, get dropped() { return fitted.dropped; } };
}
