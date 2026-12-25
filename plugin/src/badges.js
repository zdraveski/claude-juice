// Badges: user-added shell commands whose first output line is shown before the batteries.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { writeFileSync, mkdirSync, chmodSync, statSync, rmSync } from 'node:fs';
import { join, win32 } from 'node:path';
import { createRequire } from 'node:module';
import { cut, strip, ESCAPES } from './render/ansi.js';
import { readJson, readText, writeAtomic, writeJsonAtomic, withFileLock, removeOld, holdLock } from './cache.js';
import { loadSettings, updateSettings } from './settings.js';
import { sanitize, ENV_NAME, MAX_ENV, BADGE_SHELLS, BADGE_POSITIONS, cleanBadgeLabel } from './schema.js';

// Escapes control chars, BiDi overrides, and invisible/zero-width marks into visible tokens
// so reviewing or listing a badge command can never hide payloads or emit terminal escapes.
const UNSAFE_DISPLAY = /[\x00-\x1f\x7f-\x9f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u2029\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb\u{e0000}-\u{e007f}]/gu;
const NAMED_ESCAPE = { '\n': '\\n', '\r': '\\r', '\t': '\\t' };
export function showCommand(c) {
  return String(c).replace(UNSAFE_DISPLAY, (ch) => {
    if (NAMED_ESCAPE[ch]) return NAMED_ESCAPE[ch];
    const cp = ch.codePointAt(0);
    if (cp <= 0xff) return `\\x${cp.toString(16).padStart(2, '0')}`;
    if (cp <= 0xffff) return `\\u${cp.toString(16).padStart(4, '0')}`;
    return `\\u{${cp.toString(16)}}`;
  });
}

