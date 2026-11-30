process.env.TZ = 'Europe/London'; // GMT for every date the tests use (Oct 28 - Nov 5), and not called UTC, so times carry no ' UTC'
import { readFileSync } from 'node:fs';
import { strip } from '../plugin/src/render/ansi.js';
import { DEFAULTS } from '../plugin/src/schema.js';
import { makeCtx } from '../plugin/src/render/palette.js';

// After TZ is set above: samples.js builds its dates when it loads.
const { SAMPLES } = await import('../plugin/src/samples.js');

export { strip };
// Visible characters with the foreground/background in effect at each one.
export function cells(s) {
  const out = []; let fgc = null, bgc = null;
  for (const m of s.matchAll(/\[([\d;]*)m|([^])/gu)) {
    if (m[2] !== undefined) { out.push({ ch: m[2], fg: fgc, bg: bgc }); continue; }
    const c = m[1];
    if (c === '39') fgc = null; else if (c === '49') bgc = null;
    else if (c.startsWith('38;2;')) fgc = c; else if (c.startsWith('48;2;')) bgc = c;
  }
  return out;
}
export const rgb = (hex, k) => `${k};2;${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(';')}`;
export const sk = (style, theme = 'dark', extra = {}) => makeCtx(SAMPLES.busy, { ...DEFAULTS, battery: style }, { theme, ends: 'plain', ...extra });

export const NOW = new Date(2026, 9, 28, 14, 20);
export const at = (seconds) => new Date(NOW.getTime() + seconds * 1000);

// The environment for a spawned status line: a short allowlist, a throwaway home, and the terminal settings pinned,
// so a developer's COLUMNS, NO_COLOR or FORCE_COLOR can't change what a test sees (and nothing reaches a real login).
export function cleanEnv(configDir, extra = {}) {
  const env = { COLUMNS: '200', NO_COLOR: '', FORCE_COLOR: '0', HOME: configDir, USERPROFILE: configDir, CLAUDE_CONFIG_DIR: configDir };
  for (const k of ['PATH', 'Path', 'SYSTEMROOT', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR', 'TZ', 'APPDATA', 'LOCALAPPDATA']) if (process.env[k] !== undefined) env[k] = process.env[k];
  return { ...env, ...extra };
}

// Reads test/fixtures/<name>.json, turning every "now+<n>" string into epoch seconds.
export function fixture(name) {
  const text = readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8');
  return JSON.parse(text, (_, v) => {
    const m = typeof v === 'string' && /^now\+(-?\d+)$/.exec(v);
    return m ? Math.floor(NOW / 1000) + Number(m[1]) : v;
  });
}
