/**
 * ESCAPE PROTOCOL grid primitives shared by the facility generators (current and legacy) and the engine: tiles, cell
 * maths, BFS, hazard timers and the maze carving helpers. Pure and deterministic.
 */
import { EP_CELL, EP_LASER_ON, EP_LASER_PERIOD, EP_SHIFT_CLOSED, EP_SHIFT_PERIOD, type EpStageType } from './types';

/** static tiles */
export enum Tile { Floor = 0, Wall = 1, Door = 2, Exit = 3, Mover = 4, PlateDoor = 5 }
export type EpObjKind = 'switch' | 'keycard' | 'terminal' | 'cell' | 'plate';
export interface EpObj {
  id: number; kind: EpObjKind; c: number; r: number;
  /** terminal: its symbol */
  sym?: string;
  /** switch: the id of the blast door it opens */
  door?: number;
}
export interface EpTimed { id: number; c: number; r: number; phase: number }
/** a blast door; it opens (for one operative) when that operative presses the switch whose `door` is this id */
export interface EpDoor { id: number; c: number; r: number }
export interface EpLayout {
  round: number; type: EpStageType; n: number;
  tiles: number[];
  /** entry gates: operatives are spread across them, every gate has about the same best route length */
  starts: [number, number][];
  /** exit gates (or the helipad): any open one counts */
  exits: [number, number][];
  /** the first entry and the first exit (older readers) */
  start: [number, number]; exit: [number, number];
  doors: EpDoor[];
  objs: EpObj[];
  lasers: EpTimed[]; movers: EpTimed[];
  /** override: terminal symbols in the order they must be hacked, and the clues that reveal it */
  sequence: string[]; clues: string[];
  /** goals in order (the progress ranking walks this list) */
  goals: string[];
  /** best route length in cells from each entry (the fairness proof), empty on legacy layouts */
  routeLen: number[];
  /** lockdown: the vault (inclusive cell box c0, r0, c1, r1) that holds the keycard behind the blast doors */
  vault: [number, number, number, number] | null;
  /** generator version (1 legacy single entry, 2 multi entry) */
  version: number;
}

export const SYMBOLS = ['AZURE', 'EMBER', 'JADE'];
export const DIRS: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];

export const idx = (n: number, c: number, r: number) => r * n + c;
export const cellCenter = (n: number, c: number, r: number): [number, number] => [(c - (n - 1) / 2) * EP_CELL, (r - (n - 1) / 2) * EP_CELL];
export const cellOf = (n: number, x: number, z: number): [number, number] => [Math.round(x / EP_CELL + (n - 1) / 2), Math.round(z / EP_CELL + (n - 1) / 2)];
/** the blast door id at a cell, or -1 */
export const doorAt = (L: EpLayout, c: number, r: number) => { for (const d of L.doors) if (d.c === c && d.r === r) return d.id; return -1; };

export function laserOn(l: EpTimed, rt: number) { return rt >= 0 && ((rt + l.phase) % EP_LASER_PERIOD) < EP_LASER_ON; }
export function laserToggleIn(l: EpTimed, rt: number) { const p = (Math.max(0, rt) + l.phase) % EP_LASER_PERIOD; return p < EP_LASER_ON ? EP_LASER_ON - p : EP_LASER_PERIOD - p; }
export function moverClosed(m: EpTimed, rt: number) { return rt >= 0 && ((rt + m.phase) % EP_SHIFT_PERIOD) >= EP_SHIFT_PERIOD - EP_SHIFT_CLOSED; }
export function moverToggleIn(m: EpTimed, rt: number) { const p = (Math.max(0, rt) + m.phase) % EP_SHIFT_PERIOD, b = EP_SHIFT_PERIOD - EP_SHIFT_CLOSED; return p < b ? b - p : EP_SHIFT_PERIOD - p; }

