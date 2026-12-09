/**
 * KART RIOT maps: four hand built arenas. Every map is point symmetric around the centre (each piece has a twin at
 * (-x, -z)), so the two Flag Raid bases and every free for all spawn pair are equally fair. The renderer imports the
 * same data, so cover, pads, belts and crates are drawn exactly where the engine has them.
 */
import type { KrMapId, KrStagePlan, KrStageType } from './types';

export type KrBoxKind = 'container' | 'stack' | 'barrier' | 'mesa' | 'sandbag' | 'board' | 'press' | 'girder';
export type KrCircleKind = 'pylon' | 'tank' | 'rock' | 'pillar' | 'vat';
export interface KrBox { id: number; kind: KrBoxKind; x: number; z: number; w: number; d: number; h: number; rot: number }
export interface KrCircle { id: number; kind: KrCircleKind; x: number; z: number; r: number; h: number }
export interface KrPad { id: number; kind: 'jump' | 'boost'; x: number; z: number; r: number; rot: number }
/** conveyor belt: axis aligned rectangle that pushes karts on it along (px, pz) m/s */
export interface KrBelt { id: number; x: number; z: number; w: number; d: number; px: number; pz: number }
export interface KrCrateSpot { id: number; x: number; z: number }
export interface KrSpawn { x: number; z: number; yaw: number }
export interface KrMap {
  id: KrMapId; label: string; W: number; D: number;
  /** lateral tyre grip (ice is low, karts slide) */
  grip: number;
  boxes: KrBox[]; circles: KrCircle[]; pads: KrPad[]; belts: KrBelt[]; crates: KrCrateSpot[];
  bases: [{ x: number; z: number }, { x: number; z: number }];
  spawns: KrSpawn[];
  teamSpawns: [KrSpawn[], KrSpawn[]];
  crown: { x: number; z: number };
}

type HalfBox = [KrBoxKind, number, number, number, number, number, number]; // kind x z w d h rot
type HalfCircle = [KrCircleKind, number, number, number, number]; // kind x z r h
type HalfPad = ['jump' | 'boost', number, number, number, number]; // kind x z r rot
interface Template {
  id: KrMapId; label: string; W: number; D: number; grip: number;
  boxes: HalfBox[]; circles: HalfCircle[]; pads: HalfPad[]; belts: [number, number, number, number, number, number][];
  crates: [number, number][]; spawns: [number, number][]; base: number;
}

const T: Template[] = [
  {
    id: 'docks', label: 'Neon Docks', W: 84, D: 56, grip: 9,
    boxes: [['container', -22, -15, 6.2, 2.5, 2.6, 0], ['container', -22, 15, 6.2, 2.5, 2.6, 0], ['container', -9, -7, 6.2, 2.5, 2.6, Math.PI / 2],
      ['stack', -31, 9, 2.6, 2.6, 2.4, 0], ['stack', -31, -9, 2.6, 2.6, 2.4, 0], ['barrier', -12, 20, 9, 0.9, 1.1, 0]],
    circles: [['pylon', -3, 16, 1, 7], ['pylon', 3, 16, 1, 7], ['tank', -15, -12, 1.8, 3]],
    pads: [['jump', -16, 0, 2.2, 0], ['boost', 0, 22, 1.8, 0]],
    belts: [],
    crates: [[-26, 0], [0, 9], [-14, -21], [-35, -18], [-5, 0]],
    spawns: [[-38, -24], [-38, 24], [-24, -24], [-24, 24], [-38, -8], [-38, 8], [-10, -25], [-10, 25]],
    base: -37,
  },
  {
    id: 'quarry', label: 'Dune Quarry', W: 80, D: 56, grip: 7.5,
    boxes: [['mesa', -12, 7, 9, 2.2, 3.2, 0.5], ['sandbag', -24, -2, 6, 1, 1.1, Math.PI / 2], ['mesa', -26, -18, 8, 2.2, 3, -0.35]],
    circles: [['rock', -18, -9, 2.8, 2.6], ['rock', -5, 19, 2.4, 2.2], ['rock', -30, 18, 2.2, 2.4], ['rock', -3, -21, 1.6, 1.8]],
    pads: [['jump', 0, -13, 2.2, 0], ['boost', -18, 23, 1.8, 0]],
    belts: [],
    crates: [[-31, -8], [-14, -21], [-4, 8], [-22, 13], [-8, -6]],
    spawns: [[-36, -24], [-36, 24], [-20, -25], [-20, 25], [-36, -12], [-36, 12], [-8, -25], [-12, 25]],
    base: -35,
  },
  {
    id: 'rink', label: 'Frost Rink', W: 74, D: 50, grip: 3.4,
    boxes: [['board', 0, -12, 8, 0.8, 1.2, 0], ['board', -22, -10, 0.8, 7, 1.2, 0]],
    circles: [['pillar', -14, -7, 1.4, 4], ['pillar', -14, 7, 1.4, 4], ['pillar', -26, 15, 1.4, 4]],
    pads: [['boost', -6, 20, 1.8, 0], ['jump', -24, 2, 2.2, 0]],
    belts: [],
    crates: [[-30, -8], [-8, -4], [-20, -19], [-18, 19], [-4, 14]],
    spawns: [[-34, -21], [-34, 21], [-20, -22], [-20, 22], [-34, -12], [-34, 12], [-7, -22], [-8, 22]],
    base: -32,
  },
  {
    id: 'foundry', label: 'Sky Foundry', W: 84, D: 56, grip: 8.5,
    boxes: [['press', -20, -8, 4, 4, 3, 0], ['press', -20, 8, 4, 4, 3, 0], ['girder', -6, -18, 12, 1, 1.4, 0]],
    circles: [['vat', -30, -20, 2, 3.5], ['vat', -8, 10, 2, 3.5]],
    pads: [['jump', 0, 21, 2.2, 0], ['boost', -36, -14, 1.8, Math.PI / 2]],
    belts: [[-12, 0, 4, 14, 0, 6]],
    crates: [[-28, -12], [-12, -22], [-4, 0], [-26, 16], [-36, 22]],
    spawns: [[-38, -24], [-38, 24], [-24, -25], [-24, 25], [-38, -6], [-38, 8], [-14, -25], [-12, 25]],
    base: -37,
  },
];

