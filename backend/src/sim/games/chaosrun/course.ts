/**
 * KNOCKDOWN DASH (id chaosrun) procedural courses and hazard timing. Pure functions of (course, time): the server sim, the agent
 * observation and the web renderer all evaluate obstacles with these, so what viewers see is exactly what ran.
 */
import { mulberry32, type Rng } from '../../rng';
import { CR_RACE_TYPES, CR_ROUND_LABEL, type CrBelt, type CrBridge, type CrCourse, type CrFan, type CrTide, type CrFinal, type CrLaser, type CrPendulum, type CrRotor, type CrRoundPlan, type CrRoundType, type CrSegment, type CrTileGrid } from './types';

const TAU = Math.PI * 2;
const r2 = (v: number) => Math.round(v * 100) / 100 || 0;
const r3 = (v: number) => Math.round(v * 1000) / 1000 || 0;

/** qualifying quotas: n runners → 3 race rounds → final with 4 (n ≥ 12) or 3 runners */
export function roundPlan(n: number, seed: number): CrRoundPlan[] {
  const finalN = Math.min(n, n >= 12 ? 4 : 3);
  const races = Math.min(3, n - finalN);
  const qs: number[] = [];
  let prev = n;
  for (let i = 1; i <= races; i++) {
    let q = i === races ? finalN : Math.round(n * Math.pow(finalN / n, i / races));
    q = Math.min(prev - 1, Math.max(finalN + (races - i), q));
    qs.push(q);
    prev = q;
  }
  // pick three distinct race types (seeded)
  const rng = mulberry32(((seed >>> 0) ^ 0x51ed27) >>> 0);
  const types = [...CR_RACE_TYPES];
  for (let i = types.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [types[i], types[j]] = [types[j], types[i]]; }
  const out: CrRoundPlan[] = [];
  let entrants = n;
  for (let i = 0; i < races; i++) { out.push({ round: i, type: types[i], entrants, quota: qs[i], level: i + 1 }); entrants = qs[i]; }
  out.push({ round: races, type: 'final', entrants, quota: 1, level: races + 1 });
  return out;
}

const rr = (rng: Rng, a: number, b: number) => a + (b - a) * rng();

/** k: difficulty multiplier of the round level (1, 1.12, 1.24): hazards run faster in later rounds */
interface Builder { c: CrCourse; z: number; rng: Rng; seg: number; haz: number; k: number }

function pad(b: Builder, len: number, hw: number, rail = true) {
  b.c.segments.push({ id: b.seg++, kind: 'pad', z0: r2(b.z), z1: r2(b.z + len), hw, rail });
  b.z += len;
}

function hammerSection(b: Builder) {
  const len = Math.round(rr(b.rng, 30, 38));
  const hw = 5;
  const seg: CrSegment = { id: b.seg++, kind: 'hammer', z0: r2(b.z), z1: r2(b.z + len), hw, rail: false };
  b.c.segments.push(seg);
  let z = b.z + 5;
  while (z < b.z + len - 4) {
    if (b.rng() < 0.55) {
      const period = rr(b.rng, 2.6, 3.8) / b.k;
      const p: CrPendulum = { id: b.haz++, z: r2(z), amp: r2(hw - rr(b.rng, 1.0, 1.8)), omega: r3(TAU / period), phase: r3(rr(b.rng, 0, TAU)), hx: 1.05, hz: 0.5 };
      b.c.pendulums.push(p);
      b.c.checkpoints.push(r2(z - 3));
      z += rr(b.rng, 7, 9.5);
    } else {
      const r = r2(rr(b.rng, 2.6, 3.4));
      const x = r2((b.rng() < 0.5 ? -1 : 1) * rr(b.rng, 0, hw - r * 0.7));
      const rot: CrRotor = { id: b.haz++, x, z: r2(z + r), r, omega: r3((b.rng() < 0.5 ? -1 : 1) * rr(b.rng, 1.4, 2.2) * b.k), phase: r3(rr(b.rng, 0, TAU)) };
      b.c.rotors.push(rot);
      b.c.checkpoints.push(r2(z - 1.5));
      z += 2 * r + rr(b.rng, 5, 7);
    }
  }
  b.z += len;
}

