import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, mkdirSync, statSync, unlinkSync, utimesSync, existsSync, symlinkSync, lstatSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { paths } from '../plugin/src/paths.js';
import { readJson, readOwnJson, writeJsonAtomic, writeJsonThroughLink, takeLock, holdLock, removeOld, sweepTemp, withFileLock, HOT_WRITE } from '../plugin/src/cache.js';
import { loadSettings, updateSettings } from '../plugin/src/settings.js';
const saveSettings = (p, changes) => updateSettings(p, () => ({ changes }));
import { DEFAULTS } from '../plugin/src/schema.js';
import { NOW, at } from './helpers.js';

const tmp = () => mkdtempSync(join(tmpdir(), 'juice-'));

test('paths follow CLAUDE_CONFIG_DIR, always as a full path', () => {
  const p = paths({ CLAUDE_CONFIG_DIR: '/c' });
  assert.equal(p.settingsFile, join(resolve('/c'), 'juice.json'));
  assert.equal(p.cacheDir, join(resolve('/c'), 'juice-cache'));
  assert.equal(p.claudeSettings, join(resolve('/c'), 'settings.json'));
  assert.equal(p.fableFile, join(resolve('/c'), 'juice-cache', 'fable.json'));
  assert.equal(paths({ CLAUDE_CONFIG_DIR: 'rel/cfg' }).config, resolve('rel/cfg'), 'relative becomes full, so the launcher works from any folder');
});

test('a BOM at the start of a JSON file is fine', () => {
  const f = join(tmp(), 'bom.json');
  writeFileSync(f, '﻿{"a":1}');
  assert.deepEqual(readJson(f), { a: 1 });
});

test('rewriting a file keeps its permissions (a private settings.json stays private)', { skip: process.platform === 'win32' && 'Windows has no owner-only file mode' }, () => {
  const f = join(tmp(), 'settings.json');
  writeFileSync(f, '{}', { mode: 0o600 });
  writeJsonAtomic(f, { env: { KEY: 'secret' } });
  assert.equal(statSync(f).mode & 0o777, 0o600);
});

test('round trip, and bad files read as null', () => {
  const d = tmp(), f = join(d, 'sub', 'a.json');
  writeJsonAtomic(f, { a: 1 });
  assert.deepEqual(readJson(f), { a: 1 });
  writeFileSync(join(d, 'bad.json'), '{"a":');
  writeFileSync(join(d, 'empty.json'), '');
  assert.equal(readJson(join(d, 'bad.json')), null);
  assert.equal(readJson(join(d, 'empty.json')), null);
  assert.equal(readJson(join(d, 'none.json')), null);
});

test('concurrent writers never expose a partial file', async () => {
  const d = tmp(), f = join(d, 'x.json');
  const url = new URL('../plugin/src/cache.js', import.meta.url).href;
  const code = `import(${JSON.stringify(url)}).then(m=>{for(let i=0;i<50;i++)m.writeJsonAtomic(${JSON.stringify(f)},{n:i,pad:'x'.repeat(5000)})})`;
  let running = 4;
  const done = new Promise((res, rej) => {
    for (let i = 0; i < 4; i++) {
      const c = spawn(process.execPath, ['-e', code], { stdio: 'inherit' });
      c.on('exit', (st) => { if (st) rej(new Error('child exit ' + st)); else if (!--running) res(); });
    }
  });
  let finished = false, reads = 0;
  done.then(() => { finished = true; }, () => { finished = true; });
  while (!finished) {
    let text;
    try { text = readFileSync(f, 'utf8'); } catch (e) { if (!/^(ENOENT|EPERM|EBUSY)$/.test(e.code)) throw e; } // not there yet, or mid-rename on Windows
    if (text !== undefined) assert.equal(JSON.parse(text).pad.length, 5000); // a torn file is a SyntaxError here, not a skipped read
    reads++;
    await new Promise((r) => setTimeout(r, 1));
  }
  await done;
  assert.ok(reads > 0);
  assert.deepEqual(readdirSync(d).filter((n) => n.endsWith('.tmp')), []);
});

test('takeLock', () => {
  const p = paths({ CLAUDE_CONFIG_DIR: tmp() });
  assert.equal(takeLock(p, 'u', NOW), true);
  assert.equal(takeLock(p, 'u', at(10)), false);
  assert.equal(takeLock(p, 'u', at(31)), true);
  assert.equal(takeLock(p, 'v', at(7200)), true); // taken while the clock was 2 hours ahead
  assert.equal(takeLock(p, 'v', at(60)), true); // clock corrected: refreshes carry on
});