const TIMEOUT_MS = 2000;
// How long a badge's output counts as current; Claude Code redraws on every tool call, so this caps how often commands run.
const FRESH_MS = 30000;
// How long a failing command's old text stays, and how long an unsaveable cache holds the refresher back: ten missed refreshes.
const GRACE_MS = 10 * FRESH_MS;
const WIDTH = 40;
const MAX_OUT = 4096;
const KEEP_MS = 7 * 86400000;
// What a shell and everyday tools (git, node, cmd, ccusage) need to run; keys and tokens stay out unless a badge names
// them. Certificate paths are in, so HTTPS works on networks that inspect it; proxy URLs can hold a password, so they
// are opt-in. Case-blind: Windows spells them Path, SystemRoot and so on.
const BASIC_ENV = /^(PATH|PATHEXT|HOME|USERPROFILE|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|PROGRAMDATA|ALLUSERSPROFILE|PROGRAMFILES|PROGRAMFILES\(X86\)|PROGRAMW6432|COMMONPROGRAMFILES|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|OS|COMPUTERNAME|USERDOMAIN|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS|TEMP|TMP|TMPDIR|USER|USERNAME|LOGNAME|SHELL|LANG|LANGUAGE|LC_[A-Z]+|TZ|TERM|COLORTERM|NO_COLOR|COLUMNS|XDG_[A-Z_]+|CLAUDE_CONFIG_DIR|CLAUDE_CODE_GIT_BASH_PATH|AGY_CONFIG_DIR|AGY_GLOBAL_CONFIG_DIR|JUICE_HOST|NODE_EXTRA_CA_CERTS|SSL_CERT_FILE|SSL_CERT_DIR|NO_PROXY)$/i;
export function badgeEnv(env, extra = [], platform = process.platform) {
  const more = new Set(extra.map((n) => n.toUpperCase()));
  const kept = Object.fromEntries(
    Object.entries(env).filter(([k]) => (BASIC_ENV.test(k) || more.has(k.toUpperCase()))
      && (platform !== 'win32' || !/^NoDefaultCurrentDirectoryInExePath$/i.test(k))),
  );
  // cmd.exe looks in the current folder before PATH, and a badge runs in the project folder: without this, a git.bat
  // planted in a cloned repo would run in place of git.
  return platform === 'win32' ? { ...kept, NoDefaultCurrentDirectoryInExePath: '1' } : kept;
}
export function cleanBadge(raw) {
  const line = String(raw).split(/\r?\n/)[0];
  // Keep SGR colour codes; drop every other escape and control character.
  const clean = line.replace(ESCAPES, (m) => (/^\x1b\[[0-9;]*m$/.test(m) ? m : ''));
  const out = cut(clean, WIDTH);
  return clean.includes('\x1b') ? out : out.slice(0, -4); // cut's reset is only needed after colour
}

// The badge refresher a draw starts: the lock that stops a second one starting, how long it holds, the juice.js
// command it runs, and the file that hands it the draw's stdin. Its key is badgeKey; the Fable refresher's is in fetched.js.
export const BADGE_REFRESH = {
  lock: (key) => `badges-${key}`, holdMs: 6000, command: 'refresh-badges',
  stash: (p, key) => join(p.cacheDir, 'badges', `${key}.stdin.json`),
  isLock: (f) => /^badges-.*\.(lock|steal)$/.test(f), // its locks and their stale-lock markers
};

export function badgeKey(stdin) {
  const sid = stdin?.session_id || stdin?.conversation_id;
  const cwd = stdin?.workspace?.current_dir || stdin?.cwd;
  const text = `${sid}\0${cwd}`;
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}
// What refresh-badges accepts as a key: what badgeKey makes, and nothing that could reach outside the cache folder.
export const isBadgeKey = (key) => /^[0-9a-f]{16}$/.test(key ?? '');

const file = (p, key) => join(p.cacheDir, 'badges', `${key}.json`);

// Texts are matched by command, not position, so removing a badge never shows its text in another's place.
const textFor = (c, command) => (Array.isArray(c?.commands) && Array.isArray(c.texts) ? c.texts[c.commands.indexOf(command)] : undefined);

export function readBadges(p, key, now, badgesOrCommands) {
  const c = readJson(file(p, key));
  const tNow = now.getTime();
  const age = tNow - c?.at;
  const list = badgesOrCommands.map((b) => (typeof b === 'string' ? { command: b } : b));
  const freshMs = (b) => (Number.isInteger(b.interval) ? b.interval * 1000 : FRESH_MS);
  const minFresh = list.length ? list.reduce((min, b) => Math.min(min, freshMs(b)), Infinity) : FRESH_MS;
  const ranAtFor = (cmd) => {
    const idx = Array.isArray(c?.commands) ? c.commands.indexOf(cmd) : -1;
    if (idx < 0) return undefined;
    const t = Array.isArray(c?.ranAt) ? c.ranAt[idx] : undefined;
    return typeof t === 'number' ? t : c?.at;
  };
  const format = (b) => {
    const t = textFor(c, b.command);
    if (typeof t !== 'string' || !t) return '';
    const cleaned = cleanBadge(t);
    if (!cleaned || !strip(cleaned).trim()) return '';
    return b.label ? cleanBadge(`${b.label} ${cleaned}`) : cleaned;
  };
  const left = [], right = [], texts = [];
  let stale = list.length ? false : !(age >= 0 && age <= FRESH_MS);
  for (const b of list) {
    const out = format(b);
    texts.push(out);
    if (b.position === 'right') right.push(out);
    else left.push(out);
    const bAge = tNow - ranAtFor(b.command);
    if (!(bAge >= 0 && bAge <= freshMs(b))) stale = true;
  }
  // Cleaned again: the cache is a file anyone could have edited, and the terminal obeys what it is sent.
  return { texts, left, right, stale, minFresh };
}

// child_process is loaded only when a command runs: the status line reads badges far more often than it runs them.
// getBuiltinModule came in Node 22.3 and 20.16; an older Node, which still draws the line, loads it the old way.
const spawn = (...a) => (process.getBuiltinModule?.('node:child_process') ?? createRequire(import.meta.url)('node:child_process')).spawn(...a);

const WIN_ABS = /^[A-Za-z]:[\\/]/;
const envVal = (env, name) => {
  if (!env || typeof env !== 'object') return undefined;
  const want = name.toLowerCase();
  for (const [k, v] of Object.entries(env)) {
    if (k.toLowerCase() === want) return v;
  }
  return undefined;
};
const isFileSync = (p) => { try { return statSync(p).isFile(); } catch { return false; } };

// Searches only drive-anchored absolute directories in PATH (skipping empty, '.' and relative entries)
// so Windows never resolves a bare executable name from options.cwd.
export function resolveWinExe(names, env = process.env, { skip, isFile = isFileSync } = {}) {
  const pathStr = envVal(env, 'PATH');
  if (typeof pathStr !== 'string' || !pathStr) return null;
  for (const rawDir of pathStr.split(';')) {
    const dir = rawDir.trim().replace(/^"+|"+$/g, '');
    if (!dir || dir === '.' || !WIN_ABS.test(dir)) continue;
    for (const name of names) {
      const full = win32.join(dir, name);
      if (skip && skip(full, dir)) continue;
      if (isFile(full)) return full;
    }
  }
  return null;
}

function resolveWinBash(env, isFile = isFileSync) {
  const sysRoot = envVal(env, 'SystemRoot') || envVal(process.env, 'SystemRoot') || 'C:\\Windows';
  const sys32 = win32.join(sysRoot, 'System32').replace(/[\\/]+$/, '').toLowerCase();
  const isSys32 = (p) => win32.dirname(win32.normalize(p)).replace(/[\\/]+$/, '').toLowerCase() === sys32;

  const explicit = envVal(env, 'CLAUDE_CODE_GIT_BASH_PATH');
  if (typeof explicit === 'string') {
    const clean = explicit.trim().replace(/^"+|"+$/g, '');
    if (WIN_ABS.test(clean) && isFile(clean)) return { file: clean, wsl: isSys32(clean) };
  }
  const pfEnv = [
    envVal(env, 'ProgramFiles'),
    envVal(env, 'ProgramW6432'),
    envVal(env, 'ProgramFiles(x86)'),
  ].filter(Boolean);
  const progFiles = (pfEnv.length ? pfEnv : ['C:\\Program Files'])
    .map((d) => (typeof d === 'string' ? d.trim().replace(/^"+|"+$/g, '') : ''))
    .filter((d, i, a) => WIN_ABS.test(d) && a.indexOf(d) === i);
  for (const base of progFiles) {
    for (const rel of ['Git\\bin\\bash.exe', 'Git\\usr\\bin\\bash.exe']) {
      const cand = win32.join(base, rel);
      if (isFile(cand)) return { file: cand, wsl: false };
    }
  }
  const nonSys = resolveWinExe(['bash.exe'], env, { skip: (full) => isSys32(full), isFile });
  if (nonSys) return { file: nonSys, wsl: false };
  const sysCand = win32.join(sysRoot, 'System32', 'bash.exe');
  const sysBash = resolveWinExe(['bash.exe'], env, { isFile }) || (isFile(sysCand) ? sysCand : null);
  return sysBash ? { file: sysBash, wsl: isSys32(sysBash) } : null;
}

function withWslEnv(env, extraNames) {
  const names = (Array.isArray(extraNames) ? extraNames : []).filter((n) => typeof n === 'string' && ENV_NAME.test(n));
  if (!names.length) return env;
  const out = {};
  let existing = '';
  for (const [k, v] of Object.entries(env ?? {})) {
    if (k.toLowerCase() === 'wslenv') existing = typeof v === 'string' ? v : '';
    else out[k] = v;
  }
  const parts = existing.split(':').filter(Boolean);
  const have = new Set(parts.map((p) => p.split('/')[0].toUpperCase()));
  for (const n of names) {
    if (!have.has(n.toUpperCase())) {
      parts.push(n);
      have.add(n.toUpperCase());
    }
  }
  out.WSLENV = parts.join(':');
  return out;
}

// Kills the shell and anything it started, and frees the pipe so it can't keep us alive.
function killTree(child) {
  try {
    if (process.platform === 'win32') spawn(join(envVal(process.env, 'SystemRoot') ?? 'C:\\Windows', 'System32', 'taskkill.exe'), ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => {});
    else process.kill(-child.pid, 'SIGKILL');
  } catch { try { child.kill(); } catch {} }
  try { child.stdout.destroy(); } catch {}
}

export function spawnSpec(command, shell, platform = process.platform, env = process.env, { extraEnv, isFile = isFileSync } = {}) {
  if (!shell || shell === 'auto') return { file: command, args: null, shellOpt: true, env };
  if (shell === 'cmd') {
    if (platform !== 'win32') return { file: command, args: null, shellOpt: true, env };
    const rawComSpec = envVal(env, 'ComSpec') || envVal(process.env, 'ComSpec');
    const sysRoot = envVal(env, 'SystemRoot') || envVal(process.env, 'SystemRoot') || 'C:\\Windows';
    const comSpec = typeof rawComSpec === 'string' && WIN_ABS.test(rawComSpec.trim())
      ? rawComSpec.trim()
      : win32.join(sysRoot, 'System32', 'cmd.exe');
    return { file: command, args: null, shellOpt: comSpec, env };
  }
  if (shell === 'pwsh') {
    if (platform === 'win32') {
      const file = resolveWinExe(['pwsh.exe'], env, { isFile });
      if (!file) return null;
      return { file, args: ['-NoProfile', '-NonInteractive', '-Command', command], shellOpt: false, env };
    }
    return { file: 'pwsh', args: ['-NoProfile', '-NonInteractive', '-Command', command], shellOpt: false, env };
  }
  if (shell === 'bash') {
    if (platform === 'win32') {
      const found = resolveWinBash(env, isFile);
      if (!found) return null;
      const extra = Array.isArray(extraEnv)
        ? extraEnv
        : Object.keys(env ?? {}).filter((k) => !BASIC_ENV.test(k) && !/^(NoDefaultCurrentDirectoryInExePath|WSLENV)$/i.test(k));
      return { file: found.file, args: ['-c', command], shellOpt: false, env: found.wsl ? withWslEnv(env, extra) : env };
    }
    return { file: 'bash', args: ['-c', command], shellOpt: false, env };
  }
  return { file: command, args: null, shellOpt: true, env };
}

export function run(command, { input, timeoutMs, cwd, env, shell = 'auto', extraEnv }) {
  return new Promise((resolve) => {
    let out = '', done = false;
    const finish = (r) => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
    let child;
    const spec = spawnSpec(command, shell, process.platform, env ?? process.env, { extraEnv });
    if (!spec) return resolve({ ok: false, stdout: '' });
    // stderr is never read, so it is not opened: a helper the command starts could otherwise hold it, and us, open.
    try {
      const opts = { cwd, env: spec.env ?? env, windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'ignore'] };
      child = spec.args ? spawn(spec.file, spec.args, opts) : spawn(spec.file, { ...opts, shell: spec.shellOpt });
    } catch { return resolve({ ok: false, stdout: '' }); }
    const timer = setTimeout(() => { killTree(child); finish({ ok: false, stdout: '' }); }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => { if (out.length < MAX_OUT) out = (out + d).slice(0, MAX_OUT); });
    child.stdin.on('error', () => {});
    child.on('error', () => finish({ ok: false, stdout: '' }));
    child.on('close', (code) => finish({ ok: code === 0, stdout: out }));
    // 'close' waits for stdout to end, which never happens while a helper it started still holds it.
    // So once the command itself has exited, take what arrived and stop waiting.
    // A helper it left behind would pile up, one per refresh, so its process group goes too. Windows has no
    // groups, and taskkill /T can't find the children of a process that has already exited.
    child.on('exit', (code) => setTimeout(() => {
      if (process.platform !== 'win32') { try { process.kill(-child.pid, 'SIGKILL'); } catch {} }
      try { child.stdout.destroy(); } catch {}
      finish({ ok: code === 0, stdout: out });
    }, 100));
    child.stdin.end(input);
  });
}

