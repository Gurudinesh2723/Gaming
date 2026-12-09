/**
 * Kart Riot frame readers, interpolation, colours and the client side stage model (stage plan, go times, crate
 * timers, live mines) rebuilt from the replay extras / live init plus events. No three.js (HUD safe).
 */
import { KART_VENUES, KR_CRATE_RESPAWN, KR_FRAME_STRIDE, KR_GLOBAL_FIELDS, KR_ITEMS, KR_PROJ_FIELDS, KR_PROJ_SLOTS, krStagePlan, type GameEvent, type KartLoadout, type KrMapId, type KrStagePlan } from '@vortrix/sim';
import { lerpAngle, type FrameLerp, type GameSource } from '../common/source';

export const KFS = KR_FRAME_STRIDE;
export const KF = { X: 0, Y: 1, Z: 2, Yaw: 3, Speed: 4, Drift: 5, State: 6, Hp: 7, Item: 8, Score: 9, Kills: 10, Deaths: 11, Flags: 12, Team: 13 } as const;
export const KG = {
  Stage: 0, Phase: 1, PhaseTime: 2, Alive: 3, Keep: 4, Flag0X: 5, Flag0Z: 6, Flag0State: 7, Flag1X: 8, Flag1Z: 9, Flag1State: 10,
  Score0: 11, Score1: 12, CrownX: 13, CrownZ: 14, CrownSlot: 15, RingR: 16, Leader: 17, TimeLeft: 18, Carrier0: 19, Carrier1: 20, Mode: 21,
} as const;
export const KP = { Intro: 0, Countdown: 1, Play: 2, Results: 3, Ended: 4 } as const;
export const KST = { Drive: 0, Air: 1, Spin: 2, Wrecked: 3, Out: 4, Victory: 5, Idle: 6 } as const;
export const KFL = { Firing: 1, Shield: 2, Boost: 4, HasFlag: 8, HasCrown: 16, Eliminated: 32, Gatling: 64, Braking: 128, Guard: 256, InRing: 512 } as const;
export { KR_GLOBAL_FIELDS, KR_PROJ_SLOTS, KR_PROJ_FIELDS };

export const kField = (f: number[], slot: number, k: number) => f[slot * KFS + k] ?? 0;
export const kGlobal = (f: number[], n: number, k: number) => f[n * KFS + k] ?? 0;
/** projectile slot p: kind (0 none, 1 rocket, 2 volley, 3 seeker), x, z, yaw */
export const kProj = (f: number[], n: number, p: number, k: number) => f[n * KFS + KR_GLOBAL_FIELDS + p * KR_PROJ_FIELDS + k] ?? 0;
export const itemOf = (code: number): string | null => (code > 0 ? KR_ITEMS[code - 1] ?? null : null);

