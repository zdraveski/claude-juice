// What the page says and draws about the chosen settings, kept apart from the DOM so Node can test it.
import { render } from '../plugin/src/render/index.js';
import { NEUTRAL } from '../plugin/src/render/palette.js';
import { ansiToHtml } from '../plugin/src/render/html.js';
import { PRESETS } from '../plugin/src/render/palette.js';
import { LABELS } from '../plugin/src/render/words.js';
import { LOOKS, STYLE_LAYOUTS, FORM_IDS, NAMES, CHOICES, DEFAULTS, hidesStyle, readability } from '../plugin/src/schema.js';
import { previewOf, termOf, terminalOf, sampleOf, rowOf, differs, offered, CHIPS } from './state.js';

// The status line as a screen reader should hear it.
// The glyph bars (and ASCII-art battery shapes like tiers/forecast/redline) read as noise, so only the words stay.
// The warning marks are drawn with signs the last step would strip: each is said as the ! or !! it stands for, and
// a fine one says nothing. The model's own diamond goes first, so it is not read as an amber battery's.
export function spokenText(text, model) {
  return text
    .replace(/\x1b\[[0-9;]*m/g, '')
    .replace(`◆ ${model}`, model)
    .replace(/\(-_-;\)|◆/g, '!')
    .replace(/\(@_@\)|▲/g, '!!')
    .replace(/\(\^_\^\)|[○▊▎]/g, '')
    .replace(/\[[-=#v]{4,}\]/g, ' ')
    .replace(/(^|\s)(?=[+#!·]*[+#·])[+#!·]{5,}(?=\s|$)/g, '$1')
    .replace(/(^|\s)(?=[=x-]*[=-])[=x-]{6,}(?=\s|$)/g, '$1')
    .replace(/\s+│\s+/g, ', ')
    .replace(/[^\p{L}\p{N}%!:.,$\-+\/~ \n]/gu, ' ')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').replace(/ ,/g, ',').trim())
    .join('. ');
}
export const spoken = (s, view) => spokenText(previewOf(s, view).text, view.model);

// The line drawn in HTML, at cols columns, in the terminal colours the settings and the view choose.
export const htmlOf = (text, term) => ansiToHtml(text, NEUTRAL[term].fg);
export const lineHtml = (s, view, cols) => htmlOf(render(sampleOf(view), s, terminalOf(s, view, cols)).text, termOf(s, view));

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

// ---------- What to show and Colours (step 6) ----------
// Battery names as the panel layout spells them, so the page and the line never disagree.
const SHOW = {
  model: ['Model', 'Which Claude you are using'],
  effort: ['Effort', 'How hard Claude is thinking, from low to max'],
  memory: [LABELS.memory[1], 'How much of the room in this chat is used'],
  session: [LABELS.session[1], 'Your 5-hour limit'],
  week: [LABELS.week[1], 'Your weekly limit'],
  fable: [LABELS.fable[1], 'The separate weekly limit for Fable'],
  budget: [LABELS.budget[1], "Your company's spending limit. Shows only if you have one, so the preview can't show it."],
};
export const NOT_ON = { session: { payg: 'API keys have no session limit' }, week: { payg: 'API keys have no weekly limit' }, fable: { payg: 'API keys have no Fable limit', pro: 'The preview hides it on Pro' } };
const FABLE_TAIL = '. Shows only after you run /juice set fable=on in Claude Code.';
export const showName = (k) => SHOW[k][0];

// A battery row's words: its note, why the preview's plan can't switch it on, and (Fable) what only the real login can do.
const noteOf = (k, view) => {
  const why = NOT_ON[k]?.[view.plan];
  return `${esc(SHOW[k][1])}${why ? ` · <span id="why-${k}">${esc(why)}</span>` : ''}${k === 'fable' && view.plan !== 'payg' ? FABLE_TAIL : ''}`;
};

const fixedPill = ({ st }, k) => `<button class="pill" type="button" data-show="${k}" aria-pressed="${st.s.show.includes(k)}" aria-describedby="d-${k}">${SHOW[k][0]}</button><span class="sr" id="d-${k}">${esc(SHOW[k][1])}</span>`;

function batRow({ st, view }, k, i, n) {
  const ok = offered(view, k), on = st.s.show.includes(k), name = SHOW[k][0];
  return `<div class="brow" draggable="true" data-bat="${k}"><span class="grip" aria-hidden="true">⋮⋮</span><div class="txt"><div class="t" id="lbl-${k}">${name}</div><div class="d" id="d-${k}">${noteOf(k, view)}</div></div>`
    + `<button class="mv" type="button" data-move="${k}" data-dir="-1" aria-label="Move ${name} up"${i === 0 ? ' disabled' : ''}>▲</button><button class="mv" type="button" data-move="${k}" data-dir="1" aria-label="Move ${name} down"${i === n - 1 ? ' disabled' : ''}>▼</button>`
    + `<button class="pill tog" type="button" data-show="${k}" aria-pressed="${on}" aria-labelledby="lbl-${k}" aria-describedby="${ok ? `d-${k}` : `why-${k}`}"${ok ? '' : ' disabled'}>${on ? 'On' : 'Off'}</button></div>`;
}

// What to show: Model, Effort and Budget as pills, then the four batteries, each a row you can drag, move or switch.
export function showSection(a) {
  const { st } = a;
  return `<div class="pills" role="group" aria-labelledby="h-show">${fixedPill(a, 'model')}${fixedPill(a, 'effort')}${fixedPill(a, 'budget')}</div>`
    + `<div class="brows">${st.order.map((k, i) => batRow(a, k, i, st.order.length)).join('')}</div>`;
}

export const COLOR_NAMES = ['Plenty left', 'Going fast', 'Almost empty', 'Accent'];
const swatch = (set) => set.map((c) => `<i style="background:${esc(c)}"></i>`).join('');
// How easy a colour is to read on the shown terminal: the same bar juice holds its own colours to.
export function ratioMark(hex, term) {
  const { ratio, level } = readability(hex, term);
  return { cls: level === 'hard' ? ' bad' : level === 'faint' ? ' faint' : '', text: `${{ hard: 'Hard to read here', faint: 'A little faint', ok: 'Easy to read' }[level]} (${ratio.toFixed(1)}:1)` };
}
export const ownSwatch = (st, term) => swatch(st.customs[term]);

// Colours: the 14 sets, then Make your own with its four pickers once chosen.
export function colourSection({ st, view }) {
  const t = termOf(st.s, view), own = typeof st.s.colors === 'object';
  const sets = Object.entries(PRESETS).map(([id, p]) => `<button class="pill col" type="button" data-preset="${id}" aria-pressed="${st.s.colors === id}" title="${esc(p.note)}"><span class="sw">${swatch(p[t])}</span>${esc(p.name)}</button>`).join('');
  const mine = `<button class="own" type="button" data-preset="custom" aria-pressed="${own}"><span class="wheel" aria-hidden="true"></span><span class="ot"><b>Make your own colours</b><small>Pick each of the four colours yourself</small></span><span class="sw big" data-ownsw>${ownSwatch(st, t)}</span></button>`;
  const pickers = own ? `<div class="custom"><p class="note" id="customfor">Your own colours for the ${t} terminal</p>${COLOR_NAMES.map((name, i) => {
    const hex = st.customs[t][i], m = ratioMark(hex, t);
    return `<div class="cp"><input type="color" id="custom-${i}" data-custom="${i}" value="${esc(hex)}" aria-label="${name} colour"><span class="cl"><label for="custom-${i}">${name}</label><input type="text" class="hex" data-hex="${i}" value="${esc(hex)}" aria-label="${name} hex" maxlength="7" spellcheck="false" autocomplete="off"><span class="ratio${m.cls}" data-ratio="${i}">${m.text}</span></span></div>`;
  }).join('')}</div>` : '';
  return `<div class="cols" role="group" aria-labelledby="h-colours">${sets}</div>${mine}${pickers}`;
}

// ---------- Battery style, Layout and More settings (step 7) ----------
const LAYOUT_NOTES = {
  bar: 'Compact, the number with each battery',
  segments: 'Five bars, like an old phone',
  focus: 'The one to watch gets the spotlight',
  panel: 'One row each, everything spelled out',
  pills: 'Rounded capsules that fill with colour when they need you',
  tank: 'Shows what is left, like a fuel gauge',
};
export const BATTERY_HINT = 'How the batteries are drawn, or a shape instead.';
const STYLE_NAMES = STYLE_LAYOUTS.map((id) => NAMES.layout[id]).join(' and ');
export const DETAILS = [
  ['order', 'Battery order', 'Keep the order above, or let the batteries move as things change'],
  ['cost', 'Cost', "Auto shows it only on an API key, where you really pay it. On Pro and Max it's only what the chat would have cost."],
  // The preview shows Automatic as rounded, so say plainly where it really is rounded.
  ['ends', 'Battery ends', 'Rounded ends need a terminal that can draw them. Automatic picks Rounded in VS Code and Plain elsewhere.'],
  ['marks', 'Warning marks', 'How a battery says it needs you: ! and !!, a face, a shape, or a coloured edge'],
  ['refills', 'Reset times', 'Always show them, or only when something needs attention'],
  ['motion', 'Motion', 'Still draws once. Animated redraws every second and uses about one sixth of a CPU core per open window. The preview stays still; the real line climbs.'],
  // Without this the copied command can't fix dark colours on a light terminal: the Dark/Light switch above only changes the preview.
  ['terminal', "Your terminal's theme", 'Automatic follows Claude Code’s theme. Pick Light if the text is hard to read on a light background'],
];
// The marks row's first choice says what it draws, since the page has no other place that shows ! and !!.
const LABEL = { marks: { classic: 'Classic (! and !!)' } };
const optName = (k, v) => LABEL[k]?.[v] ?? NAMES[k][v];

// Battery style: the six skins and the sixteen shapes, each drawn once in the current layout (Status bar when the layout draws its own).
export function styleSection({ st, view }) {
  const s = st.s, dimmed = !STYLE_LAYOUTS.includes(s.layout);
  const sample = (id) => lineHtml({ ...s, show: ['session'], refills: 'warnings', layout: dimmed ? 'bar' : s.layout, battery: id }, view, 60);
  const tile = (id) => `<button class="tile${termOf(s, view) === 'light' ? ' light' : ''}" type="button" data-k="battery" data-v="${id}" aria-pressed="${s.battery === id}"${dimmed ? ' disabled' : ''}><span class="t" aria-hidden="true">${sample(id)}</span><span class="n">${esc(NAMES.battery[id])}</span></button>`;
  const group = (label, ids) => `<div class="glab${dimmed ? ' dim' : ''}">${label}</div><div class="grid${dimmed ? ' dim' : ''}" role="group" aria-label="${label}"${dimmed ? ' aria-describedby="hint-battery"' : ''}>${ids.map(tile).join('')}</div>`;
  const note = dimmed
    ? `<div class="warn"><span id="hint-battery">${BATTERY_HINT} ${NAMES.layout[s.layout]} keeps its own shapes${hidesStyle(s) ? ', so your pick is kept but not shown' : ''}. Only ${STYLE_NAMES} draw these.</span> <button type="button" data-k="layout" data-v="bar">Switch to Status bar</button></div>`
    : `<p class="note" id="hint-battery">${BATTERY_HINT} Classic is the old flat look</p>`;
  return `${note}${group('Battery', CHOICES.battery.filter((id) => !FORM_IDS.includes(id)))}${group('Shape', CHOICES.battery.filter((id) => FORM_IDS.includes(id)))}`;
}

// Layout: six tiles, each the real line drawn in that layout with two batteries, and its note.
export function layoutSection({ st, view }) {
  const s = st.s;
  return `<div class="grid" role="group" aria-labelledby="h-layout">${CHOICES.layout.map((id) => `<button class="tile lay${termOf(s, view) === 'light' ? ' light' : ''}" type="button" data-k="layout" data-v="${id}" aria-pressed="${s.layout === id}" aria-describedby="ln-${id}"><span class="t" aria-hidden="true">${lineHtml({ ...s, layout: id, show: ['session', 'week'], refills: 'warnings' }, view, 60)}</span><span class="n">${esc(NAMES.layout[id])}${id === DEFAULTS.layout ? ' <small>Default</small>' : ''}</span><span class="sub" id="ln-${id}">${LAYOUT_NOTES[id]}</span></button>`).join('')}</div>`;
}

const pseg = (attr, label, items, on) => `<div class="seg" role="group" aria-label="${label}">${items.map(([v, t]) => `<button type="button" data-${attr}="${v}" aria-pressed="${on === v}">${t}</button>`).join('')}</div>`;
const MODELS = ['Opus 5.5', 'Sonnet 5.5', 'Fable 5.1', 'Haiku 5.5', 'Gemini 4 Neon'];
// More settings: one row per detail with its hint, then the Preview group (it changes what the page shows, never the command).
export function moreSection({ st, view, allOpen = false }) {
  const s = st.s;
  const rows = DETAILS.map(([k, t, d]) => `<div class="drow"><div class="rh" id="row-${k}"><b>${t}</b><small id="hint-${k}">${d}</small></div><div class="seg" role="group" aria-labelledby="row-${k}">${CHOICES[k].map((v) => `<button type="button" data-k="${k}" data-v="${v}" aria-pressed="${s[k] === v}">${optName(k, v)}</button>`).join('')}</div></div>`).join('');
  const prow = (t, hint, ctl) => `<div class="drow"><div class="rh"><b>${t}</b><small>${hint}</small></div>${ctl}</div>`;
  const preview = `<h4 class="pg">Preview <small>changes what you see here, not the command</small></h4>`
    + prow('Numbers', 'Which sample the batteries show', pseg('pstate', 'Numbers', [['quiet', 'Batteries full'], ['busy', 'Running low'], ['trouble', 'Almost out']], view.state))
    + prow('Plan', 'Which limits the preview has', pseg('pplan', 'Plan', [['pro', 'Pro'], ['max', 'Max'], ['payg', 'API key']], view.plan))
    + prow('Model', 'Which Claude the preview names', `<select id="pmodel" data-pmodel aria-label="Model">${MODELS.map((m) => `<option${m === view.model ? ' selected' : ''}>${m}</option>`).join('')}</select>`)
    + prow('Window width', 'How wide the preview window is', pseg('pwidth', 'Window width', [['small', 'Small'], ['medium', 'Medium'], ['wide', 'Wide']], view.width));
  return `${rows}${preview}<details class="all"${allOpen ? ' open' : ''}><summary>Show all the settings</summary><pre id="json">${esc(JSON.stringify(s, null, 2))}</pre></details>`;
}
