// The customizer page: the shell, the Install dialog, the hero, the look list, Fine-tune and the phone sheet. All drawing of the status line is
// done by ../plugin/src/render (through view.js); this file only fills the page and handles its events.
import { encodeLink, toCommand } from '../plugin/src/schema.js';
import { arrive, tabRecord, reset, previewOf, pickRow, termOf, choose, toggleBattery, moveBattery, dropBattery, choosePreset, setCustom } from './state.js';
import { spokenText, htmlOf, chipBar, previewToggles, lookRows, lookRow, pickStrip, nameOf, changedOf, tuneHead, tuneMenu, showSection, colourSection, styleSection, layoutSection, moreSection, ratioMark, ownSwatch, showName } from './view.js';

const $ = (id) => document.getElementById(id);

// ---------- where the page starts, and what it remembers ----------
// Every storage access sits in try/catch: with storage blocked the page still works, and a link counts as one that came in.
const SAVED = 'juice-settings', TAB = 'juice-tab';
const read = (store, key) => { try { return window[store].getItem(key); } catch { return null; } };
const put = (store, key, text) => { try { window[store].setItem(key, text); } catch { /* blocked: the page works without it */ } };
const here = () => arrive({ hash: location.hash, savedText: read('localStorage', SAVED), tabText: read('sessionStorage', TAB) });

let { st, start, mine, base, yours, damaged } = here(); // mine: what came in, kept for the Yours row even after Reset
let filter = 'all';
const view = { state: 'busy', term: 'dark', width: 'wide', plan: 'max', model: 'Opus 5.5' };

// Under reduced motion the Orbits stand still (the CSS stops the stars and the nebula).
const reduce = matchMedia('(prefers-reduced-motion:reduce)');
const still = () => { const o = document.querySelector('.orbits'); if (!o) return; if (reduce.matches) o.pauseAnimations?.(); else o.unpauseAnimations?.(); };
still();
reduce.addEventListener('change', still);

let sayTimer;
const say = (t) => { $('live').textContent = ''; clearTimeout(sayTimer); sayTimer = setTimeout(() => { $('live').textContent = t; }, 60); }; // cleared first so a repeat is read again

const showNote = () => { $('linknote').textContent = damaged ? 'This settings link is damaged, so the page opened with your last settings instead.' : ''; $('linknote').hidden = !damaged; };
showNote();

// The address, the saved settings and the tab record follow the settings at most 5 times a second: a colour picker sends
// dozens of changes a second, and Safari throws after 100 address changes in 10 seconds.
let lastWrote = '', saved = 0, pending = 0;
function write() {
  pending = 0; saved = performance.now();
  try { history.replaceState(null, '', `#c=${encodeLink(st.s)}`); } catch { /* the address stays as it was */ }
  lastWrote = location.hash;
  put('localStorage', SAVED, JSON.stringify(st.s));
  put('sessionStorage', TAB, tabRecord({ prev: read('sessionStorage', TAB), wrote: location.hash, start, mine, st, yours, base }));
}
function save() {
  if (pending) return; // the write already waiting takes the newest settings
  const wait = saved + 200 - performance.now();
  if (wait <= 0) write(); else pending = setTimeout(write, wait);
}
const flush = () => { if (pending) { clearTimeout(pending); write(); } };
addEventListener('pagehide', flush);

const a = () => ({ st, start, mine, base, yours, filter, view });

const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function draw() {
  const s = st.s;
  const { text, dropped, term: shown, blank } = previewOf(s, view);
  const html = htmlOf(text, shown);
  $('hterm').innerHTML = html;
  $('hterm').setAttribute('aria-label', spokenText(text, view.model));
  $('sterm').innerHTML = html;
  $('sterm').classList.toggle('light', shown === 'light');
  $('hero').classList.toggle('light', shown === 'light');
  $('hname').textContent = nameOf(base);
  $('hchg').textContent = changedOf(a()) ? 'changed' : '';
  $('cmd').textContent = toCommand(s, st);
  const locked = s.terminal !== 'auto' && s.terminal !== view.term
    ? `Preview stays <b>${shown}</b> because Your terminal's theme is set to ${shown} in More settings. ` : '';
  $('fitnote').innerHTML = locked
    + (blank ? 'Nothing is switched on, so the status line would be <b>empty</b>. ' : '')
    + (dropped.length ? `Too narrow for everything, so it drops or shrinks <b>${esc(dropped.join(', '))}</b>.` : view.width === 'wide' ? '' : 'Everything fits at this width.');
}

