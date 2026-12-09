/**
 * CORE RUN boards. Five arenas, each a graph of tiles in board space (x, y in -1..1, y down, flag at 0,0).
 * Pure and deterministic: the sim and the web renderer build the exact same board from (arena, players).
 * Every house is CORERUN_DISTANCE tiles from the flag (asserted by the tests).
 */
import { CORERUN_DISTANCE, type CoreRunArena, type CoreRunSpecial } from './types';

export interface CoreRunNode {
  id: number; x: number; y: number; r: number; adj: number[];
  type: 'tile' | 'core' | 'house';
  special?: CoreRunSpecial;
  /** portal destination tile */
  pair?: number;
  /** house colour hint: slot whose entry tile this is */
  tint?: number;
  /** house owner slot */
  owner?: number;
  /** cosmetic hints for the renderer */
  ring?: number; lily?: boolean; bridge?: boolean; hex?: boolean; pad?: boolean;
}

export interface CoreRunBoard {
  arena: CoreRunArena; players: number;
  nodes: CoreRunNode[];
  core: number;
  houses: number[];
  /** blocked cells (circuit chips, hive wax) for the renderer */
  rocks: [number, number][];
  houseSize: number; cellSize: number;
  /** dist[a][b] in tiles; house tiles are only ever path ends */
  dist: number[][];
}

const TAU = Math.PI * 2;
const normA = (x: number) => { x = (x + Math.PI) % TAU; if (x < 0) x += TAU; return x - Math.PI; };

class Builder {
  nodes: CoreRunNode[] = [];
  rocks: [number, number][] = [];
  houses: number[] = [];
  core = 0;
  addXY(x: number, y: number, props: Partial<CoreRunNode> = {}): number {
    const id = this.nodes.length;
    this.nodes.push({ id, x: r4(x), y: r4(y), r: 0.034, adj: [], type: 'tile', ...props });
    return id;
  }
  /** polar: r from centre, deg clockwise from straight up */
  addP(r: number, deg: number, props: Partial<CoreRunNode> = {}): number {
    const a = (deg - 90) * Math.PI / 180;
    return this.addXY(r * Math.cos(a), r * Math.sin(a), props);
  }
  link(a: number, b: number) {
    if (a === b || this.nodes[a].adj.includes(b)) return;
    this.nodes[a].adj.push(b);
    this.nodes[b].adj.push(a);
  }
  bfs(src: number): Map<number, number> {
    const d = new Map([[src, 0]]), q = [src];
    while (q.length) {
      const c = q.shift()!;
      for (const m of this.nodes[c].adj) if (!d.has(m) && this.nodes[m].type !== 'house') { d.set(m, d.get(c)! + 1); q.push(m); }
    }
    return d;
  }
}
const r4 = (v: number) => Math.round(v * 10000) / 10000 || 0;

/** Pick n house spots with equal distance (prefer CORERUN_DISTANCE), spread evenly around the board. */
function placeHouses<C extends { ang: number; d: number }>(cands: C[], n: number, make: (c: C, i: number) => void) {
  const groups = new Map<number, C[]>();
  for (const c of cands) if (c.d < 99) { if (!groups.has(c.d)) groups.set(c.d, []); groups.get(c.d)!.push(c); }
  const ok = [...groups.keys()].filter((d) => groups.get(d)!.length >= n);
  const d = ok.includes(CORERUN_DISTANCE) ? CORERUN_DISTANCE : ok.sort((a, b) => groups.get(b)!.length - groups.get(a)!.length)[0];
  const pool = groups.get(d)!.slice();
  for (let i = 0; i < n; i++) {
    const ta = -Math.PI / 2 + i * TAU / n;
    pool.sort((a, b) => Math.abs(normA(a.ang - ta)) - Math.abs(normA(b.ang - ta)) || a.ang - b.ang);
    make(pool.shift()!, i);
  }
}

