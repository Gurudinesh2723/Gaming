/**
 * Escape Protocol frame readers, interpolation, colours and the client side stage model (layouts from the seed, go
 * times, facility events). No three.js (HUD safe).
 */
import { EP_FRAME_STRIDE, EP_GLOBAL_FIELDS, EP_LAYOUT_VERSION, epLayoutFor, epStagePlan, type EpLayout, type EpStagePlan, type EscapeLoadout } from '@vortrix/sim';
import { lerpAngle, type FrameLerp, type GameSource } from '../common/source';

export const EPS = EP_FRAME_STRIDE;
export const EPF = { X: 0, Y: 1, Z: 2, Yaw: 3, State: 4, Done: 5, Flags: 6, Order: 7, Progress: 8, Items: 9, Override: 10, Hack: 11 } as const;
export const EPG = { Round: 0, Phase: 1, PhaseTime: 2, Escaped: 3, Keep: 4, Active: 5, Leader: 6, Entrants: 7 } as const;
export const EPP = { Intro: 0, Countdown: 1, Play: 2, Results: 3, Ended: 4 } as const;
export const EST = { Idle: 0, Run: 1, Hack: 2, Stunned: 3, Lockout: 4, Escaped: 5, Out: 6 } as const;
export const EFL = { Keycard: 1, Zapped: 2, Escaped: 4, Eliminated: 8, Switch: 16, Plate: 32 } as const;
export { EP_GLOBAL_FIELDS };

export const epField = (f: number[], slot: number, k: number) => f[slot * EPS + k] ?? 0;
export const epGlobal = (f: number[], n: number, k: number) => f[n * EPS + k] ?? 0;

const SNAP = new Set<number>([EPF.State, EPF.Flags, EPF.Done, EPF.Order, EPF.Items, EPF.Override]);
export const escapeLerp: FrameLerp = (a, b, u, out) => {
  const len = b.length;
  out.length = len;
  if (a.length !== len) { for (let i = 0; i < len; i++) out[i] = b[i]; return; }
  const n = Math.round((len - EP_GLOBAL_FIELDS) / EPS);
  const g = n * EPS;
  const newRound = a[g + EPG.Round] !== b[g + EPG.Round] || a[g + EPG.Phase] !== b[g + EPG.Phase];
  for (let s = 0; s < n; s++) {
    const o = s * EPS;
    const jump = newRound || Math.abs(a[o] - b[o]) + Math.abs(a[o + 2] - b[o + 2]) > 4;
    for (let k = 0; k < EPS; k++) {
      const i = o + k;
      if (jump || SNAP.has(k)) out[i] = u < 0.5 && !jump ? a[i] : b[i];
      else if (k === EPF.Yaw) out[i] = lerpAngle(a[i], b[i], u);
      else out[i] = a[i] + (b[i] - a[i]) * u;
    }
  }
  for (let k = 0; k < EP_GLOBAL_FIELDS; k++) { const i = g + k; out[i] = k === EPG.PhaseTime && !newRound ? a[i] + (b[i] - a[i]) * u : u < 0.5 ? a[i] : b[i]; }
};

const SPREAD = ['#19E39A', '#2478FF', '#21E6FF', '#B07CFF', '#FFB020', '#FF3AD8', '#9BE15D', '#E8ECF2', '#FF7A3D', '#3FE0C8', '#6A7CFF', '#F5C542', '#FF4A5A', '#7FD4FF', '#D9AD59', '#FF7A9A'];
export function loadoutOf(l: unknown, slot: number): EscapeLoadout {
  const x = (l ?? {}) as Partial<EscapeLoadout>;
  const hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : d);
  return { frame: x.frame && ['scout', 'breaker', 'cipher', 'specter'].includes(x.frame) ? x.frame : 'scout', colorPrimary: hex(x.colorPrimary, SPREAD[slot % SPREAD.length]), colorSecondary: hex(x.colorSecondary, '#0B1420'), number: typeof x.number === 'number' ? x.number : slot };
}
function hexDist(a: string, b: string) { const v = (h: string, k: number) => parseInt(h.slice(1 + k * 2, 3 + k * 2), 16); return Math.hypot(v(a, 0) - v(b, 0), v(a, 1) - v(b, 1), v(a, 2) - v(b, 2)); }
export function opColors(source: GameSource): string[] {
  const used: string[] = [];
  source.participants.forEach((p, i) => {
    let c = loadoutOf(p.loadout, i).colorPrimary;
    if (used.some((u) => hexDist(u, c) < 70)) c = SPREAD.find((h) => !used.some((u) => hexDist(u, h) < 70)) ?? SPREAD[i % SPREAD.length];
    used.push(c);
  });
  return used;
}
/** operatives share one facility on screen: each gets a small fixed offset so a squad on the same cell stays readable */
export function ghostOffset(slot: number, n: number): [number, number] {
  if (n <= 1) return [0, 0];
  const a = (slot / n) * Math.PI * 2 + slot * 0.37, r = 0.32 + (slot % 3) * 0.14;
  return [Math.cos(a) * r, Math.sin(a) * r];
}

