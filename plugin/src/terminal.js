import { readJson } from './cache.js';
import { RESERVE } from './render/fit.js';

export function readClaudeTheme(file) {
  const t = readJson(file)?.theme;
  return typeof t === 'string' ? t : null;
}

// Claude Code's "auto" theme (or none set) follows the terminal; many terminals report their background
// in COLORFGBG as "fg;bg", where 7 and 15 are the light greys and white.
const lightTerminal = (env) => ['7', '15'].includes(String(env.COLORFGBG ?? '').split(';').map((s) => s.trim()).filter(Boolean).pop());

function theme(setting, readTheme, env) {
  if (setting === 'dark' || setting === 'light') return setting;
  const claudeTheme = readTheme(); // only now: settings.json is not read when the setting decides
  if (typeof claudeTheme === 'string' && claudeTheme.startsWith('light')) return 'light';
  if (claudeTheme === null || claudeTheme === 'auto') return lightTerminal(env) ? 'light' : 'dark';
  return 'dark';
}

// The columns a line may use: never wider than the window.
export const columnsOf = (env, width) => {
  if (Number.isInteger(width) && width > 0) return Math.max(1, width - RESERVE);
  const cols = Number(env?.COLUMNS);
  return Math.max(1, (Number.isInteger(cols) && cols > 0 ? cols : 120) - RESERVE);
};

export function detectTerminal({ env, settings, claudeTheme, width }) {
  const noColor = Boolean(env.NO_COLOR) || env.TERM === 'dumb';
  return {
    columns: columnsOf(env, width),
    theme: theme(settings.terminal, claudeTheme, env),
    ends: noColor ? 'plain' : ['round', 'plain'].includes(settings.ends) ? settings.ends : env.TERM_PROGRAM === 'vscode' ? 'round' : 'plain',
    // NO_COLOR (no-color.org): any non-empty value means no colour codes at all. TERM=dumb has no colour either.
    // Windows Terminal draws full colour but doesn't announce it in COLORTERM. COLORTERM is lost over ssh and sudo,
    // so the person can say what their terminal draws.
    colorDepth: noColor ? 'none'
      : settings.truecolor === 'on' ? 'truecolor' : settings.truecolor === 'off' ? '256'
      : env.COLORTERM === 'truecolor' || env.COLORTERM === '24bit' || !!env.WT_SESSION ? 'truecolor' : '256',
  };
}
