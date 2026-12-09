/**
 * ESCAPE PROTOCOL authoritative world: four stages in one match, fixed 30 Hz steps, seeded layouts only.
 * Every operative plays its own isolated instance of the same facility: doors it opened, items it holds and terminals it
 * hacked belong to it alone; lasers and moving walls run on the shared stage clock. Operatives never collide.
 * Each stage has several entry gates: the field is dealt across them (seeded, as evenly as possible), and every gate has
 * about the same best route, so where an operative starts never decides who wins.
 */
import { mulberry32 } from '../../rng';
import { bfs, cellCenter, cellOf, doorAt, epLayout, epStagePlan, idx, laserOn, moverClosed, Tile, type EpLayout, type EpObj } from './layout';
import {
  EP_CAP, EP_CELL, EP_COUNTDOWN_SEC, EP_END_SEC, EP_FRAME_STRIDE, EP_GLOBAL_FIELDS, EP_HACK_SEC, EP_INTRO_SEC, EP_LOCKOUT_SEC, EP_PLATE_SEC,
  EP_RADIUS, EP_REACH, EP_RESULTS_SEC, EP_SIGHT, EP_SIM_HZ, EP_SPEED, EP_STUN_SEC, EpFlag, EpPhase, EpState,
  type EpPlan, type EpStagePlan,
} from './types';

export const DT = 1 / EP_SIM_HZ;
export interface EpEvent { t: number; type: string; [k: string]: unknown }

export interface Op {
  idx: number; name: string;
  x: number; z: number; yaw: number; vx: number; vz: number;
  inMatch: boolean; active: boolean; state: EpState;
  stunT: number; lockT: number; hackT: number; hackOn: number;
  plan: EpPlan; planAt: number; external: boolean;
  /** bit k set: this operative opened blast door k (by pressing its switch) */
  doors: number;
  key: boolean; plateUntil: number; term: number; cells: Set<number>; hacked: Set<number>; escRt: number; escOrder: number;
  /** the entry gate (index into the stage's starts) it started this stage from */
  entry: number;
  seen: Uint8Array; safe: [number, number]; lastCell: [number, number]; onPlate: boolean;
  elimRound: number; elimKey: number;
  stats: { escapes: number; bestTime: number; zaps: number; crushes: number; lockouts: number; hacks: number; doors: number; items: number; distance: number; stagesCleared: number; place: number };
}

export const NEUTRAL_PLAN: EpPlan = { move: null, goto: null, interact: false };

/** the energy cells a final stage operative needs */
const CELLS_NEEDED = 2;

export class EscapeWorld {
  readonly plan: EpStagePlan[];
  readonly layouts: EpLayout[];
  readonly ops: Op[];
  step = 0;
  round = 0;
  phase: EpPhase = EpPhase.Intro;
  phaseT0 = 0;
  goTimes: number[] = [];
  ended: string | null = null;
  winner = -1;
  events: EpEvent[] = [];
  pending: EpEvent[] = [];
  highlights: { t: number; label: string; intensity: number }[] = [];
  escapedCount = 0;
  /** progress distance cache: same cell + same objective state gives the same BFS answer within a stage */
  private distCache = new Map<string, number>();

  constructor(readonly seed: number, names: string[]) {
    this.plan = epStagePlan(names.length);
    this.layouts = this.plan.map((p) => epLayout(seed, p.round));
    const n = this.layouts[0].n;
    this.ops = names.map((name, i) => ({
      idx: i, name, x: 0, z: 0, yaw: 0, vx: 0, vz: 0, inMatch: true, active: true, state: EpState.Idle,
      stunT: 0, lockT: 0, hackT: 0, hackOn: -1, plan: { ...NEUTRAL_PLAN }, planAt: -1e9, external: false,
      doors: 0, key: false, plateUntil: -1, term: 0, cells: new Set(), hacked: new Set(), escRt: -1, escOrder: 0, entry: 0,
      seen: new Uint8Array(n * n), safe: [0, 0], lastCell: [0, 0], onPlate: false, elimRound: -1, elimKey: 0,
      stats: { escapes: 0, bestTime: 0, zaps: 0, crushes: 0, lockouts: 0, hacks: 0, doors: 0, items: 0, distance: 0, stagesCleared: 0, place: 0 },
    }));
    this.startRound(0);
  }

