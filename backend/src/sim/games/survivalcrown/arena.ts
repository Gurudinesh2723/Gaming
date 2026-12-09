/**
 * SURVIVAL CROWN arenas: one deterministic layout per round, generated from the match seed. Every layout is built from a
 * single seeded sector repeated with rotational symmetry, so no spawn is favoured. The renderer imports the same functions.
 */
import { mulberry32 } from '../../rng';
import { SC_CAP, SC_ROUND_TYPES, type ScRoundPlan, type ScRoundType } from './types';

export type ScCoverKind = 'rock' | 'pillar' | 'crate' | 'container' | 'wall' | 'obelisk';
export interface ScCircle { id: number; kind: ScCoverKind; x: number; z: number; r: number; h: number; rot: number }
export interface ScBox { id: number; kind: ScCoverKind; x: number; z: number; w: number; d: number; h: number; rot: number }
export type ScItem = 'weapon' | 'armor' | 'medkit' | 'shield';
export interface ScPickup { id: number; kind: ScItem; x: number; z: number; at: number }
export interface ScMeteor { id: number; x: number; z: number; r: number; warn: number; impact: number; dmg: number }
export interface ScBeacon { id: number; x: number; z: number; r: number }
export interface ScZoneKey { t: number; r: number; dmg: number }
export interface ScArena {
  round: number; type: ScRoundType; R: number;
  circles: ScCircle[]; boxes: ScBox[];
  pickups: ScPickup[]; meteors: ScMeteor[]; beacons: ScBeacon[];
  zone: ScZoneKey[] | null; crown: { x: number; z: number; r: number } | null;
  spawns: { x: number; z: number; yaw: number }[];
}

/** survivors after each round: 16 > 12 > 8 > 4 > 1, 8 > 6 > 4 > 2 > 1 */
export function scRoundPlan(n: number): ScRoundPlan[] {
  const k1 = Math.max(2, Math.min(n - 1, Math.round(n * 0.75)));
  const k2 = Math.max(2, Math.min(k1 - 1, Math.round(n * 0.5)));
  const k3 = Math.max(2, Math.min(k2 - 1, Math.round(n * 0.25)));
  const keeps = [k1, k2, k3, 1];
  let entrants = n;
  return SC_ROUND_TYPES.map((type, round) => {
    const p = { round, type, entrants, keep: Math.min(keeps[round], Math.max(1, entrants - 1)) };
    entrants = p.keep;
    return p;
  });
}

const RADIUS: Record<ScRoundType, number> = { drop: 36, hunt: 32, shrink: 30, crown: 22 };

