/**
 * STORM ISLE maps: a seeded archipelago generator (islands, bridges, towers, cover, chests, vault, landing spots) and the
 * geometry the server needs every tick: a static spatial grid, walkability, ground height, line of sight with height and
 * a nav graph over islands and bridges. Pure and deterministic: siMap(seed, kind, n) always returns the same map, so the
 * renderer may call it too (the match also ships the map in liveExtra() and the replay).
 */
import { fnv1a, mulberry32 } from '../../rng';
import { SI_BRIDGE_W, SI_TOWER_R, type SiMapKind } from './types';

export interface SiIsland { id: number; x: number; z: number; r: number; y: number; tier: 0 | 1 | 2; role: 'core' | 'mid' | 'outer' | 'vault' }
export interface SiBridge { id: number; a: number; b: number; ax: number; az: number; ay: number; bx: number; bz: number; by: number; w: number }
export interface SiTower { id: number; island: number; x: number; z: number; r: number; y: number; h: number }
/** r > 0: a circle (rock, pillar, crystal); r = 0: a box w x d rotated by rot (wall, ruin). y = ground, h = height above it */
export interface SiCover { id: number; kind: 'rock' | 'pillar' | 'wall' | 'ruin' | 'crystal' | 'tower'; island: number; x: number; z: number; y: number; h: number; r: number; w: number; d: number; rot: number }
export interface SiContents { weapon: [number, number] | null; items: [number, number][]; shield: number }
export interface SiChest { id: number; kind: 'chest' | 'tower'; island: number; x: number; z: number; y: number; tier: number; contents: SiContents }
export interface SiSpot { x: number; z: number; island: number; value: number }
export interface SiMap {
  kind: SiMapKind; seed: number; n: number; R: number;
  islands: SiIsland[]; bridges: SiBridge[]; towers: SiTower[]; cover: SiCover[]; chests: SiChest[];
  vault: { island: number; x: number; z: number; y: number };
  /** landing spots (spread over every island) used for the fallback landing assignment */
  spots: SiSpot[];
  /** the storm ends over this island (the core or a big inner island, seeded) */
  finalIsland: number;
}

const r1 = (v: number) => Math.round(v * 10) / 10 || 0;
const r2 = (v: number) => Math.round(v * 100) / 100 || 0;

interface KindParams { count: (n: number) => number; land: number; coreFrac: number; yMin: number; yMax: number; towerP: number; coverDensity: number; ruinP: number; extraBridges: number }
/** count: islands besides the core; land: share of the map disc that is walkable island (sets the island size) */
const KIND: Record<SiMapKind, KindParams> = {
  'sky-archipelago': { count: (n) => Math.round(14 + 0.16 * n), land: 0.27, coreFrac: 0.13, yMin: 0, yMax: 11, towerP: 0.4, coverDensity: 1, ruinP: 0.25, extraBridges: 0.4 },
  'desert-mesa': { count: (n) => Math.round(10 + 0.12 * n), land: 0.31, coreFrac: 0.14, yMin: 0, yMax: 18, towerP: 0.32, coverDensity: 1.1, ruinP: 0.5, extraBridges: 0.3 },
  'frozen-citadel': { count: (n) => Math.round(12 + 0.14 * n), land: 0.29, coreFrac: 0.16, yMin: 0, yMax: 14, towerP: 0.45, coverDensity: 1, ruinP: 0.3, extraBridges: 0.45 },
};

export const siMapRadius = (n: number) => Math.round(80 + 28 * Math.sqrt(Math.max(2, n)));

function segPointDist(ax: number, az: number, bx: number, bz: number, px: number, pz: number) {
  const dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz;
  const t = L > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / L)) : 0;
  return { d: Math.hypot(ax + dx * t - px, az + dz * t - pz), t };
}

