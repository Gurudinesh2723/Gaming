/**
 * Prism Circuit frame readers, stage plans, colours and the event driven board model (no three.js: HUD safe).
 * Frame layout and events: packages/sim/src/games/prismcircuit/types.ts.
 *
 * Board model: the settled state at presentation time t = the sampled server frame (taken at tf = floor(t * hz) / hz)
 * plus every absolute event after it (switch, move, pad, ramp, bump, collect, prism, unlock, finish, rolls). Absolute
 * events are idempotent, so the recent window is applied in order and live, replay, pause and seek always agree. On top
 * of that the renderer animates the in progress beat of each racer (glide hops, lane switch, boost windup, speed pad,
 * ramp, knockback, finish run) by event time.
 */
import {
  PC_COLOUR_HEX, PC_FRAME_STRIDE, PC_GLOBAL_FIELDS, PRISM_SEAT_COLORS, PcField, PcFlag, PcGlobal, PcPhase, PcTile, trayCount,
  type GameEvent, type PrismKind, type PrismStageInfo,
} from '@vortrix/sim';
import type { FrameLerp, GameSource } from '../common/source';

export { PcField as PF, PcFlag as PFL, PcGlobal as PG, PcPhase as PP, PcTile as PT };
export const PCS = PC_FRAME_STRIDE;
export const PC_KINDS: PrismKind[] = ['oval', 'eight', 'triple'];
export const COLOUR_HEX = PC_COLOUR_HEX;
export const COLOUR_NAME = ['Ruby', 'Amber', 'Lime', 'Cyan', 'Azure', 'Violet'];
export const PRISM_WHITE = '#F4F8FF';
export const GOLD = '#FFD25A';
export const MAGENTA = '#FF3DCB';
export const CYAN = '#21E6FF';

/** every field is discrete: motion comes from events (seek safe) */
export const prismLerp: FrameLerp = (a, b, u, out) => {
  const src = u < 0.999 || a.length !== b.length ? (a.length === b.length ? a : b) : b;
  const n = src.length;
  out.length = n;
  for (let i = 0; i < n; i++) out[i] = src[i];
};

export const pcField = (f: number[], slot: number, k: PcField) => f[slot * PCS + k] ?? 0;
export const pcHead = (f: number[], n: number, k: number) => f[n * PCS + k] ?? 0;
export const pcReady = (f: number[], n: number) => f.length >= n * PCS + PC_GLOBAL_FIELDS;
export const hzOf = (n: number) => (n > 6 ? 2 : 4);
export { trayCount };

/* ---------------------------------------------------------------- looks */
export interface KindLook { name: string; short: string; hex: string; hex2: string; blurb: string }
export const KIND_LOOK: Record<PrismKind, KindLook> = {
  oval: { name: 'Classic Neon Oval', short: 'Neon Oval', hex: '#FF3DCB', hex2: '#21E6FF', blurb: 'Six glowing lanes over a mirror floor. Stop on colour tiles to fill your tray, prisms are wild, then race home over the line.' },
  eight: { name: 'Figure Eight Interchange', short: 'Figure Eight', hex: '#21E6FF', hex2: '#FF3DCB', blurb: 'A rooftop interchange in the rain. The centre crossover bumps anyone standing there and speed pads fire you three tiles on.' },
  triple: { name: 'Triple Ring Megadome', short: 'Triple Ring', hex: '#B88CFF', hex2: '#FFD25A', blurb: 'Three stacked holo rings joined by ramps. Two of every colour fill the tray and the rings shift their colours every three rounds.' },
};

/** short display name: drops the "House " prefix of arena house bots */
export const shortName = (n: string) => n.replace(/\s*\(demo\)/gi, '').replace(/^House\s+/i, '').trim() || n;

/* ---------------------------------------------------------------- stages */
interface StageCache { len: number; list: PrismStageInfo[] }
const stageCache = new WeakMap<GameSource, StageCache>();
/** stage plans known so far: replay / live extras plus `stage` events (index ordered) */
export function stagesOf(source: GameSource): PrismStageInfo[] {
  const evs = source.eventsUntilNow();
  const hit = stageCache.get(source);
  if (hit && hit.len === evs.length) return hit.list;
  const list: PrismStageInfo[] = hit ? hit.list.slice() : [];
  const ex = (source.extra ?? {}) as { prism?: { stages?: PrismStageInfo[] } };
  for (const s of ex.prism?.stages ?? []) if (s && typeof s.index === 'number' && !list[s.index]) list[s.index] = s;
  for (let i = hit ? Math.min(hit.len, evs.length) : 0; i < evs.length; i++) {
    const e = evs[i];
    if (e.type === 'stage') { const s = e as unknown as PrismStageInfo; if (!list[s.index]) list[s.index] = s; }
  }
  stageCache.set(source, { len: evs.length, list });
  return list;
}
export const stageCountOf = (mode: string) => (mode === 'cup36' ? 3 : mode === 'cup12' ? 2 : 1);
export const STAGE_CUT: Record<string, string[]> = {
  cup36: ['36 to 12', '12 to 6', '6 to podium'],
  cup12: ['12 to 6', '6 to podium'],
};

