/**
 * Procedural top geometry — layered mechanical stack modelled after the ProxPlay product renders:
 *   0 driver   : performance tip + stepped housing (primary body, gunmetal rib cage, secondary collar)
 *   1 frame    : dark machined skeleton disc with cut-out windows (visible between the blades)
 *   2 attack   : separate sculpted blade sectors (raised spine, secondary trims / armour blocks, screws)
 *   3 core     : translucent ring + chamfered machined-steel hub with screws and inlays
 *   4 medallion: recessed emblem disc with a secondary-colour bezel
 * Unit scale: outer radius ≈ 0.5, total height ≈ 0.5. Parts sharing a material are merged into ONE geometry
 * (one draw call each) so ten tops stay cheap in battle. Geometry is cached per variant + detail level
 * (shared across instances, never disposed — bounded set of variants).
 */
import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BladeId, CoreId, TipId, WeightId } from '@vortrix/sim';

export type Detail = 'high' | 'battle';
const SEG = (d: Detail) => (d === 'high' ? 112 : 44);
const BEV = (d: Detail) => (d === 'high' ? 2 : 1);
const TAU = Math.PI * 2;

const geoCache = new Map<string, THREE.BufferGeometry>();
/** Worker hand-off (three/prepare.ts): read every cached geometry / seed the cache with pre-built ones. */
export function geometryCacheEntries() { return [...geoCache.entries()]; }
export function primeGeometry(key: string, g: THREE.BufferGeometry) { if (!geoCache.has(key)) geoCache.set(key, g); }
export function hasGeometry(key: string) { return geoCache.has(key); }
function cached(key: string, make: () => THREE.BufferGeometry) {
  let g = geoCache.get(key);
  if (!g) { g = make(); geoCache.set(key, g); }
  return g;
}

export function lathe(profile: [number, number][], segs = 72, phiStart = 0, phiLength = Math.PI * 2) {
  return new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segs, phiStart, phiLength);
}

/** Rounded-corner profile: inserts small fillet arcs at each interior vertex (radius f). */
function filleted(profile: [number, number][], f: number, steps = 3): [number, number][] {
  if (f <= 0 || profile.length < 3) return profile;
  const out: [number, number][] = [profile[0]];
  for (let i = 1; i < profile.length - 1; i++) {
    const [px, py] = profile[i - 1], [cx, cy] = profile[i], [nx, ny] = profile[i + 1];
    const l1 = Math.hypot(cx - px, cy - py), l2 = Math.hypot(nx - cx, ny - cy);
    const k = Math.min(f, l1 / 2.2, l2 / 2.2);
    const a: [number, number] = [cx + ((px - cx) / l1) * k, cy + ((py - cy) / l1) * k];
    const b: [number, number] = [cx + ((nx - cx) / l2) * k, cy + ((ny - cy) / l2) * k];
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      out.push([(1 - t) * (1 - t) * a[0] + 2 * (1 - t) * t * cx + t * t * b[0], (1 - t) * (1 - t) * a[1] + 2 * (1 - t) * t * cy + t * t * b[1]]);
    }
  }
  out.push(profile[profile.length - 1]);
  return out;
}

function smoothLathe(profile: [number, number][], d: Detail, f = 0.006, segs = SEG(d)) {
  return lathe(filleted(profile, f, d === 'high' ? 3 : 1), segs);
}

/** Extrude a shape (xy plane) upward (+y) by depth with a chamfer/bevel; uv = model xz (see materials radial maps). */
function extrude(shape: THREE.Shape, depth: number, d: Detail, bevel = 0.008, crease = Math.PI / 5, bevelSegs = BEV(d)) {
  const g = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel * 0.9, bevelSegments: bevelSegs, curveSegments: d === 'high' ? 12 : 5, steps: 1,
  });
  g.rotateX(-Math.PI / 2);
  // cheap: extrude's own normals for battle and for big contours (blade/frame: hundreds of outline samples make
  // flat normals indistinguishable, and toCreasedNormals on them cost ~150 ms of main thread)
  if (d === 'battle' || g.attributes.position.count > 6000) return g;
  const out = toCreasedNormals(g, crease);
  g.dispose();
  return out;
}

