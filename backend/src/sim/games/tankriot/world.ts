/**
 * TANK RIOT world: seeded terrain + structures, crater deformation, ballistic / laser traces and driving.
 * Pure and deterministic. Shared by the match engine, the built-in strategies and the web renderer
 * (which rebuilds the terrain from the replay's initial heightmap plus `crater` events).
 */
import { mulberry32 } from '../../rng';
import {
  TR_BARREL, TR_CLIMB_STEP, TR_COLS, TR_DX, TR_GRAVITY, TR_HIT_R, TR_HIT_Y, TR_LASER_RANGE, TR_MAX_FLIGHT, TR_MAX_SPEED,
  TR_PIVOT_Y, TR_SIM_DT, TR_TANK_HALF, TR_WIDTH, TR_WIND_ACCEL, type TrStructure, type TrWeaponDef,
} from './types';

export interface TrTankLite { x: number; y: number; alive: boolean; team: number }
export interface TrWorld { h: number[]; structures: TrStructure[]; tanks: TrTankLite[] }

/* ---------------------------------------------------------------- terrain */
export function terrainAt(h: ArrayLike<number>, x: number): number {
  const f = Math.max(0, Math.min(TR_COLS - 1, x / TR_DX));
  const i = Math.min(TR_COLS - 2, Math.floor(f));
  const u = f - i;
  return h[i] + (h[i + 1] - h[i]) * u;
}

const intact = (s: TrStructure) => s.hp > 0;

/** Highest standable surface at x for something whose base is at about yRef (platform tops at or below yRef + 0.6 count). */
export function surfaceAt(w: { h: ArrayLike<number>; structures: TrStructure[] }, x: number, yRef: number): number {
  let g = terrainAt(w.h, x);
  for (const s of w.structures) if (intact(s) && x >= s.x0 && x <= s.x1 && s.top <= yRef + 0.6 && s.top > g) g = s.top;
  return g;
}

/** Hull tilt (radians) from the surface under both tracks. */
export function tiltAt(w: { h: ArrayLike<number>; structures: TrStructure[] }, x: number, y: number): number {
  const a = surfaceAt(w, x - 1.2, y + 0.8), b = surfaceAt(w, x + 1.2, y + 0.8);
  return Math.max(-0.6, Math.min(0.6, Math.atan2(b - a, 2.4)));
}

/** Removes a disc of radius r around (cx, cy) from the heightmap (soil above a buried blast slumps in). */
export function applyCrater(h: number[], cx: number, cy: number, r: number): void {
  if (!(r > 0)) return;
  const i0 = Math.max(0, Math.ceil((cx - r) / TR_DX)), i1 = Math.min(TR_COLS - 1, Math.floor((cx + r) / TR_DX));
  for (let i = i0; i <= i1; i++) {
    const dx = i * TR_DX - cx;
    const s = Math.sqrt(Math.max(0, r * r - dx * dx));
    const lo = cy - s, hi = cy + s;
    if (h[i] > lo) h[i] = h[i] <= hi ? lo : h[i] - (hi - lo);
    if (h[i] < 0.5) h[i] = 0.5;
    h[i] = Math.round(h[i] * 1000) / 1000;
  }
}

/* ---------------------------------------------------------------- arena generation */
export interface TrArena { h: number[]; structures: TrStructure[]; spawns: number[] }

/**
 * Seeded battlefield: layered hills and valleys, flat pads under each spawn, and 1..3 destructible structures
 * between the spawns. `teams[slot]` decides sides in team modes (team 0 left, team 1 right, mirrored by seed).
 */
