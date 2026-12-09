/**
 * PROXPLAY CRICKET engine: the matchup table, ball resolution and the built in strategies.
 *
 * MATCHUP[delivery][shot] = percent chances of [dot, 1, 2, 4, 6, wicket] (each row sums to 100).
 * Design (see packages/sim/scripts/cricket-balance.ts): with a wicket valued at about 6 runs, every attacking shot
 * (drive, loft, slog) has the same value against a uniform mix of deliveries and every delivery has the same value
 * against a uniform mix of attacking shots, so no pure choice dominates and repeating yourself is punished:
 *   yorker beats slog, bouncer beats drive, slower ball beats loft, good length beats drive and loft, wide line beats
 *   slog; while drive punishes slower and wide line, loft punishes bouncer and yorker, slog punishes good length.
 * Single and defend are low risk: they become the right call when wickets are precious (a wicket is worth more).
 */
import type { Rng } from '../../rng';
import { DELIVERIES, OUTCOMES, OUTCOME_RUNS, SHOTS, type Delivery, type Outcome, type Shot, type WicketKind, type CricketPresetId } from './types';

export const MATCHUP: Record<Delivery, Record<Shot, readonly [number, number, number, number, number, number]>> = {
  yorker:      { defend: [83, 14, 0, 0, 0, 3], single: [52, 41, 4, 0, 0, 3], drive: [42, 28, 11, 14, 1, 4], loft: [43, 15, 8, 13, 11, 10], slog: [31, 13, 5, 15, 14, 22] },
  bouncer:     { defend: [87, 10, 0, 0, 0, 3], single: [59, 36, 3, 0, 0, 2], drive: [32, 27, 11, 13, 1, 16], loft: [25, 20, 10, 18, 15, 12], slog: [37, 13, 5, 15, 14, 16] },
  slower:      { defend: [75, 24, 0, 0, 0, 1], single: [39, 53, 5, 0, 0, 3], drive: [27, 36, 14, 18, 1, 4], loft: [36, 14, 7, 12, 11, 20], slog: [42, 12, 5, 14, 13, 14] },
  good_length: { defend: [86, 12, 0, 0, 0, 2], single: [49, 43, 4, 0, 0, 4], drive: [53, 20, 8, 10, 1, 8], loft: [46, 13, 7, 12, 10, 12], slog: [29, 16, 6, 18, 17, 14] },
  wide_line:   { defend: [92, 8, 0, 0, 0, 0], single: [44, 49, 4, 0, 0, 3], drive: [28, 34, 14, 17, 1, 6], loft: [44, 13, 7, 12, 10, 14], slog: [19, 16, 6, 18, 17, 24] },
};

/** expected runs and wicket chance of a matchup */
export function cellStats(d: Delivery, s: Shot): { runs: number; wicket: number } {
  const p = MATCHUP[d][s];
  return { runs: (p[1] + 2 * p[2] + 4 * p[3] + 6 * p[4]) / 100, wicket: p[5] / 100 };
}
/** batter value of a matchup when a wicket costs `L` runs */
export const cellValue = (d: Delivery, s: Shot, L: number) => { const c = cellStats(d, s); return c.runs - L * c.wicket; };

const WICKET_KIND: Record<Delivery, Partial<Record<Shot, WicketKind>>> = {
  yorker: { defend: 'lbw', single: 'run_out', drive: 'bowled', loft: 'bowled', slog: 'bowled' },
  bouncer: { defend: 'caught', single: 'run_out', drive: 'caught_behind', loft: 'caught', slog: 'caught' },
  slower: { defend: 'caught', single: 'run_out', drive: 'caught', loft: 'caught', slog: 'bowled' },
  good_length: { defend: 'lbw', single: 'run_out', drive: 'caught_behind', loft: 'caught', slog: 'stumped' },
  wide_line: { defend: 'caught_behind', single: 'run_out', drive: 'caught_behind', loft: 'caught', slog: 'caught_behind' },
};

/** Base flight direction per shot (radians around the batter; 0 = straight back past the bowler, + = off side). */
const SHOT_DIR: Record<Shot, number> = { defend: 0.05, single: 1.2, drive: 0.35, loft: -0.15, slog: -0.95 };
const SHOT_DIR_JIT: Record<Shot, number> = { defend: 0.3, single: 1.0, drive: 0.6, loft: 0.5, slog: 0.45 };

export interface BallResult { outcome: Outcome; code: number; runs: number; wicket: WicketKind | null; dir: number; dist: number }

/**
 * Resolve one ball. Consumes exactly 3 rng values (outcome, direction, distance) whatever the choices, so action
 * choices never shift the random stream of later balls.
 */
