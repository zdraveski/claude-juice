// The customizer page: the shell, the Install dialog, the Workbench hero, the look list, Fine-tune and the phone sheet.
// All drawing of the status line is done by ../plugin/src/render (through view.js); this file only fills the page and handles its events.
import { encodeLink, toCommand } from '../plugin/src/schema.js';
import { arrive, tabRecord, reset, baseFor, previewOf, sampleOf, pickRow, termOf, choose, toggleBattery, moveBattery, dropBattery, choosePreset, setCustom, fixContrastHex, importCommand, FONTS, SIM_DEFAULTS } from './state.js';
import { spokenText, htmlOf, chipBar, previewToggles, lookRows, lookRow, pickStrip, nameOf, changedOf, tuneHead, tuneMenu, showSection, colourSection, styleSection, layoutSection, moreSection, ratioMark, ownSwatch, showName, simReadoutHtml } from './view.js';

const $ = (id) => document.getElementById(id);

// ---------- where the page starts, and what it remembers ----------
// Every storage access sits in try/catch: with storage blocked the page still works, and a link counts as one that came in.
const SAVED = 'juice-settings', TAB = 'juice-tab';
const read = (store, key) => { try { return window[store].getItem(key); } catch { return null; } };
const put = (store, key, text) => { try { window[store].setItem(key, text); } catch { /* blocked: the page works without it */ } };
const here = () => arrive({ hash: location.hash, savedText: read('localStorage', SAVED), tabText: read('sessionStorage', TAB) });
const urlHost = () => (new URLSearchParams(location.search).get('host') === 'antigravity' ? 'antigravity' : 'claude');

let { st, start, mine, base, yours, damaged } = here(); // mine: what came in, kept for the Yours row even after Reset
let undoSnap = null;
let filter = 'all';
let preStressState = 'busy';
const initHost = urlHost();
const view = {
  host: initHost,
  state: 'busy',
  term: 'dark',
  width: 'wide',
  cols: null,
  plan: 'max',
  model: initHost === 'antigravity' ? 'Gemini 4 Neon' : 'Opus 5.5',
  badge: false,
  font: 'jetbrains',
  copyMode: 'skill',
  sim: null,
};

// Under reduced motion the Orbits and live motion preview stand still (the CSS stops the stars and the nebula).
const reduce = matchMedia('(prefers-reduced-motion:reduce)');
const still = () => { const o = document.querySelector('.orbits'); if (!o) return; if (reduce.matches) o.pauseAnimations?.(); else o.unpauseAnimations?.(); };
still();
reduce.addEventListener('change', () => { still(); syncMotionTimer(); });

let sayTimer;
const say = (t) => { $('live').textContent = ''; clearTimeout(sayTimer); sayTimer = setTimeout(() => { $('live').textContent = t; }, 60); };

const showNote = () => { $('linknote').textContent = damaged ? 'This settings link is damaged, so the page opened with your last settings instead.' : ''; $('linknote').hidden = !damaged; };
showNote();

// Apply selected self-hosted monospace preview font to --mono CSS custom property.
function applyFont() {
  const f = FONTS[view.font] ?? FONTS.jetbrains;
  document.documentElement.style.setProperty('--mono', f.stack);
}
applyFont();

// The address, the saved settings and the tab record follow the settings at most 5 times a second: a colour picker sends
// dozens of changes a second, and Safari throws after 100 address changes in 10 seconds.
let lastWrote = '', saved = 0, pending = 0;
function write() {
  pending = 0; saved = performance.now();
  const q = view.host === 'antigravity' ? '?host=antigravity' : '';
  try { history.replaceState(null, '', `${location.pathname}${q}#c=${encodeLink(st.s)}`); } catch { /* the address stays as it was */ }
  lastWrote = location.hash;
  put('localStorage', SAVED, JSON.stringify(st.s));
  put('sessionStorage', TAB, tabRecord({ prev: read('sessionStorage', TAB), wrote: location.hash, start, mine, st, yours, base }));
}
function save() {
  if (pending) return;
  const wait = saved + 200 - performance.now();
  if (wait <= 0) write(); else pending = setTimeout(write, wait);
}
const flush = () => { if (pending) { clearTimeout(pending); write(); } };
addEventListener('pagehide', flush);