  get t() { return this.step * DT; }
  get L() { return this.layouts[this.round]; }
  get rplan() { return this.plan[this.round]; }
  get type() { return this.rplan.type; }
  get pt() { return this.t - this.phaseT0; }
  get rt() { const g = this.goTimes[this.round]; return g === undefined ? -1 : this.t - g; }
  activeList() { return this.ops.filter((o) => o.active); }
  ev(e: Omit<EpEvent, 't'>) { const x = { t: Math.round(this.t * 1000) / 1000, ...e } as EpEvent; this.events.push(x); this.pending.push(x); }

  /** deal the stage's entrants across its gates: a seeded shuffle, then round robin, so gate squads differ by at most one */
  private dealGates(r: number): number[] {
    const L = this.layouts[r];
    const act = this.ops.filter((o) => o.inMatch).map((o) => o.idx);
    const rng = mulberry32(((this.seed >>> 0) * 2246822519 + (r + 1) * 0x27d4eb2d + 0x51ed) >>> 0);
    for (let k = act.length - 1; k > 0; k--) { const j = Math.floor(rng() * (k + 1)); [act[k], act[j]] = [act[j], act[k]]; }
    const gates = this.ops.map(() => -1);
    act.forEach((s, k) => { gates[s] = k % L.starts.length; });
    return gates;
  }

  private startRound(r: number) {
    this.round = r;
    this.phase = EpPhase.Intro;
    this.phaseT0 = this.t;
    this.escapedCount = 0;
    this.distCache.clear();
    const L = this.L;
    const gates = this.dealGates(r);
    for (const o of this.ops) {
      o.active = o.inMatch;
      if (!o.inMatch) continue;
      const g = Math.max(0, gates[o.idx]);
      const st = L.starts[g];
      const [sx, sz] = cellCenter(L.n, st[0], st[1]);
      Object.assign(o, { x: sx, z: sz, vx: 0, vz: 0, yaw: 0, state: EpState.Idle, stunT: 0, lockT: 0, hackT: 0, hackOn: -1, doors: 0, key: false, plateUntil: -1, term: 0, escRt: -1, escOrder: 0, onPlate: false, entry: g });
      o.cells = new Set(); o.hacked = new Set(); o.seen = new Uint8Array(L.n * L.n);
      o.safe = [st[0], st[1]]; o.lastCell = [st[0], st[1]];
      for (const e of L.exits) o.seen[idx(L.n, e[0], e[1])] = 1; // the exit beacons are visible from anywhere
      this.look(o);
    }
    this.ev({ type: 'round', round: r, kind: L.type, entrants: this.activeList().length, keep: this.rplan.keep, gates, entries: L.starts.length, exits: L.exits.length });
    this.highlights.push({ t: this.t, label: `Stage ${r + 1}`, intensity: 0.4 });
  }

  /* ---------------------------------------------------------------- per operative passability */
  exitOpen(o: Op) {
    switch (this.type) {
      case 'lockdown': return o.key;
      case 'override': return o.term >= 3;
      case 'final': return o.cells.size >= CELLS_NEEDED && o.term >= 1;
      default: return true;
    }
  }
  doorOpen(o: Op, c: number, r: number) { const d = doorAt(this.L, c, r); return d >= 0 && ((o.doors >> d) & 1) === 1; }
  passable(o: Op, c: number, r: number, rt = this.rt): boolean {
    const L = this.L;
    if (c < 0 || r < 0 || c >= L.n || r >= L.n) return false;
    const t = L.tiles[idx(L.n, c, r)];
    switch (t) {
      case Tile.Wall: return false;
      case Tile.Door: return this.doorOpen(o, c, r);
      case Tile.PlateDoor: return rt < o.plateUntil;
      case Tile.Exit: return this.exitOpen(o);
      case Tile.Mover: { const m = L.movers.find((q) => q.c === c && q.r === r); return !m || !moverClosed(m, rt); }
      default: return true;
    }
  }
  /** line of sight: cells within EP_SIGHT through cells that do not block the view */
  look(o: Op) {
    const L = this.L, n = L.n;
    const [c0, r0] = cellOf(n, o.x, o.z);
    const S = EP_SIGHT;
    const opaque = (c: number, r: number) => { const t = L.tiles[idx(n, c, r)]; return t === Tile.Wall || (t === Tile.Door && !this.doorOpen(o, c, r)); };
    for (let dr = -S; dr <= S; dr++) for (let dc = -S; dc <= S; dc++) {
      const c = c0 + dc, r = r0 + dr;
      if (c < 0 || r < 0 || c >= n || r >= n || dc * dc + dr * dr > S * S) continue;
      const steps = Math.max(Math.abs(dc), Math.abs(dr));
      let clear = true;
      for (let k = 1; k < steps; k++) { const cc = Math.round(c0 + (dc * k) / steps), rr = Math.round(r0 + (dr * k) / steps); if (opaque(cc, rr)) { clear = false; break; } }
      if (clear) o.seen[idx(n, c, r)] = 1;
    }
  }

