/**
 * Chaos Games frame readers, interpolation, colours and the client side stage model (courses, go times, cracked tiles)
 * rebuilt from the replay extras / live init plus events. No three.js (HUD safe).
 */
import { CG_FRAME_STRIDE, CG_GLOBAL_FIELDS, cgCourse, cgRoundPlan, type CgCourse, type CgRoundPlan, type ChaosGamesLoadout } from '@vortrix/sim';
import { lerpAngle, type FrameLerp, type GameSource } from '../common/source';

export const CGS = CG_FRAME_STRIDE;
export const CGF = { X: 0, Y: 1, Z: 2, Yaw: 3, State: 4, Flags: 5, Progress: 6, Speed: 7, Order: 8, Aux: 9 } as const;
export const CGG = { Round: 0, Phase: 1, PhaseTime: 2, Alive: 3, Keep: 4, Qualified: 5, Mini: 6, MiniTime: 7, Leader: 8 } as const;
export const CGP = { Intro: 0, Countdown: 1, Play: 2, Results: 3, Ended: 4 } as const;
export const CGST = { Idle: 0, Run: 1, Jump: 2, Fall: 3, Dive: 4, Stun: 5, Out: 6, Qualified: 7, Victory: 8, Respawn: 9, Push: 10 } as const;
export const CGFL = { Eliminated: 1, Grounded: 2, Pushed: 4 } as const;
export { CG_GLOBAL_FIELDS };

export const cgField = (f: number[], s: number, k: number) => f[s * CGS + k] ?? 0;
export const cgGlobal = (f: number[], n: number, k: number) => f[n * CGS + k] ?? 0;

const SNAP = new Set<number>([CGF.State, CGF.Flags, CGF.Order, CGF.Aux]);
export const chaosGamesLerp: FrameLerp = (a, b, u, out) => {
  const len = b.length;
  out.length = len;
  if (a.length !== len) { for (let i = 0; i < len; i++) out[i] = b[i]; return; }
  const n = Math.round((len - CG_GLOBAL_FIELDS) / CGS), g = n * CGS;
  const newRound = a[g + CGG.Round] !== b[g + CGG.Round] || a[g + CGG.Phase] !== b[g + CGG.Phase];
  for (let s = 0; s < n; s++) {
    const o = s * CGS;
    const jump = newRound || Math.abs(a[o] - b[o]) + Math.abs(a[o + 1] - b[o + 1]) + Math.abs(a[o + 2] - b[o + 2]) > 6;
    for (let k = 0; k < CGS; k++) {
      const i = o + k;
      if (jump || SNAP.has(k)) out[i] = u < 0.5 && !jump ? a[i] : b[i];
      else if (k === CGF.Yaw) out[i] = lerpAngle(a[i], b[i], u);
      else out[i] = a[i] + (b[i] - a[i]) * u;
    }
  }
  for (let k = 0; k < CG_GLOBAL_FIELDS; k++) { const i = g + k; out[i] = (k === CGG.PhaseTime || k === CGG.MiniTime) && !newRound && a[g + CGG.Mini] === b[g + CGG.Mini] ? a[i] + (b[i] - a[i]) * u : u < 0.5 ? a[i] : b[i]; }
};

const SPREAD = ['#FF4FA8', '#FFD23F', '#21E6FF', '#B45CFF', '#FF7A3D', '#3DFFB0', '#FF3B6B', '#7FD4FF', '#F5C542', '#9BE15D', '#E8ECF2', '#6A7CFF', '#FF9AE0', '#3FE0C8', '#FFB020', '#C46BFF'];
export function loadoutOf(l: unknown, slot: number): ChaosGamesLoadout {
  const x = (l ?? {}) as Partial<ChaosGamesLoadout>;
  const hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : d);
  return { suit: x.suit ?? 'bouncer', colorPrimary: hex(x.colorPrimary, SPREAD[slot % SPREAD.length]), colorSecondary: hex(x.colorSecondary, '#FFFFFF'), number: typeof x.number === 'number' ? x.number : slot };
}
function hexDist(a: string, b: string) { const v = (h: string, k: number) => parseInt(h.slice(1 + k * 2, 3 + k * 2), 16); return Math.hypot(v(a, 0) - v(b, 0), v(a, 1) - v(b, 1), v(a, 2) - v(b, 2)); }
export function runnerColors(source: GameSource): string[] {
  const used: string[] = [];
  source.participants.forEach((p, i) => {
    let c = loadoutOf(p.loadout, i).colorPrimary;
    if (used.some((u) => hexDist(u, c) < 70)) c = SPREAD.find((h) => !used.some((u) => hexDist(u, h) < 70)) ?? SPREAD[i % SPREAD.length];
    used.push(c);
  });
  return used;
}