/** Merge (non-indexed, position/normal/uv only). */
function merge(parts: THREE.BufferGeometry[]) {
  const clean = parts.map((p) => {
    const g = p.index ? p.toNonIndexed() : p.clone();
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((g.attributes.position.count) * 2), 2));
    return g;
  });
  const m = mergeGeometries(clean, false)!;
  clean.forEach((g) => g.dispose());
  parts.forEach((g) => g.dispose());
  m.computeBoundingSphere();
  return m;
}

/** Copies of a part rotated about the y axis at the given angles (then merged). */
function around(make: () => THREE.BufferGeometry, angles: number[]) {
  return merge(angles.map((a) => { const g = make(); g.rotateY(a); return g; }));
}

const ring = (n: number, off = 0) => Array.from({ length: n }, (_, i) => off + (i / n) * TAU);

/** Layer heights (y of each layer), depends on weight distribution. */
export function layout(weight: WeightId) {
  const tipTop = 0.066;
  const housingTop = 0.32;
  const frameT = weight === 'centered' ? 0.098 : weight === 'rim' ? 0.078 : 0.088;
  const frameTop = housingTop + frameT;
  const bladeT = weight === 'rim' ? 0.086 : weight === 'centered' ? 0.07 : 0.078;
  const bladeTop = frameTop + bladeT;
  const spineTop = bladeTop + 0.026;
  const hubTop = bladeTop + 0.092;
  return {
    tipTop, housingTop, frameT, frameTop, bladeT, bladeTop, spineTop, hubTop,
    // legacy names used by FX / exploded view
    coreTop: frameTop, tierTop: spineTop, capTop: hubTop,
  };
}

/** Height of the blade band for externally placed SpinFX (procedural blade top ≈ 0.49; GLBs are normalised to ≤ 0.7 tall). */
export const SPIN_FX_Y = 0.49;

// ---------------------------------------------------------------- driver
export function tipGeometry(tip: TipId, d: Detail = 'high') {
  return cached(`tip:${tip}:${d}`, () => {
    let bottom: [number, number][];
    switch (tip) {
      case 'sharp': bottom = [[0, 0], [0.004, 0.002], [0.03, 0.05], [0.042, 0.064]]; break;
      case 'ball': {
        bottom = [];
        for (let i = 0; i <= 12; i++) {
          const a = -Math.PI / 2 + (i / 12) * (Math.PI / 2);
          bottom.push([Math.cos(a) * 0.056, 0.056 + Math.sin(a) * 0.056]);
        }
        bottom.push([0.05, 0.064]);
        break;
      }
      case 'rubber': bottom = [[0, 0], [0.09, 0], [0.1, 0.01], [0.1, 0.04], [0.08, 0.058], [0.06, 0.064]]; break;
      case 'hybrid': bottom = [[0, 0], [0.008, 0.005], [0.022, 0.016], [0.07, 0.016], [0.078, 0.024], [0.078, 0.046], [0.06, 0.064]]; break;
      case 'flat':
      default: bottom = [[0, 0], [0.108, 0], [0.12, 0.008], [0.12, 0.026], [0.1, 0.036], [0.07, 0.05], [0.06, 0.064]];
    }
    bottom.push([0, 0.066]);
    return lathe(bottom, d === 'high' ? 64 : 28);
  });
}

/** Housing outer profile (r, y) from the tip up to the frame, shaped per tip family. */
function housingProfile(tip: TipId): [number, number][] {
  // authored for a 0.06..0.24 housing of radius 0.26; remapped to the current layout
  const H = layout('balanced').housingTop;
  return housingProfileRaw(tip).map(([r, y]) => [r * 1.24, 0.064 + ((y - 0.06) * (H - 0.064)) / 0.18]);
}
function housingProfileRaw(tip: TipId): [number, number][] {
  switch (tip) {
    case 'sharp': // stepped cone (stamina)
      return [[0.04, 0.06], [0.06, 0.07], [0.07, 0.09], [0.1, 0.1], [0.11, 0.125], [0.15, 0.135], [0.16, 0.16], [0.2, 0.17], [0.21, 0.195], [0.25, 0.205], [0.26, 0.24]];
    case 'ball': // bowl
      return [[0.05, 0.06], [0.08, 0.075], [0.12, 0.1], [0.17, 0.135], [0.215, 0.175], [0.245, 0.21], [0.26, 0.24]];
    default: // bulb (attack / balance)
      return [[0.06, 0.062], [0.09, 0.07], [0.14, 0.09], [0.19, 0.12], [0.225, 0.155], [0.245, 0.195], [0.26, 0.24]];
  }
}

