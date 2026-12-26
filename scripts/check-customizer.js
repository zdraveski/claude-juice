// Browser checks for the web customizer: `node scripts/check-customizer.js`.
// Needs Playwright (npm i -g playwright), which juice itself never uses, so this is not part of `npm test`.
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join, extname, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanitize, applySet, encodeLink, parseLink, toCommand } from '../plugin/src/schema.js';

const root = normalize(fileURLToPath(new URL('..', import.meta.url)));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const VIOLET = 'rgb(167,139,250)'; // Fable's bar while fine, as the preview writes it

function playwright() {
  const roots = [root];
  try { roots.push(execSync('npm root -g', { encoding: 'utf8' }).trim()); } catch {}
  for (const r of roots) for (const name of ['playwright', 'playwright-core']) {
    try { return createRequire(join(r, 'x.js'))(name); } catch {}
  }
  return null;
}
const pw = playwright();
if (!pw) {
  console.error(`${process.env.CI_REQUIRE_PLAYWRIGHT ? 'Missing Playwright' : 'SKIPPED, NOT PASSED'}: these checks need Playwright. Install it with: npm i -g playwright`);
  process.exit(process.env.CI_REQUIRE_PLAYWRIGHT ? 1 : 2); // neither CI nor a release run may mistake a skip for a pass
}

// Serves only files inside this repo.
const server = createServer(async (req, res) => {
  let path = normalize(join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  if (!path.startsWith(root)) return res.writeHead(403).end();
  if (path.endsWith(sep)) path = join(path, 'index.html');
  try { res.writeHead(200, { 'Content-Type': TYPES[extname(path)] || 'application/octet-stream' }).end(await readFile(path)); } catch { res.writeHead(404).end(); }
});
let browser, url;
before(async () => {
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  url = `http://127.0.0.1:${server.address().port}/web/`;
  for (const channel of [undefined, 'msedge', 'chrome']) {
    try { browser = await pw.chromium.launch(channel ? { channel } : {}); break; } catch {}
  }
  assert.ok(browser, 'no browser found: run npx playwright install chromium');
});
after(async () => { await browser?.close(); server.close(); });
const contexts = []; // every page's context is closed after its test, so earlier pages stop animating and slowing the later ones
afterEach(async () => { await Promise.all(contexts.splice(0).map((c) => c.close().catch(() => {}))); });

// A fresh page with nothing remembered from earlier visits; collects page errors. at: a share link, opened as a
// new visit would open it. ctx: browser context options (colorScheme, reducedMotion); requests: every URL it asked for.
async function open(width = 1280, at = url, ctx = {}) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, ...ctx }); contexts.push(context);
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [], requests = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('request', (r) => requests.push(r.url()));
  await page.goto(at);
  return { page, errors, requests };
}
// WCAG 2 contrast of two #rrggbb colours.
const lum = (h) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const cmd = (page) => page.textContent('#cmd');

// ---- the customizer page, web/index.html ----
const NEXT_ORIGIN = () => new URL(url).origin;

test('loads with no errors, stays on its own origin, and bundled fonts load', async () => {
  const { page, errors, requests } = await open();
  await page.evaluate(() => document.fonts.ready);
  assert.ok(await page.evaluate(() => document.fonts.check('700 20px Syne') && document.fonts.check('16px "Instrument Sans"') && document.fonts.check('14px "JetBrains Mono"')));
  assert.equal(await page.evaluate(() => [...document.fonts].filter((f) => f.status === 'loaded').length), 3);
  assert.deepEqual(requests.filter((u) => !u.startsWith(NEXT_ORIGIN()) && !u.startsWith('data:')), []);
  assert.deepEqual(errors, []);
});

test('the content policy is exactly the spec string', async () => {
  const { page } = await open();
  assert.equal(await page.getAttribute('meta[http-equiv=Content-Security-Policy]', 'content'),
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data:; font-src 'self'; base-uri 'none'; form-action 'none'");
});

for (const scheme of ['dark', 'light']) {
  test(`every text pair and graphic meets its contrast bar (${scheme} page)`, async () => {
    const { page } = await open(1280, undefined, { colorScheme: scheme });
    const root = await page.evaluate(() => Object.fromEntries(['page', 'panel', 'panel2', 'ink', 'sub', 'mute', 'accent', 'accent-bg', 'border', 'live', 'termbg', 'cta-a', 'cta-b', 'cta-text', 'done-a', 'done-b', 'done-text']
      .map((k) => [k, getComputedStyle(document.documentElement).getPropertyValue(`--${k}`).trim()])));
    const t = { ...root, white: '#ffffff' };
    const text = [['ink', 'page'], ['ink', 'panel'], ['sub', 'panel'], ['sub', 'panel2'], ['mute', 'panel'], ['mute', 'panel2'], ['accent', 'panel'], ['accent', 'page'], ['accent', 'accent-bg'], ['ink', 'accent-bg'],
      ['cta-text', 'cta-a'], ['cta-text', 'cta-b'], ['done-text', 'done-a'], ['done-text', 'done-b']];
    for (const [f, b] of text) assert.ok(ratio(t[f], t[b]) >= 4.5, `${scheme}: ${f} on ${b} is ${ratio(t[f], t[b]).toFixed(2)}`);
    // Graphics: the selected ring and the live dot; in light also the unselected control border.
    const graphics = [['accent', 'panel'], ['live', 'panel'], ...(scheme === 'light' ? [['border', 'panel']] : [])];
    for (const [f, b] of graphics) assert.ok(ratio(t[f], t[b]) >= 3, `${scheme}: ${f} on ${b} is ${ratio(t[f], t[b]).toFixed(2)}`);
    // And the page really wears its tokens.
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), `rgb(${[1, 3, 5].map((i) => parseInt(t.page.slice(i, i + 2), 16)).join(', ')})`);
    // The hero's own tokens, for the dark terminal (its default) and the light one, on that terminal's colour.
    for (const [terminal, bg] of [['dark', t.termbg], ['light', t.white]]) {
      const h = await page.evaluate((light) => {
        const hero = document.getElementById('hero'); hero.classList.toggle('light', light);
        const c = getComputedStyle(hero);
        return Object.fromEntries(['ink', 'sub', 'hint', 'hero-em', 'live'].map((k) => [k, c.getPropertyValue(`--${k}`).trim()]));
      }, terminal === 'light');
      for (const k of ['ink', 'sub', 'hint', 'hero-em']) assert.ok(ratio(h[k], bg) >= 4.5, `${scheme} page, ${terminal} terminal: ${k} is ${ratio(h[k], bg).toFixed(2)}`);
      assert.ok(ratio(h.live, bg) >= 3, `${scheme} page, ${terminal} terminal: live dot is ${ratio(h.live, bg).toFixed(2)}`);
    }
  });

  test(`the pink appears only where the spec lists it (${scheme} page)`, async () => {
    const { page } = await open(1280, undefined, { colorScheme: scheme });
    const found = await page.evaluate(() => {
      const out = [];
      for (const el of document.querySelectorAll('*')) for (const pseudo of [null, '::before', '::after']) {
        const c = getComputedStyle(el, pseudo);
        if (/255, 79, 158/.test(c.backgroundImage) || /255, 79, 158/.test(c.boxShadow)) out.push(`${el.tagName.toLowerCase()}.${String(el.className.baseVal ?? el.className).split(' ')[0]}${pseudo || ''}`);
      }
      return out;
    });
    const allowed = (n) => ['i.', 'header.top::after', 'div.space', 'section.hero'].includes(n) || n.startsWith('button.copy');
    assert.deepEqual(found.filter((n) => !allowed(n)), []);
    assert.ok(found.includes('header.top::after'), 'the header line is there');
    assert.ok(found.includes('i.'), 'the brand mark is there');
  });

  test(`reduced motion stills the Orbits, the stars, the nebula, the live dot and the scroll (${scheme} page)`, async () => {
    const { page } = await open(1280, undefined, { reducedMotion: 'reduce', colorScheme: scheme });
    assert.equal(await page.evaluate(() => document.querySelector('.orbits').animationsPaused()), true);
    const names = await page.evaluate(() => {
      const n = (sel, pseudo) => { const el = document.querySelector(sel); return el ? getComputedStyle(el, pseudo).animationName : `missing ${sel}`; }; // a missing element fails the check
      return [n('.space', '::before'), n('.space', '::after'), n('.space', null), n('.hero .live', null), n('.copy', '::after')];
    });
    assert.deepEqual(names, ['none', 'none', 'none', 'none', 'none']);
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior), 'auto');
    const moving = await open(1280, undefined, { colorScheme: scheme });
    assert.equal(await moving.page.evaluate(() => document.querySelector('.orbits').animationsPaused()), false);
    assert.notEqual(await moving.page.evaluate(() => getComputedStyle(document.querySelector('.hero .live')).animationName), 'none');
  });
}

test('a click inside the dialog stays open, a click on the backdrop closes it, and a repeat copy is announced again', async () => {
  const { page } = await open();
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: NEXT_ORIGIN() });
  await page.click('#inst');
  const box = await page.locator('#install').boundingBox();
  await page.mouse.click(box.x + 10, box.y + 10);
  assert.equal(await page.evaluate(() => document.getElementById('install').open), true, 'a click in the padding keeps it open');
  await page.evaluate(() => { window.seen = []; new MutationObserver(() => window.seen.push(document.getElementById('dnote').textContent)).observe(document.getElementById('dnote'), { childList: true, characterData: true, subtree: true }); });
  await page.click('[data-copy=install1]');
  await page.waitForFunction(() => document.getElementById('dnote').textContent.startsWith('Copied'));
  await page.click('[data-copy=install1]');
  await page.waitForFunction(() => window.seen.filter((x) => x.startsWith('Copied')).length >= 2);
  assert.ok(await page.evaluate(() => window.seen.includes('')), 'the note is cleared between the two, so it is read again');
  await page.mouse.click(5, 5);
  assert.equal(await page.evaluate(() => document.getElementById('install').open), false, 'a click on the backdrop closes it');
});

