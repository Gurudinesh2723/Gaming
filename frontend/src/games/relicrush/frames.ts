/**
 * Relic Rush frame readers, interpolation, colours, venue looks for the HUD, and the client side course model (stage
 * courses + go times + live obstacle state rebuilt from replay extras / live init plus events). No three.js (HUD safe).
 */
import {
  RELICRUSH_FRAME_STRIDE, RELICRUSH_GLOBAL_FIELDS, rrGenerateCourse, rrStagePlan,
  type GameEvent, type RelicRushLoadout, type RrCourse, type RrKind, type RrStagePlan,
} from '@vortrix/sim';
import type { FrameLerp, GameSource } from '../common/source';

export const RS = RELICRUSH_FRAME_STRIDE;
export const RF = { S: 0, Lane: 1, Y: 2, State: 3, Flags: 4, Speed: 5, Order: 6, Coins: 7, Item: 8 } as const;
export const RG = { Stage: 0, Phase: 1, PhaseTime: 2, GuardS: 3, GuardState: 4, Qualified: 5, Quota: 6, Active: 7, Leader: 8, Pace: 9 } as const;
export const RP = { Intro: 0, Countdown: 1, Race: 2, Results: 3, Ended: 4 } as const;
export const RST = { Idle: 0, Run: 1, Jump: 2, Slide: 3, Stumble: 4, Dash: 5, Caught: 6, Out: 7, Qualified: 8, Fall: 9, Spectate: 10, Won: 11 } as const;
export const RFLAG = { Shield: 1, Magnet: 2, Dash: 4, Leader: 8, Glare: 16, Sand: 32, Risk: 64, Blocked: 128 } as const;
export const ITEM_LABEL = ['', 'Dash', 'Shield', 'Magnet'];
export const ITEM_HEX = ['#ffffff', '#FF9A3D', '#5FE8FF', '#FF4FD8'];
export { RELICRUSH_GLOBAL_FIELDS };

export const rrField = (f: number[], slot: number, k: number) => f[slot * RS + k] ?? 0;
export const rrGlobal = (f: number[], n: number, k: number) => f[n * RS + k] ?? 0;

const SNAP = new Set<number>([RF.State, RF.Flags, RF.Order, RF.Coins, RF.Item]);
/** distance and lane lerp, discrete fields snap; a new stage (s jumps back) snaps too */
export const relicLerp: FrameLerp = (a, b, u, out) => {
  const len = b.length;
  out.length = len;
  if (a.length !== len) { for (let i = 0; i < len; i++) out[i] = b[i]; return; }
  const n = Math.round((len - RELICRUSH_GLOBAL_FIELDS) / RS);
  const g = n * RS;
  const stageChange = a[g + RG.Stage] !== b[g + RG.Stage];
  for (let s = 0; s < n; s++) {
    const o = s * RS;
    const jump = stageChange || Math.abs(a[o + RF.S] - b[o + RF.S]) > 12 || a[o + RF.State] === RST.Spectate || b[o + RF.State] === RST.Spectate;
    for (let k = 0; k < RS; k++) {
      const i = o + k;
      if (jump || SNAP.has(k)) out[i] = u < 0.5 && !jump ? a[i] : b[i];
      else out[i] = a[i] + (b[i] - a[i]) * u;
    }
  }
  const phaseChange = a[g + RG.Phase] !== b[g + RG.Phase];
  for (let k = 0; k < RELICRUSH_GLOBAL_FIELDS; k++) {
    const i = g + k;
    const smooth = (k === RG.PhaseTime && !phaseChange) || ((k === RG.GuardS || k === RG.Pace) && !stageChange);
    out[i] = smooth ? a[i] + (b[i] - a[i]) * u : u < 0.5 ? a[i] : b[i];
  }
};

