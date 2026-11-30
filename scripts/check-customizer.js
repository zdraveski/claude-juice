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
// new visit would open it (going there from an open page only changes the hash, and races the page's update).
async function open(width = 1280, at = url) {
  const context = await browser.newContext({ viewport: { width, height: 900 } }); contexts.push(context);
  const page = await context.newPage();
  page.setDefaultTimeout(5000); // a missing element fails in seconds, not Playwright's 30
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(at);
  return { page, errors };
}
// The rebuilt page (web/next.html). ctx: browser context options (colorScheme, reducedMotion); requests: every URL it asked for.
async function openNext(width = 1280, at = url.replace(/\/web\/$/, '/web/next.html'), ctx = {}) {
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
const lines = (page) => page.locator('#out .ln').count();

test('a screen reader hears each card by its name, not the whole preview drawn inside it', async () => {
  const { page } = await open();
  const name = await page.locator('[data-look=juice]').evaluate((b) => [...b.childNodes].filter((n) => !(n.getAttribute?.('aria-hidden') === 'true')).map((n) => n.textContent).join(' ').trim());
  assert.match(name, /^Juice /);
  assert.equal(await page.locator('.thumb:not([aria-hidden=true]), .chips:not([aria-hidden=true])').count(), 0);
});

test('loads with no errors: 15 looks, 6 layouts, 14 colour sets plus your own', async () => {
  const { page, errors } = await open();
  assert.equal(await page.locator('[data-look]').count(), 15);
  assert.equal(await page.locator('[data-layout]').count(), 6);
  assert.equal(await page.locator('[data-preset]').count(), 15);
  assert.deepEqual(errors, []);
});

test('the preview reads like the status line: used %, countdowns, violet Fable', async () => {
  const { page } = await open();
  assert.match(await page.textContent('#out'), /Session.*47%.*resets in 2h 10m/);
  assert.ok((await page.innerHTML('#out')).includes(VIOLET));
});

test('clicking a look applies and highlights it; changing anything clears the highlight', async () => {
  const { page } = await open();
  await page.click('[data-look=quiet]');
  assert.match(await cmd(page), /colors=calm .*refills=warnings/);
  assert.equal(await page.getAttribute('[data-look=quiet]', 'aria-pressed'), 'true');
  await page.click('[data-show=memory]');
  assert.equal(await page.locator('[data-look][aria-pressed=true]').count(), 0);
});

// In a layout with its own shapes, picking a style left the preview unchanged with no word why (1.1.0).
// When it shows is test/customizer-state.test.js's; here, that the page says it.
test('the battery style says which layouts show it when a picked style is hidden', async () => {
  const { page } = await open();
  const hint = () => page.textContent('[data-hint=battery]');
  assert.doesNotMatch(await hint(), /keeps its own shapes/);
  await page.click('[data-layout=segments]');
  await page.click('[data-key=battery][data-v=pie]');
  assert.match(await hint(), /Classic segments keeps its own shapes. Only Status bar and Tightest first draw these./);
});

// The groups dim in the layouts that draw their own shapes; the hint says why from the start, and the dimmed groups point at it.
test('in a layout that ignores the battery style, the hint says so before any style is picked, and the dimmed groups point at it', async () => {
  const { page } = await open();
  const hint = () => page.textContent('[data-hint=battery]');
  const groups = page.locator('.seg:has([data-key=battery])');
  assert.doesNotMatch(await hint(), /Only Status bar and Tightest first/, 'Status bar draws them: nothing to explain');
  assert.match(await hint(), /Classic is the old flat look/);
  for (const g of await groups.all()) assert.equal(await g.getAttribute('aria-describedby'), null);
  await page.click('[data-layout=panel]');
  assert.equal(await page.getAttribute('[data-key=battery][data-v=glossy]', 'aria-pressed'), 'true', 'still the default style');
  assert.match(await hint(), /Only Status bar and Tightest first draw these./);
  assert.doesNotMatch(await hint(), /Classic is the old flat look/);
  const id = await page.locator('[data-hint=battery]').getAttribute('id');
  assert.ok(id);
  assert.equal(await groups.count(), 2);
  for (const g of await groups.all()) assert.equal(await g.getAttribute('aria-describedby'), id);
  await page.click('[data-layout=focus]');
  for (const g of await groups.all()) assert.equal(await g.getAttribute('aria-describedby'), null);
  assert.doesNotMatch(await hint(), /Only Status bar/);
});

test('the battery row is two labelled groups, Battery (6) and Shape (16), and both dim outside Status bar and Tightest first', async () => {
  const { page } = await open();
  const group = (label) => page.locator(`[role=group][aria-label="${label}"]:has([data-key=battery])`);
  assert.equal(await group('Battery').locator('button').count(), 6);
  assert.equal(await group('Shape').locator('button').count(), 16);
  const dimmed = () => page.locator('.seg.dim:has([data-key=battery])').count();
  assert.equal(await dimmed(), 0);
  await page.click('[data-layout=segments]');
  assert.equal(await dimmed(), 2);
  await page.click('[data-layout=bar]');
  assert.equal(await dimmed(), 0);
});

test('the marks row: picking Faces changes the preview and the command', async () => {
  const { page } = await open();
  assert.equal(await page.locator('[data-key=marks]').count(), 4);
  assert.equal(await page.textContent('[data-key=marks][data-v=classic]'), 'Classic (! and !!)');
  assert.equal(await page.locator('.seg.dim:has([data-key=marks])').count(), 0, 'every layout draws marks, so the row never dims');
  const before = await page.textContent('#out');
  await page.click('[data-key=marks][data-v=faces]');
  assert.notEqual(await page.textContent('#out'), before);
  assert.match(await page.textContent('#out'), /\(\S+\)/);
  assert.match(await cmd(page), / marks=faces/);
  await page.click('[data-layout=segments]');
  assert.match(await page.textContent('#out'), /\(\S+\)/, 'a layout with its own shapes still shows the face');
  assert.equal(await page.locator('.seg.dim:has([data-key=marks])').count(), 0);
});

test('hovering a look previews it without choosing it', async () => {
  const { page } = await open();
  const before = await cmd(page);
  await page.hover('[data-look=everything]');
  assert.equal(await lines(page), 5);
  assert.match(await page.textContent('#fitnote'), /Previewing Everything/);
  await page.mouse.move(5, 5);
  await page.locator('#out .ln').nth(1).waitFor({ state: 'detached' });
  assert.equal(await cmd(page), before);
});

test('a share link brings the same settings back', async () => {
  const { page } = await open();
  // The page writes its address as it loads, then follows the settings at most 5 times a second (see the colour-picker
  // check): wait for the first write, so the change after the click is the click's, then copy the link once it lands.
  await page.waitForFunction(() => location.hash.startsWith('#c='));
  const start = page.url();
  await page.click('[data-look=nightowl]');
  await page.waitForFunction((s) => location.href !== s, start);
  const want = await cmd(page);
  const other = await open(1280, page.url());
  assert.equal(await cmd(other.page), want);
});

test('Copy buttons put exactly the shown text on the clipboard', async () => {
  const { page } = await open();
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(url).origin });
  const clip = () => page.evaluate(() => navigator.clipboard.readText());
  for (const id of ['install1', 'install2', 'install3', 'install4', 'cmd', 'stagecopy']) {
    await page.click(id === 'stagecopy' ? '#stagecopy' : `.c-apply [data-copy=${id}]`);
    assert.equal(await clip(), await page.textContent(id === 'stagecopy' ? '#cmd' : `#${id}`), id);
  }
  assert.match(await page.textContent('#toast'), /Copied/);
  await page.click('#link');
  assert.equal(await clip(), page.url());
});