export function housingGeometry(tip: TipId, d: Detail = 'high') {
  return cached(`housing:${tip}:${d}`, () => {
    const p = housingProfile(tip);
    return smoothLathe([[0, p[0][1]], ...p, [0, p[p.length - 1][1]]], d, 0.006);
  });
}

/** Vertical gunmetal ribs over the housing (a machined cage), merged. */
export function housingRibGeometry(tip: TipId, d: Detail = 'high') {
  return cached(`ribs:${tip}:${d}`, () => {
    const top = layout('balanced').housingTop;
    const p = housingProfile(tip).filter(([, y]) => y >= 0.095 && y <= top - 0.012);
    const n = tip === 'sharp' ? 8 : 12;
    const make = () => {
      const s = new THREE.Shape();
      p.forEach(([r, y], i) => (i ? s.lineTo(r + 0.012, y) : s.moveTo(r + 0.012, y)));
      [...p].reverse().forEach(([r, y]) => s.lineTo(r - 0.012, y));
      s.closePath();
      const g = new THREE.ExtrudeGeometry(s, { depth: 0.024, bevelEnabled: d === 'high', bevelThickness: 0.003, bevelSize: 0.003, bevelSegments: 1, curveSegments: 4 });
      g.translate(0, 0, -0.012);
      const out = toCreasedNormals(g, Math.PI / 5);
      g.dispose();
      return out;
    };
    return around(make, ring(n, TAU / (n * 2)));
  });
}

/** Secondary-colour collar under the frame. */
export function collarGeometry(d: Detail = 'high') {
  return cached(`collar:${d}`, () =>
    smoothLathe([[0.29, 0.282], [0.334, 0.284], [0.342, 0.292], [0.342, 0.312], [0.334, 0.32], [0.29, 0.32]], d, 0.003));
}

// ---------------------------------------------------------------- frame (skeleton disc)
export function coreRadius(weight: WeightId) {
  return weight === 'rim' ? 0.47 : weight === 'centered' ? 0.43 : 0.455;
}

function circlePath(cx: number, cy: number, r: number, cw = true) {
  const p = new THREE.Path();
  p.absarc(cx, cy, r, 0, Math.PI * 2, cw);
  return p;
}

/** Annular sector hole (window) between r0..r1 spanning angle a0..a1 with rounded ends. */
function windowPath(r0: number, r1: number, a0: number, a1: number) {
  const p = new THREE.Path();
  const rc = (r1 - r0) / 2, rm = (r0 + r1) / 2;
  p.absarc(0, 0, r1, a0, a1, false);
  p.absarc(Math.cos(a1) * rm, Math.sin(a1) * rm, rc, a1, a1 + Math.PI, false);
  p.absarc(0, 0, r0, a1, a0, true);
  p.absarc(Math.cos(a0) * rm, Math.sin(a0) * rm, rc, a0 + Math.PI, a0 + Math.PI * 2, false);
  return p;
}

/** Angled (trapezoid) window with chamfered corners. */
function trapWindow(r0: number, r1: number, a: number, w0: number, w1: number) {
  const p = new THREE.Path();
  const pt = (r: number, da: number) => [Math.cos(a + da) * r, Math.sin(a + da) * r] as const;
  const c = 0.18;
  const P = [pt(r0, -w0 / 2), pt(r1, -w1 / 2), pt(r1, w1 / 2), pt(r0, w0 / 2)];
  for (let i = 0; i < 4; i++) {
    const [x0, y0] = P[i], [x1, y1] = P[(i + 1) % 4];
    const ax = x0 + (x1 - x0) * c, ay = y0 + (y1 - y0) * c, bx = x0 + (x1 - x0) * (1 - c), by = y0 + (y1 - y0) * (1 - c);
    i === 0 ? p.moveTo(ax, ay) : p.lineTo(ax, ay);
    p.lineTo(bx, by);
  }
  p.closePath();
  return p;
}