// A badge runs only if this computer approved it: `badges add --yes` signs the command with a secret that never
// leaves this machine's juice-cache. A juice.json copied from elsewhere, or edited by hand, carries no valid
// signature, so its commands never run.
const secretFile = (p) => join(p.cacheDir, 'badge-secret');
const SECRET = /^[0-9a-f]{64}$/;
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function readSecret(p) {
  try { const s = readText(secretFile(p)).trim(); return SECRET.test(s) ? s : null; } catch { return null; }
}
// Created exclusively (wx) so two concurrent creators never overwrite each other's secret and orphan signatures.
// If an existing file is empty or half-written (a crash, a full disk), it is replaced atomically under a lock.
function secret(p, create) {
  const s = readSecret(p);
  if (s || !create) return s;
  mkdirSync(p.cacheDir, { recursive: true, mode: 0o700 });
  const f = secretFile(p);
  const key = randomBytes(32).toString('hex');
  try {
    writeFileSync(f, key, { flag: 'wx', mode: 0o600 });
    return key;
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
  }
  // Another process won the exclusive create; wait briefly in case it is still writing its 64 bytes.
  const waitUntil = Date.now() + 100;
  for (;;) {
    const existing = readSecret(p);
    if (existing) return existing;
    if (Date.now() >= waitUntil) break;
    pause(5);
  }
  return withFileLock(`${f}.lock`, () => {
    const existing = readSecret(p);
    if (existing) return existing;
    const replacement = randomBytes(32).toString('hex');
    writeAtomic(f, replacement);
    if (process.platform !== 'win32') { try { chmodSync(f, 0o600); } catch {} }
    return replacement;
  });
}
const signV1 = (key, command) => createHmac('sha256', key).update(command).digest('hex');
const signV3 = (key, b) => createHmac('sha256', key).update(JSON.stringify([
  'v3',
  b.command,
  b.shell || 'auto',
  Array.isArray(b.env) ? [...b.env].sort() : [],
  b.interval ?? null,
  b.position || 'left',
  b.label || '',
])).digest('hex');