// ---------------------------------------------------------------- Sun Temple: two rings, bridges and spokes
function temple(n: number, B: Builder) {
  const G = n === 2 ? 4 : n, slots = n === 2 ? [0, 2] : [...Array(n).keys()], step = 360 / G;
  B.core = B.addP(0, 0, { type: 'core', r: 0.075 });
  const nO = 6 * G, nM = 4 * G, rO = Math.min(0.037, TAU * 0.53 / nO * 0.4), rM = Math.min(0.03, TAU * 0.33 / nM * 0.38);
  const M: number[] = [], O: number[] = [], P: number[] = [];
  for (let j = 0; j < nM; j++) M[j] = B.addP(0.33, j * step / 4, { r: rM });
  for (let j = 0; j < nM; j++) B.link(M[j], M[(j + 1) % nM]);
  for (let j = 0; j < nO; j++) O[j] = B.addP(0.53, j * step / 6, { r: rO });
  for (let j = 0; j < nO; j++) B.link(O[j], O[(j + 1) % nO]);
  for (let k = 0; k < G; k++) {
    const i1 = B.addP(0.15, k * step, { r: 0.026 }), i2 = B.addP(0.235, k * step, { r: 0.027 });
    B.link(B.core, i1); B.link(i1, i2); B.link(i2, M[4 * k]);
    const b1 = B.addP(0.385, (k + 0.5) * step, { r: 0.027 }), b2 = B.addP(0.43, (k + 0.5) * step, { r: 0.028 }), b3 = B.addP(0.478, (k + 0.5) * step, { r: 0.029 });
    B.link(M[4 * k + 2], b1); B.link(b1, b2); B.link(b2, b3); B.link(b3, O[6 * k + 3]); P[k] = b2;
    B.nodes[O[6 * k + 2]].special = 'boost'; B.nodes[O[6 * k + 4]].special = 'boost';
    B.nodes[O[6 * k + 1]].special = 'trap'; B.nodes[O[6 * k + 5]].special = 'trap';
    B.nodes[O[6 * k + 3]].special = 'swap';
    B.nodes[M[4 * k + 1]].special = 'trap'; B.nodes[M[4 * k + 3]].special = 'trap';
    B.nodes[i2].special = 'boost';
  }
  for (let k = 0; k < G; k++) { B.nodes[P[k]].special = 'portal'; B.nodes[P[k]].pair = M[(4 * ((k + Math.floor(G / 2)) % G) + 2) % nM]; }
  slots.forEach((s, idx) => {
    const e1 = B.addP(0.61, s * step, { tint: idx, r: Math.min(0.034, rO + 0.002) });
    const h = B.addP(0.71, s * step, { type: 'house', owner: idx });
    B.houses[idx] = h; B.link(O[6 * s], e1); B.link(e1, h);
  });
  return { houseSize: Math.min(0.065, Math.sin(Math.PI / G) * 0.71 * 0.66), cellSize: 0 };
}

// ---------------------------------------------------------------- Star Spiral: curling lanes with cross bridges
function spiral(n: number, B: Builder) {
  const G = n < 4 ? 4 : n, slots = n === 2 ? [0, 2] : [...Array(n).keys()], step = 360 / G, L = 13, arm: number[][] = [];
  B.core = B.addP(0, 0, { type: 'core', r: 0.08 });
  const tr = Math.min(0.028, 0.13 / G * 1.6);
  for (let k = 0; k < G; k++) {
    arm[k] = [];
    for (let j = 0; j < L; j++) {
      const r = r4(0.69 - j * 0.042);
      arm[k][j] = B.addP(r, k * step + j * 12, { r: tr * (1 - j * 0.015), ring: r });
      if (j) B.link(arm[k][j - 1], arm[k][j]);
    }
    B.link(arm[k][L - 1], B.core);
  }
  for (let k = 0; k < G; k++) { const k2 = (k + 1) % G; for (const j of [2, 6, 10]) B.link(arm[k][j], arm[k2][j]); }
  for (let k = 0; k < G; k++) {
    const a = arm[k];
    B.nodes[a[1]].special = 'boost'; B.nodes[a[4]].special = 'trap'; B.nodes[a[8]].special = 'swap';
    B.nodes[a[3]].special = 'portal'; B.nodes[a[3]].pair = arm[(k + Math.floor(G / 2)) % G][7];
    B.nodes[a[9]].special = 'trap'; B.nodes[a[11]].special = 'boost';
  }
  slots.forEach((s, idx) => { const h = B.addP(0.77, s * step - 7, { type: 'house', owner: idx }); B.houses[idx] = h; B.link(h, arm[s][0]); B.nodes[arm[s][0]].tint = idx; });
  return { houseSize: Math.min(0.062, Math.sin(Math.PI / G) * 0.77 * 0.55), cellSize: 0 };
}

