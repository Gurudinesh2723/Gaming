/**
 * Spire of Rings 3D kit: the carved ring spire of one stage. A StageKit holds everything shared by the boards of a stage
 * (ring geometry, painted tile and frieze textures, merged decor: ladders with real rungs, gate arches, skull totems,
 * snake coils, pit rims, relic altars, ice shards, vines, icicles, the summit chamber with its door). A SpireView is one
 * board's spire built from the kit: ring groups that rotate with the eased offsets, plus a few instanced overlays that
 * differ per board (relic gems, crumbled lava holes, glowing aligned ladders, Key locks).
 *
 * Angles: absolute slot a sits at phi = -a * 30 degrees (x = sin phi, z = cos phi), so "cw" (k + 1) turns clockwise seen
 * from above; a ring with offset o is rotated by -o * 30 degrees.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { SpireKind, SpireStageInfo } from '@vortrix/sim';
import { ST } from './frames';

export const TILE = Math.PI / 6;
export const W = 1.15; // walkway width
export const H = 1.0; // ring step height
export const TOP_R = 2.5; // outer radius of the top ring
export const CH_R = 1.22; // summit chamber radius
export const FOUND_H = 0.7; // foundation height
export const CH_DRUM = 1.7; // summit chamber drum height
/** summit ledge on the chamber cornice where summited agents stand (above yTop of the top ring) */
export const LEDGE_Y = CH_DRUM + 0.12;
/** every spire is drawn this much larger than its engine units (renderer only; agents, props and fx follow) */
export const SPIRE_SCALE = 1.85;
export const ro = (R: number, r: number) => TOP_R + (R - 1 - r) * W;
export const ri = (R: number, r: number) => (r >= R - 1 ? CH_R : ro(R, r + 1));
export const rMid = (R: number, r: number) => (ro(R, r) + ri(R, r)) / 2;
export const yTop = (r: number) => FOUND_H + (r + 1) * H;
export const phiOf = (a: number) => -a * TILE;
export const baseR = (R: number) => ro(R, 0) + 0.75;

type Kind = SpireKind;
interface Pal { stone: string; stone2: string; dark: string; trim: string; glyph: string; moss: string; tileA: string; tileB: string; emitTrim: string }
export const PAL: Record<Kind, Pal> = {
  jungle: { stone: '#8c8a72', stone2: '#6e6c58', dark: '#2c2b22', trim: '#d6a84a', glyph: '#f2d488', moss: '#4d7a36', tileA: '#9a967a', tileB: '#878369', emitTrim: '#000000' },
  frozen: { stone: '#bfe3f2', stone2: '#8fc3dc', dark: '#24485e', trim: '#e8f6ff', glyph: '#ffffff', moss: '#dff4ff', tileA: '#cdeaf6', tileB: '#a9d4ea', emitTrim: '#0a2a3a' },
  volcanic: { stone: '#4a3a36', stone2: '#3a2c29', dark: '#140c0a', trim: '#e8b04a', glyph: '#ffd08a', moss: '#2a1a14', tileA: '#55433d', tileB: '#463632', emitTrim: '#3a1204' },
};
export const TYPE_HEX: Record<number, string> = {
  [ST.Ladder]: '#E8B04A', [ST.Gate]: '#3FD0B4', [ST.Skull]: '#FF4D4D', [ST.Snake]: '#7BE05A', [ST.Pit]: '#2a1f1a',
  [ST.Relic]: '#FFD36A', [ST.Ice]: '#9FE8FF', [ST.Lava]: '#FF7A2A', [ST.Door]: '#FFE08A',
};

/* ---------------------------------------------------------------- canvas helpers */
function cv(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  return [c, c.getContext('2d')!];
}
function rngOf(seed: number) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 100000) / 100000; }; }
const noiseCache = new Map<string, HTMLCanvasElement>();
/** soft blotch noise tile (no per pixel loops) */
function noiseTile(kind: Kind): HTMLCanvasElement {
  const hit = noiseCache.get(kind);
  if (hit) return hit;
  const [c, g] = cv(256, 256);
  const P = PAL[kind], R = rngOf(kind.length * 977 + 13);
  g.fillStyle = P.stone; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 260; i++) {
    const x = R() * 256, y = R() * 256, r = 2 + R() * 18;
    g.globalAlpha = 0.05 + R() * 0.12;
    g.fillStyle = R() < 0.5 ? P.stone2 : R() < 0.5 ? '#ffffff' : P.dark;
    for (const dx of [-256, 0, 256]) for (const dy of [-256, 0, 256]) { g.beginPath(); g.arc(x + dx, y + dy, r, 0, Math.PI * 2); g.fill(); }
  }
  if (kind === 'jungle') {
    for (let i = 0; i < 70; i++) { g.globalAlpha = 0.18 + R() * 0.25; g.fillStyle = P.moss; const x = R() * 256, y = R() * 256; g.beginPath(); g.ellipse(x, y, 4 + R() * 16, 3 + R() * 9, R() * 3, 0, Math.PI * 2); g.fill(); }
  } else if (kind === 'frozen') {
    g.strokeStyle = '#ffffff';
    for (let i = 0; i < 40; i++) { g.globalAlpha = 0.15 + R() * 0.2; g.lineWidth = 0.6 + R(); g.beginPath(); const x = R() * 256, y = R() * 256; g.moveTo(x, y); g.lineTo(x + (R() - 0.5) * 60, y + (R() - 0.5) * 60); g.stroke(); }
  } else {
    for (let i = 0; i < 90; i++) { g.globalAlpha = 0.2 + R() * 0.3; g.fillStyle = '#0b0605'; g.beginPath(); g.arc(R() * 256, R() * 256, 1 + R() * 4, 0, Math.PI * 2); g.fill(); }
  }
  g.globalAlpha = 1;
  noiseCache.set(kind, c);
  return c;
}

