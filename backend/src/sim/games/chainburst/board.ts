/**
 * CHAIN BURST board + deterministic cascade resolution.
 * Cascade semantics (simultaneous waves): every cell holding >= its critical mass explodes at once (ascending cell
 * index); each loses critical-mass orbs and sends one orb to every orthogonal neighbour, which becomes the mover's
 * colour. Repeats until nothing is overloaded, until no opponent orbs are left (when `stopWhenAlone`), or the wave cap.
 */
import { CHAINBURST_WAVE_CAP } from './types';

export class Board {
  readonly size: number;
  readonly owner: Int8Array;
  readonly orbs: Int16Array;
  readonly crit: Uint8Array;
  /** neighbours of cell i: nbr[nOff[i] .. nOff[i+1]) */
  readonly nbr: Int16Array;
  readonly nOff: Int16Array;
  /** total orbs per player */
  readonly orbsOf: Int32Array;
  constructor(readonly rows: number, readonly cols: number, readonly players: number, shared?: Board) {
    this.size = rows * cols;
    this.owner = new Int8Array(this.size).fill(-1);
    this.orbs = new Int16Array(this.size);
    this.orbsOf = new Int32Array(players);
    if (shared) { this.crit = shared.crit; this.nbr = shared.nbr; this.nOff = shared.nOff; return; }
    this.crit = new Uint8Array(this.size);
    const nb: number[] = [], off: number[] = [0];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      if (r > 0) nb.push(i - cols);
      if (c > 0) nb.push(i - 1);
      if (c < cols - 1) nb.push(i + 1);
      if (r < rows - 1) nb.push(i + cols);
      off.push(nb.length);
      this.crit[i] = off[i + 1] - off[i];
    }
    this.nbr = Int16Array.from(nb);
    this.nOff = Int16Array.from(off);
  }
  clone(): Board { const b = new Board(this.rows, this.cols, this.players, this); b.copyFrom(this); return b; }
  copyFrom(o: Board) { this.owner.set(o.owner); this.orbs.set(o.orbs); this.orbsOf.set(o.orbsOf); }
  rc(i: number): [number, number] { return [Math.floor(i / this.cols), i % this.cols]; }
  cellsOf(p: number): number { let k = 0; for (let i = 0; i < this.size; i++) if (this.owner[i] === p) k++; return k; }
  legal(p: number, i: number) { return i >= 0 && i < this.size && (this.owner[i] === -1 || this.owner[i] === p); }
  opponentOrbs(p: number) { let s = 0; for (let q = 0; q < this.players; q++) if (q !== p) s += this.orbsOf[q]; return s; }
  /** add `n` orbs of player p to cell i (caller checked legality) */
  place(p: number, i: number, n: number) {
    this.owner[i] = p;
    this.orbs[i] += n;
    this.orbsOf[p] += n;
  }
  overloaded(i: number) { return this.orbs[i] >= this.crit[i]; }
}

/** scratch for wave stepping (no allocation per wave beyond the returned list) */
const mark = { buf: new Uint8Array(256) };
function marks(n: number) { if (mark.buf.length < n) mark.buf = new Uint8Array(n); return mark.buf; }

/**
 * One cascade wave. `front` = candidate cells (may contain non overloaded cells / duplicates). Returns the cells that
 * exploded (ascending) and writes the next wave's candidates into `next`. `captured` counts cells converted from opponents.
 */
export function stepWave(b: Board, mover: number, front: number[], next: number[]): { exploded: number[]; captured: number } {
  const m = marks(b.size);
  const exploded: number[] = [];
  for (const i of front) if (!m[i] && b.orbs[i] >= b.crit[i]) { m[i] = 1; exploded.push(i); }
  for (const i of exploded) m[i] = 0;
  exploded.sort((a, c) => a - c);
  let captured = 0;
  next.length = 0;
  for (const i of exploded) { b.orbs[i] -= b.crit[i]; if (b.orbs[i] === 0) b.owner[i] = -1; }
  for (const i of exploded) {
    for (let k = b.nOff[i]; k < b.nOff[i + 1]; k++) {
      const j = b.nbr[k];
      const o = b.owner[j];
      if (o !== mover && o >= 0) { captured++; b.orbsOf[o] -= b.orbs[j]; b.orbsOf[mover] += b.orbs[j]; }
      b.owner[j] = mover;
      b.orbs[j] += 1;
      if (b.orbs[j] >= b.crit[j] && !m[j]) { m[j] = 1; next.push(j); }
    }
    if (b.orbs[i] >= b.crit[i] && !m[i]) { m[i] = 1; next.push(i); }
  }
  for (const j of next) m[j] = 0;
  return { exploded, captured };
}

export interface CascadeSummary { waves: number; explosions: number; captured: number; capped: boolean; alone: boolean }

/** Full cascade after a placement at `start` (no recording). Used by bots and by the match to pre-count waves. */
export function cascade(b: Board, mover: number, start: number, stopWhenAlone: boolean, cap = CHAINBURST_WAVE_CAP, onWave?: (exploded: number[], captured: number) => void): CascadeSummary {
  let front = [start], next: number[] = [];
  const out: CascadeSummary = { waves: 0, explosions: 0, captured: 0, capped: false, alone: false };
  while (front.length) {
    if (stopWhenAlone && b.opponentOrbs(mover) === 0) { out.alone = true; break; }
    if (out.waves >= cap) { out.capped = true; clampOverloaded(b); break; }
    const w = stepWave(b, mover, front, next);
    if (!w.exploded.length) break;
    out.waves++; out.explosions += w.exploded.length; out.captured += w.captured;
    onWave?.(w.exploded, w.captured);
    const t = front; front = next; next = t;
  }
  if (stopWhenAlone && !out.alone && b.opponentOrbs(mover) === 0) out.alone = true;
  return out;
}

/** wave cap safety: overloaded cells drop to critical mass minus one (excess orbs vanish). Returns orbs removed. */
export function clampOverloaded(b: Board): number {
  let removed = 0;
  for (let i = 0; i < b.size; i++) {
    if (b.orbs[i] >= b.crit[i]) {
      const d = b.orbs[i] - (b.crit[i] - 1);
      b.orbs[i] -= d; b.orbsOf[b.owner[i]] -= d; removed += d;
    }
  }
  return removed;
}
