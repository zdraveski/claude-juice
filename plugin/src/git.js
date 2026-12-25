// Zero-spawn git branch reader: reads .git/HEAD directly from the filesystem (<0.3 ms, safe on Windows UNC/WSL,
// immune to malicious .git/config hooks). Never throws.
import { lstatSync, readFileSync } from 'node:fs';
import { dirname, join, parse, resolve, sep } from 'node:path';
import { strip, cut } from './render/ansi.js';

const MAX_DEPTH = 16;
const MAX_FILE_BYTES = 4096;
const MAX_BRANCH_COLS = 24;
// Match both pure and mixed leading slashes (\\, //, /\, \/) so Windows UNC paths never trigger SMB NTLM auth.
const UNC = /^[\\/]{2}/;

function readSmallFile(file) {
  try {
    const st = lstatSync(file);
    if (!st.isFile() || st.size > MAX_FILE_BYTES) return null;
    return readFileSync(file, 'utf8');
  } catch { return null; }
}

function hasUnsafeGitDir(fromDir, target) {
  const f = parse(fromDir), t = parse(target);
  const norm = (s) => (process.platform === 'win32' ? s.toLowerCase() : s);
  const fParts = fromDir.slice(f.root.length).split(/[\\/]+/).filter(Boolean);
  const tParts = target.slice(t.root.length).split(/[\\/]+/).filter(Boolean);
  let i = 0;
  if (norm(f.root) === norm(t.root)) {
    while (i < fParts.length && i < tParts.length && norm(fParts[i]) === norm(tParts[i])) i++;
  }
  if (i === tParts.length) {
    try { const st = lstatSync(target); return st.isSymbolicLink() || !st.isDirectory(); } catch { return true; }
  }
  let cur = t.root + tParts.slice(0, i).join(sep);
  for (; i < tParts.length; i++) {
    cur = cur ? join(cur, tParts[i]) : join(t.root, tParts[i]);
    try {
      const st = lstatSync(cur);
      if (st.isSymbolicLink() || !st.isDirectory()) return true;
    } catch { return true; }
  }
  return false;
}

function resolveGitDir(dir) {
  const dotGit = join(dir, '.git');
  let st;
  try { st = lstatSync(dotGit); } catch { return null; }
  if (st.isSymbolicLink()) return null;
  if (st.isDirectory()) return dotGit;
  if (!st.isFile() || st.size > MAX_FILE_BYTES) return null;
  let text;
  try { text = readFileSync(dotGit, 'utf8'); } catch { return null; }
  const m = /^gitdir:\s*(.+)$/m.exec(text ?? '');
  if (!m) return null;
  const raw = m[1].trim();
  // Never follow UNC/network targets (prevents Windows SMB NTLM leak from a crafted .git file).
  if (!raw || UNC.test(raw) || /[\x00-\x1f]/.test(raw)) return null;
  const target = resolve(dir, raw);
  if (UNC.test(target)) return null;
  return hasUnsafeGitDir(dir, target) ? null : target;
}

export function readGitBranch(cwd) {
  if (typeof cwd !== 'string' || !cwd.trim() || UNC.test(cwd.trim())) return null;
  let dir;
  try { dir = resolve(cwd); } catch { return null; }
  if (UNC.test(dir)) return null;
  for (let depth = 0; depth < MAX_DEPTH; depth++) {
    const gitDir = resolveGitDir(dir);
    if (gitDir) {
      const head = readSmallFile(join(gitDir, 'HEAD'));
      if (!head) return null;
      const line = head.split(/\r?\n/)[0].trim();
      const ref = /^ref:\s*refs\/heads\/(.+)$/.exec(line);
      if (ref) {
        const clean = strip(ref[1]).replace(/[\r\n\t]+/g, ' ').trim();
        if (!clean) return null;
        return strip(cut(clean, MAX_BRANCH_COLS));
      }
      if (/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i.test(line)) return `@${line.slice(0, 7)}`;
      return null;
    }
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return null;
}
