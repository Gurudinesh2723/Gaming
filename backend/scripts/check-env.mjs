// Pre-flight for `npm run dev`: fail fast with a clear message instead of a half-started stack.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.resolve(backendDir, '..');
const frontendDir = path.join(root, 'frontend');
const problems = [];

const [maj, min] = process.versions.node.split('.').map(Number);
if (maj < 22 || (maj === 22 && min < 5)) {
  problems.push(`Node ${process.versions.node} is too old. ProxPlay needs Node 22.5+ (built-in node:sqlite); Node 24 LTS recommended.`);
}
for (const dep of ['tsx', 'express']) {
  if (!fs.existsSync(path.join(backendDir, 'node_modules', dep))) {
    problems.push('Backend dependencies are not installed. Run `npm run install:all` in the repo root first.');
    break;
  }
}
for (const dep of ['vite', 'react']) {
  if (!fs.existsSync(path.join(frontendDir, 'node_modules', dep))) {
    problems.push('Frontend dependencies are not installed. Run `npm run install:all` in the repo root first.');
    break;
  }
}

function portFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port);
  });
}
const ports = [[Number(process.env.PORT ?? 8787), 'API server'], [5173, 'web dev server']];
for (const [port, what] of ports) {
  if (!(await portFree(port))) {
    problems.push(`Port ${port} (${what}) is already in use. ProxPlay may already be running — open http://localhost:5173 — or stop the other process first.`);
  }
}

if (problems.length) {
  console.error('\n[proxplay] cannot start dev servers:\n' + problems.map((p) => `  - ${p}`).join('\n') + '\n');
  process.exit(1);
}
console.log('[proxplay] environment OK — starting API on :8787 and web on http://localhost:5173');
