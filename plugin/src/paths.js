import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

// The home folder written as ~ (with either slash), so text juice shows or saves never carries the person's name.
// Windows ignores case in paths, and an app may start Claude Code in c:\users\… while home reads C:\Users\….
// It ends wherever the folder's name does: /home/kire2 and /home/kire.bak are other folders, but a quote, a space or
// a full stop after it is not part of the name (hiding too much is the safe side). A home at a drive's root (C:\)
// names nobody, and hiding it would hide every path on that drive.
export function hideHome(text, env = process.env, platform = process.platform) {
  const raw = [homedir(), env?.HOME, env?.USERPROFILE].map((h) => (typeof h === 'string' ? h.replace(/[\\/]+$/, '') : h))
    .filter((h) => typeof h === 'string' && h.length > 1 && !/^[A-Za-z]:$/.test(h));
  const homes = [...new Set(raw.flatMap((h) => {
    const slash = h.replaceAll('\\', '/');
    const enc = slash.split('/').map((seg, i) => (i === 0 && /^[A-Za-z]:$/.test(seg) ? seg : encodeURIComponent(seg))).join('/');
    return [h, slash, encodeURI(slash), enc];
  }))].sort((a, b) => b.length - a.length);
  const flags = platform === 'win32' ? 'giu' : 'gu';
  const end = String.raw`(?![\p{L}\p{M}\p{N}_\-]|\.[\p{L}\p{N}_\-])`;
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pat = (h) => (platform === 'win32'
    ? h.split(/[\\/]+/).map(esc).join(String.raw`(?:\\\\|\\|/)`)
    : esc(h));
  return homes.reduce((s, h) => s.replace(new RegExp(pat(h) + end, flags), '~'), text);
}

export function isClaudePluginRoot(pluginRoot) {
  if (typeof pluginRoot !== 'string' || !pluginRoot) return false;
  const norm = pluginRoot.replaceAll('\\', '/').replace(/\/+$/, '');
  return /\/plugins\/cache\/[^/]+\/juice(?:\/[^/]+)?$/i.test(norm);
}

export function isAgyPluginRoot(pluginRoot, env = null, platform = process.platform) {
  if (typeof pluginRoot !== 'string' || !pluginRoot) return false;
  const norm = pluginRoot.replaceAll('\\', '/').replace(/\/+$/, '');
  if (/\/(?:\.gemini\/config|\.agents|\.agent)\/plugins\/[^/]+$/i.test(norm)) return true;
  const globalDir = env?.AGY_GLOBAL_CONFIG_DIR;
  if (typeof globalDir === 'string' && globalDir) {
    const matchUnder = (p, base) => {
      const prefix = `${base}/plugins/`;
      const cmpP = platform === 'win32' ? p.toLowerCase() : p;
      const cmpPrefix = platform === 'win32' ? prefix.toLowerCase() : prefix;
      if (!cmpP.startsWith(cmpPrefix)) return false;
      const rest = p.slice(prefix.length);
      return !!rest && !rest.includes('/');
    };
    const rawBase = globalDir.replaceAll('\\', '/').replace(/\/+$/, '');
    if (matchUnder(norm, rawBase)) return true;
    const resPlugin = resolve(pluginRoot).replaceAll('\\', '/').replace(/\/+$/, '');
    const resBase = resolve(globalDir).replaceAll('\\', '/').replace(/\/+$/, '');
    if (matchUnder(resPlugin, resBase)) return true;
  }
  return false;
}

export function detectHost(env = process.env, { pluginRoot, stdin } = {}) {
  if (stdin?.product === 'antigravity') return 'antigravity';
  if (env?.JUICE_HOST === 'antigravity') return 'antigravity';
  if (env?.JUICE_HOST === 'claude') return 'claude';
  if (isAgyPluginRoot(pluginRoot, env)) return 'antigravity';
  if (isClaudePluginRoot(pluginRoot)) return 'claude';
  if (env?.CLAUDE_CONFIG_DIR) return 'claude';
  if (env?.AGY_CONFIG_DIR || env?.AGY_GLOBAL_CONFIG_DIR) return 'antigravity';
  return 'claude';
}

export function hostInfo(p) {
  if (p?.host === 'antigravity') {
    return { isAgy: true, name: 'Antigravity', agent: 'Antigravity', folder: 'Antigravity folder', envVar: 'AGY_CONFIG_DIR' };
  }
  return { isAgy: false, name: 'Claude Code', agent: 'Claude', folder: 'Claude folder', envVar: 'CLAUDE_CONFIG_DIR' };
}

export function paths(env = process.env, opts = {}) {
  const host = opts?.host === 'antigravity' || opts?.host === 'claude' ? opts.host : detectHost(env, opts);
  const isAgy = host === 'antigravity';
  // Full path: a relative config dir would write a launcher command that only works from one folder.
  const config = isAgy
    ? (env.AGY_CONFIG_DIR ? resolve(env.AGY_CONFIG_DIR) : join(homedir(), '.gemini', 'antigravity-cli'))
    : (env.CLAUDE_CONFIG_DIR ? resolve(env.CLAUDE_CONFIG_DIR) : join(homedir(), '.claude'));
  const globalConfig = isAgy
    ? (env.AGY_GLOBAL_CONFIG_DIR ? resolve(env.AGY_GLOBAL_CONFIG_DIR) : join(homedir(), '.gemini', 'config'))
    : config;
  return {
    host,
    config,
    globalConfig,
    settingsFile: join(config, 'juice.json'),
    profilesFile: join(config, 'juice-profiles.json'),
    cacheDir: join(config, 'juice-cache'),
    fableFile: join(config, 'juice-cache', 'fable.json'),
    alertsFile: join(config, 'juice-cache', 'alerts.json'),
    lastErrorFile: join(config, 'juice-cache', 'last-error.json'),
    backupFile: join(config, 'juice-backup.json'),
    launcherFile: join(config, 'juice-statusline.mjs'),
    cliLauncherFile: join(config, 'juice.mjs'),
    claudeSettings: join(config, 'settings.json'),
  };
}
