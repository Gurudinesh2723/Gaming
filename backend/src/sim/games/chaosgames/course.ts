/**
 * CHAOS GAMES courses: deterministic per round from the match seed. Every moving part is a pure function of time, so the
 * renderer animates platforms and obstacles with the exact same code the server uses. Falling tiles are the only event
 * driven state (cracked when stepped on).
 */
import { mulberry32 } from '../../rng';
import { CG_CAP, CG_MINI_SEC, CG_ROUND_TYPES, type CgMiniGame, type CgRoundPlan, type CgRoundType } from './types';

export type CgMotion =
  | { type: 'slide'; ax: 'x' | 'z'; amp: number; omega: number; phase: number }
  | { type: 'orbit'; R: number; omega: number; phase: number }
  | { type: 'bob'; amp: number; omega: number; phase: number };
export interface CgPlat {
  id: number; kind: 'pad' | 'float' | 'slider' | 'orbit' | 'ring' | 'hex' | 'goal';
  shape: 'box' | 'disc' | 'ring';
  x: number; y: number; z: number; w: number; d: number; r: number; r0: number;
  motion: CgMotion | null; color: number; tile: number; ring: number;
}
export interface CgObs {
  id: number; kind: 'bar' | 'sweeper' | 'hammer' | 'wall' | 'bumper' | 'column';
  x: number; y: number; z: number; len: number; omega: number; accel: number; phase: number; amp: number; hx: number; hz: number; r: number;
  high: boolean; from: number;
}
export interface CgCourse {
  round: number; type: CgRoundType; length: number; top: number;
  plats: CgPlat[]; obs: CgObs[];
  checkpoints: { x: number; y: number; z: number; at: number }[];
  spawns: { x: number; y: number; z: number; yaw: number }[];
  /** chaos arena: mini game order, hex tile size */
  minis: CgMiniGame[]; hexR: number;
  /** lava waves, times relative to the start of mini game `mini` */
  lava: { mini: number; tiles: number[]; warn: number; on: number; off: number }[];
  /** ring drops: arena times relative to the clash mini game start (mini >= 0), grand times from go (mini -1) */
  ringDrops: { mini: number; ring: number; at: number }[];
  fallY: number; radius: number;
}

/** survivors after each stage: 16 > 12 > 8 > 4 > 1, 8 > 6 > 4 > 2 > 1 */
export function cgRoundPlan(n: number): CgRoundPlan[] {
  const k1 = Math.max(2, Math.min(n - 1, Math.round(n * 0.75)));
  const k2 = Math.max(2, Math.min(k1 - 1, Math.round(n * 0.5)));
  const k3 = Math.max(2, Math.min(k2 - 1, Math.round(n * 0.25)));
  const keeps = [k1, k2, k3, 1];
  let entrants = n;
  return CG_ROUND_TYPES.map((type, round) => { const p = { round, type, entrants, keep: Math.min(keeps[round], Math.max(1, entrants - 1)) }; entrants = p.keep; return p; });
}

const PALETTE = [0xff4fa8, 0xffd23f, 0x21e6ff, 0xb45cff, 0xff7a3d, 0x3dffb0];