test('Install opens a dialog of four Claude commands, each Copy puts its own command on the clipboard, Esc gives focus back', async () => {
  const { page } = await open();
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: NEXT_ORIGIN() });
  await page.getByRole('button', { name: 'First time? Install juice' }).click();
  assert.equal(await page.evaluate(() => document.getElementById('install').open), true);
  assert.equal(await page.locator('#install #inst-claude [data-copy]').count(), 4);
  const names = await page.$$eval('#install #inst-claude [data-copy]', (bs) => bs.map((b) => b.getAttribute('aria-label')));
  assert.ok(names.every((n) => /^Copy /.test(n || '')), String(names));
  assert.equal(new Set(names).size, 4, 'no two alike');
  for (const id of ['install1', 'install2', 'install3', 'install4']) {
    await page.click(`[data-copy=${id}]`);
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), await page.textContent(`#${id}`), id);
  }
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.getElementById('install').open), false);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'inst');
});

test('the hero reads like the status line: used %, countdowns, violet Fable', async () => {
  const { page } = await open();
  assert.match(await page.textContent('#hterm'), /Session.*47%.*resets in 2h 10m/);
  assert.ok((await page.innerHTML('#hterm')).includes(VIOLET));
});

test('the keyboard reaches the hero and sees its focus ring; its name is the spoken words', async () => {
  const { page } = await open(390);
  let id = '';
  for (let i = 0; i < 12 && id !== 'hterm'; i++) { await page.keyboard.press('Tab'); id = await page.evaluate(() => document.activeElement.id); }
  assert.equal(id, 'hterm');
  assert.notEqual(await page.evaluate(() => getComputedStyle(document.getElementById('hterm')).outlineStyle), 'none');
  const name = await page.getAttribute('#hterm', 'aria-label');
  assert.match(name, /Session.*47%.*resets in 2h 10m/);
  assert.doesNotMatch(name, /[─-▟]/);
});

// ---- the rebuilt page, step 3: the look list ----
const checked = (page) => page.evaluate(() => document.querySelector('.look[aria-checked=true]')?.dataset.look);
const focused = (page) => page.evaluate(() => document.activeElement.dataset.look);

test('the looks are one radio group with one Tab stop; arrows, Home and End choose and keep focus', async () => {
  const { page, errors } = await open();
  assert.equal(await page.locator('[role=radiogroup][aria-label=Looks]').count(), 1);
  assert.equal(await page.locator('.look[role=radio]').count(), 18);
  assert.equal(await page.locator('.look[tabindex="0"]').count(), 1);
  assert.equal(await checked(page), 'juice');
  await page.focus('[data-look=juice]');
  await page.keyboard.press('ArrowDown');
  assert.deepEqual([await checked(page), await focused(page)], ['basics', 'basics'], 'ArrowDown chooses the next row and focus follows the redraw');
  await page.keyboard.press('End');
  const last = await page.$$eval('.look', (rs) => rs.at(-1).dataset.look);
  assert.deepEqual([await checked(page), await focused(page)], [last, last]);
  await page.keyboard.press('Home');
  assert.deepEqual([await checked(page), await focused(page)], ['juice', 'juice']);
  assert.equal(await page.locator('.look[tabindex="0"]').count(), 1, 'still one Tab stop');
  await page.keyboard.press('Tab');
  assert.equal(await focused(page), undefined, 'Tab leaves the group');
  assert.deepEqual(errors, []);
});

test('a chip filters the rows and All brings back 18; a chosen row that is filtered out stays chosen and the pick strip shows it', async () => {
  const { page } = await open();
  await page.click('[data-chip=detail]');
  assert.deepEqual((await page.$$eval('.look', (rs) => rs.map((r) => r.dataset.look))).sort(), ['costwatch', 'dev', 'everything']);
  assert.equal(await page.getAttribute('[data-chip=detail]', 'aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.chip), 'detail', 'focus stays on the chip after the redraw');
  await page.click('[data-chip=all]');
  assert.equal(await page.locator('.look').count(), 18);
  await page.click('[data-look=sand]');
  await page.click('[data-chip=detail]');
  assert.equal(await page.locator('.look[aria-checked=true]').count(), 0, 'Sand is not listed');
  assert.equal(await page.locator('.look[tabindex="0"]').count(), 1, 'the group still has a Tab stop');
  await page.setViewportSize({ width: 1280, height: 250 }); // short enough that the two rows scroll
  await page.evaluate(() => scrollTo(0, 600));
  await page.waitForFunction(() => !document.getElementById('chosen').hidden);
  assert.match(await page.textContent('#chosen'), /Your pick\s*Sand/);
  assert.match(await page.textContent('#hname'), /Sand/, 'the hero still shows Sand');
});

test('a row line scrolls sideways at 1100 and fades at the edge (Road trip: Everything is a panel and fits)', async () => {
  const { page } = await open(1100);
  const r = await page.$eval('[data-look=roadtrip] .term', (t) => ({ sw: t.scrollWidth, cw: t.clientWidth, ox: getComputedStyle(t).overflowX, mask: getComputedStyle(t).maskImage || getComputedStyle(t).webkitMaskImage }));
  assert.ok(r.sw > r.cw, `scrollWidth ${r.sw} is wider than ${r.cw}`);
  assert.equal(r.ox, 'auto');
  assert.match(r.mask, /linear-gradient/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'the page itself does not scroll sideways');
});

test('a row shows what clicking it gives (Sand, Road trip, Everything)', async () => {
  const { page } = await open();
  for (const id of ['sand', 'roadtrip', 'everything']) {
    const before = (await page.textContent(`[data-look=${id}] .term`)).trim();
    await page.click(`[data-look=${id}]`);
    assert.equal(await checked(page), id);
    assert.equal((await page.textContent('#hterm')).trim(), before, id);
    assert.equal((await page.textContent(`[data-look=${id}] .term`)).trim(), before, `${id} row is unchanged by choosing it`);
  }
  assert.equal(await page.textContent('#hname'), 'Everything');
});

test('the pick strip hides while the hero or the chosen row is in view and shows once both are scrolled away', async () => {
  const { page } = await open(1280);
  assert.equal(await page.evaluate(() => document.getElementById('chosen').hidden), true, 'at the top');
  assert.equal(await page.getAttribute('#chosen', 'aria-hidden'), 'true');
  await page.click('[data-look=pulse]');
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(150);
  assert.equal(await page.evaluate(() => document.getElementById('chosen').hidden), true, 'the chosen row is in view');
  await page.evaluate(() => {
    const heroBottom = document.getElementById('hero').getBoundingClientRect().bottom + scrollY;
    scrollTo(0, Math.round(heroBottom + 60));
  });
  await page.waitForFunction(() => !document.getElementById('chosen').hidden);
  assert.match(await page.textContent('#chosen'), /Your pick\s*Burn pulse/i);
  await page.click('[data-jump]');
  await page.waitForFunction(() => document.getElementById('chosen').hidden);
});

test('hovering a row changes nothing', async () => {
  const { page } = await open();
  const snap = () => page.evaluate(() => [document.getElementById('hterm').innerHTML, document.getElementById('hname').textContent, document.querySelector('.look[aria-checked=true]').dataset.look]);
  const before = await snap();
  await page.hover('[data-look=sand]');
  await page.hover('[data-look=roadtrip]');
  assert.deepEqual(await snap(), before);
  assert.equal(await page.locator('.look[aria-checked=true]').count(), 1);
});

test('a row is named by the look and described by its note, and its line is hidden', async () => {
  const { page } = await open();
  assert.equal(await page.getByRole('radio', { name: 'Sand', exact: true }).count(), 1);
  const note = await page.$eval('[data-look=sand]', (r) => document.getElementById(r.getAttribute('aria-describedby')).textContent);
  assert.ok(note.length > 10);
  assert.equal(await page.locator('[data-look=sand] .term').getAttribute('aria-hidden'), 'true');
  assert.equal(await page.getByRole('radio', { name: /Session|47%/ }).count(), 0, 'the drawn line is not read out');
});

test('Light terminal redraws every row and the hero on the light terminal colour; the hero words stay legible on both', async () => {
  const { page } = await open();
  for (const [term, bg] of [['dark', '#0e0e15'], ['light', '#ffffff']]) {
    await page.click(`[data-term=${term}]`);
    assert.equal(await page.getAttribute(`[data-term=${term}]`, 'aria-pressed'), 'true');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.term), term, 'focus stays on the toggle');
    const rows = await page.$$eval('.look .term', (ts) => ts.map((t) => getComputedStyle(t).backgroundColor));
    assert.equal(rows.length, 18);
    assert.deepEqual([...new Set(rows)], [term === 'light' ? 'rgb(255, 255, 255)' : 'rgb(14, 14, 21)']);
    assert.equal(await page.evaluate(() => document.getElementById('hero').classList.contains('light')), term === 'light');
    const words = await page.evaluate(() => ['.hh span:nth-child(2)', '.hh b', '.hh .hint'].map((q) => getComputedStyle(document.querySelector(`#hero ${q}`)).color));
    for (const c of words) {
      const hex = '#' + c.match(/\d+/g).slice(0, 3).map((n) => Number(n).toString(16).padStart(2, '0')).join('');
      assert.ok(ratio(hex, bg) >= 4.5, `${term} terminal: ${hex} on ${bg} is ${ratio(hex, bg).toFixed(2)}`);
    }
  }
  await page.click('[data-term=dark]');
  await page.click('[data-state=quiet]');
  assert.equal(await page.getAttribute('[data-state=quiet]', 'aria-pressed'), 'true');
  assert.match(await page.textContent('#hterm'), /Session.*\d+%/);
});