/** BFS distances on the grid; passable(c, r) decides walls (out of range is never passable) */
export function bfs(n: number, from: [number, number], passable: (c: number, r: number) => boolean): Int32Array {
  const d = new Int32Array(n * n).fill(-1);
  const q: number[] = [idx(n, from[0], from[1])];
  d[q[0]] = 0;
  for (let h = 0; h < q.length; h++) {
    const k = q[h], c = k % n, r = (k / n) | 0;
    for (const [dc, dr] of DIRS) {
      const nc = c + dc, nr = r + dr;
      if (nc < 0 || nr < 0 || nc >= n || nr >= n) continue;
      const nk = idx(n, nc, nr);
      if (d[nk] >= 0 || !passable(nc, nr)) continue;
      d[nk] = d[k] + 1; q.push(nk);
    }
  }
  return d;
}

/** recursive backtracker over the odd cells inside `region`, starting at `from` (an odd cell) */
export function carve(t: number[], n: number, rng: () => number, from: [number, number], region: (c: number, r: number) => boolean = () => true) {
  const stack: [number, number][] = [from];
  t[idx(n, from[0], from[1])] = Tile.Floor;
  while (stack.length) {
    const [c, r] = stack[stack.length - 1];
    const opts = DIRS.map(([dc, dr]) => [c + dc * 2, r + dr * 2, dc, dr] as const).filter(([nc, nr]) => nc > 0 && nr > 0 && nc < n - 1 && nr < n - 1 && t[idx(n, nc, nr)] === Tile.Wall && region(nc, nr));
    if (!opts.length) { stack.pop(); continue; }
    const [nc, nr, dc, dr] = opts[Math.floor(rng() * opts.length)];
    t[idx(n, c + dc, r + dr)] = Tile.Floor; t[idx(n, nc, nr)] = Tile.Floor;
    stack.push([nc, nr]);
  }
}
export function carveMaze(n: number, rng: () => number): number[] {
  const t = new Array<number>(n * n).fill(Tile.Wall);
  carve(t, n, rng, [1, 1]);
  return t;
}
/** knock out interior walls between two corridors to create loops */
export function addLoops(t: number[], n: number, rng: () => number, frac: number) {
  for (let r = 1; r < n - 1; r++) for (let c = 1; c < n - 1; c++) {
    if (t[idx(n, c, r)] !== Tile.Wall || (c % 2 === 1 && r % 2 === 1) || (c % 2 === 0 && r % 2 === 0)) continue;
    const h = t[idx(n, c - 1, r)] === Tile.Floor && t[idx(n, c + 1, r)] === Tile.Floor;
    const v = t[idx(n, c, r - 1)] === Tile.Floor && t[idx(n, c, r + 1)] === Tile.Floor;
    if ((h || v) && rng() < frac) t[idx(n, c, r)] = Tile.Floor;
  }
}
/** open a small 3 by 3 room around a cell (a lobby, a vault, the helipad deck) */
export function room(t: number[], n: number, c: number, r: number) {
  for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) { const cc = c + dc, rr = r + dr; if (cc > 0 && rr > 0 && cc < n - 1 && rr < n - 1) t[idx(n, cc, rr)] = Tile.Floor; }
}
export const deadEnds = (t: number[], n: number) => {
  const out: [number, number][] = [];
  for (let r = 1; r < n - 1; r += 2) for (let c = 1; c < n - 1; c += 2) {
    if (t[idx(n, c, r)] !== Tile.Floor) continue;
    const open = DIRS.filter(([dc, dr]) => t[idx(n, c + dc, r + dr)] !== Tile.Wall).length;
    if (open === 1) out.push([c, r]);
  }
  return out;
};
export const pathCells = (n: number, d: Int32Array, from: [number, number], to: [number, number], pass: (c: number, r: number) => boolean): [number, number][] => {
  // walk back from `to` along decreasing distance (d measured from `from`)
  const out: [number, number][] = [to];
  let [c, r] = to;
  while (!(c === from[0] && r === from[1])) {
    const cur = d[idx(n, c, r)];
    const nx = DIRS.map(([dc, dr]) => [c + dc, r + dr] as [number, number]).find(([nc, nr]) => nc >= 0 && nr >= 0 && nc < n && nr < n && pass(nc, nr) && d[idx(n, nc, nr)] === cur - 1);
    if (!nx) break;
    [c, r] = nx; out.push([c, r]);
  }
  return out.reverse();
};