export function coreGeometry(core: CoreId, weight: WeightId, d: Detail = 'high') {
  return cached(`core:${core}:${weight}:${d}`, () => {
    const { housingTop: y0, frameT: t } = layout(weight);
    const R = coreRadius(weight);
    const s = new THREE.Shape();
    const N = d === 'high' ? 160 : 80;
    const outline = (f: (th: number) => number) => {
      for (let i = 0; i <= N; i++) { const th = (i / N) * TAU; const r = f(th); i === 0 ? s.moveTo(Math.cos(th) * r, Math.sin(th) * r) : s.lineTo(Math.cos(th) * r, Math.sin(th) * r); }
    };
    switch (core) {
      case 'flux': { // spoked wheel: outer rim + 10 large angled windows
        outline((th) => R - (Math.cos(th * 20) > 0.9 ? 0.01 : 0));
        for (let i = 0; i < 10; i++) s.holes.push(trapWindow(R * 0.52, R * 0.84, (i / 10) * TAU + 0.1, 0.32, 0.36));
        break;
      }
      case 'aegis': { // four-lobed shield with kidney slots
        outline((th) => R * (0.88 + 0.12 * Math.pow(Math.abs(Math.cos(th * 2)), 0.6)));
        for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU + 0.08; s.holes.push(windowPath(R * 0.56, R * 0.76, a, a + 0.48)); }
        break;
      }
      case 'nova': { // twelve-window turbine skeleton
        outline((th) => R - (Math.cos(th * 12) > 0.8 ? 0.012 : 0));
        for (let i = 0; i < 12; i++) s.holes.push(trapWindow(R * 0.55, R * 0.86, (i / 12) * TAU + 0.12, 0.26, 0.26));
        break;
      }
      case 'titan':
      default: { // heavy disc with eight oval weight pockets and notched rim
        outline((th) => R - (Math.cos(th * 16) > 0.86 ? 0.012 : 0));
        for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU + 0.2; s.holes.push(windowPath(R * 0.6, R * 0.8, a, a + 0.36)); }
      }
    }
    s.holes.push(circlePath(0, 0, 0.12));
    const bev = 0.008;
    const g = extrude(s, t - bev * 2, d, bev, Math.PI / 4);
    g.translate(0, y0 + bev, 0);
    return g;
  });
}

/** Dark vent slots set into the frame's outer wall ("|||" groups), merged. */
export function frameVentGeometry(weight: WeightId, groups: number, d: Detail = 'high') {
  return cached(`vents:${weight}:${groups}:${d}`, () => {
    const { housingTop, frameT } = layout(weight);
    const R = coreRadius(weight);
    const parts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < groups; i++) {
      const a = ((i + 0.5) / groups) * TAU;
      for (let j = -1; j <= 1; j++) {
        const g = new THREE.BoxGeometry(0.012, frameT * 0.46, 0.008);
        g.translate(R - 0.0025, housingTop + frameT * 0.5, 0);
        g.rotateY(a + j * 0.03);
        parts.push(g);
      }
    }
    return merge(parts);
  });
}

export const BOLT_COUNT: Record<CoreId, number> = { titan: 8, flux: 6, aegis: 6, nova: 5 };

// ---------------------------------------------------------------- attack ring
type Polar = [number, number]; // [theta, r]