test('at 901, 1100 and 1300 wide the pinned bar is at most 98 px tall', async () => {
  for (const w of [901, 1100, 1300]) {
    const { page } = await open(w);
    const h = await page.$eval('#bar', (b) => b.getBoundingClientRect().height);
    assert.ok(h <= 98, `${w}: the bar is ${h}px`);
  }
});

test('no sideways page scroll at 320, 360 and 390', async () => {
  for (const w of [320, 360, 390]) {
    const { page } = await open(w);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, String(w));
  }
});

// ---- the rebuilt page, step 4: where it starts (the Yours row, the address, saved settings, a damaged link) ----
const DEFAULTS = sanitize({}, { allowBadges: false }).settings;
const settingsOf = (pairs) => applySet(DEFAULTS, pairs).settings;
const hashOf = (s) => `#c=${encodeLink(s)}`;
const nextUrl = (hash = '') => url + hash;
const YOURS_LINK = hashOf(settingsOf(['look=sand', 'cost=off']));
const firstRow = (page) => page.evaluate(() => document.querySelector('.look')?.dataset.look);
const rowCount = (page, id) => page.locator(`.look[data-look="${id}"]`).count();
const hashChanged = (page, from) => page.waitForFunction((h) => location.hash !== h, from);

test('a link that came in is the first row, chosen, named "Your status line now"', async () => {
  const { page, errors } = await open(1280, nextUrl(YOURS_LINK));
  assert.equal(await firstRow(page), 'yours');
  assert.equal(await checked(page), 'yours');
  assert.equal(await page.textContent('#n-yours'), 'Your status line now');
  assert.match(await page.textContent('#hero'), /Your status line.*Your status line now/);
  assert.equal(await page.textContent('#hchg'), '', 'a link that came in is not changed');
  assert.deepEqual(errors, []);
});

test('a reload keeps one Yours row, still chosen; after choosing Spotlight both stay', async () => {
  const { page } = await open(1280, nextUrl(YOURS_LINK));
  await page.reload();
  assert.equal(await rowCount(page, 'yours'), 1);
  assert.equal(await checked(page), 'yours');
  const before = await page.evaluate(() => location.hash);
  await page.click('.look[data-look=spotlight]');
  await hashChanged(page, before);
  await page.reload();
  assert.equal(await rowCount(page, 'yours'), 1, 'the Yours row is still there');
  assert.equal(await checked(page), 'spotlight');
  assert.match(await page.textContent('#hchg'), /^$/, 'Spotlight on top of the link is its own row, not changed');
});

test('with no link and nothing saved there is no Yours row; Juice is chosen and not changed', async () => {
  const { page } = await open();
  assert.equal(await rowCount(page, 'yours'), 0);
  assert.equal(await checked(page), 'juice');
  assert.equal(await page.textContent('#hchg'), '');
  assert.equal(await page.locator('#linknote').isVisible(), false);
});

const saveBeforeLoad = (page, s) => page.addInitScript((t) => { if (!localStorage.getItem('juice-settings')) localStorage.setItem('juice-settings', t); }, JSON.stringify(s));
async function openSaved(s, at = nextUrl(), width = 1280) {
  const page = await (async (c) => (contexts.push(c), c))(await browser.newContext({ viewport: { width, height: 900 } })).then((c) => c.newPage());
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await saveBeforeLoad(page, s);
  await page.goto(at);
  return { page, errors };
}

test('saved settings come back with no Yours row, and the look they match is chosen', async () => {
  const { page, errors } = await openSaved(settingsOf(['look=sand']));
  assert.equal(await rowCount(page, 'yours'), 0);
  assert.equal(await checked(page), 'sand');
  assert.equal(await page.textContent('#hchg'), '');
  assert.deepEqual(errors, []);
});

test('a damaged link says so, loads the saved settings and has no Yours row', async () => {
  const { page } = await openSaved(settingsOf(['look=sand']), nextUrl('#c=garbage'));
  assert.equal(await page.locator('#linknote').isVisible(), true);
  assert.match(await page.textContent('#linknote'), /damaged/);
  assert.equal(await rowCount(page, 'yours'), 0);
  assert.equal(await checked(page), 'sand');
  const plain = await open(1280, nextUrl());
  assert.equal(await plain.page.locator('#linknote').isVisible(), false, 'no notice without a damaged link');
});

test('a new link pasted into the address becomes a Yours row', async () => {
  const { page } = await open();
  assert.equal(await rowCount(page, 'yours'), 0);
  await page.evaluate((h) => { location.hash = h; }, YOURS_LINK);
  await page.waitForSelector('.look[data-look=yours]');
  assert.equal(await firstRow(page), 'yours');
  assert.equal(await checked(page), 'yours');
});

test('with storage blocked the page loads with no errors and a link shows as the Yours row', async () => {
  const page = await (async (c) => (contexts.push(c), c))(await browser.newContext({ viewport: { width: 1280, height: 900 } })).then((c) => c.newPage());
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.addInitScript(() => { for (const k of ['getItem', 'setItem']) Storage.prototype[k] = () => { throw new Error('blocked'); }; });
  await page.goto(nextUrl(YOURS_LINK));
  assert.equal(await firstRow(page), 'yours');
  await page.reload();
  assert.equal(await checked(page), 'yours', 'a reload counts as a link that came in');
  assert.deepEqual(errors, []);
});

test('the address holds the settings after a link comes in (old #10, first half), and an old link still opens', async () => {
  const link = settingsOf(['look=sand', 'cost=off']);
  const { page } = await open(1280, nextUrl(hashOf(link)));
  assert.equal(await page.evaluate(() => location.hash), hashOf(parseLink(hashOf(link))));
  const old = '#c=' + Buffer.from(JSON.stringify({ layout: 'fuse', cost: 'off' })).toString('base64url'); // 1.6.0 made links with layout fuse
  const o = await open(1280, nextUrl(old));
  assert.equal(await firstRow(o.page), 'yours');
  assert.deepEqual(o.errors, []);
});

// ---- the rebuilt page, step 5: the Fine-tune frame and Copy ----
const clip = (page) => page.evaluate(() => navigator.clipboard.readText());
const grant = (page) => page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: NEXT_ORIGIN() });
const COMMAND_KEYS = ['layout', 'show', 'order', 'cost', 'colors', 'ends', 'battery', 'marks', 'terminal', 'refills', 'motion', 'clock', 'resets', 'alerts'];
const copyLabel = (page) => page.textContent('#copy');

test('Copy command puts exactly the shown command on the clipboard, and says what it copies', async () => {
  const { page, errors } = await open();
  await grant(page);
  await page.getByRole('button', { name: 'Copy command' }).click();
  const shown = await page.textContent('#cmd');
  assert.match(shown, /^\/juice set /);
  assert.equal(await clip(page), shown);
  assert.match(await page.textContent('#cnote'), /^Copied\./);
  assert.equal(await page.getByRole('button', { name: /^Copy link/ }).count(), 1);
  assert.match(await page.getAttribute('[data-copy=link]', 'aria-label'), /link to these settings/i);
  assert.deepEqual(errors, []);
});

test('Copy link copies the address, and tapping it twice never lands on Reset', async () => {
  const { page } = await open();
  await grant(page);
  await page.click('.look[data-look=spotlight]');
  const box = await page.locator('[data-copy=link]').boundingBox();
  const at = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.click(...at);
  await page.waitForFunction(() => document.querySelector('[data-copy=link]').textContent.includes('Copied'));
  assert.equal(await clip(page), await page.evaluate(() => location.href));
  await page.mouse.click(...at); // the second tap, on the same spot
  assert.equal(await checked(page), 'spotlight', 'Reset was not hit');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.copy), 'link');
});

test('Copy command turns green and keeps its width while it says "✓ Copied", then goes back after 2.2 s', async () => {
  const { page } = await open();
  await grant(page);
  const w = (await page.locator('#copy').boundingBox()).width;
  await page.evaluate(() => { // when the label changes, by the page's own clock (this machine's clicks can be slow)
    window.when = {};
    new MutationObserver(() => {
      const text = document.getElementById('copy').textContent;
      if (text.includes('Copied') && !window.when.on) window.when.on = performance.now();
      if (text === 'Copy command' && window.when.on && !window.when.off) window.when.off = performance.now();
    }).observe(document.getElementById('copy'), { childList: true, characterData: true, subtree: true });
  });
  await page.click('#copy');
  await page.waitForFunction(() => document.getElementById('copy').textContent.includes('✓ Copied'));
  assert.ok(await page.evaluate(() => document.getElementById('copy').classList.contains('done')));
  assert.ok(Math.abs((await page.locator('#copy').boundingBox()).width - w) <= 1, 'the width does not change');
  await page.waitForFunction(() => window.when.off, null, { timeout: 4000 });
  const { on, off } = await page.evaluate(() => window.when);
  assert.ok(off - on >= 2100 && off - on <= 3000, `it went back after ${Math.round(off - on)} ms`);
  assert.equal(await page.evaluate(() => document.getElementById('copy').classList.contains('done')), false);
  assert.match(await page.textContent('#cnote'), /^Then paste/, 'the note goes back too');
});

