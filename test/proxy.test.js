// docs/privacy.md: a set HTTPS_PROXY carries juice's connection to Anthropic. bin/juice-statusline.js does that by handing the
// Fable refresher NODE_USE_ENV_PROXY=1; drop that and Node goes straight out, and the Fable battery quietly stays empty.
// Here the real status line starts the real refresher, with a fake login and a fake proxy on this computer. A preload
// stops every connection that is not to this computer, so even a broken pass-through sends nothing anywhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cleanEnv } from './helpers.js';

const BIN = fileURLToPath(new URL('../plugin/bin/juice-statusline.js', import.meta.url));
const JUICE_BIN = fileURLToPath(new URL('../plugin/bin/juice.js', import.meta.url));
const GUARD = `import net from 'node:net';
const real = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...a) {
  const b = Array.isArray(a[0]) ? a[0] : a; // Node passes its own already-sorted arguments as one array
  const o = typeof b[0] === 'object' && b[0] !== null ? b[0] : { port: b[0], host: typeof b[1] === 'string' ? b[1] : undefined };
  if (!o.path && !['127.0.0.1', '::1', 'localhost'].includes(o.host)) throw new Error('juice test guard: blocked a connection to ' + o.host);
  return real.apply(this, a);
};
`;

async function viaProxy(variable, { oldNode = false, extraEnv = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'juice-proxy-'));
  writeFileSync(join(dir, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'fake-token-for-the-proxy-test' } }));
  writeFileSync(join(dir, 'juice.json'), JSON.stringify({ fable: 'on' }));
  writeFileSync(join(dir, 'guard.mjs'), GUARD + (oldNode ? 'delete process.getBuiltinModule;\n' : ''));
  const seen = [];
  const proxy = net.createServer((s) => {
    s.on('data', (d) => { seen.push(String(d).split('\r\n')[0]); s.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); });
    s.on('error', () => {});
  });
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
  try {
    const now = Math.floor(Date.now() / 1000);
    const stdin = readFileSync(new URL('./fixtures/busy.json', import.meta.url), 'utf8').replace(/"now\+(-?\d+)"/g, (_, n) => String(now + Number(n)));
    const env = cleanEnv(dir, { [variable]: `http://127.0.0.1:${proxy.address().port}`, NODE_OPTIONS: `--import ${pathToFileURL(join(dir, 'guard.mjs')).href}`, ...extraEnv });
    const c = spawn(process.execPath, [BIN], { env, stdio: ['pipe', 'ignore', 'ignore'] });
    c.stdin.end(stdin);
    // The refresher starts after the line is drawn. Up to 30 s: GitHub's Windows machines have taken 12-16 s.
    for (let i = 0; i < 600 && !seen.length; i++) await new Promise((r) => setTimeout(r, 50));
    return seen;
  } finally { proxy.close(); proxy.closeAllConnections?.(); }
}

// A Mac reads the login from the Keychain, which this test must never ask.
for (const variable of ['HTTPS_PROXY', 'https_proxy']) {
  test(`${variable} sends the Fable refresher's request through the proxy`, { skip: process.platform === 'darwin' && 'a Mac would ask the Keychain for the login' }, async () => {
    assert.deepEqual(await viaProxy(variable), ['CONNECT api.anthropic.com:443 HTTP/1.1']);
  });
}

// process.getBuiltinModule came in Node 22.3 and 20.16; an older Node must still start the refresher.
test('on a Node without process.getBuiltinModule, the status line still starts the Fable refresher', { skip: process.platform === 'darwin' && 'a Mac would ask the Keychain for the login' }, async () => {
  assert.deepEqual(await viaProxy('HTTPS_PROXY', { oldNode: true }), ['CONNECT api.anthropic.com:443 HTTP/1.1']);
});

test('M2: invalid HTTP_PROXY alongside valid HTTPS_PROXY does not crash refresher bootstrap', { skip: process.platform === 'darwin' && 'a Mac would ask the Keychain for the login' }, async () => {
  assert.deepEqual(await viaProxy('HTTPS_PROXY', { extraEnv: { HTTP_PROXY: 'not-a-url' } }), ['CONNECT api.anthropic.com:443 HTTP/1.1']);
});

test('M2: invalid HTTPS_PROXY does not crash refresher bootstrap and writes offline backoff', { skip: process.platform === 'darwin' && 'a Mac would ask the Keychain for the login' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'juice-bad-proxy-'));
  writeFileSync(join(dir, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'fake-token-for-the-proxy-test' } }));
  writeFileSync(join(dir, 'juice.json'), JSON.stringify({ fable: 'on' }));
  writeFileSync(join(dir, 'guard.mjs'), GUARD);
  const now = Math.floor(Date.now() / 1000);
  const stdin = readFileSync(new URL('./fixtures/busy.json', import.meta.url), 'utf8').replace(/"now\+(-?\d+)"/g, (_, n) => String(now + Number(n)));
  const env = cleanEnv(dir, { HTTPS_PROXY: 'not-a-url', NODE_OPTIONS: `--import ${pathToFileURL(join(dir, 'guard.mjs')).href}` });
  const c = spawn(process.execPath, [BIN], { env, stdio: ['pipe', 'ignore', 'ignore'] });
  c.stdin.end(stdin);
  const fableFile = join(dir, 'juice-cache', 'fable.json');
  for (let i = 0; i < 400 && !existsSync(fableFile); i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(existsSync(fableFile), true, 'refresher wrote backoff instead of crashing');
  const saved = JSON.parse(readFileSync(fableFile, 'utf8'));
  assert.equal(saved.why, 'offline');
  assert.ok(saved.backoffUntil > Date.now());
});

test('M2: direct juice.js refresh-fable routes through HTTPS_PROXY even without NODE_USE_ENV_PROXY', { skip: process.platform === 'darwin' && 'a Mac would ask the Keychain for the login' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'juice-direct-proxy-'));
  writeFileSync(join(dir, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'fake-token-for-the-proxy-test' } }));
  writeFileSync(join(dir, 'juice.json'), JSON.stringify({ fable: 'on' }));
  writeFileSync(join(dir, 'guard.mjs'), GUARD);
  const seen = [];
  const proxy = net.createServer((s) => {
    s.on('data', (d) => { seen.push(String(d).split('\r\n')[0]); s.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); });
    s.on('error', () => {});
  });
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
  try {
    const env = cleanEnv(dir, { HTTPS_PROXY: `http://127.0.0.1:${proxy.address().port}`, NODE_OPTIONS: `--import ${pathToFileURL(join(dir, 'guard.mjs')).href}` });
    const c = spawn(process.execPath, [JUICE_BIN, 'refresh-fable'], { env, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    c.stderr.on('data', (d) => { stderr += d; });
    const code = await new Promise((res) => c.on('exit', res));
    assert.equal(code, 0, stderr);
    assert.deepEqual(seen, ['CONNECT api.anthropic.com:443 HTTP/1.1']);
  } finally { proxy.close(); proxy.closeAllConnections?.(); }
});
