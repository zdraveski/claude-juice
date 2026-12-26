// What the page says and draws about the chosen settings, kept apart from the DOM so Node can test it.
import { render } from '../plugin/src/render/index.js';
import { NEUTRAL, PRESETS } from '../plugin/src/render/palette.js';
import { ansiToHtml } from '../plugin/src/render/html.js';
import { LABELS, limitNote } from '../plugin/src/render/words.js';
import { LOOKS, STYLE_LAYOUTS, FORM_IDS, NAMES, CHOICES, DEFAULTS, hidesStyle, readability } from '../plugin/src/schema.js';
import { previewOf, termOf, terminalOf, sampleOf, simTelemetry, rowOf, differs, offered, CHIPS, FONTS } from './state.js';

// The status line as a screen reader should hear it.
// The glyph bars (and ASCII-art battery shapes like tiers/forecast/redline/ascii/fuse/spark/vu) read as noise, so only the words stay.
// The warning marks are drawn with signs the last step would strip: each is said as the ! or !! it stands for, and
// a fine one says nothing. The model's own diamond goes first, so it is not read as an amber battery's.
export function spokenText(text, model) {
  return text
    .replace(/\x1b\[[0-9;]*m/g, '')
    .replace(`◆ ${model}`, model)
    .replace(/\(-_-;\)|◆/g, '!')
    .replace(/\(@_@\)|▲/g, '!!')
    .replace(/\(\^_\^\)|[○▊▎]/g, '')
    .replace(/\[[-=#v=>]{4,}\]/g, ' ')
    .replace(/(^|\s)(?=[+#!·]*[+#·])[+#!·]{5,}(?=\s|$)/g, '$1')
    .replace(/(^|\s)(?=[=x-]*[=-])[=x-]{6,}(?=\s|$)/g, '$1')
    .replace(/\s+│\s+/g, ', ')
    .replace(/[^\p{L}\p{N}%!:.,$\-+\/~ \n]/gu, ' ')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').replace(/ ,/g, ',').trim())
    .join('. ');
}
export const spoken = (s, view) => spokenText(previewOf(s, view).text, view.model);

// Live pace & threshold readout inside the hero Quota & Pace Simulator.
export function simReadoutHtml(s, view) {
  const t = simTelemetry(s, view), data = sampleOf(view);
  const lvlWord = (lv) => (lv === 'crit' ? 'Critical (!!)' : lv === 'warn' ? 'Warning (!)' : 'On pace');
  const pill = (name, lv, detail) => `<span class="sim-pill ${lv}"><b>${esc(name)}</b> ${esc(lvlWord(lv))}${detail ? ` · ${esc(detail)}` : ''}</span>`;
  const parts = [pill('Memory', t.memory.level, `${t.memory.used}%`)];
  const noteOpts = { clockMode: s.clock ?? 'auto', resetsMode: s.resets ?? 'auto' };
  for (const [name, a] of [['Session', t.session], ['Weekly', t.week]]) {
    if (!a) continue;
    const bits = [];
    if (Number.isFinite(a.paceMultiplier)) bits.push(`${a.paceMultiplier.toFixed(1)}x pace`);
    if (a.burst && Number.isFinite(a.burstRatePerHr)) bits.push(`burst +${Math.round(a.burstRatePerHr)}%/hr`);
    const note = limitNote(a, data.now, noteOpts).text;
    if (note) bits.push(note);
    parts.push(pill(name, a.level, bits.join(' · ')));
  }
  return parts.join('');
}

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
export const previewToggles = (view) => `<span class="plabel">Preview</span><span class="hostmob">${seg('Target app', 'host', [['claude', 'Claude'], ['antigravity', 'Antigravity']], view.host)}</span>${seg('Preview on', 'term', [['dark', 'Dark terminal'], ['light', 'Light terminal']], view.term)}${seg('Preview with', 'state', [['quiet', 'Batteries full'], ['busy', 'Running low']], view.state)}`;

const tagsOf = (id) => CHIPS.filter((c) => c.looks.includes(id)).map((c) => `<i>${esc(c.name)}</i>`).join('');

// One row: a radio. tab: whether it is the group's one Tab stop.
export function lookRow({ st, start, mine, base, view }, id, tab = id === base) {
  const r = rowsOf(true).find((x) => x.id === id), on = id === base;
  const s = on ? st.s : rowOf(id === 'yours' ? (mine || start) : start, id); // the Yours row keeps what came in, even after Reset
  const mark = on ? (changedOf({ st, start, base }) ? '<em>changed</em>' : '<em>✓ chosen</em>') : '';
  const tags = id === 'yours' ? '' : `<span class="tags">${tagsOf(id)}</span>`;
  return `<button class="look${id === 'yours' ? ' yours' : ''}${termOf(s, view) === 'light' ? ' light' : ''}" type="button" role="radio" aria-checked="${on}" tabindex="${tab ? 0 : -1}" data-look="${id}" aria-labelledby="n-${id}" aria-describedby="d-${id}"><span class="h"><b id="n-${id}">${esc(r.name)}</b><span class="note" id="d-${id}">${esc(r.note)}</span>${tags}${mark}</span><span class="termbox" aria-hidden="true"><span class="term" aria-hidden="true">${lineHtml(s, view, WIDE)}</span></span></button>`;
}

// The rows a filter shows (the Yours row always), in order. All is every look.
export function lookRows(a) {
  const chip = CHIPS.find((c) => c.id === a.filter);
  const shown = rowsOf(a.yours).filter((r) => r.id === 'yours' || !chip || chip.looks.includes(r.id));
  const stop = shown.some((r) => r.id === a.base) ? a.base : shown[0].id; // a chosen row that is filtered out leaves the first row the Tab stop
  return shown.map((r) => lookRow(a, r.id, r.id === stop)).join('');
}

// The strip that shows the chosen look while the hero and its row are out of view.
export const pickStrip = (a) => `<div class="h"><span>Your pick</span><b>${esc(nameOf(a.base))}</b>${changedOf(a) ? '<em>· changed</em>' : ''}<button type="button" data-jump tabindex="-1">Show in list ↓</button></div><div class="termbox"><div class="term">${lineHtml(a.st.s, a.view, WIDE)}</div></div>`;

// ---------- the Fine-tune frame ----------
export function tuneHead({ st, start, base, undoReset = false }) {
  const n = esc(nameOf(base));
  const undo = undoReset ? ` <button type="button" data-undo>Undo reset</button>` : '';
  return `Starting from <b>${n}</b>${changedOf({ st, start, base }) ? ` · changed <button type="button" data-back>Back to ${n}</button>` : ''}${undo}`;
}

// The section menu. current: the section in view (or the one just clicked); More is marked only while it is open.
export const SECTIONS = [['show', 'What to show'], ['colours', 'Colours'], ['shape', 'Shape'], ['layout', 'Layout'], ['more', 'More']];
export const tuneMenu = (current, moreOpen) => {
  const on = current === 'more' && !moreOpen ? null : current;
  return SECTIONS.map(([id, name]) => `<button type="button" data-sec="${id}" aria-current="${id === on}">${name}</button>`).join('');
};

// ---------- What to show and Colours ----------
const SHOW = {
  model: ['Model', 'Which model is active'],
  effort: ['Effort', 'How hard it is thinking, from low to max'],
  folder: ['Folder', 'Current project folder name (zero shell spawns)'],
  branch: ['Git branch', 'Current git branch read straight from .git/HEAD'],
  tokens: ['Tokens', 'Context window tokens used, like 128k/200k'],
  duration: ['Duration', 'How long this session has run'],
  memory: [LABELS.memory[1], 'How much of the room in this chat is used'],
  session: [LABELS.session[1], 'Your 5-hour limit'],
  week: [LABELS.week[1], 'Your weekly limit'],
  fable: [LABELS.fable[1], 'The separate weekly limit for Fable'],
  budget: [LABELS.budget[1], "Your company's spending limit. Pick Gateway under Preview to see it."],
};
export const NOT_ON = {
  session: { payg: 'API keys have no session limit', gateway: 'Gateway plans show Budget instead' },
  week: { payg: 'API keys have no weekly limit', gateway: 'Gateway plans show Budget instead' },
  fable: { payg: 'API keys have no Fable limit', pro: 'The preview hides it on Pro', gateway: 'Gateway plans show Budget instead' },
};
const FABLE_TAIL = '. Shows only after you run /juice set fable=on in Claude Code.';
export const showName = (k) => SHOW[k][0];

// A battery row's words: its note, why the preview's plan/host can't switch it on, and (Fable) what only the real login can do.
const noteOf = (k, view) => {
  const isAgy = view.host === 'antigravity';
  const why = isAgy && k === 'fable' ? 'Antigravity uses Gemini and 3P pools instead' : NOT_ON[k]?.[view.plan];
  return `${esc(SHOW[k][1])}${why ? ` · <span id="why-${k}">${esc(why)}</span>` : ''}${k === 'fable' && !isAgy && view.plan !== 'payg' && view.plan !== 'gateway' ? FABLE_TAIL : ''}`;
};

const fixedPill = ({ st, view }, k) => {
  const desc = k === 'budget' && view.host === 'antigravity'
    ? "Your company's spending limit (Claude Code Gateway plans only)."
    : SHOW[k][1];
  return `<button class="pill" type="button" data-show="${k}" aria-pressed="${st.s.show.includes(k)}" aria-describedby="d-${k}">${SHOW[k][0]}</button><span class="sr" id="d-${k}">${esc(desc)}</span>`;
};

const ICON_GRIP = '<svg viewBox="0 0 12 16" width="12" height="16" aria-hidden="true"><circle cx="3.5" cy="4" r="1.2" fill="currentColor"/><circle cx="8.5" cy="4" r="1.2" fill="currentColor"/><circle cx="3.5" cy="8" r="1.2" fill="currentColor"/><circle cx="8.5" cy="8" r="1.2" fill="currentColor"/><circle cx="3.5" cy="12" r="1.2" fill="currentColor"/><circle cx="8.5" cy="12" r="1.2" fill="currentColor"/></svg>';
const ICON_UP = '<svg viewBox="0 0 14 14" width="14" height="14" aria-hidden="true"><path d="M3.5 8.5L7 5l3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ICON_DOWN = '<svg viewBox="0 0 14 14" width="14" height="14" aria-hidden="true"><path d="M3.5 5.5L7 9l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function batRow({ st, view }, k, i, n) {
  const ok = offered(view, k), agyFable = view.host === 'antigravity' && k === 'fable', on = !agyFable && st.s.show.includes(k), name = SHOW[k][0];
  return `<div class="brow${agyFable ? ' na' : ''}" draggable="${!agyFable}" data-bat="${k}"><span class="grip" aria-hidden="true">${ICON_GRIP}</span><div class="txt"><div class="t" id="lbl-${k}">${name}</div><div class="d" id="d-${k}">${noteOf(k, view)}</div></div>`
    + `<button class="mv" type="button" data-move="${k}" data-dir="-1" aria-label="Move ${name} up"${i === 0 || agyFable ? ' disabled' : ''}>${ICON_UP}</button><button class="mv" type="button" data-move="${k}" data-dir="1" aria-label="Move ${name} down"${i === n - 1 || agyFable ? ' disabled' : ''}>${ICON_DOWN}</button>`
    + `<button class="pill tog" type="button" data-show="${k}" aria-pressed="${on}" aria-labelledby="lbl-${k}" aria-describedby="${ok ? `d-${k}` : `why-${k}`}"${ok ? '' : ' disabled'}>${agyFable ? 'N/A' : on ? 'On' : 'Off'}</button></div>`;
}

// What to show: pills for Model, Effort, Folder, Git branch, Tokens, Duration and Budget, then the four reorderable batteries.
export function showSection(a) {
  const { st } = a;
  const pills = ['model', 'effort', 'folder', 'branch', 'tokens', 'duration', 'budget'].map((k) => fixedPill(a, k)).join('');
  const orderWarn = st.s.order !== 'yours'
    ? `<div class="warn"><span>Battery order is set to ${esc(NAMES.order[st.s.order])}, so manual row order won't take effect.</span> <button type="button" data-k="order" data-v="yours">Switch to As above</button></div>`
    : '';
  return `<div class="pills" role="group" aria-label="Items and metadata">${pills}</div>${orderWarn}`
    + `<div class="brows">${st.order.map((k, i) => batRow(a, k, i, st.order.length)).join('')}</div>`;
}

export const COLOR_NAMES = ['Plenty left', 'Going fast', 'Almost empty', 'Accent'];
const swatch = (set) => set.map((c) => `<i style="background:${esc(c)}"></i>`).join('');
// How easy a colour is to read on the shown terminal: the same bar juice holds its own colours to.
export function ratioMark(hex, term) {
  const { ratio, level } = readability(hex, term);
  return { level, cls: level === 'hard' ? ' bad' : level === 'faint' ? ' faint' : '', text: `${{ hard: 'Hard to read here', faint: 'A little faint', ok: 'Easy to read' }[level]} (${ratio.toFixed(1)}:1)` };
}
export const ownSwatch = (st, term) => swatch(st.customs[term]);

// Colours: the 14 sets, then Make your own with its four pickers once chosen.
export function colourSection({ st, view }) {
  const t = termOf(st.s, view), own = typeof st.s.colors === 'object';
  const sets = Object.entries(PRESETS).map(([id, p]) => `<button class="pill col" type="button" data-preset="${id}" aria-pressed="${st.s.colors === id}" title="${esc(p.note)}"><span class="sw" aria-hidden="true">${swatch(p[t])}</span>${esc(p.name)}</button>`).join('');
  const mine = `<button class="own" type="button" data-preset="custom" aria-pressed="${own}"><span class="wheel" aria-hidden="true"></span><span class="ot"><b>Make your own colours</b><small>Pick each of the four colours yourself</small></span><span class="sw big" aria-hidden="true" data-ownsw>${ownSwatch(st, t)}</span></button>`;
  const pickers = own ? `<div class="custom"><div class="customhead"><p class="note" id="customfor">Your own colours for the ${t} terminal</p>${st.s.terminal === 'auto' ? seg('Edit palette for', 'term', [['dark', 'Dark'], ['light', 'Light']], view.term) : ''}</div>${COLOR_NAMES.map((name, i) => {
    const hex = st.customs[t][i], m = ratioMark(hex, t);
    return `<div class="cp"><input type="color" id="custom-${i}" data-custom="${i}" value="${esc(hex)}" aria-label="${name} colour"><span class="cl"><label for="custom-${i}">${name}</label><span class="hexrow"><input type="text" class="hex" data-hex="${i}" value="${esc(hex)}" aria-label="${name} hex" maxlength="7" spellcheck="false" autocomplete="off"><button type="button" class="fixc" data-fixc="${i}" aria-label="Auto-fix ${name} contrast"${m.level === 'ok' ? ' hidden' : ''}>Fix</button></span><span class="ratio${m.cls}" data-ratio="${i}">${m.text}</span></span></div>`;
  }).join('')}</div>` : '';
  return `<div class="cols" role="group" aria-label="Colour presets">${sets}</div>${mine}${pickers}`;
}

// ---------- Battery style, Layout and More settings ----------
const LAYOUT_NOTES = {
  bar: 'Compact, the number with each battery',
  segments: 'Five bars, like an old phone',
  focus: 'The one to watch gets the spotlight',
  panel: 'One row each, everything spelled out',
  pills: 'Rounded capsules that fill with colour when they need you',
  tank: 'Shows what is left, like a fuel gauge',
  stack: 'Context on top, batteries below—for split panes and tmux',
};
export const BATTERY_HINT = 'How the batteries are drawn, or a shape instead.';
const STYLE_NAMES = STYLE_LAYOUTS.length > 2
  ? `${STYLE_LAYOUTS.slice(0, -1).map((id) => NAMES.layout[id]).join(', ')} and ${NAMES.layout[STYLE_LAYOUTS.at(-1)]}`
  : STYLE_LAYOUTS.map((id) => NAMES.layout[id]).join(' and ');

export const DETAILS = [
  ['order', 'Battery order', 'Keep the order above, or let the batteries move as things change'],
  ['cost', 'Cost', "Auto shows it only on an API key, where you really pay it. On Pro and Max it's only what the chat would have cost."],
  ['ends', 'Battery ends', 'Automatic picks Rounded in VS Code, Kitty, WezTerm and Ghostty, and Plain elsewhere.'],
  ['marks', 'Warning marks', 'How a battery says it needs you: ! and !!, a face, a shape, or a coloured edge'],
  ['refills', 'Reset times', 'Always show them, or only when something needs attention'],
  ['clock', 'Clock format', 'Show reset and run-out times in 12-hour AM/PM or 24-hour time'],
  ['resets', 'Reset wording', 'Smart switches between countdown and day/time; pick one to keep it fixed'],
  ['alerts', 'Warning sensitivity', 'Early warns sooner (handy for 1M contexts); Relaxed stays calm longer'],
  ['motion', 'Motion', 'Still draws once. Animated climbs every second in Claude Code (~1/6 CPU core per window). Stays still on Antigravity.'],
  ['terminal', "Your terminal's theme", 'Automatic follows your host theme. Pick Light if the text is hard to read on a light background'],
  ['truecolor', 'Colour depth', 'Force full 24-bit colour over ssh or tmux, or 256 colours for older terminals'],
];
const LABEL = { marks: { classic: 'Classic (! and !!)' }, clock: { auto: 'Auto (12h)' } };
const optName = (k, v) => LABEL[k]?.[v] ?? NAMES[k][v];

// Battery style: the six skins and twenty shapes, each drawn once in the current layout (Status bar when the layout draws its own).
export function styleSection({ st, view }) {
  const s = st.s, dimmed = !STYLE_LAYOUTS.includes(s.layout), gview = { ...view, plan: 'max' };
  const sample = (id) => lineHtml({ ...s, show: ['session'], refills: 'warnings', layout: dimmed ? 'bar' : s.layout, battery: id }, gview, 60);
  const tile = (id) => `<button class="tile${termOf(s, view) === 'light' ? ' light' : ''}" type="button" data-k="battery" data-v="${id}" aria-pressed="${s.battery === id}"${dimmed ? ' disabled' : ''}><span class="t" aria-hidden="true">${sample(id)}</span><span class="n">${esc(NAMES.battery[id])}</span></button>`;
  const group = (label, ids) => `<div class="glab${dimmed ? ' dim' : ''}">${label}</div><div class="grid${dimmed ? ' dim' : ''}" role="group" aria-label="${label}"${dimmed ? ' aria-describedby="hint-battery"' : ''}>${ids.map(tile).join('')}</div>`;
  const note = dimmed
    ? `<div class="warn"><span id="hint-battery">${BATTERY_HINT} ${NAMES.layout[s.layout]} keeps its own shapes${hidesStyle(s) ? ', so your pick is kept but not shown' : ''}. Only ${STYLE_NAMES} draw these.</span> <button type="button" data-k="layout" data-v="bar">Switch to Status bar</button></div>`
    : `<p class="note" id="hint-battery">${BATTERY_HINT} Classic is the old flat look</p>`;
  return `${note}${group('Battery', CHOICES.battery.filter((id) => !FORM_IDS.includes(id)))}${group('Shape', CHOICES.battery.filter((id) => FORM_IDS.includes(id)))}`;
}

// Layout: seven tiles, each the real line drawn in that layout with two batteries, and its note.
export function layoutSection({ st, view }) {
  const s = st.s, gview = { ...view, plan: 'max' };
  return `<div class="grid" role="group" aria-label="Layout choices">${CHOICES.layout.map((id) => `<button class="tile lay${termOf(s, view) === 'light' ? ' light' : ''}" type="button" data-k="layout" data-v="${id}" aria-pressed="${s.layout === id}" aria-describedby="ln-${id}"><span class="t" aria-hidden="true">${lineHtml({ ...s, layout: id, show: id === 'stack' ? ['model', 'branch', 'session', 'week'] : ['session', 'week'], refills: 'warnings' }, gview, id === 'stack' ? 120 : 60)}</span><span class="n">${esc(NAMES.layout[id])}${id === DEFAULTS.layout ? ' <small>Default</small>' : ''}</span><span class="sub" id="ln-${id}">${LAYOUT_NOTES[id]}</span></button>`).join('')}</div>`;
}

const pseg = (attr, label, items, on, disabled = []) => `<div class="seg" role="group" aria-label="${label}">${items.map(([v, t]) => `<button type="button" data-${attr}="${v}" aria-pressed="${on === v}"${disabled.includes(v) ? ' disabled title="Claude Code only"' : ''}>${t}</button>`).join('')}</div>`;
const MODEL_GROUPS = [
  ['Claude Code', ['Opus 5.5', 'Sonnet 5.5', 'Fable 5.1', 'Haiku 5.5']],
  ['Antigravity CLI', ['Gemini 4 Neon', 'Gemini 4 Carbon']],
];
// More settings: one row per detail with its hint, then the Preview group (it changes what the page shows, never the command).
export function moreSection({ st, view, allOpen = false }) {
  const s = st.s;
  const rows = DETAILS.map(([k, t, d]) => `<div class="drow"><div class="rh"><b id="row-${k}">${t}</b><small id="hint-${k}">${d}</small></div><div class="seg" role="group" aria-labelledby="row-${k}" aria-describedby="hint-${k}">${CHOICES[k].map((v) => `<button type="button" data-k="${k}" data-v="${v}" aria-pressed="${s[k] === v}">${optName(k, v)}</button>`).join('')}</div></div>`).join('');
  const prow = (t, hint, ctl) => `<div class="drow"><div class="rh"><b>${t}</b><small>${hint}</small></div>${ctl}</div>`;
  const fontOpts = Object.entries(FONTS).map(([id, f]) => `<option value="${id}"${view.font === id ? ' selected' : ''}>${esc(f.name)}</option>`).join('');
  const modelOpts = MODEL_GROUPS.map(([grp, list]) => `<optgroup label="${esc(grp)}">${list.map((m) => `<option${m === view.model ? ' selected' : ''}>${esc(m)}</option>`).join('')}</optgroup>`).join('');
  const preview = `<h4 class="pg">Preview <small>changes what you see here, not the command</small></h4>`
    + prow('Host', 'Preview for Claude Code or Antigravity CLI', pseg('phost', 'Host', [['claude', 'Claude Code'], ['antigravity', 'Antigravity']], view.host))
    + prow('Numbers', 'Which sample the batteries show', pseg('pstate', 'Numbers', [['quiet', 'Batteries full'], ['busy', 'Running low'], ['trouble', 'Almost out']], view.state))
    + prow('Plan', 'Which limits the preview has', pseg('pplan', 'Plan', [['pro', 'Pro'], ['max', 'Max'], ['gateway', 'Gateway'], ['payg', 'API key']], view.plan, view.host === 'antigravity' ? ['gateway'] : []))
    + prow('Model', 'Which model the preview names', `<select id="pmodel" data-pmodel aria-label="Model">${modelOpts}</select>`)
    + prow('Preview font', 'Self-hosted developer fonts (preview only)', `<select id="pfont" data-pfont aria-label="Preview font">${fontOpts}</select>`)
    + prow('Sample badge', 'Preview how a badge fits beside your batteries', pseg('pbadge', 'Sample badge', [['off', 'Off'], ['on', 'On']], view.badge ? 'on' : 'off'))
    + prow('Window width', 'Preset width or drag the slider under the hero', pseg('pwidth', 'Window width', [['small', 'Small'], ['medium', 'Medium'], ['wide', 'Wide']], view.cols ? '' : view.width));
  return `${rows}${preview}<details class="all"${allOpen ? ' open' : ''}><summary>Show all the settings</summary><pre id="json">${esc(JSON.stringify(s, null, 2))}</pre></details>`;
}
