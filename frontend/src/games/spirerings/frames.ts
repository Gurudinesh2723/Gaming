/**
 * Spire of Rings frame readers, stage plans, colours and the event driven board model (no three.js: HUD safe).
 * Frame layout and events: packages/sim/src/games/spirerings/types.ts.
 *
 * Board model: the settled state at presentation time t = the sampled server frame (taken at tf = floor(t * hz) / hz)
 * plus every absolute event after it (moves, shoves, snakes, drops, climbs, ropes, summits, relic and lava marks, keys)
 * and every rotation after it. Absolute events are idempotent, so the whole recent window is applied in order and
 * live, replay, pause and seek always agree. On top of that the renderer animates the in progress beat of each agent
 * (hop, slide, climb, rope, drop, snake, shove, summit) and eases ring rotations by event time.
 */
import {
  SR_FRAME_STRIDE, SR_GLOBAL_FIELDS, SR_MAX_RINGS, SpireField, SpireFlag, SpireGlobal, SpirePhase, SpireTile, SPIRE_COLORS,
  type GameEvent, type SpireKind, type SpireStageInfo,
} from '@vortrix/sim';
import type { FrameLerp, GameSource } from '../common/source';

export { SpireField as SF, SpireFlag as SFL, SpireGlobal as SG, SpirePhase as SP, SpireTile as ST };
export const SRS = SR_FRAME_STRIDE;
export const SR_KINDS: SpireKind[] = ['jungle', 'frozen', 'volcanic'];

/** every field is discrete: motion comes from events (seek safe) */
export const spireLerp: FrameLerp = (a, b, u, out) => {
  const src = u < 0.999 || a.length !== b.length ? (a.length === b.length ? a : b) : b;
  const n = src.length;
  out.length = n;
  for (let i = 0; i < n; i++) out[i] = src[i];
};

export const srField = (f: number[], slot: number, k: SpireField) => f[slot * SRS + k] ?? 0;
export const srHead = (f: number[], n: number, k: number) => f[n * SRS + k] ?? 0;
export const srReady = (f: number[], n: number) => f.length >= n * SRS + SR_GLOBAL_FIELDS;
export const hzOf = (n: number) => (n > 6 ? 2 : 4);

/* ---------------------------------------------------------------- looks */
export interface KindLook { name: string; short: string; hex: string; ink: string; blurb: string }
export const KIND_LOOK: Record<SpireKind, KindLook> = {
  jungle: { name: 'Jungle Stone Spire', short: 'Jungle', hex: '#7FD46A', ink: '#0d1a0b', blurb: 'Four carved stone rings. Roll, turn a ring, land on a ladder foot that lines up with a gate and climb.' },
  frozen: { name: 'Frozen Crystal Spire', short: 'Frozen', hex: '#8FE3FF', ink: '#06141c', blurb: 'Five crystal rings. Ice tiles slide one extra and every ring turns by itself at the end of each round.' },
  volcanic: { name: 'Volcanic Sky Temple', short: 'Volcanic', hex: '#FF8A3D', ink: '#1c0a04', blurb: 'Six temple rings over the lava. Lava tiles crumble into holes and wind gusts spin the rings.' },
};
export const GOLD = '#E8B04A';
export const JADE = '#3FD0B4';
export const CARD_NAME = ['', 'Rope', 'Shield', 'Key'];
export const CARD_HEX = ['', '#E8B04A', '#3FD0B4', '#C9A7FF'];
export const handCards = (hand: number): number[] => [hand % 4, Math.floor(hand / 4) % 4].filter((c) => c > 0);

/** short display name: drops the "House " prefix of arena house bots */
export const shortName = (n: string) => n.replace(/\s*\(demo\)/gi, '').replace(/^House\s+/i, '').trim() || n;