const HEX64 = /^[0-9a-f]{64}$/;
function sigEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !HEX64.test(a) || !HEX64.test(b)) return false;
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

// The command and all of its security-relevant options, approved on this computer.
export const approve = (p, command, optsOrShell = {}) => {
  const opts = typeof optsOrShell === 'string' ? { shell: optsOrShell } : (optsOrShell ?? {});
  const env = Array.isArray(opts.env) ? [...new Set(opts.env)] : [];
  const label = cleanBadgeLabel(opts.label);
  const badge = {
    command,
    ...(env.length ? { env } : {}),
    ...(Number.isInteger(opts.interval) ? { interval: opts.interval } : {}),
    ...(opts.position && opts.position !== 'left' ? { position: opts.position } : {}),
    ...(label !== undefined ? { label } : {}),
    ...(opts.shell && opts.shell !== 'auto' ? { shell: opts.shell } : {}),
  };
  return { ...badge, sig: signV3(secret(p, true), badge) };
};

export function approved(p, badges) {
  const key = badges.some((b) => b.sig) ? secret(p, false) : null;
  if (!key) return [];
  return badges.filter((b) => {
    if (typeof b?.command !== 'string' || !b.command || b.command.includes('\0')) return false;
    if (b.env !== undefined && !Array.isArray(b.env)) return false;
    if (sigEqual(b.sig, signV3(key, b))) return true;
    const isPlainV1 = (!b.shell || b.shell === 'auto')
      && (b.interval === undefined || b.interval === null)
      && (!b.position || b.position === 'left')
      && !b.label
      && !b.env?.length;
    return isPlainV1 && sigEqual(b.sig, signV1(key, b.command));
  });
}

