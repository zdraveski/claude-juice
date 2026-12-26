// The launcher file setup writes into the Claude folder (juice-statusline.mjs): what it should say, and keeping it
// current. Small on purpose: every refresh loads it.
import { readFileSync, statSync, utimesSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeAtomic, HOT_WRITE } from './cache.js';

const TEMPLATE = fileURLToPath(new URL('../bin/launcher.js', import.meta.url));
// Only Windows spells folders with backslashes; on Linux and macOS a backslash is a letter of the name.
export const fwd = (s, platform = process.platform) => (platform === 'win32' ? s.replaceAll(String.fromCharCode(92), '/') : s);

// A launcher records which juice it runs: a pinned folder (a checkout) or the plugin store it came from.
export const constant = (text, name) => {
  const m = new RegExp(`const ${name} = ("(?:[^"\\\\]|\\\\.)*");`).exec(text);
  try { return m ? JSON.parse(m[1]) : null; } catch { return null; }
};
// What a launcher runs ("pinned:<folder>", "market:<name>", or "antigravity:agy:<name>"), or null for a damaged one
// or one from before 0.2.1, which had neither and would run any plugin named juice, even after juice was turned off.
export const launcherTarget = (text) => {
  const pinned = constant(text, 'PINNED'), market = constant(text, 'MARKET'), agyPlugin = constant(text, 'AGY_PLUGIN'), agyPluginDir = constant(text, 'AGY_PLUGIN_DIR');
  const host = constant(text, 'HOST') ?? 'claude';
  const target = pinned ? `pinned:${pinned}` : market ? `market:${market}` : agyPlugin ? `agy:${agyPluginDir ? `${agyPluginDir}/` : ''}${agyPlugin}` : null;
  return target ? (host === 'antigravity' ? `antigravity:${target}` : target) : null;
};

// The marketplace of a plugin-store copy (<market>/juice/<version>), or null for a checkout. Read from the path's own
// segments, because a symlinked or junctioned plugins folder shows the real place, with no /plugins/cache/ in it.
export const marketOf = (root) => /\/plugins\/cache\/([^/]+)\//.exec(root)?.[1] ?? /([^/]+)\/juice\/(?:\d+\.\d+[^/]*|[0-9a-f]{12})$/.exec(root)?.[1] ?? null;

// Matches an installed Antigravity plugin folder under <globalConfig>/plugins/<name>, ~/.gemini/config/plugins/<name>,
// ~/.agents/plugins/<name>, or ~/.agent/plugins/<name>. Returns { name, dir } where dir is null for globalConfig/.gemini
// (resolved dynamically via globalConfig) or the parent plugins dir for .agents/.agent.
function agyPluginMatch(root, globalConfig = null, platform = process.platform) {
  if (typeof root !== 'string' || !root) return null;
  const norm = fwd(root, platform).replace(/\/+$/, '');
  if (typeof globalConfig === 'string' && globalConfig) {
    const matchUnder = (p, base) => {
      const prefix = `${base}/plugins/`;
      const cmpP = platform === 'win32' ? p.toLowerCase() : p;
      const cmpPrefix = platform === 'win32' ? prefix.toLowerCase() : prefix;
      if (!cmpP.startsWith(cmpPrefix)) return null;
      const name = p.slice(prefix.length);
      return name && !name.includes('/') ? { name, dir: null } : null;
    };
    const rawBase = fwd(globalConfig, platform).replace(/\/+$/, '');
    const direct = matchUnder(norm, rawBase);
    if (direct) return direct;
    const resNorm = fwd(resolve(root), platform).replace(/\/+$/, '');
    const resBase = fwd(resolve(globalConfig), platform).replace(/\/+$/, '');
    const resolved = matchUnder(resNorm, resBase);
    if (resolved) return resolved;
  }
  const gemini = /\/\.gemini\/config\/plugins\/([^/]+)$/i.exec(norm);
  if (gemini) return { name: gemini[1], dir: null };
  const alt = /^(.*\/(?:\.agents|\.agent)\/plugins)\/([^/]+)$/i.exec(norm);
  if (alt) return { name: alt[2], dir: alt[1] };
  return null;
}

// The installed Antigravity plugin folder name, or null for a checkout.
export const agyPluginOf = (root, globalConfig = null, platform = process.platform) =>
  agyPluginMatch(root, globalConfig, platform)?.name ?? null;

