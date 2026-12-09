/**
 * CHESS built-in engine: a small deterministic alpha-beta search (iterative deepening, MVV-LVA ordering, capture
 * quiescence) bounded by a NODE budget (not wall time) so results never depend on server speed. Each style weights a
 * hand written evaluation differently and picks among near-equal root moves with a seeded tiebreak.
 */
import type { Rng } from '../../rng';
import { BISHOP, KING, KNIGHT, PAWN, Position, QUEEN, ROOK, WHITE, mFlag, mFrom, mPromo, FLAG_CASTLE } from './board';
import type { ChessPresetId } from './types';

export interface ChessStyle {
  /** piece square tables */
  pst: number;
  /** pieces swarming the enemy king */
  attack: number;
  /** own pawn shield + king exposure */
  kingSafety: number;
  /** doubled / isolated / passed pawns */
  pawns: number;
  /** simplify when ahead in material */
  trade: number;
  /** central space and development early on */
  space: number;
  /** node budget per move and depth cap */
  nodes: number;
  maxDepth: number;
  /** root tiebreak window (centipawns): moves within this of the best may be chosen */
  noise: number;
  /** extra window during the first plies (opening variety) */
  openingNoise: number;
  /** bonus for checks / captures at the root (centipawns) */
  initiative: number;
}

export const CHESS_STYLES: Record<ChessPresetId, ChessStyle> = {
  aggressive: { pst: 0.8, attack: 2.4, kingSafety: 0.45, pawns: 0.7, trade: 0, space: 1.2, nodes: 2000, maxDepth: 4, noise: 14, openingNoise: 30, initiative: 18 },
  positional: { pst: 1.45, attack: 0.6, kingSafety: 1.0, pawns: 1.7, trade: 0.5, space: 1.6, nodes: 2000, maxDepth: 4, noise: 8, openingNoise: 22, initiative: 0 },
  solid: { pst: 1.0, attack: 0.3, kingSafety: 2.2, pawns: 1.2, trade: 1.6, space: 0.6, nodes: 2000, maxDepth: 4, noise: 6, openingNoise: 18, initiative: -6 },
  tactical: { pst: 0.9, attack: 1.0, kingSafety: 0.9, pawns: 0.8, trade: 0.4, space: 0.8, nodes: 4000, maxDepth: 5, noise: 4, openingNoise: 20, initiative: 6 },
  balanced: { pst: 1.0, attack: 1.0, kingSafety: 1.0, pawns: 1.0, trade: 0.6, space: 1.0, nodes: 2400, maxDepth: 4, noise: 10, openingNoise: 24, initiative: 4 },
};

const VAL = [0, 100, 320, 330, 500, 900, 0];
const MATE = 100000;

// Piece square tables (white's view, index 0 = a8 ... 63 = h1), classic simplified evaluation values.
const PST: number[][] = [
  [],
  [0, 0, 0, 0, 0, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50, 50, 10, 10, 20, 30, 30, 20, 10, 10, 5, 5, 10, 25, 25, 10, 5, 5, 0, 0, 0, 20, 20, 0, 0, 0, 5, -5, -10, 0, 0, -10, -5, 5, 5, 10, 10, -20, -20, 10, 10, 5, 0, 0, 0, 0, 0, 0, 0, 0],
  [-50, -40, -30, -30, -30, -30, -40, -50, -40, -20, 0, 0, 0, 0, -20, -40, -30, 0, 10, 15, 15, 10, 0, -30, -30, 5, 15, 20, 20, 15, 5, -30, -30, 0, 15, 20, 20, 15, 0, -30, -30, 5, 10, 15, 15, 10, 5, -30, -40, -20, 0, 5, 5, 0, -20, -40, -50, -40, -30, -30, -30, -30, -40, -50],
  [-20, -10, -10, -10, -10, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 10, 10, 5, 0, -10, -10, 5, 5, 10, 10, 5, 5, -10, -10, 0, 10, 10, 10, 10, 0, -10, -10, 10, 10, 10, 10, 10, 10, -10, -10, 5, 0, 0, 0, 0, 5, -10, -20, -10, -10, -10, -10, -10, -10, -20],
  [0, 0, 0, 0, 0, 0, 0, 0, 5, 10, 10, 10, 10, 10, 10, 5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, 0, 0, 0, 5, 5, 0, 0, 0],
  [-20, -10, -10, -5, -5, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 5, 5, 5, 0, -10, -5, 0, 5, 5, 5, 5, 0, -5, 0, 0, 5, 5, 5, 5, 0, -5, -10, 5, 5, 5, 5, 5, 0, -10, -10, 0, 5, 0, 0, 0, 0, -10, -20, -10, -10, -5, -5, -10, -10, -20],
  [-30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -20, -30, -30, -40, -40, -30, -30, -20, -10, -20, -20, -20, -20, -20, -20, -10, 20, 20, 0, 0, 0, 0, 20, 20, 20, 30, 10, 0, 0, 10, 30, 20],
];
const KING_END = [-50, -40, -30, -20, -20, -30, -40, -50, -30, -20, -10, 0, 0, -10, -20, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -30, 0, 0, 0, 0, -30, -30, -50, -30, -30, -30, -30, -30, -30, -50];
const PASSED = [0, 6, 12, 22, 38, 62, 100, 0];

