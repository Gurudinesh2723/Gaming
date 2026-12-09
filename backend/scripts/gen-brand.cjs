// Regenerates every ProxPlay logo output (mascot sizes, wordmark, stacked logo, favicons, app icons, OG image) from
// source files in frontend/assets-src/brand. Sources, in order of preference:
//   proxplay-mascot-source.png    the mascot alone, transparent background (any size)
//   proxplay-wordmark-source.png  the wordmark ready for dark backgrounds, transparent (any size)
// When either is missing it is cut from proxplay-logo-original.png (the owner's stacked artwork, 1536 x 894).
// To swap the logo: drop new source files in frontend/assets-src/brand and run this script; nothing else changes.
// The mascot and the wordmark are cut from the real artwork (no redraw). "Prox" is recoloured white for the dark
// themes, "Play" keeps the logo gold. The subtitle is read from frontend/src/brand.ts (BRAND.subtitle), so a new
// subtitle only needs this script to run again. Run: node backend/scripts/gen-brand.cjs
const fs = require('fs'), path = require('path');
const sharp = require('sharp'), ot = require('opentype.js');
const root = path.join(__dirname, '../..');
const pub = path.join(root, 'frontend/public/'), out = pub + 'brand/';
const SRC = path.join(root, 'frontend/assets-src/brand/proxplay-logo-original.png');
const loadFont = (f) => { const b = fs.readFileSync(path.join(root, 'frontend/assets-src/fonts', f)); return ot.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
const MED = loadFont('Poppins-Medium.ttf');
const brandSrc = fs.readFileSync(path.join(root, 'frontend/src/brand.ts'), 'utf8');
const SUBTITLE = (brandSrc.match(/const SUBTITLE = '([^']+)'/) || [])[1];
if (!SUBTITLE) throw new Error('BRAND.subtitle not found in brand.ts');
const INK = { teal: '#03181B', arctic: '#04121D' };

// Layout of the source artwork (1536 x 894): mascot above row 640, wordmark below; "Prox" ends before x 805.
const MASCOT_ROWS = [0, 640], WORD_ROWS = [645, 894], PROX_SPLIT = 805;

function pathD(p) {
  const r = (n) => Math.round(n * 100) / 100; let d = '';
  for (const c of p.commands) {
    if (c.type === 'M' || c.type === 'L') d += `${c.type}${r(c.x)} ${r(c.y)}`;
    else if (c.type === 'Q') d += `Q${r(c.x1)} ${r(c.y1)} ${r(c.x)} ${r(c.y)}`;
    else if (c.type === 'C') d += `C${r(c.x1)} ${r(c.y1)} ${r(c.x2)} ${r(c.y2)} ${r(c.x)} ${r(c.y)}`;
    else if (c.type === 'Z') d += 'Z';
  }
  return d;
}
function textPath(font, text, size, track) {
  let x = 0, d = ''; const sc = size / font.unitsPerEm;
  for (let i = 0; i < text.length; i++) {
    const g = font.charToGlyph(text[i]); d += pathD(g.getPath(x, 0, size));
    let adv = g.advanceWidth * sc;
    if (i < text.length - 1) adv += font.getKerningValue(g, font.charToGlyph(text[i + 1])) * sc;
    x += adv + track * size;
  }
  return { d, w: x - track * size };
}
/** Subtitle lines: one line when it fits `maxW`, otherwise split at the word boundary nearest the middle. */
function subtitleLines(text, size, track, maxW) {
  const one = textPath(MED, text, size, track);
  if (one.w <= maxW) return [one];
  const words = text.split(' '); let best = null;
  for (let i = 1; i < words.length; i++) {
    const a = textPath(MED, words.slice(0, i).join(' '), size, track), b = textPath(MED, words.slice(i).join(' '), size, track);
    const m = Math.max(a.w, b.w); if (!best || m < best.m) best = { m, l: [a, b] };
  }
  return best.l;
}

async function main() {
  const src = sharp(SRC).ensureAlpha();
  const meta = await src.metadata();
  const raw = await src.raw().toBuffer();
  const W = meta.width, H = meta.height;
  const region = async (y0, y1, map) => {
    const h = y1 - y0, buf = Buffer.alloc(W * h * 4);
    raw.copy(buf, 0, y0 * W * 4, y1 * W * 4);
    if (map) for (let y = 0; y < h; y++) for (let x = 0; x < W; x++) map(buf, (y * W + x) * 4, x, y + y0);
    return sharp(buf, { raw: { width: W, height: h, channels: 4 } }).png().toBuffer();
  };
  const trim = async (png) => sharp(png).trim({ threshold: 1 }).png().toBuffer();

  // (a) mascot alone: crown, head, headphones
  const SRC_M = path.join(root, 'frontend/assets-src/brand/proxplay-mascot-source.png'), SRC_W = path.join(root, 'frontend/assets-src/brand/proxplay-wordmark-source.png');
  const mascot = fs.existsSync(SRC_M) ? await trim(await sharp(SRC_M).ensureAlpha().png().toBuffer()) : await trim(await region(...MASCOT_ROWS));
  // (b) wordmark, "Prox" white (only its pixels: they are near black), "Play" untouched
  const whiteProx = (b, i, x) => { if (x < PROX_SPLIT && b[i + 3] > 0 && b[i] + b[i + 1] + b[i + 2] < 200) { b[i] = 255; b[i + 1] = 255; b[i + 2] = 255; } };
  const word = fs.existsSync(SRC_W) ? await trim(await sharp(SRC_W).ensureAlpha().png().toBuffer()) : await trim(await region(...WORD_ROWS, whiteProx));
  const wordDark = fs.existsSync(SRC_W) ? word : await trim(await region(...WORD_ROWS));
  const mm = await sharp(mascot).metadata(), wm = await sharp(word).metadata();

  const W_ = (n, b) => fs.writeFileSync(out + n, b);
  const resize = (b, w, h, fmt = 'png') => { let s = sharp(b).resize(w, h, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 }, kernel: 'lanczos3' }); s = fmt === 'webp' ? s.webp({ quality: 92, alphaQuality: 100 }) : s.png({ compressionLevel: 9 }); return s.toBuffer(); };

  // mascot sizes: header and nav (36 to 44 css px at up to 3x), intro and hero (up to 320 css px)
  W_('proxplay-mascot.png', await resize(mascot, mm.width, mm.height));
  W_('proxplay-mascot-128.png', await resize(mascot, 128, 128));
  W_('proxplay-mascot-256.png', await resize(mascot, 256, 256));
  W_('proxplay-mascot-256.webp', await resize(mascot, 256, 256, 'webp'));
  W_('proxplay-mascot-640.webp', await resize(mascot, 640, 640, 'webp'));
  // wordmark sizes
  W_('proxplay-wordmark.png', word);
  W_('proxplay-wordmark-dark.png', wordDark);
  W_('proxplay-wordmark-480.png', await sharp(word).resize(480).png({ compressionLevel: 9 }).toBuffer());
  W_('proxplay-wordmark-480.webp', await sharp(word).resize(480).webp({ quality: 92, alphaQuality: 100 }).toBuffer());
  W_('proxplay-wordmark-960.webp', await sharp(word).resize(960).webp({ quality: 92, alphaQuality: 100 }).toBuffer());

  // stacked logo (mascot over wordmark, no subtitle: the site sets the subtitle as live text from BRAND.subtitle)
  {
    const gap = Math.round(wm.height * 0.12), cw = Math.max(mm.width, wm.width), ch = mm.height + gap + wm.height;
    const stacked = await sharp({ create: { width: cw, height: ch, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: mascot, left: Math.round((cw - mm.width) / 2), top: 0 }, { input: word, left: Math.round((cw - wm.width) / 2), top: mm.height + gap }]).png().toBuffer();
    W_('proxplay-logo.png', await sharp(stacked).resize(640).png({ compressionLevel: 9 }).toBuffer());
    W_('proxplay-logo.webp', await sharp(stacked).resize(640).webp({ quality: 92, alphaQuality: 100 }).toBuffer());
  }

  // icons: a tight square crop of the mascot
  const square = async (size, pad, bg) => {
    const inner = Math.round(size * (1 - pad * 2));
    const m = await sharp(mascot).resize(inner, inner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 }, kernel: 'lanczos3' }).png().toBuffer();
    const base = bg ? { r: parseInt(bg.slice(1, 3), 16), g: parseInt(bg.slice(3, 5), 16), b: parseInt(bg.slice(5, 7), 16), alpha: 1 } : { r: 0, g: 0, b: 0, alpha: 0 };
    return sharp({ create: { width: size, height: size, channels: 4, background: base } }).composite([{ input: m, gravity: 'centre' }]).png({ compressionLevel: 9 }).toBuffer();
  };
  const fav16 = await square(16, 0, null), fav32 = await square(32, 0, null), fav48 = await square(48, 0.02, null);
  fs.writeFileSync(pub + 'favicon.png', await square(192, 0.04, null));
  W_('proxplay-emblem-192.png', await square(192, 0.1, INK.teal));
  fs.writeFileSync(pub + 'apple-touch-icon.png', await square(180, 0.12, INK.teal));
  W_('proxplay-app-512.png', await square(512, 0.12, INK.teal));
  W_('proxplay-app-192.png', await square(192, 0.12, INK.teal));
  {
    const imgs = [fav16, fav32, fav48], sz = [16, 32, 48]; let off = 6 + 16 * imgs.length;
    const hdr = Buffer.alloc(6); hdr.writeUInt16LE(1, 2); hdr.writeUInt16LE(imgs.length, 4);
    const ents = imgs.map((b, i) => { const e = Buffer.alloc(16); e[0] = sz[i]; e[1] = sz[i]; e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6); e.writeUInt32LE(b.length, 8); e.writeUInt32LE(off, 12); off += b.length; return e; });
    fs.writeFileSync(pub + 'favicon.ico', Buffer.concat([hdr, ...ents, ...imgs]));
  }

  // OG image 1200 x 630: Teal Ocean ink, soft teal and violet glow, mascot, wordmark, subtitle
  {
    const lines = subtitleLines(SUBTITLE.toUpperCase(), 25, 0.16, 980);
    const mh = 300, ww = 560, wh = Math.round(wm.height * ww / wm.width);
    const top = 630 / 2 - (mh + 26 + wh + 36 + lines.length * 34) / 2;
    const subs = lines.map((l, i) => `<g transform="translate(${(600 - l.w / 2).toFixed(1)} ${(top + mh + 26 + wh + 36 + 25 + i * 34).toFixed(1)})"><path d="${l.d}" fill="#D9FAF6" fill-opacity=".86"/></g>`).join('');
    const bg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><defs>
<radialGradient id="g1" cx=".5" cy=".36" r=".6"><stop offset="0" stop-color="#2ED4C7" stop-opacity=".22"/><stop offset=".55" stop-color="#0FA3A8" stop-opacity=".06"/><stop offset="1" stop-color="#0FA3A8" stop-opacity="0"/></radialGradient>
<radialGradient id="g2" cx=".5" cy=".3" r=".28"><stop offset="0" stop-color="#8B5CFF" stop-opacity=".18"/><stop offset="1" stop-color="#8B5CFF" stop-opacity="0"/></radialGradient>
<linearGradient id="v" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#062C30"/><stop offset="1" stop-color="#021013"/></linearGradient></defs>
<rect width="1200" height="630" fill="url(#v)"/><rect width="1200" height="630" fill="url(#g1)"/><rect width="1200" height="630" fill="url(#g2)"/>
<rect x="0" y="0" width="1200" height="630" fill="none" stroke="#0FA3A8" stroke-opacity=".25" stroke-width="2"/>${subs}</svg>`;
    const m = await sharp(mascot).resize(mh, mh, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
    const w = await sharp(word).resize(ww).png().toBuffer();
    await sharp(Buffer.from(bg)).composite([{ input: m, left: 600 - mh / 2, top: Math.round(top) }, { input: w, left: 600 - ww / 2, top: Math.round(top + mh + 26) }])
      .jpeg({ quality: 90, mozjpeg: true }).toFile(out + 'og-image.jpg');
  }
  console.log('brand assets written; mascot', mm.width, 'x', mm.height, 'wordmark', wm.width, 'x', wm.height, '; subtitle', JSON.stringify(SUBTITLE));
}
main().catch((e) => { console.error(e); process.exit(1); });
