import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, LAYOUT_IDS, PRESET_IDS, LOOKS, sanitize, applySet, toCommand, encodeLink, parseLink, parseLinkWithWarnings, CUSTOMIZER_URL, BATTERY_IDS, SHOW_IDS, NAMES, CHOICES, cleanBadgeLabel } from '../plugin/src/schema.js';

const A = { plentyLeft: '#11AA22', goingFast: '#223344', almostEmpty: '#abcdef', accent: '#000000' };
const custom = { dark: A, light: { ...A, accent: '#ffffff' } };

test('ids and url', () => {
  assert.deepEqual(LAYOUT_IDS, ['bar', 'segments', 'focus', 'panel', 'pills', 'tank', 'stack']);
  assert.deepEqual(PRESET_IDS, ['claude', 'frost', 'calm', 'safe', 'bold', 'ocean', 'midnight', 'vampire', 'candy', 'forest', 'sunset', 'solar', 'rose', 'terminal']);
  assert.match(CUSTOMIZER_URL, /^https:\/\//);
});

test('motion is off unless chosen', () => {
  assert.equal(DEFAULTS.motion, 'off');
  assert.equal(applySet(DEFAULTS, ['motion=on']).settings.motion, 'on');
  const bad = applySet(DEFAULTS, ['motion=fast']);
  assert.equal(bad.settings.motion, 'off');
  assert.equal(bad.warnings.length, 1);
});

test('sanitize defaults and unknown keys', () => {
  assert.deepEqual(sanitize({}, { allowBadges: true }).settings, DEFAULTS);
  const r = sanitize({ layout: 'xyz', foo: 1 }, { allowBadges: true });
  assert.equal(r.settings.layout, 'bar');
  assert.ok(!('foo' in r.settings));
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /layout/);
});

test('a 1.6.0 juice.json with the Fuse layout draws Status bar and keeps the rest', () => {
  const r = sanitize({ layout: 'fuse', colors: 'ocean', battery: 'pie' }, { allowBadges: true });
  assert.equal(r.settings.layout, 'bar');
  assert.equal(r.settings.colors, 'ocean');
  assert.equal(r.settings.battery, 'pie');
  // Its own sentence: Fuse is gone for good, so no "a newer juice may know it".
  assert.deepEqual(r.warnings, ['layout: Fuse was removed in 1.7.0, using Status bar. Type /juice set layout=bar to clear this.']);
});

test('sanitize non-objects give defaults', () => {
  for (const x of [null, 'x', 5, []]) assert.deepEqual(sanitize(x, { allowBadges: true }).settings, DEFAULTS);
});

test('sanitize show', () => {
  const r = sanitize({ show: ['week', 'memory', 'week', 'nope'] }, { allowBadges: true });
  assert.deepEqual(r.settings.show, ['week', 'memory']);
  assert.deepEqual(sanitize({ show: 'week' }, { allowBadges: true }).settings.show, DEFAULTS.show);
});

test('sanitize colours', () => {
  assert.deepEqual(sanitize({ colors: custom }, { allowBadges: true }).settings.colors, custom);
  assert.equal(sanitize({ colors: 'bold' }, { allowBadges: true }).settings.colors, 'bold');
  const bad = sanitize({ colors: { dark: { ...A, accent: '#12345' }, light: A } }, { allowBadges: true });
  assert.equal(bad.settings.colors, 'claude');
  assert.equal(bad.warnings.length, 1);
  assert.equal(sanitize({ colors: 'nope' }, { allowBadges: true }).settings.colors, 'claude');
  // The customizer draws colours into its page, so anything after the six hex digits must be refused: a share link
  // with this colour would otherwise run code on the public page.
  for (const evil of ['#000000"><img src=x onerror=alert(1)>', '#000000 ', ' #000000', '#00000g', 'red']) {
    assert.equal(sanitize({ colors: { dark: { ...A, accent: evil }, light: A } }, { allowBadges: false }).settings.colors, 'claude', evil);
  }
});