/* ---------------------------------------------------------------- glyphs (drawn centred, unit = tile glyph size) */
function glyph(g: CanvasRenderingContext2D, type: number, s: number, col: string, kind: Kind) {
  g.save();
  g.lineCap = 'round'; g.lineJoin = 'round';
  const ink = 'rgba(10,8,6,0.55)';
  switch (type) {
    case ST.Ladder: {
      // carved ladder plate with an inward arrow
      g.strokeStyle = ink; g.lineWidth = s * 0.16;
      g.beginPath(); g.moveTo(-s * 0.28, s * 0.45); g.lineTo(-s * 0.28, -s * 0.35); g.moveTo(s * 0.28, s * 0.45); g.lineTo(s * 0.28, -s * 0.35); g.stroke();
      g.strokeStyle = col; g.lineWidth = s * 0.1;
      g.beginPath(); g.moveTo(-s * 0.28, s * 0.45); g.lineTo(-s * 0.28, -s * 0.35); g.moveTo(s * 0.28, s * 0.45); g.lineTo(s * 0.28, -s * 0.35);
      for (let i = 0; i < 4; i++) { const y = s * 0.32 - i * s * 0.2; g.moveTo(-s * 0.28, y); g.lineTo(s * 0.28, y); }
      g.stroke();
      g.fillStyle = col; g.beginPath(); g.moveTo(0, -s * 0.72); g.lineTo(s * 0.24, -s * 0.46); g.lineTo(-s * 0.24, -s * 0.46); g.closePath(); g.fill();
      break;
    }
    case ST.Gate: {
      g.strokeStyle = ink; g.lineWidth = s * 0.2;
      g.beginPath(); g.moveTo(-s * 0.36, s * 0.42); g.lineTo(-s * 0.36, -s * 0.05); g.arc(0, -s * 0.05, s * 0.36, Math.PI, 0); g.lineTo(s * 0.36, s * 0.42); g.stroke();
      g.strokeStyle = col; g.lineWidth = s * 0.11;
      g.beginPath(); g.moveTo(-s * 0.36, s * 0.42); g.lineTo(-s * 0.36, -s * 0.05); g.arc(0, -s * 0.05, s * 0.36, Math.PI, 0); g.lineTo(s * 0.36, s * 0.42); g.stroke();
      g.fillStyle = col; g.beginPath(); g.arc(0, s * 0.05, s * 0.09, 0, Math.PI * 2); g.fill();
      break;
    }
    case ST.Skull: {
      g.fillStyle = 'rgba(70,6,6,0.75)'; g.beginPath(); g.arc(0, 0, s * 0.6, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#ff4d4d'; g.lineWidth = s * 0.07; g.stroke();
      g.fillStyle = '#f3ead8';
      g.beginPath(); g.ellipse(0, -s * 0.08, s * 0.34, s * 0.3, 0, 0, Math.PI * 2); g.fill();
      g.fillRect(-s * 0.2, s * 0.1, s * 0.4, s * 0.22);
      g.fillStyle = '#1a0606';
      g.beginPath(); g.arc(-s * 0.13, -s * 0.08, s * 0.09, 0, Math.PI * 2); g.arc(s * 0.13, -s * 0.08, s * 0.09, 0, Math.PI * 2); g.fill();
      g.fillRect(-s * 0.03, s * 0.08, s * 0.06, s * 0.08);
      for (let i = -1; i <= 1; i++) g.fillRect(i * s * 0.11 - s * 0.015, s * 0.2, s * 0.03, s * 0.12);
      break;
    }
    case ST.Snake: {
      g.strokeStyle = 'rgba(8,30,6,0.7)'; g.lineWidth = s * 0.2;
      const spiral = () => { g.beginPath(); for (let a = 0; a < Math.PI * 4.2; a += 0.15) { const rr = s * (0.06 + a * 0.042); const x = Math.cos(a) * rr, y = Math.sin(a) * rr; if (a === 0) g.moveTo(x, y); else g.lineTo(x, y); } g.stroke(); };
      spiral(); g.strokeStyle = col; g.lineWidth = s * 0.12; spiral();
      g.fillStyle = col; g.beginPath(); g.ellipse(s * 0.56, s * 0.12, s * 0.13, s * 0.09, 0.6, 0, Math.PI * 2); g.fill();
      break;
    }
    case ST.Pit: {
      const gr = g.createRadialGradient(0, 0, 0, 0, 0, s * 0.62);
      gr.addColorStop(0, '#000000'); gr.addColorStop(0.6, 'rgba(0,0,0,0.92)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(0, 0, s * 0.62, 0, Math.PI * 2); g.fill();
      break;
    }
    case ST.Relic: {
      g.fillStyle = 'rgba(40,26,4,0.6)'; g.beginPath(); g.arc(0, 0, s * 0.55, 0, Math.PI * 2); g.fill();
      g.strokeStyle = col; g.lineWidth = s * 0.07; g.beginPath(); g.arc(0, 0, s * 0.5, 0, Math.PI * 2); g.stroke();
      for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4; g.beginPath(); g.moveTo(Math.cos(a) * s * 0.38, Math.sin(a) * s * 0.38); g.lineTo(Math.cos(a) * s * 0.5, Math.sin(a) * s * 0.5); g.stroke(); }
      break;
    }
    case ST.Ice: {
      g.fillStyle = 'rgba(200,245,255,0.55)';
      g.beginPath(); g.moveTo(0, -s * 0.6); g.lineTo(s * 0.5, 0); g.lineTo(0, s * 0.6); g.lineTo(-s * 0.5, 0); g.closePath(); g.fill();
      g.strokeStyle = '#ffffff'; g.lineWidth = s * 0.05; g.stroke();
      g.beginPath(); g.moveTo(0, -s * 0.6); g.lineTo(0, s * 0.6); g.moveTo(-s * 0.5, 0); g.lineTo(s * 0.5, 0); g.stroke();
      break;
    }
    case ST.Lava: {
      g.fillStyle = '#3a0c02'; g.beginPath(); g.arc(0, 0, s * 0.62, 0, Math.PI * 2); g.fill();
      g.strokeStyle = col; g.lineWidth = s * 0.07;
      const R = rngOf(17);
      for (let i = 0; i < 7; i++) { g.beginPath(); let x = 0, y = 0; g.moveTo(x, y); for (let k = 0; k < 4; k++) { x += (R() - 0.5) * s * 0.4; y += (R() - 0.5) * s * 0.4; g.lineTo(x, y); } g.stroke(); }
      break;
    }
    case ST.Door: {
      g.fillStyle = 'rgba(40,26,4,0.75)'; g.fillRect(-s * 0.5, -s * 0.5, s, s);
      g.strokeStyle = col; g.lineWidth = s * 0.08; g.strokeRect(-s * 0.5, -s * 0.5, s, s);
      g.beginPath(); g.moveTo(-s * 0.26, s * 0.4); g.lineTo(-s * 0.26, -s * 0.1); g.arc(0, -s * 0.1, s * 0.26, Math.PI, 0); g.lineTo(s * 0.26, s * 0.4); g.stroke();
      g.fillStyle = col; g.beginPath(); g.moveTo(0, -s * 0.78); g.lineTo(s * 0.2, -s * 0.56); g.lineTo(-s * 0.2, -s * 0.56); g.closePath(); g.fill();
      break;
    }
    default: {
      // plain: a small carved rosette per spire style
      g.strokeStyle = kind === 'frozen' ? 'rgba(255,255,255,0.45)' : 'rgba(10,8,6,0.28)'; g.lineWidth = s * 0.05;
      g.beginPath(); g.arc(0, 0, s * 0.18, 0, Math.PI * 2); g.stroke();
      for (let i = 0; i < 6; i++) { const a = (i * Math.PI) / 3; g.beginPath(); g.moveTo(Math.cos(a) * s * 0.18, Math.sin(a) * s * 0.18); g.lineTo(Math.cos(a) * s * 0.3, Math.sin(a) * s * 0.3); g.stroke(); }
    }
  }
  g.restore();
}

/** top annulus of ring r painted in plan view (planar UVs): stone tiles, carved seams and the tile glyphs */
function paintTop(L: SpireStageInfo, r: number, kind: Kind, S: number): { map: THREE.CanvasTexture; emit: THREE.CanvasTexture } {
  const R = L.rings, P = PAL[kind];
  const outer = ro(R, r), inner = ri(R, r);
  const [c, g] = cv(S, S);
  const [ce, ge] = cv(S >> 1, S >> 1);
  const k = S / 2 / outer, ke = k / 2;
  const at = (rho: number, ph: number, s = k) => [S / 2 * (s / k) + Math.sin(ph) * rho * s, S / 2 * (s / k) + Math.cos(ph) * rho * s];
  ge.fillStyle = '#000'; ge.fillRect(0, 0, S >> 1, S >> 1);
  g.fillStyle = P.dark; g.fillRect(0, 0, S, S);
  const pat = g.createPattern(noiseTile(kind), 'repeat')!;
  const types = L.layout[r];
  for (let t = 0; t < 12; t++) {
    const ph = phiOf(t);
    // sector path (canvas angles: canvas angle a has x = cos a; ours x = sin ph, so a = PI/2 - ph)
    const a0 = Math.PI / 2 - (ph + TILE / 2), a1 = Math.PI / 2 - (ph - TILE / 2);
    const sector = (gg: CanvasRenderingContext2D, s: number, cx: number, i0: number, o0: number) => { gg.beginPath(); gg.arc(cx, cx, o0 * s, a0, a1); gg.arc(cx, cx, i0 * s, a1, a0, true); gg.closePath(); };
    sector(g, k, S / 2, inner + 0.03, outer - 0.03);
    g.fillStyle = pat; g.fill();
    g.fillStyle = t % 2 ? P.tileA : P.tileB; g.globalAlpha = 0.35; g.fill(); g.globalAlpha = 1;
    const ty = types[t];
    if (ty === ST.Ice) { g.fillStyle = 'rgba(170,235,255,0.55)'; g.fill(); }
    if (ty === ST.Lava) {
      g.fillStyle = '#2a0802'; g.fill();
      sector(ge, ke, S >> 2, inner + 0.08, outer - 0.08);
      const gr = ge.createRadialGradient(...(at(rMid(R, r), ph, ke) as [number, number]), 0, ...(at(rMid(R, r), ph, ke) as [number, number]), (outer - inner) * ke * 0.9);
      gr.addColorStop(0, '#ffb24a'); gr.addColorStop(0.55, '#ff5a10'); gr.addColorStop(1, '#5a1404');
      ge.fillStyle = gr; ge.fill();
    }
    if (ty === ST.Gate || ty === ST.Ladder || ty === ST.Door) { g.fillStyle = TYPE_HEX[ty]; g.globalAlpha = 0.16; g.fill(); g.globalAlpha = 1; }
    // carved seams
    g.strokeStyle = 'rgba(0,0,0,0.55)'; g.lineWidth = Math.max(2, k * 0.05); sector(g, k, S / 2, inner + 0.03, outer - 0.03); g.stroke();
    g.strokeStyle = kind === 'frozen' ? 'rgba(255,255,255,0.5)' : kind === 'volcanic' ? 'rgba(232,176,74,0.35)' : 'rgba(255,240,200,0.22)';
    g.lineWidth = Math.max(1, k * 0.018); sector(g, k, S / 2, inner + 0.07, outer - 0.07); g.stroke();
    // glyph, upright for a camera outside the spire
    const [x, y] = at(rMid(R, r) + (ty === ST.Ladder ? 0.08 : 0), ph);
    const size = Math.min(outer - inner, (2 * Math.PI * rMid(R, r)) / 12) * k * 0.62;
    g.save(); g.translate(x, y); g.rotate(-ph); glyph(g, ty, size, TYPE_HEX[ty] ?? P.glyph, kind); g.restore();
    if (ty === ST.Skull || ty === ST.Relic || ty === ST.Ladder || ty === ST.Gate || ty === ST.Door || ty === ST.Snake) {
      const [xe, ye] = at(rMid(R, r) + (ty === ST.Ladder ? 0.08 : 0), ph, ke);
      ge.save(); ge.translate(xe, ye); ge.rotate(-ph); ge.globalAlpha = ty === ST.Door ? 0.9 : ty === ST.Skull ? 0.45 : 0.55; glyph(ge, ty, size / 2, TYPE_HEX[ty], kind); ge.restore();
    }
  }
  // gold inlay on the outer lip
  g.strokeStyle = P.trim; g.lineWidth = Math.max(2, k * 0.045); g.beginPath(); g.arc(S / 2, S / 2, (outer - 0.012) * k, 0, Math.PI * 2); g.stroke();
  ge.globalAlpha = 1;
  if (kind === 'volcanic') { ge.strokeStyle = '#ff6a1a'; ge.lineWidth = 2; ge.beginPath(); ge.arc(S / 4, S / 4, (outer - 0.012) * ke, 0, Math.PI * 2); ge.stroke(); }
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  const emit = new THREE.CanvasTexture(ce); emit.colorSpace = THREE.SRGBColorSpace;
  return { map, emit };
}

/** outer wall of ring r: carved stone blocks, a frieze per tile and a tile colour band at the top lip */
function paintSide(L: SpireStageInfo, r: number, kind: Kind): { map: THREE.CanvasTexture; emit: THREE.CanvasTexture } {
  const Wd = 1536, Hd = 128, P = PAL[kind];
  const [c, g] = cv(Wd, Hd);
  const [ce, ge] = cv(Wd / 2, Hd / 2);
  ge.fillStyle = '#000'; ge.fillRect(0, 0, Wd / 2, Hd / 2);
  g.fillStyle = g.createPattern(noiseTile(kind), 'repeat')!; g.fillRect(0, 0, Wd, Hd);
  g.globalAlpha = 0.5; g.fillStyle = P.stone2; g.fillRect(0, 0, Wd, Hd); g.globalAlpha = 1;
  // blocks
  g.strokeStyle = 'rgba(0,0,0,0.45)'; g.lineWidth = 2;
  for (let row = 0; row < 3; row++) {
    const y0 = 30 + row * 33;
    g.beginPath(); g.moveTo(0, y0); g.lineTo(Wd, y0); g.stroke();
    for (let x = (row % 2) * 32; x < Wd; x += 64) { g.beginPath(); g.moveTo(x, y0); g.lineTo(x, y0 + 33); g.stroke(); }
  }
  // per tile frieze: u = theta / 2PI with theta = phi (cylinder u starts at +z, grows toward +x)
  const types = L.layout[r];
  const cell = Wd / 12;
  for (let t = 0; t < 12; t++) {
    let th = phiOf(t) % (Math.PI * 2); if (th < 0) th += Math.PI * 2;
    const cx = (th / (Math.PI * 2)) * Wd;
    const ty = types[t];
    const col = TYPE_HEX[ty] ?? P.trim;
    for (const dx of [-Wd, 0, Wd]) {
      const x = cx + dx;
      if (x < -cell || x > Wd + cell) continue;
      // seam between tiles
      g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillRect(x + cell / 2 - 2, 0, 4, Hd);
      // top band
      g.fillStyle = ty === ST.Plain ? P.trim : col; g.globalAlpha = ty === ST.Plain ? 0.35 : 0.9; g.fillRect(x - cell / 2 + 6, 4, cell - 12, 14); g.globalAlpha = 1;
      if (ty !== ST.Plain) { ge.fillStyle = col; ge.globalAlpha = ty === ST.Gate || ty === ST.Door ? 0.9 : 0.45; ge.fillRect((x - cell / 2 + 6) / 2, 2, (cell - 12) / 2, 7); ge.globalAlpha = 1; }
      // carved medallion
      g.fillStyle = 'rgba(0,0,0,0.25)'; g.beginPath(); g.arc(x, 66, 22, 0, Math.PI * 2); g.fill();
      g.strokeStyle = kind === 'frozen' ? 'rgba(255,255,255,0.7)' : 'rgba(255,235,190,0.35)'; g.lineWidth = 2; g.stroke();
      g.save(); g.translate(x, 68); glyph(g, ty === ST.Plain ? -1 : ty, 30, col, kind); g.restore();
      if (kind === 'volcanic') { ge.strokeStyle = '#ff5a14'; ge.lineWidth = 1.5; ge.beginPath(); ge.moveTo((x - 20) / 2, Hd / 2); ge.lineTo((x - 8) / 2, 40); ge.lineTo((x + 6) / 2, 50); ge.lineTo((x + 18) / 2, 30); ge.stroke(); }
    }
  }
  // bottom shadow
  const gr = g.createLinearGradient(0, Hd - 30, 0, Hd); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.55)');
  g.fillStyle = gr; g.fillRect(0, Hd - 30, Wd, 30);
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  const emit = new THREE.CanvasTexture(ce); emit.colorSpace = THREE.SRGBColorSpace;
  return { map, emit };
}