/* ---------------------------------------------------------------- stages */
interface StageCache { len: number; list: SpireStageInfo[] }
const stageCache = new WeakMap<GameSource, StageCache>();
/** stage plans known so far: replay / live extras plus `stage` events (index ordered) */
export function stagesOf(source: GameSource): SpireStageInfo[] {
  const evs = source.eventsUntilNow();
  const hit = stageCache.get(source);
  if (hit && hit.len === evs.length) return hit.list;
  const list: SpireStageInfo[] = hit ? hit.list.slice() : [];
  const ex = (source.extra ?? {}) as { spire?: { stages?: SpireStageInfo[] } };
  for (const s of ex.spire?.stages ?? []) if (s && typeof s.index === 'number' && !list[s.index]) list[s.index] = s;
  for (let i = hit ? Math.min(hit.len, evs.length) : 0; i < evs.length; i++) {
    const e = evs[i];
    if (e.type === 'stage') { const s = e as unknown as SpireStageInfo; if (!list[s.index]) list[s.index] = s; }
  }
  stageCache.set(source, { len: evs.length, list });
  return list;
}
/** total stages of a mode (for headers before the later stages are known) */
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
  return typeof c === 'string' && HEXC.test(c) ? c.toUpperCase() : SPIRE_COLORS[i % SPIRE_COLORS.length];
}
export function loadoutSecondary(p: { loadout?: unknown }, i: number): string {
  const c = (p.loadout as { colorSecondary?: string } | null)?.colorSecondary;
  return typeof c === 'string' && HEXC.test(c) ? c.toUpperCase() : SPIRE_COLORS[(i + 6) % SPIRE_COLORS.length];
}
export function crestOf(p: { loadout?: unknown }): 'sun' | 'serpent' | 'falcon' | 'lotus' {
  const c = (p.loadout as { crest?: string } | null)?.crest;
  return c === 'serpent' || c === 'falcon' || c === 'lotus' ? c : 'sun';
}
const colorCache = new WeakMap<GameSource, Map<number, string[]>>();
/** paint per slot for a stage: loadout colour, a free palette colour when it clashes with a rival on the same spire */
export function stageColors(source: GameSource, stage: SpireStageInfo | undefined): string[] {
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
      if (used.some((u) => near(u, c))) c = SPIRE_COLORS.find((k) => !used.some((u) => near(u, k))) ?? c;
      out[s] = c; used.push(c);
    }
  }
  m.set(key, out);
  return out;
}

/* ---------------------------------------------------------------- per board helpers */
export const offsetAt = (f: number[], n: number, b: number, r: number) => {
  const v = f[n * SRS + SpireGlobal.Offsets + b * SR_MAX_RINGS + r] ?? -1;
  return v < 0 ? { off: 0, locked: false, used: false } : { off: v & 15, locked: v >= 16, used: true };
};
export const spentAt = (f: number[], n: number, b: number, r: number) => f[n * SRS + SpireGlobal.Spent + b * SR_MAX_RINGS + r] ?? 0;
const mod12 = (v: number) => ((v % 12) + 12) % 12;
const circDist = (a: number, b: number) => { const m = mod12(b - a); return Math.min(m, 12 - m); };

/** client side progress distance (same rule as the engine's ranking): to the door on the top ring, else to an aligned foot */
export function progressDist(L: SpireStageInfo, offs: number[], ring: number, tile: number): number {
  const top = L.rings - 1;
  if (ring > top) return 0;
  if (ring === top) return circDist(tile, L.door);
  let best = 99;
  const feet: number[] = [];
  L.layout[ring].forEach((ty, k) => { if (ty === SpireTile.Ladder) feet.push(k); });
  for (const f of feet) {
    const a = mod12(f + offs[ring]);
    if (L.gates[ring + 1].some((g) => mod12(g + offs[ring + 1]) === a)) best = Math.min(best, circDist(tile, f));
  }
  if (best < 99) return best;
  for (const f of feet) best = Math.min(best, 20 + circDist(tile, f));
  return best;
}

export interface Standing { slot: number; ring: number; tile: number; flags: number; place: number; hand: number; dist: number; summit: number }
/** live ranking of one board from a frame (summit order, ring, distance) */
export function boardStandings(f: number[], n: number, L: SpireStageInfo | undefined, b: number): Standing[] {
  const rows: Standing[] = [];
  if (!srReady(f, n) || !L) return rows;
  const offs: number[] = [];
  for (let r = 0; r < L.rings; r++) offs.push(offsetAt(f, n, b, r).off);
  const ended = srHead(f, n, SpireGlobal.Phase) === SpirePhase.Results || srHead(f, n, SpireGlobal.Phase) === SpirePhase.Ended;
  for (const s of L.boards[b] ?? []) {
    const fl = srField(f, s, SpireField.Flags), ring = srField(f, s, SpireField.Ring), tile = srField(f, s, SpireField.Tile), place = srField(f, s, SpireField.Place);
    const summit = fl & SpireFlag.Summited ? place || 1 : 0;
    rows.push({ slot: s, ring, tile, flags: fl, place, hand: srField(f, s, SpireField.Hand), dist: progressDist(L, offs, ring, tile), summit });
  }
  rows.sort((x, y) => {
    if (ended && x.place && y.place && !(x.flags & SpireFlag.Eliminated) && !(y.flags & SpireFlag.Eliminated)) return x.place - y.place;
    if (x.summit || y.summit) return (x.summit || 99) - (y.summit || 99);
    return y.ring - x.ring || x.dist - y.dist || x.slot - y.slot;
  });
  return rows;
}