/* ---------------------------------------------------------------- colours */
const HEXC = /^#[0-9a-fA-F]{6}$/;
function rgb(h: string) { return [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16)); }
function near(a: string, b: string) { const x = rgb(a), y = rgb(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) < 70; }
export function loadoutColor(p: { loadout?: unknown }, i: number): string {
  const c = (p.loadout as { colorPrimary?: string } | null)?.colorPrimary;
  return typeof c === 'string' && HEXC.test(c) ? c.toUpperCase() : PRISM_SEAT_COLORS[i % PRISM_SEAT_COLORS.length];
}
export function loadoutSecondary(p: { loadout?: unknown }, i: number): string {
  const c = (p.loadout as { colorSecondary?: string } | null)?.colorSecondary;
  return typeof c === 'string' && HEXC.test(c) ? c.toUpperCase() : PRISM_SEAT_COLORS[(i + 6) % PRISM_SEAT_COLORS.length];
}
export type Chassis = 'glider' | 'blade' | 'orb' | 'spark';
export const CHASSIS: Chassis[] = ['glider', 'blade', 'orb', 'spark'];
export function chassisOf(p: { loadout?: unknown }): Chassis {
  const c = (p.loadout as { chassis?: string } | null)?.chassis;
  return c === 'blade' || c === 'orb' || c === 'spark' ? c : 'glider';
}
const colorCache = new WeakMap<GameSource, Map<number, string[]>>();
/** paint per slot for a stage: loadout colour, a free seat colour when it clashes with a rival on the same track */
export function stageColors(source: GameSource, stage: PrismStageInfo | undefined): string[] {
  const parts = source.participants;
  let m = colorCache.get(source);
  if (!m) { m = new Map(); colorCache.set(source, m); }
  const key = stage ? stage.index : -1;
  const hit = m.get(key);
  if (hit) return hit;
  const out = parts.map((p, i) => loadoutColor(p, i));
  for (const board of stage?.boards ?? [parts.map((_, i) => i)]) {
    const used: string[] = [];
    for (const s of board) {
      let c = out[s];
      if (used.some((u) => near(u, c))) c = PRISM_SEAT_COLORS.find((k) => !used.some((u) => near(u, k))) ?? c;
      out[s] = c; used.push(c);
    }
  }
  m.set(key, out);
  return out;
}

/** home colour code of a slot on its board (lane colour of its start lane) */
export function homeOf(info: PrismStageInfo | undefined, slot: number): number {
  if (!info) return -1;
  for (let b = 0; b < info.boards.length; b++) { const i = info.boards[b].indexOf(slot); if (i >= 0) return info.home[b]?.[i] ?? -1; }
  return -1;
}

/* ---------------------------------------------------------------- standings */
export const trayFilled = (tray: number, need: number) => { let s = 0; for (let c = 0; c < 6; c++) s += Math.min(need, trayCount(tray, c)); return s; };
export const toLine = (lap: number, index: number) => (index === 0 ? lap : lap - index);

export interface Standing { slot: number; lane: number; index: number; flags: number; place: number; tray: number; filled: number; dist: number }
/** live ranking of one board from a frame (finish order, slots filled, distance to the line) */
export function boardStandings(f: number[], n: number, L: PrismStageInfo | undefined, b: number): Standing[] {
  const rows: Standing[] = [];
  if (!pcReady(f, n) || !L) return rows;
  const ended = pcHead(f, n, PcGlobal.Phase) === PcPhase.Results || pcHead(f, n, PcGlobal.Phase) === PcPhase.Ended;
  for (const s of L.boards[b] ?? []) {
    const fl = pcField(f, s, PcField.Flags), lane = pcField(f, s, PcField.Lane), index = pcField(f, s, PcField.Index), place = pcField(f, s, PcField.Place), tray = pcField(f, s, PcField.Tray);
    rows.push({ slot: s, lane, index, flags: fl, place, tray, filled: trayFilled(tray, L.need), dist: fl & PcFlag.Finished ? 0 : toLine(L.lap, index) });
  }
  rows.sort((x, y) => {
    if (ended && x.place && y.place && !(x.flags & PcFlag.Eliminated) && !(y.flags & PcFlag.Eliminated)) return x.place - y.place;
    const fx = x.flags & PcFlag.Finished ? x.place || 1 : 0, fy = y.flags & PcFlag.Finished ? y.place || 1 : 0;
    if (fx || fy) return (fx || 99) - (fy || 99);
    return y.filled - x.filled || x.dist - y.dist || x.slot - y.slot;
  });
  return rows;
}