const wPawnF = new Int8Array(8), bPawnF = new Int8Array(8), wMinR = new Int8Array(8), bMinR = new Int8Array(8), wMaxR = new Int8Array(8), bMaxR = new Int8Array(8);

/** Static evaluation in centipawns from the side to move's point of view. */
export function evaluate(p: Position, st: ChessStyle): number {
  const b = p.b;
  let mat = 0, pos = 0, phase = 0, wNon = 0, bNon = 0, wB = 0, bB = 0;
  wPawnF.fill(0); bPawnF.fill(0); wMinR.fill(8); bMinR.fill(8); wMaxR.fill(-1); bMaxR.fill(-1);
  const kw = p.kw, kb = p.kb;
  let attW = 0, attB = 0, space = 0;
  for (let sq = 0; sq < 120; sq++) {
    if (sq & 0x88) { sq += 7; continue; }
    const v = b[sq];
    if (!v) continue;
    const r = sq >> 4, f = sq & 7;
    if (v > 0) {
      const idx = (7 - r) * 8 + f;
      mat += VAL[v];
      if (v !== KING) pos += PST[v][idx];
      if (v === PAWN) { wPawnF[f]++; if (r < wMinR[f]) wMinR[f] = r; if (r > wMaxR[f]) wMaxR[f] = r; if ((f === 3 || f === 4) && r >= 3) space += 8; }
      else if (v !== KING) {
        wNon++; phase += v === QUEEN ? 4 : v === ROOK ? 2 : 1; if (v === BISHOP) wB++;
        const d = Math.max(Math.abs((kb >> 4) - r), Math.abs((kb & 7) - f));
        if (d <= 2) attW += v === QUEEN ? 14 : v === ROOK ? 9 : 7; else if (d === 3) attW += 3;
        if ((v === KNIGHT || v === BISHOP) && r > 0) space += 6;
      }
    } else {
      const t = -v, idx = r * 8 + f;
      mat -= VAL[t];
      if (t !== KING) pos -= PST[t][idx];
      if (t === PAWN) { bPawnF[f]++; if (r > bMaxR[f]) bMaxR[f] = r; if (r < bMinR[f]) bMinR[f] = r; if ((f === 3 || f === 4) && r <= 4) space -= 8; }
      else if (t !== KING) {
        bNon++; phase += t === QUEEN ? 4 : t === ROOK ? 2 : 1; if (t === BISHOP) bB++;
        const d = Math.max(Math.abs((kw >> 4) - r), Math.abs((kw & 7) - f));
        if (d <= 2) attB += t === QUEEN ? 14 : t === ROOK ? 9 : 7; else if (d === 3) attB += 3;
        if ((t === KNIGHT || t === BISHOP) && r < 7) space -= 6;
      }
    }
  }
  // kings: blend middlegame / endgame tables
  const eg = Math.max(0, Math.min(1, 1 - phase / 24));
  const kwi = (7 - (kw >> 4)) * 8 + (kw & 7), kbi = (kb >> 4) * 8 + (kb & 7);
  pos += (PST[KING][kwi] * (1 - eg) + KING_END[kwi] * eg) - (PST[KING][kbi] * (1 - eg) + KING_END[kbi] * eg);
  if (wB >= 2) mat += 30;
  if (bB >= 2) mat -= 30;
  // pawn structure
  let pawns = 0;
  for (let f = 0; f < 8; f++) {
    if (wPawnF[f] > 1) pawns -= 14 * (wPawnF[f] - 1);
    if (bPawnF[f] > 1) pawns += 14 * (bPawnF[f] - 1);
    const wIso = wPawnF[f] && !(f > 0 && wPawnF[f - 1]) && !(f < 7 && wPawnF[f + 1]);
    const bIso = bPawnF[f] && !(f > 0 && bPawnF[f - 1]) && !(f < 7 && bPawnF[f + 1]);
    if (wIso) pawns -= 12;
    if (bIso) pawns += 12;
    // passed: no enemy pawn ahead on this or adjacent files
    if (wPawnF[f]) {
      const r = wMaxR[f];
      let passed = true;
      for (let g = Math.max(0, f - 1); g <= Math.min(7, f + 1) && passed; g++) if (bPawnF[g] && bMaxR[g] > r) passed = false;
      if (passed) pawns += PASSED[r] * (1 + eg);
    }
    if (bPawnF[f]) {
      const r = bMinR[f];
      let passed = true;
      for (let g = Math.max(0, f - 1); g <= Math.min(7, f + 1) && passed; g++) if (wPawnF[g] && wMinR[g] < r) passed = false;
      if (passed) pawns -= PASSED[7 - r] * (1 + eg);
    }
  }
  // king shelter (middlegame only)
  let safety = 0;
  if (eg < 0.7) {
    const shelter = (k: number, side: number) => {
      const kr = k >> 4, kf = k & 7;
      let s = 0;
      for (let f = Math.max(0, kf - 1); f <= Math.min(7, kf + 1); f++) {
        const r1 = kr + side, r2 = kr + 2 * side;
        if (r1 >= 0 && r1 < 8 && b[r1 * 16 + f] === PAWN * side) s += 12;
        else if (r2 >= 0 && r2 < 8 && b[r2 * 16 + f] === PAWN * side) s += 6;
        else s -= 10;
      }
      if (kf >= 2 && kf <= 5) s -= 18; // king stuck in the centre
      return s;
    };
    safety = (shelter(kw, WHITE) - shelter(kb, -1)) * (1 - eg);
  }
  // simplification when ahead
  let trade = 0;
  if (Math.abs(mat) > 150) trade = Math.sign(mat) * (14 - (wNon + bNon)) * 6;
  const score = mat + pos * st.pst + pawns * st.pawns + safety * st.kingSafety + (attW - attB) * st.attack * (1 - eg * 0.6) + trade * st.trade + space * st.space * (1 - eg);
  return p.side === WHITE ? score : -score;
}

