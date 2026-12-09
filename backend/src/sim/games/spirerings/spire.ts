/**
 * SPIRE OF RINGS core: stage layout generator, board state and the turn resolution shared by the match (real run, with
 * events and timeline marks) and the built in agents (dry previews on a cloned board).
 */
import { fnv1a, mulberry32 } from '../../rng';
import { SPIRE_KIND_DEFS } from './catalog';
import { SR_HAND, SR_RELIC_RECHARGE, SR_SNAKE, SR_TILES, SpireTile, type SpireCard, type SpireKind } from './types';

const N = SR_TILES;
export const mod12 = (v: number) => ((v % N) + N) % N;
/** signed circular difference b - a in -5..6 */
export const circ = (d: number) => { const m = mod12(d); return m > 6 ? m - N : m; };
export const circDist = (a: number, b: number) => Math.abs(circ(b - a));
const HAZARDS = new Set<number>([SpireTile.Skull, SpireTile.Snake, SpireTile.Pit, SpireTile.Lava]);

export interface SpireLayout {
  kind: SpireKind; rings: number; roundCap: number;
  tiles: number[][]; feet: number[][]; gates: number[][]; door: number;
  deck: Record<SpireCard, number>; autorotate: boolean; wind: boolean;
  /** auto rotation direction per ring (frozen spire) */
  autoDir: number[];
}

/** Seeded stage layout; every board of a stage uses the same one. Balance rules: see rules.ts. */
export function spireLayout(kind: SpireKind, seed: number): SpireLayout {
  const def = SPIRE_KIND_DEFS[kind];
  const R = def.rings;
  const rng = mulberry32((seed >>> 0) ^ 0x5bd1e995);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rng() * xs.length)];
  const shuffle = <T,>(xs: T[]) => { const a = xs.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const tiles: number[][] = [], feet: number[][] = [], gates: number[][] = [[]];
  let door = 0;
  // base ring: even tiles are plain start tiles, feet on every 4th odd tile, the three base specials between them
  {
    const row = new Array(N).fill(SpireTile.Plain);
    const phase = rng() < 0.5 ? 1 : 3;
    const f = [phase, phase + 4, phase + 8].map(mod12);
    f.forEach((k) => (row[k] = SpireTile.Ladder));
    shuffle(def.baseSpecials).forEach((s, i) => (row[mod12(phase + 2 + i * 4)] = s));
    tiles.push(row); feet.push(f);
  }
  for (let r = 1; r < R; r++) {
    const top = r === R - 1;
    let done = false;
    for (let attempt = 0; attempt < 400 && !done; attempt++) {
      const row = new Array(N).fill(SpireTile.Plain);
      const g0 = Math.floor(rng() * N), g1 = mod12(g0 + 5 + Math.floor(rng() * 3));
      const g = [g0, g1].sort((a, b) => a - b);
      g.forEach((k) => (row[k] = SpireTile.Gate));
      let f: number[] = [];
      let d = -1;
      if (top) {
        const cands = Array.from({ length: N }, (_, k) => k).filter((k) => g.every((x) => circDist(x, k) >= 3));
        if (!cands.length) continue;
        d = pick(cands);
        row[d] = SpireTile.Door;
      } else {
        const want = def.feet[r] ?? 2;
        const free = shuffle(Array.from({ length: N }, (_, k) => k).filter((k) => row[k] === SpireTile.Plain));
        for (const k of free) if (f.length < want && f.every((x) => circDist(x, k) >= 3)) f.push(k);
        if (f.length < want) continue;
        f.sort((a, b) => a - b);
        f.forEach((k) => (row[k] = SpireTile.Ladder));
      }
      const specials = top ? def.topSpecials : def.midSpecials;
      const free = shuffle(Array.from({ length: N }, (_, k) => k).filter((k) => row[k] === SpireTile.Plain));
      if (free.length < specials.length) continue;
      specials.forEach((s, i) => (row[free[i]] = s));
      // balance: no foot (or the door) between two hazards; no two hazards side by side
      const guarded = top ? [d] : f;
      if (guarded.some((k) => HAZARDS.has(row[mod12(k - 1)]) && HAZARDS.has(row[mod12(k + 1)]))) continue;
      if (row.some((x, k) => HAZARDS.has(x) && HAZARDS.has(row[mod12(k + 1)]))) continue;
      tiles.push(row); feet.push(f); gates.push(g);
      if (top) door = d;
      done = true;
    }
    if (!done) {
      // deterministic fallback (never expected): gates opposite, feet spread, specials on the remaining tiles
      const row = new Array(N).fill(SpireTile.Plain);
      const g = [0, 6]; g.forEach((k) => (row[k] = SpireTile.Gate));
      const f = top ? [] : [2, 8, 5].slice(0, def.feet[r] ?? 2).sort((a, b) => a - b);
      f.forEach((k) => (row[k] = SpireTile.Ladder));
      if (top) { door = 3; row[3] = SpireTile.Door; }
      const free = Array.from({ length: N }, (_, k) => k).filter((k) => row[k] === SpireTile.Plain);
      (top ? def.topSpecials : def.midSpecials).forEach((s, i) => (row[free[(i * 2) % free.length]] = s));
      tiles.push(row); feet.push(f); gates.push(g);
    }
  }
  const s0 = rng() < 0.5 ? 1 : -1;
  return {
    kind, rings: R, roundCap: def.roundCap, tiles, feet, gates, door, deck: def.deck, autorotate: def.autorotate, wind: def.wind,
    autoDir: Array.from({ length: R }, (_, r) => (r % 2 === 0 ? s0 : -s0)),
  };
}