/* ---------------------------------------------------------------- event model */
export const BEAT = { HOP: 0.18, PAD: 0.12, SWITCH: 0.35, BOOST: 0.3, RAMP: 0.6, BUMP: 0.5, FINISH: 1.6 };
export const ease = (u: number) => (u <= 0 ? 0 : u >= 1 ? 1 : u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
export const easeOut = (u: number) => (u <= 0 ? 0 : u >= 1 ? 1 : 1 - (1 - u) * (1 - u));

export function beatOf(e: GameEvent): number {
  switch (e.type) {
    case 'move': return ((e.path as unknown[]) ?? []).length * BEAT.HOP;
    case 'pad': return ((e.path as unknown[]) ?? []).length * BEAT.PAD;
    case 'switch': return BEAT.SWITCH;
    case 'boost': return BEAT.BOOST;
    case 'ramp': return BEAT.RAMP;
    case 'bump': return BEAT.BUMP;
    case 'finish': return BEAT.FINISH;
    default: return 0;
  }
}

export type Act = 'idle' | 'hop' | 'switch' | 'boost' | 'pad' | 'ramp' | 'bumped' | 'finish';
export interface Pose {
  /** board in the current stage, -1 = not racing */
  board: number;
  /** settled lane / index */
  lane: number;
  index: number;
  /** display: lane blend laneA to laneB by k, at the float position s (tiles, may run past lap for wraps) */
  laneA: number;
  laneB: number;
  k: number;
  s: number;
  act: Act;
  u: number;
  /** boosted move (streak) */
  boosted: boolean;
  flags: number;
  place: number;
  tray: number;
}
export interface BoardDyn {
  actor: number;
  move: number;
  colour: number;
  round: number;
  epoch: number;
  /** current tile codes of this board (recolours of the final), the previous ones and when the last recolour fired */
  track: number[][] | null;
  prev: number[][] | null;
  recolourT: number;
}

const MOTION = new Set(['move', 'pad', 'switch', 'boost', 'ramp', 'finish']);
interface Recolour { i: number; t: number; stage: number; board: number; track: number[][] }

/** Rebuilds the settled and animated state of every racer at presentation time t. */
export class PrismModel {
  readonly n: number;
  readonly hz: number;
  poses: Pose[];
  boards: BoardDyn[] = [];
  stage = -1;
  stageT = 0;
  phase = 0;
  nBoards = 0;
  lap = 32;
  private rc: Recolour[] = [];
  private rcLen = 0;
  private rcStage = -1;
  constructor(n: number) {
    this.n = n;
    this.hz = hzOf(n);
    this.poses = Array.from({ length: n }, () => ({ board: -1, lane: 0, index: 0, laneA: 0, laneB: 0, k: 0, s: 0, act: 'idle' as Act, u: 0, boosted: false, flags: 0, place: 0, tray: 0 }));
    for (let b = 0; b < 6; b++) this.boards.push({ actor: -1, move: 0, colour: -1, round: 0, epoch: 0, track: null, prev: null, recolourT: -99 });
  }

  /** recolour events seen so far (prefix scan, seek safe) */
  private scanRecolours(evs: readonly GameEvent[]) {
    if (evs.length < this.rcLen) { this.rc = this.rc.filter((r) => r.i < evs.length); this.rcLen = evs.length; }
    for (let i = this.rcLen; i < evs.length; i++) {
      const e = evs[i];
      if (e.type === 'stage') this.rcStage = Number(e.index);
      else if (e.type === 'recolour') this.rc.push({ i, t: e.t, stage: this.rcStage, board: Number(e.board), track: e.track as number[][] });
    }
    this.rcLen = evs.length;
  }

  update(f: number[], t: number, evs: readonly GameEvent[], stages: PrismStageInfo[], extra?: unknown) {
    const n = this.n;
    if (!pcReady(f, n)) return false;
    let stage = pcHead(f, n, PcGlobal.Stage), stageT = -1;
    for (let i = evs.length - 1; i >= 0; i--) { const e = evs[i]; if (e.type === 'stage') { if (e.t <= t) { stage = Math.max(stage, Number(e.index)); stageT = e.t; } break; } }
    const L = stages[stage];
    const fresh = pcHead(f, n, PcGlobal.Stage) === stage;
    this.stage = stage; this.stageT = stageT;
    this.phase = fresh ? pcHead(f, n, PcGlobal.Phase) : PcPhase.Intro;
    this.nBoards = fresh ? pcHead(f, n, PcGlobal.Boards) : L?.boards.length ?? 1;
    this.lap = L?.lap ?? (fresh ? pcHead(f, n, PcGlobal.Lap) : 32);
    for (let s = 0; s < n; s++) {
      const P = this.poses[s];
      P.act = 'idle'; P.u = 0; P.k = 0; P.boosted = false;
      if (fresh) {
        P.board = pcField(f, s, PcField.Board); P.lane = pcField(f, s, PcField.Lane); P.index = pcField(f, s, PcField.Index);
        P.flags = pcField(f, s, PcField.Flags); P.place = pcField(f, s, PcField.Place); P.tray = pcField(f, s, PcField.Tray);
      } else {
        P.board = -1; P.lane = 0; P.index = 0; P.flags = pcField(f, s, PcField.Flags) & PcFlag.Eliminated; P.place = 0; P.tray = 0;
      }
    }
    if (!fresh && L) {
      L.boards.forEach((bs, b) => bs.forEach((s, i) => { const P = this.poses[s]; P.board = b; P.lane = L.lanes_of[b]?.[i] ?? i; P.index = 0; P.flags &= ~PcFlag.Eliminated; }));
    }
    // tracks: the stage track, then the latest recolour of each board up to t (or the live extra for late viewers)
    this.scanRecolours(evs);
    const ex = (extra ?? {}) as { prism?: { stage?: number; tracks?: number[][][]; epochs?: number[] } };
    for (let b = 0; b < 6; b++) {
      const B = this.boards[b];
      B.actor = fresh ? pcHead(f, n, PcGlobal.Actor + b) : -1;
      B.move = fresh ? pcHead(f, n, PcGlobal.Move + b) : 0;
      B.colour = fresh ? pcHead(f, n, PcGlobal.Colour + b) : -1;
      B.round = fresh ? pcHead(f, n, PcGlobal.Round + b) : 1;
      B.epoch = fresh ? pcHead(f, n, PcGlobal.Epoch + b) : 0;
      B.track = L?.track ?? null; B.prev = null; B.recolourT = -99;
      let found = false;
      for (let k = this.rc.length - 1; k >= 0; k--) {
        const r = this.rc[k];
        if (r.stage !== stage || r.board !== b || r.t > t + 1e-6) continue;
        if (!found) { B.track = r.track; B.recolourT = r.t; found = true; }
        else { B.prev = r.track; break; }
      }
      if (found && !B.prev) B.prev = L?.track ?? null;
      if (!found && B.epoch > 0 && ex.prism?.stage === stage && ex.prism.tracks?.[b]) B.track = ex.prism.tracks[b];
    }
    // events after the frame (absolute ones idempotently from a short window)
    const tf = Math.floor(t * this.hz + 1e-6) / this.hz;
    const from = Math.max(stageT, tf - 3);
    let i0 = evs.length;
    while (i0 > 0 && evs[i0 - 1].t > from - 1e-6) i0--;
    for (let i = i0; i < evs.length; i++) {
      const e = evs[i];
      if (e.t > t + 1e-6) break;
      if (stageT >= 0 && e.t < stageT - 1e-6) continue;
      if (!fresh) continue;
      const B = this.boards[Number(e.board)];
      const P = this.poses[Number(e.player)];
      switch (e.type) {
        case 'turn': if (B && e.t > tf + 1e-6) { B.actor = Number(e.player); B.move = 0; B.colour = -1; B.round = Number(e.round); } break;
        case 'roll': if (B && e.t > tf + 1e-6) { B.actor = Number(e.player); B.move = Number(e.move); B.colour = Number(e.colour); } break;
        case 'board_end': if (B) B.actor = -1; break;
        case 'switch': if (P) { P.lane = Number(e.to_lane); P.index = Number(e.index); } break;
        case 'move': if (P) { P.lane = Number(e.lane); P.index = Number(e.to); } break;
        case 'pad': if (P) P.index = Number(e.to); break;
        case 'ramp': if (P) P.lane = Number(e.to_lane); break;
        case 'bump': { const v = e.victims as number[], to = e.to as number[][]; v.forEach((s, k) => { const Q = this.poses[s]; if (Q && to[k]) { Q.lane = to[k][0]; Q.index = to[k][1]; } }); break; }
        case 'collect': case 'prism': if (P) P.tray = Number(e.tray); break;
        case 'unlock': if (P) P.flags |= PcFlag.Unlocked; break;
        case 'finish': if (P) { P.flags |= PcFlag.Finished; P.place = Number(e.order); P.index = 0; P.lane = Number(e.lane); } break;
        case 'qualify': if (P) P.flags |= PcFlag.Qualified; break;
        case 'eliminated': if (P) { P.flags |= PcFlag.Eliminated; P.place = Number(e.place); } break;
        default: break;
      }
    }
    for (let s = 0; s < n; s++) { const P = this.poses[s]; P.laneA = P.laneB = P.lane; P.s = P.index; }
    if (!fresh) return true;
    // animation layer: the latest motion beat of each racer, if still running
    const lap = this.lap;
    const seen = new Uint8Array(n);
    let left = n;
    for (let i = evs.length - 1; i >= 0 && left > 0; i--) {
      const e = evs[i];
      if (e.t > t + 1e-6) continue;
      if (t - e.t > 3 || (stageT >= 0 && e.t < stageT - 1e-6)) break;
      const ty = e.type;
      if (ty === 'bump') {
        const v = e.victims as number[], fr = e.from as number[][], to = e.to as number[][];
        const u = (t - e.t) / BEAT.BUMP;
        v.forEach((s, k) => {
          if (s < 0 || s >= n || seen[s]) return;
          seen[s] = 1; left--;
          if (u >= 1 || !fr[k] || !to[k]) return;
          const P = this.poses[s];
          let back = fr[k][1] - to[k][1]; if (back < 0) back += lap;
          P.act = 'bumped'; P.u = u; P.laneA = P.laneB = to[k][0];
          P.s = fr[k][1] - back * easeOut(u);
        });
        continue;
      }
      if (!MOTION.has(ty)) continue;
      const p = Number(e.player);
      if (p < 0 || p >= n || seen[p]) continue;
      seen[p] = 1; left--;
      const dur = beatOf(e), el = t - e.t, k = el / Math.max(1e-3, dur);
      if (k >= 1) continue;
      const P = this.poses[p];
      P.u = k;
      if (ty === 'move' || ty === 'pad') {
        const path = (e.path as number[][]) ?? [];
        if (!path.length) continue;
        const hop = ty === 'move' ? BEAT.HOP : BEAT.PAD;
        let j = Math.floor(el / hop); const fr = Math.min(1, el / hop - j);
        j = Math.min(j, path.length - 1);
        const a = j === 0 ? Number(e.from) : path[j - 1][1];
        P.act = ty === 'move' ? 'hop' : 'pad';
        P.u = fr;
        P.boosted = ty === 'move' && e.choice === 'boost';
        P.laneA = P.laneB = path[j][0];
        P.s = a + fr;
      } else if (ty === 'switch') {
        P.act = 'switch'; P.laneA = Number(e.from_lane); P.laneB = Number(e.to_lane); P.k = ease(k); P.s = Number(e.index);
      } else if (ty === 'boost') {
        P.act = 'boost'; P.laneA = P.laneB = Number(e.lane); P.s = Number(e.index); P.boosted = true;
      } else if (ty === 'ramp') {
        P.act = 'ramp'; P.laneA = Number(e.from_lane); P.laneB = Number(e.to_lane); P.k = ease(k); P.s = Number(e.index);
      } else if (ty === 'finish') {
        P.act = 'finish'; P.laneA = P.laneB = Number(e.lane); P.s = 0;
      }
    }
    return true;
  }
}

/* ---------------------------------------------------------------- director focus (shared by the stage and the HUD) */
const focus = new WeakMap<GameSource, { board: number }>();
export function setFocusBoard(s: GameSource, board: number) { const f = focus.get(s); if (f) f.board = board; else focus.set(s, { board }); }
export function focusBoard(s: GameSource): number { return focus.get(s)?.board ?? 0; }

export const ORD = ['', '1st', '2nd', '3rd', '4th', '5th', '6th'];
export const ord = (k: number) => ORD[k] ?? `${k}th`;
