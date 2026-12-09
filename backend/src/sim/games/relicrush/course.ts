/**
 * RELIC RUSH courses: stage plan, seeded route walk on a grid (every stage a new layout), causeway geometry with
 * fillet corners (`pathPos`), obstacle rows, coins, pickups and venue specials. Pure and deterministic: the web client
 * calls the same functions to draw the course the server simulates.
 */
import { mulberry32, type Rng } from '../../rng';
import {
  RR_CELL, RR_FILLET, RR_KIND_LABEL, RR_LANE_W, RR_STAGE_SPEEDUP, RR_V0, RR_ACCEL, RR_VMAX,
  type RrCell, type RrCoinRun, type RrCourse, type RrGust, type RrKind, type RrPickup, type RrRow, type RrRowKind, type RrSeg,
  type RrStagePlan, type RrZone, type RrItem,
} from './types';

const r2 = (v: number) => Math.round(v * 100) / 100 || 0;
const pick = <T,>(rng: Rng, a: readonly T[]): T => a[Math.floor(rng() * a.length) % a.length];
const HALF_PI = Math.PI / 2;

/* ---------------------------------------------------------------- stage plan */
/**
 * Entrants per stage: n, then 8, 6, 4 (each smaller than the one before); the last stage is the Sky Citadel final.
 * 16 runners: Jungle 16 to 8, Desert 8 to 6, Ice 6 to 4, Sky Citadel final of 4. 8 runners: two of the three early
 * venues (seeded), then the final. Fewer than 5 runners race the final only.
 */
export function stagePlan(n: number, seed: number): RrStagePlan[] {
  const counts = [n];
  for (const k of [8, 6, 4]) if (k < counts[counts.length - 1]) counts.push(k);
  const pre = counts.length - 1;
  const early: RrKind[] = ['jungle', 'desert', 'ice'];
  let kinds: RrKind[];
  if (pre >= 3) kinds = early.slice(0, pre);
  else {
    const rng = mulberry32(((seed >>> 0) ^ 0x5eed12) >>> 0);
    const pool = early.slice();
    while (pool.length > pre) pool.splice(Math.floor(rng() * pool.length), 1);
    kinds = pool;
  }
  const plan: RrStagePlan[] = [];
  for (let i = 0; i < pre; i++) plan.push({ stage: i, kind: kinds[i], entrants: counts[i], quota: counts[i + 1], final: false, title: i === 0 ? 'Opening run' : i === pre - 1 ? 'Semi final run' : 'Knockout run' });
  const last = counts[counts.length - 1];
  plan.push({ stage: pre, kind: 'sky', entrants: last, quota: last, final: true, title: 'Final' });
  return plan;
}

/** pace of a stage (m/s) at race time tr */
export function paceAt(stage: number, tr: number): number {
  return Math.min(RR_VMAX, RR_V0 * (1 + RR_STAGE_SPEEDUP * stage) + RR_ACCEL * Math.max(0, tr));
}

/* ---------------------------------------------------------------- route walk */
const DIRS: [number, number][] = [[1, 0], [0, 1], [-1, 0], [0, -1]];
interface Walk { cells: [number, number][]; dirs: number[] }

function walkRoute(rng: Rng, cols: number, rows: number, target: number): Walk {
  const inside = (c: number, r: number) => c >= 0 && r >= 0 && c < cols && r < rows;
  // start on a boundary cell, heading inward
  const starts: { c: number; r: number; d: number }[] = [];
  for (let c = 0; c < cols; c++) { starts.push({ c, r: 0, d: 1 }); starts.push({ c, r: rows - 1, d: 3 }); }
  for (let r = 1; r < rows - 1; r++) { starts.push({ c: 0, r, d: 0 }); starts.push({ c: cols - 1, r, d: 2 }); }
  let best: Walk = { cells: [], dirs: [] };
  for (let attempt = 0; attempt < 40 && best.cells.length < target; attempt++) {
    const st = pick(rng, starts);
    const seen = new Set<number>([st.c * 100 + st.r]);
    const cells: [number, number][] = [[st.c, st.r]];
    const dirs: number[] = [st.d];
    let budget = 4000;
    const okEnd = () => {
      const [c, r] = cells[cells.length - 1];
      const d = DIRS[dirs[dirs.length - 1]];
      const nc = c + d[0], nr = r + d[1];
      return !inside(nc, nr) || !seen.has(nc * 100 + nr);
    };
    const dfs = (): boolean => {
      if (cells.length >= target && okEnd()) return true;
      if (--budget <= 0) return false;
      const [c, r] = cells[cells.length - 1];
      const cur = dirs[dirs.length - 1];
      // the first two steps run straight (start straight); then prefer straight 55%, else turn
      const legLen = (() => { let k = 0; for (let i = dirs.length - 1; i >= 0 && dirs[i] === cur; i--) k++; return k; })();
      const order: number[] = [];
      const turns = rng() < 0.5 ? [(cur + 1) % 4, (cur + 3) % 4] : [(cur + 3) % 4, (cur + 1) % 4];
      if (cells.length < 3 || (legLen < 4 && rng() < 0.55)) order.push(cur, ...turns);
      else order.push(...turns, cur);
      for (const d of order) {
        if (cells.length < 3 && d !== cur) continue;
        const nc = c + DIRS[d][0], nr = r + DIRS[d][1];
        if (!inside(nc, nr) || seen.has(nc * 100 + nr)) continue;
        seen.add(nc * 100 + nr); cells.push([nc, nr]); dirs.push(d);
        if (dfs()) return true;
        if (cells.length > best.cells.length && okEnd()) best = { cells: cells.slice(), dirs: dirs.slice() };
        seen.delete(nc * 100 + nr); cells.pop(); dirs.pop();
      }
      return false;
    };
    if (dfs()) return { cells, dirs };
  }
  return best;
}

