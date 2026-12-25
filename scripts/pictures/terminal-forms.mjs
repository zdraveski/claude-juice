// Draws docs/images/terminal-forms-{dark,light}.png: showcases 2.0 Two-row stack layout (with zero-spawn folder,
// git branch, tokens and duration), Antigravity CLI Gemini/3P pool view, and standalone `juice status` / `--oneline`.
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browser, shoot } from './shot.mjs';
import { DEFAULTS, NEUTRAL, demo, THEMES, line, head, page, withHost, ansiToHtml, statusReport, paths } from './common.mjs';

const W = 1280, TALL = 4000;
const agyDemo = {
  ...withHost(demo, 'antigravity'),
  otherPool: {
    group: '3p',
    items: [
      { kind: 'session', used: 92, resetsAt: new Date(demo.now.getTime() + (2 * 3600 + 10 * 60) * 1000), windowSec: 5 * 3600 },
    ],
  },
};
const term = (html) => `<div class="term">${html}</div>`;
const boostPace = (html) => html.replace(/linear-gradient\(90deg,rgb\([^"]*?\)\)/g, (g) => g.replaceAll('.75px', '1.5px'));

function realStatus(theme) {
  const tmp = mkdtempSync(join(tmpdir(), 'juice-pic-'));
  try {
    const p = paths({ CLAUDE_CONFIG_DIR: tmp }, { host: 'claude' });
    mkdirSync(p.cacheDir, { recursive: true });
    writeFileSync(p.settingsFile, JSON.stringify({ ...DEFAULTS, colors: 'claude', terminal: theme, fable: 'on', refills: 'warnings', ends: 'round' }));
    writeFileSync(join(p.cacheDir, 'lastseen.json'), JSON.stringify({
      subscriberSeenAt: demo.now.getTime(),
      fiveHour: { used: demo.limits.session.used, resetsAt: demo.limits.session.resetsAt.getTime() },
      sevenDay: { used: demo.limits.week.used, resetsAt: demo.limits.week.resetsAt.getTime() },
    }));
    writeFileSync(p.fableFile, JSON.stringify({
      fetchedAt: demo.now.getTime() - 2 * 60000,
      used: demo.limits.fable.used,
      resetsAt: demo.limits.fable.resetsAt.toISOString(),
      session: { used: demo.limits.session.used, resetsAt: demo.limits.session.resetsAt.toISOString() },
      week: { used: demo.limits.week.used, resetsAt: demo.limits.week.resetsAt.toISOString() },
    }));
    const env = { COLORTERM: 'truecolor', TERM_PROGRAM: 'vscode' };
    const dash = statusReport(p, { env, platform: 'linux', now: demo.now, color: true });
    const oneline = statusReport(p, { env, platform: 'linux', now: demo.now, oneline: true, width: 80, color: true })[0];
    return {
      dashHtml: ansiToHtml(dash.join('\n'), NEUTRAL[theme].fg),
      onelineHtml: boostPace(ansiToHtml(oneline, NEUTRAL[theme].fg)),
    };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const view = (theme) => {
  const devLine = line(demo, { layout: 'stack', show: ['model', 'effort', 'folder', 'branch', 'memory', 'tokens', 'session', 'week', 'duration'], colors: 'midnight', cost: 'off', refills: 'warnings' }, 104, theme);
  if (devLine.dropped.length) throw new Error(`terminal-forms: Developer panel dropped: ${devLine.dropped.join(', ')}`);
  const agyLine = line(agyDemo, { layout: 'stack', show: ['model', 'effort', 'session', 'week'], colors: 'ocean', cost: 'off', refills: 'warnings' }, 104, theme);
  if (agyLine.dropped.includes('the model name')) throw new Error('terminal-forms: Antigravity panel dropped model name');
  const st = realStatus(theme);
  return page(theme, W, TALL, `
.sec{padding:20px 28px;border-bottom:1.5px solid var(--line)}.sec:last-child{border-bottom:0}
.lbl{display:flex;align-items:baseline;gap:14px;margin-bottom:12px}
.lbl b{font-size:22px;font-weight:700}.lbl span{font-size:20px;color:var(--sub)}
.sec .term{font-size:19.3px}
.subcmd{margin-top:14px;padding-top:12px;border-top:1px dashed var(--line)}
.cmdlbl{font-family:'JetBrains Mono',Consolas,monospace;font-size:19.3px;font-variant-ligatures:none;color:var(--sub);margin-bottom:6px}
`, `<div class="box">${head('New in 2.0', 'Two-row stack, Antigravity CLI and standalone terminal forms')}
<div class="sec"><div class="lbl"><b>Two-row Developer look</b><span>Zero-spawn folder, git branch, tokens and duration</span></div>${term(devLine.html)}</div>
<div class="sec"><div class="lbl"><b>Antigravity CLI (agy)</b><span>Tracks Gemini and 3P quota buckets separately, surfacing critical 3P alerts</span></div>${term(agyLine.html)}</div>
<div class="sec"><div class="lbl"><b>Standalone dashboard &amp; tmux</b><span>Zero LLM tokens: juice status / --oneline / --tmux / --json</span></div>${term(st.dashHtml)}
<div class="subcmd"><div class="cmdlbl">$ juice status --oneline --width 80</div>${term(st.onelineHtml)}</div></div>
</div>`);
};

const br = await browser();
for (const theme of THEMES) await shoot(br, `terminal-forms-${theme}`, view(theme));
await br.close();