test('dragging a battery row reorders it, and so do the arrow buttons', async () => {
  const { page } = await open();
  const order = () => page.$$eval('[data-bat]', (rows) => rows.map((r) => r.dataset.bat));
  // Where each one lands is test/customizer-state.test.js's; here, that dragging and the arrows reach it.
  assert.deepEqual(await order(), ['memory', 'session', 'fable', 'week']);
  await page.dragAndDrop('[data-bat=week]', '[data-bat=memory]');
  assert.deepEqual(await order(), ['week', 'memory', 'session', 'fable']);
  assert.match(await cmd(page), /show=model,effort,week,memory,session,fable,budget /);
  await page.click('[data-move=session][data-dir="-1"]');
  assert.deepEqual(await order(), ['week', 'session', 'memory', 'fable']);
});

test('light terminal, and no sideways scrolling on a phone', async () => {
  const { page } = await open(390);
  await page.click('#popts summary'); // on a phone the preview's own options fold away under the preview
  await page.click('[data-view=term] [data-v=light]');
  assert.ok(await page.locator('#win.light').count());
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  // "My terminal is light" wins over the preview's Dark, as it does in the real line.
  await page.click('[data-key=terminal][data-v=light]');
  assert.ok(await page.isDisabled('[data-view=term] [data-v=dark]'), 'the switch says it does nothing');
  assert.ok(await page.locator('#win.light').count(), 'still light: the real line would be');
  assert.equal(await page.getAttribute('[data-view=term] [data-v=light]', 'aria-pressed'), 'true');
});

test('a screen reader hears the live preview as words, and they follow every redraw', async () => {
  const { page } = await open();
  await page.click('#popts summary'); // the preview's options start folded away
  assert.equal(await page.getAttribute('#out', 'role'), 'img');
  const name = () => page.getAttribute('#out', 'aria-label');
  assert.match(await name(), /Memory 64%.*Session 47%.*resets in 2h 10m/);
  assert.doesNotMatch(await name(), /[▀▂▃▅▊■│◆]/u);
  const before = await name();
  await page.click('[data-view=state] [data-v=trouble]');
  assert.notEqual(await name(), before);
});

// Faces and shapes are drawn with signs the label would strip, which took the warning away from a screen reader.
test('a screen reader still hears the warning when the marks are faces or shapes', async () => {
  const { page } = await open();
  await page.click('#popts summary');
  const name = () => page.getAttribute('#out', 'aria-label');
  await page.click('[data-view=state] [data-v=trouble]');
  for (const marks of ['faces', 'shapes', 'spine']) {
    await page.click(`[data-key=marks][data-v=${marks}]`);
    assert.match(await name(), /!!/, `${marks}: a red battery is "!!"`);
  }
  await page.click('[data-view=state] [data-v=busy]');
  await page.click('[data-key=marks][data-v=shapes]');
  assert.match(await name(), /! Weekly/, 'an amber battery is "!"');
  assert.doesNotMatch(await name(), /^!+ ?Opus/, "the model's own diamond is not a warning");
  await page.click('[data-key=marks][data-v=faces]');
  assert.doesNotMatch(await name(), /^_^|_/, 'a fine face says nothing');
});

test('each Copy button says what it copies', async () => {
  const { page } = await open();
  const names = await page.$$eval('[data-copy]', (bs) => bs.map((b) => b.getAttribute('aria-label')));
  assert.equal(names.length, 6);
  assert.ok(names.every((n) => /^Copy /.test(n || '')), String(names));
  assert.equal(new Set(names).size, 6, 'no two alike');
});

test('no sideways scrolling at 320 px wide', async () => {
  const { page } = await open(320);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

// On a phone the preview sat 2,000 px above the looks, so tapping one showed nothing (1.4.0).
// Small (80 columns) still ran past a phone's edge and dropped the battery pictures, with no sign the line went on.
test('on a phone the preview starts at Wide, fades where the line goes on, and stays in view while you pick a look', async () => {
  const { page } = await open(390);
  assert.equal(await page.getAttribute('[data-view=width] [data-v=wide]', 'aria-pressed'), 'true');
  assert.equal(await page.textContent('#fitnote'), '', 'nothing dropped');
  const more = () => page.evaluate(() => document.getElementById('out').classList.contains('more'));
  assert.ok(await more(), 'fades at the right edge');
  await page.evaluate(() => { const o = document.getElementById('out'); o.scrollLeft = o.scrollWidth; });
  await page.waitForFunction(() => !document.getElementById('out').classList.contains('more'));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'only the line scrolls');
  await page.click('[data-look=nightowl]');
  const box = await page.locator('#out').boundingBox();
  assert.ok(box && box.y >= 0 && box.y + box.height <= 900, `the preview is at ${box?.y}px`);
  assert.match(await cmd(page), /look=nightowl|layout=/);
});

test('on a phone every control is at least 44 px to tap', async () => {
  const { page } = await open(390);
  await page.click('#popts summary');
  const small = await page.evaluate(() => [...document.querySelectorAll('button,select,input,summary')]
    .filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden')
    .map((e) => {
      const b = e.getBoundingClientRect();
      let h = b.height;
      if (e.classList.contains('sw')) { // a switch is drawn thinner than it taps: measure what a tap above and below it hits
        e.scrollIntoView({ block: 'center', behavior: 'instant' });
        const r = e.getBoundingClientRect(), x = r.left + r.width / 2, hit = (y) => document.elementFromPoint(x, y)?.closest('.sw') === e;
        let up = 0, down = 0;
        while (up < 30 && hit(r.top - up - 1)) up++;
        while (down < 30 && hit(r.bottom + down)) down++;
        h = r.height + up + down;
      }
      return Math.min(h, b.width) < 44 ? `${e.className || e.tagName} ${Math.round(b.width)}x${Math.round(h)}` : '';
    }).filter(Boolean));
  assert.deepEqual([...new Set(small)], []);
});

// Site review (1.4.1): the skip link moved focus by changing the address, and a new address re-reads the settings from it.
test('the skip link moves to the options and keeps every setting and the history', async () => {
  const { page } = await open();
  const r = await page.evaluate(async () => {
    document.querySelector('[data-look=nightowl]').click();
    document.querySelector('[data-layout=tank]').click(); // within 200 ms, so its address is still waiting to be written
    const before = document.querySelector('#cmd').textContent, h = history.length;
    document.querySelector('.skip').click();
    await new Promise((res) => setTimeout(res, 400));
    return { before, after: document.querySelector('#cmd').textContent, grew: history.length - h, focus: document.activeElement.id, hash: location.hash.slice(0, 3) };
  });
  assert.equal(r.after, r.before);
  assert.deepEqual([r.grew, r.focus, r.hash], [0, 'opts', '#c=']);
});

// Site review (1.4.1): on a phone "Copied" shortened the button and Reset slid under a second tap, wiping the settings.
test('tapping Copy link twice never lands on Reset', async () => {
  // Re-review: the toast's text wrapped the buttons onto a new row, so widths 400-690 and 1010-1100 and the bottom edge
  // still landed on Reset.
  for (const width of [360, 390, 430, 520, 600, 680, 1050]) for (const where of ['middle', 'end', 'bottom']) {
    const { page } = await open(width);
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(url).origin });
    await page.click('[data-look=nightowl]');
    const want = await cmd(page);
    await page.locator('#link').scrollIntoViewIfNeeded();
    const b = await page.locator('#link').boundingBox(), x = where === 'end' ? b.x + b.width - 6 : b.x + b.width / 2, y = where === 'bottom' ? b.y + b.height - 4 : b.y + b.height / 2;
    await page.mouse.click(x, y);
    await page.waitForTimeout(150);
    await page.mouse.click(x, y);
    assert.equal(await cmd(page), want, `${width} px, ${where}`);
    await page.context().close();
  }
});

