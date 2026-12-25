// Shared by the picture scripts: juice's own renderer, and the GitHub look every README picture shares
// (Primer colours, Mona Sans), drawn once for GitHub's dark theme and once for its light theme.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const REPO = join(import.meta.dirname, '../../');
const imp = (p) => import(pathToFileURL(REPO + p).href);
const { render } = await imp('plugin/src/render/index.js');
const { DEFAULTS, LOOKS, NAMES } = await imp('plugin/src/schema.js');
const { NEUTRAL, PRESETS } = await imp('plugin/src/render/palette.js');
const { SAMPLES, withHost } = await imp('plugin/src/samples.js');
const { ansiToHtml } = await imp('plugin/src/render/html.js');
const { statusReport } = await imp('plugin/src/status.js');
const { paths } = await imp('plugin/src/paths.js');

export { DEFAULTS, LOOKS, NAMES, PRESETS, NEUTRAL, withHost, ansiToHtml, statusReport, paths };
export const busy = SAMPLES.busy;
export const THEMES = ['dark', 'light'];
const settings = (o = {}) => ({ ...DEFAULTS, show: [...DEFAULTS.show], badges: [], ...o });
// Real status line markup, rendered for a `theme` ('dark' or 'light') terminal `columns` wide.
export const line = (data, o, columns = 400, theme = 'dark') => {
  const ends = o?.ends === 'plain' ? 'plain' : 'round';
  const r = render(data, settings(o), { columns, theme, ends, colorDepth: 'truecolor' });
  // The pace marker is 1.5px wide on screen and would vanish once GitHub shrinks the picture: draw it 3px here.
  const html = ansiToHtml(r.text, NEUTRAL[theme].fg).replace(/linear-gradient\(90deg,rgb\([^"]*?\)\)/g, (g) => g.replaceAll('.75px', '1.5px'));
  return { html, text: r.text, get dropped() { return r.dropped; } };
};

// GitHub's own colours (Primer), so a picture reads as part of the page in either theme. The accent is juice's tangerine,
// darker on light so it keeps 4.5:1 as text. Battery colours (good, watch, bad, fable) come from juice's Claude set.
const T = {
  dark: { bg: '#0d1117', box: '#151b23', term: '#0d1117', line: '#3d444d', ink: '#f0f6fc', sub: '#9198a1', accent: '#ff8a4c', onAccent: '#0d1117' },
  light: { bg: '#ffffff', box: '#f6f8fa', term: '#ffffff', line: '#d1d9e0', ink: '#1f2328', sub: '#59636e', accent: '#b3470f', onAccent: '#ffffff' },
};
const tone = (theme) => { const [good, watch, bad] = PRESETS.claude[theme]; return { good, watch, bad, fable: NEUTRAL[theme].fable }; };
const FONTS = '<link href="https://fonts.googleapis.com/css2?family=Mona+Sans:wdth,wght@75..125,200..900&family=JetBrains+Mono:wght@500;700&display=swap" rel="stylesheet">';
const base = (theme) => {
  const t = T[theme], c = tone(theme);
  return `:root{--bg:${t.bg};--box:${t.box};--term:${t.term};--line:${t.line};--ink:${t.ink};--sub:${t.sub};--accent:${t.accent};--on-accent:${t.onAccent};--good:${c.good};--watch:${c.watch};--bad:${c.bad};--fable:${c.fable}}
*{box-sizing:border-box;margin:0}html,body{background:var(--bg)}
body{width:var(--w);height:var(--h);overflow:hidden;color:var(--ink);font-family:'Mona Sans',system-ui,sans-serif;font-size:21px;position:relative;-webkit-font-smoothing:antialiased}
.term,.code{font-family:'JetBrains Mono',Consolas,monospace;font-size:20px;font-variant-ligatures:none;white-space:pre}.ln{white-space:pre;height:1.32em;line-height:1.32}.cell{display:inline-block;width:1ch;height:1.32em;vertical-align:top}
.code{font-weight:500;color:var(--ink)}.code s{text-decoration:none;color:var(--sub)}
.brand{display:flex;align-items:center;gap:.28em;font-weight:800;font-stretch:112%;letter-spacing:-.02em;color:var(--ink)}
.mark{flex:none;width:1.25em;height:1.25em;overflow:visible}
.box{border:1.5px solid var(--line);border-radius:12px;overflow:hidden;background:var(--term)}
.head{display:flex;align-items:center;gap:14px;padding:18px 28px;background:var(--box);border-bottom:1.5px solid var(--line);font-size:24px;font-weight:600;white-space:nowrap}
.head .brand{font-size:26px}.head i{font-style:normal;font-weight:400;color:var(--sub)}.head .hint{margin-left:auto;font-size:21px;font-weight:400;color:var(--sub)}
.row{padding:16px 28px;border-bottom:1.5px solid var(--line)}.row:last-child{border-bottom:0}
.sub{color:var(--sub);line-height:1.4}p,.sub{text-wrap:pretty}
.n{flex:none;width:34px;height:34px;border-radius:50%;background:var(--accent);color:var(--on-accent);display:grid;place-items:center;font-size:20px;font-weight:700}`;
};
// The ringed-planet mark (the page's logo), in the picture's accent; the wordmark stays in Mona Sans.
const MARK = '<svg class="mark" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="6" fill="var(--accent)"/><ellipse cx="12" cy="12" rx="11" ry="3.6" transform="rotate(-18 12 12)" fill="none" stroke="var(--accent)" stroke-width="1.5" opacity=".75"/></svg>';
export const brand = (size) => `<div class="brand"${size ? ` style="font-size:${size}px"` : ''}>${MARK}<span>juice</span></div>`;
// A box header like a GitHub file path: juice / title, with an optional hint on the right.
export const head = (title, hint = '') => `<div class="head">${brand()}<i>/</i><span>${title}</span>${hint ? `<span class="hint">${hint}</span>` : ''}</div>`;
export const page = (theme, w, h, css, body) => `<!DOCTYPE html><html><head><meta charset="utf-8">${FONTS}<style>${base(theme)}:root{--w:${w}px;--h:${h}px}${css}</style></head><body>${body}</body></html>`;

// One fixed scenario for the new README pictures: Memory 64%, Session 47% (2h 10m left), Weekly 52% (amber !), Fable 41%.
export const demo = { ...busy, limits: { ...busy.limits, week: { ...busy.limits.week, used: 52 } } };
// The picture shows VS Code's rounded ends (line() draws ends: 'round'). Other terminals draw plain ends until
// /juice use round ends turns them on; the README says so in a sentence, not in the picture.
// A Claude Code window: title bar, optional chat lines, a prompt box and the juice line under it.
export const WINDOW_CSS = `.win{display:flex;flex-direction:column}
.bar{display:flex;align-items:center;gap:10px;padding:16px 26px;background:var(--box);border-bottom:1.5px solid var(--line);font-size:22px;font-weight:600;color:var(--sub)}
.bar i{width:14px;height:14px;border-radius:50%;background:var(--line)}.bar span{margin-left:14px}
.bar em{font-style:normal;margin-left:auto;font-weight:400;font-size:20px}
.chat{padding:22px 32px 6px;display:grid;gap:12px;font-size:24px;line-height:1.4}
.chat .me{color:var(--sub)}.chat .me b{color:var(--accent);margin-right:12px}.chat .ai b{color:var(--accent);margin-right:12px}
.prompt{margin:18px 32px 12px;border:1.5px solid var(--line);border-radius:10px;padding:14px 20px;font-size:24px;color:var(--sub)}
.prompt b{color:var(--accent);margin-right:12px}
.under{padding:2px 32px 22px}.under .term{font-size:22px}`;
export const winBar = (title, hint = '') => `<div class="bar"><i></i><i></i><i></i><span>${title}</span>${hint ? `<em>${hint}</em>` : ''}</div>`;
export const prompt = (text = '') => `<div class="prompt"><b>&gt;</b>${text}</div>`;
