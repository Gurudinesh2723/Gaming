/**
 * Survival Crown frame readers, interpolation, colours and the client side round model (arenas, go times, taken gear,
 * uplink owners, contracts) rebuilt from the replay extras / live init plus events. No three.js (HUD safe).
 */
import { SC_FRAME_STRIDE, SC_GLOBAL_FIELDS, scArena, scRoundPlan, type GameEvent, type ScArena, type ScRoundPlan, type SurvivalLoadout } from '@vortrix/sim';
import { lerpAngle, type FrameLerp, type GameSource } from '../common/source';

export const SCS = SC_FRAME_STRIDE;
export const SCF = { X: 0, Y: 1, Z: 2, Yaw: 3, State: 4, Hp: 5, Shield: 6, Weapon: 7, Armor: 8, Score: 9, Flags: 10, Target: 11 } as const;
export const SCG = { Round: 0, Phase: 1, PhaseTime: 2, Alive: 3, Keep: 4, ZoneR: 5, ZoneDmg: 6, CrownSlot: 7, CrownMeter: 8, Leader: 9 } as const;
export const SCP = { Intro: 0, Countdown: 1, Play: 2, Results: 3, Ended: 4 } as const;
export const SST = { Idle: 0, Run: 1, Shoot: 2, Dash: 3, Hit: 4, Heal: 5, Down: 6, Out: 7, Victory: 8, Drop: 9, Land: 10 } as const;
export const SFL = { Firing: 1, Shielded: 2, OnCrown: 4, InStorm: 8, Eliminated: 16, Medkit: 32 } as const;
export { SC_GLOBAL_FIELDS };

export const scField = (f: number[], slot: number, k: number) => f[slot * SCS + k] ?? 0;
export const scGlobal = (f: number[], n: number, k: number) => f[n * SCS + k] ?? 0;

const SNAP = new Set<number>([SCF.State, SCF.Flags, SCF.Target, SCF.Weapon, SCF.Armor]);
export const survivalLerp: FrameLerp = (a, b, u, out) => {
  const len = b.length;
  out.length = len;
  if (a.length !== len) { for (let i = 0; i < len; i++) out[i] = b[i]; return; }
  const n = Math.round((len - SC_GLOBAL_FIELDS) / SCS);
  const g = n * SCS;
  const newRound = a[g + SCG.Round] !== b[g + SCG.Round] || a[g + SCG.Phase] !== b[g + SCG.Phase];
  for (let s = 0; s < n; s++) {
    const o = s * SCS;
    const jump = newRound || Math.abs(a[o] - b[o]) + Math.abs(a[o + 2] - b[o + 2]) > 8;
    for (let k = 0; k < SCS; k++) {
      const i = o + k;
      if (jump || SNAP.has(k)) out[i] = u < 0.5 && !jump ? a[i] : b[i];
      else if (k === SCF.Yaw) out[i] = lerpAngle(a[i], b[i], u);
      else out[i] = a[i] + (b[i] - a[i]) * u;
    }
  }
  for (let k = 0; k < SC_GLOBAL_FIELDS; k++) {
    const i = g + k;
    out[i] = (k === SCG.PhaseTime || k === SCG.ZoneR || k === SCG.CrownMeter) && !newRound ? a[i] + (b[i] - a[i]) * u : u < 0.5 ? a[i] : b[i];
  }
};