/* ---------------------------------------------------------------- geometry */
const rightOf = (dx: number, dz: number): [number, number] => [-dz, dx];

function buildSegs(pts: [number, number][], fillet: number): { segs: RrSeg[]; length: number; corners: { s: number; turn: 1 | -1; arcLen: number }[] } {
  const segs: RrSeg[] = [];
  const corners: { s: number; turn: 1 | -1; arcLen: number }[] = [];
  let s = 0;
  let px = pts[0][0], pz = pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    const [cx, cz] = pts[i];
    const L = Math.hypot(cx - px, cz - pz);
    const dx = (cx - px) / L, dz = (cz - pz) / L;
    const last = i === pts.length - 1;
    const lineLen = last ? Math.hypot(cx - px, cz - pz) : Math.hypot(cx - px, cz - pz) - fillet;
    segs.push({ k: 'line', s0: r2(s), s1: r2(s + lineLen), x: r2(px), z: r2(pz), dx, dz });
    s += lineLen;
    if (last) break;
    const [nx, nz] = pts[i + 1];
    const L2 = Math.hypot(nx - cx, nz - cz);
    const ox = (nx - cx) / L2, oz = (nz - cz) / L2;
    const [rx, rz] = rightOf(dx, dz);
    const turn: 1 | -1 = Math.abs(ox - rx) + Math.abs(oz - rz) < 1e-6 ? 1 : -1;
    const ax = cx - dx * fillet, az = cz - dz * fillet;
    const Ox = ax + ox * fillet, Oz = az + oz * fillet;
    const bx = cx + ox * fillet, bz = cz + oz * fillet;
    const a0 = Math.atan2(az - Oz, ax - Ox);
    const sweep: 1 | -1 = (ax - Ox) * (bz - Oz) - (az - Oz) * (bx - Ox) > 0 ? 1 : -1;
    const arcLen = fillet * HALF_PI;
    corners.push({ s: r2(s), turn, arcLen });
    segs.push({ k: 'arc', s0: r2(s), s1: r2(s + arcLen), cx: r2(Ox), cz: r2(Oz), r: fillet, a0, turn: sweep });
    s += arcLen;
    px = bx; pz = bz;
  }
  return { segs, length: s, corners };
}

export interface PathPose { x: number; z: number; yaw: number; dx: number; dz: number }

/** world position of a point `lane` lanes (float) right of the centre line at distance s (clamped to the causeway) */
export function pathPos(c: Pick<RrCourse, 'segs' | 'sMin'>, s: number, lane: number, out: PathPose = { x: 0, z: 0, yaw: 0, dx: 0, dz: 1 }): PathPose {
  const segs = c.segs;
  let lo = 0, hi = segs.length - 1;
  const ss = s - c.sMin;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (segs[m].s0 <= ss) lo = m; else hi = m - 1; }
  const g = segs[lo];
  let x: number, z: number, dx: number, dz: number;
  if (g.k === 'line') {
    const u = ss - g.s0;
    x = g.x + g.dx * u; z = g.z + g.dz * u; dx = g.dx; dz = g.dz;
  } else {
    const u = Math.max(0, Math.min(g.s1 - g.s0, ss - g.s0));
    const a = g.a0 + g.turn * (u / g.r);
    x = g.cx + g.r * Math.cos(a); z = g.cz + g.r * Math.sin(a);
    dx = -g.turn * Math.sin(a); dz = g.turn * Math.cos(a);
  }
  const [rx, rz] = rightOf(dx, dz);
  out.x = x + rx * lane * RR_LANE_W; out.z = z + rz * lane * RR_LANE_W;
  out.dx = dx; out.dz = dz; out.yaw = Math.atan2(dx, dz);
  return out;
}