// ---------------------------------------------------------------- Neon Circuit: a grid of traces with chip walls
function circuit(n: number, B: Builder) {
  const N = 7, sp = 0.093, key = (x: number, y: number) => `${x},${y}`, map = new Map<string, number>();
  const rot = ([x, y]: number[], k: number): [number, number] => { for (let i = 0; i < k; i++) [x, y] = [-y, x]; return [x || 0, y || 0]; };
  const blocked = new Set<string>();
  for (const c of [[6, -1], [6, 0], [6, 1], [4, 2], [4, 3], [4, 4], [3, 4], [2, 4], [2, -1], [2, 0]]) for (let k = 0; k < 4; k++) blocked.add(key(...rot(c, k)));
  const spec: Record<string, CoreRunSpecial> = {};
  const put = (c: number[], v: CoreRunSpecial) => { for (let k = 0; k < 4; k++) spec[key(...rot(c, k))] = v; };
  put([5, 0], 'boost'); put([7, 4], 'boost'); put([1, 1], 'boost'); put([3, 1], 'trap'); put([3, -1], 'trap'); put([5, 5], 'swap'); put([6, 6], 'portal');
  B.core = B.addXY(0, 0, { type: 'core', r: 0.068 }); map.set(key(0, 0), B.core);
  const grid = new Map<number, [number, number]>();
  for (let y = -N; y <= N; y++) for (let x = -N; x <= N; x++) {
    if (!x && !y) continue;
    const k = key(x, y);
    if (blocked.has(k)) { B.rocks.push([r4(x * sp), r4(y * sp)]); continue; }
    const id = B.addXY(x * sp, y * sp, { r: 0.025, pad: true });
    if (spec[k]) B.nodes[id].special = spec[k];
    map.set(k, id); grid.set(id, [x, y]);
  }
  for (const [id, [gx, gy]] of grid) if (B.nodes[id].special === 'portal') {
    const t = map.get(key(-Math.sign(gx) * 3, -Math.sign(gy) * 3));
    if (t !== undefined) B.nodes[id].pair = t; else delete B.nodes[id].special;
  }
  for (const [k, id] of map) { const [x, y] = k.split(',').map(Number); for (const [dx, dy] of [[1, 0], [0, 1]]) { const o = map.get(key(x + dx, y + dy)); if (o !== undefined) B.link(id, o); } }
  const dist = B.bfs(B.core), cands: { hx: number; hy: number; o: number; ang: number; d: number }[] = [];
  for (let i = -N; i <= N; i++) for (const [hx, hy, ix, iy] of [[N + 1, i, N, i], [-(N + 1), i, -N, i], [i, N + 1, i, N], [i, -(N + 1), i, -N]]) {
    const o = map.get(key(ix, iy));
    cands.push({ hx, hy, o: o ?? -1, ang: Math.atan2(hy, hx), d: o !== undefined && dist.has(o) ? dist.get(o)! + 1 : 99 });
  }
  placeHouses(cands, n, (c, i) => {
    const h = B.addXY(c.hx * sp, c.hy * sp, { type: 'house', owner: i });
    B.houses[i] = h; B.link(h, c.o); if (!B.nodes[c.o].special) B.nodes[c.o].tint = i;
  });
  return { houseSize: sp * 0.48, cellSize: sp };
}