export interface StageSet { seed: number; plan: EpStagePlan[]; layouts: EpLayout[] }
const cache = new WeakMap<object, StageSet>();
export function stagesOf(source: GameSource): StageSet {
  const hit = cache.get(source);
  if (hit) return hit;
  const ex = source.extra as Record<string, unknown>;
  const seed = Number((ex?.seed as number) ?? 1) >>> 0;
  const plan = Array.isArray(ex?.plan) ? (ex.plan as EpStagePlan[]) : epStagePlan(Math.max(2, source.participants.length));
  // replays recorded before multi gate facilities carry no layoutVersion: rebuild them with the legacy generator
  const version = typeof ex?.layoutVersion === 'number' ? (ex.layoutVersion as number) : ex?.seed !== undefined ? 1 : EP_LAYOUT_VERSION;
  const set = { seed, plan, layouts: plan.map((p) => epLayoutFor(seed, p.round, version)) };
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

/** the gate (entry index) each operative started each stage from, read from the stage's round event (-1 unknown) */
export function gatesOf(source: GameSource, round: number): number[] {
  const e = source.eventsUntilNow().find((x) => x.type === 'round' && x.round === round);
  const g = e?.gates;
  return Array.isArray(g) ? (g as number[]) : source.participants.map(() => -1);
}
export const GATE_LETTER = ['A', 'B', 'C', 'D'];
/** blast door k and its switch share this colour */
export const DOOR_HEX = ['#FFB020', '#21E6FF', '#FF3AD8', '#9BE15D'];
export const DOOR_NAME = ['Amber', 'Cyan', 'Magenta', 'Lime'];

/** first time the facility showed a door, plate or gate opening this stage (seek safe) */
export class FacilityModel {
  round = -1;
  blastAt: number | null = null;
  /** blast door id > first time any operative opened it */
  doorAt = new Map<number, number>();
  exitAt: number | null = null;
  plateUntil = -1;
  firstEscape: number | null = null;
  private cursor = 0;
  private lastT = -1;
  constructor(private source: GameSource) {}
  sync(round: number) {
    const t = this.source.t;
    const evs = this.source.eventsUntilNow();
    if (t < this.lastT - 1e-6 || evs.length < this.cursor || round !== this.round) { this.blastAt = null; this.doorAt.clear(); this.exitAt = null; this.plateUntil = -1; this.firstEscape = null; this.cursor = 0; this.round = round; }
    this.lastT = t;
    let cur = -1;
    for (; this.cursor < evs.length; this.cursor++) {
      const e = evs[this.cursor];
      if (e.type === 'round') { cur = e.round as number; if (cur === round) { this.blastAt = null; this.doorAt.clear(); this.exitAt = null; this.plateUntil = -1; this.firstEscape = null; } continue; }
      if (cur !== -1 && cur !== round) continue;
      if (e.type === 'door' && e.kind === 'blast') { if (this.blastAt === null) this.blastAt = e.t; const id = Number(e.door ?? 0); if (!this.doorAt.has(id)) this.doorAt.set(id, e.t); }
      if (e.type === 'door' && (e.kind === 'exit' || e.kind === 'helipad') && this.exitAt === null) this.exitAt = e.t;
      if (e.type === 'keycard' && this.exitAt === null) this.exitAt = e.t;
      if (e.type === 'plate') this.plateUntil = Math.max(this.plateUntil, e.t + 9);
      if (e.type === 'escape' && this.firstEscape === null) this.firstEscape = e.t;
    }
  }
}

export const STAGE_HEX: Record<string, string> = { lockdown: '#21E6FF', maze: '#FF2E5B', override: '#19E39A', final: '#FFB020' };
export const STAGE_BLURB: Record<string, string> = {
  lockdown: 'Breach from every corner. Four blast doors seal the vault, each with its own switch. Grab the keycard, then take either exit.',
  maze: 'Cross the maze from three gates to two exits. Walls slide on a timer and lasers guard the short lines. Pick your way out.',
  override: 'Every security node has a twin. Hack the three symbols in the order the clues give, from whichever node is closer.',
  final: 'Rooftop at dusk. Four stairwells, four energy cells, two uplinks. Any two cells and one uplink unlock the helipad in the middle.',
};
export const SYMBOL_HEX: Record<string, string> = { AZURE: '#2478FF', EMBER: '#FF7A3D', JADE: '#19E39A', UPLINK: '#E8ECF2' };