function floorSection(b: Builder) {
  const rows = Math.round(rr(b.rng, 12, 16));
  const size = 2;
  const cols = 5;
  const len = rows * size;
  const hw = (cols * size) / 2;
  b.c.segments.push({ id: b.seg++, kind: 'floor', z0: r2(b.z), z1: r2(b.z + len), hw, rail: false });
  const g: CrTileGrid = { id: b.c.grids.length, x0: -hw, z0: r2(b.z), cols, rows, size, base: 0 };
  b.c.grids.push(g);
  b.z += len;
}

function laserSection(b: Builder) {
  const len = Math.round(rr(b.rng, 28, 34));
  const hw = 4.5;
  b.c.segments.push({ id: b.seg++, kind: 'laser', z0: r2(b.z), z1: r2(b.z + len), hw, rail: true });
  let z = b.z + 4;
  let k = Math.floor(b.rng() * 3);
  while (z < b.z + len - 3) {
    const mode = (['gap', 'pulse', 'low'] as const)[k++ % 3];
    const period = (mode === 'gap' ? rr(b.rng, 3.6, 5.2) : rr(b.rng, 2.6, 3.8)) / b.k;
    const l: CrLaser = {
      id: b.haz++, z: r2(z), mode, amp: r2(hw - 1.8), omega: r3(TAU / period), phase: r3(rr(b.rng, 0, TAU)), gap: 3.2,
      period: r2(period), duty: r2(rr(b.rng, 0.4, 0.55)),
    };
    if (mode === 'pulse') l.phase = r3(b.rng());
    b.c.lasers.push(l);
    z += rr(b.rng, 6.5, 9);
  }
  b.z += len;
}

function bridgeSection(b: Builder) {
  const spans = b.rng() < 0.5 ? 4 : 5;
  for (let i = 0; i < spans; i++) {
    const len = Math.round(rr(b.rng, 5, 7.5));
    const hw = r2(rr(b.rng, 1.5, 1.9));
    b.c.segments.push({ id: b.seg++, kind: 'bridge', z0: r2(b.z), z1: r2(b.z + len), hw, rail: false });
    const period = rr(b.rng, 4.2, 6.2) / b.k;
    const br: CrBridge = { id: b.c.bridges.length, z0: r2(b.z), z1: r2(b.z + len), hw, amp: r3(rr(b.rng, 0.4, 0.66)), omega: r3(TAU / period), phase: r3(rr(b.rng, 0, TAU)) };
    b.c.bridges.push(br);
    b.z += len;
    if (i < spans - 1) { b.c.checkpoints.push(r2(b.z + 1.5)); pad(b, 3, 2.6, false); }
  }
}

/** Conveyor Chaos: three belt lanes side by side, panels of 6 to 7.5 m; every panel reverses on its own phase */
function conveyorSection(b: Builder) {
  const panels = b.rng() < 0.5 ? 4 : 5;
  const hw = 4.5, lanes = 3, lw = (hw * 2) / lanes;
  const z0 = b.z;
  let z = b.z;
  for (let p = 0; p < panels; p++) {
    const len = r2(rr(b.rng, 6, 7.5));
    const base = rr(b.rng, 0, TAU);
    const period = rr(b.rng, 4.2, 6) / b.k;
    for (let l = 0; l < lanes; l++) {
      const belt: CrBelt = {
        id: b.haz++, z0: r2(z), z1: r2(z + len), x0: r2(-hw + l * lw), x1: r2(-hw + (l + 1) * lw),
        speed: r2(rr(b.rng, 2.2, 3.0) * Math.min(1.2, b.k)), omega: r3(TAU / period), phase: r3(base + (l * TAU) / lanes + rr(b.rng, -0.4, 0.4)),
      };
      b.c.belts!.push(belt);
    }
    z += len;
  }
  b.c.segments.push({ id: b.seg++, kind: 'conveyor', z0: r2(z0), z1: r2(z), hw, rail: true });
  b.z = z;
}

