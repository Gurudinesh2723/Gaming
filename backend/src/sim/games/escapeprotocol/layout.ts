/**
 * ESCAPE PROTOCOL facilities (layout version 2): one deterministic grid layout per stage, generated from the match seed.
 * Every stage has several entry gates and more than one way through, so the field splits up instead of walking one line:
 *   Lockdown         four entry gates around a sealed vault; four blast doors into it, each opened by its own colour
 *                    coded switch; the keycard sits in the vault; two exit gates on opposite walls
 *   The Maze         up to four entry gates, two exits; lasers on the short routes, moving walls on the loops
 *   System Override  every security node has a twin on the other half of the floor; both last nodes sit behind plate
 *                    gates with their own plate; two exits
 *   Final Escape     four stairwells, one energy cell per quadrant (any two), two uplink masts, the helipad in the middle
 * Fairness: a layout is only accepted when every entry gate's best route is within 12% (or 3 cells) of the others, and the
 * solver proves every stage can be escaped from every gate with all moving walls closed. The renderer imports the same
 * functions. Replays recorded on version 1 rebuild their facilities with epLayoutFor(seed, round, 1).
 */
import { mulberry32 } from '../../rng';
import { EP_CELL, EP_GRID, EP_LASER_PERIOD, EP_SHIFT_PERIOD, EP_STAGE_TYPES, type EpStagePlan, type EpStageType } from './types';
import { DIRS, SYMBOLS, Tile, addLoops, bfs, carve, deadEnds, doorAt, idx, pathCells, room, type EpDoor, type EpLayout, type EpObj, type EpObjKind, type EpTimed } from './grid';
import { epLayoutV1 } from './layoutV1';

export {
  Tile, SYMBOLS, idx, cellCenter, cellOf, doorAt, bfs, laserOn, laserToggleIn, moverClosed, moverToggleIn,
  type EpObjKind, type EpObj, type EpTimed, type EpDoor, type EpLayout,
} from './grid';

export const EP_LAYOUT_VERSION = 2;

/** survivors after each stage: 16 > 12 > 8 > 4 > 1, 8 > 6 > 4 > 2 > 1 */
export function epStagePlan(n: number): EpStagePlan[] {
  const k1 = Math.max(2, Math.min(n - 1, Math.round(n * 0.75)));
  const k2 = Math.max(2, Math.min(k1 - 1, Math.round(n * 0.5)));
  const k3 = Math.max(2, Math.min(k2 - 1, Math.round(n * 0.25)));
  const keeps = [k1, k2, k3, 1];
  let entrants = n;
  return EP_STAGE_TYPES.map((type, round) => {
    const p = { round, type, entrants, keep: Math.min(keeps[round], Math.max(1, entrants - 1)) };
    entrants = p.keep;
    return p;
  });
}

interface Open { doors: number; plate: boolean; exit: boolean }
const ALL_OPEN: Open = { doors: -1, plate: true, exit: true };

/** what blocks a cell for the solver: walls always; movers when `moversClosed`; a blast door unless its bit is in `open.doors` */
export function solverPass(L: Pick<EpLayout, 'n' | 'tiles' | 'doors'>, open: Open, moversClosed: boolean) {
  return (c: number, r: number) => {
    const t = L.tiles[idx(L.n, c, r)];
    if (t === Tile.Wall) return false;
    if (t === Tile.Mover) return !moversClosed;
    if (t === Tile.Door) return ((open.doors >> doorAt(L as EpLayout, c, r)) & 1) === 1;
    if (t === Tile.PlateDoor) return open.plate;
    if (t === Tile.Exit) return open.exit;
    return true;
  };
}

export function epLayout(seed: number, round: number): EpLayout {
  const type = EP_STAGE_TYPES[round];
  // four balanced gates when the floor allows it, then three, then two as a last resort
  for (let attempt = 0; attempt < 260; attempt++) {
    const minK = attempt < 90 ? 4 : attempt < 200 ? 3 : 2;
    const L = build(((seed >>> 0) * 2654435761 + (round + 1) * 0x9e3779b9 + attempt * 7919 + 0x5bd1e995) >>> 0, round, type, minK);
    if (L && epSolvable(L)) return L;
  }
  throw new Error('escapeprotocol: could not build a fair, solvable layout');
}
/** the facility for a replay recorded with layout `version` (1: legacy single entry) */
export function epLayoutFor(seed: number, round: number, version: number): EpLayout {
  return version === 1 ? epLayoutV1(seed, round) : epLayout(seed, round);
}