// A Copy button says Copied for a moment, where the eye already is, and keeps its width so a second tap lands on it again.
const done = (b) => {
  b.style.minWidth ||= `${b.offsetWidth}px`;
  b.dataset.label ??= b.textContent; b.textContent = 'Copied';
  clearTimeout(b.timer); b.timer = setTimeout(() => { b.textContent = b.dataset.label; b.style.minWidth = ''; }, 1600);
};
// The page's live region is inert behind the modal, so the dialog has its own. Cleared first so a repeat is read again.
let noteTimer;
const note = (t) => { $('dnote').textContent = ''; clearTimeout(noteTimer); noteTimer = setTimeout(() => { $('dnote').textContent = t; }, 60); };

// Puts text on the clipboard: the modern way, then the old execCommand, else false. Never says yes when nothing was copied.
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* blocked: try the old way */ }
  const from = document.activeElement, ta = document.createElement('textarea');
  ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  (document.querySelector('dialog[open]') || document.body).append(ta); // inside an open dialog, or the page behind it is inert
  ta.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch { /* no */ }
  ta.remove(); from?.focus?.({ preventScroll: true });
  return ok;
}
const copy = (text, b) => copyText(text).then((ok) => {
  if (ok) { note('Copied. Paste it into Claude Code and press Enter.'); say('Copied'); done(b); }
  else { note('Could not copy. Select the command and copy it by hand.'); say('Could not copy'); }
});

// The foot's Copy command and Copy link. Copy turns green and keeps its width; on failure the command is shown and selected.
const IDLE = 'Then paste it into Claude Code and press Enter';
const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
let cnoteTimer;
const cnote = (t) => { $('cnote').textContent = t; clearTimeout(cnoteTimer); cnoteTimer = setTimeout(() => { $('cnote').textContent = IDLE; }, 2200); };
async function copyFoot(b) {
  flush(); // the address must hold the newest settings before it is copied
  const isCmd = b.dataset.copy === 'cmd', label = b.querySelector('span') || b;
  const ok = await copyText(isCmd ? $('cmd').textContent : location.href);
  clearTimeout(b.timer);
  if (!ok) {
    if (phone.matches && !isOpen()) sheet(true); // the note and the command are in the sheet
    if (isCmd) { document.querySelector('.showcmd').open = true; getSelection().selectAllChildren($('cmd')); }
    cnote(isCmd ? `Copy was blocked. The command is selected. Press ${mac ? '⌘C' : 'Ctrl+C'} to copy it.` : 'Copy was blocked. Copy the link from the address bar.');
    return;
  }
  cnote(isCmd ? 'Copied. Paste it into Claude Code and press Enter' : 'Link copied');
  b.style.minWidth ||= `${b.offsetWidth}px`; // a second tap lands on the same button, not on its neighbour
  b.dataset.label ??= label.textContent; label.textContent = '✓ Copied'; b.classList.add('done');
  b.timer = setTimeout(() => { label.textContent = b.dataset.label; b.classList.remove('done'); b.style.minWidth = ''; }, 2200);
}

const dialog = $('install');
$('inst').addEventListener('click', () => { clearTimeout(noteTimer); $('dnote').textContent = ''; dialog.showModal(); });
$('install-close').addEventListener('click', () => dialog.close());
// Fallback light-dismiss for browsers without declarative <dialog closedby="any"> (Safari).
if (!('closedBy' in HTMLDialogElement.prototype)) {
  dialog.addEventListener('click', (e) => {
    if (e.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (r.top <= e.clientY && e.clientY <= r.bottom && r.left <= e.clientX && e.clientX <= r.right) return;
    dialog.close();
  });
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-copy]');
  if (!b) return;
  if (b.dataset.copy === 'cmd' || b.dataset.copy === 'link') copyFoot(b); else copy($(b.dataset.copy).textContent, b);
});
// The skip link must not change the address (that would be read as a new link): it only moves focus.
document.querySelector('.skip').addEventListener('click', (e) => { e.preventDefault(); $('side').focus(); });

// ---------- focus, kept ----------
// A redraw replaces the buttons, so the control you used is found again by its data key and gets focus back. If it is
// gone (Back to X disappears once clicked), focus goes to Copy, the next thing to do, never to the page.
const KEYS = ['look', 'chip', 'term', 'state', 'sec', 'back', 'reset', 'copy', 'show', 'move', 'preset', 'k', 'custom', 'hex', 'pstate', 'pplan', 'pwidth', 'pmodel'];
const PAIR = { k: 'v', move: 'dir' }; // the second attribute that tells two controls with the same first one apart
function focusKey() {
  const el = document.activeElement, k = el?.dataset && KEYS.find((x) => x in el.dataset);
  if (!k) return null;
  const at = (n) => `[data-${n}="${CSS.escape(el.dataset[n])}"]`;
  return at(k) + (PAIR[k] ? at(PAIR[k]) : '');
}
function restoreFocus(key) { if (key) (document.querySelector(key) || $('copy')).focus({ preventScroll: true }); }
const keeping = (fn) => { const k = focusKey(); fn(); restoreFocus(k); };