/** Wind Tunnel: an open walkway (no rails) with gust zones that blow toward one edge on a duty cycle */
function windSection(b: Builder) {
  const hw = 4;
  const z0 = b.z;
  let z = b.z + 3;
  const end = b.z + Math.round(rr(b.rng, 28, 34));
  let dir: 1 | -1 = b.rng() < 0.5 ? 1 : -1;
  while (z < end - 5) {
    const len = r2(rr(b.rng, 5, 7));
    const period = rr(b.rng, 3.8, 5) / b.k;
    const fan: CrFan = { id: b.haz++, z0: r2(z), z1: r2(z + len), dir, force: r2(rr(b.rng, 8, 9.5) * Math.min(1.15, b.k)), period: r2(period), duty: r2(rr(b.rng, 0.34, 0.44)), phase: r3(b.rng()) };
    b.c.fans!.push(fan);
    z += len + rr(b.rng, 2.2, 3.4);
    if (b.rng() < 0.7) dir = dir === 1 ? -1 : 1;
  }
  b.c.segments.push({ id: b.seg++, kind: 'wind', z0: r2(z0), z1: r2(end), hw, rail: false });
  b.z = end;
}

/** Rising Tide: flood basins between dry islands; a basin floods (no floor) on its own duty cycle */
function tideSection(b: Builder) {
  const basins = b.rng() < 0.5 ? 4 : 5;
  const hw = 4;
  for (let i = 0; i < basins; i++) {
    const len = r2(rr(b.rng, 4.5, 6));
    const period = rr(b.rng, 4.6, 6.2) / b.k;
    const tide: CrTide = { id: b.haz++, z0: r2(b.z), z1: r2(b.z + len), hw, period: r2(period), duty: r2(rr(b.rng, 0.3, 0.4)), phase: r3(b.rng()) };
    b.c.tides!.push(tide);
    b.c.segments.push({ id: b.seg++, kind: 'tide', z0: tide.z0, z1: tide.z1, hw, rail: false });
    b.z += len;
    // respawn lands 0.3 m onto the island, never in a basin
    if (i < basins - 1) { b.c.checkpoints.push(r2(b.z + 1.5)); pad(b, Math.round(rr(b.rng, 3, 4)), hw, false); }
  }
}

const SECTION: Record<Exclude<CrRoundType, 'final'>, (b: Builder) => void> = {
  hammer: hammerSection, floor: floorSection, laser: laserSection, bridge: bridgeSection, conveyor: conveyorSection, wind: windSection, tide: tideSection,
};

/** Build the course for one round. Deterministic in (seed, plan). */
export function generateCourse(seed: number, plan: CrRoundPlan): CrCourse {
  const rng = mulberry32(((seed >>> 0) * 2654435761 + (plan.round + 1) * 0x9e3779b9) >>> 0);
  const c: CrCourse = {
    round: plan.round, type: plan.type, label: CR_ROUND_LABEL[plan.type], length: 0, segments: [], pendulums: [], rotors: [], lasers: [],
    grids: [], bridges: [], belts: [], fans: [], tides: [], level: plan.level ?? plan.round + 1, final: null, checkpoints: [],
  };
  if (plan.type === 'final') {
    c.final = generateFinal(rng);
    c.segments.push({ id: 0, kind: 'pad', z0: -c.final.r0, z1: c.final.r0, hw: c.final.r0, rail: false });
    return c;
  }
  const b: Builder = { c, z: -10, rng, seg: 0, haz: 0, k: 1 + 0.12 * Math.max(0, (plan.level ?? plan.round + 1) - 1) };
  pad(b, 14, 6.5, true); // start pad: -10 .. 4
  // three sections of the round's theme and one guest section of another type, in seeded order
  type Race = Exclude<CrRoundType, 'final'>;
  const others = CR_RACE_TYPES.filter((t) => t !== plan.type) as Race[];
  const g1 = others.splice(Math.floor(rng() * others.length), 1)[0];
  const g2 = others[Math.floor(rng() * others.length)];
  const main = plan.type as Race;
  // four sections of the round's theme and two guest sections of other types, guests never first or last
  const order: Race[] = [main, main, main, main];
  order.splice(1 + Math.floor(rng() * 3), 0, g1);
  order.splice(1 + Math.floor(rng() * 4), 0, g2);
  for (let i = 0; i < order.length; i++) {
    c.checkpoints.push(r2(b.z));
    SECTION[order[i]](b);
    if (i < order.length - 1) pad(b, Math.round(rr(rng, 6, 9)), 4, true);
  }
  c.length = r2(b.z + 2);
  pad(b, 14, 6.5, true); // finish pad (finish line 2 m in)
  c.checkpoints.sort((x, y) => x - y);
  return c;
}