export function generateArena(seed: number, teams: number[]): TrArena {
  const rng = mulberry32((seed >>> 0) ^ 0x7a4c51d3);
  const n = teams.length;
  const h: number[] = new Array(TR_COLS);
  const base = 13 + rng() * 5;
  const layers = [
    { f: 1 + rng() * 0.6, a: 6 + rng() * 4 },
    { f: 2.2 + rng() * 0.8, a: 3.5 + rng() * 2.5 },
    { f: 4.5 + rng() * 1.2, a: 1.5 + rng() * 1.5 },
    { f: 9 + rng() * 3, a: 0.5 + rng() * 0.7 },
  ].map((l) => ({ ...l, p: rng() * Math.PI * 2 }));
  const bumps = Array.from({ length: 1 + Math.floor(rng() * 3) }, () => ({ x: 14 + rng() * (TR_WIDTH - 28), a: (rng() < 0.55 ? 1 : -1) * (5 + rng() * 6), w: 6 + rng() * 9 }));
  for (let i = 0; i < TR_COLS; i++) {
    const x = i * TR_DX, u = x / TR_WIDTH;
    let y = base;
    for (const l of layers) y += l.a * Math.sin(Math.PI * 2 * l.f * u + l.p);
    for (const b of bumps) y += b.a * Math.exp(-((x - b.x) ** 2) / (2 * b.w * b.w));
    h[i] = Math.max(4, Math.min(36, y));
  }
  // spawn positions
  const xs: number[] = [];
  const margin = n <= 2 ? 14 : 9;
  for (let k = 0; k < n; k++) xs.push(n === 1 ? TR_WIDTH / 2 : margin + ((TR_WIDTH - 2 * margin) * k) / (n - 1) + (rng() - 0.5) * 6);
  const order = spawnOrder(teams, rng);
  const spawns: number[] = new Array(n);
  order.forEach((slot, k) => (spawns[slot] = Math.round(xs[k] * 10) / 10));
  // flat pads under spawns
  for (const sx of spawns) {
    const i0 = Math.round((sx - 2.5) / TR_DX), i1 = Math.round((sx + 2.5) / TR_DX);
    let m = 0, c = 0;
    for (let i = Math.max(0, i0); i <= Math.min(TR_COLS - 1, i1); i++) { m += h[i]; c++; }
    m /= Math.max(1, c);
    for (let i = 0; i < TR_COLS; i++) {
      const d = Math.abs(i * TR_DX - sx);
      const k = d < 2.5 ? 1 : d < 6 ? 1 - (d - 2.5) / 3.5 : 0;
      if (k > 0) h[i] = h[i] + (m - h[i]) * k * k * (3 - 2 * k);
    }
  }
  for (let i = 0; i < TR_COLS; i++) h[i] = Math.round(h[i] * 1000) / 1000;
  // structures between neighbouring spawns
  const sorted = spawns.slice().sort((a, b) => a - b);
  const mids: number[] = [];
  for (let k = 0; k + 1 < sorted.length; k++) mids.push((sorted[k] + sorted[k + 1]) / 2 + (rng() - 0.5) * 8);
  if (n <= 2) mids.push(rng() < 0.5 ? (sorted[0] + mids[0]) / 2 + 6 : (sorted[sorted.length - 1] + mids[0]) / 2 - 6);
  const structures: TrStructure[] = [];
  for (const mx of mids.slice(0, 3)) {
    const kind = rng() < 0.5 ? 'pylon' : 'bunker';
    const wdt = kind === 'pylon' ? 2.4 + rng() * 0.8 : 6 + rng() * 2;
    const x0 = Math.round((mx - wdt / 2) * 10) / 10, x1 = Math.round((mx + wdt / 2) * 10) / 10;
    if (spawns.some((s) => s > x0 - 5 && s < x1 + 5)) continue;
    if (structures.some((s) => x0 < s.x1 + 4 && x1 > s.x0 - 4)) continue;
    let lo = Infinity, hi = -Infinity;
    for (let x = x0; x <= x1 + 1e-9; x += TR_DX) { const y = terrainAt(h, x); lo = Math.min(lo, y); hi = Math.max(hi, y); }
    const ht = kind === 'pylon' ? 8 + rng() * 4 : 4.5 + rng() * 1.5;
    structures.push({ id: structures.length, kind, x0, x1, base: Math.round((lo - 1) * 100) / 100, top: Math.round((hi + ht) * 100) / 100, hp: kind === 'pylon' ? 60 : 90 });
  }
  return { h, structures, spawns };
}

function spawnOrder(teams: number[], rng: () => number): number[] {
  const n = teams.length;
  const ids = [...new Set(teams)];
  const slots = teams.map((_, i) => i);
  if (ids.length === n) {
    // FFA / duel: seeded shuffle
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); const t = slots[i]; slots[i] = slots[j]; slots[j] = t; }
    return slots;
  }
  // team modes: each team holds one side
  const flip = rng() < 0.5;
  const sortedTeams = ids.slice().sort((a, b) => (flip ? b - a : a - b));
  return sortedTeams.flatMap((t) => slots.filter((s) => teams[s] === t));
}

/* ---------------------------------------------------------------- ballistics */
export interface TrProjectile { x: number; y: number; vx: number; vy: number; w: TrWeaponDef; age: number; owner: number; bomblet?: boolean }
export type TrHit = { kind: 'terrain' | 'tank' | 'structure' | 'out' | 'timeout'; x: number; y: number; tank?: number; structure?: number };

export function muzzle(x: number, y: number, angleRad: number) {
  return { x: x + Math.cos(angleRad) * TR_BARREL, y: y + TR_PIVOT_Y + Math.sin(angleRad) * TR_BARREL };
}

export function launch(w: TrWeaponDef, x: number, y: number, angleDeg: number, power: number, powerScale: number, owner: number, jitter = 0): TrProjectile {
  const a = (angleDeg * Math.PI) / 180;
  const m = muzzle(x, y, a);
  const v = (Math.max(0, Math.min(100, power)) / 100) * TR_MAX_SPEED * powerScale * w.speed * (1 + jitter);
  return { x: m.x, y: m.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, w, age: 0, owner };
}