interface Ctx { p: Position; st: ChessStyle; nodes: number; budget: number; aborted: boolean; killers: number[]; bufs: number[][]; sbufs: number[][] }

function orderScore(p: Position, m: number, killer: number): number {
  const cap = p.captured(m);
  let s = 0;
  if (cap) s += 10000 + VAL[cap > 0 ? cap : -cap] * 10 - VAL[Math.abs(p.b[mFrom(m)])];
  const pr = mPromo(m);
  if (pr) s += pr === QUEEN ? 9000 : 100;
  if (m === killer) s += 5000;
  if (mFlag(m) & FLAG_CASTLE) s += 60;
  return s;
}

/** Score moves into `sc` (same indices); callers pick the best remaining lazily (cutoffs rarely need a full sort). */
function scoreMoves(p: Position, ms: number[], sc: number[], killer: number) {
  sc.length = ms.length;
  for (let i = 0; i < ms.length; i++) sc[i] = orderScore(p, ms[i], killer);
}
/** swap the best remaining move into position i */
function pickNext(ms: number[], sc: number[], i: number) {
  let b = i;
  for (let j = i + 1; j < ms.length; j++) if (sc[j] > sc[b]) b = j;
  if (b !== i) { const m = ms[i]; ms[i] = ms[b]; ms[b] = m; const s = sc[i]; sc[i] = sc[b]; sc[b] = s; }
}

function qsearch(c: Ctx, alpha: number, beta: number, depth: number, ply: number): number {
  c.nodes++;
  const stand = evaluate(c.p, c.st);
  if (stand >= beta) return stand;
  if (stand > alpha) alpha = stand;
  if (depth <= 0 || c.nodes > c.budget * 1.3) return alpha;
  const ms = c.bufs[ply] ?? (c.bufs[ply] = []), sc = c.sbufs[ply] ?? (c.sbufs[ply] = []);
  ms.length = 0;
  c.p.pseudo(ms, true);
  scoreMoves(c.p, ms, sc, 0);
  for (let i = 0; i < ms.length; i++) {
    pickNext(ms, sc, i);
    const m = ms[i];
    const cap = c.p.captured(m);
    if (!mPromo(m) && stand + VAL[cap > 0 ? cap : -cap] + 200 < alpha) continue; // delta pruning
    if (!c.p.tryMake(m)) continue;
    const v = -qsearch(c, -beta, -alpha, depth - 1, ply + 1);
    c.p.unmake(m);
    if (v >= beta) return v;
    if (v > alpha) alpha = v;
  }
  return alpha;
}