export async function refreshBadges({ p, settings, key, stdinText, runImpl = run, now = Date.now(), env = process.env }) {
  try {
    const prev = readJson(file(p, key));
    const ok = approved(p, settings.badges), commands = ok.map((b) => b.command);
    // The old text of a failing command is kept only briefly after its last success: an old branch name is not current.
    const idxFor = (c) => (Array.isArray(prev?.commands) ? prev.commands.indexOf(c) : -1);
    const okAtFor = (c) => { const i = idxFor(c); return i >= 0 ? prev?.okAt?.[i] : undefined; };
    const ranAtFor = (c) => { const i = idxFor(c); return i >= 0 ? prev?.ranAt?.[i] : undefined; };
    const intervalMsOf = (b) => (Number.isInteger(b.interval) ? b.interval * 1000 : FRESH_MS);
    const keep = (b) => {
      const okAt = okAtFor(b.command);
      const graceMs = Math.max(GRACE_MS, 2 * intervalMsOf(b));
      return typeof okAt === 'number' && now - okAt >= 0 && now - okAt <= graceMs ? [textFor(prev, b.command) ?? '', okAt, now] : ['', undefined, now];
    };
    // Host's current folder, which the cache key already uses: a command like git branch must see that repo.
    let cwd;
    try {
      const parsed = JSON.parse(stdinText);
      const d = parsed?.workspace?.current_dir || parsed?.cwd;
      if (typeof d === 'string' && statSync(d).isDirectory()) cwd = d;
    } catch {}
    const isDue = (b) => {
      const prevRan = ranAtFor(b.command);
      return !(typeof prevRan === 'number' && now - prevRan >= 0 && now - prevRan < intervalMsOf(b));
    };
    const selective = ok.some(isDue);
    const results = await Promise.all(ok.map(async (b) => {
      const { command, env: extra, shell } = b;
      // When a faster badge triggers a refresh, keep still-fresh slower badges without re-running them.
      if (selective && !isDue(b)) {
        return [textFor(prev, command) ?? '', okAtFor(command), ranAtFor(command)];
      }
      try {
        const r = await runImpl(command, { input: stdinText, timeoutMs: TIMEOUT_MS, cwd, env: badgeEnv(env, extra), shell: shell ?? 'auto', extraEnv: extra });
        return r.ok ? [cleanBadge(r.stdout), now, now] : keep(b);
      } catch { return keep(b); }
    }));
    try {
      writeJsonAtomic(file(p, key), {
        texts: results.map((r) => r[0]),
        commands,
        okAt: results.map((r) => r[1] ?? null),
        ranAt: results.map((r) => r[2] ?? now),
        at: now,
      });
    } catch {
      holdLock(p, BADGE_REFRESH.lock(key), now, GRACE_MS); // not saved, so every draw would run the commands again
    }
  } catch {}
  sweep(p);
}