const a = () => ({ st, start, mine, base, yours, filter, view, undoReset: !!undoSnap });
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const hostLabel = () => (view.host === 'antigravity' ? 'Antigravity CLI' : 'Claude Code');

// Live animated climb preview when motion=on (pauses under prefers-reduced-motion, Antigravity, or background tabs).
let animTimer = 0, animTick = 0;
function syncMotionTimer() {
  const want = st.s.motion === 'on' && view.host !== 'antigravity' && !reduce.matches && !document.hidden;
  if (want && !animTimer) {
    animTimer = setInterval(() => { animTick += 2000; drawHeroOnly(); }, 1000);
  } else if (!want && animTimer) {
    clearInterval(animTimer); animTimer = 0; animTick = 0;
  }
}
document.addEventListener('visibilitychange', syncMotionTimer);

function syncSlider() {
  const sl = $('wscrub');
  if (!sl) return;
  const val = view.cols ?? (view.width === 'small' ? 80 : view.width === 'medium' ? 120 : 180);
  sl.value = String(Math.min(180, Math.max(50, val)));
  sl.style.setProperty('--attr-min', sl.min);
  sl.style.setProperty('--attr-max', sl.max);
  sl.style.setProperty('--control-value', sl.value);
  sl.setAttribute('aria-valuetext', view.cols ? `${view.cols} columns` : view.width === 'wide' ? 'Full width' : `${val} columns`);
  $('wval').textContent = view.cols ? `${view.cols} cols` : view.width === 'wide' ? 'Full' : `${val} cols`;
  document.querySelectorAll('[data-wsnap]').forEach((b) => {
    const snap = Number(b.dataset.wsnap);
    const active = snap >= 180 ? (!view.cols && view.width === 'wide') : (view.cols === snap || (!view.cols && snap === 80 && view.width === 'small'));
    b.setAttribute('aria-pressed', String(active));
  });
  $('stress')?.setAttribute('aria-pressed', String(!view.sim && view.state === 'trouble'));
  document.querySelectorAll('[data-pwidth]').forEach((b) => b.setAttribute('aria-pressed', String(!view.cols && b.dataset.pwidth === view.width)));
  syncSimUi();
}