function generateFinal(rng: Rng): CrFinal {
  const r0 = 12;
  const rings: CrFinal['rings'] = [];
  const at = [16, 31, 46, 60, 74];
  let r = r0;
  for (let i = 0; i < at.length; i++) {
    const w = i < 4 ? 2 : 1.6;
    rings.push({ rOut: r2(r), rIn: r2(r - w), at: r2(at[i] + rr(rng, -1.5, 1.5)) });
    r -= w;
  }
  return {
    r0, rings,
    sweeper: { omega0: r3(rr(rng, 0.8, 1.0)), accel: r3(rr(rng, 0.011, 0.015)), phase: r3(rr(rng, 0, TAU)), startAt: 8, dir: rng() < 0.5 ? -1 : 1 },
    sweeper2At: r2(rr(rng, 40, 48)),
    bumpers: [],
  };
}

/* ---------------------------------------------------------------- hazard timing (shared with the renderer) */
export const pendulumX = (p: CrPendulum, t: number) => p.amp * Math.sin(p.omega * t + p.phase);
export const pendulumVX = (p: CrPendulum, t: number) => p.amp * p.omega * Math.cos(p.omega * t + p.phase);
export const rotorAngle = (r: CrRotor, t: number) => r.omega * t + r.phase;
export const bridgeRoll = (b: CrBridge, t: number) => b.amp * Math.sin(b.omega * t + b.phase);
export const laserGapX = (l: CrLaser, t: number) => l.amp * Math.sin(l.omega * t + l.phase);
export function laserOn(l: CrLaser, t: number): boolean {
  if (l.mode !== 'pulse') return true;
  const f = t / l.period + l.phase;
  return f - Math.floor(f) < l.duty;
}
/** does the beam at gate `l` hit a runner at lateral x, feet height y (above floor) at time t? */
export function laserHits(l: CrLaser, x: number, y: number, t: number): boolean {
  if (l.mode === 'low') return y < 0.5;
  if (!laserOn(l, t)) return false;
  if (l.mode === 'gap') return Math.abs(x - laserGapX(l, t)) > l.gap / 2 - 0.3;
  return true;
}
/** final: outer radius of the floor still standing at time t (round go time goT) */
export function finalRadius(f: CrFinal, goT: number, t: number): number {
  let r = f.r0;
  for (const ring of f.rings) if (t >= goT + ring.at) r = ring.rIn;
  return r;
}
/** final: next ring to drop (with warning) or null */
export function nextRing(f: CrFinal, goT: number, t: number) {
  return f.rings.find((ring) => t < goT + ring.at) ?? null;
}
/** final sweeper arm angle (k = 0 first, 1 second) or null when not active */
export function sweeperAngle(f: CrFinal, goT: number, t: number, k = 0): number | null {
  const start = k === 0 ? f.sweeper.startAt : f.sweeper2At;
  const tau = t - goT - start;
  if (tau < 0) return null;
  const a = f.sweeper.omega0 * tau + 0.5 * f.sweeper.accel * tau * tau;
  return f.sweeper.phase + (k === 0 ? 1 : -1) * f.sweeper.dir * a + (k === 0 ? 0 : Math.PI / 2);
}
export function sweeperOmega(f: CrFinal, goT: number, t: number, k = 0): number {
  const start = k === 0 ? f.sweeper.startAt : f.sweeper2At;
  const tau = Math.max(0, t - goT - start);
  return (k === 0 ? 1 : -1) * f.sweeper.dir * (f.sweeper.omega0 + f.sweeper.accel * tau);
}