/** Outer contour r(θ) for each blade family. */
function contourFn(blade: BladeId): (th: number) => number {
  switch (blade) {
    case 'razor': return (th) => { // 4 swept blades with a serrated edge and sharp trailing drop
      const p = ((th * 4) / TAU) % 1;
      if (p < 0.8) return 0.37 + 0.135 * Math.pow(p / 0.8, 1.7) - (p > 0.35 ? 0.007 * Math.abs(Math.sin(p * 60)) : 0);
      return 0.505 - ((p - 0.8) / 0.2) * 0.135;
    };
    case 'bastion': return (th) => { // octagon armour
      const k = 8, local = ((th % (TAU / k)) + TAU / k) % (TAU / k) - TAU / (2 * k);
      return Math.min(0.5, 0.468 / Math.cos(local));
    };
    case 'halo': return (th) => 0.49 + 0.004 * Math.sin(th * 24);
    case 'tempest': return (th) => { // 12 hooked vanes
      const p = ((th * 12) / TAU) % 1;
      if (p < 0.62) return 0.39 + 0.11 * Math.pow(p / 0.62, 1.4);
      if (p < 0.7) return 0.5;
      return 0.5 - ((p - 0.7) / 0.3) * 0.11;
    };
    case 'crown': return (th) => { // 6 peaks
      const p = ((th * 6) / TAU) % 1;
      return 0.43 + 0.07 * Math.pow(1 - Math.abs(p - 0.5) * 2, 2.2);
    };
    case 'fang': return (th) => { // 3 big scythe hooks
      const p = ((th * 3) / TAU) % 1;
      if (p < 0.62) return 0.36 + 0.15 * Math.pow(p / 0.62, 1.8);
      if (p < 0.7) return 0.51 - ((p - 0.62) / 0.08) * 0.05;
      return 0.36 + Math.sin(((p - 0.7) / 0.3) * Math.PI) * 0.01;
    };
  }
}

/** Blade sectors: count, gap fraction of each sector, root radius, trim style. */
export const BLADE_SPEC: Record<BladeId, { k: number; gap: number; root: number; centre: number; trim: 'edge' | 'block' | 'none' }> = {
  // centre = middle of the solid blade as a fraction of its period (the gap sits on the contour's trailing drop)
  tempest: { k: 12, gap: 0.3, root: 0.31, centre: 0.35, trim: 'edge' },
  razor: { k: 4, gap: 0.16, root: 0.31, centre: 0.42, trim: 'edge' },
  fang: { k: 3, gap: 0.28, root: 0.3, centre: 0.36, trim: 'edge' },
  bastion: { k: 8, gap: 0.05, root: 0.33, centre: 0, trim: 'block' },
  crown: { k: 6, gap: 0.12, root: 0.32, centre: 0.5, trim: 'block' },
  halo: { k: 6, gap: 0, root: 0.3, centre: 0.5, trim: 'none' },
};

/** Solid blade sectors [a0, a1] (shape-space angles). */
function sectors(blade: BladeId) {
  const { k, gap, centre } = BLADE_SPEC[blade];
  const w = TAU / k;
  return Array.from({ length: k }, (_, i) => {
    const c = (i + centre) * w;
    return { a0: c - (w * (1 - gap)) / 2, a1: c + (w * (1 - gap)) / 2, c };
  });
}

function sectorShape(f: (th: number) => number, a0: number, a1: number, rIn: (th: number) => number, steps: number, inset = 0) {
  const s = new THREE.Shape();
  for (let i = 0; i <= steps; i++) {
    const th = a0 + ((a1 - a0) * i) / steps;
    const r = Math.max(f(th) - inset, rIn(th) + 0.012);
    i ? s.lineTo(Math.cos(th) * r, Math.sin(th) * r) : s.moveTo(Math.cos(th) * r, Math.sin(th) * r);
  }
  for (let i = steps; i >= 0; i--) {
    const th = a0 + ((a1 - a0) * i) / steps;
    const r = rIn(th);
    s.lineTo(Math.cos(th) * r, Math.sin(th) * r);
  }
  s.closePath();
  return s;
}

/** Contact points: angle + outer radius where the blade strikes. */
export function bladePeaks(blade: BladeId): { a: number; r: number }[] {
  const f = contourFn(blade);
  return sectors(blade).map(({ a0, a1 }) => {
    let best = a0, br = 0;
    for (let i = 0; i <= 40; i++) { const th = a0 + ((a1 - a0) * i) / 40; const r = f(th); if (r > br) { br = r; best = th; } }
    return { a: best, r: br };
  });
}