export function scArena(seed: number, round: number, entrants: number): ScArena {
  const type = SC_ROUND_TYPES[round];
  const rng = mulberry32(((seed >>> 0) * 2654435761 + (round + 1) * 0x9e3779b9) >>> 0);
  const R = RADIUS[type];
  const sym = type === 'crown' ? 4 : 6;
  const circles: ScCircle[] = [], boxes: ScBox[] = [], pickups: ScPickup[] = [], meteors: ScMeteor[] = [], beacons: ScBeacon[] = [];
  let id = 0;
  const rot = rng() * Math.PI * 2;
  const rotate = (x: number, z: number, k: number) => { const a = (k / sym) * Math.PI * 2 + rot, c = Math.cos(a), s = Math.sin(a); return { x: x * c - z * s, z: x * s + z * c, a }; };
  // one sector of cover, repeated sym times
  const sector: { kind: ScCoverKind; x: number; z: number; r?: number; w?: number; d?: number; h: number; rot: number; box: boolean }[] = [];
  const kinds: Record<ScRoundType, ScCoverKind[]> = { drop: ['rock', 'crate', 'rock'], hunt: ['container', 'wall', 'crate'], shrink: ['pillar', 'obelisk', 'pillar'], crown: ['pillar', 'obelisk'] };
  const count = type === 'crown' ? 2 : 3;
  for (let i = 0; i < count; i++) {
    const kind = kinds[type][i % kinds[type].length];
    const dist = R * (0.28 + 0.52 * ((i + rng() * 0.6) / count));
    const ang = (rng() - 0.5) * (Math.PI / sym) * 1.3;
    const x = Math.cos(ang) * dist, z = Math.sin(ang) * dist;
    if (kind === 'container' || kind === 'wall') sector.push({ kind, x, z, w: kind === 'container' ? 6 : 5, d: kind === 'container' ? 2.4 : 0.9, h: kind === 'container' ? 2.6 : 2.2, rot: rng() * Math.PI, box: true });
    else if (kind === 'crate') sector.push({ kind, x, z, w: 1.8, d: 1.8, h: 1.6, rot: rng() * Math.PI, box: true });
    else sector.push({ kind, x, z, r: kind === 'rock' ? 1.5 + rng() * 1.1 : kind === 'obelisk' ? 1.0 : 1.2, h: kind === 'rock' ? 1.8 + rng() : kind === 'obelisk' ? 5 : 3.4, rot: rng() * Math.PI, box: false });
  }
  for (let k = 0; k < sym; k++) {
    for (const c of sector) {
      const p = rotate(c.x, c.z, k);
      if (c.box) boxes.push({ id: id++, kind: c.kind, x: p.x, z: p.z, w: c.w!, d: c.d!, h: c.h, rot: c.rot + p.a });
      else circles.push({ id: id++, kind: c.kind, x: p.x, z: p.z, r: c.r!, h: c.h, rot: c.rot + p.a });
    }
  }
  // spawns: evenly on a ring, between cover sectors
  const spawnR = type === 'drop' ? R * 0.62 : R * 0.8;
  const spawns = Array.from({ length: entrants }, (_, i) => {
    const a = rot + Math.PI / sym + (i / entrants) * Math.PI * 2;
    return { x: Math.cos(a) * spawnR, z: Math.sin(a) * spawnR, yaw: a + Math.PI };
  });
  // gear: symmetric sets
  const gear: { kind: ScPickup['kind']; d: number; off: number; at: number }[] =
    type === 'drop' ? [{ kind: 'weapon', d: 0.45, off: 0.2, at: 0 }, { kind: 'armor', d: 0.7, off: -0.25, at: 0 }, { kind: 'medkit', d: 0.25, off: 0.5, at: 0 }, { kind: 'shield', d: 0.85, off: 0.45, at: 0 }, { kind: 'weapon', d: 0.12, off: -0.4, at: 18 }]
    : type === 'hunt' ? [{ kind: 'medkit', d: 0.55, off: 0.3, at: 0 }, { kind: 'shield', d: 0.3, off: -0.3, at: 12 }]
    : type === 'shrink' ? [{ kind: 'medkit', d: 0.6, off: 0.35, at: 0 }, { kind: 'shield', d: 0.18, off: 0, at: 22 }, { kind: 'weapon', d: 0.1, off: 0.6, at: 40 }, { kind: 'armor', d: 0.08, off: -0.6, at: 40 }]
    : [{ kind: 'shield', d: 0.55, off: 0.3, at: 20 }];
  for (let k = 0; k < sym; k++) for (const g of gear) {
    const p = rotate(Math.cos(g.off) * R * g.d, Math.sin(g.off) * R * g.d, k);
    pickups.push({ id: pickups.length, kind: g.kind, x: p.x, z: p.z, at: g.at });
  }
  // drop zone meteors: deterministic schedule, each lands on a seeded spot, warned 1.8 s ahead
  if (type === 'drop') {
    let t = 9;
    for (let m = 0; t < SC_CAP.drop - 2; m++) {
      const a = rng() * Math.PI * 2, d = Math.sqrt(rng()) * R * 0.85;
      meteors.push({ id: m, x: Math.cos(a) * d, z: Math.sin(a) * d, r: 3.4, warn: t - 1.8, impact: t, dmg: 42 });
      t += 1.6 + rng() * 1.4;
    }
  }
  if (type === 'hunt') for (let k = 0; k < 3; k++) { const p = rotate(R * 0.42, 0, k * 2); beacons.push({ id: k, x: p.x, z: p.z, r: 3.2 }); }
  const zone: ScZoneKey[] | null = type === 'shrink'
    ? [{ t: 0, r: R, dmg: 6 }, { t: 12, r: R, dmg: 6 }, { t: 26, r: R * 0.62, dmg: 8 }, { t: 40, r: R * 0.62, dmg: 9 }, { t: 54, r: R * 0.3, dmg: 12 }, { t: 66, r: 4.5, dmg: 16 }]
    : type === 'crown' ? [{ t: 0, r: R, dmg: 6 }, { t: 20, r: R, dmg: 6 }, { t: 45, r: R * 0.55, dmg: 9 }, { t: 70, r: 5, dmg: 15 }, { t: 85, r: 3.2, dmg: 25 }]
    : null;
  return { round, type, R, circles, boxes, pickups, meteors, beacons, zone, crown: type === 'crown' ? { x: 0, z: 0, r: 2.6 } : null, spawns };
}