// Deletes only badge caches, badge locks, their stale-lock markers and leftover temp files nobody has touched for a week.
// takeLock clears a session's old markers only while that session runs, so an ended session's last one is cleared here.
function sweep(p) {
  removeOld(join(p.cacheDir, 'badges'), (f) => /\.json$|\.tmp$/.test(f), KEEP_MS);
  removeOld(p.cacheDir, (f) => BADGE_REFRESH.isLock(f) || f.endsWith('.tmp'), KEEP_MS);
}

// env: names of extra environment variables the command may see. All security-relevant badge fields
// (command, shell, env, interval, position, label) are HMAC-signed so tampering juice.json invalidates approval.
// Throws with a message for the person when the names can't be used.
export function checkEnv(env) {
  const bad = env.find((n) => !ENV_NAME.test(n));
  if (bad !== undefined) throw new Error(`${showCommand(bad)} isn't a variable name: use letters, digits and _.`);
  if (env.length > MAX_ENV) throw new Error(`A badge can see at most ${MAX_ENV} extra variables.`);
}

export function checkBadgeOpts({ interval, position, label, shell } = {}) {
  if (interval !== undefined && (!Number.isInteger(interval) || interval < 5 || interval > 300)) {
    throw new Error('Badge --interval must be a whole number of seconds from 5 to 300.');
  }
  if (position !== undefined && !BADGE_POSITIONS.includes(position)) {
    throw new Error(`Badge --position must be one of: ${BADGE_POSITIONS.join(', ')}.`);
  }
  if (shell !== undefined && !BADGE_SHELLS.includes(shell)) {
    throw new Error(`Badge --shell must be one of: ${BADGE_SHELLS.join(', ')}.`);
  }
  if (label !== undefined && (typeof label !== 'string' || strip(label.replace(/[\r\n\t]+/g, ' ')).trim().length > 16)) {
    throw new Error('Badge --label must be at most 16 characters.');
  }
}