/** Base tiles for n agents: evenly spread even tiles (all plain). */
export function spireStarts(n: number): number[] {
  return Array.from({ length: n }, (_, i) => mod12(2 * Math.round((i * 6) / n)));
}

// ------------------------------------------------------------------ board state
export interface SpAgent {
  slot: number; ring: number; tile: number; cards: SpireCard[]; skip: boolean;
  /** summit order on this board (0 = still climbing) */
  summit: number;
  /** own turns in a row without a climb (Echo of the Spire) */
  noClimb: number;
  skipped: number;
}
export interface SpBoard {
  id: number; L: SpireLayout;
  off: number[]; lock: number[]; spent: number[];
  /** relicBack[r * 12 + k] = round in which a taken relic is back (0 = ready) */
  relicBack: number[];
  agents: SpAgent[]; order: number[]; turnIdx: number; round: number; summits: number; need: number;
  done: boolean; endReason: 'summit' | 'cap' | null;
  actor: number; die: number; echo: boolean;
}

export function cloneBoard(b: SpBoard): SpBoard {
  return {
    ...b, off: b.off.slice(), lock: b.lock.slice(), spent: b.spent.slice(), relicBack: b.relicBack.slice(),
    agents: b.agents.map((a) => ({ ...a, cards: a.cards.slice() })), order: b.order,
  };
}

export const absOf = (b: SpBoard, r: number, k: number) => mod12(k + b.off[r]);
export const isHole = (b: SpBoard, r: number, k: number) => b.L.tiles[r][k] === SpireTile.Lava && ((b.spent[r] >> k) & 1) === 1;
export const relicReady = (b: SpBoard, r: number, k: number) => b.L.tiles[r][k] === SpireTile.Relic && ((b.spent[r] >> k) & 1) === 0;

/** Gate tile on ring r + 1 that the ladder foot (r, k) lines up with under `offs`, else -1. */
export function alignedGate(L: SpireLayout, offs: number[], r: number, k: number): number {
  if (r >= L.rings - 1 || L.tiles[r][k] !== SpireTile.Ladder) return -1;
  const a = mod12(k + offs[r]);
  for (const g of L.gates[r + 1]) if (mod12(g + offs[r + 1]) === a) return g;
  return -1;
}