/* ---------------------------------------------------------------- event model */
export const BEAT = { HOP: 0.25, SLIDE: 0.3, SHOVE: 0.35, TRAP: 0.6, DROP: 0.9, SNAKE: 0.15, RELIC: 0.6, CRUMBLE: 0.6, SHIELD: 0.5, ROTATE: 0.6, CLIMB: 0.9, KEY: 0.5, SUMMIT: 1.6, SKIP: 0.6, AUTO: 0.6, WIND: 1.0 };
export const ease = (u: number) => (u <= 0 ? 0 : u >= 1 ? 1 : u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);

/** duration of an animated beat of the event (0 = instant) */
export function beatOf(e: GameEvent): number {
  switch (e.type) {
    case 'move': { const p = (e.path as number[]) ?? []; return e.slide ? (p.length - 1) * BEAT.HOP + BEAT.SLIDE : p.length * BEAT.HOP; }
    case 'snake': return ((e.path as number[]) ?? []).length * BEAT.SNAKE;
    case 'shove': return BEAT.SHOVE;
    case 'drop': return BEAT.DROP;
    case 'climb': case 'rope': return BEAT.CLIMB;
    case 'summit': return BEAT.SUMMIT;
    case 'rotate': return BEAT.ROTATE;
    case 'autorotate': return BEAT.AUTO;
    case 'wind': return BEAT.WIND;
    default: return 0;
  }
}

export type Act = 'idle' | 'hop' | 'slide' | 'shoved' | 'snake' | 'drop' | 'climb' | 'rope' | 'summit';
export interface Pose {
  /** board index in the current stage, -1 = not racing */
  board: number;
  /** ring for the pose; for climbs / drops the ring it comes from */
  ring: number;
  ring2: number;
  /** tile k on ring (float during hops), and the target tile for ring changes */
  tile: number;
  tile2: number;
  act: Act;
  /** progress 0..1 of the act */
  u: number;
  dir: number;
  flags: number;
  place: number;
  hand: number;
}

export interface BoardDyn {
  /** displayed ring offsets (float, eased) and settled integer offsets */
  offD: number[];
  offI: number[];
  locked: boolean[];
  spent: number[];
  actor: number;
  die: number;
  round: number;
}

const SKIP_REL = new Set(['rotate', 'autorotate', 'wind']);

/** Rebuilds the settled and animated state of every agent and ring at presentation time t. */
export class SpireModel {
  readonly n: number;
  readonly hz: number;
  poses: Pose[];
  boards: BoardDyn[] = [];
  stage = -1;
  stageT = 0;
  phase = 0;
  nBoards = 0;
  rings = 0;
  constructor(n: number) {
    this.n = n;
    this.hz = hzOf(n);
    this.poses = Array.from({ length: n }, () => ({ board: -1, ring: 0, ring2: 0, tile: 0, tile2: 0, act: 'idle' as Act, u: 0, dir: 1, flags: 0, place: 0, hand: 0 }));
    for (let b = 0; b < 6; b++) this.boards.push({ offD: new Array(6).fill(0), offI: new Array(6).fill(0), locked: new Array(6).fill(false), spent: new Array(6).fill(0), actor: -1, die: 0, round: 0 });
  }