const BASE_OFFSETS: [number, number][] = [[-1, -5], [-1, 5], [3, -11], [3, 11], [5, -3], [5, 3], [-1, -13], [-1, 13]];

function build(t: Template): KrMap {
  let id = 0;
  const neg = (v: number) => -v || 0; // never -0 (JSON round trips)
  const boxes: KrBox[] = [], circles: KrCircle[] = [], pads: KrPad[] = [], belts: KrBelt[] = [], crates: KrCrateSpot[] = [];
  for (const [kind, x, z, w, d, h, rot] of t.boxes) {
    boxes.push({ id: id++, kind, x, z, w, d, h, rot });
    boxes.push({ id: id++, kind, x: neg(x), z: neg(z), w, d, h, rot: rot + Math.PI });
  }
  for (const [kind, x, z, r, h] of t.circles) {
    circles.push({ id: id++, kind, x, z, r, h });
    circles.push({ id: id++, kind, x: neg(x), z: neg(z), r, h });
  }
  for (const [kind, x, z, r, rot] of t.pads) {
    pads.push({ id: id++, kind, x, z, r, rot });
    pads.push({ id: id++, kind, x: neg(x), z: neg(z), r, rot: rot + Math.PI });
  }
  for (const [x, z, w, d, px, pz] of t.belts) {
    belts.push({ id: id++, x, z, w, d, px, pz });
    belts.push({ id: id++, x: neg(x), z: neg(z), w, d, px: neg(px), pz: neg(pz) });
  }
  let c = 0;
  for (const [x, z] of t.crates) { crates.push({ id: c++, x, z }); crates.push({ id: c++, x: neg(x), z: neg(z) }); }
  const face = (x: number, z: number) => Math.atan2(-z, -x);
  const spawns: KrSpawn[] = [];
  for (const [x, z] of t.spawns) { spawns.push({ x, z, yaw: face(x, z) }); spawns.push({ x: neg(x), z: neg(z), yaw: face(-x, -z) }); }
  const team0 = BASE_OFFSETS.map(([ox, oz]) => ({ x: t.base + ox, z: oz, yaw: 0 }));
  const team1 = team0.map((s) => ({ x: neg(s.x), z: neg(s.z), yaw: Math.PI }));
  return { id: t.id, label: t.label, W: t.W, D: t.D, grip: t.grip, boxes, circles, pads, belts, crates, bases: [{ x: t.base, z: 0 }, { x: neg(t.base), z: 0 }], spawns, teamSpawns: [team0, team1], crown: { x: 0, z: 0 } };
}

export const KR_MAPS: Record<KrMapId, KrMap> = Object.fromEntries(T.map((t) => [t.id, build(t)])) as Record<KrMapId, KrMap>;
export const krMap = (id: KrMapId): KrMap => KR_MAPS[id] ?? KR_MAPS.docks;

/* ---------------------------------------------------------------- stage plans per mode */
export const KR_GP_ORDER: { type: KrStageType; map: KrMapId; cap: number }[] = [
  { type: 'brawl', map: 'docks', cap: 75 },
  { type: 'flag', map: 'quarry', cap: 90 },
  { type: 'crown', map: 'rink', cap: 60 },
  { type: 'final', map: 'foundry', cap: 95 },
];