// Site review (1.4.1): in forced colours the chosen Plan, Window, Terminal and Situation buttons lost their outline.
test('in forced colours every chosen button still shows it is chosen', async () => {
  const { page } = await open();
  await page.emulateMedia({ forcedColors: 'active' });
  const plain = await page.evaluate(() => [...document.querySelectorAll('[aria-pressed=true]')]
    .filter((e) => e.getClientRects().length && getComputedStyle(e).outlineStyle === 'none')
    .map((e) => e.textContent.trim().slice(0, 24)));
  assert.deepEqual(plain, []);
});

// Re-review (1.4.1): on a desktop the buttons have no box-sizing, so holding a width taken with the border and padding
// grew each Copy button by them, and again on every click.
test('a Copy button keeps its width while it says Copied, however often it is clicked', async () => {
  const { page } = await open(1280);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(url).origin });
  for (const sel of ['#link', '.c-apply [data-copy=cmd]', '#stagecopy']) {
    await page.locator(sel).scrollIntoViewIfNeeded();
    const before = (await page.locator(sel).boundingBox()).width, seen = [];
    for (let i = 0; i < 3; i++) { await page.click(sel); await page.waitForTimeout(100); seen.push((await page.locator(sel).boundingBox()).width); }
    assert.ok(seen.every((w) => Math.abs(w - before) < 1), `${sel}: ${before} then ${seen}`);
  }
});

// Re-review (1.4.1): in forced colours a chosen button's outline is its "chosen" mark, so focus has to look different.
test('in forced colours focus on a chosen button still shows', async () => {
  const { page } = await open();
  await page.click('#popts summary'); // the preview's options start folded away
  await page.emulateMedia({ forcedColors: 'active' });
  const sel = '.seg button[aria-pressed=true]';
  const ring = () => page.evaluate((s) => { const e = document.querySelector(s), c = getComputedStyle(e); return `${c.outlineStyle} ${c.outlineWidth} ${c.outlineOffset}`; }, sel);
  const still = await ring();
  await page.focus(sel); await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab');
  assert.equal(await page.evaluate((s) => document.activeElement === document.querySelector(s), sel), true);
  assert.notEqual(await ring(), still);
});

// Re-review (1.4.1): in forced colours focus and "chosen" were both a solid Highlight ring, so moving to Max while Pro
// was chosen showed two rings alike.
test('in forced colours a focused button that is not chosen does not look chosen', async () => {
  const { page } = await open();
  await page.click('#popts summary'); // the preview's options start folded away
  await page.emulateMedia({ forcedColors: 'active' });
  const style = (s) => page.evaluate((q) => getComputedStyle(document.querySelector(q)).outlineStyle, s);
  const chosen = await style('.seg button[aria-pressed=true]');
  const other = '.seg button:not([aria-pressed=true])';
  await page.focus(other); await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab');
  assert.equal(await page.evaluate((q) => document.activeElement === document.querySelector(q), other), true);
  assert.notEqual(await style(other), chosen);
});

// Site review (1.4.1): the preview scrolls, so the keyboard stops on it, and the fade at its end hid the focus ring.
test('the keyboard reaches the preview and sees its focus ring', async () => {
  const { page } = await open(390);
  let id = '';
  for (let i = 0; i < 40 && id !== 'out'; i++) { await page.keyboard.press('Tab'); id = await page.evaluate(() => document.activeElement.id); }
  assert.equal(id, 'out');
  const s = await page.evaluate(() => {
    const o = document.getElementById('out'), c = getComputedStyle(o);
    return { more: o.classList.contains('more'), mask: c.maskImage, ring: c.outlineStyle };
  });
  assert.deepEqual(s, { more: true, mask: 'none', ring: 'solid' });
});

// Safari throws after 100 address changes in 10 s, and dragging a colour picker sends dozens a second.
test('dragging a colour picker changes the address at most 5 times a second, and the link still ends up right', async () => {
  const { page } = await open();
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
    return { calls, ms: performance.now() - t0 };
  });
  assert.ok(n.calls <= Math.ceil(n.ms / 200) + 1, JSON.stringify(n));
  const want = await cmd(page), other = await open(1280, page.url());
  assert.equal(await cmd(other.page), want);
});

test('a Copy button says Copied on itself, then goes back', async () => {
  const { page } = await open();
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(url).origin });
  await page.click('[data-copy=install1]');
  await page.waitForFunction(() => document.querySelector('[data-copy=install1]').textContent === 'Copied', null, { timeout: 2000 });
  await page.waitForFunction(() => document.querySelector('[data-copy=install1]').textContent === 'Copy', null, { timeout: 3000 });
});

test('a Content-Security-Policy is set, and the page still works under it', async () => {
  const { page, errors } = await open();
  assert.match(await page.getAttribute('meta[http-equiv=Content-Security-Policy]', 'content'), /default-src 'none'/);
  await page.click('[data-look=quiet]');
  assert.match(await cmd(page), /colors=calm/);
  assert.deepEqual(errors, []);
});