export interface CourseSet { seed: number; plan: CgRoundPlan[]; courses: CgCourse[] }
const cache = new WeakMap<object, CourseSet>();
export function coursesOf(source: GameSource): CourseSet {
  const hit = cache.get(source);
  if (hit) return hit;
  const ex = source.extra as Record<string, unknown>;
  const seed = Number((ex?.seed as number) ?? 1) >>> 0;
  const plan = Array.isArray(ex?.plan) ? (ex.plan as CgRoundPlan[]) : cgRoundPlan(Math.max(2, source.participants.length));
  const set = { seed, plan, courses: plan.map((p) => cgCourse(seed, p.round, p.entrants)) };
  cache.set(source, set);
  return set;
}
export function goTimeOf(source: GameSource, round: number): number | null {
  const ex = source.extra as Record<string, unknown>;
  const g = (ex?.goTimes as number[] | undefined)?.[round];
  if (typeof g === 'number') return g;
  const evs = source.eventsUntilNow();
  for (let k = evs.length - 1; k >= 0; k--) { const e = evs[k]; if (e.type === 'go' && e.round === round) return e.t; }
  return null;
}

/** cracked tiles (tile id → crack time) of the current mini game, from events; seek safe */
export class CrackModel {
  cracks = new Map<number, number>();
  private cursor = 0; private lastT = -1; private round = -1;
  constructor(private source: GameSource) {}
  sync(round: number) {
    const t = this.source.t, evs = this.source.eventsUntilNow();
    if (t < this.lastT - 1e-6 || evs.length < this.cursor || round !== this.round) {
      this.cracks.clear(); this.cursor = 0; this.round = round;
      const ex = this.source.extra as Record<string, unknown>;
      if (this.source.live && ex?.round === round && Array.isArray(ex?.cracks)) for (const [k, v] of ex.cracks as number[][]) this.cracks.set(k, v);
    }
    this.lastT = t;
    let cur = -1;
    for (; this.cursor < evs.length; this.cursor++) {
      const e = evs[this.cursor];
      if (e.type === 'round') { cur = e.round as number; if (cur === round) this.cracks.clear(); continue; }
      if (e.type === 'mini') { this.cracks.clear(); continue; }
      if (e.type === 'tile' && (cur === round || cur === -1)) this.cracks.set(e.tile as number, e.t);
    }
  }
}

export const ROUND_HEX: Record<string, string> = { dash: '#FF4FA8', tower: '#FFD23F', arena: '#21E6FF', grand: '#B45CFF' };
export const ROUND_BLURB: Record<string, string> = {
  dash: 'Spinning bars, swinging hammers, jump gaps, sliding platforms and moving walls. First runners home go through.',
  tower: 'Orbiting platforms spiral up the tower. Time every jump, dodge the sweepers. First to the top go through.',
  arena: 'Three mini games on one hex field: Floor Is Lava, Falling Tiles, Push Clash. Fall and you are out.',
  grand: 'Spinning arms, bumpers and dropping rings. Shove your rivals. Last runner standing is the champion.',
};
export const MINI_LABEL: Record<string, string> = { lava: 'Floor Is Lava', tiles: 'Falling Tiles', clash: 'Push Clash' };
export const MINI_HEX: Record<string, string> = { lava: '#FF5A1D', tiles: '#FFD23F', clash: '#FF4FA8' };