test('sanitize other enums fall back', () => {
  const r = sanitize({ cost: 'x', ends: 'x', terminal: 'x', refills: 'x', clock: 'x', resets: 'x', alerts: 'x', fable: 'x' }, { allowBadges: true });
  assert.deepEqual(r.settings, { ...DEFAULTS, fable: 'off' }, 'a mistyped fable falls back to off, never auto');
  assert.equal(r.warnings.length, 8);
  const old = sanitize({ futureKey: '24h' }, { allowBadges: true });
  assert.deepEqual([old.settings, old.warnings], [DEFAULTS, []], 'an unknown key is ignored quietly');
  assert.equal(sanitize({ clock: '24h', resets: 'countdown', alerts: 'early' }, { allowBadges: true }).settings.clock, '24h');
});

test('sanitize badges', () => {
  const x = { badges: [{ command: 'echo hi' }] };
  assert.deepEqual(sanitize(x, { allowBadges: false }).settings.badges, []);
  assert.deepEqual(sanitize(x, { allowBadges: true }).settings.badges, [{ command: 'echo hi' }]);
  const bad = sanitize({ badges: [{ command: '' }, { command: 'a'.repeat(501) }, { command: 'echo \0bad' }, { command: 5 }, 'x', { command: 'ok', label: '\x1b]0;x\x07OK\n2' }] }, { allowBadges: true });
  assert.deepEqual(bad.settings.badges, [{ command: 'ok', label: 'OK 2' }]);
  assert.equal(cleanBadgeLabel('\x1b[31mHi\x1b[0m\tthere'), 'Hi there');
  assert.equal(cleanBadgeLabel('\x1b[31m   \x1b[0m'), undefined);
});

test('applySet', () => {
  const r = applySet(DEFAULTS, ['layout=panel', 'ends=plain']);
  assert.deepEqual(r.changed, ['layout', 'ends']);
  assert.equal(r.settings.layout, 'panel');
  assert.equal(DEFAULTS.layout, 'bar');
  assert.deepEqual(applySet(DEFAULTS, ['layout=bar']).changed, []);
  assert.deepEqual(applySet(DEFAULTS, ['show=week,memory,week']).settings.show, ['week', 'memory']);
  assert.throws(() => applySet(DEFAULTS, ['badges=x']), { message: 'Badges can only be added with /juice badges add' });
});

const LOOK_KEYS = ['layout', 'show', 'order', 'colors', 'cost', 'refills', 'ends'];

test('Sand sets the sand battery and any other look undoes it, even by hand, but other batteries stay', () => {
  assert.equal(LOOKS.find((l) => l.id === 'sand').set.battery, 'sand');
  const sand = applySet(DEFAULTS, ['look=sand']).settings;
  assert.equal(sand.battery, 'sand');
  assert.equal(applySet(sand, ['look=juice']).settings.battery, DEFAULTS.battery);
  assert.equal(applySet({ ...DEFAULTS, battery: 'outline' }, ['look=juice']).settings.battery, 'outline');
  assert.equal(applySet({ ...DEFAULTS, battery: 'sand' }, ['look=juice']).settings.battery, DEFAULTS.battery);
});

test('looks: eighteen, each sets the seven look keys (Sand and Pulse add battery) to valid values', () => {
  assert.deepEqual(LOOKS.map((l) => l.id), ['juice', 'basics', 'spotlight', 'everything', 'retro', 'quiet', 'nightowl', 'easy', 'colorblind', 'anywhere', 'costwatch', 'fablefirst', 'capsule', 'roadtrip', 'sand', 'split', 'dev', 'pulse']);
  for (const l of LOOKS) {
    assert.ok(l.name && l.note, l.id);
    assert.deepEqual(Object.keys(l.set).sort(), [...LOOK_KEYS, ...(l.id === 'sand' || l.id === 'pulse' ? ['battery'] : [])].sort(), l.id);
    const r = sanitize(l.set, { allowBadges: false });
    assert.deepEqual(r.warnings, [], l.id);
    for (const k of LOOK_KEYS) assert.deepEqual(r.settings[k], l.set[k], `${l.id}.${k}`);
  }
  const juice = LOOKS.find((l) => l.id === 'juice').set;
  for (const k of LOOK_KEYS) assert.deepEqual(juice[k], DEFAULTS[k], k);
});