const manh = (a: [number, number], b: [number, number]) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);

/**
 * the largest set of candidate gates (at least minK, at most want) whose best routes are within tolerance of each other,
 * ordered so each next gate is the one farthest from those already listed (two operatives get opposite corners)
 */
function pickEntries(cands: [number, number][], cost: number[], want: number, minK: number): number[] | null {
  const ord = cands.map((_, i) => i).filter((i) => cost[i] < 1e8).sort((a, b) => cost[a] - cost[b] || a - b);
  let best: number[] | null = null, bestSpread = 1e9;
  for (let i = 0; i < ord.length; i++) for (let j = i; j < ord.length; j++) {
    const lo = cost[ord[i]], hi = cost[ord[j]];
    if (hi - lo > Math.max(3, Math.round(lo * 0.12))) break;
    const k = j - i + 1;
    if (k < minK) continue;
    if (k > want) break;
    if (!best || k > best.length || (k === best.length && hi - lo < bestSpread)) { best = ord.slice(i, j + 1); bestSpread = hi - lo; }
  }
  if (!best) return null;
  const rest = best.slice().sort((a, b) => a - b);
  const out = [rest.shift()!];
  while (rest.length) {
    let bi = 0, bd = -1;
    rest.forEach((i, k) => { const d = Math.min(...out.map((o) => manh(cands[o], cands[i]))); if (d > bd) { bd = d; bi = k; } });
    out.push(rest.splice(bi, 1)[0]);
  }
  return out;
}

