/**
 * Tank Riot frame readers, interpolation and the client side world model (terrain heightmap + structures, crates,
 * mines) rebuilt from the replay's initial arena plus world events. No three.js (HUD safe).
 */
import {
  TANKRIOT_FRAME_STRIDE, TANKRIOT_GLOBAL_FIELDS, TR_CHASSIS_DEFS, TR_COLS, TR_DX, TR_MAX_PROJ, TR_WEAPONS, TR_WIDTH,
  trApplyCrater, trGenerateArena, type GameEvent, type TankRiotLoadout, type TrStructure,
} from '@vortrix/sim';
import type { FrameLerp, GameSource } from '../common/source';

export const TRS = TANKRIOT_FRAME_STRIDE;
export const TRF = { X: 0, Y: 1, Tilt: 2, Health: 3, Shield: 4, Alive: 5, Aim: 6, Active: 7 } as const;
export const TRG = { Wind: 0, Turn: 1, Phase: 2, Hazard: 3, Round: 4, ActiveSlot: 5, Weapon: 6, Proj: 7 } as const;
export const TRP = { Intro: 0, Turn: 1, Move: 2, Aim: 3, Flight: 4, Settle: 5, Ended: 6 } as const;
export { TR_WEAPONS, TR_WIDTH, TR_MAX_PROJ, TANKRIOT_GLOBAL_FIELDS };

export const trField = (f: number[], slot: number, k: number) => f[slot * TRS + k] ?? 0;
export const trGlobal = (f: number[], n: number, k: number) => f[n * TRS + k] ?? 0;

/** positions/health interpolate; flags snap; projectiles snap when they appear or vanish */
export const tankRiotLerp: FrameLerp = (a, b, u, out) => {
  const len = b.length;
  out.length = len;
  if (a.length !== len) { for (let i = 0; i < len; i++) out[i] = b[i]; return; }
  const n = Math.round((len - TANKRIOT_GLOBAL_FIELDS) / TRS);
  for (let s = 0; s < n; s++) {
    const o = s * TRS;
    for (let k = 0; k < TRS; k++) {
      const i = o + k;
      out[i] = k === TRF.Alive || k === TRF.Active ? (u < 0.5 ? a[i] : b[i]) : a[i] + (b[i] - a[i]) * u;
    }
  }
  const g = n * TRS;
  for (let k = 0; k < TRG.Proj; k++) out[g + k] = k === TRG.Hazard ? a[g + k] + (b[g + k] - a[g + k]) * u : (u < 0.5 ? a[g + k] : b[g + k]);
  for (let p = 0; p < TR_MAX_PROJ; p++) {
    const i = g + TRG.Proj + p * 3;
    const ka = a[i + 2], kb = b[i + 2];
    if (ka && kb && ka === kb) { out[i] = a[i] + (b[i] - a[i]) * u; out[i + 1] = a[i + 1] + (b[i + 1] - a[i + 1]) * u; out[i + 2] = kb; }
    else if (kb) { out[i] = b[i]; out[i + 1] = b[i + 1]; out[i + 2] = kb; }
    else { out[i] = a[i]; out[i + 1] = a[i + 1]; out[i + 2] = ka && u < 0.5 ? ka : 0; }
  }
};

/* ---------------------------------------------------------------- loadout + colours */
const FALLBACK = ['#2478FF', '#FF632D', '#19C37D', '#E8B931', '#B07CFF', '#E04F5F'];
export function loadoutOf(l: unknown, slot: number): TankRiotLoadout {
  const x = (l ?? {}) as Partial<TankRiotLoadout>;
  const hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : d);
  return {
    chassis: x.chassis && x.chassis in TR_CHASSIS_DEFS ? x.chassis : 'vanguard',
    colorPrimary: hex(x.colorPrimary, FALLBACK[slot % FALLBACK.length]), colorSecondary: hex(x.colorSecondary, '#0E1420'),
    livery: x.livery ?? 'stripe',
  };
}
export const TEAM_HEX = ['#2478FF', '#FF632D', '#19C37D', '#E8B931', '#B07CFF', '#E04F5F'];
export const isTeamMode = (source: GameSource) => new Set(source.participants.map((p) => p.team)).size < source.participants.length;
/** livery colour, or the team colour in team modes (so sides read at a glance) */
export function tankColor(source: GameSource, slot: number): string {
  const p = source.participants[slot];
  if (isTeamMode(source)) return TEAM_HEX[p.team % TEAM_HEX.length];
  // free for all: keep liveries, but a colour too close to an earlier tank's switches to a distinct slot colour
  const used: string[] = [];
  for (let i = 0; i <= slot; i++) {
    let c = loadoutOf(source.participants[i]?.loadout, i).colorPrimary;
    if (used.some((u) => hexDist(u, c) < 110)) c = TEAM_HEX.find((h) => !used.some((u) => hexDist(u, h) < 110)) ?? TEAM_HEX[i % TEAM_HEX.length];
    used.push(c);
  }
  return used[slot];
}
function hexDist(a: string, b: string) {
  const v = (h: string, k: number) => parseInt(h.slice(1 + k * 2, 3 + k * 2), 16);
  return Math.hypot(v(a, 0) - v(b, 0), v(a, 1) - v(b, 1), v(a, 2) - v(b, 2));
}