test('when the clipboard is blocked, Copy opens Show command, selects it and says to press Ctrl+C, then the note returns', async () => {
  const { page } = await open();
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('blocked')) }, configurable: true });
    document.execCommand = () => false;
  });
  assert.equal(await page.evaluate(() => document.querySelector('.showcmd').open), false);
  await page.click('#copy');
  await page.waitForFunction(() => document.querySelector('.showcmd').open);
  assert.equal(await page.evaluate(() => getSelection().toString().trim()), await page.textContent('#cmd'));
  assert.match(await page.textContent('#cnote'), /Press Ctrl\+C/);
  assert.equal(await page.evaluate(() => document.getElementById('copy').classList.contains('done')), false, 'it never says Copied');
  await page.waitForTimeout(1500);
  assert.match(await page.textContent('#cnote'), /Press Ctrl\+C/, 'still there at 1.5 s');
  await page.waitForFunction(() => document.getElementById('cnote').textContent.startsWith('Then paste'), null, { timeout: 2500 });
});

test('Reset after choosing Spotlight gives Juice, not changed, and the default command', async () => {
  const { page } = await open();
  const first = await page.textContent('#cmd');
  assert.equal(first, toCommand(DEFAULTS, {}));
  await page.click('.look[data-look=spotlight]');
  assert.notEqual(await page.textContent('#cmd'), first);
  await page.click('[data-reset]');
  assert.equal(await checked(page), 'juice');
  assert.equal(await page.textContent('#hchg'), '');
  assert.equal(await page.textContent('#cmd'), first);
});

test('choosing Sand and then Juice gives battery=glossy again', async () => {
  const { page } = await open();
  await page.click('.look[data-look=sand]');
  assert.match(await page.textContent('#cmd'), /battery=sand/);
  await page.click('.look[data-look=juice]');
  assert.match(await page.textContent('#cmd'), /battery=glossy/);
});

test('Reset keeps the Yours row, still showing what came in, and choosing it again brings its settings back', async () => {
  const { page } = await open(1280, nextUrl(YOURS_LINK));
  const yours = await page.textContent('#cmd');
  await page.click('[data-reset]');
  assert.equal(await checked(page), 'juice');
  assert.equal(await rowCount(page, 'yours'), 1);
  assert.equal(await page.textContent('#cmd'), toCommand(DEFAULTS, {}));
  await page.click('.look[data-look=yours]');
  assert.equal(await page.textContent('#cmd'), yours);
  assert.equal(await page.textContent('#hchg'), '');
});

test('"Skip to Fine-tune and Copy" moves focus into the panel and leaves the command and history alone', async () => {
  const { page } = await open(1280, nextUrl(YOURS_LINK));
  const state = () => page.evaluate(() => [history.length, location.hash, document.getElementById('cmd').textContent]);
  const before = await state();
  assert.equal(await page.textContent('.skip'), 'Skip to Fine-tune and Copy');
  await page.evaluate(() => document.querySelector('.skip').click());
  assert.equal(await page.evaluate(() => document.activeElement.id), 'side');
  assert.deepEqual(await state(), before);
});

test('the command after opening a link gives back the link\'s settings for every command key (old #10, second half)', async () => {
  const link = settingsOf(['look=sand', 'cost=off', 'layout=panel']);
  const { page } = await open(1280, nextUrl(hashOf(link)));
  await grant(page);
  await page.click('#copy');
  const pairs = (await clip(page)).replace(/^\/juice set /, '').split(' ');
  const back = applySet(DEFAULTS, pairs).settings;
  for (const k of COMMAND_KEYS) assert.deepEqual(back[k], link[k], k);
});

test('the menu marks the clicked tab, and More only while More settings is open', async () => {
  const { page } = await open();
  const current = () => page.evaluate(() => [...document.querySelectorAll('#tnav [data-sec]')].filter((b) => b.getAttribute('aria-current') === 'true').map((b) => b.dataset.sec));
  assert.equal(await page.locator('#tnav [data-sec]').count(), 5);
  await page.click('#tnav [data-sec=layout]');
  assert.deepEqual(await current(), ['layout']);
  assert.equal(await page.evaluate(() => document.querySelector('.more').open), false);
  await page.click('#tnav [data-sec=more]');
  assert.equal(await page.evaluate(() => document.querySelector('.more').open), true);
  assert.deepEqual(await current(), ['more']);
  await page.click('.more summary');
  assert.equal(await page.evaluate(() => document.querySelector('.more').open), false);
  await page.waitForFunction(() => document.querySelector('#tnav [data-sec=more]').getAttribute('aria-current') === 'false'); // the toggle event comes a moment after the click
  assert.ok(!(await current()).includes('more'), 'More is not marked once closed');
});

test('focus stays on the control you used after a keyboard choice and after a menu tab; the live region speaks', async () => {
  const { page } = await open();
  await page.focus('.look[aria-checked=true]');
  await page.keyboard.press('ArrowDown');
  const key = await page.evaluate(() => document.activeElement.dataset.look);
  assert.ok(key && key !== 'juice');
  assert.equal(await checked(page), key);
  await page.waitForFunction(() => document.getElementById('live').textContent !== '');
  assert.equal(await page.textContent('#live'), await page.textContent(`#n-${key}`));
  await page.click('#tnav [data-sec=layout]');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.sec), 'layout');
  await page.click('[data-chip=simple]');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.chip), 'simple');
});

test('the header says Fine-tune optional and Starting from the chosen look', async () => {
  const { page } = await open();
  assert.match(await page.textContent('.sidehead h2'), /Fine-tune\s+optional/);
  assert.equal(await page.textContent('#from'), 'Starting from Juice');
  await page.click('.look[data-look=sand]');
  assert.equal(await page.textContent('#from'), 'Starting from Sand');
  assert.equal(await page.locator('[data-back]').count(), 0, 'nothing changed yet');
  const y = await open(1280, nextUrl(YOURS_LINK));
  assert.equal(await y.page.textContent('#from'), 'Starting from Your status line now');
});

// ---- the rebuilt page, step 6: What to show and Colours ----
import { PRESETS } from '../plugin/src/render/palette.js';
const openMore = (page) => page.click('.more summary');
const rgbOf = (hex) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(',')})`;

test('dragging a battery row reorders it, and so do the arrow buttons; the command follows (old #12)', async () => {
  const { page } = await open();
  const order = () => page.$$eval('[data-bat]', (rows) => rows.map((r) => r.dataset.bat));
  assert.deepEqual(await order(), ['memory', 'session', 'fable', 'week']);
  await page.dragAndDrop('[data-bat=week]', '[data-bat=memory]');
  assert.deepEqual(await order(), ['week', 'memory', 'session', 'fable']);
  assert.match(await cmd(page), /show=model,effort,week,memory,session,fable,budget /);
  await page.click('[data-move=session][data-dir="-1"]');
  assert.deepEqual(await order(), ['week', 'session', 'memory', 'fable']);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.move), 'session', 'focus stays on the arrow');
});

// Safari throws after 100 address changes in 10 s, and dragging a colour picker sends dozens a second.
test('dragging a colour picker changes the address at most 5 times a second, and the link still ends up right (old #27)', async () => {
  const { page } = await open();
  await page.click('[data-preset=custom]');
  const n = await page.evaluate(async () => {
    let calls = 0; const real = history.replaceState.bind(history);
    history.replaceState = (...a) => { calls++; return real(...a); };
    const inp = document.querySelector('[data-custom="0"]'), t0 = performance.now();
    for (let i = 0; i < 60; i++) {
      inp.value = `#${(16 + i * 3).toString(16)}8040`;
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 10));
    }
    await new Promise((r) => setTimeout(r, 400));
    return { calls, ms: performance.now() - t0, still: document.querySelector('[data-custom="0"]') === inp };
  });
  assert.ok(n.calls <= Math.ceil(n.ms / 200) + 1, JSON.stringify(n));
  assert.equal(n.still, true, 'the picker is never replaced while it is dragged');
  const want = await cmd(page), other = await open(1280, page.url());
  assert.equal(await cmd(other.page), want);
});

// Final review (1.4.1): "A little faint" was styled like "Hard to read".
test('a faint colour is marked softly, a hard-to-read one strongly, an easy one not at all (old #31)', async () => {
  const { page } = await open();
  await page.click('[data-preset=custom]');
  const mark = async (hex) => {
    await page.fill('[data-custom="0"]', hex);
    return page.evaluate(() => { const el = document.querySelector('[data-ratio="0"]'); return `${el.className} ${el.textContent.split(' (')[0]}`; });
  };
  assert.equal(await mark('#707070'), 'ratio faint A little faint');
  assert.equal(await mark('#404040'), 'ratio bad Hard to read here');
  assert.equal(await mark('#ffffff'), 'ratio Easy to read');
});

test('the Fable row reads as sentences, says it needs /juice set fable=on, and names no plan as the only one (old #32)', async () => {
  const { page } = await open();
  await openMore(page);
  const row = () => page.textContent('#d-fable');
  const tail = ' Shows only after you run /juice set fable=on in Claude Code.';
  assert.equal(await row(), `The separate weekly limit for Fable.${tail}`);
  await page.click('[data-pplan=pro]');
  assert.equal(await row(), `The separate weekly limit for Fable · The preview hides it on Pro.${tail}`);
  assert.doesNotMatch(await row(), /Only Max|Preview only/);
  await page.click('[data-pplan=payg]');
  assert.equal(await row(), 'The separate weekly limit for Fable · API keys have no Fable limit');
});

test('with nothing switched on the hero note says the status line would be empty (old #37)', async () => {
  const { page } = await open();
  for (const k of ['model', 'effort', 'budget', 'memory', 'session', 'week', 'fable']) {
    if ((await page.getAttribute(`[data-show=${k}]`, 'aria-pressed')) === 'true') await page.click(`[data-show=${k}]`);
  }
  assert.match(await page.textContent('#fitnote'), /Nothing is switched on, so the status line would be empty/);
});