function build(s: number, round: number, type: EpStageType, minK: number): EpLayout | null {
  const rng = mulberry32(s);
  const n = EP_GRID, m = (n - 1) / 2;
  const t = new Array<number>(n * n).fill(Tile.Wall);
  const at = (d: Int32Array, c: [number, number]) => { const v = d[idx(n, c[0], c[1])]; return v < 0 ? 1e9 : v; };
  /** corners in interleaved order: NW, SE, NE, SW */
  const corners: [number, number][] = [[1, 1], [n - 2, n - 2], [n - 2, 1], [1, n - 2]];
  /** the 3 by 3 lobby room in front of a gate on the outer ring */
  const lobbyOf = ([c, r]: [number, number]): [number, number] => [c === 1 ? 2 : c === n - 2 ? n - 3 : c, r === 1 ? 2 : r === n - 2 ? n - 3 : r];
  /** candidate gates for this stage (corners unless the stage says otherwise) and their lobbies */
  let gates: [number, number][] = corners;
  let lobbies = corners.map(lobbyOf);
  const inLobby = (c: number, r: number) => lobbies.some(([lc, lr]) => Math.abs(c - lc) <= 1 && Math.abs(r - lr) <= 1);
  const used = new Set<number>();
  const take = (c: number, r: number) => used.add(idx(n, c, r));
  const free = (c: number, r: number) => !used.has(idx(n, c, r));
  const doors: EpDoor[] = [];
  const objs: EpObj[] = [];
  const lasers: EpTimed[] = [], movers: EpTimed[] = [];
  let sequence: string[] = [], clues: string[] = [], goals: string[] = [];
  let vault: EpLayout['vault'] = null;
  let exits: [number, number][] = [];
  const mid = () => (rng() < 0.5 ? m - 1 : m + 1);
  const axisNS = rng() < 0.5;
  const edgeExits = (): [number, number][] => (axisNS ? [[mid(), 1], [mid(), n - 2]] : [[1, mid()], [n - 2, mid()]]);
  const lay = { n, tiles: t, doors };
  const pass = (open: Open) => solverPass(lay, open, false);
  const isEnd = (() => { let set: Set<number> | null = null; return (c: number, r: number) => { set ??= new Set(deadEnds(t, n).map(([cc, rr]) => idx(n, cc, rr))); return set.has(idx(n, c, r)); }; })();
  const oddCells = (pred: (c: number, r: number) => boolean) => { const out: [number, number][] = []; for (let r = 1; r < n - 1; r += 2) for (let c = 1; c < n - 1; c += 2) if (t[idx(n, c, r)] === Tile.Floor && free(c, r) && !inLobby(c, r) && pred(c, r)) out.push([c, r]); return out; };
  const placeExits = (cells: [number, number][]) => { exits = cells; for (const e of cells) { t[idx(n, e[0], e[1])] = Tile.Exit; take(...e); } };
  /** hazards: lasers on the corridors of each gate's own shortest route to `targets`, the same count for every gate */
  const addLasers = (starts: [number, number][], targets: [number, number][], perGate: number) => {
    const p = pass(ALL_OPEN);
    for (const st of starts) {
      const d = bfs(n, st, p);
      let tgt = targets[0];
      for (const x of targets) if (at(d, x) < at(d, tgt)) tgt = x;
      const cand = pathCells(n, d, st, tgt, p);
      const lane = cand.slice(Math.floor(cand.length * 0.2), Math.floor(cand.length * 0.9)).filter(([c, r]) => (c % 2) + (r % 2) === 1 && free(c, r) && !inLobby(c, r) && t[idx(n, c, r)] === Tile.Floor);
      for (let k = 0; k < perGate && lane.length; k++) { const [c, r] = lane.splice(Math.floor(rng() * lane.length), 1)[0]; take(c, r); lasers.push({ id: lasers.length, c, r, phase: rng() * EP_LASER_PERIOD }); }
    }
  };
  /** moving walls sit on loop passages only: closing them all must still leave every gate a way to every objective */
  const addMovers = (starts: [number, number][], count: number) => {
    const cand: [number, number][] = [];
    for (let r = 1; r < n - 1; r++) for (let c = 1; c < n - 1; c++) if ((c % 2) + (r % 2) === 1 && t[idx(n, c, r)] === Tile.Floor && free(c, r) && !inLobby(c, r)) cand.push([c, r]);
    for (let k = cand.length - 1; k > 0; k--) { const j = Math.floor(rng() * (k + 1)); [cand[k], cand[j]] = [cand[j], cand[k]]; }
    const keyCells = () => [...exits, ...objs.map((o) => [o.c, o.r] as [number, number])];
    const closedPass = solverPass(lay, ALL_OPEN, true);
    for (const [c, r] of cand) {
      if (movers.length >= count) break;
      t[idx(n, c, r)] = Tile.Mover;
      const ok = starts.every((st) => { const d = bfs(n, st, closedPass); return keyCells().every((k) => d[idx(n, k[0], k[1])] >= 0); });
      if (!ok) { t[idx(n, c, r)] = Tile.Floor; continue; }
      take(c, r); movers.push({ id: movers.length, c, r, phase: rng() * EP_SHIFT_PERIOD });
    }
  };

  let cost: number[];
  const want = 4;
  if (type === 'lockdown') {
    // ---- the vault: its own maze inside a sealed ring, four blast doors (one per side) into it
    const lo = 4, hi = n - 5;
    const inCore = (c: number, r: number) => c > lo && c < hi && r > lo && r < hi;
    carve(t, n, rng, [1, 1], (c, r) => !inCore(c, r));
    carve(t, n, rng, [m - 1, m - 1], inCore);
    addLoops(t, n, rng, 0.07);
    for (let k = lo; k <= hi; k++) { t[idx(n, lo, k)] = Tile.Wall; t[idx(n, hi, k)] = Tile.Wall; t[idx(n, k, lo)] = Tile.Wall; t[idx(n, k, hi)] = Tile.Wall; }
    for (const q of corners) room(t, n, ...lobbyOf(q));
    vault = [lo + 1, lo + 1, hi - 1, hi - 1];
    const slot = () => lo + 1 + 2 * Math.floor(rng() * ((hi - lo) / 2));
    const sides: { cell: [number, number]; out: [number, number]; inn: [number, number] }[] = [];
    { const x = slot(); sides.push({ cell: [x, lo], out: [x, lo - 1], inn: [x, lo + 1] }); }
    { const y = slot(); sides.push({ cell: [hi, y], out: [hi + 1, y], inn: [hi - 1, y] }); }
    { const x = slot(); sides.push({ cell: [x, hi], out: [x, hi + 1], inn: [x, hi - 1] }); }
    { const y = slot(); sides.push({ cell: [lo, y], out: [lo - 1, y], inn: [lo + 1, y] }); }
    sides.forEach((sd, k) => { t[idx(n, ...sd.cell)] = Tile.Door; take(...sd.cell); doors.push({ id: k, c: sd.cell[0], r: sd.cell[1] }); });
    placeExits(edgeExits());
    // ---- one switch per door out in the ring, 4 to 11 steps from it, in dead ends where possible
    const ringFloor = (c: number, r: number) => t[idx(n, c, r)] === Tile.Floor && !inCore(c, r);
    for (const d of doors) {
      const dd = bfs(n, sides[d.id].out, ringFloor);
      const cand = oddCells((c, r) => !inCore(c, r) && at(dd, [c, r]) >= 4 && at(dd, [c, r]) <= 11 && objs.every((o) => manh([o.c, o.r], [c, r]) > 4))
        .map((cell) => ({ cell, s: (isEnd(...cell) ? 0 : 6) + rng() * 5 })).sort((a, b) => a.s - b.s);
      if (!cand.length) return null;
      const [c, r] = cand[0].cell;
      take(c, r); objs.push({ id: d.id, kind: 'switch', c, r, door: d.id });
    }
    // ---- the keycard: the vault cell whose distance from every door is most even
    const fromDoor = sides.map((sd) => bfs(n, sd.inn, (c, r) => inCore(c, r) && t[idx(n, c, r)] === Tile.Floor));
    const kc = oddCells(inCore).map((cell) => {
      const ds = fromDoor.map((d) => at(d, cell));
      return { cell, s: Math.min(...ds) < 3 ? 1e9 : Math.max(...ds) - Math.min(...ds) + (isEnd(...cell) ? 0 : 2.5) + rng() * 2 };
    }).sort((a, b) => a.s - b.s)[0];
    if (!kc || kc.s >= 1e9) return null;
    take(...kc.cell); objs.push({ id: doors.length, kind: 'keycard', c: kc.cell[0], r: kc.cell[1] });
    goals = ['switch', 'keycard', 'exit'];
    // ---- best route per gate: some switch, through its door to the keycard, back out to the nearer exit
    const key: [number, number] = kc.cell;
    const legs = objs.filter((o) => o.kind === 'switch').map((sw) => {
      const bit = 1 << sw.door!;
      const toKey = at(bfs(n, [sw.c, sw.r], pass({ doors: bit, plate: false, exit: false })), key);
      const dOut = bfs(n, key, pass({ doors: bit, plate: false, exit: true }));
      return { sw, rest: toKey + Math.min(...exits.map((e) => at(dOut, e))) };
    });
    cost = corners.map((q) => { const d = bfs(n, q, pass({ doors: 0, plate: false, exit: false })); return Math.min(...legs.map((l) => at(d, [l.sw.c, l.sw.r]) + l.rest)); });
  } else if (type === 'maze') {
    // a crossing: three gates along one wall (both corners and the middle), two exits on the opposite wall. Every gate
    // has a real choice between the two exits, and the routes are long enough to make the shifting walls matter
    carve(t, n, rng, [1, 1]);
    addLoops(t, n, rng, 0.16);
    const side = Math.floor(rng() * 4);
    const rot = ([c, r]: [number, number]): [number, number] => (side === 0 ? [c, r] : side === 1 ? [c, n - 1 - r] : side === 2 ? [r, c] : [n - 1 - r, c]);
    gates = ([[1, 1], [n - 2, 1], [mid(), 1]] as [number, number][]).map(rot);
    lobbies = gates.map(lobbyOf);
    for (const l of lobbies) room(t, n, ...l);
    const fromGate = gates.map((q) => bfs(n, q, pass(ALL_OPEN)));
    let bestPair: { ex: [number, number][]; cost: number[]; k: number; spread: number } | null = null;
    for (const a of [3, 5]) for (const b of [n - 4, n - 6]) {
      const ex = ([[a, n - 2], [b, n - 2]] as [number, number][]).map(rot);
      const c = fromGate.map((d) => { const v = Math.min(...ex.map((e) => at(d, e))); return v < 24 ? 1e9 : v; });
      const ch = pickEntries(gates, c, 3, Math.min(minK, 3));
      if (!ch) continue;
      const vals = ch.map((i) => c[i]), spread = Math.max(...vals) - Math.min(...vals);
      if (!bestPair || ch.length > bestPair.k || (ch.length === bestPair.k && spread < bestPair.spread)) bestPair = { ex, cost: c, k: ch.length, spread };
    }
    if (!bestPair) return null;
    placeExits(bestPair.ex);
    cost = bestPair.cost;
    goals = ['exit'];
  } else if (type === 'override') {
    carve(t, n, rng, [1, 1]);
    addLoops(t, n, rng, 0.06);
    for (const q of corners) room(t, n, ...lobbyOf(q));
    placeExits(edgeExits());
    // ---- twin security nodes: three on each half of the floor, every symbol once per half. Nodes sit in dead ends
    // (the last symbol's pair always does, it needs a gate), the others may use a quiet corridor end when dead ends run out
    const half = (c: number, r: number) => (axisNS ? (c < m ? 0 : 1) : (r < m ? 0 : 1));
    const away = (c: number, r: number) => exits.every((e) => manh(e, [c, r]) > 2);
    const shuffle = <T,>(a: T[]) => { for (let k = a.length - 1; k > 0; k--) { const j = Math.floor(rng() * (k + 1)); [a[k], a[j]] = [a[j], a[k]]; } return a; };
    const ends = shuffle(oddCells((c, r) => isEnd(c, r) && away(c, r)));
    const others = shuffle(oddCells((c, r) => !isEnd(c, r) && away(c, r)));
    const picks: [number, number][][] = [[], []];
    for (const e of [...ends, ...others]) { const h = half(...e); if (picks[h].length < 3 && [...picks[0], ...picks[1]].every((p) => manh(p, e) > 3)) picks[h].push(e); }
    if (picks[0].length < 3 || picks[1].length < 3) return null;
    const order = shuffle(SYMBOLS.slice());
    // each half: the last symbol goes to that half's first dead end, the other two symbols in shuffled order
    for (const h of [0, 1]) {
      const p = picks[h], li = p.findIndex((e) => isEnd(...e));
      if (li < 0) return null;
      const rest = shuffle([order[0], order[1]]);
      p.forEach(([c, r], k) => { take(c, r); objs.push({ id: h * 3 + k, kind: 'terminal', c, r, sym: k === li ? order[2] : rest.shift()! }); });
    }
    sequence = order;
    clues = [`${order[2]} must be hacked last.`, `${order[0]} comes before ${order[1]}.`];
    // ---- both last nodes sit behind a gate held open by their own pressure plate
    for (const last of objs.filter((o) => o.sym === order[2])) {
      const gate = DIRS.map(([dc, dr]) => [last.c + dc, last.r + dr] as [number, number]).find(([c, r]) => t[idx(n, c, r)] === Tile.Floor);
      if (!gate) return null;
      t[idx(n, ...gate)] = Tile.PlateDoor; take(...gate);
      const dd = bfs(n, gate, (c, r) => t[idx(n, c, r)] === Tile.Floor);
      const plates: [number, number][] = [];
      for (let r = 1; r < n - 1; r++) for (let c = 1; c < n - 1; c++) { const v = dd[idx(n, c, r)]; if (v >= 3 && v <= 8 && free(c, r) && !inLobby(c, r) && t[idx(n, c, r)] === Tile.Floor) plates.push([c, r]); }
      if (!plates.length) return null;
      const pl = plates[Math.floor(rng() * plates.length)];
      take(...pl); objs.push({ id: 6 + objs.filter((o) => o.kind === 'plate').length, kind: 'plate', c: pl[0], r: pl[1] });
    }
    goals = ['terminal1', 'terminal2', 'terminal3', 'exit'];
    // ---- best route per gate: one node of each symbol in order (plate before the last), then the nearer exit
    const p = pass(ALL_OPEN);
    const from = new Map<number, Int32Array>();
    const D = (o: EpObj) => { let d = from.get(o.id); if (!d) { d = bfs(n, [o.c, o.r], p); from.set(o.id, d); } return d; };
    const T = (k: number) => objs.filter((o) => o.kind === 'terminal' && o.sym === order[k]);
    const plates = objs.filter((o) => o.kind === 'plate');
    const tail = (b: EpObj) => Math.min(...T(2).map((c3) => Math.min(...plates.map((pl) => at(D(b), [pl.c, pl.r]) + at(D(pl), [c3.c, c3.r]))) + Math.min(...exits.map((e) => at(D(c3), e)))));
    cost = corners.map((q) => { const d = bfs(n, q, p); return Math.min(...T(0).flatMap((a) => T(1).map((b) => at(d, [a.c, a.r]) + at(D(a), [b.c, b.r]) + tail(b)))); });
  } else {
    carve(t, n, rng, [1, 1]);
    addLoops(t, n, rng, 0.1);
    for (const q of corners) room(t, n, ...lobbyOf(q));
    room(t, n, m, m);
    const inDeck = (c: number, r: number) => Math.abs(c - m) <= 1 && Math.abs(r - m) <= 1;
    placeExits([[m, m]]);
    // ---- one energy cell per quadrant, uplink masts on two opposite walls
    const dC = bfs(n, [m, m], pass(ALL_OPEN));
    for (let q = 0; q < 4; q++) {
      const cand = oddCells((c, r) => !inDeck(c, r) && (c < m ? 0 : 1) + (r < m ? 0 : 2) === q && at(dC, [c, r]) >= 5 && at(dC, [c, r]) <= 18)
        .map((cell) => ({ cell, s: (isEnd(...cell) ? 0 : 4) + rng() * 5 })).sort((a, b) => a.s - b.s);
      if (!cand.length) return null;
      const [c, r] = cand[0].cell;
      take(c, r); objs.push({ id: q, kind: 'cell', c, r });
    }
    for (const [c, r] of edgeExits()) {
      if (!free(c, r) || t[idx(n, c, r)] !== Tile.Floor) return null;
      take(c, r); objs.push({ id: objs.length, kind: 'terminal', c, r, sym: 'UPLINK' });
    }
    goals = ['cell', 'cell', 'uplink', 'helipad'];
    // ---- best route per gate: any two cells, an uplink, the helipad
    const p = pass(ALL_OPEN);
    const D = new Map(objs.map((o) => [o.id, bfs(n, [o.c, o.r], p)]));
    const cells = objs.filter((o) => o.kind === 'cell'), ups = objs.filter((o) => o.kind === 'terminal');
    cost = corners.map((q) => {
      const d = bfs(n, q, p);
      let best = 1e9;
      for (const a of cells) for (const b of cells) if (a !== b) for (const u of ups) best = Math.min(best, at(d, [a.c, a.r]) + at(D.get(a.id)!, [b.c, b.r]) + at(D.get(b.id)!, [u.c, u.r]) + at(D.get(u.id)!, exits[0]));
      return best;
    });
  }

  const chosen = pickEntries(gates, cost, Math.min(want, gates.length), Math.min(minK, gates.length));
  if (!chosen) return null;
  const starts = chosen.map((i) => gates[i]);
  for (const st of starts) take(...st);
  const k = starts.length;
  if (type === 'maze') { addMovers(starts, 12); addLasers(starts, exits, Math.max(1, Math.round(8 / k))); }
  else if (type === 'override') addLasers(starts, objs.filter((o) => o.kind === 'terminal' && o.sym === sequence[0]).map((o) => [o.c, o.r] as [number, number]), Math.max(1, Math.round(5 / k)));
  else if (type === 'final') { addMovers(starts, 6); addLasers(starts, exits, Math.max(1, Math.round(6 / k))); }
  return {
    round, type, n, tiles: t, starts, exits, start: starts[0], exit: exits[0], doors, objs, lasers, movers, sequence, clues, goals,
    routeLen: chosen.map((i) => cost[i]), vault, version: EP_LAYOUT_VERSION,
  };
}