const SNAP = new Set<number>([KF.State, KF.Item, KF.Flags, KF.Team, KF.Kills, KF.Deaths, KF.Hp]);
export const kartLerp: FrameLerp = (a, b, u, out) => {
  const len = b.length;
  out.length = len;
  if (a.length !== len) { for (let i = 0; i < len; i++) out[i] = b[i]; return; }
  const n = Math.round((len - KR_GLOBAL_FIELDS - KR_PROJ_SLOTS * KR_PROJ_FIELDS) / KFS);
  const g = n * KFS;
  const newStage = a[g + KG.Stage] !== b[g + KG.Stage] || a[g + KG.Phase] !== b[g + KG.Phase];
  for (let s = 0; s < n; s++) {
    const o = s * KFS;
    const jump = newStage || Math.abs(a[o] - b[o]) + Math.abs(a[o + 2] - b[o + 2]) > 9 || (a[o + KF.State] === KST.Wrecked) !== (b[o + KF.State] === KST.Wrecked);
    for (let k = 0; k < KFS; k++) {
      const i = o + k;
      if (SNAP.has(k)) out[i] = u < 0.5 ? a[i] : b[i];
      else if (jump) out[i] = b[i];
      else if (k === KF.Yaw) out[i] = lerpAngle(a[i], b[i], u);
      else out[i] = a[i] + (b[i] - a[i]) * u;
    }
  }
  for (let k = 0; k < KR_GLOBAL_FIELDS; k++) {
    const i = g + k;
    const smooth = (k === KG.PhaseTime || k === KG.RingR || k === KG.TimeLeft || k === KG.Flag0X || k === KG.Flag0Z || k === KG.Flag1X || k === KG.Flag1Z || k === KG.CrownX || k === KG.CrownZ) && !newStage;
    out[i] = smooth && Math.abs(b[i] - a[i]) < 10 ? a[i] + (b[i] - a[i]) * u : u < 0.5 ? a[i] : b[i];
  }
  const p0 = g + KR_GLOBAL_FIELDS;
  for (let p = 0; p < KR_PROJ_SLOTS; p++) {
    const o = p0 + p * KR_PROJ_FIELDS;
    const same = a[o] === b[o] && a[o] > 0 && Math.hypot(a[o + 1] - b[o + 1], a[o + 2] - b[o + 2]) < 9;
    if (same) { out[o] = b[o]; out[o + 1] = a[o + 1] + (b[o + 1] - a[o + 1]) * u; out[o + 2] = a[o + 2] + (b[o + 2] - a[o + 2]) * u; out[o + 3] = lerpAngle(a[o + 3], b[o + 3], u); }
    else for (let k = 0; k < KR_PROJ_FIELDS; k++) out[o + k] = u < 0.5 && a[o] > 0 ? a[o + k] : b[o + k];
  }
};

/* ---------------------------------------------------------------- colours and loadouts */
const SPREAD = ['#FF3B3B', '#FFB020', '#2478FF', '#19C37D', '#B07CFF', '#21E6FF', '#FF7A3D', '#E8ECF2', '#FF3AD8', '#9BE15D', '#F5C542', '#6A7CFF', '#3FE0C8', '#D9AD59', '#FF7A9A', '#7FD4FF'];
export const TEAM_HEX = ['#FF3B3B', '#2E8BFF'];
export const TEAM_NAME = ['Red', 'Blue'];
export function loadoutOf(l: unknown, slot: number): KartLoadout {
  const x = (l ?? {}) as Partial<KartLoadout>;
  const hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : d);
  return { body: x.body && ['striker', 'bulldog', 'phantom', 'volt'].includes(x.body) ? x.body : 'striker', colorPrimary: hex(x.colorPrimary, SPREAD[slot % SPREAD.length]), colorSecondary: hex(x.colorSecondary, '#12151C'), number: typeof x.number === 'number' ? x.number : slot };
}
function hexDist(a: string, b: string) {
  const v = (h: string, k: number) => parseInt(h.slice(1 + k * 2, 3 + k * 2), 16);
  return Math.hypot(v(a, 0) - v(b, 0), v(a, 1) - v(b, 1), v(a, 2) - v(b, 2));
}
/** distinct paint per kart (team modes keep the chosen team colours) */
export function kartColors(source: GameSource): string[] {
  const team = String((source.extra as Record<string, unknown> | undefined)?.mode ?? source.modeId ?? '').startsWith('ctf');
  const used: string[] = [];
  source.participants.forEach((p, i) => {
    let c = loadoutOf(p.loadout, i).colorPrimary;
    if (!team && used.some((u) => hexDist(u, c) < 70)) c = SPREAD.find((h) => !used.some((u) => hexDist(u, h) < 70)) ?? SPREAD[i % SPREAD.length];
    used.push(c);
  });
  return used;
}

/* ---------------------------------------------------------------- stages */
export interface StageSet { seed: number; mode: string; stages: KrStagePlan[]; venueMap: KrMapId }
const cache = new WeakMap<object, StageSet>();
export function stagesOf(source: GameSource): StageSet {
  const hit = cache.get(source);
  if (hit) return hit;
  const ex = (source.extra ?? {}) as Record<string, unknown>;
  const seed = Number((ex.seed as number) ?? 1) >>> 0;
  const mode = String(ex.mode ?? source.modeId ?? 'ffa8');
  const venueMap = (KART_VENUES.find((v) => v.id === source.venue)?.map ?? 'docks') as KrMapId;
  const stages = Array.isArray(ex.stages) ? (ex.stages as KrStagePlan[]) : krStagePlan(mode, Math.max(2, source.participants.length), venueMap);
  const set = { seed, mode, stages, venueMap };
  cache.set(source, set);
  return set;
}

