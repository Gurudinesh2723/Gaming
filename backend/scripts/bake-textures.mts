// Bake the procedural tops' detail textures ONCE, offline → frontend/public/textures/*.webp
// (runtime never generates textures on the main thread). Usage: npx tsx backend/scripts/bake-textures.mts
// Normal maps are painted as SVG height fields in SHAPE coordinates (extruded parts have uv = model xy, the
// runtime texture uses offset 0.5), rasterised by sharp, converted with a Sobel filter, saved lossless.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { HUB_SIDES, bladeSectorsForTexture, coreRadius } from '../../frontend/src/three/geometry.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const out = path.join(root, 'frontend/public/textures');
fs.mkdirSync(out, { recursive: true });
const S = 512;
const px = 1 / S;
const TAU = Math.PI * 2;

const BLADES = ['tempest', 'razor', 'fang', 'bastion', 'crown', 'halo'] as const;
const CORES = ['titan', 'flux', 'aegis', 'nova'] as const;
const WEIGHTS = ['rim', 'balanced', 'centered'] as const;

const f4 = (n: number) => n.toFixed(5);
const circle = (r: number, w: number, c = '#000') => `<circle cx="0" cy="0" r="${f4(r)}" fill="none" stroke="${c}" stroke-width="${f4(w)}"/>`;
const line = (x0: number, y0: number, x1: number, y1: number, w: number, c = '#000') =>
  `<line x1="${f4(x0)}" y1="${f4(y0)}" x2="${f4(x1)}" y2="${f4(y1)}" stroke="${c}" stroke-width="${f4(w)}" stroke-linecap="round"/>`;
const slot = (a: number, r0: number, r1: number, w: number) => line(Math.cos(a) * r0, Math.sin(a) * r0, Math.cos(a) * r1, Math.sin(a) * r1, w);

async function bakeNormal(name: string, body: string, strength: number) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="-0.5 -0.5 1 1">
<rect x="-0.5" y="-0.5" width="1" height="1" fill="rgb(128,128,128)"/><g transform="scale(1,-1)">${body}</g></svg>`;
  const { data } = await sharp(Buffer.from(svg)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const h = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) h[i] = data[i * 3] / 255;
  const at = (x: number, y: number) => h[Math.min(S - 1, Math.max(0, y)) * S + Math.min(S - 1, Math.max(0, x))];
  const img = Buffer.alloc(S * S * 3);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
    const dy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
    let nx = -dx * strength, ny = dy * strength, nz = 1;
    const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
    const o = (y * S + x) * 3;
    img[o] = (nx * 0.5 + 0.5) * 255; img[o + 1] = (ny * 0.5 + 0.5) * 255; img[o + 2] = (nz * 0.5 + 0.5) * 255;
  }
  const file = path.join(out, `${name}.webp`);
  await sharp(img, { raw: { width: S, height: S, channels: 3 } }).webp({ lossless: true }).toFile(file);
  console.log(name, Math.round(fs.statSync(file).size / 1024) + 'KB');
}

// frame: engraved "|||" vent groups on the rim band + concentric grooves (per weight radius × core group count)
for (const w of WEIGHTS) for (const c of CORES) {
  const R = coreRadius(w), groups = HUB_SIDES[c] * 2;
  let b = circle(R - 0.014, px * 2.2) + circle(R * 0.52, px * 2);
  for (let i = 0; i < groups; i++) { const a = (i / groups) * TAU; for (let j = -1; j <= 1; j++) b += slot(a + j * 0.035, R * 0.88, R - 0.03, px * 3.2); }
  await bakeNormal(`frame-${w}-${c}`, b, 2.6);
}

// blades: panel line following the outer contour + vent grooves near the trailing root
for (const bl of BLADES) {
  const { sectors, f, root: rt } = bladeSectorsForTexture(bl);
  let b = '';
  for (const { a0, a1 } of sectors) {
    const span = a1 - a0;
    const pts: string[] = [];
    for (let i = 0; i <= 24; i++) {
      const th = a0 + span * (0.08 + 0.84 * (i / 24));
      const r = Math.max(rt + 0.03, f(th) - 0.022);
      pts.push(`${f4(Math.cos(th) * r)},${f4(Math.sin(th) * r)}`);
    }
    b += `<polyline points="${pts.join(' ')}" fill="none" stroke="#000" stroke-width="${f4(px * 2.4)}" stroke-linejoin="round" stroke-linecap="round"/>`;
    const n = span > 1 ? 6 : 3;
    for (let j = 0; j < n; j++) {
      const th = a0 + span * (0.18 + j * (0.22 / n));
      const r0 = rt + 0.012, r1 = Math.max(rt + 0.03, Math.min(f(th) - 0.04, rt + 0.075));
      b += line(Math.cos(th) * r0, Math.sin(th) * r0, Math.cos(th + 0.05) * r1, Math.sin(th + 0.05) * r1, px * 3);
    }
  }
  b += circle(rt + 0.006, px * 2);
  await bakeNormal(`blade-${bl}`, b, 2.4);
}

// hub crown: machining rings around the medallion + radial vent slots
for (const sides of [...new Set(Object.values(HUB_SIDES))]) {
  let b = circle(0.142, px * 2.2) + circle(0.2, px * 2);
  const n = sides > 6 ? sides / 2 : sides;
  for (let i = 0; i < n; i++) { const a = ((i + 0.5) / n) * TAU + Math.PI / 2; for (let j = -1; j <= 1; j++) b += slot(a + j * 0.06, 0.15, 0.188, px * 3); }
  b += circle(0.236, px * 3, '#fff');
  await bakeNormal(`hub-${sides}`, b, 2.4);
}

// concentric lathe-turned roughness rings (was a 1024² canvas built at runtime)
{
  let s = 31 >>> 0;
  const rng = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const N = 1024;
  let b = '';
  for (let i = 0; i < 900; i++) {
    const rad = rng() * N * 0.72, v = Math.round(60 + rng() * 130), a = (0.25 + rng() * 0.4).toFixed(3), w = (0.6 + rng() * 1.4).toFixed(2);
    b += `<circle cx="${N / 2}" cy="${N / 2}" r="${rad.toFixed(1)}" fill="none" stroke="rgb(${v},${v},${v})" stroke-opacity="${a}" stroke-width="${w}"/>`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${N}" height="${N}"><rect width="${N}" height="${N}" fill="rgb(110,110,110)"/>${b}</svg>`;
  const file = path.join(out, 'radial-brushed.webp');
  await sharp(Buffer.from(svg)).greyscale().webp({ quality: 82 }).toFile(file);
  console.log('radial-brushed', Math.round(fs.statSync(file).size / 1024) + 'KB');
}