/** proves the stage can be escaped from every entry gate with every moving wall closed (the worst configuration) */
export function epSolvable(L: EpLayout): boolean {
  const n = L.n;
  const dist = (from: [number, number], open: Open) => bfs(n, from, solverPass(L, open, true));
  const hit = (d: Int32Array, c: number, r: number) => d[idx(n, c, r)] >= 0;
  const o = (k: EpObjKind) => L.objs.filter((x) => x.kind === k);
  const shut: Open = { doors: 0, plate: false, exit: false };
  for (const s of L.starts) {
    if (L.type === 'lockdown') {
      const closed = dist(s, shut);
      // the keycard is behind the blast doors: never reachable with every door shut
      if (o('keycard').some((k) => hit(closed, k.c, k.r))) return false;
      const ok = o('switch').some((sw) => {
        if (!hit(closed, sw.c, sw.r)) return false;
        const bit = 1 << (sw.door ?? 0);
        const inside = dist(s, { doors: bit, plate: false, exit: false });
        const out = dist(s, { doors: bit, plate: false, exit: true });
        return o('keycard').some((k) => hit(inside, k.c, k.r)) && L.exits.some((e) => hit(out, e[0], e[1]));
      });
      if (!ok) return false;
    } else if (L.type === 'override') {
      const closed = dist(s, shut);
      if (!o('plate').some((p) => hit(closed, p.c, p.r))) return false;
      const gated = dist(s, { doors: 0, plate: true, exit: true });
      for (const t of o('terminal')) if (!hit(gated, t.c, t.r)) return false;
      if (!L.exits.some((e) => hit(gated, e[0], e[1]))) return false;
    } else {
      const d = dist(s, { doors: 0, plate: false, exit: true });
      for (const x of L.objs) if (!hit(d, x.c, x.r)) return false;
      if (!L.exits.some((e) => hit(d, e[0], e[1]))) return false;
    }
  }
  return true;
}

export const EP_LAYOUT_SIZE = EP_GRID * EP_CELL;
