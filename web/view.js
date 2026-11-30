// What the page says and draws about the chosen settings, kept apart from the DOM so Node can test it.
import { render } from '../plugin/src/render/index.js';
import { NEUTRAL } from '../plugin/src/render/palette.js';
import { ansiToHtml } from '../plugin/src/render/html.js';
import { LOOKS } from '../plugin/src/schema.js';
import { previewOf, termOf, terminalOf, sampleOf, rowOf, differs, CHIPS } from './state.js';

// The status line as a screen reader should hear it (moved from app.js; that copy stays until step 9).
// The glyph bars read as noise, so only the words stay. The warning marks are drawn with signs the last step would
// strip: each is said as the ! or !! it stands for, and a fine one says nothing. The model's own diamond goes first,
// so it is not read as an amber battery's.
export function spoken(s, view) {
  const { text } = previewOf(s, view);
  return text
    .replace(/\x1b\[[0-9;]*m/g, '')
    .replace(`◆ ${view.model}`, view.model)
    .replace(/\(-_-;\)|◆/g, '!')
    .replace(/\(@_@\)|▲/g, '!!')
    .replace(/\(\^_\^\)|[○▊▎]/g, '')
    .replace(/\s+│\s+/g, ', ')
    .replace(/[^\p{L}\p{N}%!:.,$\-+\/~ \n]/gu, ' ')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').replace(/ ,/g, ',').trim())
    .join('. ');
}

// The line drawn in HTML, at cols columns, in the terminal colours the settings and the view choose.
export const lineHtml = (s, view, cols) => ansiToHtml(render(sampleOf(view), s, terminalOf(s, view, cols)).text, NEUTRAL[termOf(s, view)].fg);

// ---------- the look list ----------
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const YOURS = { id: 'yours', name: 'Your status line now', note: 'What /juice customize sent' };
const rowsOf = (yours) => (yours ? [YOURS, ...LOOKS] : [...LOOKS]);
// A row's line is always drawn Wide (400 columns); only the hero follows the Window width setting.
const WIDE = 400;
export const nameOf = (id) => (id === 'yours' ? YOURS.name : LOOKS.find((l) => l.id === id).name);
// The chosen look counts as changed once the command it would copy differs from the look's own row.
export const changedOf = ({ st, start, base }) => differs(st.s, rowOf(start, base));

export const chipBar = (filter) => ['all', ...CHIPS.map((c) => c.id)]
  .map((id) => `<button class="chip" type="button" data-chip="${id}" aria-pressed="${filter === id}">${id === 'all' ? 'All' : esc(CHIPS.find((c) => c.id === id).name)}</button>`).join('');

const seg = (label, attr, items, on) => `<div class="seg" role="group" aria-label="${label}">${items.map(([v, t]) => `<button type="button" data-${attr}="${v}" aria-pressed="${on === v}">${t}</button>`).join('')}</div>`;
export const previewToggles = (view) => `<span class="plabel">Preview</span>${seg('Preview on', 'term', [['dark', 'Dark terminal'], ['light', 'Light terminal']], view.term)}${seg('Preview with', 'state', [['quiet', 'Batteries full'], ['busy', 'Running low']], view.state)}`;

const tagsOf = (id) => CHIPS.filter((c) => c.looks.includes(id)).map((c) => `<i>${esc(c.name)}</i>`).join('');

// One row: a radio. tab: whether it is the group's one Tab stop.
export function lookRow({ st, start, mine, base, view }, id, tab = id === base) {
  const r = rowsOf(true).find((x) => x.id === id), on = id === base;
  const s = on ? st.s : rowOf(id === 'yours' ? (mine || start) : start, id); // the Yours row keeps what came in, even after Reset
  const mark = on ? (changedOf({ st, start, base }) ? '<em>changed</em>' : '<em>✓ chosen</em>') : '';
  const tags = id === 'yours' ? '' : `<span class="tags">${tagsOf(id)}</span>`;
  return `<button class="look${id === 'yours' ? ' yours' : ''}${termOf(s, view) === 'light' ? ' light' : ''}" type="button" role="radio" aria-checked="${on}" tabindex="${tab ? 0 : -1}" data-look="${id}" aria-labelledby="n-${id}" aria-describedby="d-${id}"><span class="h"><b id="n-${id}">${esc(r.name)}</b><span class="note" id="d-${id}">${esc(r.note)}</span>${tags}${mark}</span><span class="term" aria-hidden="true">${lineHtml(s, view, WIDE)}</span></button>`;
}

// The rows a filter shows (the Yours row always), in order. All is every look.
export function lookRows(a) {
  const chip = CHIPS.find((c) => c.id === a.filter);
  const shown = rowsOf(a.yours).filter((r) => r.id === 'yours' || !chip || chip.looks.includes(r.id));
  const stop = shown.some((r) => r.id === a.base) ? a.base : shown[0].id; // a chosen row that is filtered out leaves the first row the Tab stop
  return shown.map((r) => lookRow(a, r.id, r.id === stop)).join('');
}

// The strip that shows the chosen look while the hero and its row are out of view.
export const pickStrip = (a) => `<div class="h"><span>Your pick</span><b>${esc(nameOf(a.base))}</b>${changedOf(a) ? '<em>· changed</em>' : ''}<button type="button" data-jump tabindex="-1">Show in list ↓</button></div><div class="term">${lineHtml(a.st.s, a.view, WIDE)}</div>`;

// ---------- the Fine-tune frame ----------
// "Starting from X", and once the settings differ from X's own, "· changed" with a button back to X.
export function tuneHead({ st, start, base }) {
  const n = esc(nameOf(base));
  return `Starting from <b>${n}</b>${changedOf({ st, start, base }) ? ` · changed <button type="button" data-back>Back to ${n}</button>` : ''}`;
}

// The section menu. current: the section in view (or the one just clicked); More is marked only while it is open.
export const SECTIONS = [['show', 'What to show'], ['colours', 'Colours'], ['shape', 'Shape'], ['layout', 'Layout'], ['more', 'More']];
export const tuneMenu = (current, moreOpen) => {
  const on = current === 'more' && !moreOpen ? null : current;
  return SECTIONS.map(([id, name]) => `<button type="button" data-sec="${id}" aria-current="${id === on}">${name}</button>`).join('');
};