/** Main attack ring: blade sectors joined by an inner root band (one solid). */
export function bladeGeometry(blade: BladeId, weight: WeightId, d: Detail = 'high') {
  return cached(`blade:${blade}:${weight}:${d}`, () => {
    const { frameTop, bladeT } = layout(weight);
    const f = contourFn(blade);
    const { root } = BLADE_SPEC[blade];
    const secs = sectors(blade);
    const s = new THREE.Shape();
    const N = d === 'high' ? 420 : 220;
    const inGap = (th: number) => {
      const t = ((th % TAU) + TAU) % TAU;
      for (const { a0, a1 } of secs) {
        for (const off of [-TAU, 0, TAU]) if (t >= a0 + off && t <= a1 + off) return false;
      }
      return true;
    };
    for (let i = 0; i < N; i++) {
      const th = (i / N) * TAU;
      const r = inGap(th) ? root : f(th);
      i ? s.lineTo(Math.cos(th) * r, Math.sin(th) * r) : s.moveTo(Math.cos(th) * r, Math.sin(th) * r);
    }
    s.closePath();
    s.holes.push(circlePath(0, 0, 0.2));
    if (blade === 'halo') { // crescent swoosh slots through the disc
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * TAU + 0.3;
        const h = new THREE.Path();
        const steps = 20;
        for (let j = 0; j <= steps; j++) { const u = j / steps; const th = a + u * 1.2; const r = 0.4 + 0.04 * u; j ? h.lineTo(Math.cos(th) * r, Math.sin(th) * r) : h.moveTo(Math.cos(th) * r, Math.sin(th) * r); }
        for (let j = steps; j >= 0; j--) { const u = j / steps; const th = a + u * 1.2; const r = 0.4 + 0.04 * u + 0.022 * Math.sin(u * Math.PI); h.lineTo(Math.cos(th) * r, Math.sin(th) * r); }
        h.closePath();
        s.holes.push(h);
      }
    }
    const bev = 0.007;
    const g = extrude(s, bladeT - bev * 2, d, bev, Math.PI / 4.5);
    g.translate(0, frameTop + bev, 0);
    return g;
  });
}

/** Raised sculpted spine on each blade (same material), giving the two-level machined look. */
export function spineGeometry(blade: BladeId, weight: WeightId, d: Detail = 'high') {
  return cached(`spine:${blade}:${weight}:${d}`, () => {
    const { bladeTop, spineTop } = layout(weight);
    const f = contourFn(blade);
    const { root } = BLADE_SPEC[blade];
    const steps = d === 'high' ? 28 : 10;
    const parts = sectors(blade).map(({ a0, a1 }) => {
      const span = a1 - a0;
      const b0 = a0 + span * 0.12, b1 = a1 - span * 0.18;
      const s = sectorShape(f, b0, b1, () => root + 0.03, steps, 0.05);
      const bev = 0.006;
      const g = extrude(s, spineTop - bladeTop - bev, d, bev, Math.PI / 4.5);
      g.translate(0, bladeTop - 0.002, 0);
      return g;
    });
    if (blade === 'halo') { // halo: one continuous raised inner rim instead of per-blade spines
      parts.forEach((p) => p.dispose());
      return smoothLathe([[0.3, bladeTop - 0.002], [0.37, bladeTop - 0.002], [0.37, spineTop - 0.006], [0.362, spineTop], [0.3, spineTop]], d, 0.004);
    }
    return merge(parts);
  });
}

/** Secondary-colour trims: an edge strip on the leading part of each blade, or armour blocks on the peaks. */
export function trimGeometry(blade: BladeId, weight: WeightId, d: Detail = 'high') {
  return cached(`trim:${blade}:${weight}:${d}`, () => {
    const { bladeTop, spineTop } = layout(weight);
    const f = contourFn(blade);
    const spec = BLADE_SPEC[blade];
    const steps = d === 'high' ? 24 : 8;
    if (spec.trim === 'none') { // halo: thin secondary inlay ring on the outer band
      return smoothLathe([[0.43, bladeTop - 0.001], [0.46, bladeTop - 0.001], [0.46, bladeTop + 0.004], [0.43, bladeTop + 0.004]], d, 0.002);
    }
    const parts = bladePeaks(blade).map(({ a }, i) => {
      const { a0, a1 } = sectors(blade)[i];
      const span = a1 - a0;
      if (spec.trim === 'block') {
        // armour block: chunky chamfered pad straddling the peak
        const b0 = a - span * 0.2, b1 = a + span * 0.2;
        const s = sectorShape((th) => f(th) + 0.006, b0, b1, () => 0.39, steps);
        const bev = 0.012;
        const g = extrude(s, spineTop - bladeTop + 0.012 - bev, d, bev, Math.PI / 4, d === 'high' ? 1 : 1);
        g.translate(0, bladeTop - 0.004, 0);
        return g;
      }
      // edge strip: the outermost band toward the peak (leading edge), slightly proud of the blade
      const b0 = Math.max(a0, a - span * 0.5), b1 = Math.min(a1, a + span * 0.04);
      const s = sectorShape(f, b0, b1, (th) => f(th) - 0.034, steps, -0.004);
      const bev = 0.004;
      const g = extrude(s, 0.016, d, bev, Math.PI / 4);
      g.translate(0, bladeTop - 0.008, 0);
      return g;
    });
    return merge(parts);
  });
}