export function goTimeOf(source: GameSource, stage: number): number | null {
  const ex = source.extra as Record<string, unknown>;
  const g = (ex?.goTimes as number[] | undefined)?.[stage];
  if (typeof g === 'number') return g;
  const evs = source.eventsUntilNow();
  for (let k = evs.length - 1; k >= 0; k--) { const e = evs[k]; if (e.type === 'go' && e.stage === stage) return e.t; }
  return null;
}

export interface MineState { id: number; x: number; z: number; t: number; owner: number }
/** dynamic stage state derived from events up to now (seek safe: rebuilt when time goes backwards) */
export class StageModel {
  stage = -1;
  /** crate id to the game time it becomes visible again */
  crateBack = new Map<number, number>();
  mines = new Map<number, MineState>();
  /** stage teams (Flag Raid) */
  teams: number[] | null = null;
  private cursor = 0;
  private lastT = -1;
  constructor(private source: GameSource) {}
  sync(stage: number) {
    const t = this.source.t;
    const evs = this.source.eventsUntilNow();
    if (t < this.lastT - 1e-6 || evs.length < this.cursor || stage !== this.stage) {
      this.crateBack.clear(); this.mines.clear(); this.cursor = 0; this.stage = stage; this.teams = null;
    }
    this.lastT = t;
    let cur = -1;
    for (; this.cursor < evs.length; this.cursor++) {
      const e = evs[this.cursor];
      if (e.type === 'stage') { cur = e.stage as number; if (cur === stage) { this.crateBack.clear(); this.mines.clear(); this.teams = (e.teams as number[] | null) ?? null; } continue; }
      if (cur !== -1 && cur !== stage) continue;
      if (e.type === 'crate') this.crateBack.set(e.id as number, e.t + KR_CRATE_RESPAWN);
      else if (e.type === 'mine') this.mines.set(e.id as number, { id: e.id as number, x: e.x as number, z: e.z as number, t: e.t, owner: e.slot as number });
      else if (e.type === 'boom' && e.kind === 'mine') this.mines.delete(e.id as number);
    }
  }
  crateVisible(id: number, t: number) { const b = this.crateBack.get(id); return b === undefined || t >= b; }
}

export const STAGE_HEX: Record<string, string> = { brawl: '#FFC21A', flag: '#FF4A1C', crown: '#F5C542', final: '#FF3B3B' };
export const STAGE_LABEL: Record<string, string> = { brawl: 'Riot', flag: 'Flag Raid', crown: 'Crown Rush', final: 'Last Kart' };
export const STAGE_BLURB: Record<string, string> = {
  brawl: 'Free for all. Grab crates, fire everything, most wrecks when the clock runs out wins.',
  flag: 'Two teams. Take the enemy flag to your own base while your flag is home. First to three captures.',
  crown: 'Grab the crown and keep it. Every second you carry it scores a point.',
  final: 'Three lives each and the ring closes in. Last kart running takes it all.',
};
export const ITEM_LABEL: Record<string, string> = { rocket: 'Pulse Rocket', volley: 'Triple Volley', seeker: 'Seeker', gatling: 'Gatling', mine: 'Sticky Mine', arc: 'Arc Shock', shield: 'Shield Bubble', nitro: 'Nitro' };
export const ITEM_HEX: Record<string, string> = { rocket: '#FF7A3D', volley: '#FFB020', seeker: '#FF3AD8', gatling: '#FFE27A', mine: '#FF3B3B', arc: '#7FD4FF', shield: '#21E6FF', nitro: '#9BE15D' };

export function eventsSince(evs: readonly GameEvent[], since: number) {
  const out: GameEvent[] = [];
  for (let k = evs.length - 1; k >= 0; k--) { const e = evs[k]; if (e.t < since) break; out.unshift(e); }
  return out;
}