/* ---------------------------------------------------------------- colours */
const FALLBACK = ['#2478FF', '#FF632D', '#19C37D', '#E8B931', '#B07CFF', '#E04F5F', '#3FB6A8', '#C8D0DC', '#FF3AD8', '#7FD4FF', '#F28C28', '#9BE15D', '#5B8DEF', '#D9AD59', '#21E6FF', '#FF7A9A'];
const SPREAD = ['#2478FF', '#FF632D', '#19C37D', '#F5C542', '#B07CFF', '#FF4A5A', '#3FE0C8', '#E8ECF2', '#FF3AD8', '#7FD4FF', '#FF9A3D', '#9BE15D', '#6A7CFF', '#D9AD59', '#21E6FF', '#FF7A9A'];
export function loadoutOf(l: unknown, slot: number): RelicRushLoadout {
  const x = (l ?? {}) as Partial<RelicRushLoadout>;
  const hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : d);
  return {
    frame: x.frame && ['sprinter', 'vaulter', 'tracker', 'bulwark'].includes(x.frame) ? x.frame : 'sprinter',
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

/* ---------------------------------------------------------------- venues (HUD side) */
export const KIND_HEX: Record<RrKind, string> = { jungle: '#4FE08A', desert: '#FFB04A', ice: '#7FE8FF', sky: '#FFD66A' };
export const KIND_BLURB: Record<RrKind, string> = {
  jungle: 'Fallen logs, hanging vines, carved blockades and broken bridges through the overgrown ruins.',
  desert: 'Sand chutes speed you up and lock your lane. Pillars topple into a lane once the leader passes.',
  ice: 'Slick ice slows every lane change. Icicles drop from the cavern ice and leave shards to jump.',
  sky: 'Floating walkways over the clouds: gaps, wind gusts that shove you a lane, tiles that crumble away.',
};

/* ---------------------------------------------------------------- courses */
export interface CourseSet { plan: RrStagePlan[]; courses: RrCourse[] }
const cache = new WeakMap<object, CourseSet>();
/** all stage courses: shipped in the replay / live init, else regenerated from the seed (same deterministic code) */
export function coursesOf(source: GameSource): CourseSet {
  const hit = cache.get(source);
  if (hit) return hit;
  const ex = source.extra as Record<string, unknown>;
  let set: CourseSet;
  if (Array.isArray(ex?.courses) && Array.isArray(ex?.plan)) set = { plan: ex.plan as RrStagePlan[], courses: ex.courses as RrCourse[] };
  else {
    const seed = Number((ex?.seed as number) ?? 1) >>> 0;
    const plan = rrStagePlan(Math.max(2, source.participants.length), seed);
    set = { plan, courses: plan.map((p) => rrGenerateCourse(seed, p)) };
  }
  cache.set(source, set);
  return set;
}

/**
 * Live obstacle state of the current stage rebuilt from events (seek safe): topple landing times, crumbled lanes,
 * broken planks, taken pickups.
 */
export class ObstacleModel {
  topple = new Map<number, number>();
  crumbled = new Set<number>();
  planks = new Map<number, number>();
  broken = new Set<number>();
  taken = new Set<number>();
  stage = -1;
  private cursor = 0;
  private lastT = -1;
  private seeded = false;
  constructor(private source: GameSource) {}
  private reset(stage: number) {
    this.topple.clear(); this.crumbled.clear(); this.planks.clear(); this.broken.clear(); this.taken.clear();
    this.cursor = 0; this.stage = stage; this.seeded = false;
  }
  sync(stage: number) {
    const t = this.source.t;
    const evs = this.source.eventsUntilNow();
    if (t < this.lastT - 1e-6 || evs.length < this.cursor || stage !== this.stage) this.reset(stage);
    this.lastT = t;
    if (!this.seeded) {
      this.seeded = true;
      const ex = this.source.extra as Record<string, unknown>;
      if (this.source.live && ex?.stage === stage) {
        for (const [id, at] of (ex.topple as [number, number][] | undefined) ?? []) this.topple.set(id, at);
        for (const [id, n] of (ex.planks as [number, number][] | undefined) ?? []) this.planks.set(id, n);
        for (const id of (ex.items as number[] | undefined) ?? []) this.taken.add(id);
      }
    }
    let cur = -1;
    for (; this.cursor < evs.length; this.cursor++) {
      const e = evs[this.cursor];
      if (e.type === 'stage') { cur = e.stage as number; if (cur === stage) { this.topple.clear(); this.crumbled.clear(); this.planks.clear(); this.broken.clear(); this.taken.clear(); } continue; }
      if (cur !== stage && cur !== -1) continue;
      if (e.type === 'topple') this.topple.set(e.row as number, e.at as number);
      else if (e.type === 'crumble') this.crumbled.add(e.row as number);
      else if (e.type === 'shortcut' && e.ok) this.planks.set(e.row as number, (this.planks.get(e.row as number) ?? 0) + 1);
      else if (e.type === 'plank_break') this.broken.add(e.row as number);
      else if (e.type === 'pickup') this.taken.add(e.id as number);
    }
  }
}

export function eventsOfType(evs: readonly GameEvent[], type: string, since = -Infinity) {
  const out: GameEvent[] = [];
  for (let k = evs.length - 1; k >= 0; k--) { const e = evs[k]; if (e.t < since) break; if (e.type === type) out.unshift(e); }
  return out;
}

/** go time of a stage: replay extras, live init, or the stage's `go` event */
export function goTimeOf(source: GameSource, stage: number): number | null {
  const ex = source.extra as Record<string, unknown>;
  const g = (ex?.goTimes as number[] | undefined)?.[stage];
  if (typeof g === 'number') return g;
  const evs = source.eventsUntilNow();
  for (let k = evs.length - 1; k >= 0; k--) { const e = evs[k]; if (e.type === 'go' && e.stage === stage) return e.t; }
  return null;
}

export const shortName = (s: string) => s.replace(/^House\s+/, '');
