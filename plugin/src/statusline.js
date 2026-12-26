// The per-refresh pipeline: stdin text in, status line text out. Never throws, never waits on a refresher.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, chmodSync, unlinkSync } from 'node:fs';
import { paths, hideHome } from './paths.js';
import { takeLock, writeAtomic, writeJsonAtomic, sweepTemp, HOT_WRITE } from './cache.js';
import { loadSettings } from './settings.js';
import { readFetched, FABLE_REFRESH } from './fetched.js';
import { detectTerminal, readClaudeTheme, columnsOf } from './terminal.js';
import { remember } from './lastseen.js';
import { readGitBranch } from './git.js';
import { normalize } from './data.js';
import { render } from './render/index.js';
import { assess } from './render/limits.js';
import { limitNote } from './render/words.js';
import { strip, dim, vis, cut } from './render/ansi.js';
import { upgradeLauncher } from './launcher-file.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

const parse = (text) => { try { return JSON.parse(text.replace(/^\ufeff/, '')); } catch { return null; } }; // a BOM: PowerShell 5.1 pipes one in
const quiet = (fn) => { try { fn(); } catch {} };
// Strips folder prefixes from paths (including quoted paths with spaces) without swallowing words between paths or mangling URLs.
const REDACT_PATH = /\b(?!file:)[a-z][a-z0-9+.-]*:\/\/[^\s'"`]+|'(?:file:\/*)?(?:[A-Za-z]:|~)?[\\/](?:[^\\/'\r\n]+[\\/])+|"(?:file:\/*)?(?:[A-Za-z]:|~)?[\\/](?:[^\\/"\r\n]+[\\/])+|`(?:file:\/*)?(?:[A-Za-z]:|~)?[\\/](?:[^\\/`\r\n]+[\\/])+|(?:file:\/*)?(?:[A-Za-z]:|~)?[\\/](?:[^\s\\/'"`]+[\\/])+/gi;
const redactPaths = (s) => s.replace(REDACT_PATH, (m) => {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(m) && !/^file:/i.test(m)) return m;
  return m[0] === "'" || m[0] === '"' || m[0] === '`' ? m[0] : '';
});

export async function runStatusLine({ stdinText, env, now, platform, spawnDetached }) {
  const stdin = parse(stdinText);
  let p;
  try {
    p = paths(env, { pluginRoot: ROOT, stdin });
    const isAgy = p.host === 'antigravity';
    const { settings } = loadSettings(p);
    // Saved first, so this refresh already counts what it just saw against what other sessions saw.
    const extras = { lastSeen: remember(stdin, p, now) };

    // fable.js (child_process, crypto) only runs in the background refresher; here its saved reading is enough.
    // On Antigravity, the Claude-only Fable slot is hidden and never fetches from Anthropic.
    const fetched = isAgy ? { reading: null, due: false } : readFetched(p, settings.fable, platform, now);
    if (fetched.reading) extras.fetched = fetched.reading;

    // Zero-spawn git branch reader runs only when branch is enabled in show.
    if (stdin && settings.show.includes('branch')) {
      const branch = readGitBranch(stdin?.workspace?.current_dir || stdin?.cwd);
      if (branch) extras.branch = branch;
    }

    // A badge that fails to load costs the badges, never the line.
    let key = null, badges = null, bd = null;
    try {
      bd = stdin && settings.badges.length > 0 ? await import('./badges.js') : null;
      const mine = bd ? bd.approved(p, settings.badges) : []; // only badges this computer approved ever run
      key = mine.length ? bd.badgeKey(stdin) : null;
      badges = mine.length ? bd.readBadges(p, key, now, mine) : null;
    } catch { key = badges = null; }
    if (badges) {
      extras.badges = badges.left;
      if (badges.right.length) extras.badgesRight = badges.right;
    }

    const data = normalize(stdin, { ...extras, host: p.host }, now);
    const terminal = detectTerminal({ env, settings, claudeTheme: () => readClaudeTheme(p.claudeSettings), width: stdin?.terminal_width });
    // Only the real line moves, and only with motion on: each climb needs a refresh every second (Antigravity has no 1s timer).
    const { text } = render(data, settings, { ...terminal, animate: !isAgy && settings.motion === 'on' });

    // Opt-in edge-triggered threshold alerts: notify.js is lazy-loaded ONLY when notify !== 'off' (+0 ms when off).
    if (settings.notify && settings.notify !== 'off' && data.limits) {
      try {
        const { evaluateAlerts, sendNotifications } = await import('./notify.js');
        const alertsMode = settings.alerts ?? 'default';
        const noteOpts = { clockMode: settings.clock ?? 'auto', resetsMode: settings.resets ?? 'auto' };
        const buckets = [];
        const addBucket = (key, label, lim) => {
          if (!lim) return;
          const a = assess(lim, now, alertsMode);
          buckets.push({
            key, label, used: a.used, level: a.level,
            resetsAtMs: a.resetsAt?.getTime() ?? null,
            note: limitNote(a, now, noteOpts).text,
          });
        };
        const poolPfx = isAgy ? `${data.pool === '3p' ? '3p' : 'gemini'}:` : '';
        const labelPfx = isAgy && data.hasBothPools ? (data.pool === '3p' ? '3P ' : 'Gemini ') : '';
        addBucket(`${p.host}:${poolPfx}session`, `${labelPfx}Session`, data.limits.session);
        addBucket(`${p.host}:${poolPfx}week`, `${labelPfx}Weekly`, data.limits.week);
        if (!isAgy && data.limits.fable) addBucket('claude:fable', data.limits.fable.scopeName ? `${data.limits.fable.scopeName} weekly` : 'Fable weekly', data.limits.fable);
        if (!isAgy && data.account === 'gateway' && data.limits.budget) addBucket('claude:budget', 'Budget', data.limits.budget);
        if (isAgy && data.otherPool?.items?.length) {
          const og = data.otherPool.group === '3p' ? '3p' : 'gemini';
          const oLabel = og === '3p' ? '3P' : 'Gemini';
          for (const oc of data.otherPool.items) {
            addBucket(`antigravity:${og}:${oc.kind}`, `${oLabel} ${oc.kind === 'week' ? 'Weekly' : 'Session'}`, oc);
          }
        }
        const transitions = evaluateAlerts(p, buckets, now);
        if (transitions.length) sendNotifications(transitions, { mode: settings.notify, platform, env });
      } catch {}
    }

    // Only subscribers have these limits, so nobody else's login is sent to Anthropic for nothing.
    if (!isAgy && data.account === 'subscriber' && fetched.due && takeLock(p, FABLE_REFRESH.lock, now, FABLE_REFRESH.holdMs)) {
      quiet(() => spawnDetached([FABLE_REFRESH.command]));
    }
    const badgeHold = Math.min(bd?.BADGE_REFRESH.holdMs ?? 6000, badges?.minFresh ?? 6000);
    if (badges?.stale && takeLock(p, bd.BADGE_REFRESH.lock(key), now, badgeHold)) {
      quiet(() => {
        writeAtomic(bd.BADGE_REFRESH.stash(p, key), stdinText, HOT_WRITE); // raw text: the refresher pipes it to each command
        spawnDetached(isAgy ? ['--host', 'antigravity', bd.BADGE_REFRESH.command, key] : [bd.BADGE_REFRESH.command, key]);
      });
    }
    // Keeps the launcher setup wrote up to date with the juice now running. Once per update, the refresh time
    // juice wrote moves to what motion wants (1.3.x people never run setup again). setup.js loads only then.
    // Folders made before 1.4.0 kept the default permissions, so they are made private here too.
    if (upgradeLauncher(p, ROOT)) {
      if (platform !== 'win32') for (const d of [p.cacheDir, join(p.cacheDir, 'badges')]) quiet(() => chmodSync(d, 0o700));
      // Temp files a killed refresh left: the Fable and badge refreshers sweep them too, but not everyone runs those.
      quiet(() => sweepTemp(p));
      try { (await import('./setup.js')).matchRefresh(p, { platform, write: HOT_WRITE }); } catch {}
    }
    if (existsSync(p.lastErrorFile)) quiet(() => unlinkSync(p.lastErrorFile)); // this run worked, so an earlier glitch is no longer news for /juice doctor
    return text;
  } catch (e) {
    // Kept for /juice doctor: the message and juice's own file and line, with every folder taken out of paths
    // (they hold the person's name), so the doctor's report can be pasted into a bug report.
    if (p) quiet(() => writeJsonAtomic(p.lastErrorFile, {
      at: Date.now(),
      message: redactPaths(hideHome(String(e?.message ?? e), env, platform)).slice(0, 300),
      where: /([\w.-]+\.js):(\d+)/.exec(String(e?.stack).split('\n').slice(1).join('\n'))?.slice(1).join(':') ?? null,
    }, HOT_WRITE));
    // A bare model name looks like "no data yet", so say where to look; the next run that works drops it.
    // Plain under NO_COLOR (no-color.org: any non-empty value) or TERM=dumb, as terminal.js reads it.
    // One row inside the window, like the real line: the hint is what matters, so a long name gives way to it.
    const hint = env?.NO_COLOR || env?.TERM === 'dumb' ? 'juice: /juice doctor' : dim('juice: /juice doctor');
    const cols = columnsOf(env, stdin?.terminal_width), room = cols - vis(hint) - 1;
    const name = typeof stdin?.model?.display_name === 'string' ? strip(stdin.model.display_name).replace(/\s+/g, ' ').trim() : '';
    if (name && room > 0) return `${strip(cut(name, room))} ${hint}`;
    return vis(hint) > cols ? strip(cut(hint, cols)) : hint;
  }
}