  /* ---------------------------------------------------------------- step */
  tick() {
    if (this.ended) return;
    const pt = this.pt;
    switch (this.phase) {
      case EpPhase.Intro: if (pt >= EP_INTRO_SEC) { this.phase = EpPhase.Countdown; this.phaseT0 = this.t; this.ev({ type: 'countdown', round: this.round }); } break;
      case EpPhase.Countdown: if (pt >= EP_COUNTDOWN_SEC) { this.phase = EpPhase.Play; this.phaseT0 = this.t; this.goTimes[this.round] = this.t; this.ev({ type: 'go', round: this.round }); } break;
      case EpPhase.Play: this.play(); break;
      case EpPhase.Results:
        if (pt >= (this.winner >= 0 ? EP_END_SEC : EP_RESULTS_SEC)) {
          if (this.winner >= 0) { this.phase = EpPhase.Ended; this.ended = 'extracted'; }
          else this.startRound(this.round + 1);
        }
        break;
    }
    this.step++;
  }

  private play() {
    const L = this.L, n = L.n, rt = this.rt;
    for (const o of this.ops) {
      if (!o.active || o.escRt >= 0) continue;
      o.stunT = Math.max(0, o.stunT - DT); o.lockT = Math.max(0, o.lockT - DT);
      const p = o.plan;
      const frozen = o.stunT > 0 || o.lockT > 0;
      // movement intent
      let mx = 0, mz = 0;
      if (p.goto) { mx = p.goto[0] - o.x; mz = p.goto[1] - o.z; if (Math.hypot(mx, mz) < 0.15) { mx = 0; mz = 0; } }
      else if (p.move) { mx = p.move[0]; mz = p.move[1]; }
      const mm = Math.hypot(mx, mz);
      if (mm > 1e-6) { mx /= mm; mz /= mm; }
      const hacking = p.interact && !frozen && this.objInReach(o, 'terminal') !== null && mm < 1e-6;
      const sp = frozen || hacking ? 0 : EP_SPEED * (p.goto ? Math.min(1, mm / 0.6 + 0.25) : 1);
      o.vx += (mx * sp - o.vx) * Math.min(1, DT * 14); o.vz += (mz * sp - o.vz) * Math.min(1, DT * 14);
      if (frozen) { o.vx = 0; o.vz = 0; }
      const ox = o.x, oz = o.z;
      o.x += o.vx * DT; o.z += o.vz * DT;
      this.collide(o);
      o.stats.distance += Math.hypot(o.x - ox, o.z - oz);
      if (Math.hypot(o.vx, o.vz) > 0.4) o.yaw = Math.atan2(o.vz, o.vx);
      // cell transitions
      const [c, r] = cellOf(n, o.x, o.z);
      if (c !== o.lastCell[0] || r !== o.lastCell[1]) {
        o.lastCell = [c, r];
        this.enter(o, c, r, rt);
      }
      // moving wall closing on you: pushed back to safety
      const t = L.tiles[idx(n, c, r)];
      if (t === Tile.Mover && !this.passable(o, c, r)) { this.toSafe(o); o.stunT = Math.max(o.stunT, 1); o.stats.crushes++; this.ev({ type: 'crush', slot: o.idx }); }
      // lasers
      const las = L.lasers.find((l) => l.c === c && l.r === r);
      if (las && laserOn(las, rt) && o.stunT <= 0) {
        o.stats.zaps++; o.stunT = EP_STUN_SEC; this.toSafe(o);
        this.ev({ type: 'laser_hit', slot: o.idx, laser: las.id });
      }
      if (!las && t !== Tile.Mover) o.safe = [c, r];
      // interactions
      if (p.interact && !frozen) {
        for (const sw of this.objsInReach(o, 'switch')) {
          const d = sw.door ?? 0;
          if ((o.doors >> d) & 1) continue;
          o.doors |= 1 << d; o.stats.doors++;
          this.ev({ type: 'door', slot: o.idx, kind: 'blast', door: d });
        }
        const term = this.objInReach(o, 'terminal');
        const spare = term !== null && L.type === 'final' && o.term >= 1; // the second uplink mast is a spare
        if (term && !o.hacked.has(term.id) && !spare) {
          if (o.hackOn !== term.id) { o.hackOn = term.id; o.hackT = 0; this.ev({ type: 'hack', slot: o.idx, terminal: term.id }); }
          o.hackT += DT;
          if (o.hackT >= EP_HACK_SEC) this.finishHack(o, term);
        } else if (!term || spare) { o.hackOn = -1; o.hackT = 0; }
      } else { o.hackOn = -1; o.hackT = 0; }
      o.state = o.lockT > 0 ? EpState.Lockout : o.stunT > 0 ? EpState.Stunned : o.hackOn >= 0 ? EpState.Hack : Math.hypot(o.vx, o.vz) > 0.5 ? EpState.Run : EpState.Idle;
      if (this.step % 6 === 0) this.look(o);
    }
    // end of stage
    const act = this.activeList();
    const keep = this.rplan.keep;
    if (this.escapedCount >= keep || act.every((o) => o.escRt >= 0)) { this.endRound('escaped'); return; }
    if (rt >= EP_CAP[this.type]) this.endRound('time-cap');
  }

