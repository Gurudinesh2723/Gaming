/**
 * QUAD DROP board logic + built-in strategies (pure, deterministic). Cells hold the owning SLOT (>= 0), QD_EMPTY or
 * QD_BLOCKER; lines are counted per TEAM (in FFA every slot is its own team). Row 0 is the floor.
 */
import type { Rng } from '../../rng';
import { QD_BLOCKER, QD_EMPTY, QUADDROP_CONNECT, type QuadDropAction, type QuadDropPresetId } from './types';

export interface QdGeom { cols: number; rows: number; windows: number[][]; cellWindows: number[][] }
const geoms = new Map<string, QdGeom>();
export function qdGeom(cols: number, rows: number): QdGeom {
  const key = `${cols}x${rows}`;
  let g = geoms.get(key);
  if (g) return g;
  const windows: number[][] = [];
  const K = QUADDROP_CONNECT;
  const dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) for (const [dc, dr] of dirs) {
    const ec = c + dc * (K - 1), er = r + dr * (K - 1);
    if (ec < 0 || ec >= cols || er < 0 || er >= rows) continue;
    const w: number[] = [];
    for (let k = 0; k < K; k++) w.push((r + dr * k) * cols + (c + dc * k));
    windows.push(w);
  }
  const cellWindows: number[][] = Array.from({ length: cols * rows }, () => []);
  windows.forEach((w, i) => w.forEach((x) => cellWindows[x].push(i)));
  g = { cols, rows, windows, cellWindows };
  geoms.set(key, g);
  return g;
}

export class QdBoard {
  readonly g: QdGeom;
  cells: Int8Array;
  constructor(readonly cols: number, readonly rows: number, readonly teamOf: number[], cells?: Int8Array) {
    this.g = qdGeom(cols, rows);
    this.cells = cells ? cells : new Int8Array(cols * rows).fill(QD_EMPTY);
  }
  clone(): QdBoard { return new QdBoard(this.cols, this.rows, this.teamOf, this.cells.slice()); }
  team(i: number): number { const v = this.cells[i]; return v >= 0 ? this.teamOf[v] : v; }
  height(c: number): number {
    for (let r = 0; r < this.rows; r++) if (this.cells[r * this.cols + c] === QD_EMPTY) return r;
    return this.rows;
  }
  canDrop(c: number) { return c >= 0 && c < this.cols && this.height(c) < this.rows; }
  /** pop needs your team's disc on the floor of that column */
  canPop(c: number, slot: number) { const v = this.cells[c]; return c >= 0 && c < this.cols && v >= 0 && this.teamOf[v] === this.teamOf[slot]; }
  drop(c: number, slot: number): number { const r = this.height(c); this.cells[r * this.cols + c] = slot; return r; }
  undrop(c: number, r: number) { this.cells[r * this.cols + c] = QD_EMPTY; }
  /** removes the floor disc of column c; everything above falls one row. Returns the removed slot. */
  pop(c: number): number {
    const v = this.cells[c];
    for (let r = 0; r < this.rows - 1; r++) this.cells[r * this.cols + c] = this.cells[(r + 1) * this.cols + c];
    this.cells[(this.rows - 1) * this.cols + c] = QD_EMPTY;
    return v;
  }
  unpop(c: number, v: number) {
    for (let r = this.rows - 1; r > 0; r--) this.cells[r * this.cols + c] = this.cells[(r - 1) * this.cols + c];
    this.cells[c] = v;
  }
  full() { for (let c = 0; c < this.cols; c++) if (this.height(c) < this.rows) return false; return true; }

  /** a complete line of `team` through cell i (or anywhere when i < 0), else null */
  lineOf(team: number, i = -1): number[] | null {
    const ws = i >= 0 ? this.g.cellWindows[i].map((k) => this.g.windows[k]) : this.g.windows;
    for (const w of ws) {
      let ok = true;
      for (const x of w) if (this.team(x) !== team) { ok = false; break; }
      if (ok) return w;
    }
    return null;
  }
  /** teams that own a complete line after a pop in column c */
  linesAfterPop(c: number): Map<number, number[]> {
    const out = new Map<number, number[]>();
    for (let r = 0; r < this.rows; r++) {
      const i = r * this.cols + c;
      const t = this.team(i);
      if (t < 0 || out.has(t)) continue;
      const l = this.lineOf(t, i);
      if (l) out.set(t, l);
    }
    return out;
  }
  /** columns where a drop completes a line for `team` */
  winningDrops(team: number): number[] {
    const out: number[] = [];
    for (let c = 0; c < this.cols; c++) {
      const r = this.height(c);
      if (r >= this.rows) continue;
      const i = r * this.cols + c;
      for (const k of this.g.cellWindows[i]) {
        let n = 0;
        for (const x of this.g.windows[k]) if (x !== i && this.team(x) === team) n++;
        if (n === QUADDROP_CONNECT - 1) { out.push(c); break; }
      }
    }
    return out;
  }
  /** windows with 3 discs of `team` and one empty cell */
  threes(team: number): number {
    let n = 0;
    for (const w of this.g.windows) {
      let mine = 0, empty = 0;
      for (const x of w) { const t = this.team(x); if (t === team) mine++; else if (t === QD_EMPTY) empty++; }
      if (mine === 3 && empty === 1) n++;
    }
    return n;
  }
  discsOf(slot: number) { let n = 0; for (const v of this.cells) if (v === slot) n++; return n; }
}