// ---------------------------------------------------------------- Jade Garden: petal paths around a lily pond
function garden(n: number, B: Builder) {
  const G = n < 4 ? 4 : n, slots = n === 2 ? [0, 2] : [...Array(n).keys()], step = 360 / G;
  B.core = B.addP(0, 0, { type: 'core', r: 0.075 });
  const nM = 2 * G, M: number[] = [], Lf: number[][] = [], Rt: number[][] = [], tips: number[] = [];
  for (let j = 0; j < nM; j++) M[j] = B.addP(0.31, j * step / 2, { r: Math.min(0.032, TAU * 0.31 / nM * 0.36), lily: true });
  for (let j = 0; j < nM; j++) B.link(M[j], M[(j + 1) % nM]);
  for (let k = 0; k < G; k++) {
    const th = k * step;
    let prev = M[2 * k + 1];
    for (const r of [0.245, 0.19, 0.135]) { const id = B.addP(r, th + step / 2, { r: 0.024 }); B.link(prev, id); prev = id; }
    B.link(prev, B.core);
    tips[k] = B.addP(0.64, th, { r: 0.03 }); Lf[k] = []; Rt[k] = [];
    for (const side of [-1, 1]) {
      let pv = tips[k];
      const arr = side < 0 ? Lf[k] : Rt[k];
      for (let j = 1; j <= 6; j++) {
        const r = 0.64 - j * 0.045, bul = Math.sin(j / 7 * Math.PI) * step * 0.3;
        const id = B.addP(r, th + side * bul, { r: Math.min(0.026, TAU * r / G * 0.09) });
        B.link(pv, id); pv = id; arr.push(id);
      }
      B.link(pv, M[2 * k]);
    }
  }
  for (let k = 0; k < G; k++) { const k2 = (k + 1) % G; B.link(Rt[k][2], Lf[k2][2]); B.nodes[Rt[k][2]].bridge = true; B.nodes[Lf[k2][2]].bridge = true; }
  for (let k = 0; k < G; k++) {
    B.nodes[Lf[k][0]].special = 'boost'; B.nodes[Rt[k][0]].special = 'trap';
    B.nodes[Lf[k][3]].special = 'trap'; B.nodes[Rt[k][3]].special = 'swap';
    B.nodes[Lf[k][4]].special = 'boost';
    B.nodes[Rt[k][4]].special = 'portal'; B.nodes[Rt[k][4]].pair = M[(2 * ((k + Math.floor(G / 2)) % G) + 1) % nM];
  }
  slots.forEach((s, idx) => {
    const e = B.addP(0.695, s * step, { tint: idx, r: 0.028 });
    const h = B.addP(0.765, s * step, { type: 'house', owner: idx });
    B.houses[idx] = h; B.link(tips[s], e); B.link(e, h);
  });
  return { houseSize: Math.min(0.058, Math.sin(Math.PI / G) * 0.765 * 0.55), cellSize: 0 };
}

// ---------------------------------------------------------------- Honey Hive: hex cells with wax walls
const HD = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
export function hexRing(k: number): [number, number][] {
  if (k === 0) return [[0, 0]];
  const res: [number, number][] = [];
  let q = -k, r = k;
  for (let side = 0; side < 6; side++) for (let s = 0; s < k; s++) { res.push([q, r]); q += HD[side][0]; r += HD[side][1]; }
  return res;
}
function hive(n: number, B: Builder) {
  const R = 8, sz = 0.71 / (Math.sqrt(3) * (R + 1));
  const hx = (q: number, r: number): [number, number] => [sz * (Math.sqrt(3) * q + Math.sqrt(3) / 2 * r), sz * 1.5 * r];
  const key = (q: number, r: number) => `${q},${r}`, map = new Map<string, number>();
  const wall = (k: number, i: number) => (k === 2 && i % 2 === 0) || (k === 4 && i % 4 !== 0) || (k === 6 && i % 6 !== 3) || (k === 8 && i % 8 !== 0 && i % 8 !== 7);
  B.core = B.addXY(0, 0, { type: 'core', r: sz }); map.set(key(0, 0), B.core);
  const side = new Map<number, number>();
  for (let k = 1; k <= R; k++) hexRing(k).forEach(([q, r], i) => {
    const [x, y] = hx(q, r);
    if (wall(k, i)) { B.rocks.push([r4(x), r4(y)]); return; }
    const id = B.addXY(x, y, { r: sz * 0.93, hex: true });
    map.set(key(q, r), id);
    if (k === 3 && i % 3 === 1) B.nodes[id].special = 'boost';
    if (k === 5 && i % 5 === 2) B.nodes[id].special = 'trap';
    if (k === 5 && i % 5 === 0) B.nodes[id].special = 'swap';
    if (k === 7 && i % 7 === 3) { B.nodes[id].special = 'portal'; side.set(id, Math.floor(i / 7)); }
    if (k === 1 && i % 2 === 1) B.nodes[id].special = 'trap';
  });
  const r5 = hexRing(5);
  for (const [id, s] of side) { const [q, r] = r5[5 * ((s + 3) % 6) + 3]; const t = map.get(key(q, r)); if (t !== undefined) B.nodes[id].pair = t; else delete B.nodes[id].special; }
  for (const [k, id] of map) { const [q, r] = k.split(',').map(Number); for (const [dq, dr] of HD) { const o = map.get(key(q + dq, r + dr)); if (o !== undefined) B.link(id, o); } }
  const dist = B.bfs(B.core);
  const cands = hexRing(R + 1).map(([q, r]) => {
    let best = 99; const nb: number[] = [];
    for (const [dq, dr] of HD) { const o = map.get(key(q + dq, r + dr)); if (o !== undefined && dist.has(o)) { nb.push(o); best = Math.min(best, dist.get(o)! + 1); } }
    const [x, y] = hx(q, r);
    return { x, y, nb, ang: Math.atan2(y, x), d: best };
  });
  placeHouses(cands, n, (c, i) => {
    const h = B.addXY(c.x, c.y, { type: 'house', owner: i, r: sz });
    B.houses[i] = h;
    for (const o of c.nb) { B.link(h, o); if (!B.nodes[o].special) B.nodes[o].tint = i; }
  });
  return { houseSize: sz * 1.05, cellSize: sz };
}