const fmtSimMin = (m) => (m >= 60 ? `${Math.floor(m / 60)}h ${m % 60 ? `${m % 60}m` : ''}`.trim() : `${m}m`);
const fmtSimHr = (h) => (h >= 24 ? `${Math.floor(h / 24)}d ${h % 24 ? `${h % 24}h` : ''}`.trim() : `${h}h`);
function syncSimUi() {
  const box = $('sim-box');
  if (!box) return;
  const active = !!view.sim;
  const sim = view.sim ?? SIM_DEFAULTS;
  const badge = $('sim-badge');
  if (badge) badge.hidden = !active;
  const setRange = (id, outId, val, text) => {
    const el = $(id);
    if (!el) return;
    el.value = String(val);
    el.style.setProperty('--attr-min', el.min || '0');
    el.style.setProperty('--attr-max', el.max || '100');
    el.style.setProperty('--control-value', String(val));
    el.setAttribute('aria-valuetext', text);
    const out = $(outId);
    if (out) out.textContent = text;
  };
  setRange('sim-mem', 'sim-mem-v', sim.memory, `${sim.memory}%`);
  setRange('sim-sess', 'sim-sess-v', sim.session, `${sim.session}%`);
  setRange('sim-sleft', 'sim-sleft-v', sim.sessionLeftMin, fmtSimMin(sim.sessionLeftMin));
  setRange('sim-week', 'sim-week-v', sim.week, `${sim.week}%`);
  setRange('sim-wleft', 'sim-wleft-v', sim.weekLeftHr, fmtSimHr(sim.weekLeftHr));
  $('sim-burst')?.setAttribute('aria-pressed', String(Boolean(sim.burst)));
  box.querySelectorAll('[data-k="alerts"]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === st.s.alerts)));
  const ro = $('sim-readout');
  if (ro) ro.innerHTML = simReadoutHtml(st.s, view);
}

function syncHeroOverflow() {
  const el = $('hterm'), wrap = $('htermwrap');
  if (!el || !wrap) return;
  const over = el.scrollWidth > el.clientWidth + 1;
  wrap.classList.toggle('more-l', over && el.scrollLeft > 1);
  wrap.classList.toggle('more-r', over && el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
}
$('hterm').addEventListener('scroll', syncHeroOverflow, { passive: true });
$('hterm').addEventListener('wheel', (e) => {
  const el = $('hterm');
  if (!el || el.scrollWidth <= el.clientWidth + 1 || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
  if (!e.shiftKey) return;
  el.scrollLeft += e.deltaY;
  e.preventDefault();
}, { passive: false });

function drawHeroOnly() {
  const s = st.s;
  const animate = s.motion === 'on' && view.host !== 'antigravity' && !reduce.matches;
  const now = animate ? new Date(sampleOf(view).now.getTime() + animTick) : undefined;
  const { text, dropped, term: shown, blank } = previewOf(s, view, { animate, now });
  const html = htmlOf(text, shown);
  $('hterm').innerHTML = `<div aria-hidden="true">${html}</div>`;
  $('hterm').setAttribute('aria-label', spokenText(text, view.model));
  $('sterm').innerHTML = html;
  $('sterm').classList.toggle('light', shown === 'light');
  $('stermbox')?.classList.toggle('light', shown === 'light');
  $('hero').classList.toggle('light', shown === 'light');
  syncHeroOverflow();
  return { dropped, shown, blank };
}

function syncHostUi() {
  const isAgy = view.host === 'antigravity';
  document.querySelectorAll('[data-host]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.host === view.host)));
  $('hhint').textContent = `What ${hostLabel()} will show`;
  $('inst-claude').hidden = isAgy;
  $('inst-agy').hidden = !isAgy;
  document.querySelectorAll('[data-cmode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.cmode === view.copyMode)));
}

function draw() {
  const s = st.s;
  const { dropped, shown, blank } = drawHeroOnly();
  $('hname').textContent = nameOf(base);
  $('hchg').textContent = changedOf(a()) ? 'changed' : '';
  $('cmd').textContent = toCommand(s, { ...st, cli: view.copyMode === 'cli' });
  syncSlider();
  syncHostUi();
  syncMotionTimer();
  const locked = s.terminal !== 'auto' && s.terminal !== view.term
    ? `Preview stays <b>${shown}</b> because Your terminal's theme is set to ${shown} in More settings. ` : '';
  const agyMotion = view.host === 'antigravity' && s.motion === 'on'
    ? 'Antigravity does not refresh every second, so climb animation stays off there. ' : '';
  const widthLabel = view.cols ? `${view.cols} columns` : view.width === 'wide' ? '' : `${view.width} width`;
  $('fitnote').innerHTML = locked + agyMotion
    + (blank ? 'Nothing is switched on, so the status line would be <b>empty</b>. ' : '')
    + (dropped.length ? `Too narrow for everything, so it drops or shrinks <b>${esc(dropped.join(', '))}</b>.` : !widthLabel ? '' : `Everything fits at ${widthLabel}.`);
}

// A Copy button says Copied for a moment, where the eye already is, and keeps its width so a second tap lands on it again.
const done = (b) => {
  b.style.minWidth ||= `${b.offsetWidth}px`;
  b.dataset.label ??= b.textContent; b.textContent = 'Copied';
  clearTimeout(b.timer); b.timer = setTimeout(() => { b.textContent = b.dataset.label; b.style.minWidth = ''; }, 1600);
};
let noteTimer;
const note = (t) => { $('dnote').textContent = ''; clearTimeout(noteTimer); noteTimer = setTimeout(() => { $('dnote').textContent = t; }, 60); };

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* blocked: try the old way */ }
  const from = document.activeElement, ta = document.createElement('textarea');
  ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  (document.querySelector('dialog[open]') || document.body).append(ta);
  ta.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch { /* no */ }
  ta.remove(); from?.focus?.({ preventScroll: true });
  return ok;
}
const copy = (text, b) => copyText(text).then((ok) => {
  if (ok) { note(`Copied. Paste it into ${hostLabel()} and press Enter.`); say('Copied'); done(b); }
  else { note('Could not copy. Select the command and copy it by hand.'); say('Could not copy'); }
});

const idleCopyNote = () => (view.copyMode === 'cli'
  ? `Run in terminal (or via ${view.host === 'antigravity' ? '~/.gemini/antigravity-cli/juice.mjs' : '~/.claude/juice.mjs'})`
  : `Then paste it into ${hostLabel()} and press Enter`);
const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
let cnoteTimer;
const cnote = (t) => { $('cnote').textContent = t; clearTimeout(cnoteTimer); cnoteTimer = setTimeout(() => { $('cnote').textContent = idleCopyNote(); }, 2200); };
async function copyFoot(b) {
  flush();
  const isCmd = b.dataset.copy === 'cmd', label = b.querySelector('span') || b;
  const ok = await copyText(isCmd ? $('cmd').textContent : location.href);
  clearTimeout(b.timer);
  if (!ok) {
    if (phone.matches && !isOpen()) sheet(true);
    if (isCmd) { document.querySelector('.showcmd').open = true; getSelection().selectAllChildren($('cmd')); }
    const msg = isCmd ? `Copy was blocked. The command is selected. Press ${mac ? '⌘C' : 'Ctrl+C'} to copy it.` : 'Copy was blocked. Copy the link from the address bar.';
    cnote(msg); say(msg);
    return;
  }
  const msg = isCmd ? (view.copyMode === 'cli' ? 'Copied. Run it in your terminal' : `Copied. Paste it into ${hostLabel()} and press Enter`) : 'Link copied';
  cnote(msg); say(isCmd ? 'Command copied' : 'Link copied');
  b.style.minWidth ||= `${b.offsetWidth}px`;
  b.dataset.label ??= label.textContent; label.textContent = '✓ Copied'; b.classList.add('done');
  b.timer = setTimeout(() => { label.textContent = b.dataset.label; b.classList.remove('done'); b.style.minWidth = ''; }, 2200);
}

const dialog = $('install');
$('inst').addEventListener('click', () => { clearTimeout(noteTimer); $('dnote').textContent = ''; syncHostUi(); dialog.showModal(); });
$('install-close').addEventListener('click', () => dialog.close());
if (!('closedBy' in HTMLDialogElement.prototype)) {
  const outside = (e) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOutside = false;
  dialog.addEventListener('pointerdown', (e) => { pressedOutside = outside(e); });
  dialog.addEventListener('pointerup', (e) => { if (pressedOutside && outside(e)) dialog.close(); });
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-copy]');
  if (!b) return;
  if (b.dataset.copy === 'cmd' || b.dataset.copy === 'link') copyFoot(b); else copy($(b.dataset.copy).textContent, b);
});
document.querySelector('.skip').addEventListener('click', (e) => { e.preventDefault(); $('side').focus(); });

// ---------- focus, kept ----------
const KEYS = ['look', 'chip', 'term', 'state', 'sec', 'back', 'undo', 'reset', 'copy', 'show', 'move', 'preset', 'k', 'custom', 'hex', 'fixc', 'wsnap', 'stress', 'sim', 'simBurst', 'simReset', 'phost', 'pstate', 'pplan', 'pwidth', 'pmodel', 'pfont', 'pbadge', 'host', 'cmode'];
const PAIR = { k: 'v', move: 'dir' };
function focusKey() {
  const el = document.activeElement, k = el?.dataset && KEYS.find((x) => x in el.dataset);
  if (!k) return null;
  const at = (n) => `[data-${n}="${CSS.escape(el.dataset[n])}"]`;
  const scope = el.closest('dialog[open]') ? '#install ' : el.closest('#sim-box') ? '#sim-box ' : el.closest('#pv') ? '#pv ' : el.closest('.custom') ? '.custom ' : '';
  return scope + at(k) + (PAIR[k] ? at(PAIR[k]) : '');
}
function restoreFocus(key) { if (key) (document.querySelector(key) || $('copy')).focus({ preventScroll: true }); }
const keeping = (fn) => { const k = focusKey(); fn(); restoreFocus(k); };

// ---------- the Fine-tune frame ----------
let curSec = 'show', jumping = 0;
const more = document.querySelector('.more'), tune = $('tune');
const drawHead = () => { $('from').innerHTML = tuneHead(a()); };
const drawMenu = () => keeping(() => { $('tnav').innerHTML = tuneMenu(curSec, more.open); });
function drawTune() {
  const keep = tune.scrollTop, A = { ...a(), allOpen: !!document.querySelector('.all')?.open };
  $('b-show').innerHTML = showSection(A); $('b-colours').innerHTML = colourSection(A); $('b-shape').innerHTML = styleSection(A);
  $('b-layout').innerHTML = layoutSection(A); $('b-more').innerHTML = moreSection(A);
  tune.scrollTop = keep;
}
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

let said = '';
const sayLook = (quiet) => { const t = nameOf(base) + (changedOf(a()) ? ', changed' : ''); if (t !== said) { said = t; if (!quiet) say(t); } };

// ---------- the look list ----------
const drawBar = () => { $('chips').innerHTML = chipBar(filter); $('pv').innerHTML = previewToggles(view); };
const drawRows = () => { $('looks').innerHTML = lookRows(a()); };
const drawStrip = () => { $('chosen').innerHTML = pickStrip(a()); $('chosen').classList.toggle('light', termOf(st.s, view) === 'light'); };

const seen = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.bottom > 200 && r.top < innerHeight; };
const watch = () => { $('chosen').hidden = seen($('hero')) || seen(document.querySelector('.look[aria-checked=true]')); };
let queued = false;
const later = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; watch(); }); } };
addEventListener('scroll', later, { passive: true });
addEventListener('resize', () => { later(); syncHeroOverflow(); });

