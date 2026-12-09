/** FLEET STRIKE placement + built-in firing strategies (pure, deterministic, knowledge limited to the shooter's side). */
import type { Rng } from '../../rng';
import { FS_SHIPS, type FsFormation, type FsPlacement, type FsShipId, type FsShot, type FleetStrikePresetId } from './types';

export const cellsOf = (p: FsPlacement, size: number): number[] => {
  const out: number[] = [];
  for (let k = 0; k < FS_SHIPS[p.ship].length; k++) out.push((p.y + (p.dir === 'v' ? k : 0)) * size + p.x + (p.dir === 'h' ? k : 0));
  return out;
};

/** Returns an error string or null. Fleet must contain each ship of `fleet` exactly once, in bounds, no overlap. */
export function checkPlacement(list: FsPlacement[], fleet: FsShipId[], size: number): string | null {
  if (list.length !== fleet.length) return `fleet must place exactly ${fleet.length} ships: ${fleet.join(', ')}`;
  const seen = new Set<string>();
  const used = new Set<number>();
  for (const p of list) {
    if (!fleet.includes(p.ship)) return `unknown ship '${p.ship}' (fleet: ${fleet.join(', ')})`;
    if (seen.has(p.ship)) return `ship '${p.ship}' placed twice`;
    seen.add(p.ship);
    const L = FS_SHIPS[p.ship].length;
    const ex = p.x + (p.dir === 'h' ? L - 1 : 0), ey = p.y + (p.dir === 'v' ? L - 1 : 0);
    if (p.x < 0 || p.y < 0 || ex >= size || ey >= size) return `${p.ship} (length ${L}) at x=${p.x}, y=${p.y}, dir=${p.dir} leaves the ${size}x${size} grid`;
    for (const c of cellsOf(p, size)) { if (used.has(c)) return `${p.ship} overlaps another ship at x=${c % size}, y=${Math.floor(c / size)}`; used.add(c); }
  }
  return null;
}

function randomPlacement(fleet: FsShipId[], size: number, rng: Rng): FsPlacement[] {
  for (let attempt = 0; attempt < 200; attempt++) {
    const used = new Set<number>();
    const out: FsPlacement[] = [];
    let ok = true;
    for (const ship of fleet) {
      const L = FS_SHIPS[ship].length;
      let placed = false;
      for (let k = 0; k < 100 && !placed; k++) {
        const dir = rng() < 0.5 ? 'h' : 'v';
        const x = Math.floor(rng() * (size - (dir === 'h' ? L - 1 : 0)));
        const y = Math.floor(rng() * (size - (dir === 'v' ? L - 1 : 0)));
        const p: FsPlacement = { ship, x, y, dir };
        const cs = cellsOf(p, size);
        if (cs.some((c) => used.has(c))) continue;
        cs.forEach((c) => used.add(c));
        out.push(p);
        placed = true;
      }
      if (!placed) { ok = false; break; }
    }
    if (ok) return out;
  }
  throw new Error('fleetstrike: could not place fleet');
}

/** Automatic placement by formation preset (best of N random layouts by the formation's score). */
export function autoPlacement(formation: FsFormation, fleet: FsShipId[], size: number, rng: Rng): FsPlacement[] {
  if (formation === 'random') return randomPlacement(fleet, size, rng);
  let best: FsPlacement[] = [], bs = -Infinity;
  for (let k = 0; k < 48; k++) {
    const pl = randomPlacement(fleet, size, rng);
    const cells = pl.map((p) => cellsOf(p, size));
    let s = 0;
    if (formation === 'edges') {
      for (const cs of cells) for (const c of cs) { const x = c % size, y = Math.floor(c / size); s += Math.min(x, y, size - 1 - x, size - 1 - y) === 0 ? 2 : -Math.min(x, y, size - 1 - x, size - 1 - y) * 0.4; }
    } else {
      // spread: maximise the minimum gap between ships (touching ships penalised); cluster: minimise it
      let gaps = 0, touch = 0;
      for (let i = 0; i < cells.length; i++) for (let j = i + 1; j < cells.length; j++) {
        let d = Infinity;
        for (const a of cells[i]) for (const b of cells[j]) d = Math.min(d, Math.max(Math.abs((a % size) - (b % size)), Math.abs(Math.floor(a / size) - Math.floor(b / size))));
        gaps += Math.min(d, 4);
        if (d <= 1) touch++;
      }
      s = formation === 'spread' ? gaps - touch * 6 : -gaps + touch * 3;
    }
    s += rng() * 0.01;
    if (s > bs) { bs = s; best = pl; }
  }
  return best;
}

/* ------------------------------------------------------------------ firing */
/** Knowledge of one enemy grid from the shooter's side: 0 unknown, 1 miss, 2 hit (ship not sunk yet), 3 sunk ship cell. */
export interface FsTargetView { slot: number; grid: Int8Array; remaining: FsShipId[]; cellsLeft: number }

function neighbours(i: number, size: number): number[] {
  const x = i % size, y = Math.floor(i / size), out: number[] = [];
  if (x > 0) out.push(i - 1); if (x < size - 1) out.push(i + 1); if (y > 0) out.push(i - size); if (y < size - 1) out.push(i + size);
  return out;
}

