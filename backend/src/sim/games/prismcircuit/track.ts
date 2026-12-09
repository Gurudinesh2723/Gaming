/**
 * PRISM CIRCUIT core: track generator, board state and the turn resolution shared by the match (real run, with events
 * and timeline marks) and the built in agents (dry previews on a cloned board).
 */
import { fnv1a, mulberry32 } from '../../rng';
import { PRISM_KIND_DEFS } from './catalog';
import {
  PC_BUMP, PC_LANES, PC_OVERCHARGE, PC_PAD, PcTile, isColourTile,
  type PcCell, type PrismAction, type PrismKind, type PrismSide,
} from './types';

export interface PrismLayout {
  kind: PrismKind; lap: number; lanes: number; levels: number; roundCap: number; need: number; recolourEvery: number;
  /** track[lane][index] tile codes at the start of the stage */
  track: number[][];
  cross: number[]; partner: number[];
}

const PLACEHOLDER_RAMP = 99;

/** Seeded stage track; every board of a stage starts with the same one. Every lane holds the same multiset of tiles. */
export function prismTrack(kind: PrismKind, seed: number): PrismLayout {
  const def = PRISM_KIND_DEFS[kind];
  const lap = def.lap, n = lap - 1;
  const rng = mulberry32((seed >>> 0) ^ 0x2c1b3c6d);
  const shuffle = <T,>(xs: T[]) => { const a = xs.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const bag: number[] = [];
  for (let c = 0; c < 6; c++) for (let k = 0; k < def.copies; k++) bag.push(c);
  for (let k = 0; k < def.prisms; k++) bag.push(PcTile.Prism);
  for (let k = 0; k < def.pads; k++) bag.push(PcTile.Pad);
  for (let k = 0; k < def.ramps; k++) bag.push(PLACEHOLDER_RAMP);
  while (bag.length < n) bag.push(PcTile.Plain);
  if (bag.length > n) throw new Error(`prismcircuit: ${kind} lap too short`);
  const special = (t: number) => t === PcTile.Prism || t === PcTile.Pad || t === PLACEHOLDER_RAMP;
  // the base pattern is circular (lanes are rotations of it): same colours at least 3 apart, specials never side by side
  const gapOk = (row: number[]) => {
    for (let i = 0; i < n; i++) {
      const t = row[i];
      for (let d = 1; d <= 2; d++) {
        const u = row[(i + d) % n];
        if (isColourTile(t) && u === t) return false;
        if (d === 1 && special(t) && special(u)) return false;
      }
    }
    return true;
  };
  let base: number[] | null = null;
  for (let attempt = 0; attempt < 800 && !base; attempt++) { const row = shuffle(bag); if (gapOk(row)) base = row; }
  if (!base) {
    // deterministic fallback (never expected): colours round robin, specials spread over the plain tiles
    const row: number[] = [];
    const specials = bag.filter(special), plains = bag.filter((t) => t === PcTile.Plain);
    for (let k = 0; k < def.copies; k++) for (let c = 0; c < 6; c++) row.push(c);
    const step = Math.max(2, Math.floor(row.length / Math.max(1, specials.length)));
    specials.forEach((s, i) => row.splice(Math.min(row.length, i * (step + 1) + 1), 0, s));
    base = row.concat(plains).slice(0, n);
  }
  // lane rotations: spread over the lap, seeded order and jitter, all different
  const seg = Math.floor(n / PC_LANES), jit = Math.floor(rng() * seg);
  const rot = shuffle(Array.from({ length: PC_LANES }, (_, k) => k)).map((k) => (k * seg + jit) % n);
  const track: number[][] = [];
  for (let lane = 0; lane < PC_LANES; lane++) {
    const row = [PcTile.Line as number];
    const level = def.levels === 3 ? lane >> 1 : 0;
    let ramps = 0;
    for (let i = 1; i < lap; i++) {
      let t = base[(i - 1 + rot[lane]) % n];
      if (t === PLACEHOLDER_RAMP) t = level === 0 ? PcTile.RampUp : level === 2 ? PcTile.RampDown : ramps++ % 2 === 0 ? PcTile.RampUp : PcTile.RampDown;
      row.push(t);
    }
    track.push(row);
  }
  const partner = new Array(lap).fill(-1);
  const cross: number[] = [];
  if (def.cross > 0) {
    const a0 = Math.round(lap / 4) - 1, b0 = a0 + lap / 2;
    for (let j = 0; j < def.cross; j++) { partner[a0 + j] = b0 + j; partner[b0 + j] = a0 + j; cross.push(a0 + j); }
    for (let j = 0; j < def.cross; j++) cross.push(b0 + j);
  }
  return { kind, lap, lanes: PC_LANES, levels: def.levels, roundCap: def.roundCap, need: def.need, recolourEvery: def.recolourEvery, track, cross, partner };
}

/** Recolour: every lane's colour tiles keep their places, the colours rotate `shift` places along them (same multiset). */
export function recolourTrack(track: number[][], shift: number): number[][] {
  return track.map((row) => {
    const pos = row.map((t, i) => (isColourTile(t) ? i : -1)).filter((i) => i >= 0);
    const cols = pos.map((i) => row[i]);
    const out = row.slice();
    pos.forEach((p, j) => (out[p] = cols[(j + shift) % cols.length]));
    return out;
  });
}

// ------------------------------------------------------------------ board state
export interface PcAgent {
  slot: number; lane: number; index: number;
  /** tray[c] = collected count of colour c */
  tray: number[];
  home: number;
  /** finish order on this board (0 = still racing) */
  finished: number;
  unlocked: boolean;
  /** bumps suffered / dealt */
  bumped: number; bumps: number;
  /** collecting turns in a row (Overcharge meter) */
  streak: number; overUsed: boolean;
  /** tiles advanced in total (bumps subtract) */
  dist: number;
}
export interface PcBoard {
  id: number; L: PrismLayout;
  /** current tile codes (the final recolours them) */
  track: number[][]; epoch: number;
  agents: PcAgent[]; order: number[]; turnIdx: number; round: number; finishedCount: number; need: number;
  done: boolean; endReason: 'finish' | 'cap' | null;
  actor: number; move: number; colour: number;
}

export function cloneBoard(b: PcBoard): PcBoard {
  return { ...b, agents: b.agents.map((a) => ({ ...a, tray: a.tray.slice() })) };
}

export const levelOf = (L: PrismLayout, lane: number) => (L.levels === 3 ? lane >> 1 : 0);
export const trayFull = (a: PcAgent, need: number) => a.tray.every((x) => x >= need);
export const trayTotal = (a: PcAgent, need: number) => a.tray.reduce((s, x) => s + Math.min(x, need), 0);
export const trayCode = (a: PcAgent) => a.tray.reduce((s, x, c) => s + x * 3 ** c, 0);
export const needs = (a: PcAgent, need: number, c: number) => c >= 0 && c < 6 && a.tray[c] < need;
/** Tiles to the finish line (index 0 counts as a full lap). */
export const toLine = (L: PrismLayout, index: number) => (index === 0 ? L.lap : L.lap - index);

export function switchTarget(L: PrismLayout, lane: number, side: PrismSide): number {
  const to = lane + (side === 'in' ? -1 : 1);
  if (to < 0 || to >= L.lanes || levelOf(L, to) !== levelOf(L, lane)) return -1;
  return to;
}

/** Legal actions for the acting agent `ai`. */
export function legalChoices(b: PcBoard, ai: number): PrismAction[] {
  const a = b.agents[ai];
  const out: PrismAction[] = [{ choice: 'move' }];
  for (const side of ['in', 'out'] as const) if (switchTarget(b.L, a.lane, side) >= 0) out.push({ choice: 'switch', side });
  if (b.colour === a.home) out.push({ choice: 'boost' });
  return out;
}

/** Strict board ranking (agent indices): finish order, slots filled, distance to the line, fewer bumps suffered, seeded draw. */
export function boardRanking(b: PcBoard, seedKey: string): number[] {
  const key = (a: PcAgent) => parseInt(fnv1a(`${seedKey}:${b.id}:${a.slot}`), 16);
  const need = b.L.need;
  return b.agents.map((_, i) => i).sort((i, j) => {
    const x = b.agents[i], y = b.agents[j];
    if (x.finished || y.finished) return (x.finished || 99) - (y.finished || 99);
    return trayTotal(y, need) - trayTotal(x, need) || toLine(b.L, x.index) - toLine(b.L, y.index) || x.bumped - y.bumped || key(x) - key(y) || x.slot - y.slot;
  });
}

// ------------------------------------------------------------------ turn resolution
export const PC_T = { ROLL: 1.0, HOP: 0.18, SWITCH: 0.35, BOOST: 0.3, PAD: 0.12, RAMP: 0.6, BUMP: 0.5, COLLECT: 0.5, PRISM: 0.5, UNLOCK: 0.4, OVERCHARGE: 0.6, FINISH: 1.6, RECOLOUR: 1.0, INTRO: 4, RESULTS: 5, END: 5 };

export type StatKey = 'collects' | 'prisms' | 'bumps' | 'bumped' | 'boosts' | 'switches' | 'pads' | 'ramps' | 'tiles' | 'overcharges';
export interface TurnIO {
  /** event at the current board time (t is filled in by the match) */
  ev(e: Record<string, unknown>): void;
  /** the state now is shown for `dt` seconds */
  mark(dt: number): void;
  stat(slot: number, k: StatKey): void;
}
/** Dry run (AI previews and option previews): no events, no time. */
export const DRY_IO: TurnIO = { ev() {}, mark() {}, stat() {} };

export interface TurnResult { finished: boolean; extra: boolean; collected: number; bumped: number[] }

/** Hops `steps` tiles forward in the agent's lane; stops on the line (index 0) when the finish is unlocked. */
function hop(b: PcBoard, ai: number, steps: number, beat: number, io: TurnIO, event: (path: PcCell[]) => void): boolean {
  const a = b.agents[ai], lap = b.L.lap;
  const path: PcCell[] = [];
  let idx = a.index, fin = false;
  for (let i = 0; i < steps; i++) {
    idx = (idx + 1) % lap;
    path.push([a.lane, idx]);
    if (idx === 0 && a.unlocked) { fin = true; break; }
  }
  event(path);
  for (const [, i] of path) { a.index = i; a.dist++; io.stat(a.slot, 'tiles'); io.mark(beat); }
  return fin;
}

/**
 * One full turn of the acting agent `ai` (dice already rolled in b.move / b.colour). The action must be legal.
 * Order: switch | boost, move, finish, pad, ramp, bump, collect | prism, unlock, overcharge.
 */
export function resolveTurn(b: PcBoard, ai: number, act: PrismAction, fallback: boolean, io: TurnIO): TurnResult {
  const L = b.L, a = b.agents[ai], lap = L.lap, need = L.need;
  const res: TurnResult = { finished: false, extra: false, collected: 0, bumped: [] };
  let steps = b.move;
  if (act.choice === 'switch' && act.side) {
    const to = switchTarget(L, a.lane, act.side);
    if (to >= 0) {
      io.ev({ type: 'switch', board: b.id, player: a.slot, from_lane: a.lane, to_lane: to, index: a.index });
      a.lane = to;
      io.stat(a.slot, 'switches');
      io.mark(PC_T.SWITCH);
      steps = b.move - 1;
    }
  } else if (act.choice === 'boost' && b.colour === a.home) {
    steps = 2 * b.move;
    io.ev({ type: 'boost', board: b.id, player: a.slot, lane: a.lane, index: a.index, steps });
    io.stat(a.slot, 'boosts');
    io.mark(PC_T.BOOST);
  }
  const finish = () => {
    a.finished = ++b.finishedCount;
    a.index = 0;
    io.ev({ type: 'finish', board: b.id, player: a.slot, order: a.finished, lane: a.lane });
    io.mark(PC_T.FINISH);
    res.finished = true;
    return res;
  };
  if (steps > 0) {
    const from = a.index;
    const fin = hop(b, ai, steps, PC_T.HOP, io, (path) => io.ev({
      type: 'move', board: b.id, player: a.slot, choice: act.choice, lane: a.lane, from, to: path.length ? path[path.length - 1][1] : from, path, steps: path.length, fallback,
    }));
    if (fin) return finish();
  }
  let tile = b.track[a.lane][a.index];
  if (tile === PcTile.Pad) {
    const from = a.index;
    io.stat(a.slot, 'pads');
    const fin = hop(b, ai, PC_PAD, PC_T.PAD, io, (path) => io.ev({ type: 'pad', board: b.id, player: a.slot, lane: a.lane, from, to: path[path.length - 1][1], path }));
    if (fin) return finish();
    tile = b.track[a.lane][a.index];
  }
  if (tile === PcTile.RampUp || tile === PcTile.RampDown) {
    const to = a.lane + (tile === PcTile.RampUp ? 2 : -2);
    if (to >= 0 && to < L.lanes) {
      io.ev({ type: 'ramp', board: b.id, player: a.slot, index: a.index, from_lane: a.lane, to_lane: to, from_level: levelOf(L, a.lane), to_level: levelOf(L, to) });
      a.lane = to;
      io.stat(a.slot, 'ramps');
      io.mark(PC_T.RAMP);
      tile = b.track[a.lane][a.index];
    }
  }
  // bump: rivals on the landing tile (same lane), or anywhere on this crossover spot of the figure eight
  const p = L.partner[a.index] ?? -1;
  const onCross = p >= 0;
  const victims = b.agents.filter((o) => o !== a && !o.finished && ((o.lane === a.lane && o.index === a.index) || (onCross && (o.index === a.index || o.index === p))));
  if (victims.length) {
    const from: PcCell[] = [], to: PcCell[] = [];
    for (const v of victims) {
      from.push([v.lane, v.index]);
      v.index = (v.index - PC_BUMP + lap) % lap;
      v.dist -= PC_BUMP;
      v.bumped++;
      to.push([v.lane, v.index]);
      io.stat(v.slot, 'bumped');
      res.bumped.push(v.slot);
    }
    a.bumps += victims.length;
    io.stat(a.slot, 'bumps');
    io.ev({ type: 'bump', board: b.id, player: a.slot, victims: victims.map((v) => v.slot), from, to, cross: onCross && victims.some((v) => v.lane !== a.lane || v.index !== a.index) });
    io.mark(PC_T.BUMP);
  }
  if (isColourTile(tile)) {
    if (a.tray[tile] < need) {
      a.tray[tile]++;
      res.collected++;
      io.stat(a.slot, 'collects');
      io.ev({ type: 'collect', board: b.id, player: a.slot, colour: tile, count: a.tray[tile], tray: trayCode(a), lane: a.lane, index: a.index });
      io.mark(PC_T.COLLECT);
    }
  } else if (tile === PcTile.Prism) {
    const c = b.colour;
    const filled = c >= 0 && c < 6 && a.tray[c] < need;
    if (filled) { a.tray[c]++; res.collected++; io.stat(a.slot, 'prisms'); }
    io.ev({ type: 'prism', board: b.id, player: a.slot, colour: c, filled, tray: trayCode(a), lane: a.lane, index: a.index });
    io.mark(PC_T.PRISM);
  }
  if (!a.unlocked && trayFull(a, need)) {
    a.unlocked = true;
    io.ev({ type: 'unlock', board: b.id, player: a.slot });
    io.mark(PC_T.UNLOCK);
  }
  a.streak = res.collected ? a.streak + 1 : 0;
  if (a.streak >= PC_OVERCHARGE && !a.overUsed) {
    a.overUsed = true;
    a.streak = 0;
    res.extra = true;
    io.stat(a.slot, 'overcharges');
    io.ev({ type: 'overcharge', board: b.id, player: a.slot });
    io.mark(PC_T.OVERCHARGE);
  }
  return res;
}
