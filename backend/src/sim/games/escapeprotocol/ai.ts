/**
 * ESCAPE PROTOCOL built in driver. It reads ONLY the observation an external agent receives (EscapeMatch.observe):
 * its own known_map memory, the facility plan (gates, exits, which switch opens which blast door), the visible lasers /
 * moving walls, the clue board and its own progress. It plans with Dijkstra on what it has seen, explores the nearest
 * frontier when the goal is unknown, and times lasers and moving walls.
 * Route choice is where personalities show: when several targets would do (four switches, two exits, twin security
 * nodes, four energy cells, two uplinks, two plates) each operative weighs them with its own stable preference, so a
 * squad leaving the same gate fans out instead of walking in a line. Sprinters take the shortest line and accept laser
 * corridors, cautious operatives pay a lot to avoid lasers, explorers are the most willing to take the other route.
 */
import type { Rng } from '../../rng';
import { EP_CELL, EP_SPEED, type EpPlan, type EpStrategy } from './types';

interface Obs {
  stage: { type: string; phase: string };
  grid: { size: number; cell: number };
  you: { slot?: number; x: number; z: number; cell: [number, number]; switch_pressed: boolean; keycard: boolean; override_progress: number; energy_cells: number; uplink_hacked: boolean; exit_open: boolean; escaped: boolean; plate_open_for: number; stunned_for: number; lockout_for: number; reach: number };
  known_map: string[];
  visible: { lasers: { c: number; r: number; on: boolean; toggle_in: number }[]; movers: { c: number; r: number; closed: boolean; toggle_in: number }[]; terminals: { c: number; r: number; symbol: string; hacked: boolean }[] };
  clues: string[];
  start_cell?: [number, number];
  facility?: {
    doors: { id: number; c: number; r: number; open: boolean }[];
    switches: { c: number; r: number; door: number; pressed: boolean }[];
    vault: [number, number, number, number] | null;
  };
}

/**
 * laserMargin: seconds of slack it wants around a laser cycle; detour: chance to take a second best frontier;
 * laser: how many steps of floor one laser cell is worth to it; spread: how far (as a share of the route) it will go for
 * its preferred target over the nearest one
 */
const STYLE: Record<EpStrategy['preset'], { laserMargin: number; detour: number; laser: number; spread: number }> = {
  methodical: { laserMargin: 0.35, detour: 0.1, laser: 9, spread: 0.18 },
  sprinter: { laserMargin: 0.1, detour: 0.05, laser: 6, spread: 0.1 },
  explorer: { laserMargin: 0.3, detour: 0.35, laser: 9, spread: 0.32 },
  cautious: { laserMargin: 0.6, detour: 0.15, laser: 16, spread: 0.22 },
};
const D4: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
/** a stable per operative number (its slot), so its preferences stay consistent within a stage */
const seedOf = (o: Obs) => (o.you.slot ?? 0) + 1;

/** order of the three override terminals, solved from the clue board */
export function solveClues(clues: string[], symbols: string[]): string[] {
  let last = '', a = '', b = '';
  for (const c of clues) {
    const m1 = /^(\w+) must be hacked last\.$/.exec(c);
    const m2 = /^(\w+) comes before (\w+)\.$/.exec(c);
    if (m1) last = m1[1];
    if (m2) { a = m2[1]; b = m2[2]; }
  }
  if (last && a && b) return [a, b, last];
  return symbols;
}