export function cgCourse(seed: number, round: number, entrants: number): CgCourse {
  const type = CG_ROUND_TYPES[round];
  const rng = mulberry32(((seed >>> 0) * 2654435761 + (round + 1) * 0x85ebca6b) >>> 0);
  const plats: CgPlat[] = [], obs: CgObs[] = [], checkpoints: CgCourse['checkpoints'] = [], spawns: CgCourse['spawns'] = [];
  let pid = 0, oid = 0;
  const P = (o: Partial<CgPlat> & { kind: CgPlat['kind']; shape: CgPlat['shape'] }) => { const p: CgPlat = { id: pid++, x: 0, y: 0, z: 0, w: 0, d: 0, r: 0, r0: 0, motion: null, color: PALETTE[pid % PALETTE.length], tile: -1, ring: -1, ...o }; plats.push(p); return p; };
  const O = (o: Partial<CgObs> & { kind: CgObs['kind'] }) => { const x: CgObs = { id: oid++, x: 0, y: 0, z: 0, len: 0, omega: 0, accel: 0, phase: 0, amp: 0, hx: 0, hz: 0, r: 0, high: false, from: 0, ...o }; obs.push(x); return x; };
  let minis: CgMiniGame[] = [], hexR = 0, length = 0, top = 0, radius = 20;
  const lava: CgCourse['lava'] = [], ringDrops: CgCourse['ringDrops'] = [];
  if (type === 'dash') {
    let z = -6;
    const pad = (len: number, w = 14, color?: number) => { const p = P({ kind: 'pad', shape: 'box', x: 0, y: 0, z: z + len / 2, w, d: len, color: color ?? PALETTE[pid % PALETTE.length] }); z += len; return p; };
    pad(14, 14, 0xb45cff);
    checkpoints.push({ x: 0, y: 0, z: 2, at: -6 });
    // spinning bars: jump them
    checkpoints.push({ x: 0, y: 0, z: z + 1.5, at: z });
    const z0 = z; pad(20, 13, 0xff4fa8);
    for (const [k, dz] of [[0, 5], [1, 13.5]] as const) O({ kind: 'bar', x: 0, y: 0.55, z: z0 + dz, len: 6.2, omega: (k ? -1 : 1) * (1.5 + rng() * 0.6), phase: rng() * Math.PI * 2 });
    // jump gaps over the void (respawn on the end of the bar pad)
    checkpoints.push({ x: 0, y: 0, z: z - 2, at: z - 0.5 });
    for (let k = 0; k < 4; k++) { z += 2.1; const p = P({ kind: 'float', shape: 'box', x: (k % 2 ? 1 : -1) * (1 + rng() * 1.5), y: 0, z: z + 1.7, w: 6, d: 3.4, color: 0xffd23f }); void p; z += 3.4; }
    z += 2.1;
    // swinging hammers: time them
    checkpoints.push({ x: 0, y: 0, z: z + 1.5, at: z });
    const z1 = z; pad(24, 12, 0x21e6ff);
    for (let k = 0; k < 3; k++) O({ kind: 'hammer', x: 0, y: 0, z: z1 + 6 + k * 6.5, amp: 4.4, omega: 1.3 + rng() * 0.5, phase: rng() * Math.PI * 2, hx: 1.2, hz: 0.9 });
    // sliding platforms over the void (respawn on the end of the hammer pad)
    checkpoints.push({ x: 0, y: 0, z: z - 2, at: z - 0.5 });
    for (let k = 0; k < 3; k++) { z += 1.5; P({ kind: 'slider', shape: 'box', x: 0, y: 0, z: z + 2, w: 4.2, d: 4, motion: { type: 'slide', ax: 'x', amp: 3.6, omega: 0.9 + rng() * 0.4, phase: rng() * Math.PI * 2 }, color: 0xff7a3d }); z += 4; }
    z += 1.5;
    // sliding walls with a moving gap
    checkpoints.push({ x: 0, y: 0, z: z + 1.5, at: z });
    const z2 = z; pad(20, 12, 0x3dffb0);
    for (let k = 0; k < 2; k++) {
      const ph = rng() * Math.PI * 2, om = 0.8 + rng() * 0.4;
      O({ kind: 'wall', x: -3.4, y: 0, z: z2 + 6 + k * 8, amp: 2.4, omega: om, phase: ph, hx: 2.5, hz: 0.45 });
      O({ kind: 'wall', x: 3.4, y: 0, z: z2 + 6 + k * 8, amp: 2.4, omega: om, phase: ph + Math.PI, hx: 2.5, hz: 0.45 });
    }
    length = z + 2;
    pad(12, 14, 0xb45cff);
    P({ kind: 'goal', shape: 'box', x: 0, y: 0, z: length, w: 14, d: 0.1, color: 0xffffff }).y = 0;
    plats.pop(); // goal marker is visual only (finish line at `length`)
    for (let i = 0; i < entrants; i++) { const row = Math.floor(i / 6), col = i % 6; spawns.push({ x: (col - 2.5) * 2, y: 0, z: -3 - row * 1.8, yaw: Math.PI / 2 }); }
    radius = 60;
  } else if (type === 'tower') {
    const STEP = 1.25, L = 22;
    P({ kind: 'ring', shape: 'ring', x: 0, y: 0, z: 0, r0: 2.3, r: 10, color: 0xb45cff });
    O({ kind: 'column', x: 0, y: 0, z: 0, r: 2.25, len: (L + 2) * STEP });
    checkpoints.push({ x: 6, y: 0, z: 0, at: 0 });
    const base = rng() * Math.PI * 2;
    for (let k = 1; k <= L; k++) {
      const y = k * STEP;
      if (k % 6 === 0) {
        P({ kind: 'ring', shape: 'ring', x: 0, y, z: 0, r0: 2.3, r: 7.4, color: 0xffd23f });
        checkpoints.push({ x: 5, y, z: 0, at: y });
        O({ kind: 'sweeper', x: 0, y: y + 0.55, z: 0, len: 7.4, omega: (k % 12 ? 1 : -1) * (0.9 + rng() * 0.3), phase: rng() * Math.PI * 2 });
      } else {
        const om = (k % 2 ? 1 : -1) * (0.45 + k * 0.012);
        const ph = base + k * 1.1;
        for (let j = 0; j < 2; j++) P({ kind: 'orbit', shape: 'disc', x: 0, y, z: 0, r: 1.6, motion: { type: 'orbit', R: 4.7, omega: om, phase: ph + j * Math.PI }, color: PALETTE[(k + j) % PALETTE.length] });
      }
    }
    top = (L + 1) * STEP;
    P({ kind: 'goal', shape: 'ring', x: 0, y: top, z: 0, r0: 0, r: 7.4, color: 0xffd23f });
    O({ kind: 'column', x: 0, y: 0, z: 0, r: 0, len: 0 }); // placeholder keeps ids stable
    obs.pop();
    // the column stops below the goal disc (the goal covers it)
    obs[0].len = top - 0.05;
    for (let i = 0; i < entrants; i++) { const a = (i / entrants) * Math.PI * 2; spawns.push({ x: Math.cos(a) * 7.5, y: 0, z: Math.sin(a) * 7.5, yaw: a + Math.PI }); }
    radius = 14;
  } else if (type === 'arena') {
    hexR = 1.75;
    const RINGS = 4;
    for (let q = -RINGS; q <= RINGS; q++) for (let r = -RINGS; r <= RINGS; r++) {
      const s = -q - r;
      if (Math.abs(s) > RINGS) continue;
      const ring = Math.max(Math.abs(q), Math.abs(r), Math.abs(s));
      P({ kind: 'hex', shape: 'disc', x: hexR * Math.sqrt(3) * (q + r / 2), y: 0, z: hexR * 1.5 * r, r: hexR * 0.93, tile: pid, ring, color: PALETTE[ring % PALETTE.length] });
    }
    const all = ['lava', 'tiles', 'clash'] as CgMiniGame[];
    minis = all.slice();
    for (let i = minis.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [minis[i], minis[j]] = [minis[j], minis[i]]; }
    minis.forEach((m, mi) => {
      const s = 0;
      if (m === 'lava') {
        for (let w = 0; w < 5; w++) {
          const frac = 0.3 + w * 0.08;
          const tiles = plats.filter(() => rng() < frac).map((p) => p.tile);
          lava.push({ mini: mi, tiles, warn: s + 2 + w * 4, on: s + 3.6 + w * 4, off: s + 6.2 + w * 4 });
        }
      } else if (m === 'clash') {
        for (const [ring, k] of [[4, 0], [3, 1], [2, 2]]) ringDrops.push({ mini: mi, ring, at: s + 6 + k * 5 });
      }
    });
    const outer = plats.filter((p) => p.ring === 3);
    for (let i = 0; i < entrants; i++) { const p = outer[Math.floor((i / entrants) * outer.length)]; spawns.push({ x: p.x, y: 0, z: p.z, yaw: Math.atan2(-p.z, -p.x) }); }
    radius = 16;
  } else {
    P({ kind: 'ring', shape: 'disc', x: 0, y: 0, z: 0, r: 5, ring: 0, color: 0xb45cff });
    P({ kind: 'ring', shape: 'ring', x: 0, y: 0, z: 0, r0: 5, r: 9.5, ring: 1, color: 0xff4fa8 });
    P({ kind: 'ring', shape: 'ring', x: 0, y: 0, z: 0, r0: 9.5, r: 14, ring: 2, color: 0xffd23f });
    ringDrops.push({ mini: -1, ring: 2, at: 35 }, { mini: -1, ring: 1, at: 65 });
    const ph = rng() * Math.PI * 2;
    O({ kind: 'sweeper', x: 0, y: 0.55, z: 0, len: 14, omega: 0.75, accel: 0.012, phase: ph });
    O({ kind: 'sweeper', x: 0, y: 0.55, z: 0, len: 14, omega: -0.65, accel: -0.01, phase: ph + Math.PI, from: 15 });
    O({ kind: 'sweeper', x: 0, y: 1.3, z: 0, len: 14, omega: 0.55, accel: 0.006, phase: ph + Math.PI / 2, high: true, from: 45 });
    for (let k = 0; k < 4; k++) O({ kind: 'bumper', x: 0, y: 0, z: 0, r: 1.1, amp: 4.5, omega: 0.7 + rng() * 0.3, phase: ph + (k * Math.PI) / 2, from: 8 });
    for (let i = 0; i < entrants; i++) { const a = (i / entrants) * Math.PI * 2 + ph; spawns.push({ x: Math.cos(a) * 7.5, y: 0, z: Math.sin(a) * 7.5, yaw: a + Math.PI }); }
    radius = 16;
  }
  void CG_CAP;
  return { round, type, length, top, plats, obs, checkpoints, spawns, minis, hexR, lava, ringDrops, fallY: type === 'tower' ? -3 : -4, radius };
}

