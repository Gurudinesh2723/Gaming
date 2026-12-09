// Dev tooling: renders the cover key art for the 3D games from the DEV only /dev/games/keyart route and finishes it
// with sharp (grade, vignette, grain, sharpen). Needs the web dev server running.
//   node backend/scripts/keyart.mjs <id> [card|hero|both] [outDir]
//   id: poker | chainburst | turbodrift. outDir defaults to frontend/public/brand/games
// Writes <id>.jpg + <id>-960.jpg (card) and <id>-hero.jpg + <id>-hero-960.jpg (hero), each kept under ~350 KB.
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const [,, id = 'poker', which = 'both', outArg] = process.argv;
const BASE = process.env.KEYART_BASE ?? 'http://localhost:5190';
const OUT = outArg ?? path.join(root, 'frontend/public/brand/games');
const W = 1920, H = 1080, DPR = 2;
const LOOK = {
  poker: { accent: [229, 72, 77], phases: 1, sat: 1.08, lift: [10, 6, 6] },
  chainburst: { accent: [63, 224, 255], phases: 1, sat: 1.1, lift: [2, 8, 12] },
  turbodrift: { accent: [255, 46, 209], phases: 9, sat: 1.12, lift: [8, 2, 14] },
}[id];
if (!LOOK) { console.error('unknown id', id); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });

const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
try {
  for (const v of which === 'both' ? ['card', 'hero'] : [which]) {
    const p = await b.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    p.on('pageerror', (e) => console.log('PAGEERROR', e.message.slice(0, 300)));
    p.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300)); });
    await p.goto(`${BASE}/dev/games/keyart?id=${id}&v=${v}&dpr=${DPR}`, { waitUntil: 'domcontentloaded' });
    await p.waitForFunction(() => window.__keyart === 'ready', null, { timeout: 120000, polling: 250 });
    await p.waitForTimeout(1500);
    const n = LOOK.phases;
    let acc = null, info = null;
    for (let i = 0; i < n; i++) {
      const k = n === 1 ? 0 : (i / (n - 1)) * 2 - 1;
      const url = await p.evaluate(async (k) => {
        window.__kaPhase?.(k);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
        return document.querySelector('canvas').toDataURL('image/png');
      }, k);
      const { data, info: inf } = await sharp(Buffer.from(url.split(',')[1], 'base64')).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      info = inf;
      if (!acc) acc = new Float32Array(data.length);
      for (let j = 0; j < data.length; j++) acc[j] += data[j];
    }
    await p.close();
    const px = Buffer.alloc(acc.length);
    for (let j = 0; j < acc.length; j++) px[j] = Math.round(acc[j] / n);
    const raw = sharp(px, { raw: { width: info.width, height: info.height, channels: 3 } });
    const base = await raw.resize(W, H, { kernel: 'lanczos3' }).png().toBuffer();
    const fin = await finish(base, v === 'hero');
    const name = v === 'hero' ? `${id}-hero` : id;
    await writeJpeg(fin, path.join(OUT, `${name}.jpg`), W, H);
    await writeJpeg(fin, path.join(OUT, `${name}-960.jpg`), 960, 540);
  }
} finally { await b.close(); }

/** painterly finish: lifted blacks + split tone, accent bloom wash, vignette, (hero) darker left third, grain, sharpen */
async function finish(png, hero) {
  const [ar, ag, ab] = LOOK.accent;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
    <defs>
      <radialGradient id="v" cx="${hero ? 0.62 : 0.56}" cy="0.48" r="0.78">
        <stop offset="0.45" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.62"/>
      </radialGradient>
      <radialGradient id="a" cx="${hero ? 0.64 : 0.58}" cy="0.5" r="0.55">
        <stop offset="0" stop-color="rgb(${ar},${ag},${ab})" stop-opacity="0.10"/><stop offset="1" stop-color="rgb(${ar},${ag},${ab})" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="l" x1="0" x2="1" y1="0" y2="0">
        <stop offset="0" stop-color="#05060a" stop-opacity="${hero ? 0.8 : 0}"/><stop offset="0.36" stop-color="#05060a" stop-opacity="${hero ? 0.35 : 0}"/><stop offset="0.55" stop-color="#05060a" stop-opacity="0"/>
      </linearGradient>
      <linearGradient id="b" x1="0" x2="0" y1="0" y2="1">
        <stop offset="0.7" stop-color="#05060a" stop-opacity="0"/><stop offset="1" stop-color="#05060a" stop-opacity="${hero ? 0.45 : 0.25}"/>
      </linearGradient>
    </defs>
    <rect width="100%" height="100%" fill="url(#a)"/><rect width="100%" height="100%" fill="url(#v)"/>
    <rect width="100%" height="100%" fill="url(#l)"/><rect width="100%" height="100%" fill="url(#b)"/>
  </svg>`;
  // film grain: mid grey noise composited in soft light
  const g = Buffer.alloc(W * H);
  let s = 12345;
  for (let i = 0; i < g.length; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; g[i] = 128 + (((s >> 16) & 63) - 32) * 0.55; }
  const grain = await sharp(g, { raw: { width: W, height: H, channels: 1 } }).blur(0.5).toColourspace('srgb').png().toBuffer();
  const [lr, lg, lb] = LOOK.lift;
  return sharp(png)
    .modulate({ saturation: LOOK.sat })
    .linear([0.96, 0.96, 0.96], [lr, lg, lb]) // lift the blacks slightly with a tinted toe (painterly, never pure black)
    .composite([{ input: Buffer.from(svg), blend: 'over' }, { input: grain, blend: 'soft-light' }])
    .sharpen({ sigma: 0.8, m1: 0.6, m2: 1.4 })
    .png().toBuffer();
}

async function writeJpeg(png, file, w, h) {
  for (let q = 86; q >= 60; q -= 3) {
    const buf = await sharp(png).resize(w, h, { kernel: 'lanczos3' }).jpeg({ quality: q, mozjpeg: true, chromaSubsampling: '4:2:0' }).toBuffer();
    if (buf.length <= 350 * 1024 || q <= 62) { fs.writeFileSync(file, buf); console.log('WROTE', file, (buf.length / 1024).toFixed(0) + ' KB', 'q' + q); return; }
  }
}
