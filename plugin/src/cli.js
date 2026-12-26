import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { paths, hideHome, hostInfo } from './paths.js';
import { loadSettings, setSettings, updateSettings } from './settings.js';
import { applySet, encodeLink, parseLinkWithWarnings, sanitize, DEFAULTS, VISUAL_KEYS, CUSTOMIZER_URL, LOOKS, NOTHING_SHOWN, cleanBadgeLabel } from './schema.js';
import { render } from './render/index.js';
import { strip } from './render/ansi.js';
import { SAMPLES, withAccount, withHost } from './samples.js';
import { refreshFable } from './fable.js';
import { readFetched, FABLE_REFRESH } from './fetched.js';
import { refreshBadges, addBadge, checkEnv, checkBadgeOpts, badgeList, removeBadge, isBadgeKey, showCommand, BADGE_REFRESH } from './badges.js';
export { showCommand };
import { install, restore, matchRefresh, refreshWords, NeedsConfirm } from './setup.js';
import { Unreadable } from './install.js';
import { fwd } from './launcher-file.js';
import { detectTerminal, readClaudeTheme } from './terminal.js';

const ROOT = new URL('..', import.meta.url);
// The /juice skill runs badges list without asking, and a command can hold a key: shown is only its first word,
// after any NAME=value set in front of it (GITHUB_TOKEN=… gh …), with the values left out.
const SET = /^([A-Za-z_]\w*)=(?:"(?:[^"\\]|\\.)*"|'[^']*'|\$'(?:[^'\\]|\\.)*'|\$\{[^}]*\}|\$\([^)]*\)|`[^`]*`|\\.|[^\s"'\\])*\s*/;
function hidden(c) {
  let rest = c.trim(), shown = '';
  for (let m; (m = SET.exec(rest));) { shown += `${m[1]}=… `; rest = rest.slice(m[0].length); }
  const [rawWord, ...more] = rest.split(/\s+/).filter(Boolean);
  const word = rawWord ? showCommand(rawWord) : '';
  const first = word.length > 40 ? `${word.slice(0, 40)}...` : word;
  const out = `${shown}${first}${more.length ? ' …' : ''}`.trim();
  if (out) return out;
  const escaped = showCommand(c);
  return escaped.length > 40 ? `${escaped.slice(0, 40)}...` : escaped;
}
const USAGE = 'Usage: juice [--host claude|antigravity] set <key=value>... | get | looks [--color] | preview [--width N] [--state quiet|busy|trouble] [--plan pro|max|payg|gateway] [--look <id>] [--plain|--color] [--details] | status [--all] [--oneline|--tmux|--json] [--history] [--check] [--notify[=bell|os]] [--watch [N]] [--width N] [--color] | history [--all] [--json] [--color] | profile save <name> | use <name> | list [--json] | delete <name> [--yes] | notify test [bell|os] | reset [--yes] | export [--json] | import [<link|json|->] [--yes] | setup [--yes] | restore | customize | doctor [--json] | badges add <cmd> [--env V,...] [--interval N] [--position left|right] [--label S] [--shell auto|cmd|pwsh|bash] [--yes] | list [--show] | remove <N> [--yes] | refresh-fable | refresh-badges <key>';
const version = () => JSON.parse(readFileSync(new URL('package.json', ROOT), 'utf8')).version;
// Claude Code shows command output as plain text, so the previews drop colour and the rounded-end glyphs.
const PREVIEW = { columns: 160, theme: 'dark', ends: 'plain', colorDepth: 'none' };