/** Probability density over unknown cells from every placement of the remaining ships consistent with the knowledge. */
export function density(v: FsTargetView, size: number): Float64Array {
  const d = new Float64Array(size * size);
  const hits = v.grid.some((g) => g === 2);
  for (const ship of v.remaining) {
    const L = FS_SHIPS[ship].length;
    for (const dir of ['h', 'v'] as const) for (let y = 0; y < size - (dir === 'v' ? L - 1 : 0); y++) for (let x = 0; x < size - (dir === 'h' ? L - 1 : 0); x++) {
      let blocked = false, cover = 0;
      for (let k = 0; k < L; k++) {
        const c = (y + (dir === 'v' ? k : 0)) * size + x + (dir === 'h' ? k : 0);
        const g = v.grid[c];
        if (g === 1 || g === 3) { blocked = true; break; }
        if (g === 2) cover++;
      }
      if (blocked) continue;
      const w = hits ? (cover ? Math.pow(30, cover) : 1) : 1;
      for (let k = 0; k < L; k++) {
        const c = (y + (dir === 'v' ? k : 0)) * size + x + (dir === 'h' ? k : 0);
        if (v.grid[c] === 0) d[c] += w;
      }
    }
  }
  return d;
}

/** Target mode candidates: unknown cells next to unsunk hits, preferring the line through two aligned hits. */
function targetCells(v: FsTargetView, size: number): { c: number; s: number }[] {
  const out = new Map<number, number>();
  for (let i = 0; i < v.grid.length; i++) {
    if (v.grid[i] !== 2) continue;
    for (const n of neighbours(i, size)) {
      if (v.grid[n] !== 0) continue;
      // aligned bonus: the hit continues a hit line in the same direction
      const dx = (n % size) - (i % size), dy = Math.floor(n / size) - Math.floor(i / size);
      const bx = (i % size) - dx, by = Math.floor(i / size) - dy;
      const aligned = bx >= 0 && by >= 0 && bx < size && by < size && v.grid[by * size + bx] === 2;
      out.set(n, (out.get(n) ?? 0) + (aligned ? 5 : 1));
    }
  }
  return [...out].map(([c, s]) => ({ c, s }));
}

function pickTop(cands: { c: number; s: number }[], n: number, rng: Rng): number[] {
  const arr = cands.map((x) => ({ ...x, r: rng() }));
  arr.sort((a, b) => b.s - a.s || a.r - b.r);
  return arr.slice(0, n).map((x) => x.c);
}

/** Built-in salvo for `preset`. `targets` = alive enemy grids as seen by the shooter's side. */
export function fleetStrikeDecide(preset: FleetStrikePresetId, targets: FsTargetView[], salvo: number, size: number, rng: Rng): FsShot[] {
  const roll = rng();
  if (!targets.length || salvo <= 0) return [];
  // target choice: wounded ships first (unsunk hits), then by preset
  const wounded = targets.filter((t) => t.grid.some((g) => g === 2));
  let order: FsTargetView[];
  if (wounded.length && preset !== 'hunter') order = wounded.slice().sort((a, b) => a.cellsLeft - b.cellsLeft || a.slot - b.slot);
  else if (wounded.length) order = wounded;
  else if (preset === 'focus') order = targets.slice().sort((a, b) => a.cellsLeft - b.cellsLeft || a.slot - b.slot);
  else if (preset === 'hunter') order = [targets[Math.floor(roll * targets.length) % targets.length]];
  else order = targets.slice().sort((a, b) => b.cellsLeft - a.cellsLeft || a.slot - b.slot);
  const shots: FsShot[] = [];
  const taken = new Set<string>();
  for (const tv of order.concat(targets)) {
    if (shots.length >= salvo) break;
    const grid = tv.grid.slice();
    const view = { ...tv, grid };
    while (shots.length < salvo) {
      let cands: { c: number; s: number }[];
      const tc = targetCells(view, size);
      if (preset === 'density' || preset === 'focus') {
        const d = density(view, size);
        cands = [];
        for (let i = 0; i < d.length; i++) if (grid[i] === 0 && d[i] > 0) cands.push({ c: i, s: d[i] });
      } else if (tc.length) cands = tc;
      else if (preset === 'parity') {
        const minLen = Math.min(...tv.remaining.map((s) => FS_SHIPS[s].length), 2);
        cands = [];
        for (let i = 0; i < grid.length; i++) if (grid[i] === 0 && ((i % size) + Math.floor(i / size)) % minLen === 0) cands.push({ c: i, s: 1 });
        if (!cands.length) for (let i = 0; i < grid.length; i++) if (grid[i] === 0) cands.push({ c: i, s: 1 });
      } else {
        cands = [];
        for (let i = 0; i < grid.length; i++) if (grid[i] === 0) cands.push({ c: i, s: 1 });
      }
      if (!cands.length) for (let i = 0; i < grid.length; i++) if (grid[i] === 0) cands.push({ c: i, s: 0 });
      if (!cands.length) break;
      const c = pickTop(cands, 1, rng)[0];
      const key = `${tv.slot}:${c}`;
      if (taken.has(key)) break;
      taken.add(key);
      shots.push({ target: tv.slot, x: c % size, y: Math.floor(c / size) });
      grid[c] = 1; // treat as a pending miss so the rest of the salvo spreads out
    }
  }
  return shots;
}