/** conveyor belt speed along +z at time t */
export const beltSpeed = (b: CrBelt, t: number) => { const v = 2.5 * Math.sin(b.omega * t + b.phase); return b.speed * (v > 1 ? 1 : v < -1 ? -1 : v); };
/** wind gust strength 0..1 at time t (0.35 s ramps at both ends of the duty window) */
export function gustAt(f: CrFan, t: number): number {
  const u = frac(t / f.period + f.phase);
  if (u >= f.duty) return 0;
  const ramp = 0.35 / f.period;
  return Math.min(1, u / ramp, (f.duty - u) / ramp);
}
/** is the basin flooded (no floor) at time t */
export const tideFlooded = (b: CrTide, t: number) => frac(t / b.period + b.phase) < b.duty;
/** cosmetic liquid level of a basin relative to the walkway (-1.4 drained .. +0.3 flooded), for renderers */
export function tideLevel(b: CrTide, t: number): number {
  const u = frac(t / b.period + b.phase);
  const rise = 0.7 / b.period, fall = 0.6 / b.period;
  if (u < b.duty) return 0.3;
  if (u < b.duty + fall) return 0.3 - 1.7 * ((u - b.duty) / fall);
  if (u > 1 - rise) return -1.4 + 1.7 * ((u - (1 - rise)) / rise);
  return -1.4;
}
/** seconds until a duty cycle signal (on while frac(t/period + phase) < duty) toggles */
export function dutyToggleIn(period: number, duty: number, phase: number, t: number) {
  const u = frac(t / period + phase);
  return (u < duty ? duty - u : 1 - u) * period;
}
const frac = (x: number) => x - Math.floor(x);
export function beltAt(c: CrCourse, x: number, z: number): CrBelt | null { for (const b of c.belts ?? []) if (z >= b.z0 && z < b.z1 && x >= b.x0 && x < b.x1) return b; return null; }
export function fanAt(c: CrCourse, z: number): CrFan | null { for (const f of c.fans ?? []) if (z >= f.z0 && z <= f.z1) return f; return null; }
export function tideAt(c: CrCourse, z: number): CrTide | null { for (const b of c.tides ?? []) if (z >= b.z0 && z <= b.z1) return b; return null; }

export function segmentAt(c: CrCourse, z: number): CrSegment | null {
  const s = c.segments;
  if (!s.length || z < s[0].z0 || z > s[s.length - 1].z1) return null;
  for (let i = 0; i < s.length; i++) if (z <= s[i].z1) return s[i];
  return null;
}
export function bridgeAt(c: CrCourse, z: number): CrBridge | null {
  for (const b of c.bridges) if (z >= b.z0 && z <= b.z1) return b;
  return null;
}
export function gridAt(c: CrCourse, z: number): CrTileGrid | null {
  for (const g of c.grids) if (z >= g.z0 && z < g.z0 + g.rows * g.size) return g;
  return null;
}
/** tile index under (x, z) or -1 outside the grid */
export function tileIndex(g: CrTileGrid, x: number, z: number): number {
  const col = Math.floor((x - g.x0) / g.size), row = Math.floor((z - g.z0) / g.size);
  if (col < 0 || col >= g.cols || row < 0 || row >= g.rows) return -1;
  return row * g.cols + col;
}
/** tile life cycle from its crack time: solid → cracking (CR_TILE_CRACK_SEC) → gone (TILE_GONE_SEC) → solid again */
export const TILE_GONE_SEC = 5.5;
export function tileStateAt(crackT: number | undefined, t: number, crackSec: number): 'solid' | 'cracking' | 'gone' {
  if (crackT === undefined || t < crackT) return 'solid';
  const dt = t - crackT;
  if (dt < crackSec) return 'cracking';
  if (dt < crackSec + TILE_GONE_SEC) return 'gone';
  return 'solid';
}