// ---------- the Fine-tune frame ----------
let curSec = 'show', jumping = 0;
const more = document.querySelector('.more'), tune = $('tune');
const drawHead = () => { $('from').innerHTML = tuneHead(a()); };
const drawMenu = () => keeping(() => { $('tnav').innerHTML = tuneMenu(curSec, more.open); });
// The five sections' controls. Only what is inside them is replaced, so More stays open and the panel keeps its scroll.
function drawTune() {
  const keep = tune.scrollTop, A = { ...a(), allOpen: !!document.querySelector('.all')?.open };
  $('b-show').innerHTML = showSection(A); $('b-colours').innerHTML = colourSection(A); $('b-shape').innerHTML = styleSection(A);
  $('b-layout').innerHTML = layoutSection(A); $('b-more').innerHTML = moreSection(A);
  tune.scrollTop = keep;
}
// The section in view lights up while the panel scrolls (not while a jump is still moving it).
function spy() {
  if (Date.now() < jumping || tune.scrollHeight <= tune.clientHeight) return;
  const top = tune.getBoundingClientRect().top + 8;
  let cur = 'show';
  for (const s of tune.querySelectorAll('section.sec')) if (s.getBoundingClientRect().top <= top) cur = s.id.slice(2);
  if (more.open && tune.scrollTop + tune.clientHeight >= tune.scrollHeight - 4) cur = 'more';
  if (cur !== curSec) { curSec = cur; drawMenu(); }
}
tune.addEventListener('scroll', spy, { passive: true });
more.addEventListener('toggle', () => { if (more.open) curSec = 'more'; else if (curSec === 'more') { curSec = 'layout'; spy(); } drawMenu(); });
function jump(id) {
  const el = $(`s-${id}`);
  if (id === 'more') more.open = true;
  curSec = id; drawMenu();
  jumping = Date.now() + (reduce.matches ? 50 : 700);
  tune.scrollTo({ top: tune.scrollTop + el.getBoundingClientRect().top - tune.getBoundingClientRect().top - 4, behavior: reduce.matches ? 'auto' : 'smooth' });
}

// The live region says the look, and "changed" once it differs; only when that text changes.
let said = '';
const sayLook = (quiet) => { const t = nameOf(base) + (changedOf(a()) ? ', changed' : ''); if (t !== said) { said = t; if (!quiet) say(t); } };

// ---------- the look list ----------

const drawBar = () => { $('chips').innerHTML = chipBar(filter); $('pv').innerHTML = previewToggles(view); };
const drawRows = () => { $('looks').innerHTML = lookRows(a()); };
const drawStrip = () => { $('chosen').innerHTML = pickStrip(a()); $('chosen').classList.toggle('light', termOf(st.s, view) === 'light'); };

// The pick strip shows only while both the hero and the chosen row are out of view (the top 200px is the pinned bar).
const seen = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.bottom > 200 && r.top < innerHeight; };
const watch = () => { $('chosen').hidden = seen($('hero')) || seen(document.querySelector('.look[aria-checked=true]')); };
let queued = false;
const later = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; watch(); }); } };
addEventListener('scroll', later, { passive: true });
addEventListener('resize', later);

// A change of the settings redraws the given rows, the Fine-tune header and controls, the hero and the strip; focus stays where it was.
// controls: false while a colour picker is open, which must not be replaced under the finger.
function changed(rows, controls = true) {
  keeping(() => {
    if (controls) drawTune();
    for (const r of new Set(rows)) document.querySelector(`.look[data-look="${r}"]`)?.replaceWith(Object.assign(document.createElement('template'), { innerHTML: lookRow(a(), r) }).content.firstElementChild);
    drawHead();
  });
  draw(); drawStrip(); watch(); sayLook(); save();
}

// Choosing the row that is already chosen changes nothing (Home on the first row must not wipe Fine-tune changes).
// Every row is drawn again, so the one Tab stop follows the choice even while a filter hides the old row.
function pick(id, { focus = false } = {}) {
  const row = () => document.querySelector(`.look[data-look="${id}"]`);
  if (id === base) { if (focus) row()?.focus(); return; }
  if (id === 'yours' && mine && start !== mine) start = mine; // the Yours row works from what came in
  st = pickRow(st, start, id); base = id;
  keeping(drawRows);
  changed([]);
  if (focus) row()?.focus();
}