export function scZoneAt(a: ScArena, t: number): { r: number; dmg: number } | null {
  const z = a.zone;
  if (!z) return null;
  if (t <= z[0].t) return { r: z[0].r, dmg: z[0].dmg };
  for (let i = 1; i < z.length; i++) if (t <= z[i].t) { const f = (t - z[i - 1].t) / (z[i].t - z[i - 1].t); return { r: z[i - 1].r + (z[i].r - z[i - 1].r) * f, dmg: z[i - 1].dmg + (z[i].dmg - z[i - 1].dmg) * f }; }
  const l = z[z.length - 1];
  return { r: l.r, dmg: l.dmg };
}

/** distance from a point to a box (0 inside) and the outward push direction */
export function boxPush(b: ScBox, x: number, z: number): { d: number; nx: number; nz: number } {
  const c = Math.cos(-b.rot), s = Math.sin(-b.rot);
  const lx = (x - b.x) * c - (z - b.z) * s, lz = (x - b.x) * s + (z - b.z) * c;
  const hx = b.w / 2, hz = b.d / 2;
  const qx = Math.max(-hx, Math.min(hx, lx)), qz = Math.max(-hz, Math.min(hz, lz));
  let dx = lx - qx, dz = lz - qz, d = Math.hypot(dx, dz);
  if (d < 1e-6) {
    // inside: push out of the nearest face
    const ex = hx - Math.abs(lx), ez = hz - Math.abs(lz);
    if (ex < ez) { dx = Math.sign(lx) || 1; dz = 0; d = -ex; } else { dx = 0; dz = Math.sign(lz) || 1; d = -ez; }
  } else { dx /= d; dz /= d; }
  // back to world
  const c2 = Math.cos(b.rot), s2 = Math.sin(b.rot);
  return { d, nx: dx * c2 - dz * s2, nz: dx * s2 + dz * c2 };
}

/** does the segment a to b pass through cover? (line of sight, bolts) returns the blocking distance fraction or null */
export function scBlocked(a: ScArena, ax: number, az: number, bx: number, bz: number): number | null {
  let best: number | null = null;
  const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz;
  if (L2 < 1e-9) return null;
  for (const c of a.circles) {
    const f = Math.max(0, Math.min(1, ((c.x - ax) * dx + (c.z - az) * dz) / L2));
    const px = ax + dx * f - c.x, pz = az + dz * f - c.z;
    if (px * px + pz * pz < c.r * c.r && (best === null || f < best)) best = f;
  }
  for (const b of a.boxes) {
    // sample the segment against the box (cheap and deterministic)
    const steps = Math.ceil(Math.sqrt(L2) / 0.5);
    for (let i = 1; i <= steps; i++) {
      const f = i / steps;
      if (best !== null && f >= best) break;
      if (boxPush(b, ax + dx * f, az + dz * f).d <= 0) { best = f; break; }
    }
  }
  return best;
}