// Windows that draw together read the clock a moment apart, so the winner's time can be just after another's.
test('takeLock leaves a lock taken a moment after this window read the clock', () => {
  const p = paths({ CLAUDE_CONFIG_DIR: tmp() });
  assert.equal(takeLock(p, 'u', at(1)), true);
  assert.equal(takeLock(p, 'u', NOW), false);
});

// Six windows call takeLock for the same lock at the same instant, ROUNDS times over (a fresh lock each round, so one lucky
// stagger can't hide a broken lock). A window that wins stays in its critical section for 25 ms and writes when it was in
// and out to a shared file: no two windows may ever overlap in one round, and exactly one wins each.
const ROUNDS = 5;
async function race(p) {
  const url = new URL('../plugin/src/cache.js', import.meta.url).href;
  const log = join(tmp(), 'sections.log');
  const go = Date.now() + 1500; // every child waits for the same instant, so they really do collide
  const code = `import(${JSON.stringify(url)}).then(m=>{const fs=require('fs');for(let r=0;r<${ROUNDS};r++){while(Date.now()<${go}+r*300);` +
    `if(m.takeLock({cacheDir:${JSON.stringify(p.cacheDir)}},'u'+r,new Date(${NOW.getTime()}))){const s=Date.now();while(Date.now()<s+25);` +
    `fs.appendFileSync(${JSON.stringify(log)},JSON.stringify({r,s,e:Date.now()})+'\\n')}}})`;
  await Promise.all(Array.from({ length: 6 }, () => new Promise((res) => spawn(process.execPath, ['-e', code]).on('close', res))));
  return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
}
function assertOneAtATime(sections) {
  for (let r = 0; r < ROUNDS; r++) {
    const mine = sections.filter((x) => x.r === r).sort((x, y) => x.s - y.s);
    assert.equal(mine.length, 1, `round ${r}: ${mine.length} windows got the lock: ${JSON.stringify(mine)}`);
  }
  const all = [...sections].sort((x, y) => x.s - y.s);
  for (let i = 1; i < all.length; i++) if (all[i].r === all[i - 1].r) assert.ok(all[i].s >= all[i - 1].e, 'two windows were in the critical section together');
}

test('takeLock gives the lock to one of many windows drawing at the same moment', async () => {
  assertOneAtATime(await race(paths({ CLAUDE_CONFIG_DIR: tmp() })));
});

test('takeLock gives a stale lock to only one of the windows that find it', async () => {
  const p = paths({ CLAUDE_CONFIG_DIR: tmp() });
  mkdirSync(p.cacheDir, { recursive: true });
  for (let r = 0; r < ROUNDS; r++) writeFileSync(join(p.cacheDir, `u${r}.lock`), String(NOW.getTime() - 60000));
  assertOneAtATime(await race(p));
});

test('an empty lock is one being written: left alone while young, replaced once old', () => {
  const p = paths({ CLAUDE_CONFIG_DIR: tmp() }), f = join(p.cacheDir, 'u.lock');
  mkdirSync(p.cacheDir, { recursive: true });
  writeFileSync(f, '');
  assert.equal(takeLock(p, 'u', NOW), false);
  utimesSync(f, new Date(0), new Date(0)); // left empty by a window that crashed long ago
  assert.equal(takeLock(p, 'u', NOW), true);
});

// A clock hours ahead, then put right, leaves files dated in the future: they must not stay stuck for those hours.
test('a lock or leftover dated hours ahead by a wrong clock is not stuck until the clock catches up', () => {
  const p = paths({ CLAUDE_CONFIG_DIR: tmp() }), f = join(p.cacheDir, 'u.lock'), left = join(p.cacheDir, 'u.lock.1.steal');
  mkdirSync(p.cacheDir, { recursive: true });
  const ahead = new Date(Date.now() + 3 * 3600000);
  writeFileSync(f, ''); utimesSync(f, ahead, ahead); // a run stopped before writing its time, while the clock was ahead
  assert.equal(takeLock(p, 'u', new Date()), true);
  writeFileSync(left, ''); utimesSync(left, ahead, ahead);
  removeOld(p.cacheDir, (n) => n.endsWith('.steal'), 30000);
  assert.equal(existsSync(left), false);
});