export const WEAPON_LABEL: Record<string, string> = { shell: 'Shell', heavy: 'Heavy shell', rocket: 'Rocket', cluster: 'Cluster', laser: 'Laser', mine: 'Mine', shield: 'Shield' };
export const WEAPON_HEX: Record<string, string> = { shell: '#FFD27A', heavy: '#FF7A3D', rocket: '#7FD4FF', cluster: '#FFB02D', laser: '#FF3AD8', mine: '#FF4A4A', shield: '#4AE3FF' };

/* ---------------------------------------------------------------- world model */
export interface CrateState { id: number; x: number; y: number; kind: string; weapon?: string; t: number }
export interface MineState { id: number; x: number; y: number; owner: number; t: number }
const WORLD_TYPES = new Set(['crater', 'structure', 'crate', 'crate_pick', 'crate_gone', 'mine', 'mine_boom']);

interface Init { h0: number[]; s0: TrStructure[] }
function initOf(source: GameSource): Init {
  const ex = source.extra as Record<string, unknown>;
  const terr = ex?.terrain as { heights?: number[] } | undefined;
  if (terr?.heights && terr.heights.length === TR_COLS) return { h0: terr.heights, s0: (ex.structures as TrStructure[]) ?? [] };
  // no arena shipped (should not happen): a neutral seeded field so the stage never breaks
  const a = trGenerateArena(1, source.participants.map((p) => p.team));
  return { h0: a.h, s0: a.structures };
}

/**
 * Deterministic world rebuild at the presentation time: initial heights + every world event with t <= now.
 * Live viewers also get `extra.worldLog` (events from before they joined), deduplicated by the event's `n`.
 */
export class TrWorldModel {
  h: number[];
  structures: TrStructure[];
  crates = new Map<number, CrateState>();
  mines = new Map<number, MineState>();
  /** bumps whenever the heightmap changed */
  version = 0;
  /** column range touched since the last consume (inclusive), or null */
  dirty: [number, number] | null = null;
  /** recent craters for scorch decals */
  craters: { x: number; y: number; r: number; t: number }[] = [];
  private init: Init;
  private seen = new Set<number>();
  private logCursor = 0;
  private evCursor = 0;
  private lastT = -1;
  constructor(private source: GameSource) {
    this.init = initOf(source);
    this.h = this.init.h0.slice();
    this.structures = this.init.s0.map((s) => ({ ...s }));
  }
  private reset() {
    this.h = this.init.h0.slice();
    this.structures = this.init.s0.map((s) => ({ ...s }));
    this.crates.clear(); this.mines.clear(); this.seen.clear(); this.craters = [];
    this.logCursor = 0; this.evCursor = 0;
    this.version++; this.dirty = [0, TR_COLS - 1];
  }
  sync() {
    const t = this.source.t;
    if (t < this.lastT - 1e-6) this.reset();
    this.lastT = t;
    const log = (this.source.extra?.worldLog as GameEvent[] | undefined) ?? [];
    while (this.logCursor < log.length && log[this.logCursor].t <= t + 1e-6) this.apply(log[this.logCursor++]);
    const evs = this.source.eventsUntilNow();
    if (evs.length < this.evCursor) this.evCursor = 0;
    for (; this.evCursor < evs.length; this.evCursor++) { const e = evs[this.evCursor]; if (WORLD_TYPES.has(e.type)) this.apply(e); }
  }
  private apply(e: GameEvent) {
    const n = e.n as number | undefined;
    if (typeof n === 'number') { if (this.seen.has(n)) return; this.seen.add(n); }
    switch (e.type) {
      case 'crater': {
        const x = e.x as number, r = e.r as number;
        trApplyCrater(this.h, x, e.y as number, r);
        const i0 = Math.max(0, Math.floor((x - r) / TR_DX) - 1), i1 = Math.min(TR_COLS - 1, Math.ceil((x + r) / TR_DX) + 1);
        this.dirty = this.dirty ? [Math.min(this.dirty[0], i0), Math.max(this.dirty[1], i1)] : [i0, i1];
        this.version++;
        this.craters.push({ x, y: e.y as number, r, t: e.t });
        if (this.craters.length > 48) this.craters.shift();
        break;
      }
      case 'structure': { const s = this.structures.find((q) => q.id === e.id); if (s && e.destroyed) s.hp = 0; break; }
      case 'crate': this.crates.set(e.id as number, { id: e.id as number, x: e.x as number, y: e.y as number, kind: e.kind as string, weapon: e.weapon as string | undefined, t: e.t }); break;
      case 'crate_pick': case 'crate_gone': this.crates.delete(e.id as number); break;
      case 'mine': this.mines.set(e.id as number, { id: e.id as number, x: e.x as number, y: e.y as number, owner: e.owner as number, t: e.t }); break;
      case 'mine_boom': this.mines.delete(e.id as number); break;
    }
  }
  consumeDirty() { const d = this.dirty; this.dirty = null; return d; }
}

export const worldWidth = TR_WIDTH;
void TR_WEAPONS;