test('choosing Sand lights its colour chip (old #38, colour half)', async () => {
  const { page } = await open();
  await page.click('.look[data-look=sand]');
  assert.equal(await page.getAttribute('[data-preset=bold]', 'aria-pressed'), 'true');
  assert.equal(await page.locator('.cols [aria-pressed=true]').count(), 1);
});

test('a click chooses a row; switching Session off marks it changed; Back to restores its command (old #4); the hero words follow (old #14)', async () => {
  const { page } = await open();
  await page.click('.look[data-look=sand]');
  assert.equal(await page.getAttribute('.look[data-look=sand]', 'aria-checked'), 'true');
  const before = await cmd(page);
  assert.match(await page.getAttribute('#hterm', 'aria-label'), /Session/);
  await page.click('[data-show=session]');
  assert.match(await page.textContent('.look[data-look=sand] em'), /changed/);
  assert.notEqual(await cmd(page), before);
  assert.doesNotMatch(await page.getAttribute('#hterm', 'aria-label'), /Session/);
  await page.click('[data-back]');
  assert.equal(await cmd(page), before);
  assert.match(await page.getAttribute('#hterm', 'aria-label'), /Session/);
});

test('the live region says "<name>, changed" once', async () => {
  const { page } = await open();
  await page.click('.look[data-look=sand]');
  await page.waitForFunction(() => document.getElementById('live').textContent === 'Sand');
  await page.click('[data-show=session]');
  await page.waitForFunction(() => document.getElementById('live').textContent === 'Sand, changed');
  await page.evaluate(() => { document.getElementById('live').textContent = ''; });
  await page.click('[data-show=week]');
  await page.waitForTimeout(300);
  assert.equal(await page.textContent('#live'), '', 'said once, not again for the next change');
});

test('on Pro the Fable pill is disabled and its description is the words that say why', async () => {
  const { page } = await open();
  await openMore(page);
  await page.click('[data-pplan=pro]');
  assert.equal(await page.isDisabled('[data-show=fable]'), true);
  const id = await page.getAttribute('[data-show=fable]', 'aria-describedby');
  assert.equal(await page.textContent(`#${id}`), 'The preview hides it on Pro');
  assert.equal(await page.isDisabled('[data-show=session]'), false);
});

test('focus stays on the chip, the pill and the tile you used', async () => {
  const { page } = await open();
  const on = () => page.evaluate(() => { const a = document.activeElement.dataset; return [a.preset, a.show, a.k && `${a.k}=${a.v}`].filter(Boolean).join(); });
  await page.click('[data-preset=bold]');
  assert.equal(await on(), 'bold');
  await page.click('[data-show=week]');
  assert.equal(await on(), 'week');
  await page.click('[data-k=layout][data-v=panel]');
  assert.equal(await on(), 'layout=panel');
});

// ---- the rebuilt page, step 7: Battery style, Layout and More settings ----
test('loads with no errors: 18 rows, 26 style tiles (6 + 20), 7 layout tiles, 14 colour sets plus your own (old #2)', async () => {
  const { page, errors } = await open();
  assert.equal(await page.locator('.look').count(), 18);
  assert.equal(await page.locator('[data-k=battery]').count(), 26);
  assert.equal(await page.locator('[data-k=layout]').count(), 7);
  assert.equal(await page.locator('[data-preset]').count(), 15);
  assert.equal(await page.locator('[data-bat]').count(), 4);
  assert.deepEqual(errors, []);
});

test('in Panel the battery note names Panel, and Switch to Status bar switches the layout and enables the tiles (old #5)', async () => {
  const { page } = await open();
  await page.click('[data-k=layout][data-v=panel]');
  assert.match(await page.textContent('#hint-battery'), /Panel keeps its own shapes/);
  assert.equal(await page.locator('[data-k=battery]:not([disabled])').count(), 0);
  await page.click('.warn button');
  assert.equal(await page.getAttribute('[data-k=layout][data-v=bar]', 'aria-pressed'), 'true');
  assert.equal(await page.locator('[data-k=battery]:not([disabled])').count(), 26);
  assert.doesNotMatch(await page.textContent('#hint-battery'), /keeps its own/);
});

test('the two style groups, Battery (6) and Shape (20), dim and point at the note outside Status bar, Two-row and Tightest first (old #6, #7)', async () => {
  const { page } = await open();
  const group = (label) => page.locator(`[role=group][aria-label="${label}"]:has([data-k=battery])`);
  assert.equal(await group('Battery').locator('button').count(), 6);
  assert.equal(await group('Shape').locator('button').count(), 20);
  const dimmed = () => page.locator('.grid.dim:has([data-k=battery])').count();
  assert.equal(await dimmed(), 0);
  await page.click('[data-k=layout][data-v=segments]');
  assert.equal(await dimmed(), 2);
  for (const label of ['Battery', 'Shape']) assert.equal(await group(label).getAttribute('aria-describedby'), 'hint-battery');
  assert.ok(await page.locator('#hint-battery').count());
  await page.click('[data-k=layout][data-v=focus]');
  assert.equal(await dimmed(), 0);
  assert.equal(await group('Shape').getAttribute('aria-describedby'), null);
});

test('picking Faces changes the hero and the command (old #8)', async () => {
  const { page } = await open();
  await openMore(page);
  assert.equal(await page.locator('[data-k=marks]').count(), 4);
  assert.equal(await page.textContent('[data-k=marks][data-v=classic]'), 'Classic (! and !!)');
  const before = await page.textContent('#hterm');
  await page.click('[data-k=marks][data-v=faces]');
  assert.notEqual(await page.textContent('#hterm'), before);
  assert.match(await page.textContent('#hterm'), /\(\S+\)/);
  assert.match(await cmd(page), / marks=faces/);
  await page.click('[data-k=layout][data-v=segments]');
  assert.match(await page.textContent('#hterm'), /\(\S+\)/, 'a layout with its own shapes still shows the face');
});

// Faces and shapes are drawn with signs the label would strip, which took the warning away from a screen reader.
test('a screen reader still hears the warning when the marks are faces or shapes (old #15)', async () => {
  const { page } = await open();
  await openMore(page);
  const name = () => page.getAttribute('#hterm', 'aria-label');
  await page.click('[data-pstate=trouble]');
  for (const marks of ['faces', 'shapes', 'spine']) {
    await page.click(`[data-k=marks][data-v=${marks}]`);
    assert.match(await name(), /!!/, `${marks}: a red battery is "!!"`);
  }
  await page.click('[data-pstate=busy]');
  await page.click('[data-k=marks][data-v=shapes]');
  assert.match(await name(), /! Weekly/, 'an amber battery is "!"');
  assert.doesNotMatch(await name(), /^!+ ?Opus/, "the model's own diamond is not a warning");
});

test('the Motion choice reaches the copied command, once the person makes it (old #33)', async () => {
  const { page } = await open();
  assert.doesNotMatch(await cmd(page), /motion=/);
  await openMore(page);
  await page.click('[data-k=motion][data-v=on]');
  assert.match(await cmd(page), / motion=on$/);
});

test('on an API key the Session pill stays put when clicked (old #38, plan half)', async () => {
  const { page } = await open();
  await openMore(page);
  await page.click('[data-pplan=payg]');
  const state = () => page.evaluate(() => [document.querySelector('[data-show=session]').getAttribute('aria-pressed'), document.getElementById('cmd').textContent]);
  const before = await state();
  await page.click('[data-show=session]', { force: true });
  assert.deepEqual(await state(), before);
});

test('More settings stays open and keeps its scroll across a change, and every row has a one-line hint', async () => {
  const { page } = await open();
  await openMore(page);
  const hints = await page.$$eval('.more .drow small', (els) => els.map((e) => e.textContent.trim()));
  assert.ok(hints.length >= 11 && hints.every(Boolean), String(hints.length));
  await page.evaluate(() => { const t = document.getElementById('tune'); t.scrollTop = t.scrollHeight; });
  await page.locator('[data-k=ends][data-v=plain]').scrollIntoViewIfNeeded();
  const top = () => page.evaluate(() => document.getElementById('tune').scrollTop);
  const before = await top();
  assert.ok(before > 0);
  await page.click('[data-k=ends][data-v=plain]');
  assert.equal(await page.evaluate(() => document.querySelector('.more').open), true);
  assert.ok(Math.abs((await top()) - before) <= 1, `${before} then ${await top()}`);
  assert.equal(await page.getAttribute('[data-k=ends][data-v=plain]', 'aria-pressed'), 'true');
});

test('Almost out draws the hero in the Almost empty colour, with neither top toggle pressed', async () => {
  const { page } = await open();
  const red = rgbOf(PRESETS.claude.dark[2]);
  await openMore(page);
  await page.click('[data-pstate=trouble]');
  assert.ok((await page.innerHTML('#hterm')).includes(red), red);
  assert.equal(await page.locator('#pv [data-state][aria-pressed=true]').count(), 0);
  assert.equal(await page.getAttribute('[data-pstate=trouble]', 'aria-pressed'), 'true');
});

test('Window width changes the hero and its note only; the rows are unchanged', async () => {
  const { page } = await open();
  await openMore(page);
  const rows = () => page.evaluate(() => [document.getElementById('looks').innerHTML, document.getElementById('b-show').textContent]);
  const [hero, note, kept] = [await page.innerHTML('#hterm'), await page.textContent('#fitnote'), await rows()];
  await page.click('[data-pwidth=small]');
  assert.notEqual(await page.innerHTML('#hterm'), hero);
  assert.notEqual(await page.textContent('#fitnote'), note);
  assert.deepEqual(await rows(), kept);
});