test('holdLock keeps a lock closed for as long as asked, then lets go', () => {
  const p = paths({ CLAUDE_CONFIG_DIR: tmp() });
  holdLock(p, 'u', NOW, 900000);
  assert.equal(takeLock(p, 'u', at(600)), false);
  assert.equal(takeLock(p, 'u', at(601), 2500), false, 'the hold wins over the caller\'s shorter wait');
  assert.equal(takeLock(p, 'u', at(901)), true);
});

test('takeLock replaces an unreadable lock', () => {
  const p = paths({ CLAUDE_CONFIG_DIR: tmp() });
  mkdirSync(p.cacheDir, { recursive: true });
  writeFileSync(join(p.cacheDir, 'u.lock'), 'junk');
  assert.equal(takeLock(p, 'u', NOW), true);
  assert.equal(readJson(join(p.cacheDir, 'u.lock')), NOW.getTime());
});

test('a target that can never be replaced fails at once, even with the long wait', () => {
  const d = tmp(), target = join(d, 'dir.json');
  mkdirSync(target);
  const t0 = Date.now();
  assert.throws(() => writeJsonAtomic(target, { a: 1 }), { code: /^(EPERM|EACCES|EISDIR|EBUSY)$/ });
  assert.ok(Date.now() - t0 < 1500, `took ${Date.now() - t0} ms: it waited for the long retry (2.5 s) instead of failing at once`);
  assert.deepEqual(readdirSync(d).filter((n) => n.endsWith('.tmp')), []);
});

test('the cache folders are private to the person', { skip: process.platform === 'win32' && 'Windows has no owner-only folder mode' }, () => {
  const d = tmp(), f = join(d, 'juice-cache', 'badges', 'a.json');
  writeJsonAtomic(f, {});
  assert.equal(statSync(join(d, 'juice-cache')).mode & 0o777, 0o700);
  assert.equal(statSync(join(d, 'juice-cache', 'badges')).mode & 0o777, 0o700);
});