function changed(rows, controls = true) {
  keeping(() => {
    if (controls) drawTune();
    for (const r of new Set(rows)) document.querySelector(`.look[data-look="${r}"]`)?.replaceWith(Object.assign(document.createElement('template'), { innerHTML: lookRow(a(), r) }).content.firstElementChild);
    drawHead();
  });
  draw(); drawStrip(); watch(); sayLook(); save();
}

function pick(id, { focus = false } = {}) {
  const row = () => document.querySelector(`.look[data-look="${id}"]`);
  if (id === base) { if (focus) row()?.focus(); return; }
  undoSnap = null;
  if (damaged) { damaged = false; showNote(); }
  if (id === 'yours' && mine && start !== mine) start = mine;
  st = pickRow(st, start, id); base = id;
  keeping(drawRows);
  changed([]);
  if (focus) row()?.focus();
}

function resetAll() {
  undoSnap = { st, start, base };
  if (damaged) { damaged = false; showNote(); }
  st = reset(); start = st; base = 'juice';
  keeping(drawRows);
  changed([]);
  say('Settings reset');
}

function undoReset() {
  if (!undoSnap) return;
  ({ st, start, base } = undoSnap);
  undoSnap = null;
  keeping(drawRows);
  changed([]);
  say('Reset undone');
}