test('the fake window title is easy to read in both terminals', async () => {
  const { page } = await open();
  await page.click('#popts summary'); // the preview's options start folded away
  const ratio = () => page.evaluate(() => {
    const lum = (c) => { const [r, g, b] = c.match(/\d+/g).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const el = document.getElementById('wintitle'), a = lum(getComputedStyle(el).color), b = lum(getComputedStyle(el.parentElement).backgroundColor);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });
  assert.ok(await ratio() >= 4.5, 'dark');
  await page.click('[data-view=term] [data-v=light]');
  assert.ok(await ratio() >= 4.5, 'light');
});

// Final review (1.4.1): "A little faint" was styled like "Hard to read".
test('a faint colour is marked softly, a hard-to-read one strongly, an easy one not at all', async () => {
  const { page } = await open();
  const mark = async (hex) => {
    await page.fill('[data-custom="0"]', hex);
    return page.evaluate(() => { const el = document.querySelector('[data-ratio="0"]'); return `${el.className} ${el.textContent.split(' (')[0]}`; });
  };
  // Which colour is which is test/customizer-state.test.js's; here, how each is marked.
  assert.equal(await mark('#707070'), 'ratio faint A little faint');
  assert.equal(await mark('#404040'), 'ratio bad Hard to read here');
  assert.equal(await mark('#ffffff'), 'ratio Easy to read');
});

// The switch does add fable to show=; what the page can't do is let juice read the login.
test('the Fable row reads as sentences, says it needs /juice set fable=on, and names no plan as the only one', async () => {
  const { page } = await open();
  await page.click('#popts summary'); // the preview's options start folded away
  const row = () => page.textContent('[data-bat=fable] .d');
  const tail = " Shows only after you run /juice set fable=on in Claude Code.";
  assert.equal(await row(), `The separate weekly limit for Fable.${tail}`);
  await page.click('[data-view=plan] [data-v=pro]');
  assert.equal(await row(), `The separate weekly limit for Fable · The preview hides it on Pro.${tail}`);
  assert.doesNotMatch(await row(), /Only Max|Preview only/);
  // Pro may have Fable, which the preview only hides; API keys have no Fable limit, so nothing to turn on.
  await page.click('[data-view=plan] [data-v=payg]');
  assert.equal(await row(), 'The separate weekly limit for Fable · API keys have no Fable limit');
});

test('the Motion choice reaches the copied command, once the person makes it', async () => {
  const { page } = await open();
  assert.doesNotMatch(await cmd(page), /motion=/, 'a page left at Still keeps the motion they set before');
  await page.waitForFunction(() => location.hash.startsWith('#c='));
  const first = await page.evaluate(() => location.hash);
  await page.click('[data-key=motion][data-v=on]');
  assert.match(await cmd(page), / motion=on$/);
  // A link pasted afterwards brings its own settings, but the person's choice to name motion stays.
  await page.waitForFunction((h) => location.hash !== h, first);
  await page.evaluate((h) => { location.hash = h; }, first);
  await page.waitForFunction(() => / motion=off$/.test(document.getElementById('cmd').textContent));
});

test('the control cards keep a side gutter, and a short window lets the preview scroll', async () => {
  const { page } = await open(1024);
  assert.ok(await page.$eval('#opts', (el) => parseFloat(getComputedStyle(el).paddingLeft)) > 0);
  await page.setViewportSize({ width: 844, height: 390 });
  assert.equal(await page.$eval('.stage', (el) => getComputedStyle(el).position), 'static');
  await page.setViewportSize({ width: 1280, height: 900 });
  assert.equal(await page.$eval('.stage', (el) => getComputedStyle(el).position), 'sticky');
});

test('Reset puts the preview and the command back to the default', async () => {
  const { page } = await open();
  await page.click('[data-key=terminal][data-v=light]');
  await page.click('[data-key=motion][data-v=on]');
  await page.click('#reset');
  assert.doesNotMatch(await cmd(page), /terminal=|motion=/);
  assert.equal(await page.$eval('#win', (el) => el.classList.contains('light')), false);
});

test('choosing another look afterwards undoes Sand, and only Sand', async () => {
  const { page } = await open();
  await page.click('[data-look=sand]');
  assert.match(await cmd(page), /battery=sand/);
  await page.click('[data-look=juice]');
  assert.doesNotMatch(await cmd(page), /battery=sand/);
  assert.equal(await page.getAttribute('[data-key=battery][data-v=glossy]', 'aria-pressed'), 'true');
});

test('with nothing switched on the page says the status line would be empty', async () => {
  const { page } = await open();
  for (const k of ['model', 'effort', 'budget', ...(await page.$$eval('[data-bat]', (r) => r.map((x) => x.dataset.bat)))]) {
    if ((await page.getAttribute(`[data-show=${k}]`, 'aria-checked')) === 'true') await page.click(`[data-show=${k}]`);
  }
  assert.match(await page.textContent('#fitnote'), /Nothing is switched on/);
});

test('a switch the plan does not offer stays put when clicked, and Sand lights up its colour card', async () => {
  const { page } = await open();
  await page.click('#popts summary');
  await page.click('[data-view=plan] [data-v=payg]');
  const state = () => page.evaluate(() => [document.querySelector('[data-show=fable]').getAttribute('aria-checked'), document.getElementById('cmd').textContent]);
  const before = await state();
  await page.click('[data-show=fable]', { force: true });
  assert.deepEqual(await state(), before);
  await page.click('[data-look=sand]');
  assert.equal(await page.getAttribute('[data-preset=bold]', 'aria-pressed'), 'true');
});

test('the sticky preview stays small: the options start folded away', async () => {
  const { page } = await open(1024);
  const h = await page.evaluate(() => document.querySelector('.stage').getBoundingClientRect().height);
  assert.ok(h < 330, `the sticky preview is ${h}px tall`);
});

// ---- the rebuilt page, web/next.html (step 2: shell, Install dialog, hero) ----
const NEXT_ORIGIN = () => new URL(url).origin;

test('next: loads with no errors, stays on its own origin, and both fonts load', async () => {
  const { page, errors, requests } = await openNext();
  await page.evaluate(() => document.fonts.ready);
  assert.ok(await page.evaluate(() => document.fonts.check('700 20px Syne') && document.fonts.check('16px "Instrument Sans"')));
  assert.equal(await page.evaluate(() => [...document.fonts].filter((f) => f.status === 'loaded').length), 2);
  assert.deepEqual(requests.filter((u) => !u.startsWith(NEXT_ORIGIN()) && !u.startsWith('data:')), []);
  assert.deepEqual(errors, []);
});

test('next: the content policy is exactly the spec string', async () => {
  const { page } = await openNext();
  assert.equal(await page.getAttribute('meta[http-equiv=Content-Security-Policy]', 'content'),
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data:; font-src 'self'; base-uri 'none'; form-action 'none'");
});

for (const scheme of ['dark', 'light']) {
  test(`next: every text pair and graphic meets its contrast bar (${scheme} page)`, async () => {
    const { page } = await openNext(1280, undefined, { colorScheme: scheme });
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

  test(`next: the pink appears only where the spec lists it (${scheme} page)`, async () => {
    const { page } = await openNext(1280, undefined, { colorScheme: scheme });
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

  test(`next: reduced motion stills the Orbits, the stars, the nebula, the live dot and the scroll (${scheme} page)`, async () => {
    const { page } = await openNext(1280, undefined, { reducedMotion: 'reduce', colorScheme: scheme });
    assert.equal(await page.evaluate(() => document.querySelector('.orbits').animationsPaused()), true);
    const names = await page.evaluate(() => {
      const n = (sel, pseudo) => { const el = document.querySelector(sel); return el ? getComputedStyle(el, pseudo).animationName : `missing ${sel}`; }; // a missing element fails the check
      return [n('.space', '::before'), n('.space', '::after'), n('.space', null), n('.hero .live', null), n('.copy', '::after')];
    });
    assert.deepEqual(names, ['none', 'none', 'none', 'none', 'none']);
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior), 'auto');
    const moving = await openNext(1280, undefined, { colorScheme: scheme });
    assert.equal(await moving.page.evaluate(() => document.querySelector('.orbits').animationsPaused()), false);
    assert.notEqual(await moving.page.evaluate(() => getComputedStyle(document.querySelector('.hero .live')).animationName), 'none');
  });
}

test('next: a click inside the dialog stays open, a click on the backdrop closes it, and a repeat copy is announced again', async () => {
  const { page } = await openNext();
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

test('next: Install opens a dialog of four commands, each Copy puts its own command on the clipboard, Esc gives focus back', async () => {
  const { page } = await openNext();
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: NEXT_ORIGIN() });
  await page.getByRole('button', { name: 'First time? Install juice' }).click();
  assert.equal(await page.evaluate(() => document.getElementById('install').open), true);
  assert.equal(await page.locator('#install [data-copy]').count(), 4);
  const names = await page.$$eval('#install [data-copy]', (bs) => bs.map((b) => b.getAttribute('aria-label')));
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

test('next: the hero reads like the status line: used %, countdowns, violet Fable', async () => {
  const { page } = await openNext();
  assert.match(await page.textContent('#hterm'), /Session.*47%.*resets in 2h 10m/);
  assert.ok((await page.innerHTML('#hterm')).includes(VIOLET));
});

test('next: the keyboard reaches the hero and sees its focus ring; its name is the spoken words', async () => {
  const { page } = await openNext(390);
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

test('next: the looks are one radio group with one Tab stop; arrows, Home and End choose and keep focus', async () => {
  const { page, errors } = await openNext();
  assert.equal(await page.locator('[role=radiogroup][aria-label=Looks]').count(), 1);
  assert.equal(await page.locator('.look[role=radio]').count(), 15);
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

test('next: a chip filters the rows and All brings back 15; a chosen row that is filtered out stays chosen and the pick strip shows it', async () => {
  const { page } = await openNext();
  await page.click('[data-chip=detail]');
  assert.deepEqual((await page.$$eval('.look', (rs) => rs.map((r) => r.dataset.look))).sort(), ['costwatch', 'everything']);
  assert.equal(await page.getAttribute('[data-chip=detail]', 'aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.chip), 'detail', 'focus stays on the chip after the redraw');
  await page.click('[data-chip=all]');
  assert.equal(await page.locator('.look').count(), 15);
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

test('next: a row line scrolls sideways at 1100 and fades at the edge (Road trip: Everything is a panel and fits)', async () => {
  const { page } = await openNext(1100);
  const r = await page.$eval('[data-look=roadtrip] .term', (t) => ({ sw: t.scrollWidth, cw: t.clientWidth, ox: getComputedStyle(t).overflowX, mask: getComputedStyle(t).maskImage || getComputedStyle(t).webkitMaskImage }));
  assert.ok(r.sw > r.cw, `scrollWidth ${r.sw} is wider than ${r.cw}`);
  assert.equal(r.ox, 'auto');
  assert.match(r.mask, /linear-gradient/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'the page itself does not scroll sideways');
});

test('next: a row shows what clicking it gives (Sand, Road trip, Everything)', async () => {
  const { page } = await openNext();
  for (const id of ['sand', 'roadtrip', 'everything']) {
    const before = (await page.textContent(`[data-look=${id}] .term`)).trim();
    await page.click(`[data-look=${id}]`);
    assert.equal(await checked(page), id);
    assert.equal((await page.textContent('#hterm')).trim(), before, id);
    assert.equal((await page.textContent(`[data-look=${id}] .term`)).trim(), before, `${id} row is unchanged by choosing it`);
  }
  assert.equal(await page.textContent('#hname'), 'Everything');
});

test('next: the pick strip hides while the hero or the chosen row is in view and shows once both are scrolled away', async () => {
  const { page } = await openNext(1280);
  assert.equal(await page.evaluate(() => document.getElementById('chosen').hidden), true, 'at the top');
  assert.equal(await page.getAttribute('#chosen', 'aria-hidden'), 'true');
  await page.click('[data-look=costwatch]');
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(150);
  assert.equal(await page.evaluate(() => document.getElementById('chosen').hidden), true, 'the chosen row is in view');
  await page.evaluate(() => scrollTo(0, 700));
  await page.waitForFunction(() => !document.getElementById('chosen').hidden);
  assert.match(await page.textContent('#chosen'), /Your pick\s*Cost watch/i);
  await page.click('[data-jump]');
  await page.waitForFunction(() => document.getElementById('chosen').hidden);
});

test('next: hovering a row changes nothing', async () => {
  const { page } = await openNext();
  const snap = () => page.evaluate(() => [document.getElementById('hterm').innerHTML, document.getElementById('hname').textContent, document.querySelector('.look[aria-checked=true]').dataset.look]);
  const before = await snap();
  await page.hover('[data-look=sand]');
  await page.hover('[data-look=roadtrip]');
  assert.deepEqual(await snap(), before);
  assert.equal(await page.locator('.look[aria-checked=true]').count(), 1);
});

test('next: a row is named by the look and described by its note, and its line is hidden', async () => {
  const { page } = await openNext();
  assert.equal(await page.getByRole('radio', { name: 'Sand', exact: true }).count(), 1);
  const note = await page.$eval('[data-look=sand]', (r) => document.getElementById(r.getAttribute('aria-describedby')).textContent);
  assert.ok(note.length > 10);
  assert.equal(await page.locator('[data-look=sand] .term').getAttribute('aria-hidden'), 'true');
  assert.equal(await page.getByRole('radio', { name: /Session|47%/ }).count(), 0, 'the drawn line is not read out');
});

test('next: Light terminal redraws every row and the hero on the light terminal colour; the hero words stay legible on both', async () => {
  const { page } = await openNext();
  for (const [term, bg] of [['dark', '#0e0e15'], ['light', '#ffffff']]) {
    await page.click(`[data-term=${term}]`);
    assert.equal(await page.getAttribute(`[data-term=${term}]`, 'aria-pressed'), 'true');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.term), term, 'focus stays on the toggle');
    const rows = await page.$$eval('.look .term', (ts) => ts.map((t) => getComputedStyle(t).backgroundColor));
    assert.equal(rows.length, 15);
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

test('next: at 901, 1100 and 1300 wide the pinned bar is at most 98 px tall', async () => {
  for (const w of [901, 1100, 1300]) {
    const { page } = await openNext(w);
    const h = await page.$eval('#bar', (b) => b.getBoundingClientRect().height);
    assert.ok(h <= 98, `${w}: the bar is ${h}px`);
  }
});

test('next: no sideways page scroll at 320, 360 and 390', async () => {
  for (const w of [320, 360, 390]) {
    const { page } = await openNext(w);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, String(w));
  }
});

// ---- the rebuilt page, step 4: where it starts (the Yours row, the address, saved settings, a damaged link) ----
const DEFAULTS = sanitize({}, { allowBadges: false }).settings;
const settingsOf = (pairs) => applySet(DEFAULTS, pairs).settings;
const hashOf = (s) => `#c=${encodeLink(s)}`;
const nextUrl = (hash = '') => url.replace(/\/web\/$/, '/web/next.html') + hash;
const YOURS_LINK = hashOf(settingsOf(['look=sand', 'cost=off']));
const firstRow = (page) => page.evaluate(() => document.querySelector('.look')?.dataset.look);
const rowCount = (page, id) => page.locator(`.look[data-look="${id}"]`).count();
const hashChanged = (page, from) => page.waitForFunction((h) => location.hash !== h, from);

test('next: a link that came in is the first row, chosen, named "Your status line now"', async () => {
  const { page, errors } = await openNext(1280, nextUrl(YOURS_LINK));
  assert.equal(await firstRow(page), 'yours');
  assert.equal(await checked(page), 'yours');
  assert.equal(await page.textContent('#n-yours'), 'Your status line now');
  assert.match(await page.textContent('#hero'), /Your status line.*Your status line now/);
  assert.equal(await page.textContent('#hchg'), '', 'a link that came in is not changed');
  assert.deepEqual(errors, []);
});

test('next: a reload keeps one Yours row, still chosen; after choosing Spotlight both stay', async () => {
  const { page } = await openNext(1280, nextUrl(YOURS_LINK));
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

test('next: with no link and nothing saved there is no Yours row; Juice is chosen and not changed', async () => {
  const { page } = await openNext();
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

test('next: saved settings come back with no Yours row, and the look they match is chosen', async () => {
  const { page, errors } = await openSaved(settingsOf(['look=sand']));
  assert.equal(await rowCount(page, 'yours'), 0);
  assert.equal(await checked(page), 'sand');
  assert.equal(await page.textContent('#hchg'), '');
  assert.deepEqual(errors, []);
});

test('next: a damaged link says so, loads the saved settings and has no Yours row', async () => {
  const { page } = await openSaved(settingsOf(['look=sand']), nextUrl('#c=garbage'));
  assert.equal(await page.locator('#linknote').isVisible(), true);
  assert.match(await page.textContent('#linknote'), /damaged/);
  assert.equal(await rowCount(page, 'yours'), 0);
  assert.equal(await checked(page), 'sand');
  const plain = await openNext(1280, nextUrl());
  assert.equal(await plain.page.locator('#linknote').isVisible(), false, 'no notice without a damaged link');
});

test('next: a new link pasted into the address becomes a Yours row', async () => {
  const { page } = await openNext();
  assert.equal(await rowCount(page, 'yours'), 0);
  await page.evaluate((h) => { location.hash = h; }, YOURS_LINK);
  await page.waitForSelector('.look[data-look=yours]');
  assert.equal(await firstRow(page), 'yours');
  assert.equal(await checked(page), 'yours');
});

test('next: with storage blocked the page loads with no errors and a link shows as the Yours row', async () => {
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

test('next: the address holds the settings after a link comes in (old #10, first half), and an old link still opens', async () => {
  const link = settingsOf(['look=sand', 'cost=off']);
  const { page } = await openNext(1280, nextUrl(hashOf(link)));
  assert.equal(await page.evaluate(() => location.hash), hashOf(parseLink(hashOf(link))));
  const old = '#c=' + Buffer.from(JSON.stringify({ layout: 'fuse', cost: 'off' })).toString('base64url'); // 1.6.0 made links with layout fuse
  const o = await openNext(1280, nextUrl(old));
  assert.equal(await firstRow(o.page), 'yours');
  assert.deepEqual(o.errors, []);
});

// ---- the rebuilt page, step 5: the Fine-tune frame and Copy ----
const clip = (page) => page.evaluate(() => navigator.clipboard.readText());
const grant = (page) => page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: NEXT_ORIGIN() });
const COMMAND_KEYS = ['layout', 'show', 'order', 'cost', 'colors', 'ends', 'battery', 'marks', 'terminal', 'refills', 'motion'];
const copyLabel = (page) => page.textContent('#copy');

test('next: Copy command puts exactly the shown command on the clipboard, and says what it copies', async () => {
  const { page, errors } = await openNext();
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

test('next: Copy link copies the address, and tapping it twice never lands on Reset', async () => {
  const { page } = await openNext();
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

test('next: Copy command turns green and keeps its width while it says "✓ Copied", then goes back after 2.2 s', async () => {
  const { page } = await openNext();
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

test('next: when the clipboard is blocked, Copy opens Show command, selects it and says to press Ctrl+C, then the note returns', async () => {
  const { page } = await openNext();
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

test('next: Reset after choosing Spotlight gives Juice, not changed, and the default command', async () => {
  const { page } = await openNext();
  const first = await page.textContent('#cmd');
  assert.equal(first, toCommand(DEFAULTS, {}));
  await page.click('.look[data-look=spotlight]');
  assert.notEqual(await page.textContent('#cmd'), first);
  await page.click('[data-reset]');
  assert.equal(await checked(page), 'juice');
  assert.equal(await page.textContent('#hchg'), '');
  assert.equal(await page.textContent('#cmd'), first);
});

test('next: choosing Sand and then Juice gives battery=glossy again', async () => {
  const { page } = await openNext();
  await page.click('.look[data-look=sand]');
  assert.match(await page.textContent('#cmd'), /battery=sand/);
  await page.click('.look[data-look=juice]');
  assert.match(await page.textContent('#cmd'), /battery=glossy/);
});

test('next: Reset keeps the Yours row, still showing what came in, and choosing it again brings its settings back', async () => {
  const { page } = await openNext(1280, nextUrl(YOURS_LINK));
  const yours = await page.textContent('#cmd');
  await page.click('[data-reset]');
  assert.equal(await checked(page), 'juice');
  assert.equal(await rowCount(page, 'yours'), 1);
  assert.equal(await page.textContent('#cmd'), toCommand(DEFAULTS, {}));
  await page.click('.look[data-look=yours]');
  assert.equal(await page.textContent('#cmd'), yours);
  assert.equal(await page.textContent('#hchg'), '');
});

test('next: "Skip to Fine-tune and Copy" moves focus into the panel and leaves the command and history alone', async () => {
  const { page } = await openNext(1280, nextUrl(YOURS_LINK));
  const state = () => page.evaluate(() => [history.length, location.hash, document.getElementById('cmd').textContent]);
  const before = await state();
  assert.equal(await page.textContent('.skip'), 'Skip to Fine-tune and Copy');
  await page.evaluate(() => document.querySelector('.skip').click());
  assert.equal(await page.evaluate(() => document.activeElement.id), 'side');
  assert.deepEqual(await state(), before);
});

test('next: the command after opening a link gives back the link\'s settings for every command key (old #10, second half)', async () => {
  const link = settingsOf(['look=sand', 'cost=off', 'layout=panel']);
  const { page } = await openNext(1280, nextUrl(hashOf(link)));
  await grant(page);
  await page.click('#copy');
  const pairs = (await clip(page)).replace(/^\/juice set /, '').split(' ');
  const back = applySet(DEFAULTS, pairs).settings;
  for (const k of COMMAND_KEYS) assert.deepEqual(back[k], link[k], k);
});

test('next: the menu marks the clicked tab, and More only while More settings is open', async () => {
  const { page } = await openNext();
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

test('next: focus stays on the control you used after a keyboard choice and after a menu tab; the live region speaks', async () => {
  const { page } = await openNext();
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

test('next: the header says Fine-tune optional and Starting from the chosen look', async () => {
  const { page } = await openNext();
  assert.match(await page.textContent('.sidehead h2'), /Fine-tune\s+optional/);
  assert.equal(await page.textContent('#from'), 'Starting from Juice');
  await page.click('.look[data-look=sand]');
  assert.equal(await page.textContent('#from'), 'Starting from Sand');
  assert.equal(await page.locator('[data-back]').count(), 0, 'nothing changed yet');
  const y = await openNext(1280, nextUrl(YOURS_LINK));
  assert.equal(await y.page.textContent('#from'), 'Starting from Your status line now');
});

// ---- the rebuilt page, step 6: What to show and Colours ----
import { PRESETS } from '../plugin/src/render/palette.js';
const openMore = (page) => page.click('.more summary');
const rgbOf = (hex) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(',')})`;

test('next: dragging a battery row reorders it, and so do the arrow buttons; the command follows (old #12)', async () => {
  const { page } = await openNext();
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
test('next: dragging a colour picker changes the address at most 5 times a second, and the link still ends up right (old #27)', async () => {
  const { page } = await openNext();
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
  const want = await cmd(page), other = await openNext(1280, page.url());
  assert.equal(await cmd(other.page), want);
});

// Final review (1.4.1): "A little faint" was styled like "Hard to read".
test('next: a faint colour is marked softly, a hard-to-read one strongly, an easy one not at all (old #31)', async () => {
  const { page } = await openNext();
  await page.click('[data-preset=custom]');
  const mark = async (hex) => {
    await page.fill('[data-custom="0"]', hex);
    return page.evaluate(() => { const el = document.querySelector('[data-ratio="0"]'); return `${el.className} ${el.textContent.split(' (')[0]}`; });
  };
  assert.equal(await mark('#707070'), 'ratio faint A little faint');
  assert.equal(await mark('#404040'), 'ratio bad Hard to read here');
  assert.equal(await mark('#ffffff'), 'ratio Easy to read');
});

test('next: the Fable row reads as sentences, says it needs /juice set fable=on, and names no plan as the only one (old #32)', async () => {
  const { page } = await openNext();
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

test('next: with nothing switched on the hero note says the status line would be empty (old #37)', async () => {
  const { page } = await openNext();
  for (const k of ['model', 'effort', 'budget', 'memory', 'session', 'week', 'fable']) {
    if ((await page.getAttribute(`[data-show=${k}]`, 'aria-pressed')) === 'true') await page.click(`[data-show=${k}]`);
  }
  assert.match(await page.textContent('#fitnote'), /Nothing is switched on, so the status line would be empty/);
});

test('next: choosing Sand lights its colour chip (old #38, colour half)', async () => {
  const { page } = await openNext();
  await page.click('.look[data-look=sand]');
  assert.equal(await page.getAttribute('[data-preset=bold]', 'aria-pressed'), 'true');
  assert.equal(await page.locator('.cols [aria-pressed=true]').count(), 1);
});

test('next: a click chooses a row; switching Session off marks it changed; Back to restores its command (old #4); the hero words follow (old #14)', async () => {
  const { page } = await openNext();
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

test('next: the live region says "<name>, changed" once', async () => {
  const { page } = await openNext();
  await page.click('.look[data-look=sand]');
  await page.waitForFunction(() => document.getElementById('live').textContent === 'Sand');
  await page.click('[data-show=session]');
  await page.waitForFunction(() => document.getElementById('live').textContent === 'Sand, changed');
  await page.evaluate(() => { document.getElementById('live').textContent = ''; });
  await page.click('[data-show=week]');
  await page.waitForTimeout(300);
  assert.equal(await page.textContent('#live'), '', 'said once, not again for the next change');
});

test('next: on Pro the Fable pill is disabled and its description is the words that say why', async () => {
  const { page } = await openNext();
  await openMore(page);
  await page.click('[data-pplan=pro]');
  assert.equal(await page.isDisabled('[data-show=fable]'), true);
  const id = await page.getAttribute('[data-show=fable]', 'aria-describedby');
  assert.equal(await page.textContent(`#${id}`), 'The preview hides it on Pro');
  assert.equal(await page.isDisabled('[data-show=session]'), false);
});

test('next: focus stays on the chip, the pill and the tile you used', async () => {
  const { page } = await openNext();
  const on = () => page.evaluate(() => { const a = document.activeElement.dataset; return [a.preset, a.show, a.k && `${a.k}=${a.v}`].filter(Boolean).join(); });
  await page.click('[data-preset=bold]');
  assert.equal(await on(), 'bold');
  await page.click('[data-show=week]');
  assert.equal(await on(), 'week');
  await page.click('[data-k=layout][data-v=panel]');
  assert.equal(await on(), 'layout=panel');
});

// ---- the rebuilt page, step 7: Battery style, Layout and More settings ----
test('next: loads with no errors: 15 rows, 22 style tiles (6 + 16), 6 layout tiles, 14 colour sets plus your own (old #2)', async () => {
  const { page, errors } = await openNext();
  assert.equal(await page.locator('.look').count(), 15);
  assert.equal(await page.locator('[data-k=battery]').count(), 22);
  assert.equal(await page.locator('[data-k=layout]').count(), 6);
  assert.equal(await page.locator('[data-preset]').count(), 15);
  assert.equal(await page.locator('[data-bat]').count(), 4);
  assert.deepEqual(errors, []);
});

test('next: in Panel the battery note names Panel, and Switch to Status bar switches the layout and enables the tiles (old #5)', async () => {
  const { page } = await openNext();
  await page.click('[data-k=layout][data-v=panel]');
  assert.match(await page.textContent('#hint-battery'), /Panel keeps its own shapes/);
  assert.equal(await page.locator('[data-k=battery]:not([disabled])').count(), 0);
  await page.click('.warn button');
  assert.equal(await page.getAttribute('[data-k=layout][data-v=bar]', 'aria-pressed'), 'true');
  assert.equal(await page.locator('[data-k=battery]:not([disabled])').count(), 22);
  assert.doesNotMatch(await page.textContent('#hint-battery'), /keeps its own/);
});

test('next: the two style groups, Battery (6) and Shape (16), dim and point at the note outside Status bar and Tightest first (old #6, #7)', async () => {
  const { page } = await openNext();
  const group = (label) => page.locator(`[role=group][aria-label="${label}"]:has([data-k=battery])`);
  assert.equal(await group('Battery').locator('button').count(), 6);
  assert.equal(await group('Shape').locator('button').count(), 16);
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

test('next: picking Faces changes the hero and the command (old #8)', async () => {
  const { page } = await openNext();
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
test('next: a screen reader still hears the warning when the marks are faces or shapes (old #15)', async () => {
  const { page } = await openNext();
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

test('next: the Motion choice reaches the copied command, once the person makes it (old #33)', async () => {
  const { page } = await openNext();
  assert.doesNotMatch(await cmd(page), /motion=/);
  await openMore(page);
  await page.click('[data-k=motion][data-v=on]');
  assert.match(await cmd(page), / motion=on$/);
});

test('next: on an API key the Session pill stays put when clicked (old #38, plan half)', async () => {
  const { page } = await openNext();
  await openMore(page);
  await page.click('[data-pplan=payg]');
  const state = () => page.evaluate(() => [document.querySelector('[data-show=session]').getAttribute('aria-pressed'), document.getElementById('cmd').textContent]);
  const before = await state();
  await page.click('[data-show=session]', { force: true });
  assert.deepEqual(await state(), before);
});

test('next: More settings stays open and keeps its scroll across a change, and every row has a one-line hint', async () => {
  const { page } = await openNext();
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

test('next: Almost out draws the hero in the Almost empty colour, with neither top toggle pressed', async () => {
  const { page } = await openNext();
  const red = rgbOf(PRESETS.claude.dark[2]);
  await openMore(page);
  await page.click('[data-pstate=trouble]');
  assert.ok((await page.innerHTML('#hterm')).includes(red), red);
  assert.equal(await page.locator('#pv [data-state][aria-pressed=true]').count(), 0);
  assert.equal(await page.getAttribute('[data-pstate=trouble]', 'aria-pressed'), 'true');
});

test('next: Window width changes the hero and its note only; the rows are unchanged', async () => {
  const { page } = await openNext();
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

test('next: no sideways page scroll at 320, 360 and 390, with the sheet open and on a light terminal (old #13, #17)', async () => {
  for (const w of [320, 360, 390]) {
    const { page } = await openNext(w);
    await page.click('[data-term=light]');
    assert.equal(await noSideways(page), true, `${w} closed`);
    await page.click('#tunebtn');
    await openMore(page);
    assert.equal(await noSideways(page), true, `${w} sheet open`);
  }
});

test('next: on a phone every control is at least 44 px to tap, on the page and in the sheet (old #19)', async () => {
  const { page } = await openNext(390);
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
test('next: in forced colours every chosen control shows it, focus looks different, and the gradient button is plain (old #22, #24, #25)', async () => {
  const { page } = await openNext();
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

test('next: the sheet shows a one-line preview that follows a change, and the rows fade at the edge (old #18)', async () => {
  const { page } = await openNext(390);
  await page.click('#tunebtn');
  assert.equal(await page.locator('#sterm').isVisible(), true);
  assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('sterm')).maskImage !== 'none'), true);
  const before = await page.textContent('#sterm');
  assert.equal(before.includes('\n'), false, 'one line');
  await page.click('[data-show=week]');
  assert.notEqual(await page.textContent('#sterm'), before);
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.look .term')).maskImage !== 'none'), true);
});

test('next: a 16 px gutter at 390; at 1440 x 700 Fine-tune scrolls inside itself and the foot stays in view (old #34)', async () => {
  const { page } = await openNext(390);
  assert.equal(await page.$eval('.main', (el) => getComputedStyle(el).paddingLeft), '16px');
  await page.setViewportSize({ width: 1440, height: 700 });
  const r = await page.evaluate(() => { const t = document.getElementById('tune'), f = document.querySelector('.foot').getBoundingClientRect(); return { scrolls: t.scrollHeight > t.clientHeight, top: f.top, bottom: f.bottom, h: innerHeight }; });
  assert.equal(r.scrolls, true);
  assert.ok(r.top >= 0 && r.bottom <= r.h + 1, JSON.stringify(r));
});

test('next: the sheet is a dialog: modal, the page behind inert, focus on the close button; Esc closes it and focus returns to Fine-tune', async () => {
  const { page } = await openNext(390);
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

test('next: the bar button reads Close while the sheet is open, and closes it', async () => {
  const { page } = await openNext(390);
  assert.equal(await page.textContent('#tunebtn'), 'Fine-tune');
  await page.click('#tunebtn');
  assert.equal(await page.textContent('#tunebtn'), 'Close');
  await page.click('#tunebtn');
  assert.equal(await page.textContent('#tunebtn'), 'Fine-tune');
  assert.equal(await page.evaluate(() => document.getElementById('side').classList.contains('open')), false);
});

test('next: tapping a look opens the sheet; choosing with an arrow key does not', async () => {
  const { page } = await openNext(390);
  const open = () => page.evaluate(() => document.getElementById('side').classList.contains('open'));
  await page.focus('.look[aria-checked=true]');
  await page.keyboard.press('ArrowDown');
  assert.equal(await open(), false);
  await page.click('.look[data-look=sand]');
  assert.equal(await open(), true);
  await page.click('#sheet-close');
  assert.equal(await open(), false);
  await page.click('#tunebtn'); await page.click('#scrim', { position: { x: 20, y: 20 } });
  assert.equal(await open(), false, 'the dimmed page closes it');
});

test('next: under reduced motion a menu tap jumps at once instead of scrolling for 300 ms', async () => {
  const { page } = await openNext(1280, undefined, { reducedMotion: 'reduce' });
  const top = () => page.evaluate(() => document.getElementById('tune').scrollTop);
  await page.click('#tnav [data-sec=layout]');
  const now = await top();
  assert.ok(now > 100, `${now}`);
  await page.waitForTimeout(500);
  assert.equal(await top(), now);
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.copy'), '::after').display), 'none');
});