test('loadSettings: missing -> fresh defaults, corrupt -> warning, save round trips', () => {
  const p = paths({ CLAUDE_CONFIG_DIR: tmp() });
  const r = loadSettings(p);
  assert.deepEqual(r.settings, DEFAULTS);
  assert.notEqual(r.settings, DEFAULTS);
  assert.notEqual(r.settings.badges, DEFAULTS.badges);
  mkdirSync(p.config, { recursive: true });
  writeFileSync(p.settingsFile, '{"a":');
  const c = loadSettings(p);
  assert.deepEqual(c.settings, { ...DEFAULTS, fable: 'off' });
  assert.equal(c.warnings.length, 1);
  assert.throws(() => saveSettings(p, { ...DEFAULTS, layout: 'panel' }), /can't be read/, 'never saves defaults over a file it could not read');
  unlinkSync(p.settingsFile);
  saveSettings(p, { ...DEFAULTS, layout: 'panel' });
  assert.equal(loadSettings(p).settings.layout, 'panel');
});

test('a broken or mistyped juice.json never turns the Fable login read back on', () => {
  // The file may hold a "no" from setup: reading the login on a guess would break that promise.
  const p = paths({ CLAUDE_CONFIG_DIR: tmp() });
  mkdirSync(p.config, { recursive: true });
  for (const text of ['{"fable":"off",}', '{"fable":"Off"}', '{"fable":false}', '{"fable":"no"}']) {
    writeFileSync(p.settingsFile, text);
    assert.equal(loadSettings(p).settings.fable, 'off', text);
  }
  writeFileSync(p.settingsFile, '{"fable":"Off"}');
  assert.match(loadSettings(p).warnings.join('\n'), /fable: 'Off' isn't valid, using 'off'/);
  unlinkSync(p.settingsFile);
  assert.equal(loadSettings(p).settings.fable, 'auto', 'no file at all is a fresh install, which /juice setup asks first');
});

test('hot-path writes fail fast and takeLock returns false instead of throwing', () => {
  const d = tmp(), target = join(d, 'dir.json');
  mkdirSync(target); // renaming a file over a directory always fails
  const t0 = Date.now();
  assert.throws(() => writeJsonAtomic(target, { a: 1 }, HOT_WRITE), { code: /^(EPERM|EACCES|EISDIR|EBUSY)$/ });
  assert.ok(Date.now() - t0 < 1500, `took ${Date.now() - t0} ms: a hot-path write must not wait for the long retry`);
  assert.deepEqual(readdirSync(d).filter((n) => n.endsWith('.tmp')), []);
  const p = paths({ CLAUDE_CONFIG_DIR: d });
  mkdirSync(join(p.cacheDir, 'u.lock'), { recursive: true });
  assert.equal(takeLock(p, 'u', NOW), false);
});

test('juice.json kept as a symlink (a dotfiles repo) stays a symlink when juice saves it', (t) => {
  const p = paths({ CLAUDE_CONFIG_DIR: mkdtempSync(join(tmpdir(), 'juice-link-')) });
  const real = join(mkdtempSync(join(tmpdir(), 'juice-dotfiles-')), 'juice.json');
  writeFileSync(real, '{"layout":"panel"}');
  try { symlinkSync(real, p.settingsFile, 'file'); } catch (e) { if (process.env.CI) throw e; return t.skip('cannot create a symlink here'); }
  saveSettings(p, { motion: 'on' });
  assert.equal(lstatSync(p.settingsFile).isSymbolicLink(), true);
  assert.deepEqual(JSON.parse(readFileSync(real, 'utf8')), { layout: 'panel', motion: 'on' });
});

test('sweepTemp removes temp files an hour old, and leaves newer ones another window may be writing', () => {
  const p = paths({ CLAUDE_CONFIG_DIR: mkdtempSync(join(tmpdir(), 'juice-sweep-')) });
  mkdirSync(p.cacheDir, { recursive: true });
  const old = join(p.cacheDir, 'a.json.1.x.tmp'), fresh = join(p.cacheDir, 'b.json.2.y.tmp'), kept = join(p.cacheDir, 'fable.json');
  for (const f of [old, fresh, kept]) writeFileSync(f, '{}');
  const hourAgo = (Date.now() - 3700000) / 1000;
  utimesSync(old, hourAgo, hourAgo); utimesSync(kept, hourAgo, hourAgo);
  sweepTemp(p);
  assert.deepEqual([old, fresh, kept].map(existsSync), [false, true, true]);
});

test('sweepTemp also cleans stale juice temp files in p.config, leaving fresh and unrelated files alone', () => {
  const p = paths({ CLAUDE_CONFIG_DIR: mkdtempSync(join(tmpdir(), 'juice-sweep-cfg-')) });
  mkdirSync(p.config, { recursive: true });
  const staleJuice = [
    join(p.config, 'settings.json.1.a.tmp'),
    join(p.config, 'juice.json.2.b.tmp'),
    join(p.config, 'juice-statusline.mjs.3.c.tmp'),
    join(p.config, 'juice-backup.json.4.d.tmp'),
  ];
  const freshJuice = join(p.config, 'juice.json.5.e.tmp');
  const unrelatedOld = join(p.config, 'other-tool.1.tmp');
  for (const f of [...staleJuice, freshJuice, unrelatedOld]) writeFileSync(f, '{}');
  const hourAgo = (Date.now() - 3700000) / 1000;
  for (const f of [...staleJuice, unrelatedOld]) utimesSync(f, hourAgo, hourAgo);
  sweepTemp(p);
  assert.deepEqual(staleJuice.map(existsSync), [false, false, false, false]);
  assert.equal(existsSync(freshJuice), true);
  assert.equal(existsSync(unrelatedOld), true);
});

test('writeJsonThroughLink preserves dangling and chained symlinks and creates their target', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'juice-dangling-'));
  const targetDir = mkdtempSync(join(tmpdir(), 'juice-dot-'));
  const target = join(targetDir, 'sub', 'juice.json');
  const link = join(dir, 'juice.json');
  try { symlinkSync(target, link, 'file'); } catch (e) { if (process.env.CI) throw e; return t.skip('cannot create a symlink here'); }
  assert.equal(existsSync(target), false);
  writeJsonThroughLink(link, { layout: 'tank' });
  assert.equal(lstatSync(link).isSymbolicLink(), true);
  assert.deepEqual(JSON.parse(readFileSync(target, 'utf8')), { layout: 'tank' });

  // Chained dangling symlink: linkA -> linkB -> target2
  const target2 = join(targetDir, 'chained.json');
  const linkB = join(dir, 'linkB.json');
  const linkA = join(dir, 'linkA.json');
  symlinkSync(target2, linkB, 'file');
  symlinkSync(linkB, linkA, 'file');
  writeJsonThroughLink(linkA, { motion: 'on' });
  assert.equal(lstatSync(linkA).isSymbolicLink(), true);
  assert.equal(lstatSync(linkB).isSymbolicLink(), true);
  assert.deepEqual(JSON.parse(readFileSync(target2, 'utf8')), { motion: 'on' });
});