// Reset: the defaults, Juice, not changed. The Yours row stays, still holding what came in.
function resetAll() {
  st = reset(); start = st; base = 'juice';
  keeping(drawRows);
  changed([]);
}

// Back to X: the chosen look's own settings again.
function backToStart() { st = pickRow(st, start, base); changed([base]); }

document.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const d = b.dataset;
  if (b.id === 'tunebtn') { sheet(!isOpen()); return; }
  if (b.id === 'sheet-close') { sheet(false); return; }
  if ('reset' in d) { resetAll(); return; }
  if ('back' in d) { backToStart(); return; }
  if (d.sec) { jump(d.sec); return; }
  if ('jump' in d) { document.querySelector('.look[aria-checked=true]')?.scrollIntoView({ block: 'center', behavior: reduce.matches ? 'auto' : 'smooth' }); return; }
  if (d.look) { if (d.look !== base) pick(d.look); if (phone.matches) sheet(true); return; } // a tap or click opens the sheet; the arrow keys (below) do not
  if (d.show) { if (!b.disabled) { st = toggleBattery(st, d.show); changed([base]); } return; }
  if (d.move) { move(d.move, Number(d.dir)); return; }
  if (d.preset) { st = choosePreset(st, d.preset); changed([base]); return; }
  if (d.k) { st = choose(st, d.k, d.v); changed([base]); return; }
  if (!(d.chip || d.term || d.state || d.pstate || d.pplan || d.pwidth)) return;
  if (d.chip) filter = d.chip; else if (d.term) view.term = d.term; else if (d.state) view.state = d.state;
  else if (d.pstate) view.state = d.pstate; else if (d.pplan) view.plan = d.pplan; else view.width = d.pwidth;
  viewChanged();
});
// A change of what the preview shows (not of the settings): the bar, the rows, the controls and the hero follow.
function viewChanged() {
  keeping(() => { drawBar(); drawRows(); drawTune(); });
  draw(); drawStrip(); watch();
}
tune.addEventListener('change', (e) => {
  if (e.target.dataset.pmodel !== undefined) { view.model = e.target.value; viewChanged(); }
  else if (e.target.dataset.custom !== undefined) keeping(drawTune); // the picker closed: draw everything again
  else if (e.target.dataset.hex !== undefined) {
    const idx = Number(e.target.dataset.hex), t = termOf(st.s, view);
    const raw = e.target.value.trim(), norm = raw.startsWith('#') ? raw : `#${raw}`;
    if (/^#[0-9a-f]{6}$/i.test(norm)) {
      e.target.removeAttribute('aria-invalid');
      st = setCustom(st, t, idx, norm.toLowerCase());
      keeping(drawTune);
    } else {
      e.target.value = st.customs[t][idx];
      e.target.removeAttribute('aria-invalid');
    }
  }
});

// ---------- the controls of What to show and Colours ----------
function move(k, dir) {
  const next = moveBattery(st, k, dir);
  if (next === st) return;
  st = next; changed([base]);
  say(`${showName(k)} moved ${dir < 0 ? 'up' : 'down'}`); said = '';
  const btn = document.querySelector(`[data-move="${k}"][data-dir="${dir}"]`);
  (btn && !btn.disabled ? btn : document.querySelector(`[data-move="${k}"]:not([disabled])`))?.focus();
}
// Drag the battery rows to reorder them (the ▲▼ buttons do the same from the keyboard).
let dragged = null;
const rowsBox = $('b-show');
rowsBox.addEventListener('dragstart', (e) => { const r = e.target.closest('[data-bat]'); if (!r) return; dragged = r.dataset.bat; r.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; });
rowsBox.addEventListener('dragover', (e) => {
  const r = e.target.closest('[data-bat]'); if (!r || !dragged) return; e.preventDefault();
  rowsBox.querySelectorAll('.over').forEach((x) => x.classList.remove('over', 'below'));
  r.classList.add('over'); r.classList.toggle('below', st.order.indexOf(r.dataset.bat) > st.order.indexOf(dragged)); // the line shows where it will land
});
rowsBox.addEventListener('drop', (e) => {
  const r = e.target.closest('[data-bat]'); if (!r || !dragged) return; e.preventDefault();
  const from = dragged; dragged = null;
  if (r.dataset.bat === from) return; // dropped where it was: nothing moves
  st = dropBattery(st, from, r.dataset.bat); changed([base]);
  say(`${showName(from)} moved`); said = '';
});
rowsBox.addEventListener('dragend', () => { dragged = null; rowsBox.querySelectorAll('.dragging,.over').forEach((x) => x.classList.remove('dragging', 'over', 'below')); });