export function resolveBall(d: Delivery, s: Shot, rng: Rng): BallResult {
  const r = rng() * 100, rj = rng() * 2 - 1, rd = rng();
  const p = MATCHUP[d][s];
  let code = 0, acc = 0;
  for (let i = 0; i < 6; i++) { acc += p[i]; if (r < acc) { code = i; break; } code = i; }
  const outcome = OUTCOMES[code];
  const runs = OUTCOME_RUNS[code];
  const wicket = outcome === 'wicket' ? (WICKET_KIND[d][s] ?? 'caught') : null;
  let dir = SHOT_DIR[s] + rj * SHOT_DIR_JIT[s];
  let dist: number;
  if (wicket === 'bowled' || wicket === 'lbw' || wicket === 'stumped') { dist = 0.3 + rd * 0.5; dir = Math.PI; } // ball goes through to the stumps
  else if (wicket === 'caught_behind') { dist = 6 + rd * 5; dir = Math.PI + rj * 0.35; }
  else if (wicket === 'caught') dist = s === 'defend' ? 3 + rd * 4 : 24 + rd * 22;
  else if (wicket === 'run_out') dist = 10 + rd * 8;
  else if (runs === 6) dist = 72 + rd * 22;
  else if (runs === 4) dist = 62 + rd * 4;
  else if (runs === 2) dist = 34 + rd * 16;
  else if (runs === 1) dist = 12 + rd * 18;
  else dist = s === 'defend' ? 2 + rd * 5 : 8 + rd * 18; // dot: fielded in the ring
  if (d === 'wide_line' && outcome === 'dot' && s === 'defend') { dir = Math.PI + 0.25; dist = 9; } // left alone, keeper takes it
  return { outcome, code, runs, wicket, dir: Math.round(dir * 1000) / 1000, dist: Math.round(dist * 10) / 10 };
}

/* ---------------------------------------------------------------- situation and strategies */
export interface CricketView {
  role: 'batting' | 'bowling';
  /** balls left in this innings (incl. this one) */
  ballsLeft: number;
  wicketsLeft: number;
  /** runs needed to win (chasing / super ball 2nd), null when setting a total */
  needed: number | null;
  /** opponent's choices in their current role, oldest first (up to 12) */
  oppRecent: string[];
  /** my choices in my current role, oldest first */
  myRecent: string[];
  superBall: boolean;
}

/** How many runs a wicket is worth to the batting side right now (situational risk). */
export function wicketCost(v: CricketView): number {
  if (v.superBall) return 0.5;
  let L = 2 + (1.2 * v.ballsLeft) / Math.max(1, v.wicketsLeft);
  if (v.wicketsLeft <= 1) L += 4; // last wicket ends the innings
  if (v.needed !== null) {
    const rr = v.needed / Math.max(1, v.ballsLeft);
    if (rr > 1.4) L *= 1.4 / rr; // must attack
    else if (rr < 0.7) L *= 1 + (0.7 - rr) * 3; // cruising: protect the wicket
  }
  return Math.max(0.5, Math.min(30, L));
}

/** Zero sum mixed equilibrium by fictitious play (bowler minimises batter value). Small and fast (5x5). */
export function equilibrium(L: number, iters = 400): { bowl: number[]; bat: number[]; value: number } {
  const M = DELIVERIES.map((d) => SHOTS.map((s) => cellValue(d, s, L)));
  const rc = [0, 0, 0, 0, 0], cc = [0, 0, 0, 0, 0], rowPay = [0, 0, 0, 0, 0], colPay = [0, 0, 0, 0, 0];
  let r = 0, c = 2;
  for (let it = 0; it < iters; it++) {
    rc[r]++; cc[c]++;
    for (let i = 0; i < 5; i++) rowPay[i] += M[i][c];
    for (let j = 0; j < 5; j++) colPay[j] += M[r][j];
    r = 0; c = 0;
    for (let i = 1; i < 5; i++) { if (rowPay[i] < rowPay[r] - 1e-12) r = i; if (colPay[i] > colPay[c] + 1e-12) c = i; }
  }
  const bowl = rc.map((x) => x / iters), bat = cc.map((x) => x / iters);
  let value = 0;
  for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) value += bowl[i] * bat[j] * M[i][j];
  return { bowl, bat, value };
}
const EQ_CACHE = new Map<number, ReturnType<typeof equilibrium>>();
function eqFor(L: number) {
  const k = Math.round(L * 2) / 2;
  let e = EQ_CACHE.get(k);
  if (!e) { e = equilibrium(k); EQ_CACHE.set(k, e); }
  return e;
}

/** Probability that a shot scores at least `need` runs (last ball finishes). */
function pAtLeast(d: Delivery, s: Shot, need: number) {
  const p = MATCHUP[d][s];
  let acc = 0;
  for (let i = 0; i < 5; i++) if (OUTCOME_RUNS[i] >= need) acc += p[i];
  return acc / 100;
}

/** Opponent tendency from recent choices (recency weighted, Laplace smoothed). */
function tendency<T extends string>(all: readonly T[], recent: string[]): number[] {
  const w = all.map(() => 1);
  const n = recent.length;
  recent.forEach((x, i) => { const k = all.indexOf(x as T); if (k >= 0) w[k] += 1 + (2 * (i + 1)) / Math.max(1, n); });
  const s = w.reduce((a, b) => a + b, 0);
  return w.map((x) => x / s);
}