test('readJson and readOwnJson retry transient Windows read locks', { skip: process.platform !== 'win32' && 'Windows-only read retry' }, (t) => {
  const f = join(tmp(), 'retry.json');
  writeFileSync(f, '{"layout":"panel"}');
  const real = fs.readFileSync;
  let tries = 0;
  t.mock.method(fs, 'readFileSync', function (file, ...rest) {
    if (String(file) === f && ++tries <= 2) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    return real.call(this, file, ...rest);
  });
  syncBuiltinESMExports();
  try {
    assert.deepEqual(readJson(f), { layout: 'panel' });
    assert.equal(tries, 3);
    tries = 0;
    assert.deepEqual(readOwnJson(f), { state: 'ok', value: { layout: 'panel' } });
    assert.equal(tries, 3);
  } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
});

test('takeLock clamps corrupt huge holdMs so refreshes cannot permanently deadlock', () => {
  const p = paths({ CLAUDE_CONFIG_DIR: tmp() });
  holdLock(p, 'u', NOW, 1e15);
  assert.equal(takeLock(p, 'u', at(60)), false, 'still held within 12h ceiling');
  assert.equal(takeLock(p, 'u', at(12 * 3600 + 1)), true, 'expires after 12h ceiling');
});

test('concurrent updateSettings across processes never lose updates and leave no lock behind', async () => {
  const p = paths({ CLAUDE_CONFIG_DIR: tmp() });
  const url = new URL('../plugin/src/settings.js', import.meta.url).href;
  const go = Date.now() + 800;
  const runChild = (i) => new Promise((res, rej) => {
    const code = `import(${JSON.stringify(url)}).then(m=>{while(Date.now()<${go});m.updateSettings(${JSON.stringify(p)},()=>({changes:{['k'+${i}]:${i}}}))})`;
    const c = spawn(process.execPath, ['-e', code], { stdio: 'inherit' });
    c.on('exit', (st) => (st ? rej(new Error('child exit ' + st)) : res()));
  });
  await Promise.all(Array.from({ length: 6 }, (_, i) => runChild(i)));
  const saved = readJson(p.settingsFile);
  for (let i = 0; i < 6; i++) assert.equal(saved[`k${i}`], i, `missing k${i}`);
  assert.equal(existsSync(`${p.settingsFile}.lock`), false);
});

test('withFileLock evicts a stale lock file', () => {
  const d = tmp(), lock = join(d, 'x.lock');
  writeFileSync(lock, '999999');
  utimesSync(lock, new Date(0), new Date(0));
  let ran = false;
  withFileLock(lock, () => { ran = true; }, { waitMs: 500, staleMs: 1000 });
  assert.equal(ran, true);
  assert.equal(existsSync(lock), false);
});

test('SM-06: withFileLock retries transient Windows statSync errors on lockFile', { skip: process.platform !== 'win32' && 'Windows-only stat retry' }, (t) => {
  const d = tmp(), lock = join(d, 'win-stat.lock');
  writeFileSync(lock, '999999');
  utimesSync(lock, new Date(0), new Date(0));
  const realStat = fs.statSync;
  let calls = 0;
  t.mock.method(fs, 'statSync', function (file, ...rest) {
    if (String(file) === lock) {
      calls++;
      if (calls === 1 || calls === 3) throw Object.assign(new Error('busy'), { code: 'EPERM' });
    }
    return realStat.call(this, file, ...rest);
  });
  syncBuiltinESMExports();
  try {
    let ran = false;
    withFileLock(lock, () => { ran = true; }, { waitMs: 1000, staleMs: 1000 });
    assert.equal(ran, true);
    assert.ok(calls >= 4, `expected retries on both statSync calls, got ${calls}`);
    assert.equal(existsSync(lock), false);
  } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
});

