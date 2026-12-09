// Studio portrait renders of the 15 signature tops → apps/web/public/tops/<id>.png (transparent, 1024x1024).
// Requires the web dev server (default http://localhost:5173). Usage:
//   node scripts/render-tops.mjs [baseUrl] [size] [id,id,...]
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const [, , base = 'http://localhost:5173', sizeArg = '1024', only = ''] = process.argv;
const size = +sizeArg;
const outDir = path.join(root, 'frontend/public/tops');
fs.mkdirSync(outDir, { recursive: true });

// ids come from the sim collection source (no TS loader needed)
const src = fs.readFileSync(path.join(root, 'backend/src/sim/collection.ts'), 'utf8');
let ids = [...src.matchAll(/^\s+id: '([a-z0-9-]+)', name:/gm)].map((m) => m[1]);
if (only) ids = ids.filter((i) => only.split(',').includes(i));
console.log(`rendering ${ids.length} tops at ${size}px →`, outDir);

const b = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await b.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message.slice(0, 300)));
for (const id of ids) {
  const t0 = Date.now();
  await page.goto(`${base}/render/top/${id}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__renderReady === true, null, { timeout: 120000 });
  await page.waitForTimeout(400);
  const file = path.join(outDir, `${id}.png`);
  await page.screenshot({ path: file, omitBackground: true });
  console.log('PNG', id, `${Date.now() - t0}ms`, `${Math.round(fs.statSync(file).size / 1024)}KB`);
}
await b.close();