  private objsInReach(o: Op, kind: EpObj['kind']): EpObj[] {
    const L = this.L;
    return L.objs.filter((b) => { if (b.kind !== kind) return false; const [x, z] = cellCenter(L.n, b.c, b.r); return Math.hypot(x - o.x, z - o.z) <= EP_REACH; });
  }
  private objInReach(o: Op, kind: EpObj['kind']): EpObj | null { return this.objsInReach(o, kind)[0] ?? null; }

  private finishHack(o: Op, term: EpObj) {
    const L = this.L;
    o.hackOn = -1; o.hackT = 0;
    if (L.type === 'override') {
      if (term.sym === L.sequence[o.term]) {
        o.hacked.add(term.id); o.term++; o.stats.hacks++;
        this.ev({ type: 'terminal', slot: o.idx, sym: term.sym, n: o.term, terminal: term.id });
        if (o.term >= 3) this.ev({ type: 'door', slot: o.idx, kind: 'exit' });
      } else {
        o.lockT = EP_LOCKOUT_SEC; o.term = 0; o.hacked.clear(); o.stats.lockouts++;
        this.ev({ type: 'lockout', slot: o.idx, sym: term.sym, terminal: term.id });
      }
    } else {
      o.hacked.add(term.id); o.term = 1; o.stats.hacks++;
      this.ev({ type: 'terminal', slot: o.idx, sym: term.sym ?? 'UPLINK', n: 1, terminal: term.id });
      if (this.exitOpen(o)) this.ev({ type: 'door', slot: o.idx, kind: 'helipad' });
    }
  }