// A colour picker or hex input sends rapid changes: only the rows, hero, marks, swatches and JSON follow (never replace the active input).
function syncCustomLive(t, idx, hex, fromHex) {
  st = setCustom(st, t, idx, hex);
  const peer = document.querySelector(fromHex ? `[data-custom="${idx}"]` : `[data-hex="${idx}"]`);
  if (peer) { peer.value = st.customs[t][idx]; peer.removeAttribute('aria-invalid'); }
  document.querySelectorAll('[data-ratio]').forEach((el) => { const m = ratioMark(st.customs[t][el.dataset.ratio], t); el.className = `ratio${m.cls}`; el.textContent = m.text; });
  const sw = document.querySelector('[data-ownsw]');
  if (sw) sw.innerHTML = ownSwatch(st, t);
  const j = $('json');
  if (j) j.textContent = JSON.stringify(st.s, null, 2);
  changed([base], false);
}
document.addEventListener('input', (e) => {
  const ds = e.target.dataset;
  if (ds?.custom !== undefined) {
    syncCustomLive(termOf(st.s, view), Number(ds.custom), e.target.value, false);
    return;
  }
  if (ds?.hex !== undefined) {
    const raw = e.target.value.trim(), norm = raw.startsWith('#') ? raw : `#${raw}`;
    if (/^#[0-9a-f]{6}$/i.test(norm)) {
      e.target.removeAttribute('aria-invalid');
      syncCustomLive(termOf(st.s, view), Number(ds.hex), norm.toLowerCase(), true);
    } else {
      e.target.setAttribute('aria-invalid', 'true');
    }
  }
});

// ---------- the phone sheet ----------
// Fine-tune opens as a bottom sheet that is a real dialog: the page behind is inert, focus goes to the close button and
// comes back to the Fine-tune button. A tap on a look opens it too; the arrow keys, which choose, do not.
const phone = matchMedia('(max-width:900px)');
const side = $('side'), tunebtn = $('tunebtn');
const isOpen = () => side.classList.contains('open');
function sheet(open) {
  const was = isOpen(), modal = open && phone.matches;
  side.classList.toggle('open', modal);
  document.body.classList.toggle('sheet', modal);
  tunebtn.setAttribute('aria-expanded', modal);
  tunebtn.textContent = modal ? 'Close' : 'Fine-tune';
  const home = modal ? tune : document.querySelector('.foot'); // the note, Show command, Copy link and Reset end the scroll area while the sheet is open
  if ($('tail').parentNode !== home) home.append($('tail'));
  if (modal) { side.setAttribute('role', 'dialog'); side.setAttribute('aria-modal', 'true'); side.setAttribute('aria-labelledby', 'tune-title'); side.removeAttribute('aria-label'); }
  else { side.removeAttribute('role'); side.removeAttribute('aria-modal'); side.removeAttribute('aria-labelledby'); side.setAttribute('aria-label', 'Fine-tune'); }
  for (const el of [document.querySelector('.main'), document.querySelector('.top'), document.querySelector('.skip')]) el.inert = modal;
  if (modal) { $('sheet-close').focus(); requestAnimationFrame(spy); }
  else if (was && phone.matches) tunebtn.focus();
}
phone.addEventListener('change', () => sheet(false)); // across 900 px the sheet closes, so nothing stays inert
$('scrim').addEventListener('click', () => sheet(false));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && isOpen() && !document.querySelector('dialog[open]')) sheet(false); });

// The look list is one radio group: arrows move and choose, Home and End jump.
$('looks').addEventListener('keydown', (e) => {
  const all = [...$('looks').querySelectorAll('.look')], i = all.indexOf(document.activeElement);
  const n = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1, Home: 0, End: all.length - 1 }[e.key];
  if (i < 0 || n === undefined) return;
  e.preventDefault();
  pick(all[(n + all.length) % all.length].dataset.look, { focus: true });
});

function drawAll() { drawBar(); drawRows(); drawTune(); draw(); drawStrip(); drawHead(); drawMenu(); watch(); sayLook(true); }
$('cnote').textContent = IDLE;
drawAll(); write();

// A new address the page did not write (a link pasted in, or Back to an older one) is read again from the top.
addEventListener('hashchange', () => {
  if (location.hash === lastWrote) return;
  clearTimeout(pending); pending = 0;
  ({ st, start, mine, base, yours, damaged } = here());
  showNote(); drawAll(); write();
});
