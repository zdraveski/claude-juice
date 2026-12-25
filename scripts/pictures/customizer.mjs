// Draws docs/images/customizer.gif (a short tour of the page, 1280 x 800, dark, reduced motion),
// from this checkout's web/ page. Run: node scripts/pictures/customizer.mjs (needs Playwright and ffmpeg).
import { createServer } from 'node:http';
import { OUT, IMG, browser as launch } from './shot.mjs';
import { execSync } from 'node:child_process';
import { readFile, mkdir, rm } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';

const REPO = join(import.meta.dirname, '../../');
const FR = join(OUT, 'frames');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const server = createServer(async (req, res) => {
  let p = normalize(join(REPO, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  if (p.endsWith('\\') || p.endsWith('/')) p = join(p, 'index.html');
  try { res.writeHead(200, { 'Content-Type': TYPES[extname(p)] || 'application/octet-stream' }).end(await readFile(p)); } catch { res.writeHead(404).end(); }
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${server.address().port}/web/`;
const browser = await launch();

// ---------- GIF frames: Juice -> Split pane -> scrub width (80 cols -> Full) -> Burn pulse -> Ocean colours -> Copy -> Juice ----------
// 1280 x 800 on the page's dark scheme with reduced motion (no stars or orbits, so the palette stays small), 10 fps.
const W = 1280, H = 800, FPS = 10;
const context = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, reducedMotion: 'reduce', colorScheme: 'dark' });
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(base).origin });
const pg = await context.newPage();
pg.on('dialog', (d) => d.dismiss());
await pg.goto(base);
await pg.evaluate(() => document.fonts.ready);
await pg.waitForSelector('[data-look]');
await pg.addStyleTag({ content: '#fc{position:fixed;left:0;top:0;z-index:99999;pointer-events:none;width:26px;height:26px}#fr{position:fixed;z-index:99998;pointer-events:none;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;border:3px solid #ff8a4c;opacity:0}' });
await pg.evaluate(() => {
  document.body.insertAdjacentHTML('beforeend', '<div id="fr"></div><svg id="fc" viewBox="0 0 26 26"><path d="M2 2 L2 21 L7 16.5 L10.5 24 L14 22.5 L10.5 15 L17 15 Z" fill="#fff" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/></svg>');
});
const look = (id) => `[data-look="${id}"]`;
// Brings the target into view (the page or Fine-tune scrolls) and returns its centre in the window.
const centre = async (sel) => { await pg.locator(sel).first().scrollIntoViewIfNeeded(); await pg.waitForTimeout(80); return pg.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, sel); };
await pg.mouse.click(...await centre(look('juice'))); await pg.waitForTimeout(250); // first frame = last frame (Juice chosen), so the loop is seamless
await pg.evaluate(() => scrollTo(0, 0));
await rm(FR, { recursive: true, force: true }); await mkdir(FR);
let f = 0, cur = [W / 2, 40];
const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const frame = async (ring = 0) => {
  await pg.evaluate(([x, y, r]) => {
    const c = document.getElementById('fc'); c.style.transform = `translate(${x - 2}px,${y - 2}px)`;
    const o = document.getElementById('fr'); o.style.left = x + 'px'; o.style.top = y + 'px'; o.style.opacity = r; o.style.transform = `scale(${1.6 - r * 0.6})`;
  }, [cur[0], cur[1], ring]);
  await pg.waitForTimeout(40);
  await pg.screenshot({ path: join(FR, `f${String(f++).padStart(3, '0')}.png`) });
};
const hold = async (s) => { for (let i = 0; i < Math.round(s * FPS); i++) await frame(); };
const move = async (to, s) => {
  const from = cur, n = Math.round(s * FPS);
  for (let i = 1; i <= n; i++) { const t = ease(i / n); cur = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t]; await frame(); }
};
// Refuses a click that would land outside the frame or on something else (a hidden target once made a silent GIF).
const click = async (sel) => {
  const to = await centre(sel); await move(to, 0.7);
  if (!await pg.evaluate(([x, y, s]) => !!document.elementFromPoint(x, y)?.closest(s), [cur[0], cur[1], sel])) throw new Error(`customizer: the click at ${cur.map(Math.round)} misses ${sel}`);
  await pg.mouse.click(cur[0], cur[1]); await pg.waitForTimeout(120); await frame(1); await frame(0.5); await hold(0.9); };

// Smoothly drags the terminal width scrubber to target column value (50..180) and holds so the narrow preview reads clearly.
const scrubTo = async (cols, s = 0.8) => {
  await pg.evaluate(() => scrollTo(0, 0));
  await pg.locator('#wscrub').scrollIntoViewIfNeeded();
  await pg.waitForTimeout(80);
  const { xFrom, xTo, y } = await pg.evaluate((target) => {
    const el = document.getElementById('wscrub'), r = el.getBoundingClientRect();
    const min = Number(el.min), max = Number(el.max), curVal = Number(el.value);
    const pad = 8, span = r.width - pad * 2;
    return {
      xFrom: r.left + pad + span * ((curVal - min) / (max - min)),
      xTo: r.left + pad + span * ((target - min) / (max - min)),
      y: r.top + r.height / 2,
    };
  }, cols);
  await move([xFrom, y], 0.5);
  await pg.mouse.move(xFrom, y);
  await pg.mouse.down();
  const n = Math.round(s * FPS);
  for (let i = 1; i <= n; i++) {
    const t = ease(i / n);
    cur = [xFrom + (xTo - xFrom) * t, y];
    await pg.mouse.move(cur[0], cur[1]);
    await frame();
  }
  await pg.mouse.up();
  await pg.waitForTimeout(100);
  await hold(0.9);
};

await hold(0.5);
await click(look('split'));
await scrubTo(80, 0.8);
await scrubTo(180, 0.6);
await click(look('pulse'));
await click('[data-preset=ocean]');
await click('#copy');
await click(look('juice'));
await pg.evaluate(() => { scrollTo(0, 0); document.getElementById('tune')?.scrollTo(0, 0); });
await move([W / 2, 40], 0.4);
await hold(0.3);
console.log('frames', f, `${W}x${H}`, (f / FPS).toFixed(1) + 's');
await browser.close();
server.close();
// One palette for the whole GIF, so colours don't shimmer between frames.
execSync(`ffmpeg -v error -y -framerate ${FPS} -i "${join(FR, 'f%03d.png')}" -filter_complex "[0:v]split[a][b];[a]palettegen=stats_mode=full[p];[b][p]paletteuse=dither=sierra2_4a" -loop 0 "${join(IMG, 'customizer.gif')}"`);
console.log('customizer.gif written');