function runImport() {
  const res = importCommand(st, $('imp-in').value);
  if (!res.ok) { $('imp-msg').textContent = res.error; $('imp-msg').className = 'impmsg bad'; return; }
  undoSnap = null;
  if (damaged) { damaged = false; showNote(); }
  st = res.st;
  base = baseFor(st);
  $('imp-msg').textContent = res.warnings.length ? `Loaded with note: ${res.warnings[0]}` : 'Loaded settings from command.';
  $('imp-msg').className = 'impmsg';
  $('imp-in').value = '';
  keeping(drawRows);
  changed([]);
  say('Settings imported');
}
$('imp-in').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); runImport(); } });

function backToStart() { st = pickRow(st, start, base); changed([base]); }

function setHost(nextHost) {
  if (nextHost === view.host) return;
  view.host = nextHost;
  view.model = nextHost === 'antigravity' ? 'Gemini 4 Neon' : 'Opus 5.5';
  if (nextHost === 'antigravity' && view.plan === 'gateway') view.plan = 'max';
  $('cnote').textContent = idleCopyNote();
  viewChanged();
  save();
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const d = b.dataset;
  if (b.id === 'tunebtn') { sheet(!isOpen()); return; }
  if (b.id === 'sheet-close') { sheet(false); return; }
  if (b.id === 'imp-go') { runImport(); return; }
  if ('undo' in d) { undoReset(); return; }
  if ('reset' in d) { resetAll(); return; }
  if ('back' in d) { undoSnap = null; backToStart(); return; }
  if (d.sec) { jump(d.sec); return; }
  if ('jump' in d) { document.querySelector('.look[aria-checked=true]')?.scrollIntoView({ block: 'center', behavior: reduce.matches ? 'auto' : 'smooth' }); return; }
  if (d.look) { if (d.look !== base) pick(d.look); if (phone.matches) sheet(true); return; }
  if (d.show) { if (!b.disabled) { undoSnap = null; st = toggleBattery(st, d.show); changed([base]); } return; }
  if (d.move) { if (!b.disabled) { undoSnap = null; move(d.move, Number(d.dir)); } return; }
  if (d.preset) { undoSnap = null; st = choosePreset(st, d.preset); changed([base]); return; }
  if (d.k) { undoSnap = null; st = choose(st, d.k, d.v); changed([base]); return; }
  if (d.host || d.phost) { setHost(d.host || d.phost); return; }
  if (d.cmode) { view.copyMode = d.cmode; $('cnote').textContent = idleCopyNote(); draw(); return; }
  if (d.wsnap) {
    const v = Number(d.wsnap);
    if (v >= 180) { view.cols = null; view.width = 'wide'; }
    else { view.cols = v; view.width = v <= 90 ? 'small' : 'medium'; }
    draw();
    return;
  }
  if ('stress' in d) {
    view.sim = null;
    if (view.state === 'trouble') view.state = preStressState;
    else { preStressState = view.state; view.state = 'trouble'; }
    viewChanged();
    say(view.state === 'trouble' ? 'Previewing almost out warnings' : 'Previewing normal limits');
    return;
  }
  if ('simBurst' in d) {
    view.sim = { ...(view.sim ?? SIM_DEFAULTS), burst: !(view.sim?.burst) };
    draw();
    say(view.sim.burst ? 'Burst spike enabled in simulator' : 'Burst spike disabled in simulator');
    return;
  }
  if ('simReset' in d) {
    view.sim = null;
    draw();
    say('Simulator reset');
    return;
  }
  if (d.fixc !== undefined) {
    const idx = Number(d.fixc), t = termOf(st.s, view);
    const fixed = fixContrastHex(st.customs[t][idx], t);
    syncCustomLive(t, idx, fixed, false);
    const hexEl = document.querySelector(`[data-hex="${idx}"]`), colEl = document.querySelector(`[data-custom="${idx}"]`);
    if (hexEl) hexEl.value = fixed;
    if (colEl) colEl.value = fixed;
    say('Contrast boosted for readability');
    return;
  }
  if (d.pbadge) { view.badge = d.pbadge === 'on'; viewChanged(); return; }
  if (!(d.chip || d.term || d.state || d.pstate || d.pplan || d.pwidth)) return;
  if (d.chip) filter = d.chip;
  else if (d.term) view.term = d.term;
  else if (d.state) { view.sim = null; view.state = d.state; }
  else if (d.pstate) { view.sim = null; view.state = d.pstate; }
  else if (d.pplan) view.plan = d.pplan;
  else if (d.pwidth) { view.width = d.pwidth; view.cols = null; }
  viewChanged();
});