const HOST_SUBS = new Set(['get', 'setup', 'restore', 'doctor', 'looks', 'preview', 'status', 'history', 'profile', 'notify', 'reset', 'export', 'import', 'customize', 'set', 'refresh-fable', 'refresh-badges', 'help', '--help', '-h']);
function parseHostArgv(argv) {
  let host;
  const isHostVal = (v) => v === 'claude' || v === 'antigravity';
  const badHost = (v) => (v !== undefined && v !== ''
    ? `Unknown --host value '${showCommand(v)}'. Use claude or antigravity.`
    : 'Missing value for --host. Use claude or antigravity.');
  let i = 0;
  while (i < argv.length) {
    if (argv[i] === '--host') {
      if (isHostVal(argv[i + 1])) { host = argv[i + 1]; i += 2; continue; }
      return { host, restArgv: [], error: badHost(argv[i + 1]) };
    }
    if (argv[i].startsWith('--host=')) {
      const v = argv[i].slice(7);
      if (isHostVal(v)) { host = v; i += 1; continue; }
      return { host, restArgv: [], error: badHost(v) };
    }
    break;
  }
  const tail = argv.slice(i);
  const [cmd, ...args] = tail;
  if (!cmd) return { host, restArgv: [] };

  const stripHost = (list) => {
    const out = [];
    for (let j = 0; j < list.length; j++) {
      if (list[j] === '--host') {
        if (isHostVal(list[j + 1])) { host = list[++j]; continue; }
        return { error: badHost(list[j + 1]) };
      }
      if (list[j].startsWith('--host=')) {
        const v = list[j].slice(7);
        if (isHostVal(v)) { host = v; continue; }
        return { error: badHost(v) };
      }
      out.push(list[j]);
    }
    return { out };
  };

  if (HOST_SUBS.has(cmd)) {
    const res = stripHost(args);
    if (res.error) return { host, restArgv: [], error: res.error };
    return { host, restArgv: [cmd, ...res.out] };
  }
  if (cmd === 'badges') {
    let k = 0;
    while (k < args.length) {
      if (args[k] === '--host') {
        if (isHostVal(args[k + 1])) { host = args[k + 1]; k += 2; continue; }
        return { host, restArgv: [], error: badHost(args[k + 1]) };
      }
      if (args[k].startsWith('--host=')) {
        const v = args[k].slice(7);
        if (isHostVal(v)) { host = v; k += 1; continue; }
        return { host, restArgv: [], error: badHost(v) };
      }
      break;
    }
    const [sub, ...subArgs] = args.slice(k);
    if (sub === 'list' || sub === 'remove') {
      const res = stripHost(subArgs);
      if (res.error) return { host, restArgv: [], error: res.error };
      return { host, restArgv: ['badges', sub, ...res.out] };
    }
    return { host, restArgv: ['badges', ...(sub !== undefined ? [sub, ...subArgs] : [])] };
  }
  return { host, restArgv: tail };
}

const flagVal = (args, name) => {
  const eq = args.find((a) => a.startsWith(`${name}=`));
  if (eq) return { present: true, value: eq.slice(name.length + 1) };
  const i = args.indexOf(name);
  if (i >= 0) return { present: true, value: args[i + 1] };
  return { present: false, value: undefined };
};