/** stage list of a mode. Grand Prix cuts 16 > 12 > 8 > 4 > 1 and 8 > 6 > 4 > 2 > 1. */
export function krStagePlan(modeId: string, n: number, map: KrMapId): KrStagePlan[] {
  if (modeId.startsWith('gp')) {
    const k1 = Math.max(2, Math.min(n - 1, Math.round(n * 0.75)));
    const k2 = Math.max(2, Math.min(k1 - 1, Math.round(n * 0.5)));
    const k3 = Math.max(2, Math.min(k2 - 1, Math.round(n * 0.25)));
    const keeps = [k1, k2, k3, 1];
    let entrants = n;
    return KR_GP_ORDER.map((s, index) => {
      const p: KrStagePlan = { index, type: s.type, map: s.map, cap: s.cap, entrants, keep: Math.min(keeps[index], Math.max(1, entrants - 1)) };
      entrants = p.keep;
      return p;
    });
  }
  if (modeId.startsWith('ctf')) return [{ index: 0, type: 'flag', map, cap: modeId === 'ctf4v4' ? 180 : 150, entrants: n, keep: n }];
  if (modeId === 'crown') return [{ index: 0, type: 'crown', map, cap: 100, entrants: n, keep: n }];
  return [{ index: 0, type: 'brawl', map, cap: n <= 4 ? 120 : 150, entrants: n, keep: n }];
}

/* ---------------------------------------------------------------- geometry helpers (shared with the renderer) */
/** distance from a point to a box (negative inside) and the outward push normal */
export function krBoxPush(b: { x: number; z: number; w: number; d: number; rot: number }, x: number, z: number): { d: number; nx: number; nz: number } {
  const c = Math.cos(-b.rot), s = Math.sin(-b.rot);
  const lx = (x - b.x) * c - (z - b.z) * s, lz = (x - b.x) * s + (z - b.z) * c;
  const hx = b.w / 2, hz = b.d / 2;
  const qx = Math.max(-hx, Math.min(hx, lx)), qz = Math.max(-hz, Math.min(hz, lz));
  let dx = lx - qx, dz = lz - qz, d = Math.hypot(dx, dz);
  if (d < 1e-6) {
    const ex = hx - Math.abs(lx), ez = hz - Math.abs(lz);
    if (ex < ez) { dx = Math.sign(lx) || 1; dz = 0; d = -ex; } else { dx = 0; dz = Math.sign(lz) || 1; d = -ez; }
  } else { dx /= d; dz /= d; }
  const c2 = Math.cos(b.rot), s2 = Math.sin(b.rot);
  return { d, nx: dx * c2 - dz * s2, nz: dx * s2 + dz * c2 };
}

/** first blocking fraction (0..1) of the segment a to b against cover, or null when clear */
export function krBlocked(m: KrMap, ax: number, az: number, bx: number, bz: number, pad = 0): number | null {
  let best: number | null = null;
  const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz;
  if (L2 < 1e-9) return null;
  for (const c of m.circles) {
    const f = Math.max(0, Math.min(1, ((c.x - ax) * dx + (c.z - az) * dz) / L2));
    const px = ax + dx * f - c.x, pz = az + dz * f - c.z, rr = c.r + pad;
    if (px * px + pz * pz < rr * rr && (best === null || f < best)) best = f;
  }
  const L = Math.sqrt(L2);
  for (const b of m.boxes) {
    // cheap reject: segment far from the box centre
    const f0 = Math.max(0, Math.min(1, ((b.x - ax) * dx + (b.z - az) * dz) / L2));
    if (Math.hypot(ax + dx * f0 - b.x, az + dz * f0 - b.z) > Math.hypot(b.w, b.d) / 2 + pad + 0.1) continue;
    const steps = Math.ceil(L / 0.4);
    for (let i = 1; i <= steps; i++) {
      const f = i / steps;
      if (best !== null && f >= best) break;
      if (krBoxPush(b, ax + dx * f, az + dz * f).d <= pad) { best = f; break; }
    }
  }
  return best;
}

/** clearance from a point to the nearest cover piece or wall (for spawn and pickup checks) */
export function krClearance(m: KrMap, x: number, z: number): number {
  let d = Math.min(m.W / 2 - Math.abs(x), m.D / 2 - Math.abs(z));
  for (const c of m.circles) d = Math.min(d, Math.hypot(x - c.x, z - c.z) - c.r);
  for (const b of m.boxes) d = Math.min(d, krBoxPush(b, x, z).d);
  return d;
}