/** 1 while a gust blows, else 0 */
export function gustOn(g: RrGust, t: number): boolean {
  const f = t / g.period + g.phase;
  return f - Math.floor(f) < g.duty;
}
/** seconds until the gust toggles */
export function gustToggleIn(g: RrGust, t: number): number {
  const f = t / g.period + g.phase;
  const fr = f - Math.floor(f);
  return (fr < g.duty ? g.duty - fr : 1 - fr) * g.period;
}

export const inZone = (zs: RrZone[], s: number) => zs.some((z) => s >= z.s0 && s <= z.s1);

/* ---------------------------------------------------------------- course */
interface KindSpec { cols: number; rows: number; cells: number; gapMin: number; gapMax: number; weights: Partial<Record<RrRowKind, number>> }
const KIND_SPEC: Record<RrKind, KindSpec> = {
  jungle: { cols: 6, rows: 5, cells: 23, gapMin: 15, gapMax: 22, weights: { log: 3, vines: 3, blockade: 3, mixed: 3, bridge: 2, split: 2, arch: 1 } },
  desert: { cols: 7, rows: 4, cells: 23, gapMin: 14, gapMax: 21, weights: { drift: 3, arch: 2, blockade: 3, mixed: 3, pillar: 4, bridge: 2, split: 1 } },
  ice: { cols: 5, rows: 5, cells: 22, gapMin: 13, gapMax: 20, weights: { drift: 2, arch: 3, blockade: 2, mixed: 4, icicle: 4, bridge: 2, split: 2 } },
  sky: { cols: 6, rows: 5, cells: 25, gapMin: 13, gapMax: 19, weights: { log: 2, arch: 2, blockade: 2, mixed: 4, bridge: 3, split: 3, crumble: 4 } },
};

const LANES: (-1 | 0 | 1)[] = [-1, 0, 1];

function rowCells(rng: Rng, kind: RrRowKind, level: number): [RrCell, RrCell, RrCell] {
  const one = (c: RrCell, other: RrCell): [RrCell, RrCell, RrCell] => { const a: [RrCell, RrCell, RrCell] = [other, other, other]; a[Math.floor(rng() * 3) % 3] = c; return a; };
  switch (kind) {
    case 'log': case 'drift': return rng() < 0.25 + level * 0.1 ? one('high', 'low') : ['low', 'low', 'low'];
    case 'vines': case 'arch': return rng() < 0.3 + level * 0.1 ? one('low', 'high') : one('open', 'high');
    case 'blockade': return one('open', 'block');
    case 'bridge': return ['gap', 'gap', 'gap'];
    case 'split': { const a = one('open', 'gap'); if (rng() < 0.35) a[a.indexOf('open')] = 'low'; return a; }
    case 'mixed': {
      const pool: RrCell[] = ['block', 'low', 'high', level > 1 ? 'gap' : 'block'];
      const a = [pick(rng, pool), pick(rng, pool), pick(rng, pool)] as [RrCell, RrCell, RrCell];
      if (a.filter((c) => c === 'block').length === 3) a[Math.floor(rng() * 3) % 3] = pick(rng, ['low', 'high', 'open'] as RrCell[]);
      if (new Set(a).size === 1) a[Math.floor(rng() * 3) % 3] = 'block';
      if (!a.some((c) => c !== 'block')) a[1] = 'open';
      return a;
    }
    case 'pillar': case 'icicle': return rng() < 0.4 ? one('low', 'open') : ['open', 'open', 'open'];
    case 'crumble': return ['open', 'open', 'open'];
    default: return ['open', 'open', 'open'];
  }
}

