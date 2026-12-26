import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, mkdirSync, unlinkSync, statSync, lstatSync, readlinkSync, chmodSync, readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Windows can briefly reject reads while another process renames a file into place.
export function readText(file, maxWaitMs = 50) {
  const start = Date.now();
  for (let attempt = 0; ; attempt++) {
    try { return readFileSync(file, 'utf8'); } catch (e) {
      const transient = process.platform === 'win32' && /^(EPERM|EACCES|EBUSY)$/.test(e.code);
      if (!transient || (attempt >= 2 && Date.now() - start >= maxWaitMs)) throw e;
      pause(2);
    }
  }
}

// Notepad and PowerShell 5.1 start files with a BOM, which JSON.parse rejects.
export function readJson(file) {
  try { return JSON.parse(readText(file).replace(/^\ufeff/, '')); } catch { return null; }
}

// A settings file the person owns (settings.json, juice.json), read once, saying why it gave nothing: 'missing' (or
// empty: a crash, a full disk), 'locked' (any read error but a missing file: one juice can't open may still be fine,
// so it is never called broken, and never overwritten), 'broken' (not JSON, or JSON that is no settings object), or 'ok'.
export function readOwnJson(file) {
  let text;
  try { text = readText(file).replace(/^\ufeff/, ''); } catch (e) {
    return { state: e.code === 'ENOENT' || e.code === 'ENOTDIR' ? 'missing' : 'locked', value: null };
  }
  if (!text.trim()) return { state: 'missing', value: null };
  let value = null;
  try { value = JSON.parse(text); } catch {}
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? { state: 'ok', value } : { state: 'broken', value: null };
}

export const HOT_WRITE = { maxWaitMs: 30 };

// Deletes the files in dir that `ok` picks and nobody has touched for keepMs. Claude Code can stop a status line
// run between writing a temp copy and renaming it into place, so stray .tmp files are swept from time to time.
// Dated far ahead counts as old too: the clock was wrong when they were written, and waiting would take that long.
const touchedWithin = (st, ms) => Math.abs(Date.now() - st.mtimeMs) < ms;
export function removeOld(dir, ok, keepMs) {
  try {
    for (const f of readdirSync(dir)) {
      if (!ok(f)) continue;
      try { if (!touchedWithin(statSync(join(dir, f)), keepMs)) unlinkSync(join(dir, f)); } catch {}
    }
  } catch {}
}

function resolveThroughLink(file) {
  let cur = file;
  const seen = new Set();
  for (let i = 0; i < 40; i++) {
    const st = lstatSync(cur, { throwIfNoEntry: false });
    if (!st?.isSymbolicLink()) return cur;
    try { return realpathSync(cur); } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
    const key = resolve(cur);
    if (seen.has(key)) throw Object.assign(new Error(`Too many levels of symbolic links: ${file}`), { code: 'ELOOP' });
    seen.add(key);
    let base = dirname(cur);
    try { base = realpathSync(base); } catch {}
    cur = resolve(base, readlinkSync(cur));
  }
  throw Object.assign(new Error(`Too many levels of symbolic links: ${file}`), { code: 'ELOOP' });
}

export const writeJsonAtomic = (file, value, opts) => writeAtomic(file, JSON.stringify(value, null, 2), opts);
// For a file people may keep as a symlink (a dotfiles repo): writes what it points at, so the link stays a link,
// including dangling symlinks whose target does not exist yet.
export const writeJsonThroughLink = (file, value, opts) => writeJsonAtomic(resolveThroughLink(file), value, opts);

const CONFIG_TMP = /^(?:settings\.json|juice\.json|juice-statusline\.mjs|juice\.mjs|juice-backup\.json)\..*\.(?:tmp|steal)$/;
// Temp and lock-steal files a killed write left. An hour old at least: another window may be writing one right now.
export function sweepTemp(p) {
  removeOld(p.cacheDir, (f) => f.endsWith('.tmp') || f.endsWith('.steal'), 3600000);
  if (p?.config) removeOld(p.config, (f) => CONFIG_TMP.test(f), 3600000);
}