/* ---------------------------------------------------------------- time functions (shared with the renderer) */
export function platPos(p: CgPlat, t: number): { x: number; y: number; z: number; vx: number; vz: number } {
  const m = p.motion;
  if (!m) return { x: p.x, y: p.y, z: p.z, vx: 0, vz: 0 };
  if (m.type === 'slide') {
    const o = m.amp * Math.sin(m.omega * t + m.phase), v = m.amp * m.omega * Math.cos(m.omega * t + m.phase);
    return m.ax === 'x' ? { x: p.x + o, y: p.y, z: p.z, vx: v, vz: 0 } : { x: p.x, y: p.y, z: p.z + o, vx: 0, vz: v };
  }
  if (m.type === 'orbit') {
    const a = m.omega * t + m.phase;
    return { x: Math.cos(a) * m.R, y: p.y, z: Math.sin(a) * m.R, vx: -Math.sin(a) * m.R * m.omega, vz: Math.cos(a) * m.R * m.omega };
  }
  return { x: p.x, y: p.y + m.amp * Math.sin(m.omega * t + m.phase), z: p.z, vx: 0, vz: 0 };
}
export function obsAngle(o: CgObs, t: number) { const u = Math.max(0, t - o.from); return o.phase + o.omega * u + 0.5 * o.accel * u * u; }
export function obsActive(o: CgObs, t: number) { return t >= o.from; }
/** hammer / wall head centre x */
export function obsX(o: CgObs, t: number) { return o.x + o.amp * Math.sin(o.omega * t + o.phase); }
/** bumper centre (radial slider) */
export function bumperPos(o: CgObs, t: number) { const rr = 4 + o.amp * (0.5 - 0.5 * Math.cos(o.omega * Math.max(0, t - o.from) + o.phase)); const a = o.phase; return { x: Math.cos(a) * rr, z: Math.sin(a) * rr }; }