/** Rotations (ring, steps) that line the foot (r, k) up with a gate this turn; [] when not a foot. `now` = aligned already. */
export function climbRotations(L: SpireLayout, offs: number[], locks: number[], r: number, k: number): { now: boolean; rotations: { ring: number; steps: number }[] } {
  if (r >= L.rings - 1 || L.tiles[r][k] !== SpireTile.Ladder) return { now: false, rotations: [] };
  const a = mod12(k + offs[r]);
  const out: { ring: number; steps: number }[] = [];
  let now = false;
  for (const g of L.gates[r + 1]) {
    const ga = mod12(g + offs[r + 1]);
    const d = circ(ga - a);
    if (d === 0) { now = true; continue; }
    if (Math.abs(d) <= 2) {
      if (locks[r] === -1) out.push({ ring: r, steps: d });
      if (locks[r + 1] === -1) out.push({ ring: r + 1, steps: -d });
    }
  }
  return { now, rotations: out };
}

/** Circular move distance used for rankings: to the door on the top ring, else to an aligned foot (20 + nearest foot when none). */
export function progressDist(b: SpBoard, a: SpAgent): number {
  const L = b.L;
  if (a.summit) return 0;
  if (a.ring === L.rings - 1) return circDist(a.tile, L.door);
  let best = 99;
  for (const f of L.feet[a.ring]) if (alignedGate(L, b.off, a.ring, f) >= 0) best = Math.min(best, circDist(a.tile, f));
  if (best < 99) return best;
  for (const f of L.feet[a.ring]) best = Math.min(best, 20 + circDist(a.tile, f));
  return best;
}

/** Strict board ranking (agent indices): summit order, ring, distance, fewer skips, seeded draw. */
export function boardRanking(b: SpBoard, seedKey: string): number[] {
  const key = (a: SpAgent) => parseInt(fnv1a(`${seedKey}:${b.id}:${a.slot}`), 16);
  return b.agents.map((_, i) => i).sort((i, j) => {
    const x = b.agents[i], y = b.agents[j];
    if (x.summit || y.summit) return (x.summit || 99) - (y.summit || 99);
    return y.ring - x.ring || progressDist(b, x) - progressDist(b, y) || x.skipped - y.skipped || key(x) - key(y) || x.slot - y.slot;
  });
}

// ------------------------------------------------------------------ turn resolution
export const SR_T = { ROLL: 1.0, HOP: 0.25, SLIDE: 0.3, SHOVE: 0.35, TRAP: 0.6, DROP: 0.9, SNAKE_HOP: 0.15, RELIC: 0.6, CRUMBLE: 0.6, SHIELD: 0.5, ROTATE: 0.6, CLIMB: 0.9, KEY: 0.5, SUMMIT: 1.6, SKIP: 0.6, ROUND: 0.6, WIND: 1.0, INTRO: 4, RESULTS: 5, END: 5 };

export type StatKey = 'climbs' | 'ropes' | 'drops' | 'shoves' | 'shoved' | 'relics' | 'keys' | 'shields' | 'rotations' | 'snakes' | 'pits' | 'tiles';
export interface TurnIO {
  /** event at the current board time (t is filled in by the match) */
  ev(e: Record<string, unknown>): void;
  /** the state now is shown for `dt` seconds */
  mark(dt: number): void;
  draw(): SpireCard;
  stat(slot: number, k: StatKey): void;
}
/** Dry run (AI previews): no events, no time, an unknown card for relics. */
export const DRY_IO: TurnIO = { ev() {}, mark() {}, draw: () => '?' as unknown as SpireCard, stat() {} };

function useShield(b: SpBoard, a: SpAgent, blocked: string, io: TurnIO): boolean {
  const i = a.cards.indexOf('shield');
  if (i < 0) return false;
  a.cards.splice(i, 1);
  io.ev({ type: 'shield', board: b.id, player: a.slot, blocked });
  io.stat(a.slot, 'shields');
  io.mark(SR_T.SHIELD);
  return true;
}
function drop(b: SpBoard, a: SpAgent, cause: 'skull' | 'hole', io: TurnIO) {
  const abs = absOf(b, a.ring, a.tile), nr = a.ring - 1, nk = mod12(abs - b.off[nr]);
  io.ev({ type: 'drop', board: b.id, player: a.slot, from_ring: a.ring, to_ring: nr, from_tile: a.tile, to_tile: nk, abs, cause });
  a.ring = nr; a.tile = nk;
  io.stat(a.slot, 'drops');
  io.mark(SR_T.DROP);
}