/** Advances one projectile by dt; returns the collision (or null). */
export function stepProjectile(world: TrWorld, p: TrProjectile, windUnits: number, dt = TR_SIM_DT): TrHit | null {
  const ax = windUnits * TR_WIND_ACCEL * p.w.wind;
  const px = p.x, py = p.y;
  p.vx += ax * dt;
  p.vy -= TR_GRAVITY * p.w.gravity * dt;
  p.x += p.vx * dt;
  p.y += p.vy * dt;
  p.age += dt;
  // two sub checks (mid point, end point) keep fast shells from tunnelling through thin ridges or hulls
  for (let k = 1; k <= 2; k++) {
    const x = px + (p.x - px) * (k / 2), y = py + (p.y - py) * (k / 2);
    const hit = collide(world, x, y, p.owner, p.age);
    if (hit) return hit;
  }
  if (p.age > TR_MAX_FLIGHT) return { kind: 'timeout', x: p.x, y: p.y };
  return null;
}

export function collide(world: TrWorld, x: number, y: number, owner: number, age: number): TrHit | null {
  if (x < -4 || x > TR_WIDTH + 4 || y < -12) return { kind: 'out', x, y };
  for (let s = 0; s < world.tanks.length; s++) {
    const t = world.tanks[s];
    if (!t.alive || (s === owner && age < 0.35)) continue;
    const dx = x - t.x, dy = y - (t.y + TR_HIT_Y);
    if (dx * dx + dy * dy <= TR_HIT_R * TR_HIT_R) return { kind: 'tank', x, y, tank: s };
  }
  if (x >= 0 && x <= TR_WIDTH) {
    const g = terrainAt(world.h, x);
    if (y <= g) return { kind: 'terrain', x, y: g };
  }
  for (const s of world.structures) if (intact(s) && x >= s.x0 && x <= s.x1 && y <= s.top && y >= s.base) return { kind: 'structure', x, y, structure: s.id };
  return null;
}

/** Full deterministic trace of a single projectile (no gust): used by bots and by tests. */
export function traceShot(world: TrWorld, owner: number, w: TrWeaponDef, angleDeg: number, power: number, powerScale: number, windUnits: number, dt = TR_SIM_DT * 2): TrHit & { t: number; apexY: number } {
  const t = world.tanks[owner];
  const p = launch(w, t.x, t.y, angleDeg, power, powerScale, owner);
  let apexY = p.y;
  for (let guard = 0; guard < 2000; guard++) {
    const hit = stepProjectile(world, p, windUnits, dt);
    if (p.y > apexY) apexY = p.y;
    if (hit) return { ...hit, t: p.age, apexY };
  }
  return { kind: 'timeout', x: p.x, y: p.y, t: p.age, apexY };
}

/** Straight beam from the muzzle; stops at the first tank, terrain or structure, or at TR_LASER_RANGE. */
export function traceLaser(world: TrWorld, owner: number, angleDeg: number): TrHit & { x0: number; y0: number } {
  const t = world.tanks[owner];
  const a = (angleDeg * Math.PI) / 180;
  const m = muzzle(t.x, t.y, a);
  const cx = Math.cos(a), cy = Math.sin(a);
  for (let d = 0; d <= TR_LASER_RANGE; d += 0.25) {
    const x = m.x + cx * d, y = m.y + cy * d;
    const hit = collide(world, x, y, owner, 1);
    if (hit) return { ...hit, x0: m.x, y0: m.y };
  }
  return { kind: 'out', x: m.x + cx * TR_LASER_RANGE, y: m.y + cy * TR_LASER_RANGE, x0: m.x, y0: m.y };
}

/* ---------------------------------------------------------------- driving */
export interface TrDrive { path: { x: number; y: number }[]; x: number; y: number; used: number; blocked: boolean; drop: number }

/**
 * Drives tank `slot` by `dx` metres (sign = direction) with `fuel` metres available. 1 fuel per metre, +1.5 per metre
 * climbed. Slopes steeper than ~50 degrees, structure walls and the map edges stop the tank. Returns 0.1 m steps.
 */
export function simulateDrive(world: TrWorld, slot: number, dx: number, fuel: number): TrDrive {
  const t = world.tanks[slot];
  let x = t.x, y = t.y, used = 0, drop = 0, blocked = false;
  const path: { x: number; y: number }[] = [];
  const dir = Math.sign(dx);
  const want = Math.min(Math.abs(dx), fuel);
  const step = 0.1;
  for (let moved = 0; moved + 1e-9 < want; moved += step) {
    const nx = x + dir * step;
    if (nx < TR_TANK_HALF || nx > TR_WIDTH - TR_TANK_HALF) { blocked = true; break; }
    // structure walls
    let wall = false;
    for (const s of world.structures) if (intact(s) && nx + dir * TR_TANK_HALF * 0.6 >= s.x0 && nx + dir * TR_TANK_HALF * 0.6 <= s.x1 && s.top > y + TR_CLIMB_STEP && s.base < y + 1.3) wall = true;
    if (wall) { blocked = true; break; }
    const ny = surfaceAt(world, nx, y + TR_CLIMB_STEP);
    const rise = ny - y;
    if (rise > TR_CLIMB_STEP) { blocked = true; break; }
    const cost = step + Math.max(0, rise) * 1.5;
    if (used + cost > fuel + 1e-9) break;
    used += cost;
    if (rise < -1.5) drop = Math.max(drop, -rise);
    x = nx; y = ny;
    path.push({ x, y });
  }
  return { path, x, y, used, blocked, drop };
}