/** Hex-socket screw head (chrome), centred on the origin, sitting on y = 0. */
function screwPart(d: Detail, r = 0.016) {
  const g = new THREE.CylinderGeometry(r * 0.92, r, r * 0.55, d === 'high' ? 14 : 7);
  g.translate(0, r * 0.275, 0);
  return g;
}

/** Screws on the blades (one per blade), merged. */
export function bladeScrewGeometry(blade: BladeId, weight: WeightId, d: Detail = 'high') {
  return cached(`bscrew:${blade}:${weight}:${d}`, () => {
    const { spineTop } = layout(weight);
    const f = contourFn(blade);
    const { root } = BLADE_SPEC[blade];
    const parts = sectors(blade).map(({ a0, a1 }) => {
      const a = a0 + (a1 - a0) * 0.42;
      const r = (root + 0.03 + f(a) - 0.05) / 2;
      const g = screwPart(d, blade === 'tempest' ? 0.012 : 0.016);
      g.translate(Math.cos(a) * r, spineTop - 0.002, -Math.sin(a) * r);
      return g;
    });
    return merge(parts);
  });
}

// ---------------------------------------------------------------- core (hub)
export const HUB_SIDES: Record<CoreId, number> = { titan: 8, flux: 10, aegis: 6, nova: 5 };

/** Glossy translucent ring between the attack ring and the hub. */
export function polyRingGeometry(weight: WeightId, d: Detail = 'high') {
  return cached(`poly:${weight}:${d}`, () => {
    const { bladeTop } = layout(weight);
    return smoothLathe([[0.2, bladeTop - 0.03], [0.3, bladeTop - 0.03], [0.305, bladeTop + 0.006], [0.27, bladeTop + 0.03], [0.2, bladeTop + 0.03]], d, 0.008);
  });
}

function hubShape(core: CoreId, R: number) {
  const n = HUB_SIDES[core];
  const s = new THREE.Shape();
  const cut = 0.2; // corner chamfer fraction
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * TAU + Math.PI / 2, a1 = ((i + 1) / n) * TAU + Math.PI / 2;
    const p0 = [Math.cos(a0) * R, Math.sin(a0) * R], p1 = [Math.cos(a1) * R, Math.sin(a1) * R];
    const ax = p0[0] + (p1[0] - p0[0]) * cut, ay = p0[1] + (p1[1] - p0[1]) * cut;
    const bx = p0[0] + (p1[0] - p0[0]) * (1 - cut), by = p0[1] + (p1[1] - p0[1]) * (1 - cut);
    i ? s.lineTo(ax, ay) : s.moveTo(ax, ay);
    s.lineTo(bx, by);
  }
  s.closePath();
  return s;
}

/** Hub base step (wide polygon, livery colour) under the steel crown. */
export function hubBaseGeometry(core: CoreId, weight: WeightId, d: Detail = 'high') {
  return cached(`hubbase:${core}:${weight}:${d}`, () => {
    const { bladeTop } = layout(weight);
    const base = hubShape(core, 0.275);
    base.holes.push(circlePath(0, 0, 0.1));
    const g = extrude(base, 0.03, d, 0.01, Math.PI / 5, 1);
    g.translate(0, bladeTop - 0.004, 0);
    return g;
  });
}

/** Chamfered machined-steel hub crown. */
export function hubGeometry(core: CoreId, weight: WeightId, d: Detail = 'high') {
  return cached(`hub:${core}:${weight}:${d}`, () => {
    const { bladeTop, hubTop } = layout(weight);
    const crown = hubShape(core, 0.218);
    const g = extrude(crown, hubTop - bladeTop - 0.046, d, 0.018, Math.PI / 5, 1);
    g.translate(0, bladeTop + 0.012, 0);
    return g;
  });
}