// ---- the rebuilt page, step 8: the phone sheet, pinned bars, taps, forced colours, reduced motion ----
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test('no sideways page scroll at 320, 360 and 390, with the sheet open and on a light terminal (old #13, #17)', async () => {
  for (const w of [320, 360, 390]) {
    const { page } = await open(w);
    await page.click('[data-term=light]');
    assert.equal(await noSideways(page), true, `${w} closed`);
    await page.click('#tunebtn');
    await openMore(page);
    assert.equal(await noSideways(page), true, `${w} sheet open`);
  }
});

test('on a phone every control is at least 44 px to tap, on the page and in the sheet (old #19)', async () => {
  const { page } = await open(390);
  const small = () => page.evaluate(() => [...document.querySelectorAll('button,select,input,summary')]
    .filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden')
    .map((e) => { const b = e.getBoundingClientRect(); return Math.min(b.height, b.width) < 43.5 ? `${e.className || e.tagName} ${Math.round(b.width)}x${Math.round(b.height)}` : ''; }).filter(Boolean));
  assert.deepEqual([...new Set(await small())], [], 'the page');
  await page.click('#tunebtn');
  await openMore(page);
  await page.click('.all summary');
  await page.click('[data-preset=custom]');
  await page.click('[data-k=layout][data-v=panel]'); // the Switch to Status bar button is a target too
  assert.deepEqual([...new Set(await small())], [], 'the sheet');
});

// Site review (1.4.1): in forced colours the chosen buttons lost their outline; focus and "chosen" were both a solid ring.
test('in forced colours every chosen control shows it, focus looks different, and the gradient button is plain (old #22, #24, #25)', async () => {
  const { page } = await open();
  await openMore(page);
  await page.emulateMedia({ forcedColors: 'active' });
  const plain = await page.evaluate(() => [...document.querySelectorAll('[aria-pressed=true],[aria-checked=true]')]
    .filter((e) => e.getClientRects().length && getComputedStyle(e).outlineStyle === 'none').map((e) => e.textContent.trim().slice(0, 24)));
  assert.deepEqual(plain, []);
  const style = (q) => page.evaluate((s) => { const c = getComputedStyle(document.querySelector(s)); return `${c.outlineStyle} ${c.outlineWidth}`; }, q);
  const chosen = '.seg button[aria-pressed=true]', other = '.seg button:not([aria-pressed=true])';
  const still = await style(chosen), solid = (await style(chosen)).split(' ')[0];
  await page.focus(chosen); await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab');
  assert.equal(await page.evaluate((q) => document.activeElement === document.querySelector(q), chosen), true);
  assert.notEqual(await style(chosen), still, 'focus on a chosen one differs');
  await page.focus(other); await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab');
  assert.notEqual((await style(other)).split(' ')[0], solid, 'focus on another one is not "chosen"');
  assert.equal(await page.$eval('.copy', (b) => getComputedStyle(b).backgroundImage), 'none', 'Copy is not a gradient');
});

test('the sheet shows a one-line preview that follows a change, and the rows fade at the edge (old #18)', async () => {
  const { page } = await open(390);
  await page.click('#tunebtn');
  assert.equal(await page.locator('#sterm').isVisible(), true);
  assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('sterm')).maskImage !== 'none'), true);
  const before = await page.textContent('#sterm');
  assert.equal(before.includes('\n'), false, 'one line');
  await page.click('[data-show=week]');
  assert.notEqual(await page.textContent('#sterm'), before);
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.look .term')).maskImage !== 'none'), true);
});

test('a 16 px gutter at 390; at 1440 x 700 Fine-tune scrolls inside itself and the foot stays in view (old #34)', async () => {
  const { page } = await open(390);
  assert.equal(await page.$eval('.main', (el) => getComputedStyle(el).paddingLeft), '16px');
  await page.setViewportSize({ width: 1440, height: 700 });
  const r = await page.evaluate(() => { const t = document.getElementById('tune'), f = document.querySelector('.foot').getBoundingClientRect(); return { scrolls: t.scrollHeight > t.clientHeight, top: f.top, bottom: f.bottom, h: innerHeight }; });
  assert.equal(r.scrolls, true);
  assert.ok(r.top >= 0 && r.bottom <= r.h + 1, JSON.stringify(r));
});

test('the sheet is a dialog: modal, the page behind inert, focus on the close button; Esc closes it and focus returns to Fine-tune', async () => {
  const { page } = await open(390);
  const state = () => page.evaluate(() => ({ role: document.getElementById('side').getAttribute('role'), modal: document.getElementById('side').getAttribute('aria-modal'), main: document.querySelector('.main').inert, top: document.querySelector('.top').inert, at: document.activeElement.id }));
  assert.deepEqual(await state(), { role: null, modal: null, main: false, top: false, at: '' });
  await page.click('#tunebtn');
  assert.deepEqual(await state(), { role: 'dialog', modal: 'true', main: true, top: true, at: 'sheet-close' });
  assert.equal(await page.getAttribute('#side', 'aria-labelledby'), 'tune-title');
  await page.keyboard.press('Escape');
  assert.deepEqual(await state(), { role: null, modal: null, main: false, top: false, at: 'tunebtn' });
  await page.click('#tunebtn');
  await page.setViewportSize({ width: 1280, height: 900 }); // across 900 px while open: nothing stays inert
  assert.deepEqual(await page.evaluate(() => [document.querySelector('.main').inert, document.querySelector('.top').inert, document.body.classList.contains('sheet')]), [false, false, false]);
});

test('the bar button reads Close while the sheet is open, and closes it', async () => {
  const { page } = await open(390);
  assert.equal(await page.textContent('#tunebtn'), 'Fine-tune');
  await page.click('#tunebtn');
  assert.equal(await page.textContent('#tunebtn'), 'Close');
  await page.click('#tunebtn');
  assert.equal(await page.textContent('#tunebtn'), 'Fine-tune');
  assert.equal(await page.evaluate(() => document.getElementById('side').classList.contains('open')), false);
});

test('tapping a look opens the sheet; choosing with an arrow key does not', async () => {
  const { page } = await open(390);
  const isOpen = () => page.evaluate(() => document.getElementById('side').classList.contains('open'));
  await page.focus('.look[aria-checked=true]');
  await page.keyboard.press('ArrowDown');
  assert.equal(await isOpen(), false);
  await page.click('.look[data-look=sand]');
  assert.equal(await isOpen(), true);
  await page.click('#sheet-close');
  assert.equal(await isOpen(), false);
  await page.click('#tunebtn'); await page.click('#scrim', { position: { x: 20, y: 20 } });
  assert.equal(await isOpen(), false, 'the dimmed page closes it');
});

test('under reduced motion a menu tap jumps at once instead of scrolling for 300 ms', async () => {
  const { page } = await open(1280, undefined, { reducedMotion: 'reduce' });
  const top = () => page.evaluate(() => document.getElementById('tune').scrollTop);
  await page.click('#tnav [data-sec=layout]');
  const now = await top();
  assert.ok(now > 100, `${now}`);
  await page.waitForTimeout(500);
  assert.equal(await top(), now);
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.copy'), '::after').display), 'none');
});

// ---- the release review of 1.8.0 ----
test('Home and End on the row that is already chosen change nothing, so a Fine-tune change stays', async () => {
  const { page } = await open();
  await page.click('[data-show=session]');
  const before = await cmd(page);
  await page.focus('[data-look=juice]');
  await page.keyboard.press('Home');
  assert.equal(await cmd(page), before, 'Home on the first, chosen row');
  assert.equal(await focused(page), 'juice');
  const last = await page.$$eval('.look', (rs) => rs.at(-1).dataset.look);
  await page.click(`.look[data-look=${last}]`);
  await page.click('[data-show=session]');
  const mid = await cmd(page);
  await page.focus(`[data-look=${last}]`);
  await page.keyboard.press('End');
  assert.equal(await cmd(page), mid, 'End on the last, chosen row');
});

test('after Reset and a reload the Yours row still gives back what came in', async () => {
  const { page } = await open(1280, nextUrl(YOURS_LINK));
  const yours = await cmd(page);
  assert.match(yours, /cost=off/);
  const was = await page.evaluate(() => location.hash);
  await page.click('[data-reset]');
  await hashChanged(page, was);
  await page.reload();
  assert.equal(await checked(page), 'juice');
  await page.click('.look[data-look=yours]');
  const after = await cmd(page);
  assert.equal(after, yours);
  assert.match(after, /cost=off/);
  assert.match(after, /battery=sand/);
});

test('on a phone the open sheet keeps only Copy pinned, so the controls have room (360 x 640)', async () => {
  const { page } = await open(360);
  await page.setViewportSize({ width: 360, height: 640 });
  await page.click('#tunebtn');
  const r = await page.evaluate(() => {
    const t = document.getElementById('tune'), c = document.getElementById('copy').getBoundingClientRect(), f = document.querySelector('.foot').getBoundingClientRect();
    return { scroll: t.clientHeight, copyTop: c.top, copyBottom: c.bottom, h: innerHeight, foot: f.height, tail: ['cnote', 'cmd'].every((id) => t.contains(document.getElementById(id))) && !!t.querySelector('[data-reset]') && !!t.querySelector('[data-copy=link]') };
  });
  assert.ok(r.scroll >= 300, `the scroll area is ${r.scroll} px`);
  assert.ok(r.copyTop >= 0 && r.copyBottom <= r.h, 'Copy is in view');
  assert.ok(r.foot <= 100, `the pinned foot is ${r.foot} px`);
  assert.equal(r.tail, true, 'the note, Show command, Copy link and Reset are at the end of the scroll area');
  await page.setViewportSize({ width: 1280, height: 900 });
  // The move back runs on the media query's change event, which can land after setViewportSize returns.
  await page.waitForFunction(() => document.querySelector('.foot').contains(document.getElementById('cnote')), null, { timeout: 3000 })
    .catch(() => assert.fail('back in the foot on a wide screen'));
});

