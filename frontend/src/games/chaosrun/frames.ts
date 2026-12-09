/**
 * Knockdown Dash frame readers, interpolation, colours and the client side course model (courses + round go times +
 * falling floor tile state) rebuilt from the replay extras / live init plus events. No three.js (HUD safe).
 */
import {
  CHAOSRUN_FRAME_STRIDE, CHAOSRUN_GLOBAL_FIELDS, CR_TILE_CRACK_SEC, crGenerateCourse, crRoundPlan,
  type ChaosRunLoadout, type CrCourse, type CrRoundPlan, type GameEvent,
} from '@vortrix/sim';
import { lerpAngle, type FrameLerp, type GameSource } from '../common/source';

export const CRS = CHAOSRUN_FRAME_STRIDE;
export const CRF = { X: 0, Y: 1, Z: 2, Yaw: 3, State: 4, Speed: 5, Flags: 6, Order: 7 } as const;
export const CRG = { Round: 0, Phase: 1, PhaseTime: 2, Qualified: 3, Quota: 4, Active: 5, ArenaR: 6, Leader: 7 } as const;
export const CRP = { Intro: 0, Countdown: 1, Race: 2, Results: 3, Final: 4, Ended: 5 } as const;
export const CST = { Idle: 0, Run: 1, Jump: 2, Dash: 3, Stumble: 4, Fall: 5, Out: 6, Qualified: 7, Zapped: 8, Wait: 9, Respawn: 10, Spectate: 11 } as const;
export const FLAG = { Shield: 1, Sprint: 2, Air: 4, Out: 8, Respawn: 16 } as const;
export { CHAOSRUN_GLOBAL_FIELDS };

export const crField = (f: number[], slot: number, k: number) => f[slot * CRS + k] ?? 0;
export const crGlobal = (f: number[], n: number, k: number) => f[n * CRS + k] ?? 0;

const SNAP = new Set<number>([CRF.State, CRF.Flags, CRF.Order]);
/** positions lerp, yaw on the short arc, discrete fields snap; teleports (respawn, new round) snap too */
export const chaosRunLerp: FrameLerp = (a, b, u, out) => {
  const len = b.length;
  out.length = len;
  if (a.length !== len) { for (let i = 0; i < len; i++) out[i] = b[i]; return; }
  const n = Math.round((len - CHAOSRUN_GLOBAL_FIELDS) / CRS);
  for (let s = 0; s < n; s++) {
    const o = s * CRS;
    const jump = Math.abs(a[o + CRF.X] - b[o + CRF.X]) + Math.abs(a[o + CRF.Z] - b[o + CRF.Z]) > 6;
    for (let k = 0; k < CRS; k++) {
      const i = o + k;
      if (jump || SNAP.has(k)) out[i] = u < 0.5 && !jump ? a[i] : b[i];
      else if (k === CRF.Yaw) out[i] = lerpAngle(a[i], b[i], u);
      else out[i] = a[i] + (b[i] - a[i]) * u;
    }
  }
  const g = n * CRS;
  const roundChange = a[g + CRG.Round] !== b[g + CRG.Round] || a[g + CRG.Phase] !== b[g + CRG.Phase];
  for (let k = 0; k < CHAOSRUN_GLOBAL_FIELDS; k++) {
    const i = g + k;
    out[i] = (k === CRG.PhaseTime || k === CRG.ArenaR) && !roundChange ? a[i] + (b[i] - a[i]) * u : u < 0.5 ? a[i] : b[i];
  }
};

/* ---------------------------------------------------------------- colours */
const FALLBACK = ['#2478FF', '#FF632D', '#19C37D', '#E8B931', '#B07CFF', '#E04F5F', '#3FB6A8', '#C8D0DC', '#FF3AD8', '#7FD4FF', '#F28C28', '#9BE15D', '#5B8DEF', '#D9AD59', '#21E6FF', '#FF7A9A'];
const SPREAD = ['#2478FF', '#FF632D', '#19C37D', '#F5C542', '#B07CFF', '#FF4A5A', '#3FE0C8', '#E8ECF2', '#FF3AD8', '#7FD4FF', '#FF9A3D', '#9BE15D', '#6A7CFF', '#D9AD59', '#21E6FF', '#FF7A9A'];
export function loadoutOf(l: unknown, slot: number): ChaosRunLoadout {
  const x = (l ?? {}) as Partial<ChaosRunLoadout>;
  const hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : d);
  return {
    frame: x.frame && ['strider', 'bolt', 'anvil', 'spring'].includes(x.frame) ? x.frame : 'strider',
    colorPrimary: hex(x.colorPrimary, FALLBACK[slot % FALLBACK.length]), colorSecondary: hex(x.colorSecondary, '#0E1420'),
    number: typeof x.number === 'number' ? x.number : slot,
  };
}
function hexDist(a: string, b: string) {
  const v = (h: string, k: number) => parseInt(h.slice(1 + k * 2, 3 + k * 2), 16);
  return Math.hypot(v(a, 0) - v(b, 0), v(a, 1) - v(b, 1), v(a, 2) - v(b, 2));
}
/** liveries stay, but a colour too close to an earlier runner's switches to a distinct one (16 runners must read apart) */
export function runnerColors(source: GameSource): string[] {
  const used: string[] = [];
  source.participants.forEach((p, i) => {
    let c = loadoutOf(p.loadout, i).colorPrimary;
    if (used.some((u) => hexDist(u, c) < 70)) c = SPREAD.find((h) => !used.some((u) => hexDist(u, h) < 70)) ?? SPREAD[i % SPREAD.length];
    used.push(c);
  });
  return used;
}