/** Secondary-colour inlay pads on the hub base step (one per hub face, alternating). */
export function hubInlayGeometry(core: CoreId, weight: WeightId, d: Detail = 'high') {
  return cached(`inlay:${core}:${weight}:${d}`, () => {
    const { bladeTop } = layout(weight);
    const n = HUB_SIDES[core];
    const parts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < n; i += 1) {
      if (n > 6 && i % 2) continue;
      const a = ((i + 0.5) / n) * TAU + Math.PI / 2;
      const s = new THREE.Shape();
      const w0 = 0.04, w1 = 0.028, r0 = 0.222, r1 = 0.258;
      s.moveTo(r0, -w0 / 2); s.lineTo(r1, -w1 / 2); s.lineTo(r1, w1 / 2); s.lineTo(r0, w0 / 2); s.closePath();
      const g = extrude(s, 0.006, d, 0.003, Math.PI / 4, 1);
      g.rotateY(a);
      g.translate(0, bladeTop + 0.024, 0);
      parts.push(g);
    }
    return merge(parts);
  });
}

/** Screws on the hub crown around the medallion. */
export function hubScrewGeometry(core: CoreId, weight: WeightId, d: Detail = 'high') {
  return cached(`hscrew:${core}:${weight}:${d}`, () => {
    const { hubTop } = layout(weight);
    const n = Math.min(6, HUB_SIDES[core] > 6 ? HUB_SIDES[core] / 2 : HUB_SIDES[core]);
    return merge(ring(n, Math.PI / n).map((a) => {
      const g = screwPart(d, 0.014);
      g.translate(Math.cos(a) * 0.165, hubTop - 0.012, -Math.sin(a) * 0.165);
      return g;
    }));
  });
}

// ---------------------------------------------------------------- medallion
export const EMBLEM_R = 0.122;

/** Steel medallion cup (recess wall) the emblem sits in. */
export function medallionGeometry(weight: WeightId, d: Detail = 'high') {
  return cached(`medal:${weight}:${d}`, () => {
    const { hubTop: c } = layout(weight);
    return smoothLathe([[EMBLEM_R - 0.002, c - 0.004], [EMBLEM_R + 0.002, c + 0.004], [EMBLEM_R + 0.016, c + 0.004], [EMBLEM_R + 0.024, c - 0.006]], d, 0.002);
  });
}

export function emblemGeometry(weight: WeightId, d: Detail = 'high') {
  return cached(`emblem:${weight}:${d}`, () => {
    const { hubTop: c } = layout(weight);
    const g = new THREE.CircleGeometry(EMBLEM_R + 0.001, d === 'high' ? 72 : 32);
    g.rotateX(-Math.PI / 2);
    g.translate(0, c + 0.001, 0);
    return g;
  });
}

/** Secondary-colour bezel ring around the medallion. */
export function bezelGeometry(weight: WeightId, d: Detail = 'high') {
  return cached(`bezel:${weight}:${d}`, () => {
    const { hubTop: c } = layout(weight);
    const g = new THREE.TorusGeometry(EMBLEM_R + 0.009, 0.0055, d === 'high' ? 10 : 5, SEG(d));
    g.rotateX(-Math.PI / 2);
    g.translate(0, c + 0.005, 0);
    return g;
  });
}

/** Halo bearing ring (chrome) around the outside of the halo blade. */
export function haloRingGeometry(weight: WeightId, d: Detail = 'high') {
  return cached(`halo:${weight}:${d}`, () => {
    const { frameTop, bladeTop } = layout(weight);
    const g = new THREE.TorusGeometry(0.492, (bladeTop - frameTop) * 0.26, d === 'high' ? 14 : 6, SEG(d));
    g.rotateX(-Math.PI / 2);
    g.translate(0, frameTop + (bladeTop - frameTop) * 0.3, 0);
    return g;
  });
}

/** For detail textures: the blade sectors (angles in shape space = −world angle about y). */
export function bladeSectorsForTexture(blade: BladeId) {
  return { sectors: sectors(blade), f: contourFn(blade), root: BLADE_SPEC[blade].root };
}
export type { Polar };
