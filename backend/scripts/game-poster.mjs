// Game poster from a real engine frame: opens the dev match route paused at a moment, hides every overlay, screenshots
// the 3D canvas at 1920x1080 and writes <name>.jpg plus a <name>-960.jpg next to the other game covers.
// node scripts/game-poster.mjs <game> <seed> <t> <outName> [camera] [mode]
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const [,, game, seed = '7', t = '10', name = game, camera = '', mode = ''] = process.argv;
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11'] });
try {
  const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  await p.addInitScript(() => { try { sessionStorage.setItem('sax.intro.v1', '1'); } catch {} });
  p.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  const url = `http://localhost:${process.env.POSTER_PORT ?? 5173}/dev/games/${game}?seed=${seed}&t=${t}&pause=1${mode ? `&mode=${mode}` : ''}`;
  await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await p.waitForTimeout(9000);
  if (camera) { await p.keyboard.press(camera); await p.waitForTimeout(2500); }
  await p.addStyleTag({ content: 'body *:not(canvas){visibility:hidden !important} canvas{visibility:visible !important}' });
  await p.waitForTimeout(600);
  const outDir = path.join(root, 'frontend/public/brand/games');
  const png = path.join(outDir, `${name}.png`);
  await p.screenshot({ path: png });
  await sharp(png).jpeg({ quality: 86, mozjpeg: true }).toFile(path.join(outDir, `${name}.jpg`));
  await sharp(png).resize(960).jpeg({ quality: 82, mozjpeg: true }).toFile(path.join(outDir, `${name}-960.jpg`));
  const fs = await import('node:fs'); fs.unlinkSync(png);
  console.log('POSTER', name);
} finally { await b.close(); }
