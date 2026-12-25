import { readJson } from './cache.js';
import { RESERVE } from './render/fit.js';

export function readClaudeTheme(file) {
  const t = readJson(file)?.theme;
  return typeof t === 'string' ? t : null;
}

// Claude Code's "auto" theme (or none set) follows the terminal; many terminals report their background
// in COLORFGBG as "fg;bg", where 7 and 15 are the light greys and white.
const lightTerminal = (env) => {
  const parts = String(env.COLORFGBG ?? '').split(';').map((s) => s.trim()).filter(Boolean);
  return parts.length >= 2 && ['7', '15'].includes(parts.at(-1));
};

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

// Terminals whose built-in renderer draws Powerline rounded caps (\ue0b4 / \ue0b6) without needing a Nerd Font.
const HAS_ROUND_GLYPHS = (env) => env.TERM_PROGRAM === 'vscode' || env.TERM_PROGRAM === 'ghostty' || env.TERM_PROGRAM === 'WezTerm' || Boolean(env.KITTY_WINDOW_ID) || Boolean(env.WEZTERM_EXECUTABLE);

export function detectTerminal({ env, settings, claudeTheme, width }) {
  const noColor = Boolean(env.NO_COLOR) || env.TERM === 'dumb';
  return {
    columns: columnsOf(env, width),
    theme: theme(settings.terminal, claudeTheme, env),
    ends: noColor ? 'plain' : ['round', 'plain'].includes(settings.ends) ? settings.ends : HAS_ROUND_GLYPHS(env) ? 'round' : 'plain',
    inTmux: Boolean(env.TMUX),
    // NO_COLOR (no-color.org): any non-empty value means no colour codes at all. TERM=dumb has no colour either.
    // Windows Terminal draws full colour but doesn't announce it in COLORTERM. COLORTERM is lost over ssh and sudo,
    // so the person can say what their terminal draws.
    colorDepth: noColor ? 'none'
      : settings.truecolor === 'on' ? 'truecolor' : settings.truecolor === 'off' ? '256'
      : env.COLORTERM === 'truecolor' || env.COLORTERM === '24bit' || !!env.WT_SESSION || Boolean(env.KITTY_WINDOW_ID) || env.TERM_PROGRAM === 'ghostty' || env.TERM_PROGRAM === 'iTerm.app' || env.TERM_PROGRAM === 'vscode' || env.TERM_PROGRAM === 'WezTerm' || Boolean(env.WEZTERM_EXECUTABLE) ? 'truecolor' : '256',
  };
}