export function releaseLocks(b: SpBoard, slot: number, io: TurnIO) {
  for (let r = 0; r < b.L.rings; r++) if (b.lock[r] === slot) { b.lock[r] = -1; io.ev({ type: 'unlock', board: b.id, player: slot, ring: r }); }
}

/**
 * Steps 1 to 3 of a turn: move (ice slides one extra), summit check, shove, landing tile effect.
 * Returns true when the agent entered the summit chamber (its turn ends there).
 */
export function resolveMove(b: SpBoard, ai: number, steps: number, sign: 1 | -1, boost: boolean, fallback: boolean, io: TurnIO): boolean {
  const L = b.L, a = b.agents[ai], r = a.ring, top = L.rings - 1, from = a.tile;
  const path: number[] = [];
  let k = a.tile;
  for (let i = 0; i < steps; i++) { k = mod12(k + sign); path.push(k); }
  let summit = r === top && k === L.door;
  let slide = false;
  if (!summit && L.tiles[r][k] === SpireTile.Ice) {
    k = mod12(k + sign); path.push(k); slide = true;
    summit = r === top && k === L.door;
  }
  io.ev({ type: 'move', board: b.id, player: a.slot, ring: r, from, to: k, path, dir: sign, steps, boost, slide, fallback });
  for (let i = 0; i < path.length; i++) { a.tile = path[i]; io.stat(a.slot, 'tiles'); io.mark(slide && i === path.length - 1 ? SR_T.SLIDE : SR_T.HOP); }
  if (summit) {
    a.summit = ++b.summits;
    a.noClimb = 0;
    releaseLocks(b, a.slot, io);
    io.ev({ type: 'summit', board: b.id, player: a.slot, order: a.summit });
    io.mark(SR_T.SUMMIT);
    return true;
  }
  // shove: rivals on the landing tile slide one tile onward (they trigger nothing; the door is skipped)
  const victims = b.agents.filter((o) => o !== a && !o.summit && o.ring === r && o.tile === k);
  if (victims.length) {
    const to: number[] = [];
    for (const v of victims) {
      let nk = mod12(k + sign);
      if (r === top && nk === L.door) nk = mod12(nk + sign);
      v.tile = nk; to.push(nk);
      io.stat(v.slot, 'shoved');
    }
    io.stat(a.slot, 'shoves');
    io.ev({ type: 'shove', board: b.id, player: a.slot, ring: r, victims: victims.map((v) => v.slot), to });
    io.mark(SR_T.SHOVE);
  }
  // landing tile
  const type = L.tiles[r][k];
  if (type === SpireTile.Skull) {
    if (!useShield(b, a, 'skull', io)) {
      io.ev({ type: 'trap', board: b.id, player: a.slot, ring: r, tile: k, effect: r === 0 ? 'skip' : 'drop' });
      io.mark(SR_T.TRAP);
      if (r === 0) a.skip = true; else drop(b, a, 'skull', io);
    }
  } else if (type === SpireTile.Snake) {
    if (!useShield(b, a, 'snake', io)) {
      const sp: number[] = [];
      let s = k;
      for (let i = 0; i < SR_SNAKE; i++) { s = mod12(s - sign); sp.push(s); }
      if (r === top && s === L.door) { s = mod12(s - sign); sp.push(s); }
      io.ev({ type: 'snake', board: b.id, player: a.slot, ring: r, from: k, to: s, path: sp });
      io.stat(a.slot, 'snakes');
      for (const p of sp) { a.tile = p; io.mark(SR_T.SNAKE_HOP); }
    }
  } else if (type === SpireTile.Pit) {
    if (!useShield(b, a, 'pit', io)) {
      a.skip = true;
      io.stat(a.slot, 'pits');
      io.ev({ type: 'pit', board: b.id, player: a.slot, ring: r, tile: k });
      io.mark(SR_T.TRAP);
    }
  } else if (type === SpireTile.Relic && relicReady(b, r, k)) {
    b.spent[r] |= 1 << k;
    b.relicBack[r * N + k] = b.round + SR_RELIC_RECHARGE;
    const card = a.cards.length < SR_HAND ? io.draw() : null;
    if (card) a.cards.push(card);
    io.stat(a.slot, 'relics');
    io.ev({ type: 'relic', board: b.id, player: a.slot, ring: r, tile: k, card });
    io.mark(SR_T.RELIC);
  } else if (type === SpireTile.Lava) {
    if (!isHole(b, r, k)) {
      b.spent[r] |= 1 << k;
      io.ev({ type: 'crumble', board: b.id, player: a.slot, ring: r, tile: k });
      io.mark(SR_T.CRUMBLE);
    } else if (!useShield(b, a, 'hole', io)) {
      io.ev({ type: 'fall', board: b.id, player: a.slot, ring: r, tile: k, effect: r === 0 ? 'skip' : 'drop' });
      io.mark(SR_T.TRAP);
      if (r === 0) a.skip = true; else drop(b, a, 'hole', io);
    }
  }
  return false;
}