  private enter(o: Op, c: number, r: number, rt: number) {
    const L = this.L;
    for (const b of L.objs) {
      if (b.c !== c || b.r !== r) continue;
      if (b.kind === 'keycard' && !o.key) { o.key = true; o.stats.items++; this.ev({ type: 'keycard', slot: o.idx }); }
      if (b.kind === 'cell' && !o.cells.has(b.id) && o.cells.size < CELLS_NEEDED) { o.cells.add(b.id); o.stats.items++; this.ev({ type: 'cell', slot: o.idx, n: o.cells.size, cell: b.id }); if (this.exitOpen(o)) this.ev({ type: 'door', slot: o.idx, kind: 'helipad' }); }
      if (b.kind === 'plate') { o.plateUntil = rt + EP_PLATE_SEC; this.ev({ type: 'plate', slot: o.idx, plate: b.id }); }
    }
    if (L.tiles[idx(L.n, c, r)] === Tile.Exit && this.exitOpen(o)) {
      o.escRt = rt; o.escOrder = ++this.escapedCount; o.state = EpState.Escaped; o.vx = 0; o.vz = 0;
      o.stats.escapes++; o.stats.bestTime = o.stats.bestTime ? Math.min(o.stats.bestTime, rt) : rt;
      const gate = L.exits.findIndex((e) => e[0] === c && e[1] === r);
      this.ev({ type: 'escape', slot: o.idx, order: o.escOrder, time: Math.round(rt * 100) / 100, round: this.round, exit: gate });
    }
  }

  private toSafe(o: Op) {
    const [x, z] = cellCenter(this.L.n, o.safe[0], o.safe[1]);
    o.x = x; o.z = z; o.vx = 0; o.vz = 0; o.lastCell = [o.safe[0], o.safe[1]];
  }