function viewChanged() {
  keeping(() => { drawBar(); drawRows(); drawTune(); });
  draw(); drawStrip(); watch();
}

// Live width scrubber under the hero terminal.
$('wscrub').addEventListener('input', (e) => {
  const v = Number(e.target.value);
  if (v >= 180) { view.cols = null; view.width = 'wide'; }
  else { view.cols = v; view.width = v <= 90 ? 'small' : 'medium'; }
  draw();
});

// Live Quota & Pace Simulator sliders.
$('sim-box')?.addEventListener('input', (e) => {
  const key = e.target.dataset?.sim;
  if (!key) return;
  view.sim = { ...(view.sim ?? SIM_DEFAULTS), [key]: Number(e.target.value) };
  draw();
});

tune.addEventListener('change', (e) => {
  if (e.target.dataset.pmodel !== undefined) { view.model = e.target.value; viewChanged(); }
  else if (e.target.dataset.pfont !== undefined) { view.font = e.target.value; applyFont(); viewChanged(); }
  else if (e.target.dataset.custom !== undefined) keeping(drawTune);
  else if (e.target.dataset.hex !== undefined) {
    const idx = Number(e.target.dataset.hex), t = termOf(st.s, view);
    const raw = e.target.value.trim(), norm = raw.startsWith('#') ? raw : `#${raw}`;
    if (/^#[0-9a-f]{6}$/i.test(norm)) {
      const hex = norm.toLowerCase();
      e.target.value = hex;
      e.target.removeAttribute('aria-invalid');
      if (st.customs[t][idx] !== hex || typeof st.s.colors !== 'object') syncCustomLive(t, idx, hex, true);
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
let dragged = null;
const rowsBox = $('b-show');
rowsBox.addEventListener('dragstart', (e) => { const r = e.target.closest('[data-bat]'); if (!r || !r.draggable) return; dragged = r.dataset.bat; r.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; });
rowsBox.addEventListener('dragover', (e) => {
  const r = e.target.closest('[data-bat]'); if (!r || !dragged) return; e.preventDefault();
  rowsBox.querySelectorAll('.over').forEach((x) => x.classList.remove('over', 'below'));
  r.classList.add('over'); r.classList.toggle('below', st.order.indexOf(r.dataset.bat) > st.order.indexOf(dragged));
});
rowsBox.addEventListener('drop', (e) => {
  const r = e.target.closest('[data-bat]'); if (!r || !dragged) return; e.preventDefault();
  const from = dragged; dragged = null;
  if (r.dataset.bat === from) return;
  st = dropBattery(st, from, r.dataset.bat); changed([base]);
  say(`${showName(from)} moved`); said = '';
});
rowsBox.addEventListener('dragend', () => { dragged = null; rowsBox.querySelectorAll('.dragging,.over').forEach((x) => x.classList.remove('dragging', 'over', 'below')); });

function syncCustomLive(t, idx, hex, fromHex) {
  st = setCustom(st, t, idx, hex);
  const peer = document.querySelector(fromHex ? `[data-custom="${idx}"]` : `[data-hex="${idx}"]`);
  if (peer) { peer.value = st.customs[t][idx]; peer.removeAttribute('aria-invalid'); }
  document.querySelectorAll('[data-ratio]').forEach((el) => {
    const i = el.dataset.ratio, m = ratioMark(st.customs[t][i], t);
    el.className = `ratio${m.cls}`; el.textContent = m.text;
    const fixBtn = document.querySelector(`[data-fixc="${i}"]`);
    if (fixBtn) fixBtn.hidden = m.level === 'ok';
  });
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
const phone = matchMedia('(max-width:900px)');
const side = $('side'), tunebtn = $('tunebtn');
const isOpen = () => side.classList.contains('open');
function sheet(open) {
  const was = isOpen(), modal = open && phone.matches;
  side.classList.toggle('open', modal);
  document.body.classList.toggle('sheet', modal);
  tunebtn.setAttribute('aria-expanded', modal);
  tunebtn.textContent = modal ? 'Close' : 'Fine-tune';
  const home = modal ? tune : document.querySelector('.foot');
  if ($('tail').parentNode !== home) home.append($('tail'));
  if (modal) { side.setAttribute('role', 'dialog'); side.setAttribute('aria-modal', 'true'); side.setAttribute('aria-labelledby', 'tune-title'); side.removeAttribute('aria-label'); }
  else { side.removeAttribute('role'); side.removeAttribute('aria-modal'); side.removeAttribute('aria-labelledby'); side.setAttribute('aria-label', 'Fine-tune'); }
  for (const el of [document.querySelector('.main'), document.querySelector('.top'), document.querySelector('.skip')]) el.inert = modal;
  if (modal) { $('sheet-close').focus(); requestAnimationFrame(spy); }
  else if (was && phone.matches) tunebtn.focus();
}
phone.addEventListener('change', () => sheet(false));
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
$('cnote').textContent = idleCopyNote();
drawAll(); write();

addEventListener('hashchange', () => {
  if (location.hash === lastWrote) return;
  clearTimeout(pending); pending = 0;
  ({ st, start, mine, base, yours, damaged } = here());
  showNote(); drawAll(); write();
});