test('SM-09: claimLock unlinks its .steal marker and sweepTemp cleans old .steal files', () => {
  const p = paths({ CLAUDE_CONFIG_DIR: tmp() });
  mkdirSync(p.cacheDir, { recursive: true });
  writeFileSync(join(p.cacheDir, 'u.lock'), String(NOW.getTime() - 60000));
  assert.equal(takeLock(p, 'u', NOW), true);
  assert.deepEqual(readdirSync(p.cacheDir).filter((f) => f.endsWith('.steal')), []);

  const oldCacheSteal = join(p.cacheDir, 'fable.lock.123.steal');
  const freshCacheSteal = join(p.cacheDir, 'fable.lock.456.steal');
  const oldCfgSteal = join(p.config, 'juice.json.lock.123.steal');
  const freshCfgSteal = join(p.config, 'juice.json.lock.456.steal');
  for (const f of [oldCacheSteal, freshCacheSteal, oldCfgSteal, freshCfgSteal]) writeFileSync(f, '');
  const hourAgo = (Date.now() - 3700000) / 1000;
  utimesSync(oldCacheSteal, hourAgo, hourAgo);
  utimesSync(oldCfgSteal, hourAgo, hourAgo);
  sweepTemp(p);
  assert.deepEqual([oldCacheSteal, freshCacheSteal, oldCfgSteal, freshCfgSteal].map(existsSync), [false, true, false, true]);
});

test('SEC-10: writeAtomic uses flag wx and retries on EEXIST without unlinking pre-existing temp files', (t) => {
  const d = tmp(), target = join(d, 'sec.json');
  const realWrite = fs.writeFileSync;
  const realUnlink = fs.unlinkSync;
  let seenFlag = null, attempts = 0, unlinkedOnEexist = false;
  let collidedPath = null;
  t.mock.method(fs, 'writeFileSync', function (file, data, opts, ...rest) {
    if (String(file).startsWith(`${target}.`) && String(file).endsWith('.tmp')) {
      seenFlag = opts?.flag;
      attempts++;
      if (attempts === 1) {
        collidedPath = String(file);
        throw Object.assign(new Error('exists'), { code: 'EEXIST' });
      }
    }
    return realWrite.call(this, file, data, opts, ...rest);
  });
  t.mock.method(fs, 'unlinkSync', function (file, ...rest) {
    if (String(file) === collidedPath) unlinkedOnEexist = true;
    return realUnlink.call(this, file, ...rest);
  });
  syncBuiltinESMExports();
  try {
    writeJsonAtomic(target, { ok: true });
    assert.equal(seenFlag, 'wx');
    assert.equal(attempts, 2);
    assert.equal(unlinkedOnEexist, false);
    assert.deepEqual(readJson(target), { ok: true });
  } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
});

test('CACHE-01 & CACHE-02: withFileLock honors waitMs when a stale lock cannot be unlinked or hits transient EPERM', (t) => {
  const d = tmp(), lock = join(d, 'stuck.lock');
  mkdirSync(lock); // directory cannot be unlinked by unlinkSync
  const past = (Date.now() - 5000) / 1000;
  utimesSync(lock, past, past);
  const t0 = Date.now();
  assert.throws(() => withFileLock(lock, () => {}, { waitMs: 40, staleMs: 100 }), /Timed out/);
  assert.ok(Date.now() - t0 < 500, `stale-lock timeout took too long: ${Date.now() - t0}ms`);

  if (process.platform === 'win32') {
    const lock2 = join(d, 'perm.lock');
    const realWrite = fs.writeFileSync;
    t.mock.method(fs, 'writeFileSync', function (file, ...rest) {
      if (String(file) === lock2) throw Object.assign(new Error('perm'), { code: 'EPERM' });
      return realWrite.call(this, file, ...rest);
    });
    syncBuiltinESMExports();
    try {
      const t1 = Date.now();
      assert.throws(() => withFileLock(lock2, () => {}, { waitMs: 40, staleMs: 2000 }), /perm/);
      assert.ok(Date.now() - t1 < 120, `win32 EPERM retry exceeded waitMs budget: ${Date.now() - t1}ms`);
    } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }

    const lock3 = join(d, 'inner-stat.lock');
    writeFileSync(lock3, '999');
    utimesSync(lock3, past, past);
    const realStat = fs.statSync;
    let statCalls = 0;
    t.mock.method(fs, 'statSync', function (file, ...rest) {
      if (String(file) === lock3 && ++statCalls % 2 === 0) throw Object.assign(new Error('perm'), { code: 'EPERM' });
      return realStat.call(this, file, ...rest);
    });
    syncBuiltinESMExports();
    try {
      const t2 = Date.now();
      assert.throws(() => withFileLock(lock3, () => {}, { waitMs: 40, staleMs: 100 }), /Timed out/);
      assert.ok(Date.now() - t2 < 250 && statCalls < 50, `inner statSync EPERM bypassed pause/deadline: ${statCalls} calls in ${Date.now() - t2}ms`);
    } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  }
});