export function generateCourse(seed: number, p: RrStagePlan): RrCourse {
  const rng = mulberry32(((seed >>> 0) * 2654435761 + (p.stage + 1) * 0x9e3779b9 + 0x7e1c) >>> 0);
  const spec = KIND_SPEC[p.kind];
  const C = RR_CELL;
  const walk = walkRoute(rng, spec.cols, spec.rows, spec.cells + (p.final ? 2 : 0));
  const cx = (c: number) => (c - (spec.cols - 1) / 2) * C, cz = (r: number) => (r - (spec.rows - 1) / 2) * C;
  const d0 = DIRS[walk.dirs[0]], dL = DIRS[walk.dirs[walk.dirs.length - 1]];
  const START_EXT = 26, END_EXT = 20;
  const pts: [number, number][] = [[cx(walk.cells[0][0]) - d0[0] * START_EXT, cz(walk.cells[0][1]) - d0[1] * START_EXT]];
  for (let i = 0; i < walk.cells.length; i++) {
    const [c, r] = walk.cells[i];
    const dIn = walk.dirs[i], dOut = i + 1 < walk.dirs.length ? walk.dirs[i + 1] : dIn;
    if (i === 0 || dIn !== dOut) pts.push([cx(c), cz(r)]);
  }
  const [lc, lr] = walk.cells[walk.cells.length - 1];
  pts.push([cx(lc) + dL[0] * END_EXT, cz(lr) + dL[1] * END_EXT]);
  // drop the first cell point if it is not a corner (straight start)
  const clean: [number, number][] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = clean[clean.length - 1], b = pts[i], c = pts[i + 1];
    const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(cr) > 1e-6) clean.push(b);
  }
  clean.push(pts[pts.length - 1]);
  const geo = buildSegs(clean, RR_FILLET);
  const sMin = -START_EXT;
  // shift s so the first cell centre is s = 0
  const segs = geo.segs.map((g) => g);
  const sMax = r2(geo.length + sMin);
  const finish = r2(sMax - 10);
  const corners = geo.corners.map((k) => ({ ...k, s: r2(k.s + sMin) }));
  const level = p.stage + (p.final ? 1 : 0);

  const rows: RrRow[] = [];
  const coins: RrCoinRun[] = [];
  const items: RrPickup[] = [];
  const gusts: RrGust[] = [];
  const sand: RrZone[] = [];
  const slick: RrZone[] = [];
  let id = 1;
  // straights between corners
  const straights: { a: number; b: number }[] = [];
  let prev = 6; // obstacles begin a few metres after the start line
  for (const k of corners) { straights.push({ a: prev, b: k.s - 7 }); prev = k.s + k.arcLen + 5; }
  straights.push({ a: prev, b: finish - 8 });

  // venue zones
  for (const st of straights) {
    const len = st.b - st.a;
    if (p.kind === 'desert' && len > 30 && rng() < 0.55 && sand.length < 3) { const z0 = st.a + 4; sand.push({ s0: r2(z0), s1: r2(z0 + Math.min(24, len - 14)) }); }
    if (p.kind === 'ice' && len > 22 && rng() < 0.6 && slick.length < 4) { const z0 = st.a + rng() * Math.max(1, len - 22); slick.push({ s0: r2(z0), s1: r2(z0 + 20) }); }
    if (p.kind === 'sky' && len > 22 && rng() < 0.5 && gusts.length < 4) {
      const z0 = st.a + rng() * Math.max(1, len - 22);
      gusts.push({ id: id++, s0: r2(z0), s1: r2(z0 + 20), dir: rng() < 0.5 ? -1 : 1, period: r2(4 + rng() * 2.5), duty: 0.3, phase: r2(rng()) });
    }
  }
  const kinds = Object.entries(spec.weights) as [RrRowKind, number][];
  const totalW = kinds.reduce((a, [, w]) => a + w, 0);
  const drawKind = (): RrRowKind => { let u = rng() * totalW; for (const [k, w] of kinds) { u -= w; if (u <= 0) return k; } return kinds[0][0]; };
  const tighten = Math.max(0.78, 1 - level * 0.06);

  for (const st of straights) {
    let s = st.a + spec.gapMin * 0.4 * rng();
    while (s <= st.b) {
      if (inZone(sand, s)) { s = Math.max(...sand.filter((z) => s >= z.s0 && s <= z.s1).map((z) => z.s1)) + 6; continue; }
      const kind = drawKind();
      const row: RrRow = { id: id++, s: r2(s), kind, lanes: rowCells(rng, kind, level) };
      if (kind === 'pillar' || kind === 'icicle') {
        row.topple = { lane: pick(rng, LANES), dist: kind === 'pillar' ? 22 : 18, delay: kind === 'pillar' ? 0.9 : 0.7, becomes: kind === 'pillar' ? 'block' : 'low' };
        const li = row.topple.lane + 1;
        if (row.lanes[li] !== 'open') row.lanes[li] = 'open';
      }
      if (kind === 'crumble') row.crumble = { lane: pick(rng, LANES), holds: 1 + Math.floor(rng() * 3) };
      rows.push(row);
      s += (spec.gapMin + rng() * (spec.gapMax - spec.gapMin)) * tighten;
    }
  }
  // every venue shows its signature hazard at least twice
  const sig: RrRowKind | null = p.kind === 'desert' ? 'pillar' : p.kind === 'ice' ? 'icicle' : p.kind === 'sky' ? 'crumble' : null;
  if (sig) {
    let have = rows.filter((r) => r.kind === sig).length;
    const cands = rows.filter((r) => r.kind === 'log' || r.kind === 'drift' || r.kind === 'arch' || r.kind === 'mixed');
    while (have < 2 && cands.length) {
      const row = cands.splice(Math.floor(rng() * cands.length) % cands.length, 1)[0];
      row.kind = sig; row.lanes = rowCells(rng, sig, level);
      if (sig === 'crumble') row.crumble = { lane: pick(rng, LANES), holds: 1 + Math.floor(rng() * 3) };
      else { row.topple = { lane: pick(rng, LANES), dist: sig === 'pillar' ? 22 : 18, delay: sig === 'pillar' ? 0.9 : 0.7, becomes: sig === 'pillar' ? 'block' : 'low' }; row.lanes[row.topple.lane + 1] = 'open'; }
      have++;
    }
  }
  if (p.kind === 'ice' && !slick.length) { const st = straights.reduce((m, x) => (x.b - x.a > m.b - m.a ? x : m), straights[0]); slick.push({ s0: r2(st.a), s1: r2(Math.min(st.b, st.a + 20)) }); }
  if (p.kind === 'desert' && !sand.length) { const st = straights.reduce((m, x) => (x.b - x.a > m.b - m.a ? x : m), straights[0]); if (st.b - st.a > 20) { const z = { s0: r2(st.a + 2), s1: r2(st.a + 2 + Math.min(20, st.b - st.a - 6)) }; sand.push(z); for (let i = rows.length - 1; i >= 0; i--) if (rows[i].s >= z.s0 - 2 && rows[i].s <= z.s1 + 2) rows.splice(i, 1); } }

  // corners (with the odd shortcut plank on the inner lane)
  for (const k of corners) {
    const plank = rng() < 0.4 ? { holds: 1 + Math.floor(rng() * 3), gain: 5 } : undefined;
    rows.push({ id: id++, s: k.s, kind: 'corner', lanes: ['open', 'open', 'open'], turn: k.turn, ...(plank ? { plank } : {}) });
  }
  rows.sort((a, b) => a.s - b.s || a.id - b.id);
  // coin runs between rows, pickups now and then
  const anchors = [0, ...rows.map((r) => r.s), finish];
  const ITEMS: RrItem[] = ['dash', 'shield', 'magnet'];
  let sinceItem = 0;
  for (let i = 0; i + 1 < anchors.length; i++) {
    const a = anchors[i] + 3, b = anchors[i + 1] - 4;
    if (b - a < 6) continue;
    const isCorner = rows.find((r) => r.s === anchors[i + 1])?.kind === 'corner' || rows.find((r) => r.s === anchors[i])?.kind === 'corner';
    if (isCorner && b - a < 10) continue;
    if (rng() < 0.85) {
      const n = Math.max(3, Math.min(8, Math.floor((b - a) / 2.2)));
      coins.push({ id: id++, s0: r2(a + rng() * Math.max(0, b - a - n * 2.2)), lane: pick(rng, LANES), n, gap: 2.2 });
    }
    sinceItem += b - a;
    if (sinceItem > 45 && rng() < 0.6) {
      sinceItem = 0;
      items.push({ id: id++, s: r2((a + b) / 2), lane: pick(rng, LANES), item: pick(rng, ITEMS) });
    }
  }
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [x, z] of clean) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  return {
    stage: p.stage, kind: p.kind, label: RR_KIND_LABEL[p.kind], final: p.final, gridCols: spec.cols, gridRows: spec.rows, cell: C,
    pts: clean.map(([x, z]) => [r2(x), r2(z)]), segs, sMin, sMax, finish, rows, coins, items, gusts, sand, slick,
    bounds: { x0: r2(x0 - 6), x1: r2(x1 + 6), z0: r2(z0 - 6), z1: r2(z1 + 6) },
  };
}

/** passable move per cell (null = cannot pass) */
export function cellNeeds(c: RrCell): RrMoveNeed {
  return c === 'open' ? 'run' : c === 'low' ? 'jump' : c === 'high' ? 'slide' : c === 'gap' ? 'jump' : null;
}
export type RrMoveNeed = 'run' | 'jump' | 'slide' | null;
