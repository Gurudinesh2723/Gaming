#!/usr/bin/env node
/**
 * `npm run local`: runs the platform on this computer exactly like the live server (one program serves the React
 * website and the API), with settings from `.env.local` (port, passwords, the local PostgreSQL database).
 *
 *   1. checks .env.local and the production build
 *   2. creates the PostgreSQL database named in DATABASE_URL if it does not exist yet (the app then creates its tables)
 *   3. starts the server on PORT; Ctrl+C stops it
 *
 * No setting value is ever printed.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { createRequire } from 'node:module';

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.resolve(backendDir, '..');
const envFile = path.resolve(backendDir, process.env.ENV_FILE || '.env.local');
const fail = (msg) => {
  console.error(`\n[local] ${msg}\n`);
  process.exit(1);
};

if (!fs.existsSync(envFile)) fail(`${path.basename(envFile)} not found. Copy backend/.env.example to backend/.env.local and fill it in.`);
const settings = parseEnv(fs.readFileSync(envFile, 'utf8'));
for (const k of ['PORT', 'TOKEN_SECRET']) if (!settings[k]?.trim()) fail(`Set ${k} in ${path.basename(envFile)}.`);
for (const f of ['backend/dist/index.js', 'frontend/dist/index.html'])
  if (!fs.existsSync(path.join(root, f))) fail(`Build missing (${f}). Run: npm run build:prod`);

const dbUrl = settings.DATABASE_URL?.trim();
if (dbUrl) {
  if (/YOUR_|USER:PASSWORD|@HOST[:/]/.test(dbUrl)) fail(`DATABASE_URL in ${path.basename(envFile)} still has the example values. Put in your PostgreSQL password.`);
  await ensureDatabase(dbUrl);
} else {
  console.log('[local] DATABASE_URL is empty: using the SQLite file from DB_PATH');
}

/** Creates the database named in the URL when it is missing (connects to the server's "postgres" database to do it). */
async function ensureDatabase(url) {
  const pg = createRequire(import.meta.url)('pg');
  let target;
  try {
    target = new URL(url);
  } catch {
    fail('DATABASE_URL is not a valid address. Use double quotes if the password has special characters.');
  }
  const name = decodeURIComponent(target.pathname.replace(/^\//, ''));
  if (!/^[A-Za-z0-9_]+$/.test(name)) fail('The database name in DATABASE_URL may only use letters, numbers and _.');
  const admin = new URL(url);
  admin.pathname = '/postgres';
  const client = new pg.Client({ connectionString: admin.toString(), connectionTimeoutMillis: 8000 });
  try {
    await client.connect();
  } catch (e) {
    const why = e.code === '28P01' ? 'wrong PostgreSQL password' : e.code === 'ECONNREFUSED' ? 'PostgreSQL is not running on that host and port' : e.code === 'ENOTFOUND' ? 'unknown host' : e.code || 'connection failed';
    fail(`Cannot connect to PostgreSQL (${why}). Check DATABASE_URL in ${path.basename(envFile)}.`);
  }
  try {
    const { rows } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (rows.length) console.log(`[local] database ${name} found`);
    else {
      await client.query(`CREATE DATABASE "${name}"`);
      console.log(`[local] database ${name} created (the app adds its tables on first start)`);
    }
  } finally {
    await client.end();
  }
}

const node = process.execPath;
const env = { ...process.env, ENV_FILE: envFile, SERVE_WEB: '1' }; // the server serves the React build itself
const children = [];
const run = (tag, script, args = []) => {
  const c = spawn(node, ['--enable-source-maps', '--disable-warning=ExperimentalWarning', ...args, script], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const out = (s) => s.on('data', (d) => d.toString().split('\n').filter(Boolean).forEach((l) => console.log(`${tag} ${l}`)));
  out(c.stdout);
  out(c.stderr);
  c.on('exit', (code) => {
    console.log(`${tag} stopped (exit ${code})`);
    shutdown();
  });
  children.push(c);
};
let stopping = false;
const shutdown = () => {
  if (stopping) return;
  stopping = true;
  for (const c of children) if (c.exitCode === null) c.kill('SIGTERM');
  setTimeout(() => process.exit(0), 10_000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

run('[server]', 'backend/dist/index.js');
console.log(`[local] website and API on http://localhost:${settings.PORT}   (Ctrl+C stops it)`);