export async function main(argv, io) {
  let p;
  try {
    const { host, restArgv, error: hostError } = parseHostArgv(argv);
    if (hostError) { io.err(hostError); return 1; }
    const pluginRoot = fwd(fileURLToPath(ROOT)).replace(/\/$/, '');
    p = paths(io.env, { host, pluginRoot });
    const h = hostInfo(p);
    const [cmd, ...args] = restArgv;
    switch (cmd) {
      case 'set': {
        const { settings, warnings, chosen, changed } = setSettings(p, args, { hostName: h.name });
        io.out(changed.length ? `Changed: ${changed.join(', ')}` : 'Nothing changed.');
        if (chosen.includes('motion')) {
          if (h.isAgy) {
            if (settings.motion === 'on') {
              io.out('Warning: Antigravity does not refresh the status line every second, so motion/climb stays off on Antigravity.');
            }
          } else {
            try {
              const r = matchRefresh(p, { platform: io.platform });
              if (r) io.out(r.kept ? `Your status line keeps its own refresh time (${refreshWords(r.seconds)}), so juice left it as it is.`
                : `juice now refreshes ${refreshWords(r.seconds)}.`);
            } catch (e) {
              // An error code means the file couldn't be saved; without one, it couldn't be read, or its JSON is broken.
              io.out(e?.code ? `Warning: motion is saved, but the refresh time stays as it is. ${friendly(e, p, io)}`
                : e instanceof Unreadable ? `Warning: motion is saved, but juice can't read your ${h.name} settings file (settings.json), so the refresh time stays as it is. Make sure it is yours and you can read it, then try again.`
                : `Warning: motion is saved, but your ${h.name} settings file (settings.json) has a mistake in it, so the refresh time stays as it is. Ask ${h.agent} to fix it, then try again.`);
            }
          }
        }
        warnings.forEach((w) => io.out(`Warning: ${w}`));
        if (!settings.show.length) io.out(`Warning: ${NOTHING_SHOWN}`);
        return 0;
      }
      case 'get': {
        const { settings: { badges, ...rest }, warnings } = loadSettings(p);
        // The /juice skill runs get before every change, so badge commands (which can hold keys) never go in here.
        // fableOn tells the skill whether to ask before setup reads the login.
        const fableOn = h.isAgy ? false : readFetched(p, rest.fable, io.platform, io.now).on;
        const body = h.isAgy ? { host: p.host, ...rest, fableOn, badges: badges.length } : { ...rest, fableOn, badges: badges.length };
        io.out(JSON.stringify(body, null, 2));
        warnings.forEach((w) => io.out(`Warning: ${w}`)); // an unreadable juice.json must not pass for the defaults
        return 0;
      }
      case 'looks': {
        const { settings } = loadSettings(p);
        const useColor = args.includes('--color') && !io.env?.NO_COLOR && io.env?.TERM !== 'dumb';
        const baseTerm = useColor ? detectTerminal({ env: io.env, settings, claudeTheme: () => readClaudeTheme(p.claudeSettings), width: 160 }) : null;
        const term = useColor
          ? { ...baseTerm, columns: 160, colorDepth: settings.truecolor === 'off' ? '256' : 'truecolor' }
          : PREVIEW;
        const sample = withHost(SAMPLES.busy, p.host);
        LOOKS.forEach((l, n) => {
          const rendered = render(sample, applySet(settings, [`look=${l.id}`], { hostName: h.name }).settings, term).text;
          const preview = useColor ? rendered : strip(rendered);
          io.out(`${n + 1}. ${l.name} (${l.id}): ${l.note}\n${preview.split('\n').map((ln) => `   ${ln}`).join('\n')}`);
        });
        return 0;
      }
      case 'preview': {
        const VALUE_FLAGS = new Set(['--width', '--state', '--plan', '--look']);
        const BOOL_FLAGS = new Set(['--plain', '--color', '--details']);
        for (let idx = 0; idx < args.length; idx++) {
          const a = args[idx];
          if (BOOL_FLAGS.has(a)) continue;
          const eq = a.indexOf('=');
          if (eq > 0 && VALUE_FLAGS.has(a.slice(0, eq))) continue;
          if (VALUE_FLAGS.has(a)) { idx += 1; continue; }
          if (a.startsWith('-')) {
            io.err(`Unknown preview option: ${showCommand(a)}`);
            return 1;
          }
        }
        const { settings } = loadSettings(p);
        const wFlag = flagVal(args, '--width');
        const width = wFlag.present ? Number(wFlag.value) : null;
        if (wFlag.present && (!wFlag.value || !Number.isInteger(width) || width < 20 || width > 400)) {
          io.err('Give a whole number of columns from 20 to 400, for example: preview --width 80');
          return 1;
        }
        const sFlag = flagVal(args, '--state');
        const stateKey = sFlag.present ? sFlag.value : 'busy';
        if (!Object.hasOwn(SAMPLES, stateKey)) { io.err('Use --state quiet, busy or trouble.'); return 1; }
        const pFlag = flagVal(args, '--plan');
        const plan = pFlag.present ? pFlag.value : 'max';
        if (!['pro', 'max', 'payg', 'gateway'].includes(plan)) { io.err('Use --plan pro, max, payg or gateway.'); return 1; }
        const lFlag = flagVal(args, '--look');
        let viewSettings = settings;
        if (lFlag.present) {
          const lookId = String(lFlag.value ?? '').toLowerCase();
          if (!LOOKS.some((l) => l.id === lookId)) {
            io.err(`Unknown look '${showCommand(lFlag.value ?? '')}'. Use one of: ${LOOKS.map((l) => l.id).join(', ')}.`);
            return 1;
          }
          viewSettings = applySet(settings, [`look=${lookId}`], { hostName: h.name }).settings;
        }
        const plain = args.includes('--plain');
        const useColor = !plain && !io.env?.NO_COLOR && io.env?.TERM !== 'dumb';
        const baseTerm = detectTerminal({ env: io.env, settings: viewSettings, claudeTheme: () => readClaudeTheme(p.claudeSettings), width: width ?? undefined });
        const term = {
          ...baseTerm,
          ...(plain ? { ends: 'plain' } : {}),
          colorDepth: useColor ? (args.includes('--color') ? (viewSettings.truecolor === 'off' ? '256' : 'truecolor') : baseTerm.colorDepth) : 'none',
        };
        const data = withAccount(withHost(SAMPLES[stateKey], p.host), plan);
        const { text, dropped } = render(data, viewSettings, term);
        io.out(text);
        if (args.includes('--details') && dropped.length) io.out(`Dropped at ${term.columns} cols: ${dropped.join(', ')}`);
        return 0;
      }
      case 'status': {
        const { statusCommand } = await import('./status.js');
        let width = null, watchSec = null, notify = false;
        let oneline = false, tmux = false, json = false, colorFlag = false, all = false, check = false, history = false;
        for (let idx = 0; idx < args.length; idx++) {
          const a = args[idx];
          if (a === '--oneline') { oneline = true; continue; }
          if (a === '--tmux') { tmux = true; continue; }
          if (a === '--json') { json = true; continue; }
          if (a === '--color') { colorFlag = true; continue; }
          if (a === '--all') { all = true; continue; }
          if (a === '--check') { check = true; continue; }
          if (a === '--history') { history = true; continue; }
          if (a === '--notify') { notify = true; continue; }
          if (a.startsWith('--notify=')) {
            const v = a.slice(9).toLowerCase();
            if (v !== 'bell' && v !== 'os') { io.err('Use --notify, --notify=bell, or --notify=os.'); return 1; }
            notify = v; continue;
          }
          if (a === '--width' || a.startsWith('--width=')) {
            const val = a === '--width' ? args[++idx] : a.slice(8);
            const n = Number(val);
            if (!val || !Number.isInteger(n) || n < 20 || n > 400) {
              io.err('Give a whole number of columns from 20 to 400, for example: status --oneline --width 60');
              return 1;
            }
            width = n; continue;
          }
          if (a === '--watch' || a.startsWith('--watch=')) {
            let val = null;
            if (a.startsWith('--watch=')) val = a.slice(8);
            else if (args[idx + 1] && !args[idx + 1].startsWith('-')) val = args[++idx];
            if (val !== null) {
              const n = Number(val);
              if (!val || !Number.isInteger(n) || n < 1 || n > 300) {
                io.err('Give a whole number of seconds from 1 to 300, for example: status --watch 5');
                return 1;
              }
              watchSec = n;
            } else {
              watchSec = 5;
            }
            continue;
          }
          if (a.startsWith('-')) { io.err(`Unknown status option: ${showCommand(a)}`); return 1; }
        }
        if (watchSec !== null && (check || json)) {
          io.err('--watch cannot be combined with --check or --json.');
          return 1;
        }
        const canColor = !io.env?.NO_COLOR && io.env?.TERM !== 'dumb';
        const makeOpts = (nowDate) => ({
          env: io.env, platform: io.platform, now: nowDate,
          oneline, tmux, json, width, all, history, notify,
          color: canColor && (colorFlag || Boolean(process.stdout?.isTTY)),
          ...(io.spawnImpl ? { spawnImpl: io.spawnImpl } : {}),
          ...(io.writeBell ? { writeBell: io.writeBell } : {}),
        });
        if (watchSec !== null) {
          const isTty = Boolean(process.stdout?.isTTY);
          const renderFrame = (nowDate) => {
            const res = statusCommand(p, makeOpts(nowDate));
            const footer = `Refreshing every ${watchSec}s · press q or Ctrl+C to quit`;
            return [...res.lines, '', footer];
          };
          if (typeof io.watch === 'function') {
            await io.watch({ intervalSec: watchSec, renderFrame });
            return 0;
          }
          await new Promise((resolveWatch) => {
            const draw = () => {
              if (isTty) process.stdout.write('\x1b[2J\x1b[H');
              renderFrame(new Date()).forEach(io.out);
            };
            let done = false;
            const cleanup = () => {
              if (done) return;
              done = true;
              clearInterval(timer);
              process.off('SIGINT', cleanup);
              process.off('SIGTERM', cleanup);
              if (process.stdin?.isTTY) {
                process.stdin.off('data', onKey);
                try { process.stdin.setRawMode?.(false); } catch {}
                try { process.stdin.pause(); } catch {}
              }
              resolveWatch();
            };
            const onKey = (buf) => {
              const s = String(buf);
              if (s === 'q' || s === 'Q' || s === '\x03') cleanup();
            };
            draw();
            const timer = setInterval(draw, watchSec * 1000);
            process.on('SIGINT', cleanup);
            process.on('SIGTERM', cleanup);
            if (process.stdin?.isTTY) {
              try { process.stdin.setRawMode?.(true); } catch {}
              process.stdin.resume();
              process.stdin.on('data', onKey);
            }
          });
          return 0;
        }
        const res = statusCommand(p, makeOpts(io.now));
        res.lines.forEach(io.out);
        return check ? res.exitCode : 0;
      }
      case 'history': {
        const { historyReport } = await import('./history.js');
        let all = false, json = false, colorFlag = false;
        for (const a of args) {
          if (a === '--all') { all = true; continue; }
          if (a === '--json') { json = true; continue; }
          if (a === '--color') { colorFlag = true; continue; }
          if (a.startsWith('-')) { io.err(`Unknown history option: ${showCommand(a)}`); return 1; }
        }
        const canColor = !io.env?.NO_COLOR && io.env?.TERM !== 'dumb';
        const lines = historyReport(p, {
          env: io.env, platform: io.platform, now: io.now, all, json,
          color: canColor && (colorFlag || Boolean(process.stdout?.isTTY)),
        });
        lines.forEach(io.out);
        return 0;
      }
      case 'profile': {
        const { listProfiles, saveProfile, useProfile, deleteProfile } = await import('./profiles.js');
        const [sub, ...rest] = args;
        if (sub === 'list') {
          let jsonFlag = false;
          for (const a of rest) {
            if (a === '--json') { jsonFlag = true; continue; }
            io.err(`Unknown profile list option: ${showCommand(a)}`);
            return 1;
          }
          const items = listProfiles(p);
          if (jsonFlag) {
            io.out(JSON.stringify({ host: p.host, profiles: items }, null, 2));
            return 0;
          }
          if (!items.length) {
            io.out('No saved profiles yet. Save your current look with: juice profile save <name>');
            return 0;
          }
          items.forEach((it) => io.out(`${it.name}${it.active ? ' (active)' : ''} - ${it.summary}`));
          return 0;
        }
        if (sub === 'save') {
          const badFlag = rest.find((a) => a.startsWith('--'));
          if (badFlag) { io.err(`Unknown profile save option: ${showCommand(badFlag)}`); return 1; }
          if (rest.length > 1) { io.err('Give one profile name, for example: juice profile save desk'); return 1; }
          const saved = saveProfile(p, rest[0], io.now);
          io.out(`${saved.updated ? 'Updated' : 'Saved'} profile '${saved.name}' (${saved.summary}).`);
          return 0;
        }
        if (sub === 'use') {
          const badFlag = rest.find((a) => a.startsWith('--'));
          if (badFlag) { io.err(`Unknown profile use option: ${showCommand(badFlag)}`); return 1; }
          if (rest.length > 1) { io.err('Give one profile name, for example: juice profile use desk'); return 1; }
          const applied = useProfile(p, rest[0], { platform: io.platform });
          io.out(applied.changed.length
            ? `Switched to profile '${applied.name}' (${applied.summary}). Fable, alerts and badges were kept.`
            : `Already using profile '${applied.name}' (${applied.summary}).`);
          return 0;
        }
        if (sub === 'delete' || sub === 'remove') {
          let yes = false;
          const names = [];
          for (const a of rest) {
            if (a === '--yes') { yes = true; continue; }
            if (a.startsWith('--')) { io.err(`Unknown profile delete option: ${showCommand(a)}`); return 1; }
            names.push(a);
          }
          if (names.length > 1) { io.err('Give one profile name to delete, for example: juice profile delete laptop --yes'); return 1; }
          const name = names[0];
          const items = listProfiles(p);
          const norm = typeof name === 'string' ? name.trim().toLowerCase() : '';
          if (!norm || !items.some((it) => it.name === norm)) {
            io.err(norm ? `No profile named '${showCommand(norm)}'. Run juice profile list to see saved profiles.`
              : 'Give a profile name to delete, for example: juice profile delete laptop --yes');
            return 1;
          }
          if (!yes) {
            io.out(`This would delete saved profile '${norm}'.`);
            io.out('Run again with --yes to delete it.');
            return 2;
          }
          const del = deleteProfile(p, norm);
          io.out(`Deleted profile '${del.name}'.`);
          return 0;
        }
        io.err('Usage: juice profile save <name> | use <name> | list [--json] | delete <name> [--yes]');
        return 1;
      }
      case 'notify': {
        const [sub, ...rest] = args;
        if (sub !== 'test') {
          io.err('Usage: juice notify test [bell|os]');
          return 1;
        }
        let mode = null;
        for (let idx = 0; idx < rest.length; idx++) {
          const a = rest[idx];
          if (a === '--mode' || a.startsWith('--mode=')) {
            const v = (a === '--mode' ? rest[++idx] : a.slice(7))?.toLowerCase();
            if (v !== 'bell' && v !== 'os') { io.err('Use bell or os, for example: juice notify test os'); return 1; }
            mode = v; continue;
          }
          if (a.startsWith('-')) { io.err(`Unknown notify option: ${showCommand(a)}`); return 1; }
          const v = a.toLowerCase();
          if (v !== 'bell' && v !== 'os') { io.err('Use bell or os, for example: juice notify test os'); return 1; }
          if (mode !== null) { io.err('Give at most one mode (bell or os), for example: juice notify test os'); return 1; }
          mode = v;
        }
        if (!mode) {
          const cur = loadSettings(p).settings.notify;
          if (cur === 'bell' || cur === 'os') mode = cur;
          else {
            io.err('Proactive alerts are off (notify=off). Pass bell or os (for example: juice notify test os), or enable with: juice set notify=os');
            return 1;
          }
        }
        const { sendTestNotification } = await import('./notify.js');
        const sent = sendTestNotification({
          mode,
          platform: io.platform,
          env: io.env,
          ...(io.spawnImpl ? { spawnImpl: io.spawnImpl } : {}),
          ...(io.writeBell ? { writeBell: io.writeBell } : {}),
        });
        if (!sent) { io.err('Could not send the test notification.'); return 1; }
        io.out(`Sent test ${mode === 'os' ? 'desktop notification' : 'terminal bell'}.`);
        return 0;
      }
      case 'reset': {
        if (!args.includes('--yes')) {
          io.out('This would reset your juice visual settings to defaults (keeping your Fable setting, alerts and badges).');
          io.out('Run again with --yes to reset.');
          return 2;
        }
        const { badges: _b, fable: _f, notify: _n, ...visualDefaults } = DEFAULTS;
        updateSettings(p, () => {
          const changes = Object.fromEntries(Object.entries(visualDefaults).map(([k, v]) => [k, Array.isArray(v) ? [...v] : v]));
          return { changes };
        });
        if (!h.isAgy) {
          try { matchRefresh(p, { platform: io.platform }); } catch {}
        }
        io.out('Reset juice visual settings to defaults. Your Fable setting, alerts and badges were kept.');
        return 0;
      }
      case 'export': {
        const { settings } = loadSettings(p);
        const { badges: _b, fable: _f, notify: _n, ...portable } = settings;
        if (args.includes('--json')) {
          io.out(JSON.stringify(portable, null, 2));
        } else {
          const query = h.isAgy ? '?host=antigravity' : '';
          io.out(`${CUSTOMIZER_URL}${query}#c=${encodeLink(settings)}`);
        }
        return 0;
      }
      case 'import': {
        const yes = args.includes('--yes');
        let raw = args.filter((a) => a !== '--yes').join(' ').trim();
        if (!raw || raw === '-') {
          if (typeof io.stdin === 'string') raw = io.stdin.trim();
          else if (typeof io.readStdin === 'function') raw = String(await io.readStdin()).trim();
          else raw = '';
        }
        if (!raw) { io.err('Give a customizer link, #c=... code, or JSON object to import (or pipe via stdin).'); return 1; }
        let imported, importWarnings = [];
        try {
          if (raw.startsWith('{')) {
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
            const keys = Object.keys(parsed);
            const knownVisual = keys.filter((k) => VISUAL_KEYS.includes(k));
            if (!knownVisual.length) {
              io.err('No recognized juice visual settings found in that JSON.');
              return 1;
            }
            const unknownKeys = keys.filter((k) => !VISUAL_KEYS.includes(k) && k !== 'fable' && k !== 'badges' && k !== 'notify');
            const hadRestricted = keys.includes('fable') || keys.includes('badges') || keys.includes('notify');
            const { fable: _f, badges: _b, notify: _n, ...rest } = parsed;
            const res = sanitize(rest, { allowBadges: false });
            imported = res.settings;
            importWarnings = [
              ...(hadRestricted ? ['Skipped fable/badges/notify (must be set locally for security).'] : []),
              ...unknownKeys.map((k) => `Ignored unknown setting '${showCommand(k).slice(0, 30)}'.`),
              ...res.warnings,
            ];
          } else {
            const hashIdx = raw.indexOf('#');
            const hash = hashIdx >= 0 ? raw.slice(hashIdx) : raw;
            const res = parseLinkWithWarnings(hash);
            imported = res.settings;
            importWarnings = res.warnings;
          }
        } catch {
          io.err('That is not a valid juice customizer link or settings JSON.');
          return 1;
        }
        const { badges: _b, fable: _f, notify: _n, ...visual } = imported;
        if (!yes) {
          io.out(`This would apply imported settings (${visual.layout} layout, ${typeof visual.colors === 'string' ? visual.colors : 'custom'} colours, ${visual.battery} battery). Fable, alerts and badges stay as they are.`);
          importWarnings.forEach((w) => io.out(`Warning: ${w}`));
          if (!visual.show.length) io.out(`Warning: ${NOTHING_SHOWN}`);
          io.out('Run again with --yes to import.');
          return 2;
        }
        updateSettings(p, () => ({ changes: visual }));
        if (!h.isAgy) {
          try { matchRefresh(p, { platform: io.platform }); } catch {}
        }
        io.out('Imported settings. Your Fable setting, alerts and badges were kept.');
        importWarnings.forEach((w) => io.out(`Warning: ${w}`));
        if (!visual.show.length) io.out(`Warning: ${NOTHING_SHOWN}`);
        return 0;
      }
      case 'setup': {
        install(p, { pluginRoot, yes: args.includes('--yes'), platform: io.platform, env: io.env }).forEach(io.out);
        return 0;
      }
      case 'restore': restore(p, { platform: io.platform, env: io.env }).forEach(io.out); return 0;
      case 'doctor': {
        const { doctor, doctorJson } = await import('./doctor.js'); // pulls in the launcher and badges, which other commands never need
        const opts = { env: io.env, platform: io.platform, now: io.now, cwd: process.cwd(), version: version() };
        if (args.includes('--json')) io.out(JSON.stringify(doctorJson(p, opts), null, 2));
        else doctor(p, opts).forEach(io.out);
        return 0;
      }
      case 'customize': {
        const query = h.isAgy ? '?host=antigravity' : '';
        const url = `${CUSTOMIZER_URL}${query}#c=${encodeLink(loadSettings(p).settings)}`;
        io.out(url);
        io.open(url);
        return 0;
      }
      case 'badges': {
        const [sub, ...all] = args;
        // Only a final --yes is the go-ahead; one inside the command (npx --yes ccusage) belongs to the command.
        const yes = all.at(-1) === '--yes', rest = yes ? all.slice(0, -1) : all;
        if (sub === 'add') {
          // Parse trailing juice badge flags from the end (before --yes): --env, --interval, --position, --label, --shell.
          // Scanning right-to-left keeps the last occurrence when a flag is repeated; both --flag val and --flag=val work.
          let end = rest.length;
          let env, interval, position, label, shell;
          const TAIL_FLAGS = new Set(['--env', '--interval', '--position', '--label', '--shell']);
          const takeFlag = (flag, val) => {
            if (flag === '--env' && env === undefined) env = [...new Set(val.split(',').map((n) => n.trim()).filter(Boolean))];
            else if (flag === '--interval' && interval === undefined) interval = Number(val);
            else if (flag === '--position' && position === undefined) position = val.toLowerCase();
            else if (flag === '--label' && label === undefined) label = val;
            else if (flag === '--shell' && shell === undefined) shell = val.toLowerCase();
          };
          while (end >= 1) {
            const cur = rest[end - 1];
            const eq = cur.indexOf('=');
            if (eq > 0 && TAIL_FLAGS.has(cur.slice(0, eq))) {
              takeFlag(cur.slice(0, eq), cur.slice(eq + 1));
              end -= 1;
              continue;
            }
            if (end >= 2 && TAIL_FLAGS.has(rest[end - 2])) {
              takeFlag(rest[end - 2], cur);
              end -= 2;
              continue;
            }
            break;
          }
          env = env ?? [];
          const head = rest.slice(0, end);
          const command = head.join(' ');
          if (!command) { io.err('Give the command to add, for example: badges add "git branch --show-current" --yes'); return 1; }
          if (command.includes('\0')) { io.err('A badge command cannot contain a NUL character.'); return 1; }
          // Any leftover badge flag inside the command (e.g. dangling --interval or --env with spaced names) would be absorbed.
          if (head.includes('--env')) { io.err('Put the names right after --env, joined by commas with no spaces, for example: --env HTTPS_PROXY,NO_PROXY'); return 1; }
          const stray = head.find((tok) => TAIL_FLAGS.has(tok) || (tok.includes('=') && TAIL_FLAGS.has(tok.slice(0, tok.indexOf('=')))));
          if (stray) { io.err(`Put ${stray.split('=')[0]} at the end with its value, before --yes.`); return 1; }
          const opts = { ...(interval !== undefined ? { interval } : {}), ...(position !== undefined ? { position } : {}), ...(label !== undefined ? { label } : {}), ...(shell !== undefined ? { shell } : {}) };
          try { checkEnv(env); checkBadgeOpts(opts); } catch (e) { io.err(e.message); return 1; }
          const cleanedLabel = cleanBadgeLabel(opts.label);
          const list = badgeList(p), mine = (list.find((b) => b.command === command)?.first ?? 0) - 1;
          const prev = list[mine];
          const sameOpts = prev
            && (prev.env ?? []).join(',') === env.join(',')
            && prev.interval === opts.interval
            && (prev.position ?? 'left') === (opts.position ?? 'left')
            && (prev.label ?? undefined) === cleanedLabel
            && (prev.shell ?? 'auto') === (opts.shell ?? 'auto');
          if (mine >= 0 && sameOpts) { io.out(`That badge is already there, as badge ${mine + 1}.`); return 0; }
          const sees = env.length ? `also see ${env.join(', ')}` : 'see only the basic environment variables';
          const optBits = [
            opts.interval !== undefined && `refresh every ${opts.interval}s`,
            opts.position === 'right' && 'show on the right',
            cleanedLabel && `label "${showCommand(cleanedLabel)}"`,
            opts.shell && opts.shell !== 'auto' && `run via ${opts.shell}`,
          ].filter(Boolean);
          if (!yes) {
            // An update says so: re-adding without --env takes a badge's variables away.
            if (mine >= 0) {
              io.out(`Badge ${mine + 1} would then ${sees}${optBits.length ? ` (${optBits.join(', ')})` : ''}.`);
              io.out('Run again with --yes to change it.'); return 2;
            }
            io.out(`This badge would run: ${showCommand(command)}`);
            if (env.length) io.out(`It would also see these environment variables: ${env.join(', ')}`);
            if (optBits.length) io.out(`Options: ${optBits.join(', ')}.`);
            io.out('Run again with --yes to add it.'); return 2;
          }
          addBadge(p, command, env, opts);
          io.out(mine >= 0 ? `Updated badge ${mine + 1}: it will now ${sees}${optBits.length ? ` (${optBits.join(', ')})` : ''}.`
            : list.some((b) => b.command === command) ? `Approved badge: ${showCommand(command)}` : `Added badge: ${showCommand(command)}`);
          return 0;
        }
        if (sub === 'list') {
          const { settings, warnings } = loadSettings(p), list = badgeList(p, settings);
          const name = (c) => (all.includes('--show') ? showCommand(c) : hidden(c));
          const why = (b, n) => (b.approved ? (b.first !== n ? ` (a second copy of badge ${b.first}: remove it)` : '')
            : b.first ? ` (a copy of badge ${b.first} that never runs: remove it)`
              : ' (not approved on this computer, so it never runs: add the same command again to approve it)');
          // Names only, never values, so this is safe in the chat.
          const env = (b) => (b.env.length ? ` (also sees ${b.env.join(', ')})` : '');
          const meta = (b) => {
            const parts = [b.interval !== undefined && `${b.interval}s`, b.position === 'right' && 'right', b.label && `label:${showCommand(b.label)}`, b.shell && b.shell !== 'auto' && `shell:${b.shell}`].filter(Boolean);
            return parts.length ? ` [${parts.join(', ')}]` : '';
          };
          io.out(list.length ? list.map((b, i) => `${i + 1}. ${name(b.command)}${meta(b)}${env(b)}${why(b, i + 1)}`).join('\n') : 'No badges.');
          warnings.forEach((w) => io.out(`Warning: ${w}`));
          return 0;
        }
        if (sub === 'remove') {
          // remove takes only a number, so --yes may come before or after it.
          const n = Number(all.find((a) => a !== '--yes'));
          const command = badgeList(p)[n - 1]?.command;
          if (!Number.isInteger(n) || command === undefined) { io.err('No badge with that number. Run badges list to see them.'); return 1; }
          if (!all.includes('--yes')) { io.out(`This would remove badge ${n}: ${hidden(command)}`); io.out('Run again with --yes to remove it.'); return 2; }
          removeBadge(p, n);
          io.out(`Removed badge: ${hidden(command)}`);
          return 0;
        }
        io.err(USAGE); return 1;
      }
      case FABLE_REFRESH.command: {
        if (h.isAgy) return 0;
        const { settings } = loadSettings(p);
        if (readFetched(p, settings.fable, io.platform, io.now).on) {
          await refreshFable({ p, platform: io.platform, env: io.env, now: io.now, version: version() });
        }
        return 0;
      }
      case BADGE_REFRESH.command: {
        const key = args[0];
        if (!isBadgeKey(key)) { io.err('refresh-badges needs a 16-character key.'); return 1; }
        let stdinText;
        // Deleted once read: it holds the chat's project folder and transcript path, and nothing reads it again.
        const stash = BADGE_REFRESH.stash(p, key);
        try { stdinText = readFileSync(stash, 'utf8'); } catch { stdinText = ''; }
        try { rmSync(stash, { force: true }); } catch {} // a week-old one goes with the badge caches
        await refreshBadges({ p, settings: loadSettings(p).settings, key, stdinText, env: io.env });
        return 0;
      }
      case 'help': case '--help': case '-h': io.out(USAGE); return 0;
      default: io.err(USAGE); return 1;
    }
  } catch (e) {
    if (e instanceof NeedsConfirm) { io.out(e.message); return 2; }
    io.err(friendly(e, p, io));
    return 1;
  }
}