/** lava state of a hex tile: 0 safe, 1 warning, 2 lava. `mi` = current mini game, `mt` = seconds since it started. */
export function lavaState(c: CgCourse, tile: number, mi: number, mt: number): 0 | 1 | 2 {
  let st: 0 | 1 | 2 = 0;
  for (const w of c.lava) {
    if (w.mini !== mi || mt < w.warn || mt >= w.off || !w.tiles.includes(tile)) continue;
    st = mt >= w.on ? 2 : (st === 2 ? 2 : 1);
  }
  return st;
}
/** ring state: 0 solid, 1 warning (3 s before), 2 gone. Arena: rings drop during the clash mini game (mi, mt); grand: mi -1, mt = round time. */
export function ringState(c: CgCourse, ring: number, mi: number, mt: number): 0 | 1 | 2 {
  let st: 0 | 1 | 2 = 0;
  for (const d of c.ringDrops) {
    if (d.mini !== mi) continue;
    if (c.type === 'arena' ? ring < d.ring : ring !== d.ring) continue;
    if (mt >= d.at) st = 2; else if (mt >= d.at - 3 && st < 2) st = 1;
  }
  return st;
}
/** survivors wanted after mini game i (each mini game takes an equal share of the stage's eliminations) */
export function miniTarget(entrants: number, keep: number, i: number) { return entrants - Math.ceil(((entrants - keep) * (i + 1)) / 3); }
