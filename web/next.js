// The new customizer page. Steps 2-3: the shell, the Install dialog, the hero and the look list. All drawing of the status line is
// done by ../plugin/src/render (through view.js); this file only fills the page and handles its events.
import { RESERVE } from '../plugin/src/render/fit.js';
import { encodeLink } from '../plugin/src/schema.js';
import { arrive, tabRecord, previewOf, pickRow, termOf } from './state.js';
import { spoken, lineHtml, chipBar, previewToggles, lookRows, lookRow, pickStrip, nameOf, changedOf } from './view.js';

const $ = (id) => document.getElementById(id);

// ---------- where the page starts, and what it remembers ----------
// Every storage access sits in try/catch: with storage blocked the page still works, and a link counts as one that came in.
const SAVED = 'juice-settings', TAB = 'juice-tab';
const read = (store, key) => { try { return window[store].getItem(key); } catch { return null; } };
const put = (store, key, text) => { try { window[store].setItem(key, text); } catch { /* blocked: the page works without it */ } };
const here = () => arrive({ hash: location.hash, savedText: read('localStorage', SAVED), tabText: read('sessionStorage', TAB) });

let { st, start, base, yours, damaged } = here();
let filter = 'all';
const view = { state: 'busy', term: 'dark', width: 'wide', plan: 'max', model: 'Opus 5.5' };

// Under reduced motion the Orbits stand still (the CSS stops the stars and the nebula).
const reduce = matchMedia('(prefers-reduced-motion:reduce)');
const still = () => { const o = document.querySelector('.orbits'); if (reduce.matches) o.pauseAnimations(); else o.unpauseAnimations(); };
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
  put('sessionStorage', TAB, tabRecord({ prev: read('sessionStorage', TAB), wrote: location.hash, start, st, yours, base }));
}
function save() {
  if (pending) return; // the write already waiting takes the newest settings
  const wait = saved + 200 - performance.now();
  if (wait <= 0) write(); else pending = setTimeout(write, wait);
}
addEventListener('pagehide', () => { if (pending) { clearTimeout(pending); write(); } });

const a = () => ({ st, start, base, yours, filter, view });

function draw() {
  const s = st.s;
  const { dropped, columns, term: shown, blank } = previewOf(s, view);
  $('hterm').innerHTML = lineHtml(s, view, columns - RESERVE);
  $('hterm').setAttribute('aria-label', spoken(s, view));
  $('hero').classList.toggle('light', shown === 'light');
  $('hname').textContent = nameOf(base);
  $('hchg').textContent = changedOf(a()) ? 'changed' : '';
  $('fitnote').innerHTML = (blank ? 'Nothing is switched on, so the status line would be <b>empty</b>. ' : '')
    + (dropped.length ? `Too narrow for everything, so it drops or shrinks <b>${dropped.join(', ')}</b>.` : view.width === 'wide' ? '' : 'Everything fits at this width.');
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
const copy = (text, b) => (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(
  () => { note('Copied. Paste it into Claude Code and press Enter.'); say('Copied'); done(b); },
  () => { note('Could not copy. Select the command and copy it by hand.'); say('Could not copy'); });

const dialog = $('install');
$('inst').addEventListener('click', () => { clearTimeout(noteTimer); $('dnote').textContent = ''; dialog.showModal(); });
$('install-close').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); }); // the backdrop
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-copy]');
  if (b) copy($(b.dataset.copy).textContent, b);
});

// ---------- the look list ----------
// Focus stays on the control you used: a redraw replaces the buttons, so the same data key gets focus back.
const KEYS = ['look', 'chip', 'term', 'state'];
const keyOf = (el) => { const k = KEYS.find((x) => el?.dataset && x in el.dataset); return k && `[data-${k}="${el.dataset[k]}"]`; };
const keeping = (fn) => { const k = keyOf(document.activeElement); fn(); if (k) document.querySelector(k)?.focus({ preventScroll: true }); };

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

// Choosing redraws the old and new chosen rows, the hero and the strip.
function pick(id, { focus = false } = {}) {
  const old = base;
  st = pickRow(st, start, id); base = id;
  keeping(() => {
    for (const r of new Set([old, id])) document.querySelector(`.look[data-look="${r}"]`)?.replaceWith(Object.assign(document.createElement('template'), { innerHTML: lookRow(a(), r) }).content.firstElementChild);
  });
  if (focus) document.querySelector(`.look[data-look="${id}"]`)?.focus();
  draw(); drawStrip(); watch(); save();
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const d = b.dataset;
  if ('jump' in d) { document.querySelector('.look[aria-checked=true]')?.scrollIntoView({ block: 'center', behavior: reduce.matches ? 'auto' : 'smooth' }); return; }
  if (d.look) { if (d.look !== base) pick(d.look); return; }
  if (!(d.chip || d.term || d.state)) return;
  if (d.chip) filter = d.chip; else if (d.term) view.term = d.term; else view.state = d.state;
  keeping(() => { drawBar(); drawRows(); });
  draw(); drawStrip(); watch();
});

// The look list is one radio group: arrows move and choose, Home and End jump.
$('looks').addEventListener('keydown', (e) => {
  const all = [...$('looks').querySelectorAll('.look')], i = all.indexOf(document.activeElement);
  const n = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1, Home: 0, End: all.length - 1 }[e.key];
  if (i < 0 || n === undefined) return;
  e.preventDefault();
  pick(all[(n + all.length) % all.length].dataset.look, { focus: true });
});

function drawAll() { drawBar(); drawRows(); draw(); drawStrip(); watch(); }
drawAll(); write();

// A new address the page did not write (a link pasted in, or Back to an older one) is read again from the top.
addEventListener('hashchange', () => {
  if (location.hash === lastWrote) return;
  clearTimeout(pending); pending = 0;
  ({ st, start, base, yours, damaged } = here());
  showNote(); drawAll(); write();
});