// The launcher for this copy of juice: installed from a plugin store, it follows updates there;
// anywhere else (a checkout), it pins that folder.
export function launcherFor(pluginRoot, platform = process.platform, host = 'claude', globalConfig = null) {
  const template = readFileSync(TEMPLATE, 'utf8');
  const hostLine = 'const HOST = "claude";', pin = 'const PINNED = null;', market = 'const MARKET = null;', agyLine = 'const AGY_PLUGIN = null;', agyDirLine = 'const AGY_PLUGIN_DIR = null;';
  if (!template.includes(pin) || !template.includes(market) || !template.includes(hostLine) || !template.includes(agyLine) || !template.includes(agyDirLine)) {
    throw new Error("juice's launcher template is damaged. Reinstall the plugin.");
  }
  const root = fwd(pluginRoot, platform).replace(/\/+$/, ''); // one spelling, so the same folder always gives the same launcher
  if (host === 'antigravity') {
    let out = template.replace(hostLine, 'const HOST = "antigravity";');
    const agy = agyPluginMatch(root, globalConfig, platform);
    if (agy) {
      out = out.replace(agyLine, () => `const AGY_PLUGIN = ${JSON.stringify(agy.name)};`);
      if (agy.dir) out = out.replace(agyDirLine, () => `const AGY_PLUGIN_DIR = ${JSON.stringify(agy.dir)};`);
      return out;
    }
    return out.replace(pin, () => `const PINNED = ${JSON.stringify(root)};`);
  }
  // A replacer function stops $' and $& in the path being expanded.
  const name = marketOf(root);
  return name
    ? template.replace(market, () => `const MARKET = ${JSON.stringify(name)};`)
    : template.replace(pin, () => `const PINNED = ${JSON.stringify(root)};`);
}

// Standalone CLI launcher (<config>/juice.mjs): follows plugin updates just like juice-statusline.mjs,
// so tmux, Starship, and shell aliases never break when a plugin version folder is replaced.
export function cliLauncherFor(pluginRoot, platform = process.platform, host = 'claude', globalConfig = null) {
  const base = launcherFor(pluginRoot, platform, host, globalConfig);
  const targetLine = "const TARGET = ['bin', 'juice-statusline.js'];";
  if (!base.includes(targetLine)) throw new Error("juice's launcher template is damaged. Reinstall the plugin.");
  return `#!/usr/bin/env node\n${base.replace(targetLine, "const TARGET = ['bin', 'juice.js'];")}`;
}

// The launcher stays as setup wrote it until setup runs again, so a fix to it (or the pre-0.2.1 kind, which ran any
// plugin named juice) would never reach people. Once after each install or update of juice (the launcher is older
// than the running juice's template), a refresh compares it with what this juice would write and replaces it if
// they differ, else marks it checked. A missing one (restore removed it) is left alone. Never throws.
// True when this refresh was that once-per-update check, so the caller can do its own once-per-update work.
export function upgradeLauncher(p, pluginRoot, platform = process.platform) {
  try {
    const t = statSync(p.launcherFile).mtimeMs, tpl = statSync(TEMPLATE).mtimeMs;
    // A clock set ahead can date either file ahead. Marked checked at the later of the two dates, so the check runs once
    // instead of waiting years for the clock, or running on every refresh. Rounded up to an even second: some disks
    // keep no less (FAT 2 s, WSL's /mnt/c 1 s), and a date rounded down would fall before juice's own.
    // shortcut: a clock that was slow at an update and put right before the next refresh dates juice before the
    // launcher, so that update's check is skipped; marking the launcher with juice's date instead would flip-flop
    // between two copies of juice sharing a folder.
    const at = Math.ceil(Math.max(tpl, Date.now()) / 2000) * 2000;
    if (t >= tpl && t < at + 60000) return false;
    const want = launcherFor(pluginRoot, platform, p.host, p.globalConfig), have = readFileSync(p.launcherFile, 'utf8'), target = launcherTarget(have), wantTarget = launcherTarget(want);
    // A launcher setup pointed at another copy of juice stays pointed there: running a checkout to test it must
    // not take the place of the installed juice.
    const sameTarget = target === wantTarget || (platform === 'win32' && !!target && !!wantTarget && target.toLowerCase() === wantTarget.toLowerCase());
    const text = target && !sameTarget ? have : want;
    if (have !== text) writeAtomic(p.launcherFile, text, HOT_WRITE);
    // Keep the standalone CLI launcher (<config>/juice.mjs) in sync when the status line belongs to this juice.
    if (p.cliLauncherFile && (!target || sameTarget)) {
      try {
        const wantCli = cliLauncherFor(pluginRoot, platform, p.host, p.globalConfig);
        let haveCli = null;
        try { haveCli = readFileSync(p.cliLauncherFile, 'utf8'); } catch {}
        if (haveCli !== wantCli) writeAtomic(p.cliLauncherFile, wantCli, { ...HOT_WRITE, mode: 0o700 });
      } catch {}
    }
    // Marked after a rewrite too, whose date is the clock's. Only a file's owner may set its times: a launcher another
    // user owns (setup run with sudo) is replaced by one of ours first. Only then: one /juice restore just deleted
    // must stay deleted.
    const mark = () => utimesSync(p.launcherFile, new Date(at), new Date(at));
    try { mark(); } catch (e) {
      if (e.code !== 'EPERM' && e.code !== 'EACCES') throw e;
      writeAtomic(p.launcherFile, text, HOT_WRITE); mark();
    }
    return true;
  } catch { return false; }
}