// Plain words for a file that can't be saved, not a raw error with the full path (and the person's name) in it.
const saveFails = (agent) => ({
  // Windows gives EPERM for a file another program holds open, too. Elsewhere a save replaces the file, so a folder's
  // owner or mode stops it (EACCES), and so does a locked file (EPERM: the Finder's Locked box, chattr +i).
  EPERM: process.platform === 'win32'
    ? `it is read-only or open in another program. Make it writable or close that program (${agent} can help), then try again.`
    : `it or a folder it goes in is read-only, locked or belongs to another user. Make them yours and writable (${agent} can help), then try again.`,
  EROFS: `the disk is read-only. Use a folder on a disk you can write to, then try again.`,
  EBUSY: 'another program is using it. Close that program, then try again.',
  ENOSPC: 'the disk is full. Free some space, then try again.',
  ENOTDIR: 'a folder it needs is really a file. Check that your folder is the right one, then try again.',
});
export const friendly = (e, p, io) => {
  const h = hostInfo(p);
  const fails = saveFails(h.agent);
  fails.EACCES = fails.EPERM;
  if (!h.isAgy) {
    fails.EROFS = 'the disk is read-only. Use a Claude folder on a disk you can write to, then try again.';
    fails.ENOTDIR = 'a folder it needs is really a file. Check that your Claude folder is the right one, then try again.';
  }
  fails.EEXIST = fails.ENOTDIR;
  return fails[e?.code] ? `juice couldn't save a file in your ${h.folder} because ${fails[e.code]}` : hideHome(e?.message || 'Something went wrong.', io?.env ?? process.env, io?.platform ?? process.platform);
};
