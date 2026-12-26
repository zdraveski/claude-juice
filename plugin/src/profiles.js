// Named visual profiles (<config>/juice-profiles.json): save and switch between custom setups in one command.
// Stores visual settings only (VISUAL_KEYS); never touches fable, notify, or badges for security.
import { VISUAL_KEYS, sanitize, NAMES } from './schema.js';
import { loadSettings, updateSettings } from './settings.js';
import { readOwnJson, writeJsonThroughLink, withFileLock } from './cache.js';
import { hostInfo } from './paths.js';
import { matchRefresh } from './setup.js';

export const PROFILE_NAME = /^[a-z0-9][a-z0-9_-]{0,31}$/i;
export const MAX_PROFILES = 32;
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

export function normalizeProfileName(raw) {
  const name = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!name || !PROFILE_NAME.test(name) || FORBIDDEN.has(name)) {
    throw new Error('Give a profile name of 1-32 letters, digits, hyphens or underscores (starting with a letter or digit), for example: desk, laptop, light-mode.');
  }
  return name;
}

export function extractVisual(settings) {
  const out = {};
  for (const k of VISUAL_KEYS) {
    const v = settings[k];
    if (Array.isArray(v)) out[k] = [...v];
    else if (isObj(v)) out[k] = JSON.parse(JSON.stringify(v));
    else out[k] = v;
  }
  return out;
}

const sameVisual = (a, b) => JSON.stringify(extractVisual(a)) === JSON.stringify(extractVisual(b));

export function profileSummary(s) {
  const layout = NAMES.layout[s.layout] ?? s.layout;
  const colors = typeof s.colors === 'string' ? s.colors : 'custom';
  const battery = NAMES.battery[s.battery] ?? s.battery;
  return `${layout}, ${colors} colours, ${battery}`;
}

export function inspectProfiles(p) {
  const read = readOwnJson(p.profilesFile);
  if (read.state === 'missing') return { state: 'missing', count: 0, names: [] };
  if (read.state === 'locked' || read.state === 'broken') return { state: read.state, count: 0, names: [] };
  const raw = isObj(read.value?.profiles) ? read.value.profiles : {};
  const names = [];
  for (const [k, entry] of Object.entries(raw)) {
    const norm = k.trim().toLowerCase();
    if (!PROFILE_NAME.test(norm) || FORBIDDEN.has(norm) || !isObj(entry)) continue;
    if (!names.includes(norm)) names.push(norm);
  }
  names.sort();
  return { state: 'ok', count: names.length, names };
}

function readProfilesFile(p) {
  const read = readOwnJson(p.profilesFile);
  const h = hostInfo(p);
  if (read.state === 'locked') {
    throw new Error(`juice can't read your profiles file (juice-profiles.json in your ${h.folder}). Make sure it and your ${h.folder} are yours and you can read them (${h.agent} can help), then try again.`);
  }
  if (read.state === 'broken') {
    throw new Error(`Your profiles file (juice-profiles.json in your ${h.folder}) can't be read. Fix or delete it (${h.agent} can do it for you), then try again.`);
  }
  const raw = isObj(read.value?.profiles) ? read.value.profiles : {};
  const map = Object.create(null);
  for (const [k, entry] of Object.entries(raw)) {
    const norm = k.trim().toLowerCase();
    if (!PROFILE_NAME.test(norm) || FORBIDDEN.has(norm) || !isObj(entry)) continue;
    const src = isObj(entry.settings) ? entry.settings : entry;
    const { fable: _f, badges: _b, notify: _n, ...visualOnly } = src;
    const clean = sanitize(visualOnly, { allowBadges: false }).settings;
    map[norm] = {
      savedAt: typeof entry.savedAt === 'string' ? entry.savedAt : null,
      settings: extractVisual(clean),
    };
  }
  return map;
}

function writeProfilesFile(p, map) {
  const plain = {};
  for (const k of Object.keys(map).sort()) plain[k] = map[k];
  writeJsonThroughLink(p.profilesFile, { version: 1, profiles: plain });
}

export function listProfiles(p) {
  const map = readProfilesFile(p);
  const current = loadSettings(p).settings;
  return Object.keys(map).sort().map((name) => ({
    name,
    active: sameVisual(map[name].settings, current),
    savedAt: map[name].savedAt,
    summary: profileSummary(map[name].settings),
    settings: map[name].settings,
  }));
}

export function saveProfile(p, rawName, now = new Date()) {
  const name = normalizeProfileName(rawName);
  const { settings } = loadSettings(p);
  const visual = extractVisual(settings);
  return withFileLock(`${p.profilesFile}.lock`, () => {
    const map = readProfilesFile(p);
    const updated = Object.hasOwn(map, name);
    if (!updated && Object.keys(map).length >= MAX_PROFILES) {
      throw new Error(`You already have ${MAX_PROFILES} saved profiles. Delete one first with: juice profile delete <name> --yes`);
    }
    map[name] = { savedAt: now.toISOString(), settings: visual };
    writeProfilesFile(p, map);
    return { name, updated, settings: visual, summary: profileSummary(visual) };
  });
}

export function useProfile(p, rawName, { platform = process.platform } = {}) {
  const name = normalizeProfileName(rawName);
  const map = readProfilesFile(p);
  if (!Object.hasOwn(map, name)) {
    const avail = Object.keys(map).sort();
    throw new Error(avail.length
      ? `No profile named '${name}'. Saved profiles: ${avail.join(', ')}.`
      : `No profile named '${name}'. Save one first with: juice profile save <name>`);
  }
  const target = map[name].settings;
  const res = updateSettings(p, ({ settings: before }) => {
    const changes = {};
    const changed = [];
    for (const k of VISUAL_KEYS) {
      if (JSON.stringify(before[k]) !== JSON.stringify(target[k])) changed.push(k);
      changes[k] = Array.isArray(target[k]) ? [...target[k]] : isObj(target[k]) ? JSON.parse(JSON.stringify(target[k])) : target[k];
    }
    return { changes, changed };
  });
  if (p.host !== 'antigravity') {
    try { matchRefresh(p, { platform }); } catch {}
  }
  return { name, settings: target, changed: res.changed, summary: profileSummary(target) };
}

export function deleteProfile(p, rawName) {
  const name = normalizeProfileName(rawName);
  return withFileLock(`${p.profilesFile}.lock`, () => {
    const map = readProfilesFile(p);
    if (!Object.hasOwn(map, name)) {
      throw new Error(`No profile named '${name}'. Run juice profile list to see saved profiles.`);
    }
    delete map[name];
    writeProfilesFile(p, map);
    return { name };
  });
}