test('applySet look: sets the six keys, leaves the rest, later pairs win', () => {
  const quiet = LOOKS.find((l) => l.id === 'quiet').set;
  const start = { ...DEFAULTS, terminal: 'light', fable: 'off' };
  const r = applySet(start, ['look=quiet']);
  for (const k of LOOK_KEYS) assert.deepEqual(r.settings[k], quiet[k], k);
  assert.equal(r.settings.terminal, 'light');
  assert.equal(r.settings.fable, 'off');
  assert.deepEqual(r.changed, ['show', 'colors', 'refills']);
  assert.equal(applySet(start, ['look=quiet', 'colors=ocean']).settings.colors, 'ocean');
  const back = applySet(r.settings, ['look=juice']);
  for (const k of LOOK_KEYS) assert.deepEqual(back.settings[k], DEFAULTS[k], k);
  back.settings.show.push('x');
  assert.ok(!LOOKS.find((l) => l.id === 'juice').set.show.includes('x'), 'look data must not be shared');
});

test('applySet unknown look keeps settings and warns', () => {
  const r = applySet(DEFAULTS, ['look=nope']);
  assert.deepEqual(r.changed, []);
  assert.deepEqual(r.settings, DEFAULTS);
  assert.match(r.warnings[0], /look: 'nope' isn't a look/);
});

test('applySet bad values and keys keep current value', () => {
  const r = applySet(DEFAULTS, ['layout=xyz', 'nope=1', 'noequals', 'ends=plain']);
  assert.equal(r.settings.layout, 'bar');
  assert.deepEqual(r.changed, ['ends']);
  assert.equal(r.warnings.length, 3);
  assert.deepEqual(applySet(DEFAULTS, ['show=nope']).changed, []);
  assert.equal(applySet(DEFAULTS, ['colors=dark:#12,#1,#1,#1/light:#1']).settings.colors, 'claude');
});

test('applySet: an unknown key says to update juice, like a bad value does', () => {
  const [w] = applySet(DEFAULTS, ['marks2=on']).warnings;
  assert.match(w, /^marks2=on: not a setting\./);
  assert.match(w, /update juice: type \/plugin, update juice, restart Claude Code\.$/);
  const [agyKey] = applySet(DEFAULTS, ['marks2=on'], { hostName: 'Antigravity' }).warnings;
  assert.match(agyKey, /update juice: type \/plugin, update juice, restart Antigravity\.$/);
  const [agyVal] = applySet(DEFAULTS, ['layout=nope'], { hostName: 'Antigravity' }).warnings;
  assert.match(agyVal, /update juice: type \/plugin, update juice, restart Antigravity\.$/);
});

test('applySet colours', () => {
  assert.equal(applySet(DEFAULTS, ['colors=calm']).settings.colors, 'calm');
  const w = 'colors=dark:#11aa22,#223344,#abcdef,#000000/light:#11aa22,#223344,#abcdef,#ffffff';
  assert.deepEqual(applySet(DEFAULTS, [w]).settings.colors, {
    dark: { plentyLeft: '#11aa22', goingFast: '#223344', almostEmpty: '#abcdef', accent: '#000000' },
    light: { plentyLeft: '#11aa22', goingFast: '#223344', almostEmpty: '#abcdef', accent: '#ffffff' },
  });
});

// Audit (1.4.1): your own colours were saved without a word even when they vanish into the background, and Dark: failed.
test('applySet says when your own colour is hard to read, and takes Dark: as well as dark:', () => {
  const good = '#7fd8a0,#f3c467,#ff7f86,#e2885f', goodLight = '#1c874c,#a6680a,#d0394a,#b85932';
  assert.deepEqual(applySet(DEFAULTS, [`colors=dark:${good}/light:${goodLight}`]).warnings, []);
  const mixed = applySet(DEFAULTS, [`colors=Dark:${good}/LIGHT: ${goodLight}`]);
  assert.deepEqual(mixed.warnings, []);
  assert.equal(mixed.settings.colors.light.plentyLeft, '#1c874c');
  // Dark grey on a dark terminal, and a pale yellow on a light one.
  const r = applySet(DEFAULTS, [`colors=dark:${good.replace('#7fd8a0', '#333333')}/light:${goodLight.replace('#a6680a', '#e0c060')}`]);
  assert.equal(r.settings.colors.dark.plentyLeft, '#333333', 'still saved: they are your colours');
  assert.equal(r.warnings.length, 2, r.warnings.join('\n'));
  assert.match(r.warnings[0], /^colors: your dark .*#333333 is hard to read .*\(1\.\d:1/);
  assert.match(r.warnings[1], /#e0c060.*light/);
  assert.match(applySet(DEFAULTS, ['colors=dark:#12,#1,#1,#1/light:#1']).warnings[0], /6-digit/);
});

test('marks is a setting: classic by default, saved, sent and kept by looks', () => {
  assert.equal(DEFAULTS.marks, 'classic');
  assert.deepEqual(CHOICES.marks, ['classic', 'faces', 'shapes', 'spine']);
  assert.deepEqual(Object.keys(NAMES.marks), CHOICES.marks, 'one name per id');
  assert.deepEqual(Object.values(NAMES.marks), ['! and !!', 'Faces', 'Shapes', 'Spine']);
  assert.equal(applySet(DEFAULTS, ['marks=faces']).settings.marks, 'faces');
  assert.deepEqual(applySet(DEFAULTS, ['marks=spine']).warnings, []);
  assert.equal(applySet(DEFAULTS, ['marks=face']).settings.marks, 'classic', 'a misspelt value keeps the old one');
  assert.match(applySet(DEFAULTS, ['marks=face']).warnings[0], /^marks: 'face' isn't valid, keeping 'classic'\. Use one of: classic, faces, shapes, spine\. If it's new, update juice: type \/plugin/);
  assert.match(sanitize({ marks: 'face' }, { allowBadges: false }).warnings[0], /^marks: 'face' isn't valid, using 'classic'\. Use one of: classic, faces, shapes, spine\.$/);
  const old = sanitize({ layout: 'bar' }, { allowBadges: false });
  assert.equal(old.settings.marks, 'classic', 'a 1.6.x file has no marks');
  assert.deepEqual(old.warnings, []);
  assert.equal(sanitize({ marks: 'nope' }, { allowBadges: false }).settings.marks, 'classic');
  assert.match(toCommand({ ...DEFAULTS }), / battery=glossy marks=classic refills=always$/);
  assert.equal(applySet(DEFAULTS, ['marks=classic']).settings.marks, 'classic');
  assert.equal(applySet(DEFAULTS, ['look=retro']).settings.marks, DEFAULTS.marks, 'a look leaves marks alone');
});

test('toCommand', () => {
  // The public page starts at Automatic: pasting a look from it keeps the person's own terminal colour.
  // Still, too: it starts at Still, and pasting must not undo the "/juice set motion=on" they chose earlier.
  assert.equal(toCommand(DEFAULTS), '/juice set layout=bar show=model,effort,memory,session,fable,week,budget order=yours cost=auto colors=claude ends=auto battery=glossy marks=classic refills=always');
  const mine = applySet({ ...DEFAULTS, fable: 'on', terminal: 'light', motion: 'on' }, toCommand(DEFAULTS).split(' ').slice(2)).settings;
  assert.deepEqual([mine.fable, mine.terminal, mine.motion], ['on', 'light', 'on'], 'neither their fable, terminal nor motion choice is undone');
  assert.match(toCommand(DEFAULTS, { motionChosen: true }), / motion=off$/, 'choosing Still on the page does say so');
  // Choosing Automatic on the page does say so, and undoes Light.
  const chosen = applySet({ ...DEFAULTS, terminal: 'light' }, toCommand(DEFAULTS, { terminalChosen: true }).split(' ').slice(2)).settings;
  assert.equal(chosen.terminal, 'auto');
  assert.match(toCommand({ ...DEFAULTS, terminal: 'light' }), /terminal=light/);
  assert.doesNotMatch(toCommand({ ...DEFAULTS, fable: 'on' }), /fable=/);
});

test('an all-wrong show= list says which names are right, in plain words', () => {
  const w = applySet(DEFAULTS, ['show=sesion,weekly']).warnings.join();
  assert.match(w, /'sesion', 'weekly' isn't a battery name .*Weekly is "week".*so nothing changed/);
  assert.doesNotMatch(w, /\[/, 'no raw JSON');
});

test('toCommand round-trips through applySet, custom colours too (everything but fable)', () => {
  const s = { ...DEFAULTS, layout: 'focus', show: ['week', 'model'], order: 'fullest', cost: 'on', colors: { dark: A, light: custom.light }, ends: 'round', battery: 'pace', terminal: 'light', refills: 'warnings', motion: 'on', fable: 'off' };
  const lower = applySet(DEFAULTS, toCommand(s).split(' ').slice(2)).settings;
  assert.deepEqual(lower, { ...sanitize(s, { allowBadges: true }).settings, fable: DEFAULTS.fable });
  assert.equal(toCommand(s).split(' ').length, 13);
});

test('a share link never switches on Fable, which reads the login', () => {
  const raw = JSON.parse(atob(encodeLink({ ...DEFAULTS, fable: 'on' }).replace(/-/g, '+').replace(/_/g, '/')));
  assert.equal('fable' in raw, false);
  const crafted = btoa(JSON.stringify({ fable: 'on', layout: 'panel' })).replace(/=+$/, '');
  assert.deepEqual([parseLink(crafted).fable, parseLink(crafted).layout], ['auto', 'panel']);
});

test('a misspelt battery name is left out with a warning, never silently', () => {
  const r = applySet(DEFAULTS, ['show=memory,sesion']);
  assert.deepEqual(r.settings.show, ['memory']);
  assert.match(r.warnings.join(), /'sesion' isn't a battery name/);
  assert.match(sanitize({ show: ['week', 'wekly'] }, { allowBadges: true }).warnings.join(), /'wekly' isn't a battery name/);
  assert.deepEqual(applySet(DEFAULTS, ['show=memory,session']).warnings, []);
});

test('links', () => {
  const s = { ...DEFAULTS, layout: 'panel', colors: custom, badges: [{ command: 'echo hi' }] };
  const p = encodeLink(s);
  assert.match(p, /^[A-Za-z0-9_-]+$/);
  const want = { ...s, badges: [] };
  assert.deepEqual(parseLink(p), want);
  assert.deepEqual(parseLink('#c=' + p), want);
  for (const bad of ['###', '', undefined]) assert.throws(() => parseLink(bad), String(bad));
  // Valid data that isn't a set of settings (1, "x", [], null) is a broken link too, so the page keeps what was saved.
  for (const v of [1, 'x', [], null]) assert.throws(() => parseLink(btoa(JSON.stringify(v))), JSON.stringify(v));
  assert.deepEqual(parseLink(encodeLink({ ...DEFAULTS, show: ['model', 'ünï'] })).show, ['model']);
});

test('links never carry badges: not in what juice writes, and not taken from a hand-built one', () => {
  const raw = JSON.parse(atob(encodeLink({ ...DEFAULTS, badges: [{ command: 'echo secret' }] }).replace(/-/g, '+').replace(/_/g, '/')));
  assert.equal('badges' in raw, false, 'the shared URL itself holds no badge commands');
  const evil = btoa(JSON.stringify({ badges: [{ command: 'rm -rf /' }] })).replace(/=+$/, '');
  assert.deepEqual(parseLink(evil).badges, []);
});

test('applySet ignores prototype names and bare words without throwing', () => {
  for (const p of ['constructor=x', '__proto__=x', 'toString=x', 'hasOwnProperty=x', 'valueOf=x', 'badgess', 'bare', '=x']) {
    const r = applySet(DEFAULTS, [p]);
    assert.deepEqual(r.changed, [], p);
    assert.equal(r.warnings.length, 1, p);
    assert.deepEqual(Object.keys(r.settings), Object.keys(DEFAULTS), p);
  }
});

// The /juice skill can't run code to look these up, so its lists must match the code exactly.
test('the /juice skill numbers the looks and names the colour sets exactly as the code does', async () => {
  const { readFileSync } = await import('node:fs');
  const { PRESETS } = await import('../plugin/src/render/palette.js');
  const skill = readFileSync(new URL('../plugin/skills/juice/SKILL.md', import.meta.url), 'utf8');
  const numbered = /numbered list: ([^(]+?) \(/.exec(skill)[1].split(', ').map((x) => x.split(' ')[1]);
  assert.deepEqual(numbered, LOOKS.map((l) => l.id));
  for (const id of PRESET_IDS) assert.ok(skill.includes(`${id} (${PRESETS[id].name}`), `colour set ${id} (${PRESETS[id].name}) is not named in the skill`);
});

// Every "key: a, b, c" list in the skill is the set of values juice accepts for that key, no more and no fewer.
test('the /juice skill lists exactly the values the code accepts for every key', async () => {
  const { readFileSync } = await import('node:fs');
  const skill = readFileSync(new URL('../plugin/skills/juice/SKILL.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const listed = (key) => {
    const line = new RegExp(`^   - ${key}[ ,:].*$`, 'm').exec(skill)?.[0];
    assert.ok(line, `no "${key}" line in the skill`);
    if (key === 'show') return /from ([a-z,]+)/.exec(line)[1].split(',');
    let v = line.slice(line.indexOf(': ') + 2);
    while (/\([^()]*\)/.test(v)) v = v.replace(/\([^()]*\)/g, '');
    return v.split('.')[0].split(',').map((x) => /[a-z0-9]+$/.exec(x.trim())?.[0]).filter(Boolean);
  };
  // The accepted values come from the warning a wrong one gets: it lists the table that checks them.
  const accepted = (key) => /Use one of: ([^.]+)\./.exec(applySet(DEFAULTS, [`${key}=zzz`]).warnings[0])[1].split(', ');
  for (const key of ['layout', 'order', 'cost', 'ends', 'battery', 'terminal', 'truecolor', 'refills', 'clock', 'resets', 'alerts', 'fable', 'motion']) assert.deepEqual([...listed(key)].sort(), accepted(key).sort(), key);
  assert.deepEqual(listed('show'), [...SHOW_IDS], 'show');
  assert.deepEqual([...listed('colors')].sort(), [...PRESET_IDS].sort(), 'colors');
});

// A command the skill tells Claude to run must be allowed, or the person gets a permission prompt mid-chat.
// The few that change things or print secrets are meant to ask, so they must not be allowed.
test('every juice command the /juice skill runs matches its allowed-tools line, except the ones that must ask', async () => {
  const { readFileSync } = await import('node:fs');
  const skill = readFileSync(new URL('../plugin/skills/juice/SKILL.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const allowed = /^allowed-tools: (.*)$/m.exec(skill)[1].split(/, (?=Bash\(|PowerShell\()/);
  const PREFIX = 'node "${CLAUDE_PLUGIN_ROOT}/bin/juice.js"';
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const ok = (tool, cmd) => allowed.some((a) => a.startsWith(`${tool}(`) && new RegExp(`^${a.slice(tool.length + 1, -1).split('*').map(esc).join('.*')}$`).test(cmd));
  const MUST_ASK = ['setup --yes', 'badges list --show', 'badges add', 'badges remove'];
  const body = skill.slice(skill.indexOf('\n---', 4));
  const spans = [...body.matchAll(/`JUICE ([^`]+)`/g)].map((m) => m[1]).filter((x) => !x.startsWith('<that'));
  assert.ok(spans.length >= 8, `only ${spans.length} commands found`);
  for (const rest of spans) {
    const ask = MUST_ASK.some((a) => rest.startsWith(a));
    for (const tool of ['Bash', 'PowerShell']) assert.equal(ok(tool, `${PREFIX} ${rest}`), !ask, `${tool}: JUICE ${rest}`);
  }
  for (const tool of ['Bash', 'PowerShell']) {
    for (const sub of ['get', 'looks', 'status', 'export', 'customize', 'setup', 'restore', 'doctor', 'badges list']) {
      assert.ok(ok(tool, `${PREFIX} ${sub}`), `${tool}: ${sub}`);
    }
    for (const mustAsk of ['reset', 'reset --yes', 'import #c=abc', 'import #c=abc --yes']) {
      assert.equal(ok(tool, `${PREFIX} ${mustAsk}`), false, `${tool}: ${mustAsk} must ask`);
    }
  }
  assert.ok(ok('Bash', 'node --version') && ok('PowerShell', 'node --version'));
});

test('battery setting: default glossy, all twenty-six ids accepted, junk falls back with a warning', () => {
  assert.deepEqual(BATTERY_IDS, ['glossy', 'classic', 'outline', 'hot', 'liquid', 'pace', 'pie', 'sand', 'slider', 'race', 'lives', 'dots', 'chevrons', 'ruler', 'clock', 'led', 'blocks', 'twin', 'tiers', 'forecast', 'redline', 'fire', 'spark', 'vu', 'fuse', 'ascii']);
  assert.equal(sanitize({}, {}).settings.battery, 'glossy');
  for (const id of BATTERY_IDS) assert.equal(sanitize({ battery: id }, {}).settings.battery, id);
  const bad = sanitize({ battery: 'shiny' }, {});
  assert.equal(bad.settings.battery, 'glossy');
  assert.equal(bad.warnings.length, 1);
  assert.match(bad.warnings[0], /battery/);
  assert.equal(applySet(DEFAULTS, ['battery=outline']).settings.battery, 'outline');
  assert.match(toCommand(DEFAULTS), / battery=glossy/);
  assert.equal(applySet({ ...DEFAULTS, battery: 'pace' }, ['look=retro']).settings.battery, 'pace');
});

// A style picked in a layout that draws its own shapes changed nothing on screen, with no word why (1.1.0).
test('battery set in a layout that keeps its own shapes says so; bar, focus and stack say nothing', () => {
  for (const layout of ['segments', 'panel', 'pills', 'tank']) {
    const { warnings, settings } = applySet({ ...DEFAULTS, layout }, ['battery=outline']);
    assert.equal(settings.battery, 'outline', layout);
    assert.equal(warnings.length, 1, layout);
    assert.match(warnings[0], /^battery: .*layout=bar/, layout);
  }
  for (const layout of ['bar', 'focus', 'stack']) assert.deepEqual(applySet({ ...DEFAULTS, layout }, ['battery=outline']).warnings, [], layout);
  assert.deepEqual(applySet({ ...DEFAULTS, layout: 'segments' }, ['battery=outline', 'layout=bar']).warnings, []);
  assert.deepEqual(applySet({ ...DEFAULTS, layout: 'segments' }, ['colors=ocean']).warnings, []);
  // The customizer's command always carries battery=; pasting a Retro look must not warn about a style nobody picked.
  const retro = { ...DEFAULTS, ...LOOKS.find((l) => l.id === 'retro').set };
  assert.deepEqual(applySet(DEFAULTS, toCommand(retro).split(' ').slice(2)).warnings, []);
  // A look that moves a chosen style to a layout that ignores it says so too; the default style stays quiet.
  assert.match(applySet({ ...DEFAULTS, battery: 'pie' }, ['look=retro']).warnings.join(), /^battery: your 'pie' style won't show.*layout=bar/);
  assert.deepEqual(applySet(DEFAULTS, ['look=retro']).warnings, []);
  // Quiet: going back to the default, a style already hidden moving between hidden layouts, a key set and set back.
  const quiet = (s, a) => assert.deepEqual(applySet({ ...DEFAULTS, ...s }, a).warnings, [], a.join(' '));
  quiet({ battery: 'hot', layout: 'panel' }, ['battery=glossy']);
  quiet({ battery: 'hot' }, ['layout=panel', 'battery=glossy']);
  quiet({ battery: 'classic', layout: 'segments' }, ['layout=panel']);
  quiet({ battery: 'hot', layout: 'panel' }, ['layout=bar', 'layout=panel']);
  quiet({}, ['battery=hot', 'battery=glossy', 'layout=panel']);
  assert.deepEqual(applySet({ ...DEFAULTS, layout: 'panel' }, ['layout=bar', 'layout=panel']).changed, []);
});

test('a wrong value lists the right ones, built from the table that checks them', () => {
  const w = (pair) => applySet(DEFAULTS, [pair]).warnings[0];
  assert.match(w('layout=nope'), new RegExp(`Use one of: ${LAYOUT_IDS.join(', ')}\\.`));
  assert.match(w('motion=maybe'), /Use one of: off, on\./);
  assert.match(w('cost=x'), /Use one of: auto, on, off\./);
  assert.match(w('look=nope'), new RegExp(`Use one of: ${LOOKS.map((l) => l.id).join(', ')}\\.`));
  assert.match(w('colors=nope'), new RegExp(`Use one of: ${PRESET_IDS.join(', ')}\\. Or .*dark:.*light:.*#`));
  // A bad value in juice.json says it too.
  assert.match(sanitize({ layout: 'nope' }, { allowBadges: false }).warnings[0], new RegExp(`using 'bar'\\. Use one of: ${LAYOUT_IDS.join(', ')}\\.$`));
});

test('unknown values mention updating juice; junk settings never print "undefined"', () => {
  assert.match(applySet(DEFAULTS, ['battery=nope']).warnings[0], /isn't valid, keeping 'glossy'\. Use one of: glossy, .*\. If it's new, update juice: type \/plugin/);
  for (const layout of [undefined, 'junk']) {
    const w = applySet({ ...DEFAULTS, layout }, ['battery=pie']).warnings.join();
    assert.match(w, /^battery: saved, but the current layout/);
    assert.doesNotMatch(w, /undefined/);
  }
});

test('a value in a warning is one short line', () => {
  const w = sanitize({ layout: `a\nb\u001b[31m${'z'.repeat(100)}` }, { allowBadges: false }).warnings[0];
  assert.doesNotMatch(w, /[\u0000-\u001f]|z{30}/);
  assert.match(w, /^layout: 'a b \[31mz+\.\.\.' isn't valid/);
});

test('every choice the customizer offers has a name, and every name is a choice', () => {
  for (const [key, names] of Object.entries(NAMES)) assert.deepEqual(Object.keys(names), CHOICES[key], key);
});

test('parseLinkWithWarnings returns sanitized settings and warnings while parseLink returns settings', () => {
  const hash = '#c=' + Buffer.from(JSON.stringify({ layout: 'nope', clock: '24h', fable: 'on', badges: [{ command: 'echo x' }] })).toString('base64url');
  const res = parseLinkWithWarnings(hash);
  assert.equal(res.settings.layout, 'bar');
  assert.equal(res.settings.clock, '24h');
  assert.equal(res.settings.fable, 'auto');
  assert.deepEqual(res.settings.badges, []);
  assert.equal(res.warnings.length, 1);
  assert.deepEqual(parseLink(hash), res.settings);
});
