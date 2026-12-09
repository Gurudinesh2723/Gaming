/**
 * DOTS AND BOXES: grid model (lines, box sides, owners) and the built-in strategies. Pure and deterministic.
 */
import type { Rng } from '../../rng';
import type { DotsPresetId } from './types';

export class DotsGrid {
  readonly H: number;
  readonly L: number;
  readonly B: number;
  /** -1 open, else slot that drew the line */
  lines: Int8Array;
  /** drawn sides per box (0..4) */
  sides: Int8Array;
  /** -1 open, else owner slot */
  owner: Int8Array;
  /** boxes adjacent to each line (1 or 2 entries, -1 padded) */
  readonly adj: Int16Array;
  /** 4 lines of each box: top, bottom, left, right */
  readonly boxLines: Int16Array;

  constructor(readonly rows: number, readonly cols: number, share?: DotsGrid) {
    this.H = (rows + 1) * cols;
    this.L = this.H + rows * (cols + 1);
    this.B = rows * cols;
    this.lines = new Int8Array(this.L).fill(-1);
    this.sides = new Int8Array(this.B);
    this.owner = new Int8Array(this.B).fill(-1);
    if (share) { this.adj = share.adj; this.boxLines = share.boxLines; return; }
    this.adj = new Int16Array(this.L * 2).fill(-1);
    this.boxLines = new Int16Array(this.B * 4);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const b = r * cols + c;
      const ls = [this.hIdx(r, c), this.hIdx(r + 1, c), this.vIdx(r, c), this.vIdx(r, c + 1)];
      for (let k = 0; k < 4; k++) {
        this.boxLines[b * 4 + k] = ls[k];
        const a = ls[k] * 2;
        if (this.adj[a] < 0) this.adj[a] = b; else this.adj[a + 1] = b;
      }
    }
  }

  hIdx(r: number, c: number) { return r * this.cols + c; }
  vIdx(r: number, c: number) { return this.H + r * (this.cols + 1) + c; }
  lineId(i: number): string {
    if (i < this.H) return `h-${Math.floor(i / this.cols)}-${i % this.cols}`;
    const j = i - this.H;
    return `v-${Math.floor(j / (this.cols + 1))}-${j % (this.cols + 1)}`;
  }
  parseLine(id: string): number {
    const m = /^([hv])-(\d{1,2})-(\d{1,2})$/.exec(id.trim().toLowerCase());
    if (!m) return -1;
    const r = Number(m[2]), c = Number(m[3]);
    if (m[1] === 'h') return r <= this.rows && c < this.cols ? this.hIdx(r, c) : -1;
    return r < this.rows && c <= this.cols ? this.vIdx(r, c) : -1;
  }

  clone(): DotsGrid {
    const g = new DotsGrid(this.rows, this.cols, this);
    g.lines.set(this.lines); g.sides.set(this.sides); g.owner.set(this.owner);
    return g;
  }

  isOpen(i: number) { return this.lines[i] < 0; }
  openLines(): number[] { const out: number[] = []; for (let i = 0; i < this.L; i++) if (this.lines[i] < 0) out.push(i); return out; }
  boxesLeft(): number { let n = 0; for (let b = 0; b < this.B; b++) if (this.owner[b] < 0) n++; return n; }

  /** draw line i for slot; returns completed box indices */
  draw(i: number, slot: number): number[] {
    this.lines[i] = slot;
    const done: number[] = [];
    for (let k = 0; k < 2; k++) {
      const b = this.adj[i * 2 + k];
      if (b < 0) continue;
      if (++this.sides[b] === 4) { this.owner[b] = slot; done.push(b); }
    }
    return done;
  }

  /** number of boxes line i would complete now */
  completes(i: number): number {
    let n = 0;
    for (let k = 0; k < 2; k++) { const b = this.adj[i * 2 + k]; if (b >= 0 && this.sides[b] === 3) n++; }
    return n;
  }
  /** a safe line completes nothing and leaves no box with 3 sides */
  isSafe(i: number): boolean {
    for (let k = 0; k < 2; k++) { const b = this.adj[i * 2 + k]; if (b >= 0 && this.sides[b] >= 2) return false; }
    return true;
  }
  capturing(): number[] { const out: number[] = []; for (let i = 0; i < this.L; i++) if (this.lines[i] < 0 && this.completes(i) > 0) out.push(i); return out; }
  safe(): number[] { const out: number[] = []; for (let i = 0; i < this.L; i++) if (this.lines[i] < 0 && this.isSafe(i)) out.push(i); return out; }

  /** boxes the player to move can take in sequence right now (greedy, mutates this grid) */
  takeAll(slot = 0): number {
    let got = 0;
    for (;;) {
      let found = -1;
      for (let i = 0; i < this.L; i++) if (this.lines[i] < 0 && this.completes(i) > 0) { found = i; break; }
      if (found < 0) return got;
      got += this.draw(found, slot).length;
    }
  }

  /** boxes handed to the next player if line i is drawn (i must not complete a box) */
  giveaway(i: number): number {
    const g = this.clone();
    g.draw(i, 0);
    return g.takeAll(1);
  }

  /** safe lines still playable one after another (greedy fill in index order) */
  safeRun(): number {
    const g = this.clone();
    let n = 0;
    for (let i = 0; i < g.L; i++) if (g.lines[i] < 0 && g.isSafe(i)) { g.draw(i, 0); n++; }
    return n;
  }
}