function negamax(c: Ctx, depth: number, alpha: number, beta: number, ply: number): number {
  if (c.nodes > c.budget) { c.aborted = true; return 0; }
  if (depth <= 0) return qsearch(c, alpha, beta, 5, ply);
  c.nodes++;
  const p = c.p;
  const inCheck = p.inCheck();
  if (inCheck && ply < 8) depth++; // check extension
  const ms = c.bufs[ply] ?? (c.bufs[ply] = []), sc = c.sbufs[ply] ?? (c.sbufs[ply] = []);
  ms.length = 0;
  p.pseudo(ms);
  scoreMoves(p, ms, sc, c.killers[ply] ?? 0);
  let legal = 0, best = -MATE * 2;
  for (let i = 0; i < ms.length; i++) {
    pickNext(ms, sc, i);
    const m = ms[i];
    if (!p.tryMake(m)) continue;
    legal++;
    const v = -negamax(c, depth - 1, -beta, -alpha, ply + 1);
    p.unmake(m);
    if (c.aborted) return 0;
    if (v > best) best = v;
    if (v > alpha) alpha = v;
    if (alpha >= beta) { if (!p.captured(m)) c.killers[ply] = m; break; }
  }
  if (!legal) return inCheck ? -MATE + ply : 0;
  if (p.half >= 100) return 0;
  return best;
}

/**
 * Pick a move for the side to move. Deterministic for a given position, style, ply and rng stream (node budget, not
 * time). `history` (position key counts) lets the engine avoid or seek threefold repetitions.
 * Returns null only when there is no legal move.
 */
export function chooseMove(pos: Position, preset: ChessPresetId, rng: Rng, ply: number, history?: Map<string, number>): number | null {
  const st = CHESS_STYLES[preset] ?? CHESS_STYLES.balanced;
  const p = pos.clone();
  const legal = p.legal();
  if (!legal.length) return null;
  const roll = rng();
  if (legal.length === 1) return legal[0];
  const c: Ctx = { p, st, nodes: 0, budget: st.nodes, aborted: false, killers: [], bufs: [], sbufs: [] };
  const n = legal.length;
  const os: number[] = [];
  scoreMoves(p, legal, os, 0);
  let order = legal.map((_, i) => i).sort((a, b) => os[b] - os[a] || a - b).map((i) => legal[i]);
  let scores: number[] = new Array(n).fill(0);
  let exact: boolean[] = new Array(n).fill(true);
  const window = ply < 10 ? st.openingNoise : st.noise;
  // repetition count of the position each root move leads to (computed once)
  const repOf = new Map<number, number>();
  if (history) for (const m of order) { p.make(m); repOf.set(m, history.get(p.key()) ?? 0); p.unmake(m); }
  for (let depth = 1; depth <= st.maxDepth; depth++) {
    const sc: number[] = [], ex: boolean[] = [];
    let best = -MATE * 2;
    for (let i = 0; i < n; i++) {
      const m = order[i];
      const r = repOf.get(m) ?? 0;
      let v: number, isExact = true;
      if (r >= 2) v = 0; // completes a threefold repetition: a draw
      else {
        // moves inside the tiebreak window get an exact score; the rest only need to fail low
        const lo = Math.max(best - window - 1, -MATE * 2);
        p.make(m);
        v = -negamax(c, depth - 1, -MATE * 2, -lo, 1);
        p.unmake(m);
        if (c.aborted) break;
        if (v <= lo && i > 0) isExact = false;
        if (r === 1 && v > 0) v -= 20; // do not drift toward a draw while better
      }
      sc.push(v); ex.push(isExact);
      if (v > best) best = v;
    }
    if (c.aborted && sc.length < n) {
      if (depth > 1) break;
      while (sc.length < n) { sc.push(-MATE * 2); ex.push(false); }
    }
    const idx = order.map((_, i) => i).sort((a, b) => sc[b] - sc[a] || a - b);
    order = idx.map((i) => order[i]);
    scores = idx.map((i) => sc[i]);
    exact = idx.map((i) => ex[i]);
    if (c.aborted || Math.abs(scores[0]) > MATE - 1000) break; // budget spent or forced mate found
  }
  if (Math.abs(scores[0]) > MATE - 1000) return order[0];
  // style flavour at the root: initiative (checks / captures)
  const adj = order.map((m, i) => {
    let v = scores[i];
    if (st.initiative && exact[i]) {
      if (p.captured(m)) v += st.initiative * 0.5;
      p.make(m);
      if (p.inCheck()) v += st.initiative;
      p.unmake(m);
    }
    return v;
  });
  let top = -Infinity;
  for (let i = 0; i < n; i++) if (exact[i] && adj[i] > top) top = adj[i];
  const near: number[] = [];
  for (let i = 0; i < n; i++) if (exact[i] && adj[i] >= top - window && Math.abs(scores[i]) < MATE - 1000) near.push(i);
  if (!near.length) return order[0];
  // seeded tiebreak weighted toward the best
  const w = near.map((i) => 1 + Math.max(0, window - (top - adj[i])) / Math.max(1, window));
  let tot = 0;
  for (const x of w) tot += x;
  let r = roll * tot;
  for (let k = 0; k < near.length; k++) { r -= w[k]; if (r <= 0) return order[near[k]]; }
  return order[near[near.length - 1]];
}

export { MATE, VAL as PIECE_VALUES };
