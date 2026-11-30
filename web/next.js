// The new customizer page. Step 2: the shell, the Install dialog and the hero. All drawing of the status line is
// done by ../plugin/src/render (through view.js); this file only fills the page and handles its events.
import { LOOKS } from '../plugin/src/schema.js';
import { RESERVE } from '../plugin/src/render/fit.js';
import { reset, previewOf, termOf, WIDTHS } from './state.js';
import { spoken, lineHtml } from './view.js';

const $ = (id) => document.getElementById(id);
let st = reset();
const view = { state: 'busy', term: 'dark', width: 'wide', plan: 'max', model: 'Opus 5.5' };

// Under reduced motion the Orbits stand still (the CSS stops the stars and the nebula).
const reduce = matchMedia('(prefers-reduced-motion:reduce)');
const still = () => { const o = document.querySelector('.orbits'); if (reduce.matches) o.pauseAnimations(); else o.unpauseAnimations(); };
still();
reduce.addEventListener('change', still);

let sayTimer;
const say = (t) => { $('live').textContent = ''; clearTimeout(sayTimer); sayTimer = setTimeout(() => { $('live').textContent = t; }, 60); }; // cleared first so a repeat is read again

function draw() {
  const s = st.s;
  const { dropped, columns, term: shown, blank } = previewOf(s, view);
  $('hterm').innerHTML = lineHtml(s, view, columns - RESERVE);
  $('hterm').setAttribute('aria-label', spoken(s, view));
  $('hero').classList.toggle('light', shown === 'light');
  $('hname').textContent = LOOKS.find((l) => l.id === 'juice').name;
  $('hchg').textContent = '';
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

draw();