/* ---------------------------------------------------------------- colours */
const SPREAD = ['#FF3B3B', '#FFB020', '#2478FF', '#19C37D', '#B07CFF', '#21E6FF', '#FF7A3D', '#E8ECF2', '#FF3AD8', '#9BE15D', '#F5C542', '#6A7CFF', '#3FE0C8', '#D9AD59', '#FF7A9A', '#7FD4FF'];
export function loadoutOf(l: unknown, slot: number): SurvivalLoadout {
  const x = (l ?? {}) as Partial<SurvivalLoadout>;
  const hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : d);
  return { frame: x.frame && ['vanguard', 'striker', 'warden', 'phantom'].includes(x.frame) ? x.frame : 'vanguard', colorPrimary: hex(x.colorPrimary, SPREAD[slot % SPREAD.length]), colorSecondary: hex(x.colorSecondary, '#12151C'), number: typeof x.number === 'number' ? x.number : slot };
}
function hexDist(a: string, b: string) {
  const v = (h: string, k: number) => parseInt(h.slice(1 + k * 2, 3 + k * 2), 16);
  return Math.hypot(v(a, 0) - v(b, 0), v(a, 1) - v(b, 1), v(a, 2) - v(b, 2));
}
export function agentColors(source: GameSource): string[] {
  const used: string[] = [];
  source.participants.forEach((p, i) => {
    let c = loadoutOf(p.loadout, i).colorPrimary;
    if (used.some((u) => hexDist(u, c) < 70)) c = SPREAD.find((h) => !used.some((u) => hexDist(u, h) < 70)) ?? SPREAD[i % SPREAD.length];
    used.push(c);
  });
  return used;
}

/* ---------------------------------------------------------------- rounds */
export interface RoundSet { seed: number; plan: ScRoundPlan[]; arenas: ScArena[] }
const cache = new WeakMap<object, RoundSet>();
export function roundsOf(source: GameSource): RoundSet {
  const hit = cache.get(source);
  if (hit) return hit;
  const ex = source.extra as Record<string, unknown>;
  const seed = Number((ex?.seed as number) ?? 1) >>> 0;
  const plan = Array.isArray(ex?.plan) ? (ex.plan as ScRoundPlan[]) : scRoundPlan(Math.max(2, source.participants.length));
  const set = { seed, plan, arenas: plan.map((p) => scArena(seed, p.round, p.entrants)) };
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

/** dynamic round state derived from events up to now (seek safe: rebuilt when time goes backwards) */
export class RoundModel {
  round = -1;
  taken = new Set<number>();
  uplink = new Map<number, number>();
  private cursor = 0;
  private lastT = -1;
  constructor(private source: GameSource) {}
  sync(round: number) {
    const t = this.source.t;
    const evs = this.source.eventsUntilNow();
    if (t < this.lastT - 1e-6 || evs.length < this.cursor || round !== this.round) {
      this.taken.clear(); this.uplink.clear(); this.cursor = 0; this.round = round;
      const ex = this.source.extra as Record<string, unknown>;
      if (this.source.live && ex?.round === round && Array.isArray(ex?.taken)) for (const id of ex.taken as number[]) this.taken.add(id);
    }
    this.lastT = t;
    let cur = -1;
    for (; this.cursor < evs.length; this.cursor++) {
      const e = evs[this.cursor];
      if (e.type === 'round') { cur = e.round as number; if (cur === round) { this.taken.clear(); this.uplink.clear(); } continue; }
      if (cur !== -1 && cur !== round) continue;
      if (e.type === 'pickup') this.taken.add(e.id as number);
      if (e.type === 'uplink') this.uplink.set(e.id as number, e.slot as number);
    }
  }
}

export const ROUND_HEX: Record<string, string> = { drop: '#FFB020', hunt: '#FF3B3B', shrink: '#FF4F6E', crown: '#F5C542' };
export const ROUND_BLURB: Record<string, string> = {
  drop: 'Drop pods hit the island. Grab weapons, armor and shields before the guns unlock. Meteors are marked before they strike.',
  hunt: 'Every agent carries a contract on another. Take your target for 3 points, hold an uplink alone to score.',
  shrink: 'The storm wall closes in. Outside it you burn. Supply drops land inside.',
  crown: 'Equal kit, one crown. Stand alone on the pad to fill the meter, or be the last agent standing.',
};
export const ITEM_HEX: Record<string, string> = { weapon: '#FF7A3D', armor: '#7FD4FF', medkit: '#3dffb0', shield: '#21E6FF' };

export function eventsSince(evs: readonly GameEvent[], since: number) {
  const out: GameEvent[] = [];
  for (let k = evs.length - 1; k >= 0; k--) { const e = evs[k]; if (e.t < since) break; out.unshift(e); }
  return out;
}
