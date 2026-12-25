#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { main } from '../src/cli.js';

const open = (url) => {
  try {
    if (new URL(url).protocol !== 'https:') return;
  } catch { return; }
  const sysRoot = process.env.SystemRoot || process.env.SYSTEMROOT || 'C:\\Windows';
  const [cmd, args] = process.platform === 'win32'
    ? [join(sysRoot, 'System32', 'rundll32.exe'), ['url.dll,FileProtocolHandler', url]]
    : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
  try { spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true }).on('error', () => {}).unref(); } catch {}
};

const readStdin = async () => {
  if (!process.stdin || process.stdin.isTTY) return '';
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
};

process.exitCode = await main(process.argv.slice(2), {
  out: (l) => console.log(l), err: (l) => console.error(l),
  env: process.env, now: new Date(), platform: process.platform, open, readStdin,
});