const pick = <T,>(xs: T[], rng: Rng): T => xs[Math.min(xs.length - 1, Math.floor(rng() * xs.length))];

/**
 * Built-in decision: the line to draw. Always legal. `players` = seats in the match (for parity in free for all).
 *  - greedy: grabs every box, otherwise a random safe line, otherwise any random line.
 *  - cautious: grabs boxes, random safe lines, and when forced hands over the fewest boxes.
 *  - chainmaster: cautious + double dealing (declines the last 2 boxes of a chain to keep control) + late parity play.
 *  - parity: cautious + steers the count of remaining safe moves so an opponent must open the first chain.
 */
export function dotsDecide(preset: DotsPresetId, g: DotsGrid, rng: Rng, players: number): number {
  const roll = rng();
  const caps = g.capturing();
  const safe = g.safe();
  if (caps.length) {
    if (preset === 'chainmaster' && !safe.length) {
      const dd = doubleDeal(g, caps);
      if (dd >= 0) return dd;
    }
    // prefer a double box line, then the lowest index (stable), randomised among equals
    const dbl = caps.filter((i) => g.completes(i) === 2);
    return pick(dbl.length ? dbl : caps, () => roll);
  }
  if (safe.length) {
    if ((preset === 'parity' && safe.length <= 30) || (preset === 'chainmaster' && safe.length <= 14)) {
      const want = players === 2 ? 0 : players - 2; // opener index we want (counted from the next player)
      const good: number[] = [];
      for (const i of safe) {
        const h = g.clone(); h.draw(i, 0);
        if (h.safeRun() % players === want) good.push(i);
      }
      if (good.length) return pick(good, () => roll);
    }
    return pick(safe, () => roll);
  }
  const open = g.openLines();
  if (preset === 'greedy') return pick(open, () => roll);
  // forced to give: fewest boxes; prefer handing out separated boxes (no double dealing possible for the taker)
  let best: number[] = [], bestCost = Infinity;
  for (const i of open) {
    let cost = g.giveaway(i) * 10;
    if (preset !== 'cautious') {
      const h = g.clone(); h.draw(i, 0);
      if (h.capturing().length >= 2) cost -= 1; // hard hearted handout
    }
    if (cost < bestCost) { bestCost = cost; best = [i]; } else if (cost === bestCost) best.push(i);
  }
  return pick(best, () => roll);
}

/**
 * Double dealing: when exactly 2 boxes are capturable as the end of a chain and more boxes remain elsewhere,
 * draw the far line instead so the opponent takes the 2 and must open the next chain. Returns -1 if not applicable.
 */
function doubleDeal(g: DotsGrid, caps: number[]): number {
  const t = g.clone();
  const avail = t.takeAll(0);
  if (avail !== 2) return -1;
  const rest = g.boxesLeft() - 2;
  if (rest <= 2) return -1;
  for (const i of g.openLines()) {
    if (g.completes(i) > 0 || caps.includes(i)) continue;
    const h = g.clone();
    h.draw(i, 0);
    if (h.takeAll(1) === 2) return i;
  }
  return -1;
}
