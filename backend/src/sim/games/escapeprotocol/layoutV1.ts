/**
 * ESCAPE PROTOCOL legacy facility generator (layout version 1: one entry, one exit, one blast door). Frozen: replays
 * recorded before multi entry layouts rebuild their facilities from this, byte for byte. Do not change the RNG order.
 */
import { mulberry32 } from '../../rng';
import { EP_GRID, EP_LASER_PERIOD, EP_SHIFT_PERIOD, EP_STAGE_TYPES, type EpStageType } from './types';
import { DIRS, SYMBOLS, Tile, addLoops, bfs, carveMaze, deadEnds, idx, pathCells, room, type EpLayout, type EpObj, type EpObjKind, type EpTimed } from './grid';

export function epLayoutV1(seed: number, round: number): EpLayout {
  const type = EP_STAGE_TYPES[round];
  for (let attempt = 0; attempt < 40; attempt++) {
    const L = tryLayout(((seed >>> 0) * 2654435761 + (round + 1) * 0x9e3779b9 + attempt * 7919) >>> 0, round, type);
    if (L && solvableV1(L)) return L;
  }
  throw new Error('escapeprotocol: could not build a solvable layout');
}

function tryLayout(s: number, round: number, type: EpStageType): EpLayout | null {
  const rng = mulberry32(s);
  const n = EP_GRID;
  const t = carveMaze(n, rng);
  if (type !== 'lockdown') addLoops(t, n, rng, type === 'maze' ? 0.16 : 0.1);
  else addLoops(t, n, rng, 0.04);
  const corners: [number, number][] = [[1, 1], [n - 2, 1], [1, n - 2], [n - 2, n - 2]];
  const start = corners[Math.floor(rng() * 4)];
  room(t, n, start[0] === 1 ? 2 : n - 3, start[1] === 1 ? 2 : n - 3);
  const all = (c: number, r: number) => t[idx(n, c, r)] !== Tile.Wall;
  const d0 = bfs(n, start, all);
  let exit: [number, number] = start, far = -1;
  for (let r = 1; r < n - 1; r += 2) for (let c = 1; c < n - 1; c += 2) { const v = d0[idx(n, c, r)]; if (v > far) { far = v; exit = [c, r]; } }
  if (far < 14) return null;
  const objs: EpObj[] = [];
  const lasers: EpTimed[] = [], movers: EpTimed[] = [];
  let sequence: string[] = [], clues: string[] = [], goals: string[] = [];
  const doors: { id: number; c: number; r: number }[] = [];
  const used = new Set<number>([idx(n, ...start), idx(n, ...exit)]);
  const take = (c: number, r: number) => used.add(idx(n, c, r));
  const free = (c: number, r: number) => !used.has(idx(n, c, r));
  const ends = deadEnds(t, n).filter(([c, r]) => free(c, r)).sort((a, b) => d0[idx(n, b[0], b[1])] - d0[idx(n, a[0], a[1])]);
  const path = pathCells(n, d0, start, exit, all);
  const corridorOnPath = (lo: number, hi: number) => path.slice(Math.floor(path.length * lo), Math.floor(path.length * hi)).filter(([c, r]) => (c % 2) + (r % 2) === 1 && free(c, r));
  const addLasers = (count: number) => {
    const cand = corridorOnPath(0.15, 0.95);
    for (let k = 0; k < count && cand.length; k++) { const [c, r] = cand.splice(Math.floor(rng() * cand.length), 1)[0]; take(c, r); lasers.push({ id: lasers.length, c, r, phase: rng() * EP_LASER_PERIOD }); }
  };
  const addMovers = (count: number) => {
    const cand: [number, number][] = [];
    for (let r = 1; r < n - 1; r++) for (let c = 1; c < n - 1; c++) if ((c % 2) + (r % 2) === 1 && t[idx(n, c, r)] === Tile.Floor && free(c, r)) cand.push([c, r]);
    for (let k = cand.length - 1; k > 0; k--) { const j = Math.floor(rng() * (k + 1)); [cand[k], cand[j]] = [cand[j], cand[k]]; }
    for (const [c, r] of cand) {
      if (movers.length >= count) break;
      t[idx(n, c, r)] = Tile.Mover;
      const ok = bfs(n, start, (cc, rr) => { const v = t[idx(n, cc, rr)]; return v !== Tile.Wall && v !== Tile.Mover; })[idx(n, ...exit)] >= 0;
      if (!ok) { t[idx(n, c, r)] = Tile.Floor; continue; }
      take(c, r); movers.push({ id: movers.length, c, r, phase: rng() * EP_SHIFT_PERIOD });
    }
  };
  if (type === 'lockdown') {
    const mid = corridorOnPath(0.35, 0.6);
    if (!mid.length) return null;
    const door = mid[Math.floor(rng() * mid.length)];
    t[idx(n, ...door)] = Tile.Door; take(...door);
    doors.push({ id: 0, c: door[0], r: door[1] });
    const dClosed = bfs(n, start, (c, r) => { const v = t[idx(n, c, r)]; return v !== Tile.Wall && v !== Tile.Door; });
    if (dClosed[idx(n, ...exit)] >= 0) return null;
    const near = ends.filter(([c, r]) => dClosed[idx(n, c, r)] > 3);
    const farSide = ends.filter(([c, r]) => dClosed[idx(n, c, r)] < 0 && !(c === exit[0] && r === exit[1]));
    if (!near.length || !farSide.length) return null;
    const sw = near[Math.floor(rng() * Math.min(3, near.length))];
    const kc = farSide[Math.floor(rng() * Math.min(3, farSide.length))];
    take(...sw); take(...kc);
    objs.push({ id: 0, kind: 'switch', c: sw[0], r: sw[1], door: 0 }, { id: 1, kind: 'keycard', c: kc[0], r: kc[1] });
    t[idx(n, ...exit)] = Tile.Exit;
    goals = ['switch', 'keycard', 'exit'];
  } else if (type === 'maze') {
    addMovers(12);
    addLasers(7);
    t[idx(n, ...exit)] = Tile.Exit;
    goals = ['exit'];
  } else if (type === 'override') {
    if (ends.length < 4) return null;
    const picks: [number, number][] = [];
    for (const e of ends) { if (picks.length >= 3) break; if (picks.every((p) => Math.abs(p[0] - e[0]) + Math.abs(p[1] - e[1]) > 5)) picks.push(e); }
    if (picks.length < 3) return null;
    const syms = SYMBOLS.slice();
    for (let k = syms.length - 1; k > 0; k--) { const j = Math.floor(rng() * (k + 1)); [syms[k], syms[j]] = [syms[j], syms[k]]; }
    picks.forEach(([c, r], k) => { take(c, r); objs.push({ id: k, kind: 'terminal', c, r, sym: syms[k] }); });
    const order = syms.slice();
    for (let k = order.length - 1; k > 0; k--) { const j = Math.floor(rng() * (k + 1)); [order[k], order[j]] = [order[j], order[k]]; }
    sequence = order;
    clues = [`${order[2]} must be hacked last.`, `${order[0]} comes before ${order[1]}.`];
    const last = objs.find((o) => o.sym === order[2])!;
    const exitOf = DIRS.map(([dc, dr]) => [last.c + dc, last.r + dr] as [number, number]).find(([c, r]) => t[idx(n, c, r)] === Tile.Floor);
    if (!exitOf) return null;
    t[idx(n, ...exitOf)] = Tile.PlateDoor; take(...exitOf);
    const dd = bfs(n, exitOf, (c, r) => { const v = t[idx(n, c, r)]; return v === Tile.Floor; });
    const plates: [number, number][] = [];
    for (let r = 1; r < n - 1; r++) for (let c = 1; c < n - 1; c++) { const v = dd[idx(n, c, r)]; if (v >= 3 && v <= 8 && free(c, r) && t[idx(n, c, r)] === Tile.Floor) plates.push([c, r]); }
    if (!plates.length) return null;
    const pl = plates[Math.floor(rng() * plates.length)];
    take(...pl); objs.push({ id: 3, kind: 'plate', c: pl[0], r: pl[1] });
    addLasers(5);
    t[idx(n, ...exit)] = Tile.Exit;
    goals = ['terminal1', 'terminal2', 'terminal3', 'exit'];
  } else {
    addMovers(6);
    addLasers(6);
    const pool = ends.filter(([c, r]) => free(c, r));
    if (pool.length < 3) return null;
    const picks: [number, number][] = [];
    for (const e of pool) { if (picks.length >= 3) break; if (picks.every((p) => Math.abs(p[0] - e[0]) + Math.abs(p[1] - e[1]) > 4)) picks.push(e); }
    if (picks.length < 3) return null;
    picks.forEach(([c, r], k) => { take(c, r); objs.push(k < 2 ? { id: k, kind: 'cell', c, r } : { id: k, kind: 'terminal', c, r, sym: 'UPLINK' }); });
    t[idx(n, ...exit)] = Tile.Exit;
    goals = ['cell', 'cell', 'uplink', 'helipad'];
  }
  return { round, type, n, tiles: t, starts: [start], exits: [exit], start, exit, doors, objs, lasers, movers, sequence, clues, goals, routeLen: [], vault: null, version: 1 };
}