// The badges as juice.json holds them, and where each one this version can read sits: add and remove edit these, so an
// entry it can't read (a newer juice's, or one gone wrong) and any field it doesn't know stay as they are.
function rawBadges(file) {
  const all = Array.isArray(file.badges) ? file.badges : [];
  return { all, valid: all.flatMap((b, i) => (sanitize({ badges: [b] }, { allowBadges: true }).settings.badges.length ? [i] : [])) };
}

export function addBadge(p, command, env = [], opts = {}) {
  let invalidate = false;
  updateSettings(p, ({ file, settings }) => {
    if (typeof command !== 'string' || command.length < 1 || command.length > 500) throw new Error('A badge command must be 1 to 500 characters.');
    if (command.includes('\0')) throw new Error('A badge command cannot contain a NUL character.');
    const uniqEnv = [...new Set(env)];
    checkEnv(uniqEnv);
    checkBadgeOpts(opts);
    const shell = opts.shell && opts.shell !== 'auto' ? opts.shell : undefined;
    const position = opts.position && opts.position !== 'left' ? opts.position : undefined;
    const interval = Number.isInteger(opts.interval) ? opts.interval : undefined;
    const label = cleanBadgeLabel(opts.label);
    const badge = approve(p, command, { shell, env: uniqEnv, interval, position, label });
    // The same command again takes its new variables/options in place. A copy this computer never approved (from a copied
    // juice.json) is approved where it stands, so it keeps its place.
    const ok = new Set(approved(p, settings.badges)), same = (b) => b.command === command;
    const i = [settings.badges.findIndex((b) => same(b) && ok.has(b)), settings.badges.findIndex(same)].find((n) => n >= 0) ?? -1;
    const { all, valid } = rawBadges(file);
    const badges = [...all];
    if (i < 0) badges.push(badge);
    else {
      const prev = settings.badges[i];
      if (
        (prev.shell ?? 'auto') !== (shell ?? 'auto')
        || (prev.env ?? []).join(',') !== uniqEnv.join(',')
        || prev.interval !== interval
        || (prev.position ?? 'left') !== (position ?? 'left')
        || (prev.label ?? '') !== (label ?? '')
      ) invalidate = true;
      badges[valid[i]] = { ...all[valid[i]], ...badge };
      if (!uniqEnv.length) delete badges[valid[i]].env;
      if (interval === undefined) delete badges[valid[i]].interval;
      if (position === undefined) delete badges[valid[i]].position;
      if (label === undefined) delete badges[valid[i]].label;
      if (shell === undefined) delete badges[valid[i]].shell;
    }
    return { changes: { badges } };
  });
  if (invalidate) {
    try { rmSync(join(p.cacheDir, 'badges'), { recursive: true, force: true }); } catch {}
  }
}

// Each badge, whether this computer approved it, and the first approved badge running the same command
// (from 1, 0 if none): 1.4.0 could leave a second copy of one. settings: juice.json as the caller already read it.
export function badgeList(p, settings = loadSettings(p).settings) {
  const { badges } = settings, ok = new Set(approved(p, badges));
  const first = (c) => badges.findIndex((b) => b.command === c && ok.has(b)) + 1;
  return badges.map((b) => ({
    command: b.command,
    env: b.env ?? [],
    ...(b.interval !== undefined ? { interval: b.interval } : {}),
    ...(b.position !== undefined ? { position: b.position } : {}),
    ...(b.label !== undefined ? { label: b.label } : {}),
    ...(b.shell !== undefined ? { shell: b.shell } : {}),
    approved: ok.has(b),
    first: first(b.command),
  }));
}

export function removeBadge(p, n) {
  updateSettings(p, ({ file }) => {
    const { all, valid } = rawBadges(file);
    return { changes: { badges: all.filter((_, i) => i !== valid[n - 1]) } };
  });
  // Only approved badges refresh, and only a refresh runs the sweep: the saved outputs hold the command text (a key
  // typed into it too) and session details, so they go at once, not when the last badge goes. The next refresh makes them anew.
  // Best effort: the badge is already removed, and a file a refresher still holds open on Windows must not fail that.
  try { rmSync(join(p.cacheDir, 'badges'), { recursive: true, force: true }); } catch {}
}