/* ---------------------------------------------------------------- merged decor (vertex colours) */
const TMPC = new THREE.Color();
function part(geo: THREE.BufferGeometry, m: THREE.Matrix4, color: string, out: THREE.BufferGeometry[], k = 1) {
  const g = geo.index ? geo : geo;
  g.applyMatrix4(m);
  if (g.getAttribute('uv')) g.deleteAttribute('uv');
  const n = g.getAttribute('position').count;
  const col = new Float32Array(n * 3);
  TMPC.set(color).multiplyScalar(k);
  for (let i = 0; i < n; i++) { col[i * 3] = TMPC.r; col[i * 3 + 1] = TMPC.g; col[i * 3 + 2] = TMPC.b; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.push(g.index ? g : g);
}
const M4 = () => new THREE.Matrix4();
/** frame at tile k (local ring space): x = tangent, y = up, z = outward */
function tileFrame(ph: number, rho: number, y: number) {
  const m = M4().makeRotationY(ph);
  m.setPosition(Math.sin(ph) * rho, y, Math.cos(ph) * rho);
  return m;
}
function ladderParts(out: THREE.BufferGeometry[], R: number, r: number, k: number, col: string) {
  const ph = phiOf(k);
  const rB = ri(R, r) + 0.48, rT = ri(R, r) + 0.07, y0 = yTop(r), y1 = yTop(r + 1) + 0.14;
  const len = Math.hypot(rB - rT, y1 - y0), tilt = Math.atan2(rB - rT, y1 - y0);
  const base = tileFrame(ph, (rB + rT) / 2, (y0 + y1) / 2).multiply(M4().makeRotationX(tilt));
  for (const sx of [-0.2, 0.2]) {
    const rail = new THREE.BoxGeometry(0.06, len, 0.07);
    part(rail, base.clone().multiply(M4().makeTranslation(sx, 0, 0)), col, out);
  }
  const rungs = Math.max(4, Math.round(len / 0.2));
  for (let i = 0; i < rungs; i++) {
    const y = -len / 2 + (i + 0.5) * (len / rungs);
    const rung = new THREE.CylinderGeometry(0.025, 0.025, 0.42, 6); rung.rotateZ(Math.PI / 2);
    part(rung, base.clone().multiply(M4().makeTranslation(0, y, 0)), col, out, 0.85);
  }
  // foot stones
  const step = new THREE.BoxGeometry(0.62, 0.06, 0.34);
  part(step, tileFrame(ph, rB + 0.08, y0 + 0.03), '#3a2e20', out);
}
function gateParts(out: THREE.BufferGeometry[], R: number, r: number, k: number, kind: Kind) {
  const ph = phiOf(k), rho = ro(R, r) - 0.14, y = yTop(r);
  const c = kind === 'frozen' ? '#e8f8ff' : PAL[kind].trim;
  for (const sx of [-0.33, 0.33]) {
    const post = new THREE.BoxGeometry(0.1, 0.5, 0.12);
    part(post, tileFrame(ph, rho, y + 0.25).multiply(M4().makeTranslation(sx, 0, 0)), c, out);
  }
  const lintel = new THREE.BoxGeometry(0.82, 0.1, 0.16);
  part(lintel, tileFrame(ph, rho, y + 0.52), c, out);
  const cap = new THREE.ConeGeometry(0.1, 0.18, 4);
  part(cap, tileFrame(ph, rho, y + 0.66), '#3FD0B4', out, 1.2);
}
function skullParts(out: THREE.BufferGeometry[], R: number, r: number, k: number) {
  const ph = phiOf(k), rho = ro(R, r) - 0.2, y = yTop(r);
  const f = tileFrame(ph, rho, y);
  const cr = new THREE.SphereGeometry(0.17, 12, 10); cr.scale(1, 0.95, 0.9);
  part(cr, f.clone().multiply(M4().makeTranslation(0, 0.26, 0)), '#efe6d2', out);
  const jaw = new THREE.BoxGeometry(0.2, 0.1, 0.16);
  part(jaw, f.clone().multiply(M4().makeTranslation(0, 0.12, 0.02)), '#e2d6be', out);
  for (const sx of [-0.065, 0.065]) { const eye = new THREE.SphereGeometry(0.05, 8, 6); part(eye, f.clone().multiply(M4().makeTranslation(sx, 0.27, 0.13)), '#2a0404', out); }
  for (const sx of [-0.3, 0.3]) { const sp = new THREE.ConeGeometry(0.05, 0.36, 6); part(sp, f.clone().multiply(M4().makeTranslation(sx, 0.18, 0)), '#5a1010', out); }
}
function snakeParts(out: THREE.BufferGeometry[], R: number, r: number, k: number) {
  const ph = phiOf(k), y = yTop(r);
  const pts: THREE.Vector3[] = [];
  for (let a = 0; a <= Math.PI * 4; a += 0.25) { const rr = 0.07 + a * 0.028; pts.push(new THREE.Vector3(Math.cos(a) * rr, 0.05 + a * 0.012, Math.sin(a) * rr)); }
  const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 48, 0.05, 6, false);
  part(tube, tileFrame(ph, rMid(R, r), y), '#58b83a', out);
  const head = new THREE.SphereGeometry(0.085, 10, 8); head.scale(1.4, 0.8, 1);
  const last = pts[pts.length - 1];
  part(head, tileFrame(ph, rMid(R, r), y).multiply(M4().makeTranslation(last.x + 0.05, last.y + 0.03, last.z)), '#7be05a', out);
}
function pitParts(out: THREE.BufferGeometry[], R: number, r: number, k: number) {
  const ph = phiOf(k), y = yTop(r);
  const rim = new THREE.TorusGeometry(0.34, 0.06, 6, 20); rim.rotateX(Math.PI / 2);
  part(rim, tileFrame(ph, rMid(R, r), y + 0.02), '#3a3028', out);
}
function relicParts(out: THREE.BufferGeometry[], R: number, r: number, k: number, kind: Kind) {
  const ph = phiOf(k), y = yTop(r);
  const ped = new THREE.CylinderGeometry(0.16, 0.22, 0.26, 8);
  part(ped, tileFrame(ph, rMid(R, r), y + 0.13), kind === 'frozen' ? '#cfefff' : '#6a5a40', out);
  const bowl = new THREE.CylinderGeometry(0.2, 0.12, 0.08, 10);
  part(bowl, tileFrame(ph, rMid(R, r), y + 0.3), PAL[kind].trim, out);
}
function iceParts(out: THREE.BufferGeometry[], R: number, r: number, k: number, rand: () => number) {
  const ph = phiOf(k), y = yTop(r);
  for (let i = 0; i < 3; i++) {
    const sh = new THREE.ConeGeometry(0.07 + rand() * 0.05, 0.3 + rand() * 0.3, 5);
    const m = tileFrame(ph, ro(R, r) - 0.12, y + 0.15).multiply(M4().makeTranslation((i - 1) * 0.28, 0, 0)).multiply(M4().makeRotationZ((rand() - 0.5) * 0.6));
    part(sh, m, '#bff0ff', out, 1.1);
  }
}
function vineParts(out: THREE.BufferGeometry[], R: number, r: number, k: number, rand: () => number) {
  const ph = phiOf(k) + (rand() - 0.5) * 0.3, rho = ro(R, r) + 0.03, y = yTop(r);
  const len = 0.4 + rand() * 0.55;
  const pts = [0, 0.33, 0.66, 1].map((u) => new THREE.Vector3((rand() - 0.5) * 0.12, -u * len, 0.02 + Math.sin(u * 3) * 0.03));
  const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 8, 0.025, 4, false);
  part(tube, tileFrame(ph, rho, y), '#3f7a2a', out);
  for (let i = 0; i < 3; i++) { const lf = new THREE.SphereGeometry(0.06, 5, 4); lf.scale(1.4, 0.6, 0.5); part(lf, tileFrame(ph, rho + 0.02, y - (0.2 + i * 0.22) * len), i % 2 ? '#5aa43a' : '#4c9030', out); }
}
function icicleParts(out: THREE.BufferGeometry[], R: number, r: number, k: number, rand: () => number) {
  const ph = phiOf(k), rho = ro(R, r) + 0.02, y = yTop(r);
  for (let i = 0; i < 3; i++) {
    const ic = new THREE.ConeGeometry(0.035, 0.16 + rand() * 0.22, 5); ic.rotateX(Math.PI);
    part(ic, tileFrame(ph + (i - 1) * 0.09, rho, y - 0.12), '#e4f8ff', out, 1.1);
  }
}
function torchParts(out: THREE.BufferGeometry[], R: number, r: number, k: number, kind: Kind) {
  const ph = phiOf(k) + TILE / 2, rho = ro(R, r) + 0.06, y = yTop(r) - 0.32;
  const arm = new THREE.BoxGeometry(0.06, 0.06, 0.2);
  part(arm, tileFrame(ph, rho + 0.08, y), '#2a2018', out);
  const cup = new THREE.CylinderGeometry(0.09, 0.05, 0.12, 8);
  part(cup, tileFrame(ph, rho + 0.18, y + 0.06), kind === 'frozen' ? '#9ad8ff' : PAL[kind].trim, out);
}
/** the summit chamber on the top ring: a tall drum ringed with columns, a cornice, a stepped drum, a high dome with an
 * open lantern and a gold crown spire, a glowing door arch facing the door tile */