export function epDrive(o: Obs, strat: EpStrategy, rng: Rng): EpPlan {
  const plan: EpPlan = { move: null, goto: null, interact: false };
  const j = rng(); // fixed rng use per call
  const me = o.you;
  if (!me || me.escaped || o.stage.phase !== 'play' || !o.known_map?.length) return { move: null, goto: null, interact: false };
  const st = STYLE[strat.preset] ?? STYLE.methodical;
  const n = o.grid.size, map = o.known_map;
  const ch = (c: number, r: number) => (c < 0 || r < 0 || c >= n || r >= n ? '#' : map[r][c]);
  const ctr = (c: number, r: number): [number, number] => [Math.round((c - (n - 1) / 2) * EP_CELL * 1000) / 1000, Math.round((r - (n - 1) / 2) * EP_CELL * 1000) / 1000];
  const laser = new Map(o.visible.lasers.map((l) => [l.c * 100 + l.r, l]));
  const mover = new Map(o.visible.movers.map((m) => [m.c * 100 + m.r, m]));
  const [mc, mr] = me.cell;
  const pass = (c: number, r: number, allowUnknown = false) => {
    const k = ch(c, r);
    if (k === '#' || k === 'D' || k === 'X' || k === 'G') return false;
    if (k === '?') return allowUnknown;
    return true;
  };
  const sd = seedOf(o);
  /** this operative's stable liking for a target cell, in [0, 1) */
  const pref = (c: number, r: number) => {
    let h = Math.imul(c + 1, 0x27d4eb2d) ^ Math.imul(r + 1, 0x165667b1) ^ Math.imul(sd, 0x9e3779b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
  /** step cost: moving walls and lasers are routed around unless the detour is long (stable, state independent) */
  const cost = (c: number, r: number) => { const k = ch(c, r); const h = (Math.imul(c * 73 + r * 151 + sd * 977, 2654435761) >>> 28) % 3; return k === 'M' ? 22 + (sd * 3) % 9 : k === 'L' ? st.laser + (sd * 5) % 5 : 4 + h; };
  const dijkstra = (from: [number, number], allowUnknown: boolean, extra?: (c: number, r: number) => boolean) => {
    // bucket queue (small integer costs), so the chosen route does not flip as moving walls come in and out of sight;
    // each operative weighs walls and lasers a little differently (its own seeded judgement)
    const prev = new Int32Array(n * n).fill(-2), dist = new Int32Array(n * n).fill(-1);
    const best = new Int32Array(n * n).fill(1 << 30);
    const s0 = from[1] * n + from[0]; best[s0] = 0; prev[s0] = -1;
    const buckets: number[][] = [[s0]];
    for (let v = 0; v < buckets.length; v++) {
      const b = buckets[v];
      if (!b) continue;
      for (const k of b) {
        if (dist[k] >= 0 || best[k] !== v) continue;
        dist[k] = v;
        const c = k % n, r = (k / n) | 0;
        for (const [dc, dr] of D4) {
          const nc = c + dc, nr = r + dr, nk = nr * n + nc;
          if (nc < 0 || nr < 0 || nc >= n || nr >= n || dist[nk] >= 0) continue;
          if (!(pass(nc, nr, allowUnknown) || (extra && extra(nc, nr)))) continue;
          const nv = v + cost(nc, nr);
          if (nv < best[nk]) { best[nk] = nv; prev[nk] = k; (buckets[nv] ??= []).push(nk); }
        }
      }
    }
    return { prev, dist };
  };
  const cellsOf = (pred: (k: string) => boolean) => { const out: [number, number][] = []; for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (pred(map[r][c])) out.push([c, r]); return out; };
  /** the target it heads for: nearest by route, bent by its own preference (stable, so it commits) */
  const choose = (dist: Int32Array, cells: [number, number][], extra?: (c: number, r: number) => number) => {
    let goal = -1, best = 1e18;
    for (const [c, r] of cells) {
      const d = dist[r * n + c];
      if (d < 0) continue;
      const s = (d + (extra ? extra(c, r) : 0)) * (1 + st.spread * pref(c, r));
      if (s < best) { best = s; goal = r * n + c; }
    }
    return goal;
  };

  let route = dijkstra([mc, mr], false);

  // ---- what do I need next
  let want: [number, number][] = [];
  let interactOn: string | null = null;
  let inVault = false; // lockdown: the keycard is somewhere in the vault, search there first
  const t = o.stage.type;
  if (t === 'lockdown') {
    if (!me.switch_pressed) {
      // every switch opens its own blast door: value a switch by the walk to it plus the walk on to its door
      const sws = o.facility?.switches ?? cellsOf((k) => k === 'S').map(([c, r]) => ({ c, r, door: -1, pressed: false }));
      const onward = new Map<number, number>();
      for (const sw of sws) {
        const door = o.facility?.doors.find((d) => d.id === sw.door);
        if (!door) { onward.set(sw.r * n + sw.c, 0); continue; }
        const from = dijkstra([sw.c, sw.r], false, (c, r) => c === door.c && r === door.r);
        const v = from.dist[door.r * n + door.c];
        onward.set(sw.r * n + sw.c, v < 0 ? 400 : v);
      }
      const g = choose(route.dist, sws.map((s) => [s.c, s.r] as [number, number]), (c, r) => onward.get(r * n + c) ?? 0);
      want = g >= 0 ? [[g % n, (g / n) | 0]] : sws.map((s) => [s.c, s.r] as [number, number]);
      interactOn = 'S';
    } else if (!me.keycard) { want = cellsOf((k) => k === 'K'); inVault = !want.length; }
    else want = cellsOf((k) => k === 'E');
  } else if (t === 'override') {
    if (me.override_progress < 3) {
      const order = solveClues(o.clues, o.visible.terminals.map((x) => x.symbol));
      const sym = order[me.override_progress];
      want = o.visible.terminals.filter((x) => x.symbol === sym && !x.hacked).map((x) => [x.c, x.r] as [number, number]);
      if (want.length) interactOn = 'T';
      else {
        // nodes are on the blueprint, their symbols are read on sight: walk to the unread one it likes best
        const read = new Set(o.visible.terminals.map((x) => x.c * 100 + x.r));
        want = cellsOf((k) => k === 'T').filter(([c, r]) => !read.has(c * 100 + r));
      }
    } else want = cellsOf((k) => k === 'E');
  } else if (t === 'final') {
    if (me.energy_cells < 2) want = cellsOf((k) => k === 'C');
    else if (!me.uplink_hacked) { want = cellsOf((k) => k === 'T'); interactOn = 'T'; }
    else want = cellsOf((k) => k === 'H');
  } else want = cellsOf((k) => k === 'E');

  // ---- at an interactable target: hold still and interact
  if (interactOn) for (const [c, r] of want) {
    const [x, z] = ctr(c, r);
    if (Math.hypot(x - me.x, z - me.z) <= me.reach * 0.8) return { move: null, goto: null, interact: true };
  }

  // ---- route: known cells first, then via a pressure plate, then explore a frontier
  let goal = choose(route.dist, want);
  if (goal < 0 && want.length) {
    // optimistic: route through unseen cells toward a known target (the exit beacons are always known)
    const opt = dijkstra([mc, mr], true);
    goal = choose(opt.dist, want);
    if (goal >= 0) route = opt;
  }
  if (goal < 0 && want.length) {
    // the target is behind a plate gate: step on the plate that leaves the shortest run to it
    const viaGate = dijkstra([mc, mr], false, (c, r) => ch(c, r) === 'G');
    const behind = want.filter(([c, r]) => viaGate.dist[r * n + c] >= 0);
    const plates = cellsOf((k) => k === 'p');
    if (behind.length && plates.length) goal = choose(route.dist, plates, (c, r) => 5 * Math.min(...behind.map(([bc, br]) => Math.abs(bc - c) + Math.abs(br - r))));
  }
  if (goal < 0) {
    // frontier: a known passable cell next to an unseen one
    const vault = inVault ? o.facility?.vault ?? null : null;
    const inside = (c: number, r: number) => !vault || (c >= vault[0] && c <= vault[2] && r >= vault[1] && r <= vault[3]);
    let cand: { k: number; d: number }[] = [];
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      const d = route.dist[r * n + c];
      if (d < 0) continue;
      // unseen floor; items sit in dead ends, so dead ends rank first
      if (ch(c, r) === ',') { const walls = D4.filter(([dc, dr]) => ch(c + dc, r + dr) === '#').length; cand.push({ k: r * n + c, d: d - (walls >= 3 ? 6 : 0) }); }
    }
    if (vault && cand.some((x) => inside(x.k % n, (x.k / n) | 0))) cand = cand.filter((x) => inside(x.k % n, (x.k / n) | 0));
    // stable choice: prefer frontiers on the far side from its own gate (items sit in deep dead ends), so the
    // operative sweeps one way instead of flipping between two nearby frontiers
    const [s0, s1] = o.start_cell ?? [mc, mr];
    const amp = 2 + 5 * (1 - Math.max(0.2, Math.min(1, strat.skill))) + (strat.preset === 'explorer' ? 3 : 0);
    const noise = (k: number) => { const v = Math.sin(k * 12.9898 + sd * 78.233) * 43758.5453; return (v - Math.floor(v)) * amp; };
    const dOf = new Map(cand.map((x) => [x.k, x.d]));
    const score = (k: number) => dOf.get(k)! - 0.15 * (Math.abs((k % n) - s0) + Math.abs(((k / n) | 0) - s1)) + noise(k);
    cand.sort((a, b) => score(a.k) - score(b.k) || a.k - b.k);
    if (cand.length) {
      const pick = j < st.detour && cand.length > 1 ? cand[1 + Math.floor(j * 7) % Math.min(3, cand.length - 1)] : cand[0];
      goal = pick.k;
    }
  }
  if (goal < 0 || goal === mr * n + mc) {
    // nothing better: walk toward the centre of my own cell (or wait for a door / wall)
    const [x, z] = ctr(mc, mr);
    return { move: null, goto: [x, z], interact: false };
  }
  // path back from goal
  const path: number[] = [];
  for (let k = goal; k !== -1 && k !== mr * n + mc; k = route.prev[k]) path.push(k);
  path.reverse();
  // walk straight as far as the path stays on one line (max 4 cells)
  let k = 0;
  const first = path[0];
  const dc0 = (first % n) - mc, dr0 = ((first / n) | 0) - mr;
  // how far ahead an operative commits in one plan is part of its style (sprinters run long straights flat out)
  const run = strat.preset === 'sprinter' ? 4 : strat.preset === 'cautious' ? 1 : strat.skill > 0.85 ? 3 : 2;
  while (k + 1 < path.length && k < run - 1) {
    const a = path[k], b = path[k + 1];
    if ((b % n) - (a % n) !== dc0 || ((b / n) | 0) - ((a / n) | 0) !== dr0) break;
    k++;
  }
  // timing: lasers and moving walls on the next cells
  for (let s = 0; s <= k; s++) {
    const c = path[s] % n, r = (path[s] / n) | 0;
    const arrive = ((s + 0.6) * EP_CELL) / EP_SPEED;
    const l = laser.get(c * 100 + r);
    const m = mover.get(c * 100 + r);
    const leave = arrive + EP_CELL / EP_SPEED;
    const blocked = (l && ((l.on && l.toggle_in > arrive - st.laserMargin) || (!l.on && l.toggle_in < leave + st.laserMargin)))
      || (m && (m.closed ? m.toggle_in > arrive - 0.2 : m.toggle_in < leave + 0.4));
    if (blocked) {
      if (s === 0) { const [x, z] = ctr(mc, mr); return { move: null, goto: [x, z], interact: false }; }
      k = s - 1; break;
    }
  }
  const tgt = path[k];
  plan.goto = ctr(tgt % n, (tgt / n) | 0);
  return plan;
}
