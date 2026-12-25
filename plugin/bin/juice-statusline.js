#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { runStatusLine } from '../src/statusline.js';
import { FABLE_REFRESH } from '../src/fetched.js';

const juice = fileURLToPath(new URL('./juice.js', import.meta.url));
// Claude Code goes through a company proxy when HTTPS_PROXY is set; Node's own fetch only does when told to
// (Node 22.21 and 24.0 onward; older ones ignore the switch), so the Fable refresher is told to — only after
// validating proxy URLs so Node's bootstrap setupHttpProxy() never crashes before refresh-fable can write backoff.
// Badges are people's own commands and get the trimmed badgeEnv() environment; only the Fable refresher gets NODE_USE_ENV_PROXY.
const validProxy = (v) => {
  if (typeof v !== 'string' || !v.trim()) return false;
  try { const u = new URL(v.trim()); return u.protocol === 'http:' || u.protocol === 'https:'; } catch { return false; }
};
const proxied = process.env.HTTPS_PROXY || process.env.https_proxy;
let env = process.env;
if (proxied && validProxy(proxied)) {
  env = { ...process.env, NODE_USE_ENV_PROXY: '1' };
  for (const k of ['HTTP_PROXY', 'http_proxy', 'HTTPS_PROXY', 'https_proxy']) {
    if (env[k] && !validProxy(env[k])) delete env[k];
  }
} else if (process.env.NODE_USE_ENV_PROXY) {
  env = { ...process.env };
  delete env.NODE_USE_ENV_PROXY;
}
// child_process is loaded only here: most refreshes start nothing. getBuiltinModule came in Node 22.3 and 20.16.
const childProcess = () => process.getBuiltinModule?.('node:child_process') ?? createRequire(import.meta.url)('node:child_process');
const spawnDetached = (args) => childProcess().spawn(process.execPath, [juice, ...args], { detached: true, stdio: 'ignore', windowsHide: true, env: args[0] === FABLE_REFRESH.command ? env : process.env }).on('error', () => {}).unref();

let out = '';
try {
  // A pipe that never closes must not hang the status line: draw with what arrived after 2 s, or at 1 MB.
  const stdinText = await new Promise((resolve) => {
    let text = '';
    const done = () => { clearTimeout(timer); resolve(text); };
    const timer = setTimeout(done, 2000);
    process.stdin.setEncoding('utf8').on('data', (c) => { text += c; if (text.length > 1e6) done(); }).on('end', done).on('error', done);
  });
  out = await runStatusLine({ stdinText, env: process.env, now: new Date(), platform: process.platform, spawnDetached });
} finally {
  process.stdout.write(out + '\n', () => process.exit(0));
}