  private collide(o: Op) {
    const L = this.L, n = L.n, h = EP_CELL / 2, R = EP_RADIUS;
    const [c0, r0] = cellOf(n, o.x, o.z);
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      const c = c0 + dc, r = r0 + dr;
      if (this.passable(o, c, r)) continue;
      if (dc === 0 && dr === 0) continue; // standing in a cell that just closed is handled by the push back
      const [cx, cz] = cellCenter(n, c, r);
      const qx = Math.max(cx - h, Math.min(cx + h, o.x)), qz = Math.max(cz - h, Math.min(cz + h, o.z));
      const dx = o.x - qx, dz = o.z - qz, d = Math.hypot(dx, dz);
      if (d < R && d > 1e-9) { o.x = qx + (dx / d) * R; o.z = qz + (dz / d) * R; }
    }
  }

  /* ---------------------------------------------------------------- ranking */
  /** goals done in this stage */
  done(o: Op): number {
    const esc = o.escRt >= 0 ? 1 : 0;
    switch (this.type) {
      case 'lockdown': return (o.doors ? 1 : 0) + (o.key ? 1 : 0) + esc;
      case 'override': return o.term + esc;
      case 'final': return Math.min(CELLS_NEEDED, o.cells.size) + Math.min(1, o.term) + esc;
      default: return esc;
    }
  }
  goalsTotal() { return this.L.goals.length; }
  /** BFS distance from the operative to its nearest next goal on the real layout (moving walls open, its own doors) */
  distToNext(o: Op): number {
    const L = this.L, n = L.n;
    if (o.escRt >= 0) return 0;
    const [c, r] = cellOf(n, o.x, o.z);
    const key = `${c},${r},${o.doors},${o.key ? 1 : 0},${o.term},${[...o.cells].sort().join('.')},${[...o.hacked].sort().join('.')},${this.exitOpen(o) ? 1 : 0}`;
    const hit = this.distCache.get(key);
    if (hit !== undefined) return hit;
    const v = this.distCalc(o, c, r);
    this.distCache.set(key, v);
    return v;
  }
  private distCalc(o: Op, c: number, r: number): number {
    const L = this.L, n = L.n;
    const d = bfs(n, [c, r], (cc, rr) => { const t = L.tiles[idx(n, cc, rr)]; return t !== Tile.Wall && (t !== Tile.Door || this.doorOpen(o, cc, rr)) && (t !== Tile.Exit || this.exitOpen(o)); });
    const at = (cc: number, rr: number) => { const v = d[idx(n, cc, rr)]; return v < 0 ? 999 : v; };
    const obj = (k: EpObj['kind'], f: (b: EpObj) => boolean = () => true) => Math.min(999, ...L.objs.filter((b) => b.kind === k && f(b)).map((b) => at(b.c, b.r)));
    const exit = () => Math.min(999, ...L.exits.map((e) => at(e[0], e[1])));
    switch (L.type) {
      case 'lockdown': return !o.doors ? obj('switch') : !o.key ? obj('keycard') : exit();
      case 'override': return o.term < 3 ? obj('terminal', (b) => b.sym === L.sequence[o.term]) : exit();
      case 'final': return o.cells.size < CELLS_NEEDED ? obj('cell', (b) => !o.cells.has(b.id)) : o.term < 1 ? obj('terminal') : exit();
      default: return exit();
    }
  }
  roundKey(o: Op): number {
    if (o.escRt >= 0) return 1e9 - o.escRt * 1000;
    return this.done(o) * 10000 - this.distToNext(o);
  }
  tieKey(i: number) { return Math.imul(((i + 1) * 2654435761) ^ this.seed ^ (this.round * 7919), 2246822519) >>> 0; }
  standings(): number[] {
    const keys = new Map(this.activeList().map((o) => [o.idx, this.roundKey(o)]));
    return [...keys.keys()].sort((p, q) => keys.get(q)! - keys.get(p)! || this.tieKey(p) - this.tieKey(q));
  }

  private endRound(reason: string) {
    const keep = this.rplan.keep;
    const st = this.standings();
    st.slice(keep).forEach((s, k) => {
      const o = this.ops[s];
      o.active = false; o.inMatch = false; o.elimRound = this.round; o.elimKey = 1e6 - k; o.state = EpState.Out;
      this.ev({ type: 'cut', slot: s, round: this.round });
    });
    const adv = st.slice(0, keep);
    for (const s of adv) { const o = this.ops[s]; o.stats.stagesCleared++; o.state = EpState.Escaped; }
    this.ev({ type: 'round_end', round: this.round, reason, survivors: adv });
    this.phase = EpPhase.Results;
    this.phaseT0 = this.t;
    if (this.round === 3 || adv.length <= 1) {
      this.winner = adv[0] ?? -1;
      if (this.winner >= 0) { this.ev({ type: 'winner', slot: this.winner, reason }); this.highlights.push({ t: this.t, label: 'Extracted', intensity: 1 }); }
    }
  }

  finalOrder(): number[] {
    return this.ops.map((o) => o.idx).sort((p, q) => {
      if (p === this.winner) return -1;
      if (q === this.winner) return 1;
      const A = this.ops[p], B = this.ops[q];
      const ra = A.inMatch ? 99 : A.elimRound, rb = B.inMatch ? 99 : B.elimRound;
      if (ra !== rb) return rb - ra;
      if (A.elimKey !== B.elimKey) return B.elimKey - A.elimKey;
      return this.tieKey(p) - this.tieKey(q);
    });
  }

  frame(): number[] {
    const f: number[] = [];
    const total = this.goalsTotal();
    const play = this.phase === EpPhase.Play || this.phase === EpPhase.Results;
    const st = play ? this.standings() : [];
    for (const o of this.ops) {
      const done = this.done(o);
      const dist = play && o.active ? this.distToNext(o) : 0;
      const prog = o.escRt >= 0 ? 1 : Math.min(0.999, (done + Math.max(0, 1 - Math.min(dist, 40) / 40)) / total);
      const flags = (o.key ? EpFlag.Keycard : 0) | (o.stunT > 0 && o.lockT <= 0 ? EpFlag.Zapped : 0) | (o.escRt >= 0 ? EpFlag.Escaped : 0) | (!o.inMatch ? EpFlag.Eliminated : 0)
        | (o.doors ? EpFlag.Switch : 0) | (this.rt < o.plateUntil ? EpFlag.Plate : 0);
      f.push(r2(o.x), 0, r2(o.z), r3(o.yaw), o.state, done, flags, o.escOrder, r3(prog), this.type === 'final' ? o.cells.size : o.key ? 1 : 0, o.term, r3(Math.min(1, o.hackT / EP_HACK_SEC)));
    }
    f.push(this.round, this.phase, r2(this.pt), this.escapedCount, this.rplan.keep, this.activeList().length, st[0] ?? -1, this.rplan.entrants);
    return f;
  }
}

export const r2 = (v: number) => Math.round(v * 100) / 100 || 0;
export const r3 = (v: number) => Math.round(v * 1000) / 1000 || 0;
export { EP_FRAME_STRIDE, EP_GLOBAL_FIELDS };
