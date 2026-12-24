// Draws docs/images/terminal-forms-{dark,light}.png: showcases 2.0 Two-row stack layout (with zero-spawn folder,
// git branch, tokens), Antigravity CLI Gemini/3P pool view, and standalone `juice status` / tmux output.
import { browser, shoot } from './shot.mjs';
import { demo, THEMES, line, head, page, withHost } from './common.mjs';

const W = 1280, TALL = 4000;
const agyDemo = withHost(demo, 'antigravity');
const term = (html) => `<div class="term">${html}</div>`;

const view = (theme) => page(theme, W, TALL, `
.sec{padding:20px 28px;border-bottom:1.5px solid var(--line)}.sec:last-child{border-bottom:0}
.lbl{display:flex;align-items:baseline;gap:14px;margin-bottom:12px}
.lbl b{font-size:22px;font-weight:700}.lbl span{font-size:20px;color:var(--sub)}
.dash{font-family:'JetBrains Mono',Consolas,monospace;font-size:20px;line-height:1.45;white-space:pre;color:var(--ink)}
.dash .acc{color:var(--accent);font-weight:700}.dash .ok{color:var(--good)}.dash .warn{color:var(--watch)}.dash .fab{color:var(--fable)}.dash .mute{color:var(--sub)}
`, `<div class="box">${head('New in 2.0', 'Two-row stack, Antigravity CLI and standalone terminal forms')}
<div class="sec"><div class="lbl"><b>Two-row Developer look</b><span>Zero-spawn folder, git branch, tokens and duration</span></div>${term(line(demo, { layout: 'stack', show: ['model', 'effort', 'folder', 'branch', 'memory', 'tokens', 'session', 'week', 'duration'], colors: 'midnight', cost: 'off' }, 104, theme).html)}</div>
<div class="sec"><div class="lbl"><b>Antigravity CLI (agy)</b><span>Tracks Gemini and 3P quota buckets separately</span></div>${term(line(agyDemo, { layout: 'bar', show: ['model', 'effort', 'memory', 'session', 'week'], colors: 'ocean', cost: 'off' }, 104, theme).html)}</div>
<div class="sec"><div class="lbl"><b>Standalone dashboard &amp; tmux</b><span>Zero LLM tokens: juice status / --oneline / --tmux / --json</span></div>
<div class="dash"><span class="acc">juice status (Claude Code)</span>
  Session       <span class="ok"> 47%  </span>  resets in 2h 10m · 0.8x pace
  Weekly        <span class="warn"> 52%! </span>  resets Sat 7:20 PM · 0.9x pace
  Fable weekly  <span class="fab"> 41%  </span>  resets Sat 7:20 PM · 0.7x pace
  <span class="mute">last seen 2026-10-28 14:20Z · fetched 2026-10-28 14:18Z</span></div></div>
</div>`);

const br = await browser();
for (const theme of THEMES) await shoot(br, `terminal-forms-${theme}`, view(theme));
await br.close();