/** Steps 4 to 6: optional rotation, ladder check, Rope, Key. Returns true when the agent climbed. */
export function resolveAfter(b: SpBoard, ai: number, act: { rotate: { ring: number; steps: number } | null; card: 'rope' | 'key' | null; key_ring?: number }, io: TurnIO): boolean {
  const L = b.L, a = b.agents[ai], top = L.rings - 1;
  let climbed = false;
  if (act.rotate && act.rotate.ring >= 0 && act.rotate.ring < L.rings && b.lock[act.rotate.ring] === -1) {
    const { ring, steps } = act.rotate;
    b.off[ring] = mod12(b.off[ring] + steps);
    io.ev({ type: 'rotate', board: b.id, player: a.slot, ring, steps });
    io.stat(a.slot, 'rotations');
    io.mark(SR_T.ROTATE);
  }
  const g = alignedGate(L, b.off, a.ring, a.tile);
  if (g >= 0) {
    io.ev({ type: 'climb', board: b.id, player: a.slot, from_ring: a.ring, to_ring: a.ring + 1, from_tile: a.tile, to_tile: g, abs: absOf(b, a.ring, a.tile) });
    a.ring++; a.tile = g; climbed = true;
    io.stat(a.slot, 'climbs');
    io.mark(SR_T.CLIMB);
  }
  if (act.card === 'rope' && a.ring < top) {
    const i = a.cards.indexOf('rope');
    if (i >= 0) {
      a.cards.splice(i, 1);
      const abs = absOf(b, a.ring, a.tile), nr = a.ring + 1;
      let nk = mod12(abs - b.off[nr]);
      if (nr === top && nk === L.door) nk = mod12(nk + 1); // a Rope never enters the summit chamber
      io.ev({ type: 'rope', board: b.id, player: a.slot, from_ring: a.ring, to_ring: nr, from_tile: a.tile, to_tile: nk, abs });
      a.ring = nr; a.tile = nk; climbed = true;
      io.stat(a.slot, 'ropes');
      io.mark(SR_T.CLIMB);
    }
  }
  if (act.card === 'key' && typeof act.key_ring === 'number' && act.key_ring >= 0 && act.key_ring < L.rings && b.lock[act.key_ring] === -1) {
    const i = a.cards.indexOf('key');
    if (i >= 0) {
      a.cards.splice(i, 1);
      b.lock[act.key_ring] = a.slot;
      io.ev({ type: 'key', board: b.id, player: a.slot, ring: act.key_ring });
      io.stat(a.slot, 'keys');
      io.mark(SR_T.KEY);
    }
  }
  a.noClimb = climbed ? 0 : a.noClimb + 1;
  return climbed;
}