test('after filtering, choosing a row leaves exactly one Tab stop', async () => {
  const { page } = await open();
  await page.click('[data-chip=detail]');
  await page.click('.look[data-look=costwatch]');
  assert.equal(await page.locator('.look[tabindex="0"]').count(), 1);
  assert.equal(await page.evaluate(() => document.querySelector('.look[tabindex="0"]').dataset.look), 'costwatch');
});

test('the Fine-tune sheet and the Install dialog are named by their title word alone', async () => {
  const { page } = await open(390);
  await page.click('#tunebtn');
  assert.equal(await page.getByRole('dialog', { name: 'Fine-tune', exact: true }).count(), 1);
  await page.click('#sheet-close');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.click('#inst');
  assert.equal(await page.getByRole('dialog', { name: 'First time? Install juice', exact: true }).count(), 1);
});

test('three Copy clicks in a row never change the button width', async () => {
  const { page } = await open();
  await grant(page);
  await page.click('#inst');
  for (const q of ['[data-copy=install1]', '#copy']) {
    if (q === '#copy') await page.click('#install-close');
    const w = (await page.locator(q).boundingBox()).width;
    for (let i = 0; i < 3; i++) {
      await page.click(q);
      await page.waitForFunction((s) => document.querySelector(s).textContent.includes('Copied'), q);
      const now = (await page.locator(q).boundingBox()).width;
      assert.ok(Math.abs(now - w) <= 1, `${q} click ${i + 1}: ${now} against ${w}`);
    }
  }
});

test('inline hex inputs sync live with custom colour pickers, flag invalid input, and revert on blur', async () => {
  const { page, errors } = await open();
  await page.click('[data-preset=custom]');
  await page.fill('[data-hex="3"]', '#9070db');
  assert.equal(await page.inputValue('[data-custom="3"]'), '#9070db');
  assert.match(await cmd(page), /#9070db/);
  await page.fill('[data-hex="3"]', '#zzzzzz');
  assert.equal(await page.getAttribute('[data-hex="3"]', 'aria-invalid'), 'true');
  await page.dispatchEvent('[data-hex="3"]', 'change');
  assert.equal(await page.inputValue('[data-hex="3"]'), '#9070db');
  assert.equal(await page.getAttribute('[data-hex="3"]', 'aria-invalid'), null);
  assert.deepEqual(errors, []);
});

test('terminal theme lock explains why the opposite top Preview toggle stays locked, and Gemini 4 Neon previews cleanly', async () => {
  const { page, errors } = await open();
  await openMore(page);
  await page.click('[data-k=terminal][data-v=light]');
  await page.click('[data-term=dark]');
  assert.match(await page.textContent('#fitnote'), /Preview stays light because Your terminal's theme is set to light/);
  await page.selectOption('#pmodel', 'Gemini 4 Neon');
  assert.match(await page.textContent('#hterm'), /Gemini 4 Neon/);
  assert.equal(await page.getAttribute('#install', 'closedby'), 'any');
  assert.deepEqual(errors, []);
});

test('rendered battery cells have real visible pixel width and colour preset labels do not clip', async () => {
  const { page, errors } = await open(1440);
  const cellBox = await page.evaluate(() => {
    const c = document.querySelector('#hterm .cell');
    if (!c) return null;
    const r = c.getBoundingClientRect();
    return { w: r.width, h: r.height };
  });
  assert.ok(cellBox && cellBox.w >= 4 && cellBox.h >= 10, `expected visible .cell box, got ${JSON.stringify(cellBox)}`);
  const clipped = await page.evaluate(() => [...document.querySelectorAll('.pill.col')]
    .filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent.trim()));
  assert.deepEqual(clipped, [], `clipped colour preset buttons: ${clipped.join(', ')}`);
  assert.deepEqual(errors, []);
});

// ---- 2.0 customizer additions ----
test('host switcher toggles Claude Code vs Antigravity CLI, honours ?host=antigravity, and toggles dual Copy mode', async () => {
  const { page, errors } = await open(1280, `${url}?host=antigravity`);
  assert.equal(await page.getAttribute('.top [data-host=antigravity]', 'aria-pressed'), 'true');
  assert.equal(await page.isDisabled('[data-show=fable]'), true);
  assert.equal(await page.textContent('[data-show=fable]'), 'N/A');
  assert.equal(await page.getAttribute('[data-show=fable]', 'aria-pressed'), 'false');
  assert.equal(await page.getAttribute('[data-bat=fable]', 'draggable'), 'false');
  assert.equal(await page.locator('[data-move=fable]:not([disabled])').count(), 0);
  assert.doesNotMatch(await page.textContent('#d-budget'), /Pick Gateway under Preview/);
  assert.match(await page.textContent('#hterm'), /Gemini 4 Neon/);
  await openMore(page);
  assert.equal(await page.isDisabled('[data-pplan=gateway]'), true);
  await page.click('[data-cmode=cli]');
  assert.match(await cmd(page), /^juice set /);
  await page.click('[data-cmode=skill]');
  assert.match(await cmd(page), /^\/juice set /);
  await page.click('.top [data-host=claude]');
  assert.equal(await page.isDisabled('[data-show=fable]'), false);
  await page.waitForFunction(() => location.search === '');
  assert.equal(await page.evaluate(() => location.pathname.endsWith('/web/')), true);
  assert.deepEqual(errors, []);
});

test('live width scrubber narrows the hero preview without changing the command', async () => {
  const { page, errors } = await open();
  const beforeCmd = await cmd(page);
  const beforeHero = await page.textContent('#hterm');
  await page.locator('#wscrub').fill('56');
  await page.locator('#wscrub').dispatchEvent('input');
  assert.equal(await page.textContent('#wval'), '56 cols');
  assert.equal(await cmd(page), beforeCmd);
  assert.notEqual(await page.textContent('#hterm'), beforeHero);
  assert.deepEqual(errors, []);
});

test('Command Import applies /juice set and #c= links on Enter, and rejects fable=on', async () => {
  const { page, errors } = await open();
  await page.click('.impbox summary');
  await page.fill('#imp-in', '/juice set look=dev clock=24h fable=on');
  await page.locator('#imp-in').press('Enter');
  assert.match(await cmd(page), /clock=24h/);
  assert.doesNotMatch(await cmd(page), /fable=/);
  assert.match(await page.textContent('#imp-msg'), /Loaded with note: Skipped fable\/badges/);
  assert.deepEqual(errors, []);
});

test('Reset offers Undo to restore previous settings, and self-hosted preview fonts load from same origin', async () => {
  const { page, errors, requests } = await open();
  await page.click('.look[data-look=pulse]');
  const pulseCmd = await cmd(page);
  await page.click('[data-reset]');
  assert.equal(await checked(page), 'juice');
  assert.equal(await page.locator('[data-undo]').isVisible(), true);
  await page.click('[data-undo]');
  assert.equal(await cmd(page), pulseCmd);
  await openMore(page);
  await page.selectOption('#pfont', 'fira');
  await page.evaluate(() => document.fonts.ready);
  assert.ok(await page.evaluate(() => document.fonts.check('14px "Fira Code"')));
  await page.click('[data-pplan=gateway]');
  assert.match(await page.textContent('#hterm'), /Budget/);
  assert.deepEqual(requests.filter((u) => !u.startsWith(NEXT_ORIGIN()) && !u.startsWith('data:')), []);
  assert.deepEqual(errors, []);
});

test('motion=on keeps reset countdowns intact in non-UTC timezones', async () => {
  for (const timezoneId of ['America/Los_Angeles', 'Asia/Tokyo']) {
    const { page, errors } = await open(1280, undefined, { timezoneId });
    await openMore(page);
    await page.click('[data-k=motion][data-v=on]');
    await page.waitForTimeout(1250);
    assert.match(await page.textContent('#hterm'), /Session.*47%.*resets in 2h 10m/, timezoneId);
    assert.deepEqual(errors, []);
  }
});

test('quoted colors and --host import cleanly and clear any stale damaged-link notice', async () => {
  const { page, errors } = await openSaved(settingsOf(['look=sand']), nextUrl('#c=garbage'));
  assert.equal(await page.locator('#linknote').isVisible(), true);
  await page.click('.impbox summary');
  await page.fill('#imp-in', 'juice --host=antigravity set colors="dark:#11aa22,#ddbb33,#ff4455,#88aaff/light:#006622,#885500,#aa1122,#334499" layout="stack"');
  await page.locator('#imp-in').press('Enter');
  assert.equal(await page.locator('#linknote').isVisible(), false, 'stale damaged-link notice clears on import');
  assert.match(await cmd(page), /layout=stack/);
  assert.match(await cmd(page), /#11aa22/);
  assert.deepEqual(errors, []);
});

test('Two-row tile renders 2 lines, Gateway/API key keep style and layout tiles non-empty, and truecolor=off updates preview', async () => {
  const { page, errors } = await open();
  assert.equal(await page.locator('[data-k=layout][data-v=stack] .t .ln').count(), 2);
  await openMore(page);
  for (const plan of ['gateway', 'payg']) {
    await page.click(`[data-pplan=${plan}]`);
    assert.match(await page.textContent('[data-k=battery][data-v=glossy] .t'), /Session/, `${plan} battery tile`);
    assert.match(await page.textContent('[data-k=layout][data-v=bar] .t'), /Session/, `${plan} layout tile`);
    assert.equal(await page.locator('[data-k=layout][data-v=stack] .t .ln').count(), 2, `${plan} Two-row tile`);
  }
  await page.click('[data-pplan=max]');
  const truecolorHtml = await page.innerHTML('#hterm');
  await page.click('[data-k=truecolor][data-v=off]');
  assert.notEqual(await page.innerHTML('#hterm'), truecolorHtml, '256 colours visibly updates preview');
  assert.deepEqual(errors, []);
});

test('custom hex inputs normalize in place and retain Tab focus without DOM teardown', async () => {
  const { page, errors } = await open();
  await page.click('[data-preset=custom]');
  await page.focus('[data-hex="0"]');
  await page.fill('[data-hex="0"]', 'AABBCC');
  await page.keyboard.press('Tab');
  assert.equal(await page.inputValue('[data-hex="0"]'), '#aabbcc');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.custom), '1', 'Tab advances cleanly to next picker without focus loss');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.hex), '1');
  assert.match(await cmd(page), /#aabbcc/);
  assert.deepEqual(errors, []);
});

