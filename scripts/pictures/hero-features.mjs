// Draws docs/images/hero-*.png (a Claude Code window with juice under the prompt), looks-grid-*.png (6 looks as cards),
// each for GitHub's dark and light themes, plus social.png: the link card at
// 1280x640. Every status line in them comes from juice's own renderer, which draws VS Code's round ends: the README says
// that other terminals show plain ends until /juice use round ends turns them on.
// Run: node scripts/pictures/hero-features.mjs (needs Playwright installed globally, npm i -g playwright, ffmpeg and the network, for Google Fonts).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { browser, shoot } from './shot.mjs';
import { demo, LOOKS, THEMES, line, brand, page, WINDOW_CSS, winBar, prompt } from './common.mjs';

const W = 1280;
const look = (id) => LOOKS.find((x) => x.id === id);
const term = (html) => `<div class="term">${html}</div>`;
// 100 columns keeps all four batteries and the Weekly reset on one line at a size a phone can still read.
const heroLine = (theme) => line(demo, { show: ['memory', 'session', 'week', 'fable'], cost: 'off' }, 100, theme).html;

// ---------- Hero: one landscape Claude Code window, the real line under the prompt ----------
const hero = (theme) => page(theme, W, 640, `${WINDOW_CSS}
.box{position:absolute;inset:32px;display:flex;flex-direction:column;justify-content:space-between}
.chat{font-size:30px;gap:20px;padding-top:34px}.prompt{font-size:26px;padding:18px 22px}.under .term{font-size:20px}`,
`<div class="box win"><div>${winBar('claude', 'juice is the line under the prompt')}
<div class="chat"><div class="me"><b>&gt;</b>fix the rounding bug in checkout</div>
<div class="ai"><b>&#9679;</b>The total rounds before tax is added. I changed that.</div>
<div class="ai"><b>&#9679;</b>Edited src/checkout.js. All 12 tests pass.</div></div></div>
<div>${prompt('')}<div class="under">${term(heroLine(theme))}</div></div></div>`);

// ---------- Looks: 6 cards in 2 columns, featuring 2.0 looks alongside favourites ----------
const GRID = ['juice', 'split', 'dev', 'pulse', 'spotlight', 'capsule'];
const gridShow = (id) => (id === 'split' ? ['model', 'folder', 'branch', 'session', 'week']
  : id === 'dev' ? ['model', 'folder', 'branch', 'tokens', 'session', 'week']
  : id === 'spotlight' ? ['memory', 'session']
  : ['session', 'week']);
const grid = (theme) => page(theme, W, 4000, `.g{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.card{border:1.5px solid var(--line);border-radius:12px;background:var(--term);overflow:hidden;display:flex;flex-direction:column;justify-content:space-between}
.top{padding:18px 24px 6px}.top b{font-size:26px;font-weight:700;letter-spacing:-.01em}.top p{font-size:21px;color:var(--sub);line-height:1.35;margin-top:4px;min-height:2.7em}
.card .term{padding:14px 16px 22px;font-size:19.3px}`,
`<div class="g">${GRID.map((id) => {
  const l = look(id);
  const r = line(demo, { ...l.set, show: gridShow(id), cost: 'off', refills: 'warnings' }, 51, theme);
  if (l.set.layout === 'stack' && !r.text.includes('\n')) throw new Error(`looks-grid: ${id} collapsed to 1 row`);
  if (id === 'spotlight' && r.dropped.includes('battery pictures')) throw new Error('looks-grid: spotlight dropped to bare text');
  return `<div class="card"><div class="top"><b>${l.name}</b><p>${l.note}</p></div>${term(r.html)}</div>`;
}).join('')}</div>`);

// ---------- Social: the link card, in the page's dark brand. Syne (inlined, from web/fonts), the gradient mark, a faint planet; 40px safe margins ----------
const SYNE = readFileSync(join(import.meta.dirname, '../../web/fonts/syne-latin.woff2')).toString('base64');
const MARK_G = `<svg viewBox="0 0 24 24" width="64" height="64" style="overflow:visible" aria-hidden="true"><defs><linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="#ff8a3d"/><stop offset="1" stop-color="#ff4f9e"/></linearGradient></defs><circle cx="12" cy="12" r="6" fill="url(#g)"/><ellipse cx="12" cy="12" rx="11" ry="3.6" transform="rotate(-18 12 12)" fill="none" stroke="url(#g)" stroke-width="1.5"/></svg>`;
const PLANET = `<svg viewBox="0 0 24 24" style="position:absolute;right:10px;top:-20px;width:520px;height:520px;opacity:.16" aria-hidden="true"><circle cx="12" cy="12" r="6" fill="url(#g)"/><ellipse cx="12" cy="12" rx="11" ry="3.6" transform="rotate(-18 12 12)" fill="none" stroke="url(#g)" stroke-width=".5"/></svg>`;
const social = page('dark', W, 640, `@font-face{font-family:Syne;font-weight:400 800;src:url(data:font/woff2;base64,${SYNE}) format('woff2')}
:root{--bg:#0b0b10;--box:#12121a;--term:#0e0e15;--line:#262633;--ink:#f4f4f8;--sub:#a0a0b4}
.in{position:absolute;inset:40px;display:flex;flex-direction:column;justify-content:space-between}
.mk{display:flex;align-items:center;gap:16px;font-family:Syne,sans-serif;font-weight:800;font-size:56px;letter-spacing:-.02em}
h1{font-family:Syne,sans-serif;font-size:76px;line-height:1.08;font-weight:800;letter-spacing:-.025em;margin-top:26px}
.by{margin-top:14px;font-size:26px;font-weight:500;color:var(--sub)}
.box{padding:0;position:relative}.box .term{font-size:25px;padding:34px 20px}`,
`${PLANET}<div class="in"><div><div class="mk">${MARK_G}<span>juice 2.0</span></div><h1>Claude Code &amp; Antigravity limits as batteries.</h1><p class="by">github.com/zdraveski/claude-juice</p></div>
<div class="box">${term(line(demo, { show: ['memory', 'session', 'week'], cost: 'off' }, 78, 'dark').html)}</div></div>`);

const br = await browser();
for (const theme of THEMES) {
  await shoot(br, `hero-${theme}`, hero(theme), { height: 640 });
  await shoot(br, `looks-grid-${theme}`, grid(theme));
}
await shoot(br, 'hero', hero('dark'), { height: 640, scale: 1 });
await shoot(br, 'social', social, { height: 640, scale: 1, shown: 640 });
await br.close();