/* ---------------------------------------------------------------- courses */
export interface CourseSet { plan: CrRoundPlan[]; courses: CrCourse[] }
const cache = new WeakMap<object, CourseSet>();
/** all round courses: shipped in the replay / live init, else regenerated from the seed (same deterministic code) */
export function coursesOf(source: GameSource): CourseSet {
  const hit = cache.get(source);
  if (hit) return hit;
  const ex = source.extra as Record<string, unknown>;
  let set: CourseSet;
  if (Array.isArray(ex?.courses) && Array.isArray(ex?.plan)) set = { plan: ex.plan as CrRoundPlan[], courses: ex.courses as CrCourse[] };
  else {
    const seed = Number((ex?.seed as number) ?? 1) >>> 0;
    const plan = crRoundPlan(Math.max(2, source.participants.length), seed);
    set = { plan, courses: plan.map((p) => crGenerateCourse(seed, p)) };
  }
  cache.set(source, set);
  return set;
}

/** go time of a round: replay extras, live init, or the round's `go` event */
export function goTimeOf(source: GameSource, round: number): number | null {
  const ex = source.extra as Record<string, unknown>;
  const g = (ex?.goTimes as number[] | undefined)?.[round];
  if (typeof g === 'number') return g;
  const evs = source.eventsUntilNow();
  for (let k = evs.length - 1; k >= 0; k--) { const e = evs[k]; if (e.type === 'go' && e.round === round) return e.t; }
  return null;
}

/** falling floor crack times of the current round (key gridId*1000 + tile), rebuilt from events (seek safe) */
export class TileModel {
  cracks = new Map<number, number>();
  round = -1;
  private cursor = 0;
  private lastT = -1;
  private seeded = false;
  constructor(private source: GameSource) {}
  sync(round: number) {
    const t = this.source.t;
    const evs = this.source.eventsUntilNow();
    if (t < this.lastT - 1e-6 || evs.length < this.cursor || round !== this.round) { this.cracks.clear(); this.cursor = 0; this.round = round; this.seeded = false; }
    this.lastT = t;
    if (!this.seeded) {
      this.seeded = true;
      // live joiners: tile state at join time
      const ex = this.source.extra as Record<string, unknown>;
      if (this.source.live && ex?.round === round && Array.isArray(ex?.tiles)) for (const [g, i, ct] of ex.tiles as number[][]) this.cracks.set(g * 1000 + i, ct);
    }
    let cur = -1;
    for (; this.cursor < evs.length; this.cursor++) {
      const e = evs[this.cursor];
      if (e.type === 'round') { cur = e.round as number; if (cur === round) this.cracks.clear(); continue; }
      if (e.type === 'tile' && (cur === round || cur === -1)) this.cracks.set((e.grid as number) * 1000 + (e.i as number), e.t);
    }
  }
}
export const TILE_CRACK = CR_TILE_CRACK_SEC;

export const ROUND_BLURB: Record<string, string> = {
  hammer: 'Swing hammers sweep the open walkways. Spinning bars sweep low: jump them.',
  floor: 'Tiles crack under your feet and drop away. Keep moving, pick the intact path.',
  laser: 'Laser gates switch, sweep and stay low. A zap costs you seconds.',
  bridge: 'Narrow bridges roll side to side. Cross when they level out.',
  conveyor: 'Belt lanes carry you forward or backward and reverse on their own beat. Pick the lane that runs your way.',
  wind: 'Gusts blow toward the open edge. Stay upwind, cross between gusts, or shield.',
  tide: 'Basins flood between dry islands. Cross while they are drained.',
  final: 'The core shrinks ring by ring and the sweepers speed up. Last robot standing wins.',
};
export const ROUND_HEX: Record<string, string> = { hammer: '#FF7A3D', floor: '#F5C542', laser: '#21E6FF', bridge: '#9BE15D', conveyor: '#FFB03A', wind: '#7FE8FF', tide: '#3FA8FF', final: '#FF4FD8' };

export function eventsOfType(evs: readonly GameEvent[], type: string, since = -Infinity) {
  const out: GameEvent[] = [];
  for (let k = evs.length - 1; k >= 0; k--) { const e = evs[k]; if (e.t < since) break; if (e.type === type) out.unshift(e); }
  return out;
}