function chamberParts(out: THREE.BufferGeometry[], R: number, door: number, kind: Kind) {
  const y = yTop(R - 1), P = PAL[kind], D = CH_DRUM;
  const wall = kind === 'frozen' ? '#d6f0fb' : kind === 'volcanic' ? '#3a2c28' : '#a29c7e';
  const domeCol = kind === 'frozen' ? '#bfeaff' : P.trim;
  const drum = new THREE.CylinderGeometry(CH_R - 0.08, CH_R, D, 32, 1);
  part(drum, M4().makeTranslation(0, y + D / 2, 0), wall, out);
  // base plinth and a carved band half way up the drum
  part(new THREE.CylinderGeometry(CH_R + 0.08, CH_R + 0.14, 0.16, 32), M4().makeTranslation(0, y + 0.08, 0), P.dark, out, 1.4);
  part(new THREE.CylinderGeometry(CH_R - 0.02, CH_R - 0.02, 0.08, 32), M4().makeTranslation(0, y + D * 0.62, 0), P.trim, out, 0.85);
  for (let i = 0; i < 12; i++) {
    const ph = (i / 12) * Math.PI * 2 + 0.26;
    const col = new THREE.CylinderGeometry(0.07, 0.085, D + 0.05, 8);
    part(col, M4().makeTranslation(Math.sin(ph) * (CH_R + 0.03), y + D / 2 + 0.02, Math.cos(ph) * (CH_R + 0.03)), P.trim, out, kind === 'jungle' ? 0.8 : 1);
  }
  const ring1 = new THREE.CylinderGeometry(CH_R + 0.12, CH_R + 0.12, 0.12, 32); part(ring1, M4().makeTranslation(0, y + D + 0.06, 0), P.trim, out);
  const st1 = new THREE.CylinderGeometry(CH_R * 0.84, CH_R * 0.96, 0.34, 28); part(st1, M4().makeTranslation(0, y + D + 0.29, 0), wall, out);
  const st2 = new THREE.CylinderGeometry(CH_R * 0.86, CH_R * 0.86, 0.07, 28); part(st2, M4().makeTranslation(0, y + D + 0.47, 0), P.trim, out, 0.9);
  const dome = new THREE.SphereGeometry(CH_R * 0.8, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2); dome.scale(1, 1.3, 1);
  part(dome, M4().makeTranslation(0, y + D + 0.5, 0), domeCol, out, 0.95);
  // dome ribs
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k <= 8; k++) { const u = (k / 8) * (Math.PI / 2) * 0.86; pts.push(new THREE.Vector3(Math.sin(a) * Math.cos(u) * CH_R * 0.81, y + D + 0.5 + Math.sin(u) * CH_R * 0.8 * 1.3, Math.cos(a) * Math.cos(u) * CH_R * 0.81)); }
    part(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 10, 0.035, 4, false), M4(), P.trim, out, 0.75);
  }
  const top = y + D + 0.5 + CH_R * 0.8 * 1.3;
  // open lantern on the crown
  part(new THREE.CylinderGeometry(0.3, 0.34, 0.08, 16), M4().makeTranslation(0, top - 0.04, 0), P.trim, out);
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; part(new THREE.CylinderGeometry(0.03, 0.03, 0.42, 6), M4().makeTranslation(Math.sin(a) * 0.24, top + 0.21, Math.cos(a) * 0.24), P.trim, out); }
  part(new THREE.CylinderGeometry(0.34, 0.3, 0.08, 16), M4().makeTranslation(0, top + 0.44, 0), P.trim, out);
  part(new THREE.SphereGeometry(0.12, 12, 8), M4().makeTranslation(0, top + 0.2, 0), '#ffe08a', out, 1.5);
  const spire = new THREE.ConeGeometry(0.2, 1.05, 8); part(spire, M4().makeTranslation(0, top + 0.98, 0), '#ffe08a', out, 1.2);
  // door arch facing the door tile
  const ph = phiOf(door);
  const f = tileFrame(ph, CH_R + 0.02, y);
  for (const sx of [-0.42, 0.42]) part(new THREE.BoxGeometry(0.16, 1.36, 0.18), f.clone().multiply(M4().makeTranslation(sx, 0.68, 0)), '#ffd36a', out, 1.1);
  part(new THREE.BoxGeometry(1.06, 0.18, 0.22), f.clone().multiply(M4().makeTranslation(0, 1.44, 0)), '#ffd36a', out, 1.1);
  part(new THREE.ConeGeometry(0.24, 0.38, 4), f.clone().multiply(M4().makeTranslation(0, 1.72, 0)), '#ffd36a', out, 1.2);
  for (const sx of [-0.72, 0.72]) {
    part(new THREE.CylinderGeometry(0.1, 0.13, 0.5, 8), f.clone().multiply(M4().makeTranslation(sx, 0.25, 0.2)), P.dark, out);
    part(new THREE.CylinderGeometry(0.17, 0.08, 0.1, 10), f.clone().multiply(M4().makeTranslation(sx, 0.55, 0.2)), P.trim, out);
  }
}