// Written to a temp copy, then renamed into place, so a reader (another window's refresh) never sees half a file.
// modeFrom: for a new file, the file whose permissions it should take (the old file's win when there is one).
export function writeAtomic(file, text, { maxWaitMs = 2500, modeFrom, mode } = {}) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  // Born private and created exclusively (wx), so not even the temp copy of a settings.json holding API keys is
  // readable by others or follows a pre-existing symlink; then it takes the old file's permissions (or modeFrom's).
  let tmp;
  for (let attempt = 0; ; attempt++) {
    tmp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
    try { writeFileSync(tmp, text, { flag: 'wx', mode: 0o600 }); break; } catch (e) {
      if (e.code === 'EEXIST' && attempt < 2) continue;
      if (e.code !== 'EEXIST') { try { unlinkSync(tmp); } catch {} } // a full disk leaves a half temp file
      throw e;
    }
  }
  if (process.platform !== 'win32') {
    if (mode !== undefined) { try { chmodSync(tmp, mode); } catch {} }
    else for (const from of [file, modeFrom].filter(Boolean)) { try { chmodSync(tmp, statSync(from).mode & 0o777); break; } catch {} }
  }
  const start = Date.now();
  for (;;) {
    try { return renameSync(tmp, file); } catch (e) {
      // Windows refuses a rename while another process has the target open. A folder or read-only target never clears.
      let st;
      try { st = statSync(file, { throwIfNoEntry: false }); } catch {} // a target mid-delete can fail the stat too
      const transient = process.platform === 'win32' && /^(EPERM|EACCES|EBUSY)$/.test(e.code) && !(st && (st.isDirectory() || !(st.mode & 0o200)));
      if (!transient || Date.now() - start >= maxWaitMs) { try { unlinkSync(tmp); } catch {} throw e; }
      pause(5 + Math.random() * 20);
    }
  }
}

// Brief exclusive file lock for read-modify-write sequences (juice.json, corrupt badge-secret replacement).
// Spins briefly with stale-lock eviction so a crashed process never deadlocks later writes.
export function withFileLock(lockFile, fn, { waitMs = 3000, staleMs = 8000 } = {}) {
  mkdirSync(dirname(lockFile), { recursive: true, mode: 0o700 });
  const deadline = Date.now() + waitMs;
  let winTransientDeadline = 0;
  let acquired = false;
  for (;;) {
    try {
      writeFileSync(lockFile, String(process.pid), { flag: 'wx', mode: 0o600 });
      acquired = true;
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') {
        // On Windows, a lock file just unlinked by another process can briefly return EPERM/EACCES (delete-pending).
        if (process.platform === 'win32' && /^(EPERM|EACCES|EBUSY)$/.test(e.code)) {
          if (!winTransientDeadline) winTransientDeadline = Math.min(deadline, Date.now() + 200);
          if (Date.now() < winTransientDeadline) {
            pause(5 + Math.floor(Math.random() * 10));
            continue;
          }
        }
        throw e;
      }
      winTransientDeadline = 0;
      let st;
      try { st = statSync(lockFile, { throwIfNoEntry: false }); } catch (se) {
        if (process.platform === 'win32' && /^(EPERM|EACCES|EBUSY)$/.test(se.code)) {
          if (Date.now() >= deadline) throw Object.assign(new Error('Timed out waiting for lock'), { code: 'EBUSY' });
          pause(5 + Math.floor(Math.random() * 15));
          continue;
        }
        throw se;
      }
      if (st && !touchedWithin(st, staleMs)) {
        const steal = `${lockFile}.${st.mtimeMs}.steal`;
        removeOld(dirname(lockFile), (f) => f.startsWith(`${basename(lockFile)}.`) && f.endsWith('.steal'), staleMs);
        let claimed = false;
        try { writeFileSync(steal, '', { flag: 'wx', mode: 0o600 }); claimed = true; } catch {}
        if (claimed) {
          let evicted = false;
          try {
            let cur = null;
            try { cur = statSync(lockFile, { throwIfNoEntry: false }); } catch (se) {
              if (!(process.platform === 'win32' && /^(EPERM|EACCES|EBUSY)$/.test(se.code))) throw se;
            }
            if (cur === undefined) {
              evicted = true;
            } else if (cur && cur.mtimeMs === st.mtimeMs) {
              try { unlinkSync(lockFile); evicted = true; } catch (ue) {
                if (ue.code === 'ENOENT') evicted = true;
              }
            }
          } finally {
            try { unlinkSync(steal); } catch {}
          }
          if (evicted) continue;
          if (Date.now() >= deadline) throw Object.assign(new Error('Timed out waiting for lock'), { code: 'EBUSY' });
          pause(5 + Math.floor(Math.random() * 15));
          continue;
        }
      }
      if (Date.now() >= deadline) throw Object.assign(new Error('Timed out waiting for lock'), { code: 'EBUSY' });
      pause(5 + Math.floor(Math.random() * 15));
    }
  }
  try {
    return fn();
  } finally {
    if (acquired) {
      for (let i = 0; i < 5; i++) {
        try { unlinkSync(lockFile); break; } catch (e) {
          if (e.code === 'ENOENT') break;
          if (process.platform === 'win32' && /^(EPERM|EACCES|EBUSY)$/.test(e.code)) pause(5);
          else break;
        }
      }
    }
  }
}

