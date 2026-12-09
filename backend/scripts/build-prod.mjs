#!/usr/bin/env node
/**
 * Production build for the single-service deploy (Docker or Node):
 *   1. web:      `vite build` → frontend/dist (or --web-out <dir>), then pre-compress text assets to .br + .gz siblings
 *   2. server:   esbuild bundle of backend/src/index.ts (+ sim TS source) → backend/dist/index.js
 *                and backend/src/check.ts → backend/dist/check.js (production settings and database check)
 *                (express/cors/zod/pg stay external and load from backend/node_modules)
 *
 *   node backend/scripts/build-prod.mjs                               # what `npm run build:prod` runs
 *   node backend/scripts/build-prod.mjs --web-out dist-render-test    # local check without touching frontend/dist
 *   node backend/scripts/build-prod.mjs --skip-web | --skip-server
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.resolve(backendDir, '..');
const args = process.argv.slice(2);
const argOf = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const webDir = path.join(root, 'frontend');
const webOut = path.resolve(webDir, argOf('--web-out', process.env.WEB_OUT_DIR || 'dist'));
const PRECOMPRESS = /\.(js|mjs|css|html|svg|json|wasm|txt|xml|map|gltf|ico)$/i;

function step(name, fn) {
  const t0 = Date.now();
  console.log(`\n▶ ${name}`);
  fn();
  console.log(`✓ ${name} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

if (!args.includes('--skip-web')) {
  step(`web → ${path.relative(root, webOut)}`, () => {
    const viteBin = path.join(webDir, 'node_modules/vite/bin/vite.js');
    if (!fs.existsSync(viteBin)) throw new Error('vite not installed — run `npm run install:all` first');
    const r = spawnSync(process.execPath, [viteBin, 'build', '--outDir', webOut, '--emptyOutDir'], { cwd: webDir, stdio: 'inherit' });
    if (r.status !== 0) process.exit(r.status ?? 1);
  });
  step('pre-compress web assets (br + gz)', () => {
    let n = 0, raw = 0, br = 0;
    for (const f of walk(webOut)) {
      if (!PRECOMPRESS.test(f)) continue;
      const buf = fs.readFileSync(f);
      if (buf.length < 1024) continue;
      const b = zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } });
      const g = zlib.gzipSync(buf, { level: 9 });
      if (b.length < buf.length * 0.95) fs.writeFileSync(f + '.br', b);
      if (g.length < buf.length * 0.95) fs.writeFileSync(f + '.gz', g);
      n++; raw += buf.length; br += b.length;
    }
    console.log(`  ${n} files, ${(raw / 1e6).toFixed(2)} MB → ${(br / 1e6).toFixed(2)} MB brotli`);
  });
}

if (!args.includes('--skip-server')) {
  step('server → backend/dist/index.js (API + website) + check.js (production check)', () => {
    const esbuild = require('esbuild');
    try {
      esbuild.buildSync({
        entryPoints: ['index', 'check'].map((n) => path.join(backendDir, `src/${n}.ts`)),
        bundle: true,
        platform: 'node',
        format: 'esm',
        target: 'node24',
        sourcemap: true,
        legalComments: 'none',
        tsconfig: path.join(backendDir, 'tsconfig.json'),
        alias: {
          '@vortrix/sim/metadata': path.join(backendDir, 'src/sim/metadata.ts'),
          '@vortrix/sim': path.join(backendDir, 'src/sim/index.ts'),
        },
        // Solana libs are CommonJS that require() Node builtins (buffer, crypto…): load them from backend/node_modules instead.
        external: ['express', 'cors', 'zod', 'pg', '@solana/web3.js', '@solana/spl-token'],
        // Any other bundled CommonJS dependency that calls require() for a builtin gets a real require in ESM output.
        banner: { js: "import { createRequire as __saxCreateRequire } from 'node:module'; const require = __saxCreateRequire(import.meta.url);" },
        outdir: path.join(backendDir, 'dist'),
        logLevel: 'warning',
        absWorkingDir: backendDir,
      });
    } catch (e) {
      console.error(e?.message ?? e);
      process.exit(1);
    }
    for (const f of ['index.js', 'check.js']) console.log(`  ${f} ${(fs.statSync(path.join(backendDir, 'dist', f)).size / 1e3).toFixed(0)} kB`);
  });
}