/* ---------------------------------------------------------------- stage kit (shared by all boards of a stage) */
export interface RingKit { top: THREE.BufferGeometry; side: THREE.BufferGeometry; lip: THREE.BufferGeometry; topMat: THREE.MeshStandardMaterial; sideMat: THREE.MeshStandardMaterial; decor: THREE.BufferGeometry | null }
export interface Overlay { ring: number; k: number; m: THREE.Matrix4 }

export class StageKit {
  readonly R: number;
  readonly kind: Kind;
  readonly rings: RingKit[] = [];
  readonly decorMat: THREE.MeshStandardMaterial;
  readonly lipMat: THREE.MeshStandardMaterial;
  readonly found: THREE.BufferGeometry;
  readonly foundMat: THREE.MeshStandardMaterial;
  /** per ring local transforms of dynamic overlays */
  readonly relics: Overlay[] = [];
  readonly lavas: Overlay[] = [];
  readonly feet: (Overlay & { gate: number })[] = [];
  readonly doorFrame: THREE.Matrix4;
  /** canvas textures to upload ahead of the stage (no upload stall at the cut) */
  readonly textures: THREE.Texture[] = [];
  private disp: { dispose(): void }[] = [];
  constructor(readonly L: SpireStageInfo, low: boolean) {
    const R = L.rings, kind = L.kind;
    this.R = R; this.kind = kind;
    const P = PAL[kind];
    const rand = rngOf(L.index * 131 + R * 7 + 5);
    this.decorMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: kind === 'frozen' ? 0.25 : 0.6, metalness: kind === 'frozen' ? 0.15 : 0.35, envMapIntensity: 0.8 });
    this.lipMat = new THREE.MeshStandardMaterial({ color: P.trim, roughness: 0.32, metalness: 0.75, emissive: P.emitTrim });
    this.disp.push(this.decorMat, this.lipMat);
    for (let r = 0; r < R; r++) {
      const outer = ro(R, r), inner = ri(R, r);
      const S = low ? 768 : Math.min(1536, Math.max(768, Math.round(outer * 2 * 105 / 128) * 128));
      const tp = paintTop(L, r, kind, S);
      const sd = paintSide(L, r, kind);
      const top = new THREE.RingGeometry(inner, outer, 96, 1); top.rotateX(-Math.PI / 2); top.translate(0, yTop(r), 0);
      const y0 = r === 0 ? FOUND_H : yTop(r - 1);
      const side = new THREE.CylinderGeometry(outer, outer, yTop(r) - y0, 96, 1, true); side.translate(0, (y0 + yTop(r)) / 2, 0);
      const lip = new THREE.TorusGeometry(outer, 0.045, 6, 96); lip.rotateX(Math.PI / 2); lip.translate(0, yTop(r), 0);
      const topMat = new THREE.MeshStandardMaterial({ map: tp.map, emissiveMap: tp.emit, emissive: '#ffffff', emissiveIntensity: kind === 'volcanic' ? 1.6 : 0.9, roughness: kind === 'frozen' ? 0.3 : 0.82, metalness: kind === 'frozen' ? 0.12 : 0.05, envMapIntensity: kind === 'frozen' ? 1.2 : 0.5 });
      sd.map.wrapS = THREE.RepeatWrapping; sd.emit.wrapS = THREE.RepeatWrapping;
      const sideMat = new THREE.MeshStandardMaterial({ map: sd.map, emissiveMap: sd.emit, emissive: '#ffffff', emissiveIntensity: kind === 'volcanic' ? 1.8 : 0.8, roughness: kind === 'frozen' ? 0.28 : 0.85, metalness: kind === 'frozen' ? 0.1 : 0.04, envMapIntensity: kind === 'frozen' ? 1.1 : 0.45 });
      this.disp.push(tp.map, tp.emit, sd.map, sd.emit, top, side, lip, topMat, sideMat);
      this.textures.push(tp.map, tp.emit, sd.map, sd.emit);
      // decor
      const parts: THREE.BufferGeometry[] = [];
      const row = L.layout[r];
      for (let k = 0; k < 12; k++) {
        const ty = row[k];
        if (ty === ST.Ladder && r < R - 1) {
          ladderParts(parts, R, r, k, kind === 'frozen' ? '#d9c08a' : kind === 'volcanic' ? '#c89a4a' : '#9a6a36');
          this.feet.push({ ring: r, k, gate: -1, m: tileFrame(phiOf(k), ri(R, r) + 0.27, (yTop(r) + yTop(r + 1)) / 2 + 0.07).multiply(M4().makeRotationX(Math.atan2(0.41, H + 0.14))) });
        } else if (ty === ST.Gate) gateParts(parts, R, r, k, kind);
        else if (ty === ST.Skull) skullParts(parts, R, r, k);
        else if (ty === ST.Snake) snakeParts(parts, R, r, k);
        else if (ty === ST.Pit) pitParts(parts, R, r, k);
        else if (ty === ST.Relic) { relicParts(parts, R, r, k, kind); this.relics.push({ ring: r, k, m: tileFrame(phiOf(k), rMid(R, r), yTop(r) + 0.52) }); }
        else if (ty === ST.Ice) iceParts(parts, R, r, k, rand);
        else if (ty === ST.Lava) this.lavas.push({ ring: r, k, m: tileFrame(phiOf(k), rMid(R, r), yTop(r) + 0.012) });
        if (!low && kind === 'jungle' && rand() < 0.42) vineParts(parts, R, r, k, rand);
        if (!low && kind === 'frozen' && rand() < 0.5) icicleParts(parts, R, r, k, rand);
        if (k % 3 === 1 && kind !== 'frozen') torchParts(parts, R, r, k, kind);
      }
      if (r === R - 1) chamberParts(parts, R, L.door, kind);
      const decor = parts.length ? mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)), false) : null;
      parts.forEach((p) => p.dispose());
      if (decor) this.disp.push(decor);
      this.rings.push({ top, side, lip, topMat, sideMat, decor });
    }
    this.doorFrame = tileFrame(phiOf(L.door), CH_R + 0.05, yTop(R - 1) + 0.66);
    // foundation: stepped plinth under ring 0 (does not rotate)
    const fp: THREE.BufferGeometry[] = [];
    const B = baseR(R);
    const f1 = new THREE.CylinderGeometry(B, B + 0.35, FOUND_H * 0.55, 64); part(f1, M4().makeTranslation(0, FOUND_H * 0.275, 0), P.stone2, fp, 0.75);
    const f2 = new THREE.CylinderGeometry(ro(R, 0) + 0.3, B - 0.1, FOUND_H * 0.45, 64); part(f2, M4().makeTranslation(0, FOUND_H * 0.775, 0), P.stone, fp, 0.8);
    const f3 = new THREE.TorusGeometry(ro(R, 0) + 0.3, 0.05, 6, 64); f3.rotateX(Math.PI / 2); part(f3, M4().makeTranslation(0, FOUND_H, 0), P.trim, fp, 0.9);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.2;
      const post = new THREE.CylinderGeometry(0.14, 0.2, 0.9, 8); part(post, M4().makeTranslation(Math.sin(a) * (B + 0.05), 0.45, Math.cos(a) * (B + 0.05)), P.dark, fp);
      const bowl = new THREE.CylinderGeometry(0.26, 0.12, 0.14, 10); part(bowl, M4().makeTranslation(Math.sin(a) * (B + 0.05), 0.95, Math.cos(a) * (B + 0.05)), P.trim, fp);
    }
    this.found = mergeGeometries(fp.map((p) => (p.index ? p.toNonIndexed() : p)), false);
    fp.forEach((p) => p.dispose());
    this.foundMat = this.decorMat;
    this.disp.push(this.found);
  }
  /** torch flame anchors on the foundation (local spire space) */
  torchPoints(): THREE.Vector3[] {
    const B = baseR(this.R), out: THREE.Vector3[] = [];
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2 + 0.2; out.push(new THREE.Vector3(Math.sin(a) * (B + 0.05), 1.12, Math.cos(a) * (B + 0.05))); }
    return out;
  }
  /** ring mounted torch flames (local ring space), rotate with their ring */
  ringTorches(): { ring: number; p: THREE.Vector3 }[] {
    const out: { ring: number; p: THREE.Vector3 }[] = [];
    if (this.kind === 'frozen') return out;
    for (let r = 0; r < this.R; r++) for (let k = 0; k < 12; k++) if (k % 3 === 1) {
      const ph = phiOf(k) + TILE / 2, rho = ro(this.R, r) + 0.24, y = yTop(r) - 0.16;
      out.push({ ring: r, p: new THREE.Vector3(Math.sin(ph) * rho, y, Math.cos(ph) * rho) });
    }
    return out;
  }
  dispose() { this.disp.forEach((d) => d.dispose()); }
}