function pick<T>(items: readonly T[], weights: number[], rng: Rng): T {
  const s = weights.reduce((a, b) => a + Math.max(0, b), 0);
  let r = rng() * s;
  for (let i = 0; i < items.length; i++) { r -= Math.max(0, weights[i]); if (r < 0) return items[i]; }
  return items[items.length - 1];
}
/** softmax pick (low temperature = greedy) */
function soft<T>(items: readonly T[], scores: number[], temp: number, rng: Rng): T {
  const m = Math.max(...scores);
  return pick(items, scores.map((s) => Math.exp((s - m) / temp)), rng);
}

/** Batter's score for each shot given a belief over deliveries. */
function shotScores(v: CricketView, belief: number[]): number[] {
  const L = wicketCost(v);
  const finish = v.needed !== null && v.ballsLeft === 1;
  return SHOTS.map((s) => DELIVERIES.reduce((a, d, i) => a + belief[i] * (finish ? pAtLeast(d, s, v.needed!) * 10 : cellValue(d, s, L)), 0));
}
function deliveryScores(v: CricketView, belief: number[]): number[] {
  // bowler: minimise the batter's value (scores are negated so higher = better for the bowler)
  const L = wicketCost({ ...v, role: 'batting' });
  const finish = v.needed !== null && v.ballsLeft === 1;
  return DELIVERIES.map((d) => -SHOTS.reduce((a, s, j) => a + belief[j] * (finish ? pAtLeast(d, s, v.needed!) * 10 : cellValue(d, s, L)), 0));
}

/**
 * Built in strategy. Always consumes exactly 2 rng values so submissions never shift the stream.
 */
export function cricketDecide(preset: CricketPresetId, v: CricketView, rng: Rng): Shot | Delivery {
  const r1 = rng(), r2 = rng();
  let k = 0;
  const rr = () => (k++ === 0 ? r1 : r2);
  const L = wicketCost(v.role === 'batting' ? v : { ...v, role: 'batting' });
  const late = v.ballsLeft <= 3;
  const chaseHard = v.needed !== null && v.needed / Math.max(1, v.ballsLeft) > 1.6;
  if (v.role === 'batting') {
    switch (preset) {
      case 'slogger':
        if (v.wicketsLeft <= 1 && !chaseHard && !late) return pick(SHOTS, [0, 0.25, 0.4, 0.35, 0], rr);
        return pick(SHOTS, [0, 0.03, 0.17, 0.38, 0.42], rr);
      case 'accumulator':
        if (chaseHard || (late && v.needed !== null && v.needed > v.ballsLeft)) return pick(SHOTS, [0, 0.15, 0.45, 0.3, 0.1], rr);
        if (v.wicketsLeft <= 1) return pick(SHOTS, [0.25, 0.5, 0.25, 0, 0], rr);
        return pick(SHOTS, [0.08, 0.42, 0.4, 0.1, 0], rr);
      case 'death':
        if (late || chaseHard) return pick(SHOTS, [0, 0.05, 0.25, 0.35, 0.35], rr);
        return pick(SHOTS, [0.1, 0.45, 0.4, 0.05, 0], rr);
      case 'reader': {
        if (rr() < 0.15) return pick(SHOTS, eqFor(L).bat, rr); // stay unpredictable
        return soft(SHOTS, shotScores(v, tendency(DELIVERIES, v.oppRecent)), 0.08, rr);
      }
      default: {
        // tactician: equilibrium mix for the current risk, with a last ball finisher
        if (v.needed !== null && v.ballsLeft === 1) return soft(SHOTS, shotScores(v, eqFor(L).bowl), 0.15, rr);
        return pick(SHOTS, eqFor(L).bat, rr);
      }
    }
  }
  switch (preset) {
    case 'slogger': return pick(DELIVERIES, [0.35, 0.45, 0, 0.2, 0], rr);
    case 'accumulator': return pick(DELIVERIES, [0.05, 0, 0.25, 0.4, 0.3], rr);
    case 'death':
      if (late) return pick(DELIVERIES, [0.55, 0.05, 0.3, 0, 0.1], rr);
      return pick(DELIVERIES, [0.1, 0.15, 0.25, 0.3, 0.2], rr);
    case 'reader': {
      if (rr() < 0.15) return pick(DELIVERIES, eqFor(L).bowl, rr);
      return soft(DELIVERIES, deliveryScores(v, tendency(SHOTS, v.oppRecent)), 0.08, rr);
    }
    default: {
      if (v.needed !== null && v.ballsLeft === 1) return soft(DELIVERIES, deliveryScores(v, eqFor(L).bat), 0.15, rr);
      return pick(DELIVERIES, eqFor(L).bowl, rr);
    }
  }
}
