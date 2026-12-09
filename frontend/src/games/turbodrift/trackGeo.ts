/**
 * Turbo Drift circuit geometry, built from the SAME spline the server simulates on (getTurboTrack + turboTrackPose),
 * so karts sit exactly on the road. Pure three.js, cached per track id.
 *   road     ribbon with UV (u across, v along every 12 m) for the procedural road texture
 *   kerbs    raised two tone strips on both edges through corners (vertex colours)
 *   walls    barrier ribbons + a thin neon strip on top (vertex colours = edge colour per side)
 *   skirt    embankment / platform sides down to the ground (or into space on the orbital ring)
 */
import * as THREE from 'three';
import { TURBO_HALF_WIDTH as HW, TURBO_LANE_W, getTurboTrack, turboTrackPose, type TurboTrack } from '@vortrix/sim';
import type { VenueLook } from './look';

export const ROAD_TILE = 12;
const P = { x: 0, y: 0, z: 0, h: 0, bank: 0 };

function ribbon(t: TurboTrack, step: number, cols: { d: number; dy?: number; ground?: number }[], uv?: (i: number, c: number) => [number, number], color?: (s: number, c: number) => THREE.Color | null) {
  const L = t.length;
  const n = Math.ceil(L / step);
  const pos: number[] = [], uvs: number[] = [], colors: number[] = [], idx: number[] = [];
  const C = cols.length;
  for (let i = 0; i <= n; i++) {
    const s = Math.min(L, i * step);
    for (let c = 0; c < C; c++) {
      turboTrackPose(t, s, cols[c].d, P);
      const y = cols[c].ground !== undefined ? cols[c].ground! : P.y + (cols[c].dy ?? 0);
      pos.push(P.x, y, P.z);
      if (uv) uvs.push(...uv(i, c));
      if (color) { const k = color(s, c); colors.push(k ? k.r : 1, k ? k.g : 1, k ? k.b : 1); }
    }
  }
  for (let i = 0; i < n; i++) for (let c = 0; c < C - 1; c++) {
    const a = i * C + c, b = a + 1, d = a + C, e = d + 1;
    idx.push(a, b, d, b, e, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  if (color) g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

export interface TrackGeo {
  track: TurboTrack;
  road: THREE.BufferGeometry;
  kerbs: THREE.BufferGeometry;
  walls: THREE.BufferGeometry;
  wallGlow: THREE.BufferGeometry;
  skirt: THREE.BufferGeometry | null;
  /** gantry frames along straights: track distance of each */
  gantries: number[];
  /** trackside camera posts (world positions) for the broadcast camera */
  posts: { s: number; x: number; y: number; z: number }[];
  /** grandstand stretch along the main straight: centre pose (world) + length */
  stands: { s: number; x: number; y: number; z: number; h: number; length: number };
}

const cache = new Map<string, TrackGeo>();

export function trackGeo(venue: string | undefined, look: VenueLook): TrackGeo {
  const key = `${venue}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const t = getTurboTrack(venue);
  const L = t.length;
  const step = 1.5;
  const road = ribbon(t, step, [{ d: -HW }, { d: -HW * 0.5 }, { d: 0 }, { d: HW * 0.5 }, { d: HW }], (i, c) => [c / 4, (i * step) / ROAD_TILE]);
  // kerbs: where the corner is sharp, on both edges
  const kA = new THREE.Color(look.kerbA), kB = new THREE.Color(look.kerbB), dark = new THREE.Color(look.ground);
  const kerbOn = (s: number) => Math.abs(t.k[Math.floor(((s % L) + L) % L)]) > 1 / 70;
  const kerbCol = (s: number) => (kerbOn(s) ? (Math.floor(s / 2.5) % 2 ? kA : kB) : dark);
  const kL = ribbon(t, 1.25, [{ d: -HW - 1.1, dy: 0.02 }, { d: -HW, dy: 0.06 }], undefined, (s) => kerbCol(s));
  const kR = ribbon(t, 1.25, [{ d: HW, dy: 0.06 }, { d: HW + 1.1, dy: 0.02 }], undefined, (s) => kerbCol(s));
  const kerbs = merge([kL, kR]);
  // barriers (low walls) + neon strip on top
  const W = HW + 3.2;
  const wallC = new THREE.Color(look.id === 'canyon' ? '#8a8a90' : '#20202a');
  const wL = ribbon(t, 3, [{ d: -W, dy: 0 }, { d: -W, dy: 0.95 }, { d: -W - 0.35, dy: 0.95 }], undefined, () => wallC);
  const wR = ribbon(t, 3, [{ d: W + 0.35, dy: 0.95 }, { d: W, dy: 0.95 }, { d: W, dy: 0 }], undefined, () => wallC);
  const walls = merge([wL, wR]);
  const gA = new THREE.Color(look.edgeA), gB = new THREE.Color(look.edgeB);
  const gL = ribbon(t, 3, [{ d: -W + 0.02, dy: 0.82 }, { d: -W + 0.02, dy: 0.97 }], undefined, () => gA);
  const gR = ribbon(t, 3, [{ d: W - 0.02, dy: 0.97 }, { d: W - 0.02, dy: 0.82 }], undefined, () => gB);
  const wallGlow = merge([gL, gR]);
  // skirt: canyon embankment to the ground, orbital platform edge into space
  let skirt: THREE.BufferGeometry | null = null;
  if (look.id === 'canyon') {
    const sc = new THREE.Color('#9a5a36');
    skirt = merge([
      ribbon(t, 3, [{ d: -W - 14, ground: -0.3 }, { d: -W - 0.35, dy: 0 }], undefined, () => sc),
      ribbon(t, 3, [{ d: W + 0.35, dy: 0 }, { d: W + 14, ground: -0.3 }], undefined, () => sc),
      ribbon(t, 3, [{ d: -W - 0.35, dy: -0.02 }, { d: W + 0.35, dy: -0.02 }], undefined, () => new THREE.Color('#5a3a2a')),
    ]);
  } else if (look.id === 'orbital') {
    const sc = new THREE.Color('#1a2234');
    skirt = merge([
      ribbon(t, 3, [{ d: -W - 0.35, dy: 0 }, { d: -W - 0.35, dy: -1.6 }, { d: -W + 2, dy: -2.4 }, { d: W - 2, dy: -2.4 }, { d: W + 0.35, dy: -1.6 }, { d: W + 0.35, dy: 0 }], undefined, () => sc),
      ribbon(t, 3, [{ d: -W - 0.35, dy: -0.02 }, { d: W + 0.35, dy: -0.02 }], undefined, () => new THREE.Color('#0d1320')),
    ]);
  } else {
    const sc = new THREE.Color('#121018');
    skirt = ribbon(t, 3, [{ d: -W - 0.35, dy: -0.02 }, { d: W + 0.35, dy: -0.02 }], undefined, () => sc);
  }
  // gantries on straights, roughly every 170 m (never inside a corner), always one at the start line
  const gantries: number[] = [0];
  for (let s = 120; s < L - 60; s += 10) {
    if (s - gantries[gantries.length - 1] < 170) continue;
    let straight = true;
    for (let q = -25; q <= 25; q += 5) if (Math.abs(t.k[Math.floor((s + q + L) % L)]) > 1 / 300) { straight = false; break; }
    if (straight) gantries.push(s);
  }
  // camera posts: outside each corner apex + mid straights, alternating sides
  const posts: TrackGeo['posts'] = [];
  for (const c of t.corners) {
    turboTrackPose(t, c.start - 25, -c.dir * (W + 16), P);
    posts.push({ s: c.start - 25, x: P.x, y: P.y + 5.5, z: P.z });
    turboTrackPose(t, c.apex, -c.dir * (W + 13), P);
    posts.push({ s: c.apex, x: P.x, y: P.y + 4.5, z: P.z });
  }
  for (const s of gantries) { turboTrackPose(t, s + 40, (posts.length % 2 ? 1 : -1) * (W + 12), P); posts.push({ s: s + 40, x: P.x, y: P.y + 3.5, z: P.z }); }
  posts.sort((a, b) => a.s - b.s);
  // main straight around the start line → grandstands on both sides of it
  const straightAt = (s: number) => Math.abs(t.k[Math.floor(((s % L) + L) % L)]) < 1 / 320;
  let e = 0; while (e < L / 2 && straightAt(e + 1)) e++;
  let b = 0; while (b > -L / 2 && straightAt(b - 1)) b--;
  const [s0, s1] = e > 90 ? [10, e - 12] : [b + 12, e - 12];
  const sc = (s0 + s1) / 2;
  turboTrackPose(t, sc, 0, P);
  const stands = { s: sc, x: P.x, y: P.y, z: P.z, h: P.h, length: Math.max(40, s1 - s0) };
  const out: TrackGeo = { track: t, road, kerbs, walls, wallGlow, skirt, gantries: gantries.filter((g) => g === 0 || g < s0 - 20 || g > s1 + 20), posts, stands };
  cache.set(key, out);
  return out;
}

function merge(gs: THREE.BufferGeometry[]): THREE.BufferGeometry {
  // tiny local merge (all inputs share attribute layout)
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  let base = 0;
  for (const g of gs) {
    const p = g.getAttribute('position') as THREE.BufferAttribute, c = g.getAttribute('color') as THREE.BufferAttribute | undefined;
    for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); if (c) col.push(c.getX(i), c.getY(i), c.getZ(i)); else col.push(1, 1, 1); }
    const ix = g.getIndex()!;
    for (let i = 0; i < ix.count; i++) idx.push(ix.getX(i) + base);
    base += p.count;
    g.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** Procedural road texture: asphalt grain, dashed lane lines, edge lines; second canvas = emissive edge neon. */
export function roadTextures(look: VenueLook) {
  const W = 256, H = 512;
  const mk = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return c; };
  const base = mk(), glow = mk();
  const g = base.getContext('2d')!, e = glow.getContext('2d')!;
  g.fillStyle = look.road; g.fillRect(0, 0, W, H);
  // grain
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 9000; i++) {
    const v = rnd();
    g.fillStyle = v < 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.12)';
    g.fillRect(rnd() * W, rnd() * H, 1 + rnd() * 1.5, 1 + rnd() * 1.5);
  }
  // racing line rubber (darker band near the centre)
  const grd = g.createLinearGradient(0, 0, W, 0);
  grd.addColorStop(0.2, 'rgba(0,0,0,0)'); grd.addColorStop(0.5, 'rgba(0,0,0,0.18)'); grd.addColorStop(0.8, 'rgba(0,0,0,0)');
  g.fillStyle = grd; g.fillRect(0, 0, W, H);
  const u = (d: number) => ((d + HW) / (2 * HW)) * W;
  // lane dashes between lanes
  g.fillStyle = 'rgba(235,240,255,0.55)';
  for (const d of [-TURBO_LANE_W / 2, TURBO_LANE_W / 2]) for (let y = 0; y < H; y += 128) g.fillRect(u(d) - 2, y + 16, 4, 64);
  // edge lines
  e.fillStyle = '#000'; e.fillRect(0, 0, W, H);
  for (const [d, c] of [[-HW + 0.45, look.edgeA], [HW - 0.45, look.edgeB]] as const) {
    g.fillStyle = c; g.fillRect(u(d) - 4, 0, 8, H);
    e.fillStyle = c; e.fillRect(u(d) - 4, 0, 8, H);
    e.globalAlpha = 0.25; e.fillRect(u(d) - 10, 0, 20, H); e.globalAlpha = 1;
  }
  const t1 = new THREE.CanvasTexture(base), t2 = new THREE.CanvasTexture(glow);
  for (const t of [t1, t2]) { t.wrapS = THREE.ClampToEdgeWrapping; t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; t.colorSpace = THREE.SRGBColorSpace; }
  return { map: t1, emissive: t2 };
}

/** Chequered start/finish strip texture. */
export function checkerTexture() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 32;
  const g = c.getContext('2d')!;
  for (let x = 0; x < 16; x++) for (let y = 0; y < 4; y++) { g.fillStyle = (x + y) % 2 ? '#f4f4f8' : '#101014'; g.fillRect(x * 8, y * 8, 8, 8); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.NearestFilter;
  return t;
}