/* ------------------------------------------------------------------ strategies */
export interface QdCtx {
  board: QdBoard;
  slot: number;
  /** seat order (slots) and the seat index of the acting player */
  order: number[];
  seat: number;
  pops: number[];
}
interface Weights { own: number[]; opp: number[]; oppScale: number; center: number; popCost: number; doubleBonus: number }
const W: Record<Exclude<QuadDropPresetId, 'minimax'>, Weights> = {
  center: { own: [0, 1, 4, 18], opp: [0, 1, 4, 18], oppScale: 0.8, center: 3, popCost: 9, doubleBonus: 30 },
  aggressor: { own: [0, 2, 10, 60], opp: [0, 1, 4, 20], oppScale: 0.45, center: 1, popCost: 2, doubleBonus: 140 },
  guardian: { own: [0, 1, 4, 14], opp: [0, 2, 12, 70], oppScale: 1.9, center: 1.2, popCost: 1, doubleBonus: 25 },
};
const BAL: Weights = { own: [0, 1, 5, 30], opp: [0, 1, 5, 30], oppScale: 1.1, center: 2, popCost: 4, doubleBonus: 60 };

function evaluate(b: QdBoard, team: number, w: Weights): number {
  let s = 0;
  const counts = new Map<number, number>();
  for (const win of b.g.windows) {
    counts.clear();
    let dead = false;
    for (const x of win) {
      const t = b.team(x);
      if (t === QD_BLOCKER) { dead = true; break; }
      if (t >= 0) counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    if (dead || counts.size !== 1) continue;
    const [t, k] = counts.entries().next().value as [number, number];
    if (k >= QUADDROP_CONNECT) { s += t === team ? 5000 : -5000 * w.oppScale; continue; }
    s += t === team ? w.own[k] : -w.opp[k] * w.oppScale;
  }
  if (w.center) {
    const mid = (b.cols - 1) / 2;
    for (let i = 0; i < b.cells.length; i++) if (b.team(i) === team) s += w.center * Math.max(0, 1 - Math.abs((i % b.cols) - mid) / (mid + 1));
  }
  return s;
}

export function qdMoves(b: QdBoard, slot: number, pops: number): QuadDropAction[] {
  const out: QuadDropAction[] = [];
  const mid = (b.cols - 1) / 2;
  const cols = Array.from({ length: b.cols }, (_, c) => c).sort((a, c) => Math.abs(a - mid) - Math.abs(c - mid) || a - c);
  for (const c of cols) if (b.canDrop(c)) out.push({ type: 'drop', column: c });
  if (pops > 0) for (const c of cols) if (b.canPop(c, slot)) out.push({ type: 'pop', column: c });
  return out;
}

/** apply; returns the winning team (mover first) or -1, plus an undo closure */
function applyMove(b: QdBoard, slot: number, a: QuadDropAction): { winner: number; undo: () => void } {
  const team = b.teamOf[slot];
  if (a.type === 'drop') {
    const r = b.drop(a.column, slot);
    const win = b.lineOf(team, r * b.cols + a.column) ? team : -1;
    return { winner: win, undo: () => b.undrop(a.column, r) };
  }
  const v = b.pop(a.column);
  const lines = b.linesAfterPop(a.column);
  const winner = lines.has(team) ? team : lines.size ? [...lines.keys()][0] : -1;
  return { winner, undo: () => b.unpop(a.column, v) };
}

function nextSeatWithMove(ctx: { board: QdBoard; order: number[]; pops: number[] }, seat: number): number {
  const n = ctx.order.length;
  for (let k = 1; k <= n; k++) {
    const s = (seat + k) % n;
    if (qdMoves(ctx.board, ctx.order[s], ctx.pops[ctx.order[s]]).length) return s;
  }
  return -1;
}

/** Paranoid alpha-beta: `team` maximises, every other team minimises. */
function search(b: QdBoard, team: number, order: number[], pops: number[], seat: number, depth: number, alpha: number, beta: number, budget: { n: number }): number {
  if (depth === 0 || budget.n <= 0) return evaluate(b, team, BAL);
  budget.n--;
  const slot = order[seat];
  const moves = qdMoves(b, slot, pops[slot]);
  if (!moves.length) {
    const ns = nextSeatWithMove({ board: b, order, pops }, seat);
    return ns < 0 ? evaluate(b, team, BAL) : search(b, team, order, pops, ns, depth - 1, alpha, beta, budget);
  }
  const maxing = b.teamOf[slot] === team;
  let best = maxing ? -Infinity : Infinity;
  const ns = (seat + 1) % order.length;
  for (const m of moves) {
    if (m.type === 'pop') pops[slot]--;
    const { winner, undo } = applyMove(b, slot, m);
    const v = winner >= 0 ? (winner === team ? 100000 + depth : -100000 - depth) : search(b, team, order, pops, ns, depth - 1, alpha, beta, budget);
    undo();
    if (m.type === 'pop') pops[slot]++;
    if (maxing) { if (v > best) best = v; if (best > alpha) alpha = best; }
    else { if (v < best) best = v; if (best < beta) beta = best; }
    if (alpha >= beta) break;
  }
  return best;
}

function pick(cands: { a: QuadDropAction; s: number }[], rng: Rng): QuadDropAction {
  let bs = -Infinity;
  for (const c of cands) if (c.s > bs) bs = c.s;
  const top = cands.filter((c) => c.s >= bs - 1e-6);
  return top[Math.floor(rng() * top.length) % top.length].a;
}

/** Built-in strategy decision. Deterministic given rng (seeded tiebreaks). */
export function quadDropDecide(preset: QuadDropPresetId, ctx: QdCtx, rng: Rng): QuadDropAction | null {
  const b = ctx.board.clone();
  const slot = ctx.slot, team = b.teamOf[slot];
  const pops = ctx.pops.slice();
  const moves = qdMoves(b, slot, pops[slot]);
  if (!moves.length) return null;
  // 1. win now
  const wins: { a: QuadDropAction; s: number }[] = [];
  for (const m of moves) { const { winner, undo } = applyMove(b, slot, m); undo(); if (winner === team) wins.push({ a: m, s: m.type === 'drop' ? 1 : 0 }); }
  if (wins.length) return pick(wins, rng);
  const nextSeat = (ctx.seat + 1) % ctx.order.length;
  const nextSlot = ctx.order[nextSeat];
  const nextTeam = b.teamOf[nextSlot];
  if (preset === 'minimax') {
    const twoSides = new Set(b.teamOf).size === 2;
    const depth = twoSides ? (b.cols * b.rows > 48 ? 3 : 4) : 3;
    const cands: { a: QuadDropAction; s: number }[] = [];
    const budget = { n: twoSides ? 9000 : 3500 };
    for (const m of moves) {
      if (m.type === 'pop') pops[slot]--;
      const { winner, undo } = applyMove(b, slot, m);
      const v = winner >= 0 ? (winner === team ? 1e6 : -1e6) : search(b, team, ctx.order, pops, nextSeat, depth - 1, -Infinity, Infinity, budget);
      undo();
      if (m.type === 'pop') pops[slot]++;
      cands.push({ a: m, s: v - (m.type === 'pop' ? 1.5 : 0) });
    }
    return pick(cands, rng);
  }
  const w = W[preset];
  const cands: { a: QuadDropAction; s: number }[] = [];
  const oppTeams = [...new Set(b.teamOf)].filter((t) => t !== team);
  const threatsBefore = new Map(oppTeams.map((t) => [t, b.winningDrops(t)]));
  for (const m of moves) {
    if (m.type === 'pop') pops[slot]--;
    const { winner, undo } = applyMove(b, slot, m);
    let s: number;
    if (winner >= 0 && winner !== team) s = -1e6; // a pop that completes someone else's line
    else {
      s = evaluate(b, team, w);
      // safety: never hand the next player an immediate win
      const nextWins = nextTeam !== team ? b.winningDrops(nextTeam) : [];
      if (nextWins.length) s -= 1e5;
      // block: the column held a threat of any opponent before and is now closed
      for (const t of oppTeams) {
        const before = threatsBefore.get(t)!.length, after = b.winningDrops(t).length;
        if (after < before) s += (t === nextTeam ? 4000 : 1500) * (before - after) * (preset === 'guardian' ? 1.5 : 1);
        if (after > before) s -= 3000;
      }
      const mineNow = b.winningDrops(team).length;
      if (mineNow >= 2) s += w.doubleBonus * mineNow;
      else if (mineNow === 1) s += w.doubleBonus * 0.35;
      if (m.type === 'pop') s -= w.popCost;
    }
    undo();
    if (m.type === 'pop') pops[slot]++;
    cands.push({ a: m, s });
  }
  return pick(cands, rng);
}