const BUILDERS: Record<CoreRunArena, (n: number, B: Builder) => { houseSize: number; cellSize: number }> = { temple, spiral, circuit, garden, hive };
const CACHE = new Map<string, CoreRunBoard>();

/** Build (memoised) the board for an arena and player count (2..8). */
export function coreRunBoard(arena: CoreRunArena, players: number): CoreRunBoard {
  const k = `${arena}:${players}`;
  const hit = CACHE.get(k);
  if (hit) return hit;
  const B = new Builder();
  const { houseSize, cellSize } = BUILDERS[arena](players, B);
  const NN = B.nodes.length, dist: number[][] = [];
  for (let s = 0; s < NN; s++) {
    const d = new Array(NN).fill(99); d[s] = 0;
    const q = [s];
    while (q.length) { const c = q.shift()!; if (c !== s && B.nodes[c].type === 'house') continue; for (const m of B.nodes[c].adj) if (d[m] === 99) { d[m] = d[c] + 1; q.push(m); } }
    dist.push(d);
  }
  const board: CoreRunBoard = { arena, players, nodes: B.nodes, core: B.core, houses: B.houses, rocks: B.rocks, houseSize, cellSize, dist };
  CACHE.set(k, board);
  return board;
}

/** Every move of exactly `steps` tiles from `from` (no U turns unless at a dead end; houses are never entered;
 *  reaching the flag ends the move early). Returns one entry per destination with the path that reaches it. */
export function coreRunMoves(b: CoreRunBoard, from: number, steps: number): { to: number; path: number[] }[] {
  const out = new Map<number, number[]>();
  const enter = (n: number) => b.nodes[n].type !== 'house';
  const rec = (cur: number, prev: number, left: number, path: number[]) => {
    if (cur === b.core && path.length) { const prev = out.get(cur); if (!prev || prev.length > path.length) out.set(cur, path.slice()); return; }
    if (left === 0) { if (!out.has(cur)) out.set(cur, path.slice()); return; }
    let nx = b.nodes[cur].adj.filter((n) => n !== prev && enter(n));
    if (!nx.length) nx = b.nodes[cur].adj.filter(enter);
    for (const n of nx.slice().sort((x, y) => x - y)) { path.push(n); rec(n, cur, left - 1, path); path.pop(); }
  };
  rec(from, -1, steps, []);
  return [...out.entries()].map(([to, path]) => ({ to, path })).sort((x, y) => x.to - y.to);
}

/** Tiles a bumped agent walks back toward its house (shortest route, up to `n` tiles, never into the house). */
export function coreRunPushPath(b: CoreRunBoard, from: number, house: number, n: number): number[] {
  const path: number[] = [];
  let cur = from;
  for (let k = 0; k < n; k++) {
    const nx = b.nodes[cur].adj.filter((m) => b.nodes[m].type !== 'house' && m !== b.core).sort((x, y) => b.dist[x][house] - b.dist[y][house] || x - y)[0];
    if (nx === undefined || b.dist[nx][house] >= b.dist[cur][house]) break;
    path.push(nx); cur = nx;
  }
  return path;
}