test('mobile sheet & scrim stack above header, sticky chosen has zero overlap, chips stay wide, chevrons & single opacity & ligatures work', async () => {
  // Mobile z-index stacking context at 375x667 and 390x844
  for (const [width, height] of [[375, 667], [390, 844]]) {
    const { page, errors } = await open(width);
    await page.setViewportSize({ width, height });
    await page.click('#tunebtn');
    const topHit = await page.evaluate(() => {
      const el = document.elementFromPoint(20, 20);
      return el?.id || el?.closest('#side, #scrim, .top')?.id || el?.closest('.top')?.className;
    });
    assert.ok(topHit === 'scrim' || topHit === 'side', `${width}x${height}: expected scrim/side above .top, got ${topHit}`);
    await page.click('#sheet-close');
    // Sticky chosen flush under .top (zero overlap)
    await page.click('.look[data-look=pulse]');
    await page.evaluate(() => {
      const heroBottom = document.getElementById('hero').getBoundingClientRect().bottom + scrollY;
      scrollTo(0, Math.round(heroBottom + 60));
    });
    await page.waitForFunction(() => !document.getElementById('chosen').hidden);
    const gap = await page.evaluate(() => document.getElementById('chosen').getBoundingClientRect().top - document.querySelector('.top').getBoundingClientRect().bottom);
    assert.ok(gap >= -0.5, `${width}x${height}: sticky #chosen overlapped .top by ${gap}px`);
    assert.deepEqual(errors, []);
  }
  // Tablet 768x1024 sticky chosen zero overlap
  {
    const { page } = await open(768);
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.click('.look[data-look=pulse]');
    await page.evaluate(() => {
      const heroBottom = document.getElementById('hero').getBoundingClientRect().bottom + scrollY;
      scrollTo(0, Math.round(heroBottom + 60));
    });
    await page.waitForFunction(() => !document.getElementById('chosen').hidden);
    const gap = await page.evaluate(() => document.getElementById('chosen').getBoundingClientRect().top - document.querySelector('.top').getBoundingClientRect().bottom);
    assert.ok(gap >= -0.5, `768x1024: sticky #chosen overlapped .top by ${gap}px`);
  }
  // 901-1300px: chips are not crushed into a narrow sliver and bar <= 98px
  for (const w of [901, 1100, 1300]) {
    const { page } = await open(w);
    const m = await page.evaluate(() => {
      const bar = document.getElementById('bar').getBoundingClientRect();
      const chips = document.getElementById('chips').getBoundingClientRect();
      return { barH: bar.height, barW: bar.width, chipsW: chips.width };
    });
    assert.ok(m.barH <= 98, `${w}: bar height ${m.barH}`);
    assert.ok(m.chipsW >= m.barW - 2, `${w}: chips width ${m.chipsW} crushed vs bar ${m.barW}`);
  }
  // Chevrons, single opacity on disabled tiles, ligatures disabled, and concise More group names
  {
    const { page } = await open(1280);
    await page.click('[data-k=layout][data-v=panel]');
    const info = await page.evaluate(() => ({
      gridOp: Number(getComputedStyle(document.querySelector('.grid.dim')).opacity),
      tileOp: Number(getComputedStyle(document.querySelector('[data-k=battery]')).opacity),
      lig: getComputedStyle(document.getElementById('hterm')).fontVariantLigatures,
      chev: getComputedStyle(document.querySelector('.more summary'), '::before').content,
    }));
    assert.equal(info.gridOp, 1);
    assert.ok(info.tileOp >= 0.5 && info.tileOp <= 0.65, String(info.tileOp));
    assert.equal(info.lig, 'none');
    assert.notEqual(info.chev, 'none');
    await openMore(page);
    const moreNames = await page.evaluate(() => {
      const seg = document.querySelector('.more .seg[aria-labelledby="row-motion"]');
      return { lbl: document.getElementById(seg.getAttribute('aria-labelledby')).textContent, desc: seg.getAttribute('aria-describedby') };
    });
    assert.equal(moreNames.lbl, 'Motion');
    assert.equal(moreNames.desc, 'hint-motion');
  }
});

test('workbench width snaps, Stress test toggle, custom contrast Fix, Antigravity install commands, and 1440px alignment', async () => {
  const { page, errors } = await open(1440);
  await grant(page);

  // Single-row #bar at 1440px and exact #tnav alignment with #s-show.
  const layout = await page.evaluate(() => ({
    barH: document.getElementById('bar').getBoundingClientRect().height,
    tnavX: document.querySelector('#tnav button:nth-of-type(1)').getBoundingClientRect().x,
    showX: document.getElementById('s-show').getBoundingClientRect().x,
  }));
  assert.ok(layout.barH <= 68, `1440px #bar should stay one row (<=68px), got ${layout.barH}px`);
  assert.ok(Math.abs(layout.tnavX - layout.showX) <= 1, `#tnav x=${layout.tnavX} vs #s-show x=${layout.showX}`);

  // Width snap buttons update width without changing command.
  const beforeCmd = await cmd(page);
  await page.click('[data-wsnap="80"]');
  assert.equal(await page.textContent('#wval'), '80 cols');
  assert.equal(await page.getAttribute('[data-wsnap="80"]', 'aria-pressed'), 'true');
  assert.equal(await cmd(page), beforeCmd);
  await page.click('[data-wsnap="180"]');
  assert.equal(await page.textContent('#wval'), 'Full');

  // Stress test toggles critical red Almost out state and restores prior state.
  await page.click('#stress');
  assert.equal(await page.getAttribute('#stress', 'aria-pressed'), 'true');
  assert.ok((await page.innerHTML('#hterm')).includes(rgbOf(PRESETS.claude.dark[2])));
  assert.equal(await page.locator('#pv [data-state][aria-pressed=true]').count(), 0);
  await page.click('#stress');
  assert.equal(await page.getAttribute('#stress', 'aria-pressed'), 'false');
  assert.equal(await page.getAttribute('#pv [data-state=busy]', 'aria-pressed'), 'true');

  // Auto-fix contrast button appears on low-contrast custom colour and fixes to Easy to read.
  await page.click('[data-preset=custom]');
  await page.fill('[data-hex="0"]', '#353550');
  assert.equal(await page.locator('[data-fixc="0"]').isVisible(), true);
  await page.click('[data-fixc="0"]');
  assert.equal(await page.locator('[data-fixc="0"]').isVisible(), false);
  assert.match(await page.textContent('[data-ratio="0"]'), /^Easy to read/);

  // Antigravity Install dialog includes import, install, and setup copyable commands.
  await page.click('#inst');
  await page.click('#install [data-host=antigravity]');
  assert.equal(await page.locator('#install #inst-agy [data-copy]').count(), 3);
  await page.click('[data-copy=install-agy0]');
  assert.equal(await clip(page), 'agy plugin import claude');
  assert.deepEqual(errors, []);
});

test('Quota & Pace Simulator: live sliders, burst spike, alert sensitivity, and reset update hero and readout', async () => {
  const { page, errors } = await open(1440);
  // Simulator starts collapsed so initial workbench stays compact.
  assert.equal(await page.evaluate(() => document.getElementById('sim-box').open), false);
  await page.click('#sim-toggle');
  assert.equal(await page.evaluate(() => document.getElementById('sim-box').open), true);

  // Drag Session slider to 95% -> Live badge shows, hero renders 95% critical red, readout says Critical (!!).
  await page.locator('#sim-sess').fill('95');
  assert.equal(await page.locator('#sim-badge').isVisible(), true);
  assert.match(await page.textContent('#sim-sess-v'), /95%/);
  assert.match(await page.textContent('#sim-readout'), /Critical \(!!\)/);
  assert.ok((await page.innerHTML('#hterm')).includes(rgbOf(PRESETS.claude.dark[2])));

  // Drop Session to 35%, enable Burst spike -> readout reports burst +%/hr.
  await page.locator('#sim-sess').fill('35');
  await page.locator('#sim-sleft').fill('240');
  await page.click('#sim-burst');
  assert.equal(await page.getAttribute('#sim-burst', 'aria-pressed'), 'true');
  assert.match(await page.textContent('#sim-readout'), /burst \+/);

  // Switching alert sensitivity inside simulator updates the copied command.
  await page.click('#sim-box [data-k=alerts][data-v=early]');
  assert.match(await cmd(page), /\balerts=early\b/);

  // Reset clears simulated state and hides Live badge.
  await page.click('#sim-reset');
  assert.equal(await page.locator('#sim-badge').isVisible(), false);
  assert.deepEqual(errors, []);
});