export function siMap(seed: number, kind: SiMapKind, n: number): SiMap {
  const P = KIND[kind];
  const rng = mulberry32(parseInt(fnv1a(`stormisle|${seed >>> 0}|${kind}|${n}`), 16) >>> 0);
  const rr = (a: number, b: number) => a + (b - a) * rng();
  const R = siMapRadius(n);
  const islands: SiIsland[] = [];
  // ---- the core island (the storm ends over it)
  const ca = rng() * Math.PI * 2, cd = rng() * R * 0.06;
  islands.push({ id: 0, x: r1(Math.cos(ca) * cd), z: r1(Math.sin(ca) * cd), r: r1(R * P.coreFrac), y: r1(P.yMin + (P.yMax - P.yMin) * 0.55), tier: 2, role: 'core' });
  // ---- the rest by rejection sampling with a minimum gap (even spread over the disc); the mean island size gives the
  // map its land share (about 1200 to 2000 square metres of island per agent, so the field never packs together)
  const want = 1 + P.count(n);
  const rMean = R * Math.sqrt(Math.max(0.02, P.land - P.coreFrac * P.coreFrac) / (want - 1));
  for (let tries = 0; tries < 8000 && islands.length < want; tries++) {
    const a = rng() * Math.PI * 2, d = R * 0.95 * Math.sqrt(rng());
    const tier: 0 | 1 = d < R * 0.6 ? 1 : 0;
    const r = rMean * (tier === 1 ? rr(0.9, 1.25) : rr(0.7, 1.05)) * (tries > 4000 ? 0.75 : 1);
    if (d + r > R * 0.98) continue;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    let ok = true;
    for (const o of islands) if (Math.hypot(o.x - x, o.z - z) - o.r - r < 9) { ok = false; break; }
    if (!ok) continue;
    islands.push({ id: islands.length, x: r1(x), z: r1(z), r: r1(r), y: r1(rr(P.yMin, P.yMax)), tier, role: tier === 1 ? 'mid' : 'outer' });
  }
  // ---- bridges: a minimum spanning tree over rim gaps (avoiding other islands), then a few short loops
  const N = islands.length;
  const cand: { i: number; j: number; gap: number; clear: boolean }[] = [];
  for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) {
    const A = islands[i], B = islands[j];
    const gap = Math.hypot(A.x - B.x, A.z - B.z) - A.r - B.r;
    let clear = true;
    for (let k = 0; k < N && clear; k++) if (k !== i && k !== j) {
      const C = islands[k];
      if (segPointDist(A.x, A.z, B.x, B.z, C.x, C.z).d < C.r + 2) clear = false;
    }
    cand.push({ i, j, gap, clear });
  }
  cand.sort((p, q) => p.gap - q.gap || p.i - q.i || p.j - q.j);
  const parent = islands.map((_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const edges: [number, number][] = [];
  const has = new Set<string>();
  const add = (i: number, j: number) => { edges.push([i, j]); has.add(`${i}-${j}`); };
  for (const pass of [true, false]) for (const c of cand) {
    if (pass && !c.clear) continue;
    const a = find(c.i), b = find(c.j);
    if (a !== b) { parent[a] = b; add(c.i, c.j); }
  }
  const dirs = (i: number) => edges.filter((e) => e[0] === i || e[1] === i).map((e) => { const o = islands[e[0] === i ? e[1] : e[0]]; return Math.atan2(o.z - islands[i].z, o.x - islands[i].x); });
  const angOk = (i: number, j: number) => {
    const a = Math.atan2(islands[j].z - islands[i].z, islands[j].x - islands[i].x);
    return dirs(i).every((b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) > 0.5);
  };
  let extra = Math.round(N * P.extraBridges);
  for (const c of cand) {
    if (extra <= 0) break;
    if (!c.clear || has.has(`${c.i}-${c.j}`) || c.gap > R * 0.16) continue;
    if (!angOk(c.i, c.j) || !angOk(c.j, c.i)) continue;
    add(c.i, c.j); extra--;
  }
  const bridges: SiBridge[] = edges.map(([i, j], id) => {
    const A = islands[i], B = islands[j];
    const d = Math.hypot(B.x - A.x, B.z - A.z) || 1, ux = (B.x - A.x) / d, uz = (B.z - A.z) / d;
    return { id, a: i, b: j, ax: r2(A.x + ux * (A.r - 0.6)), az: r2(A.z + uz * (A.r - 0.6)), ay: A.y, bx: r2(B.x - ux * (B.r - 0.6)), bz: r2(B.z - uz * (B.r - 0.6)), by: B.y, w: SI_BRIDGE_W };
  });
  // ---- vault island: the mid island nearest the core (not the core itself)
  const core = islands[0];
  let vaultIsland = 1;
  {
    let best = 1e9;
    for (const s of islands) if (s.id !== 0 && s.r >= R * 0.045) { const d = Math.hypot(s.x - core.x, s.z - core.z); if (d < best) { best = d; vaultIsland = s.id; } }
    if (islands[vaultIsland]) islands[vaultIsland].role = 'vault';
  }
  // ---- towers
  const towers: SiTower[] = [];
  for (const s of islands) {
    const k = s.role === 'core' ? (kind === 'frozen-citadel' ? 3 : 2) : s.r >= R * 0.055 && s.role !== 'vault' && rng() < P.towerP ? 1 : 0;
    const a0 = rng() * Math.PI * 2;
    for (let t = 0; t < k; t++) {
      const a = a0 + (t * Math.PI * 2) / k;
      towers.push({ id: towers.length, island: s.id, x: r1(s.x + Math.cos(a) * s.r * 0.5), z: r1(s.z + Math.sin(a) * s.r * 0.5), r: SI_TOWER_R, y: s.y, h: r1(rr(12, 16)) });
    }
  }
  // ---- cover
  const cover: SiCover[] = [];
  const blocked = (s: SiIsland, x: number, z: number, clear: number) => {
    if (Math.hypot(x - s.x, z - s.z) < 4) return true; // the island centre stays free (chest or vault)
    for (const t of towers) if (t.island === s.id && Math.hypot(t.x - x, t.z - z) < t.r + 2.5) return true;
    for (const b of bridges) if ((b.a === s.id || b.b === s.id) && segPointDist(b.ax, b.az, b.bx, b.bz, x, z).d < b.w + 1) return true;
    for (const c of cover) if (c.island === s.id && Math.hypot(c.x - x, c.z - z) < clear) return true;
    return false;
  };
  for (const s of islands) {
    for (const t of towers) if (t.island === s.id) cover.push({ id: cover.length, kind: 'tower', island: s.id, x: t.x, z: t.z, y: t.y, h: t.h, r: 2, w: 0, d: 0, rot: 0 });
    // a ruin: three walls around a spot
    if (s.role !== 'core' && s.r > 12 && rng() < P.ruinP) {
      const a = rng() * Math.PI * 2, rx = s.x + Math.cos(a) * s.r * 0.45, rz = s.z + Math.sin(a) * s.r * 0.45;
      if (!blocked(s, rx, rz, 6)) {
        const rot = rng() * Math.PI;
        for (const [ox, oz, rw] of [[0, -3, 0], [3, 0, Math.PI / 2], [-3, 0, Math.PI / 2]] as const) {
          const c = Math.cos(rot), sn = Math.sin(rot);
          cover.push({ id: cover.length, kind: 'ruin', island: s.id, x: r1(rx + ox * c - oz * sn), z: r1(rz + ox * sn + oz * c), y: s.y, h: 3, r: 0, w: 6, d: 0.9, rot: r2(rot + rw) });
        }
      }
    }
    const count = Math.max(2, Math.min(40, Math.round(((Math.PI * s.r * s.r) / 160) * P.coverDensity)));
    for (let k = 0, tries = 0; k < count && tries < count * 8; tries++) {
      const a = rng() * Math.PI * 2, d = Math.sqrt(rng()) * (s.r - 2.5);
      const x = s.x + Math.cos(a) * d, z = s.z + Math.sin(a) * d;
      if (blocked(s, x, z, 3.5)) continue;
      k++;
      const u = rng();
      if (u < 0.5) cover.push({ id: cover.length, kind: kind === 'frozen-citadel' && rng() < 0.4 ? 'crystal' : 'rock', island: s.id, x: r1(x), z: r1(z), y: s.y, h: r1(rr(1.6, 2.6)), r: r1(rr(1, 2.1)), w: 0, d: 0, rot: 0 });
      else if (u < 0.72) cover.push({ id: cover.length, kind: 'pillar', island: s.id, x: r1(x), z: r1(z), y: s.y, h: r1(rr(4, 6)), r: 0.8, w: 0, d: 0, rot: 0 });
      else cover.push({ id: cover.length, kind: 'wall', island: s.id, x: r1(x), z: r1(z), y: s.y, h: 3, r: 0, w: r1(rr(4.5, 8)), d: 0.8, rot: r2(rng() * Math.PI) });
    }
  }
  // ---- chests (more and better loot toward the core and on towers)
  const chests: SiChest[] = [];
  const tierFor = (s: SiIsland, top: boolean) => {
    const u = rng();
    if (top || s.role === 'core') return u < 0.5 ? 3 : 2;
    if (s.tier === 1 || s.role === 'vault') return u < 0.12 ? 3 : u < 0.55 ? 2 : 1;
    return u < 0.25 ? 2 : 1;
  };
  const contents = (tier: number): SiContents => {
    const items: [number, number][] = [];
    const weapon: [number, number] | null = rng() < 0.78 ? [pickW(rng()), tier] : null;
    const ni = 1 + (rng() < 0.45 ? 1 : 0);
    for (let k = 0; k < ni; k++) {
      const u = rng();
      const it = u < 0.3 ? 1 : u < 0.6 ? 2 : u < 0.74 ? 3 : u < 0.88 ? 4 : 5;
      const ex = items.find((x) => x[0] === it);
      if (ex) ex[1]++; else items.push([it, 1]);
    }
    return { weapon, items, shield: 0 };
  };
  const chestAt = (s: SiIsland, x: number, z: number, y: number, k: 'chest' | 'tower') => {
    const tier = tierFor(s, k === 'tower');
    chests.push({ id: chests.length, kind: k, island: s.id, x: r1(x), z: r1(z), y, tier, contents: contents(tier) });
  };
  for (const s of islands) {
    if (s.role !== 'vault') chestAt(s, s.x, s.z, s.y, 'chest');
    for (const t of towers) if (t.island === s.id) chestAt(s, t.x, t.z, r1(t.y + t.h), 'tower');
    const more = Math.round((Math.PI * s.r * s.r) / (s.tier === 0 ? 900 : 650));
    for (let k = 0, tries = 0; k < more && tries < 40; tries++) {
      const a = rng() * Math.PI * 2, d = s.r * (0.35 + rng() * 0.45);
      const x = s.x + Math.cos(a) * d, z = s.z + Math.sin(a) * d;
      if (blocked(s, x, z, 3) || chests.some((c) => Math.hypot(c.x - x, c.z - z) < 7)) continue;
      chestAt(s, x, z, s.y, 'chest'); k++;
    }
  }
  // ---- landing spots: every chest plus extra points spread over each island (by area)
  const spots: SiSpot[] = [];
  for (const c of chests) if (c.kind === 'chest') {
    const s = islands[c.island];
    spots.push({ x: r1(c.x + (rng() - 0.5) * 3), z: r1(c.z + (rng() - 0.5) * 3), island: s.id, value: c.tier + s.tier + (s.role === 'core' ? 1 : 0) });
  }
  for (const s of islands) {
    const k = Math.max(1, Math.round((Math.PI * s.r * s.r) / 700));
    for (let i = 0; i < k; i++) {
      const a = rng() * Math.PI * 2, d = Math.sqrt(rng()) * (s.r - 3);
      spots.push({ x: r1(s.x + Math.cos(a) * d), z: r1(s.z + Math.sin(a) * d), island: s.id, value: s.tier * 0.8 });
    }
  }
  for (const t of towers) spots.push({ x: t.x, z: t.z, island: t.island, value: 4 });
  const vi = islands[vaultIsland] ?? core;
  // the storm ends over the core or one of the big inner islands (seeded): landing on the core is no sure path to the end
  const finals = islands.filter((s) => (s.role === 'core' || s.role === 'mid') && Math.hypot(s.x - core.x, s.z - core.z) < R * 0.45 && s.r >= core.r * 0.6);
  const finalIsland = finals.length ? finals[Math.floor(rng() * finals.length)].id : 0;
  return { kind, seed: seed >>> 0, n, R, islands, bridges, towers, cover, chests, vault: { island: vi.id, x: vi.x, z: vi.z, y: vi.y }, spots, finalIsland };
}

function pickW(u: number) { return u < 0.36 ? 1 : u < 0.6 ? 2 : u < 0.8 ? 3 : 4; }

/* ======================================================================== geometry index (per board, mutable) */
const CELL = 8;

/** Static spatial grid + mutable collapse state for one map. All queries are O(cell contents). */
export class SiGeo {
  readonly m: SiMap;
  readonly min: number;
  readonly dim: number;
  private isl: number[][];
  private brg: number[][];
  private cov: number[][];
  private stamp: Int32Array;
  private islStamp: Int32Array;
  private stampN = 1;
  islandAlive: boolean[];
  bridgeAlive: boolean[];
  /** nav: next hop island and shortest walk distance between islands (Infinity: unreachable) */
  nextHop!: Int16Array;
  dist!: Float64Array;
  private adj: { to: number; bridge: number }[][] = [];

  constructor(m: SiMap) {
    this.m = m;
    this.min = -m.R - 32;
    this.dim = Math.ceil((2 * (m.R + 32)) / CELL);
    const cells = this.dim * this.dim;
    this.isl = Array.from({ length: cells }, () => []);
    this.brg = Array.from({ length: cells }, () => []);
    this.cov = Array.from({ length: cells }, () => []);
    const box = (x0: number, z0: number, x1: number, z1: number, f: (c: number) => void) => {
      const i0 = this.ci(x0), i1 = this.ci(x1), j0 = this.ci(z0), j1 = this.ci(z1);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) f(j * this.dim + i);
    };
    m.islands.forEach((s, k) => box(s.x - s.r, s.z - s.r, s.x + s.r, s.z + s.r, (c) => this.isl[c].push(k)));
    m.bridges.forEach((b, k) => box(Math.min(b.ax, b.bx) - b.w, Math.min(b.az, b.bz) - b.w, Math.max(b.ax, b.bx) + b.w, Math.max(b.az, b.bz) + b.w, (c) => this.brg[c].push(k)));
    m.cover.forEach((c, k) => { const e = c.r > 0 ? c.r : Math.hypot(c.w, c.d) / 2; box(c.x - e, c.z - e, c.x + e, c.z + e, (cc) => this.cov[cc].push(k)); });
    this.stamp = new Int32Array(m.cover.length);
    this.islStamp = new Int32Array(m.islands.length);
    this.islandAlive = m.islands.map(() => true);
    this.bridgeAlive = m.bridges.map(() => true);
    this.rebuildNav();
  }

  ci(v: number) { return Math.max(0, Math.min(this.dim - 1, Math.floor((v - this.min) / CELL))); }
  private cell(x: number, z: number) { return this.ci(z) * this.dim + this.ci(x); }

  islandAt(x: number, z: number): number {
    for (const k of this.isl[this.cell(x, z)]) { if (!this.islandAlive[k]) continue; const s = this.m.islands[k]; const dx = x - s.x, dz = z - s.z; if (dx * dx + dz * dz <= s.r * s.r) return k; }
    return -1;
  }
  bridgeAt(x: number, z: number): number {
    for (const k of this.brg[this.cell(x, z)]) { if (!this.bridgeAlive[k]) continue; const b = this.m.bridges[k]; if (segPointDist(b.ax, b.az, b.bx, b.bz, x, z).d <= b.w / 2) return k; }
    return -1;
  }
  walkable(x: number, z: number) { return this.islandAt(x, z) >= 0 || this.bridgeAt(x, z) >= 0; }
  groundY(x: number, z: number): number {
    const i = this.islandAt(x, z);
    if (i >= 0) return this.m.islands[i].y;
    const b = this.bridgeAt(x, z);
    if (b >= 0) { const B = this.m.bridges[b]; const t = segPointDist(B.ax, B.az, B.bx, B.bz, x, z).t; return B.ay + (B.by - B.ay) * t; }
    return 0;
  }
  towerAt(x: number, z: number): number {
    for (const t of this.m.towers) if (this.islandAlive[t.island] && Math.hypot(t.x - x, t.z - z) <= t.r) return t.id;
    return -1;
  }
  /** nearest walkable point (on an island inside its rim, or on a bridge) */
  snap(x: number, z: number): [number, number] {
    if (this.walkable(x, z)) return [x, z];
    let bx = x, bz = z, bd = 1e18;
    for (const s of this.m.islands) {
      if (!this.islandAlive[s.id]) continue;
      const d = Math.hypot(x - s.x, z - s.z) || 1e-6;
      const rim = Math.max(0, s.r - 1.5), gap = d - rim;
      if (gap < bd) { bd = gap; bx = s.x + ((x - s.x) / d) * rim; bz = s.z + ((z - s.z) / d) * rim; }
    }
    for (const b of this.m.bridges) {
      if (!this.bridgeAlive[b.id]) continue;
      const q = segPointDist(b.ax, b.az, b.bx, b.bz, x, z);
      if (q.d < bd) { bd = q.d; bx = b.ax + (b.bx - b.ax) * q.t; bz = b.az + (b.bz - b.az) * q.t; }
    }
    return [bx, bz];
  }

  /** cover objects whose footprint overlaps the circle (for push out and the observation) */
  coverNear(x: number, z: number, r: number, out: number[]): number[] {
    out.length = 0;
    const n = ++this.stampN;
    const i0 = this.ci(x - r), i1 = this.ci(x + r), j0 = this.ci(z - r), j1 = this.ci(z + r);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) for (const k of this.cov[j * this.dim + i]) {
      if (this.stamp[k] === n) continue;
      this.stamp[k] = n;
      if (this.islandAlive[this.m.cover[k].island]) out.push(k);
    }
    return out;
  }

  /**
   * Line of sight between two eye points. Cover blocks when the sight line passes through its footprint lower than its
   * top (so height beats low cover); smoke clouds block whatever passes through them. DDA over the grid cells.
   */
  los(ax: number, az: number, ay: number, bx: number, bz: number, by: number, smokes: { x: number; z: number; r: number }[]): boolean {
    for (const s of smokes) if (segPointDist(ax, az, bx, bz, s.x, s.z).d < s.r) return false;
    const n = ++this.stampN;
    const dx = bx - ax, dz = bz - az;
    let i = this.ci(ax), j = this.ci(az);
    const ie = this.ci(bx), je = this.ci(bz);
    const sx = dx > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
    const tdx = dx !== 0 ? Math.abs(CELL / dx) : Infinity, tdz = dz !== 0 ? Math.abs(CELL / dz) : Infinity;
    const fx = (ax - this.min) / CELL - i, fz = (az - this.min) / CELL - j;
    let tmx = dx !== 0 ? (dx > 0 ? 1 - fx : fx) * tdx : Infinity, tmz = dz !== 0 ? (dz > 0 ? 1 - fz : fz) * tdz : Infinity;
    for (let guard = 0; guard < 4 * this.dim; guard++) {
      if (i >= 0 && j >= 0 && i < this.dim && j < this.dim) for (const k of this.isl[j * this.dim + i]) {
        // terrain: an island is a solid mesa, so a sight line that meets its rim lower than its surface is blocked
        if (this.islStamp[k] === n || !this.islandAlive[k]) continue;
        this.islStamp[k] = n;
        const s = this.m.islands[k];
        const t = this.circleEntry(s.x, s.z, s.r, ax, az, dx, dz);
        if (t > 0.002 && t < 0.998 && ay + (by - ay) * t < s.y - 0.2) return false;
      }
      if (i >= 0 && j >= 0 && i < this.dim && j < this.dim) for (const k of this.cov[j * this.dim + i]) {
        if (this.stamp[k] === n) continue;
        this.stamp[k] = n;
        const c = this.m.cover[k];
        if (!this.islandAlive[c.island]) continue;
        const t = this.hitT(c, ax, az, dx, dz);
        if (t < 0) continue;
        if (ay + (by - ay) * t < c.y + c.h) return false;
      }
      if (i === ie && j === je) break;
      if (tmx < tmz) { if (tmx > 1) break; tmx += tdx; i += sx; } else { if (tmz > 1) break; tmz += tdz; j += sz; }
    }
    return true;
  }

  /** entry parameter t of the segment a + t*d into a circle (0 when it starts inside, -1 when it misses) */
  private circleEntry(cx: number, cz: number, r: number, ax: number, az: number, dx: number, dz: number): number {
    const fx = ax - cx, fz = az - cz;
    const A = dx * dx + dz * dz, B = 2 * (fx * dx + fz * dz), C = fx * fx + fz * fz - r * r;
    if (C <= 0) return 0;
    if (A < 1e-9) return -1;
    const disc = B * B - 4 * A * C;
    if (disc < 0) return -1;
    const t = (-B - Math.sqrt(disc)) / (2 * A);
    return t >= 0 && t <= 1 ? t : -1;
  }

  /** entry parameter t (0..1) of the segment a + t*d into the cover footprint, -1 if it misses */
  private hitT(c: SiCover, ax: number, az: number, dx: number, dz: number, grow = 0): number {
    if (c.r > 0) {
      const rr = c.r + grow;
      const L = dx * dx + dz * dz;
      if (L < 1e-9) return -1;
      const t = Math.max(0, Math.min(1, ((c.x - ax) * dx + (c.z - az) * dz) / L));
      const px = ax + dx * t - c.x, pz = az + dz * t - c.z;
      return px * px + pz * pz < rr * rr ? t : -1;
    }
    const cs = Math.cos(-c.rot), sn = Math.sin(-c.rot);
    const lx = (ax - c.x) * cs - (az - c.z) * sn, lz = (ax - c.x) * sn + (az - c.z) * cs;
    const ldx = dx * cs - dz * sn, ldz = dx * sn + dz * cs;
    let t0 = 0, t1 = 1;
    for (const [p, d, h] of [[lx, ldx, c.w / 2 + grow], [lz, ldz, c.d / 2 + grow]] as const) {
      if (Math.abs(d) < 1e-9) { if (p < -h || p > h) return -1; continue; }
      let ta = (-h - p) / d, tb = (h - p) / d;
      if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
      if (t0 > t1) return -1;
    }
    return t0;
  }

  /** push a point out of cover footprints (circle approximation for boxes along their thin axis) */
  pushOut(x: number, z: number, rad: number, tmp: number[]): [number, number] {
    for (const k of this.coverNear(x, z, rad + 4, tmp)) {
      const c = this.m.cover[k];
      if (c.kind === 'tower') continue; // towers are climbable (their footprint is the lift)
      if (c.r > 0) {
        const dx = x - c.x, dz = z - c.z, d = Math.hypot(dx, dz), m = c.r + rad;
        if (d < m && d > 1e-6) { x = c.x + (dx / d) * m; z = c.z + (dz / d) * m; }
      } else {
        const cs = Math.cos(-c.rot), sn = Math.sin(-c.rot);
        const lx = (x - c.x) * cs - (z - c.z) * sn, lz = (x - c.x) * sn + (z - c.z) * cs;
        const hx = c.w / 2 + rad, hz = c.d / 2 + rad;
        if (Math.abs(lx) < hx && Math.abs(lz) < hz) {
          const px = hx - Math.abs(lx), pz = hz - Math.abs(lz);
          let nx = lx, nz = lz;
          if (px < pz) nx = Math.sign(lx || 1) * hx; else nz = Math.sign(lz || 1) * hz;
          const c2 = Math.cos(c.rot), s2 = Math.sin(c.rot);
          x = c.x + nx * c2 - nz * s2; z = c.z + nx * s2 + nz * c2;
        }
      }
    }
    return [x, z];
  }

  /** is the straight walk a -> b (2.5 m look ahead) blocked by cover? */
  coverAhead(ax: number, az: number, bx: number, bz: number, tmp: number[]): boolean {
    for (const k of this.coverNear((ax + bx) / 2, (az + bz) / 2, Math.hypot(bx - ax, bz - az) / 2 + 2.5, tmp)) {
      const c = this.m.cover[k];
      if (c.kind === 'tower') continue;
      if (this.hitT(c, ax, az, bx - ax, bz - az, 0.7) >= 0) return true;
    }
    return false;
  }

  /* ---------------------------------------------------------------- nav graph */
  rebuildNav() {
    const N = this.m.islands.length;
    this.adj = Array.from({ length: N }, () => []);
    for (const b of this.m.bridges) if (this.bridgeAlive[b.id]) { this.adj[b.a].push({ to: b.b, bridge: b.id }); this.adj[b.b].push({ to: b.a, bridge: b.id }); }
    const D = new Float64Array(N * N).fill(Infinity);
    const NH = new Int16Array(N * N).fill(-1);
    for (let i = 0; i < N; i++) { if (!this.islandAlive[i]) continue; D[i * N + i] = 0; NH[i * N + i] = i; }
    for (let i = 0; i < N; i++) for (const e of this.adj[i]) {
      if (!this.islandAlive[i] || !this.islandAlive[e.to]) continue;
      const A = this.m.islands[i], B = this.m.islands[e.to];
      const w = Math.hypot(A.x - B.x, A.z - B.z);
      if (w < D[i * N + e.to]) { D[i * N + e.to] = w; NH[i * N + e.to] = e.to; }
    }
    for (let k = 0; k < N; k++) for (let i = 0; i < N; i++) {
      const dik = D[i * N + k];
      if (dik === Infinity) continue;
      for (let j = 0; j < N; j++) {
        const v = dik + D[k * N + j];
        if (v < D[i * N + j]) { D[i * N + j] = v; NH[i * N + j] = NH[i * N + k]; }
      }
    }
    this.dist = D; this.nextHop = NH;
  }

  private bridgeBetween(i: number, j: number): number {
    for (const e of this.adj[i]) if (e.to === j) return e.bridge;
    return -1;
  }
  /** the end of bridge b on island i's side */
  private endOn(b: number, i: number): [number, number] {
    const B = this.m.bridges[b];
    return B.a === i ? [B.ax, B.az] : [B.bx, B.bz];
  }

  /**
   * Walking route from (x, z) to a walkable destination: waypoints (bridge ends then the point), [] when already there,
   * null when no bridge path exists (a grapple is needed).
   */
  route(x: number, z: number, tx: number, tz: number): [number, number][] | null {
    const N = this.m.islands.length;
    let si = this.islandAt(x, z);
    const out: [number, number][] = [];
    let ti = this.islandAt(tx, tz);
    let tail: [number, number][] = [[tx, tz]];
    if (ti < 0) {
      const tb = this.bridgeAt(tx, tz);
      if (tb < 0) return null;
      const B = this.m.bridges[tb];
      // reach the bridge from its nearer end (by walk distance from the start)
      const sa = si >= 0 ? si : this.islandAt(...this.snap(x, z));
      const da = sa >= 0 ? this.dist[sa * N + B.a] : Infinity, db = sa >= 0 ? this.dist[sa * N + B.b] : Infinity;
      ti = da <= db ? B.a : B.b;
      tail = [this.endOn(tb, ti), [tx, tz]];
      if (si < 0 && this.bridgeAt(x, z) === tb) return [[tx, tz]];
    }
    if (si < 0) {
      const b = this.bridgeAt(x, z);
      if (b < 0) return null;
      const B = this.m.bridges[b];
      const ca = Math.hypot(x - B.ax, z - B.az) + this.dist[B.a * N + ti], cb = Math.hypot(x - B.bx, z - B.bz) + this.dist[B.b * N + ti];
      if (ca === Infinity && cb === Infinity) return null;
      si = ca <= cb ? B.a : B.b;
      out.push(si === B.a ? [B.ax, B.az] : [B.bx, B.bz]);
    }
    if (si === ti) return [...out, ...tail];
    if (this.dist[si * N + ti] === Infinity) return null;
    let cur = si;
    for (let guard = 0; guard < N && cur !== ti; guard++) {
      const nx = this.nextHop[cur * N + ti];
      if (nx < 0) return null;
      const b = this.bridgeBetween(cur, nx);
      if (b < 0) return null;
      out.push(this.endOn(b, cur), this.endOn(b, nx));
      cur = nx;
    }
    return [...out, ...tail];
  }

  /** collapse an island: it and its bridges leave the map */
  collapse(i: number): number[] {
    this.islandAlive[i] = false;
    const broken: number[] = [];
    for (const b of this.m.bridges) if ((b.a === i || b.b === i) && this.bridgeAlive[b.id]) { this.bridgeAlive[b.id] = false; broken.push(b.id); }
    this.rebuildNav();
    return broken;
  }
}