/* ---------------------------------------------------------------- one board's spire */
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
export interface SpireShared { gemGeo: THREE.BufferGeometry; gemMat: THREE.MeshStandardMaterial; holeGeo: THREE.BufferGeometry; holeMat: THREE.MeshBasicMaterial; glowGeo: THREE.BufferGeometry; glowMat: THREE.MeshBasicMaterial; lockGeo: THREE.BufferGeometry; lockMat: THREE.MeshBasicMaterial; doorGeo: THREE.BufferGeometry; doorMat: THREE.MeshBasicMaterial }
export function makeShared(): SpireShared {
  const gemGeo = new THREE.OctahedronGeometry(0.16, 0); gemGeo.scale(1, 1.35, 1);
  const gemMat = new THREE.MeshStandardMaterial({ color: '#ffd36a', emissive: '#ffb020', emissiveIntensity: 1.4, metalness: 0.6, roughness: 0.15 });
  const holeGeo = new THREE.CircleGeometry(0.45, 24); holeGeo.rotateX(-Math.PI / 2);
  const holeMat = new THREE.MeshBasicMaterial({ color: '#050202', transparent: true, opacity: 0.96, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  const glowGeo = new THREE.BoxGeometry(0.5, H + 0.5, 0.04);
  const glowMat = new THREE.MeshBasicMaterial({ color: '#ffd36a', transparent: true, opacity: 0.38, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const lockGeo = new THREE.TorusGeometry(1, 0.05, 6, 96); lockGeo.rotateX(Math.PI / 2);
  const lockMat = new THREE.MeshBasicMaterial({ color: '#c9a7ff', transparent: true, opacity: 0.9, toneMapped: false });
  const doorGeo = new THREE.PlaneGeometry(0.68, 1.25);
  const doorMat = new THREE.MeshBasicMaterial({ color: '#ffd98a', transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
  return { gemGeo, gemMat, holeGeo, holeMat, glowGeo, glowMat, lockGeo, lockMat, doorGeo, doorMat };
}
export function disposeShared(s: SpireShared) { for (const v of Object.values(s)) (v as { dispose(): void }).dispose(); }

export class SpireView {
  readonly root = new THREE.Group();
  readonly ringGroups: THREE.Group[] = [];
  private gems: THREE.InstancedMesh | null = null;
  private holes: THREE.InstancedMesh | null = null;
  private glows: THREE.InstancedMesh | null = null;
  private locks: THREE.InstancedMesh;
  private door: THREE.Mesh;
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private s = new THREE.Vector3(); private v = new THREE.Vector3();
  /** current ring angles (radians), eased */
  angle: number[] = [];
  constructor(readonly kit: StageKit, readonly board: number, sh: SpireShared) {
    const R = kit.R;
    this.root.add(new THREE.Mesh(kit.found, kit.foundMat));
    for (let r = 0; r < R; r++) {
      const g = new THREE.Group();
      const K = kit.rings[r];
      g.add(new THREE.Mesh(K.top, K.topMat), new THREE.Mesh(K.side, K.sideMat), new THREE.Mesh(K.lip, kit.lipMat));
      if (K.decor) g.add(new THREE.Mesh(K.decor, kit.decorMat));
      this.root.add(g);
      this.ringGroups.push(g);
      this.angle.push(0);
    }
    const mk = (geo: THREE.BufferGeometry, mat: THREE.Material, count: number, order = 0) => {
      const im = new THREE.InstancedMesh(geo, mat, Math.max(1, count));
      im.count = count; im.frustumCulled = false; im.renderOrder = order;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.root.add(im);
      return im;
    };
    if (kit.relics.length) this.gems = mk(sh.gemGeo, sh.gemMat, kit.relics.length);
    if (kit.lavas.length) this.holes = mk(sh.holeGeo, sh.holeMat, kit.lavas.length, 2);
    if (kit.feet.length) this.glows = mk(sh.glowGeo, sh.glowMat, kit.feet.length, 5);
    this.locks = mk(sh.lockGeo, sh.lockMat, R, 4);
    this.door = new THREE.Mesh(sh.doorGeo, sh.doorMat);
    this.door.renderOrder = 6;
    this.ringGroups[R - 1].add(this.door);
    this.door.matrixAutoUpdate = false;
    this.door.matrix.copy(kit.doorFrame).multiply(new THREE.Matrix4().makeTranslation(0, 0, 0.02));
  }

  /** ring angles from eased offsets; overlays from the spent masks, locks and ladder alignment */
  update(offD: number[], offI: number[], locked: boolean[], spent: number[], wall: number, doorGlow: number) {
    const kit = this.kit, R = kit.R;
    for (let r = 0; r < R; r++) {
      const a = -offD[r] * TILE;
      this.angle[r] = a;
      this.ringGroups[r].rotation.y = a;
      this.ringGroups[r].updateMatrix();
    }
    const at = (ring: number, local: THREE.Matrix4) => this.m.makeRotationY(this.angle[ring]).multiply(local);
    if (this.gems) {
      kit.relics.forEach((o, i) => {
        const on = ((spent[o.ring] >> o.k) & 1) === 0;
        if (!on) { this.gems!.setMatrixAt(i, ZERO); return; }
        at(o.ring, o.m).multiply(this.m2.makeRotationY(wall * 1.6 + i)).multiply(this.m3.makeTranslation(0, Math.sin(wall * 2 + i) * 0.05, 0));
        this.gems!.setMatrixAt(i, this.m);
      });
      this.gems.instanceMatrix.needsUpdate = true;
    }
    if (this.holes) {
      kit.lavas.forEach((o, i) => {
        const on = ((spent[o.ring] >> o.k) & 1) === 1;
        this.holes!.setMatrixAt(i, on ? at(o.ring, o.m) : ZERO);
      });
      this.holes.instanceMatrix.needsUpdate = true;
    }
    if (this.glows) {
      kit.feet.forEach((o, i) => {
        const r = o.ring;
        const a = (((o.k + offI[r]) % 12) + 12) % 12;
        const row = kit.L.layout[r + 1];
        let aligned = false;
        for (let g = 0; g < 12; g++) if (row[g] === ST.Gate && ((g + offI[r + 1]) % 12 + 12) % 12 === a) aligned = true;
        // only while both rings rest on whole slots
        const settled = Math.abs(offD[r] - Math.round(offD[r])) < 0.05 && Math.abs(offD[r + 1] - Math.round(offD[r + 1])) < 0.05;
        if (!aligned || !settled) { this.glows!.setMatrixAt(i, ZERO); return; }
        const pulse = 1 + 0.06 * Math.sin(wall * 5 + i);
        this.glows!.setMatrixAt(i, at(r, o.m).multiply(this.m2.makeScale(pulse, 1, 1)));
      });
      this.glows.instanceMatrix.needsUpdate = true;
    }
    for (let r = 0; r < R; r++) {
      if (!locked[r]) { this.locks.setMatrixAt(r, ZERO); continue; }
      const rad = ro(R, r) + 0.06;
      this.m.compose(this.v.set(0, yTop(r) - H * 0.45, 0), this.q.identity(), this.s.set(rad, 1 + 0.15 * Math.sin(wall * 6), rad));
      this.locks.setMatrixAt(r, this.m);
    }
    this.locks.instanceMatrix.needsUpdate = true;
    (this.door.material as THREE.MeshBasicMaterial).opacity = 0.55 + 0.3 * doorGlow;
  }
  private m2 = new THREE.Matrix4(); private m3 = new THREE.Matrix4();

  /** world position of a standing spot: ring r (R = summit roof), tile k (float), with the current ring angle */
  spot(ring: number, tile: number, out: THREE.Vector3, rad?: number) {
    const R = this.kit.R;
    if (ring >= R) {
      const a = (this.angle[R - 1] ?? 0) + phiOf(tile);
      return out.set(Math.sin(a) * 0.55, yTop(R - 1) + LEDGE_Y + 0.4, Math.cos(a) * 0.55).applyMatrix4(this.root.matrixWorld);
    }
    const a = (this.angle[ring] ?? 0) + phiOf(tile), rr = rad ?? rMid(R, ring);
    return out.set(Math.sin(a) * rr, yTop(ring), Math.cos(a) * rr).applyMatrix4(this.root.matrixWorld);
  }
}