function solvableV1(L: EpLayout): boolean {
  const n = L.n;
  const pass = (open: { door: boolean; plate: boolean; exit: boolean }) => (c: number, r: number) => {
    const t = L.tiles[idx(n, c, r)];
    if (t === Tile.Wall || t === Tile.Mover) return false;
    if (t === Tile.Door) return open.door;
    if (t === Tile.PlateDoor) return open.plate;
    if (t === Tile.Exit) return open.exit;
    return true;
  };
  const reach = (from: [number, number], to: [number, number], open: { door: boolean; plate: boolean; exit: boolean }) => bfs(n, from, pass(open))[idx(n, to[0], to[1])] >= 0;
  const o = (k: EpObjKind) => L.objs.filter((x) => x.kind === k);
  if (L.type === 'lockdown') {
    const sw = o('switch')[0], kc = o('keycard')[0];
    return reach(L.start, [sw.c, sw.r], { door: false, plate: false, exit: false }) && reach(L.start, [kc.c, kc.r], { door: true, plate: false, exit: false }) && reach(L.start, L.exit, { door: true, plate: false, exit: true });
  }
  if (L.type === 'override') {
    const pl = o('plate')[0];
    if (!reach(L.start, [pl.c, pl.r], { door: false, plate: false, exit: false })) return false;
    for (const t of o('terminal')) if (!reach(L.start, [t.c, t.r], { door: false, plate: true, exit: false })) return false;
    return reach(L.start, L.exit, { door: false, plate: true, exit: true });
  }
  if (L.type === 'final') {
    for (const x of L.objs) if (!reach(L.start, [x.c, x.r], { door: false, plate: false, exit: false })) return false;
  }
  return reach(L.start, L.exit, { door: false, plate: false, exit: true });
}
