// Template: `juice setup` copies this to <config>/juice-statusline.mjs so the status line survives plugin updates.
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HOST = "claude";
const PINNED = null;
const MARKET = null; // the marketplace setup ran from, so another plugin also named juice is never run
const AGY_PLUGIN = null; // the installed Antigravity plugin folder name
const AGY_PLUGIN_DIR = null; // non-default Antigravity plugin store folder (e.g. ~/.agents/plugins or ~/.agent/plugins)
const TARGET = ['bin', 'juice-statusline.js'];

const dirs = (d) => { try { return readdirSync(d); } catch { return []; } };
const parts = (v) => v.split(/[.\-+]/).map((s) => parseInt(s, 10) || 0);
const newer = (a, b) => { const x = parts(a), y = parts(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; } return 0; };

export function resolveTarget(configDir, pinned = PINNED, market = MARKET, agyPlugin = AGY_PLUGIN, globalConfig = configDir, agyPluginDir = AGY_PLUGIN_DIR) {
  if (pinned) { const f = join(pinned, ...TARGET); return existsSync(f) ? f : null; }
  if (agyPlugin) {
    const bases = agyPluginDir
      ? [agyPluginDir]
      : [join(globalConfig, 'plugins'), join(homedir(), '.agents', 'plugins'), join(homedir(), '.agent', 'plugins')];
    for (const base of bases) {
      const f = join(base, agyPlugin, ...TARGET);
      if (existsSync(f)) return f;
    }
    return null;
  }
  const cache = join(configDir, 'plugins', 'cache');
  const found = [];
  for (const m of market ? [market] : dirs(cache)) for (const v of dirs(join(cache, m, 'juice'))) {
    const f = join(cache, m, 'juice', v, ...TARGET);
    // Claude Code keeps replaced and uninstalled versions for a while and marks them, so they must not run.
    if (existsSync(f) && !existsSync(join(cache, m, 'juice', v, '.orphaned_at'))) found.push({ v, f });
  }
  // Claude Code names a folder by its code version (41f619d61b99) when a plugin has no version number; that name
  // is no release number ("41" would beat 1.0.1), so real version numbers come first.
  const isVersion = (v) => /^\d+\.\d+/.test(v);
  return found.sort((a, b) => (isVersion(b.v) - isVersion(a.v)) || newer(b.v, a.v))[0]?.f ?? null;
}

// Turned off in /plugin, juice keeps its folder (no .orphaned_at) but loses its /juice command, so it must not
// keep drawing as if nothing happened; it says how to get back instead.
export function turnedOff(configDir, market = MARKET, agyPlugin = AGY_PLUGIN, globalConfig = configDir) {
  if (agyPlugin) {
    try {
      const cfg = JSON.parse(readFileSync(join(globalConfig, 'config.json'), 'utf8').replace(/^﻿/, ''));
      return cfg?.plugins?.[agyPlugin]?.enabled === false;
    } catch { return false; }
  }
  if (!market) return false;
  try {
    const settings = JSON.parse(readFileSync(join(configDir, 'settings.json'), 'utf8').replace(/^﻿/, ''));
    return settings?.enabledPlugins?.[`juice@${market}`] === false;
  } catch { return false; }
}

// Compare real paths so a symlink or junction to this file still counts as running it.
const isMain = (() => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (isMain) {
  const isAgy = HOST === 'antigravity';
  const isCli = TARGET[1] === 'juice.js';
  process.env.JUICE_HOST = isAgy ? 'antigravity' : 'claude';
  const config = isAgy
    ? (process.env.AGY_CONFIG_DIR || join(homedir(), '.gemini', 'antigravity-cli'))
    : (process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'));
  const globalConfig = isAgy
    ? (process.env.AGY_GLOBAL_CONFIG_DIR || join(homedir(), '.gemini', 'config'))
    : config;
  const off = turnedOff(config, MARKET, AGY_PLUGIN, globalConfig);
  const target = off ? null : resolveTarget(config, PINNED, MARKET, AGY_PLUGIN, globalConfig, AGY_PLUGIN_DIR);
  if (target) {
    // A broken version folder must not blank the line; the same hint the status line itself gives.
    try { await import(pathToFileURL(target).href); } catch (e) {
      if (isCli) { console.error(e?.message ?? String(e)); process.exitCode = 1; }
      else console.log(process.env.NO_COLOR ? 'juice: /juice doctor' : '\x1b[2mjuice: /juice doctor\x1b[22m');
    }
  // Each fits in 100 characters: a status line is cut at the window edge.
  } else if (off) {
    if (isCli) {
      console.error(isAgy ? 'juice is turned off. Turn it on with: agy plugin enable juice' : 'juice is turned off. Turn it on in /plugin.');
      process.exitCode = 1;
    } else console.log('juice is turned off. Turn it on in /plugin. Then /juice restore can bring back your old line.');
  } else if (isCli) {
    console.error('juice is not installed. Reinstall the plugin and run /juice setup.');
    process.exitCode = 1;
  } else console.log('juice is not installed. Reinstall it and type /juice restore, or delete statusLine in settings.json.');
}
