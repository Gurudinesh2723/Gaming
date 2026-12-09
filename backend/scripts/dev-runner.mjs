#!/usr/bin/env node
/**
 * Lightweight runner for `npm run dev` (and `npm run client`), replacing `concurrently`.
 * Spawns `backend` and `frontend` with clean SIGINT/SIGTERM shutdown.
 */
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const isClient = process.argv.includes('--client');
const useShell = process.platform === 'win32';

const procs = [
  { tag: '[server]', color: '\x1b[34m', args: ['--prefix', 'backend', 'run', isClient ? 'start' : 'dev'] },
  { tag: '[web]', color: '\x1b[35m', args: ['--prefix', 'frontend', 'run', isClient ? 'preview' : 'dev'] },
];

const children = [];
let stopping = false;

function killChild(child) {
  if (!child || child.exitCode !== null || !child.pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    try {
      child.kill('SIGTERM');
    } catch {}
  }
}

function shutdown(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  for (const c of children) killChild(c);
  setTimeout(() => process.exit(exitCode), 200).unref();
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

function prefixPipe(stream, label, write) {
  let buf = '';
  stream?.on('data', (chunk) => {
    buf += chunk.toString();
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).replace(/\r$/, '');
      buf = buf.slice(idx + 1);
      if (line.length) write(`${label} ${line}\n`);
    }
  });
  stream?.on('end', () => {
    const rest = buf.replace(/\r$/, '');
    if (rest.length) write(`${label} ${rest}\n`);
  });
}

for (const spec of procs) {
  const label = `${spec.color}${spec.tag}\x1b[0m`;
  const child = useShell
    ? spawn(`npm ${spec.args.join(' ')}`, [], { cwd: root, shell: true, stdio: ['ignore', 'pipe', 'pipe'] })
    : spawn('npm', spec.args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  prefixPipe(child.stdout, label, (s) => process.stdout.write(s));
  prefixPipe(child.stderr, label, (s) => process.stderr.write(s));
  child.on('exit', (code, signal) => {
    if (!stopping) {
      console.error(`${label} exited (${code ?? signal})`);
      shutdown(typeof code === 'number' && code !== 0 ? code : 1);
    }
  });
}