  update(f: number[], t: number, evs: readonly GameEvent[], stages: SpireStageInfo[]) {
    const n = this.n;
    if (!srReady(f, n)) return false;
    // current stage from events (the frame can lag up to one frame behind a stage change)
    let stage = srHead(f, n, SpireGlobal.Stage), stageT = -1;
    for (let i = evs.length - 1; i >= 0; i--) { const e = evs[i]; if (e.type === 'stage') { if (e.t <= t) { stage = Math.max(stage, Number(e.index)); stageT = e.t; } break; } }
    const L = stages[stage];
    const frameStage = srHead(f, n, SpireGlobal.Stage);
    const fresh = frameStage === stage;
    this.stage = stage; this.stageT = stageT;
    this.phase = fresh ? srHead(f, n, SpireGlobal.Phase) : SpirePhase.Intro;
    this.nBoards = fresh ? srHead(f, n, SpireGlobal.Boards) : L?.boards.length ?? 1;
    this.rings = fresh ? srHead(f, n, SpireGlobal.Rings) : L?.rings ?? 4;
    // base from the frame
    for (let s = 0; s < n; s++) {
      const P = this.poses[s];
      P.act = 'idle'; P.u = 0; P.dir = 1;
      if (fresh) {
        P.board = srField(f, s, SpireField.Board); P.ring = srField(f, s, SpireField.Ring); P.tile = srField(f, s, SpireField.Tile);
        P.flags = srField(f, s, SpireField.Flags); P.place = srField(f, s, SpireField.Place); P.hand = srField(f, s, SpireField.Hand);
      } else {
        P.board = -1; P.ring = 0; P.tile = 0; P.flags = srField(f, s, SpireField.Flags) & SpireFlag.Eliminated; P.place = 0; P.hand = 0;
      }
      P.ring2 = P.ring; P.tile2 = P.tile;
    }
    if (!fresh && L) {
      L.boards.forEach((bs, b) => bs.forEach((s, i) => { const P = this.poses[s]; P.board = b; P.ring = 0; P.tile = L.starts[b][i]; P.ring2 = 0; P.tile2 = P.tile; P.flags &= ~SpireFlag.Eliminated; }));
    }
    for (let b = 0; b < 6; b++) {
      const B = this.boards[b];
      B.actor = fresh ? srHead(f, n, SpireGlobal.Actor + b) : -1;
      B.die = fresh ? srHead(f, n, SpireGlobal.Die + b) : 0;
      B.round = fresh ? srHead(f, n, SpireGlobal.Round + b) : 1;
      for (let r = 0; r < 6; r++) {
        const o = fresh ? offsetAt(f, n, b, r) : { off: 0, locked: false };
        B.offI[r] = o.off; B.offD[r] = o.off; B.locked[r] = o.locked;
        B.spent[r] = fresh ? spentAt(f, n, b, r) : 0;
      }
    }
    // events after the frame (absolute ones idempotently from a short window, rotations strictly after the frame)
    const tf = Math.floor(t * this.hz + 1e-6) / this.hz;
    const from = Math.max(stageT, tf - 3);
    let i0 = evs.length;
    while (i0 > 0 && evs[i0 - 1].t > from - 1e-6) i0--;
    for (let i = i0; i < evs.length; i++) {
      const e = evs[i];
      if (e.t > t + 1e-6) break;
      if (stageT >= 0 && e.t < stageT - 1e-6) continue;
      const ty = e.type;
      const b = Number(e.board);
      const B = this.boards[b];
      const after = e.t > tf + 1e-6;
      if (SKIP_REL.has(ty)) {
        if (!B || !fresh) continue;
        const u = ease((t - e.t) / beatOf(e));
        if (ty === 'rotate') {
          const r = Number(e.ring), st = Number(e.steps);
          if (after) { B.offI[r] = mod12(B.offI[r] + st); B.offD[r] += st * u; } else B.offD[r] -= st * (1 - u);
        } else {
          const steps = (e.steps as number[]) ?? [];
          steps.forEach((st, r) => { if (!st) return; if (after) { B.offI[r] = mod12(B.offI[r] + st); B.offD[r] += st * u; } else B.offD[r] -= st * (1 - u); });
        }
        continue;
      }
      if (!fresh && ty !== 'stage') continue;
      const p = Number(e.player);
      const P = this.poses[p];
      switch (ty) {
        case 'move': P.ring = Number(e.ring); P.tile = Number(e.to); break;
        case 'shove': { const v = e.victims as number[], to = e.to as number[]; v.forEach((s, k) => { const Q = this.poses[s]; if (Q) Q.tile = to[k]; }); break; }
        case 'snake': P.tile = Number(e.to); break;
        case 'drop': P.ring = Number(e.to_ring); P.tile = Number(e.to_tile); break;
        case 'climb': case 'rope': P.ring = Number(e.to_ring); P.tile = Number(e.to_tile); break;
        case 'summit': if (L) { P.ring = L.rings; P.tile = L.door; } P.flags |= SpireFlag.Summited; P.place = Number(e.order); break;
        case 'relic': if (B) B.spent[Number(e.ring)] |= 1 << Number(e.tile); break;
        case 'crumble': if (B) B.spent[Number(e.ring)] |= 1 << Number(e.tile); break;
        case 'relic_ready': if (B) B.spent[Number(e.ring)] &= ~(1 << Number(e.tile)); break;
        case 'key': if (B) B.locked[Number(e.ring)] = true; break;
        case 'unlock': if (B) B.locked[Number(e.ring)] = false; break;
        default: break;
      }
    }
    for (let s = 0; s < n; s++) { const P = this.poses[s]; P.ring2 = P.ring; P.tile2 = P.tile; }
    if (!fresh) return true;
    // animation layer: the latest motion beat of each agent, if still running
    const seen = new Uint8Array(n);
    let left = n;
    for (let i = evs.length - 1; i >= 0 && left > 0; i--) {
      const e = evs[i];
      if (e.t > t + 1e-6) continue;
      if (t - e.t > 2.6 || (stageT >= 0 && e.t < stageT - 1e-6)) break;
      const ty = e.type;
      if (ty === 'shove') {
        const v = e.victims as number[], to = e.to as number[];
        const u = (t - e.t) / BEAT.SHOVE;
        v.forEach((s, k) => {
          if (seen[s]) return;
          seen[s] = 1; left--;
          if (u >= 1) return;
          const P = this.poses[s], d = Number(e.dir ?? 0) || (mod12(to[k] - this.moverTile(evs, i, Number(e.player))) <= 6 ? 1 : -1);
          P.act = 'shoved'; P.u = u; P.ring2 = P.ring; P.tile2 = to[k]; P.tile = to[k] - d * (1 - ease(u)); P.dir = d;
        });
        // the mover's own shove bump does not hide its move beat
        continue;
      }
      if (ty !== 'move' && ty !== 'snake' && ty !== 'drop' && ty !== 'climb' && ty !== 'rope' && ty !== 'summit') {
        if (ty === 'trap' || ty === 'pit' || ty === 'relic' || ty === 'crumble' || ty === 'fall' || ty === 'shield' || ty === 'key') { const p = Number(e.player); if (!seen[p] && t - e.t < 0.6) { /* stays settled, FX only */ } }
        continue;
      }
      const p = Number(e.player);
      if (seen[p]) continue;
      seen[p] = 1; left--;
      const dur = beatOf(e), k = (t - e.t) / dur;
      if (k >= 1) continue;
      const P = this.poses[p];
      if (ty === 'move' || ty === 'snake') {
        const path = (e.path as number[]) ?? [];
        const from = Number(e.from);
        const hop = ty === 'move' ? BEAT.HOP : BEAT.SNAKE;
        const slide = ty === 'move' && !!e.slide;
        const el = t - e.t;
        let j = Math.floor(el / hop), fr = el / hop - j;
        if (slide && j >= path.length - 1) { j = path.length - 1; fr = Math.min(1, (el - (path.length - 1) * hop) / BEAT.SLIDE); }
        j = Math.min(j, path.length - 1);
        const a = j === 0 ? from : path[j - 1], bt = path[j];
        let d = mod12(bt - a); if (d > 6) d -= 12;
        P.act = ty === 'snake' ? 'snake' : slide && j === path.length - 1 ? 'slide' : 'hop';
        P.u = fr; P.dir = d >= 0 ? 1 : -1;
        P.ring = Number(e.ring); P.ring2 = P.ring;
        P.tile = a + d * (ty === 'move' && !slide ? ease(fr) : fr); P.tile2 = bt;
      } else if (ty === 'summit') {
        P.act = 'summit'; P.u = k; P.ring = this.rings - 1; P.ring2 = this.rings; P.tile = P.tile2 = stages[stage]?.door ?? P.tile;
      } else {
        P.act = ty as Act; P.u = k;
        P.ring = Number(e.from_ring); P.tile = Number(e.from_tile); P.ring2 = Number(e.to_ring); P.tile2 = Number(e.to_tile);
      }
    }
    return true;
  }
  private moverTile(evs: readonly GameEvent[], i: number, player: number) {
    for (let k = i; k >= 0 && k > i - 40; k--) { const e = evs[k]; if (e.type === 'move' && Number(e.player) === player) return Number(e.to); }
    return 0;
  }
}

/* ---------------------------------------------------------------- director focus (shared by the stage and the HUD) */
const focus = new WeakMap<GameSource, { board: number }>();
export function setFocusBoard(s: GameSource, board: number) { const f = focus.get(s); if (f) f.board = board; else focus.set(s, { board }); }
export function focusBoard(s: GameSource): number { return focus.get(s)?.board ?? 0; }

/* ---------------------------------------------------------------- text */
export const RING_WORD = (r: number, rings: number) => (r >= rings ? 'Summit' : `Ring ${r + 1}`);