const MAX_HOLD_MS = 12 * 3600_000;

// Keeps a lock closed for holdMs, for a refresher that could not save its result: without this, every draw would run it again.
export function holdLock(p, name, now, holdMs) {
  try { writeJsonAtomic(join(p.cacheDir, `${name}.lock`), { at: +now, holdMs }, HOT_WRITE); } catch {}
}

// Taken by creating the file, which only one window can do. A stale lock is first claimed with a marker named
// after its timestamp, so of the windows that find the same stale lock only one removes it and takes it again.
export function takeLock(p, name, now, maxAgeMs = 30000) {
  try { return claimLock(p, name, now, maxAgeMs); } catch { return false; } // a stat that fails (EPERM on Windows) must not lose the drawn line
}

function claimLock(p, name, now, maxAgeMs) {
  const file = join(p.cacheDir, `${name}.lock`);
  try { mkdirSync(p.cacheDir, { recursive: true, mode: 0o700 }); } catch { return false; }
  for (let i = 0; i < 2; i++) {
    try { writeFileSync(file, String(now.getTime()), { flag: 'wx', mode: 0o600 }); return true; } catch (e) {
      if (e.code !== 'EEXIST') return false; // no lock recorded, so no refresher
    }
    const st = statSync(file, { throwIfNoEntry: false });
    if (!st) continue; // just removed by the window replacing it: try to create it again
    if (st.size === 0 && touchedWithin(st, maxAgeMs)) return false; // created a moment ago, its time not written yet
    const l = readJson(file), t = l?.at ?? l;
    const age = now.getTime() - t;
    const hold = Number.isFinite(l?.holdMs) ? Math.min(Math.max(l.holdMs, 0), Math.max(maxAgeMs, MAX_HOLD_MS)) : maxAgeMs;
    // A time just ahead is another window that read the clock a moment later; far ahead, the clock was wrong, so ignored.
    if (typeof t === 'number' && age > -maxAgeMs && age < hold) return false;
    // A window stopped mid-claim leaves its marker, so old ones go first or the lock would stay stuck.
    removeOld(p.cacheDir, (f) => f.startsWith(`${name}.lock.`) && f.endsWith('.steal'), maxAgeMs);
    const steal = `${file}.${st.mtimeMs}.steal`;
    try { writeFileSync(steal, '', { flag: 'wx', mode: 0o600 }); } catch { return false; }
    try {
      if (statSync(file, { throwIfNoEntry: false })?.mtimeMs !== st.mtimeMs) return false; // replaced meanwhile, by a holdLock
      try { unlinkSync(file); } catch { return false; }
    } finally {
      try { unlinkSync(steal); } catch {}
    }
  }
  return false;
}
