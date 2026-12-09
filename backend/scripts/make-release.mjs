#!/usr/bin/env node
/**
 * `npm run release`: builds the platform and puts everything the live server needs into ONE folder, ready to upload
 * over SFTP/FTPS (plus a .zip of it). Nothing has to be built or installed on the server: Node.js 24 and pm2 are enough.
 *
 *   release/proxplay-<date>/   backend/dist (server, checker), frontend/dist (React build), backend/db/postgres
 *                              (schema), deploy (pm2), backend/scripts + backend/examples (sample agents),
 *                              backend/node_modules (production packages only), package.json, backend/.env.example, DEPLOY_SERVER.md
 *   release/proxplay-<date>.zip
 *
 * Never included: .env or any other settings file, databases, agent keys, source code, tests, dev tools.
 * The finished folder is scanned for settings files and for the secret values of every local settings file (backend/.env,
 * backend/.env.local, and any --also-scan <file>); a hit deletes the release and fails.
 *
 *   node backend/scripts/make-release.mjs [--skip-build] [--no-zip] [--also-scan <settings file>]...
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.resolve(backendDir, '..');
const args = process.argv.slice(2);
const stamp = new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
const name = `proxplay-${stamp}`;
const out = path.join(root, 'release', name);
const step = (m) => console.log(`\n▶ ${m}`);
const die = (m) => {
  console.error(`\n✗ ${m}\n`);
  process.exit(1);
};

// ------------------------------------------------------------------ 1. build
if (!args.includes('--skip-build')) {
  step('build (React website + server + checker)');
  const r = spawnSync(process.execPath, [path.join(backendDir, 'scripts/build-prod.mjs')], { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) die('build failed');
}

// ------------------------------------------------------------------ 2. copy runtime files
step(`assemble ${path.relative(root, out)}`);
fs.rmSync(out, { recursive: true, force: true });
const copy = (rel, to = rel) => {
  const src = path.join(root, rel);
  if (!fs.existsSync(src)) die(`missing ${rel}`);
  fs.cpSync(src, path.join(out, to), { recursive: true, filter: (p) => !/[\\/]\.env(\.|$)|\.db(-wal|-shm|-journal)?$/i.test(p) || p.endsWith('.env.example') });
};
for (const f of ['index.js', 'index.js.map', 'check.js', 'check.js.map']) copy(`backend/dist/${f}`);
copy('frontend/dist');
copy('backend/db/postgres/schema.sql');
copy('backend/db/postgres/README.md');
copy('deploy/ecosystem.config.cjs');
copy('backend/scripts/run-sample-agents.mjs');
copy('backend/examples/agents/node_bot.mjs');
copy('backend/.env.example');
copy('docs/DEPLOY_SERVER.md', 'DEPLOY_SERVER.md');

// ------------------------------------------------------------------ 3. production packages
step('install production packages (exact versions from the tested lockfile)');
const lock = JSON.parse(fs.readFileSync(path.join(backendDir, 'package-lock.json'), 'utf8')).packages;
const RUNTIME = ['express', 'cors', 'zod', 'pg', '@solana/web3.js', '@solana/spl-token'];
const dependencies = Object.fromEntries(RUNTIME.map((n) => [n, lock[`node_modules/${n}`]?.version ?? die(`${n} not in backend/package-lock.json`)]));
fs.writeFileSync(
  path.join(out, 'backend/package.json'),
  JSON.stringify({ name: 'proxplay-server', private: true, type: 'module', dependencies }, null, 2) + '\n',
);
fs.writeFileSync(
  path.join(out, 'package.json'),
  JSON.stringify(
    {
      name: 'proxplay',
      version: stamp,
      private: true,
      description: 'Proxplay live server release. See DEPLOY_SERVER.md',
      engines: { node: '>=24' },
      scripts: {
        check: 'node backend/dist/check.js --connect',
        start: 'pm2 start deploy/ecosystem.config.cjs',
        reload: 'pm2 reload deploy/ecosystem.config.cjs',
        'start:direct': 'node --enable-source-maps backend/dist/index.js',
      },
    },
    null,
    2,
  ) + '\n',
);
const npmArgs = ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'];
// Run npm's own JS entry with this Node (set by `npm run`), so no shell is involved; plain `npm` otherwise.
const npmCli = process.env.npm_execpath?.endsWith('.js') ? process.env.npm_execpath : null;
const inst = npmCli
  ? spawnSync(process.execPath, [npmCli, ...npmArgs], { cwd: path.join(out, 'backend'), stdio: 'inherit' })
  : spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', npmArgs, { cwd: path.join(out, 'backend'), stdio: 'inherit', shell: process.platform === 'win32' });
if (inst.status !== 0) die('npm install failed');

// ------------------------------------------------------------------ 4. secret scan
step('scan for settings files and secret values');
const walk = (dir, acc = []) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, acc);
    else acc.push(p);
  }
  return acc;
};
const files = walk(out);
const problems = [];
for (const f of files) {
  const base = path.basename(f);
  if (/^\.env/i.test(base) && base !== '.env.example') problems.push(`settings file ${path.relative(out, f)}`);
  if (/\.(db|sqlite)(-wal|-shm|-journal)?$/i.test(base) || /sample-agent-keys/i.test(base)) problems.push(`data file ${path.relative(out, f)}`);
}
const scanFiles = [path.join(backendDir, '.env'), path.join(backendDir, '.env.local')];
for (let i = 0; i < args.length; i++) if (args[i] === '--also-scan' && args[i + 1]) scanFiles.push(path.resolve(args[++i]));
const SECRET_KEYS = /SECRET|PASSWORD|PRIVATE|SEED|DATABASE_URL|API_KEY|TOKEN/i;
const secrets = [];
for (const sf of scanFiles) {
  if (!fs.existsSync(sf)) continue;
  for (const [k, v] of Object.entries(parseEnv(fs.readFileSync(sf, 'utf8')))) {
    if (!SECRET_KEYS.test(k) || !v || v.length < 8 || /YOUR_|USER:PASSWORD/.test(v)) continue;
    secrets.push(v);
    if (k === 'DATABASE_URL') {
      try {
        const pw = decodeURIComponent(new URL(v).password);
        if (pw.length >= 6) secrets.push(pw, new URL(v).password);
      } catch {}
    }
  }
}
let scanned = 0;
for (const f of files) {
  if (fs.statSync(f).size > 20e6) continue;
  const text = fs.readFileSync(f, 'latin1');
  scanned++;
  if (secrets.some((s) => text.includes(s))) problems.push(`secret value found in ${path.relative(out, f)}`);
}
console.log(`  ${files.length} files, ${scanned} scanned against ${secrets.length} secret value(s) from ${scanFiles.filter((f) => fs.existsSync(f)).length} settings file(s)`);
if (problems.length) {
  fs.rmSync(out, { recursive: true, force: true });
  die(`release deleted, it contained:\n  ${problems.join('\n  ')}`);
}
console.log('  clean: no settings files, data files or secret values');

// ------------------------------------------------------------------ 5. zip
let zip = null;
if (!args.includes('--no-zip')) {
  step('zip');
  zip = `${out}.zip`;
  fs.rmSync(zip, { force: true });
  // Windows ships bsdtar (writes .zip with -a); elsewhere use zip.
  const winTar = path.join(process.env.SystemRoot || 'C:\Windows', 'System32', 'tar.exe');
  const z = process.platform === 'win32'
    ? spawnSync(winTar, ['-a', '-c', '-f', `${name}.zip`, name], { cwd: path.dirname(out), stdio: 'inherit' })
    : spawnSync('zip', ['-qr', `${name}.zip`, name], { cwd: path.dirname(out), stdio: 'inherit' });
  if (z.status !== 0) {
    console.log('  tar could not write a zip here; upload the folder instead');
    zip = null;
  }
}

const mb = (n) => (n / 1e6).toFixed(1);
const total = files.reduce((s, f) => s + fs.statSync(f).size, 0);
console.log(`\n✓ release ready\n  folder ${path.relative(root, out)}  (${files.length} files, ${mb(total)} MB)${zip ? `\n  zip    ${path.relative(root, zip)}  (${mb(fs.statSync(zip).size)} MB)` : ''}\n  next   upload it, add .env, then follow DEPLOY_SERVER.md\n`);
