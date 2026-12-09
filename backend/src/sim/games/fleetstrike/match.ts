/**
 * FLEET STRIKE: GameMatch implementation. Window 0 is a simultaneous private deploy window for every player; after
 * that the game is turn based (one window per turn for the acting player, who fires a salvo).
 * Public knowledge (every shot result on every grid, sunk ships) is shared by everyone; ship positions are private
 * to the owner (and their partner in 2v2) until a ship sinks or the match ends.
 */
import { fnv1a, mulberry32, type Rng } from '../../rng';
import { EventLog, FrameLog, isObj, r3, unknownKeys } from '../common';
import type { DecisionWindow, GameEvent, GameMatch, GameReplay, Participant } from '../types';
import { toFleetStrikeLoadout, toFleetStrikeStrategy } from './catalog';
import { autoPlacement, cellsOf, checkPlacement, fleetStrikeDecide, type FsTargetView } from './fleet';
import {
  FLEETSTRIKE_FRAME_STRIDE, FLEETSTRIKE_GLOBAL_FIELDS, FLEETSTRIKE_REPLAY_HZ, FLEETSTRIKE_RULES_VERSION, FS_FLIGHT_SEC, FS_FORMATIONS, FS_MAX_SALVO, FS_SHIPS,
  FleetStrikePhase, fsModeFor, type FleetStrikeAction, type FleetStrikeEvent, type FleetStrikeLoadout, type FleetStrikeStrategy, type FsFormation,
  type FsModeSpec, type FsPlacement, type FsShipId, type FsShot, type FsShotResult,
} from './types';

const FRAME_DT = 1 / FLEETSTRIKE_REPLAY_HZ;
const SETUP_SEC = 1.2, DEPLOY_SEC = 2.6, AIM_SEC = 0.35, SHOT_SEC = 0.95, SINK_SEC = 1.0, END_SEC = 3.6;

interface Ship { id: FsShipId; p: FsPlacement; cells: number[]; hit: boolean[]; sunk: boolean }

/** Validates the raw action shape (not legality vs state). */
export function parseFleetStrikeAction(raw: unknown): { ok: true; action: FleetStrikeAction } | { ok: false; error: string } {
  if (!isObj(raw)) return { ok: false, error: 'action must be a JSON object like {"type":"fire","shots":[{"target":1,"x":4,"y":5}]} or {"type":"deploy","formation":"spread"}' };
  const t = raw.type ?? (raw.shots !== undefined || raw.x !== undefined ? 'fire' : raw.fleet !== undefined || raw.formation !== undefined ? 'deploy' : undefined);
  if (t === 'deploy') {
    const uk = unknownKeys(raw, ['type', 'fleet', 'formation']);
    if (uk) return { ok: false, error: uk };
    if (raw.fleet !== undefined && raw.formation !== undefined) return { ok: false, error: 'send either "fleet" (explicit positions) or "formation" (automatic placement), not both' };
    if (raw.formation !== undefined && !FS_FORMATIONS.includes(raw.formation as FsFormation)) return { ok: false, error: `formation must be one of ${FS_FORMATIONS.join('|')}` };
    if (raw.fleet === undefined) return { ok: true, action: { type: 'deploy', ...(raw.formation ? { formation: raw.formation as FsFormation } : {}) } };
    if (!Array.isArray(raw.fleet)) return { ok: false, error: 'fleet must be an array of {ship, x, y, dir}' };
    const fleet: FsPlacement[] = [];
    for (const p of raw.fleet) {
      if (!isObj(p)) return { ok: false, error: 'each fleet entry must be {ship, x, y, dir}' };
      const e = unknownKeys(p, ['ship', 'x', 'y', 'dir']);
      if (e) return { ok: false, error: `fleet entry: ${e}` };
      if (typeof p.ship !== 'string' || !(p.ship in FS_SHIPS)) return { ok: false, error: `ship must be one of ${Object.keys(FS_SHIPS).join('|')}` };
      if (!Number.isInteger(p.x) || !Number.isInteger(p.y)) return { ok: false, error: 'x and y must be integers' };
      if (p.dir !== 'h' && p.dir !== 'v') return { ok: false, error: 'dir must be "h" (to the right) or "v" (downward)' };
      fleet.push({ ship: p.ship as FsShipId, x: p.x as number, y: p.y as number, dir: p.dir });
    }
    return { ok: true, action: { type: 'deploy', fleet } };
  }
  if (t !== 'fire') return { ok: false, error: 'type must be fire|deploy' };
  let list: unknown[];
  if (raw.shots !== undefined) {
    const uk = unknownKeys(raw, ['type', 'shots']);
    if (uk) return { ok: false, error: uk };
    if (!Array.isArray(raw.shots)) return { ok: false, error: 'shots must be an array of {target, x, y}' };
    list = raw.shots;
  } else {
    const uk = unknownKeys(raw, ['type', 'target', 'x', 'y']);
    if (uk) return { ok: false, error: uk };
    list = [{ target: raw.target, x: raw.x, y: raw.y }];
  }
  if (!list.length) return { ok: false, error: 'fire at least one shot' };
  const shots: FsShot[] = [];
  for (const s of list) {
    if (!isObj(s)) return { ok: false, error: 'each shot must be {target, x, y}' };
    const e = unknownKeys(s, ['target', 'x', 'y']);
    if (e) return { ok: false, error: `shot: ${e}` };
    if (!Number.isInteger(s.x) || !Number.isInteger(s.y)) return { ok: false, error: 'shot x and y must be integers' };
    if (s.target !== undefined && s.target !== null && !Number.isInteger(s.target)) return { ok: false, error: 'shot target must be a player slot (integer)' };
    shots.push({ target: s.target == null ? -1 : (s.target as number), x: s.x as number, y: s.y as number });
  }
  return { ok: true, action: { type: 'fire', shots } };
}

export function fsSeatOrder(teams: number[]): number[] {
  const ids = [...new Set(teams)];
  const by = ids.map((t) => teams.map((x, i) => (x === t ? i : -1)).filter((i) => i >= 0));
  if (by.every((g) => g.length === 1)) return teams.map((_, i) => i);
  const out: number[] = [];
  const max = Math.max(...by.map((g) => g.length));
  for (let k = 0; k < max; k++) for (const g of by) if (g[k] !== undefined) out.push(g[k]);
  return out;
}

export class FleetStrikeMatch implements GameMatch {
  readonly hz = FLEETSTRIKE_REPLAY_HZ;
  readonly stride = FLEETSTRIKE_FRAME_STRIDE;
  readonly spec: FsModeSpec;
  private n: number;
  private size: number;
  private teams: number[];
  private order: number[];
  private strat: FleetStrikeStrategy[];
  private loadouts: FleetStrikeLoadout[];
  private rng: Rng;
  private prng: Rng[];
  private drng: Rng[];
  private ships: Ship[][];
  private occ: Int16Array[];
  /** public knowledge per target grid: 0 unknown, 1 miss, 2 hit, 3 sunk */
  private known: Int8Array[];
  private out: boolean[];
  private elimOrder: number[] = [];
  private phase = FleetStrikePhase.Deploy;
  private seat = 0;
  private turn = 0;
  private t = 0;
  private win: DecisionWindow | null = null;
  private winIndex = 0;
  private pendingDeploy = new Map<number, FleetStrikeAction & { type: 'deploy' }>();
  private pending: (FleetStrikeAction & { type: 'fire' }) | null = null;
  private windows: GameReplay['windows'] = [];
  private ev = new EventLog<GameEvent>();
  private frames = new FrameLog();
  private highlights: GameReplay['highlights'] = [];
  private finished = false;
  private winnerTeam: number | null = null;
  private winnerSlot: number | null = null;
  private reason = 'fleet_destroyed';
  private place: number[];
  private stats: { shots: number; hits: number; sunk: number; lost: number; bestSalvo: number; custom: boolean }[];
  private log: { player: number; shots: { target: number; x: number; y: number; result: FsShotResult; ship?: FsShipId }[] }[] = [];
  private behind = new Map<number, number>();
  private replay: GameReplay | null = null;

  constructor(private cfg: { seed: number; modeId: string; venue?: string; participants: Participant[] }) {
    const ps = cfg.participants;
    this.n = ps.length;
    if (this.n < 2 || this.n > 6) throw new Error('fleetstrike requires 2..6 participants');
    this.spec = fsModeFor(cfg.modeId, this.n);
    this.size = this.spec.size;
    this.teams = ps.map((p, i) => (Number.isInteger(p.team) ? p.team : i));
    if (new Set(this.teams).size < 2) throw new Error('fleetstrike needs at least two teams');
    this.strat = ps.map((p) => toFleetStrikeStrategy(p.strategy));
    this.loadouts = ps.map((p) => toFleetStrikeLoadout(p.loadout));
    const seed = cfg.seed >>> 0;
    this.rng = mulberry32(seed ^ 0xf1ee7);
    this.prng = ps.map((_, i) => mulberry32((seed * 3266489917 + 0x3000 * (i + 1)) >>> 0));
    this.drng = ps.map((_, i) => mulberry32((seed * 668265263 + 0x4000 * (i + 1)) >>> 0));
    this.ships = ps.map(() => []);
    this.occ = ps.map(() => new Int16Array(this.size * this.size).fill(-1));
    this.known = ps.map(() => new Int8Array(this.size * this.size));
    this.out = ps.map(() => false);
    this.place = ps.map(() => 0);
    this.stats = ps.map(() => ({ shots: 0, hits: 0, sunk: 0, lost: 0, bestSalvo: 0, custom: false }));
    const base = fsSeatOrder(this.teams);
    const start = Math.floor(this.rng() * this.n);
    this.order = base.map((_, i) => base[(i + start) % this.n]);
    this.emit({ t: 0, type: 'setup', size: this.size, fleet: this.spec.fleet, order: this.order });
    this.span(SETUP_SEC);
  }

  get done() { return this.finished; }
  get time() { return r3(this.t); }
  get window() { return this.win; }
  actingSlots(): number[] {
    if (!this.win) return [];
    return this.phase === FleetStrikePhase.Deploy ? this.cfg.participants.map((_, i) => i) : [this.actor];
  }
  get seatList(): number[] { return this.order.slice(); }
  private get actor() { return this.order[this.seat]; }
  private name(s: number) { return this.cfg.participants[s].name; }

  /**
   * Live viewers joining mid match: grid size, fleet spec and the PUBLIC shot history (every shot result; a sunk ship
   * carries only its own cells). Never ship positions: the final reveal is only ever sent as a timed event.
   */
  liveExtra(): Record<string, unknown> {
    return {
      seats: this.order.slice(),
      grid: { size: this.size, fleet: this.spec.fleet.slice() },
      shotLog: this.ev.all.filter((e) => e.type === 'shot' || e.type === 'eliminated').map((e) => ({ ...e })),
    };
  }

  // ------------------------------------------------------------------ timeline
  private emit(e: FleetStrikeEvent) { this.ev.push(e as unknown as GameEvent); }
  private cellsLeft(s: number) { let n = 0; for (const sh of this.ships[s]) for (const h of sh.hit) if (!h) n++; return n; }
  private afloat(s: number) { return this.ships[s].filter((x) => !x.sunk).length; }
  private salvo(s: number) { return Math.min(FS_MAX_SALVO, this.afloat(s)); }
  private writeFrame(): number[] {
    const S = FLEETSTRIKE_FRAME_STRIDE;
    const f: number[] = new Array(this.n * S + FLEETSTRIKE_GLOBAL_FIELDS);
    const deployed = this.phase !== FleetStrikePhase.Deploy;
    for (let s = 0; s < this.n; s++) {
      const o = s * S;
      f[o] = !this.finished && this.phase === FleetStrikePhase.Battle && this.actor === s ? 1 : 0;
      f[o + 1] = deployed ? this.afloat(s) : this.spec.fleet.length;
      f[o + 2] = deployed ? this.cellsLeft(s) : this.spec.fleet.reduce((a, id) => a + FS_SHIPS[id].length, 0);
      f[o + 3] = this.stats[s].shots;
      f[o + 4] = this.stats[s].hits;
      f[o + 5] = this.place[s];
      f[o + 6] = this.out[s] ? 1 : 0;
      f[o + 7] = deployed ? this.salvo(s) : FS_MAX_SALVO;
    }
    const g = this.n * S;
    f[g] = this.phase; f[g + 1] = this.turn; f[g + 2] = this.size; f[g + 3] = deployed ? 1 : 0;
    return f;
  }
  private span(sec: number) {
    const t0 = this.t, t1 = t0 + sec;
    let k = Math.ceil(t0 * FLEETSTRIKE_REPLAY_HZ - 1e-6);
    if (this.frames.all.length === 0) k = 0;
    const f = this.writeFrame();
    for (; k * FRAME_DT < t1 - 1e-6; k++) this.frames.push(f.slice());
    this.t = t1;
  }

  // ------------------------------------------------------------------ windows
  advance(): void {
    if (this.win || this.finished) return;
    this.win = { index: this.winIndex, gameTime: r3(this.t) };
    this.pending = null;
    this.emit({ t: r3(this.t), type: 'window', index: this.winIndex, player: this.phase === FleetStrikePhase.Deploy ? null : this.actor, phase: this.phase === FleetStrikePhase.Deploy ? 'deploy' : 'battle' });
  }

  private enemiesOf(slot: number) { return this.order.filter((s) => this.teams[s] !== this.teams[slot] && !this.out[s]); }

  private shipView(sh: Ship) {
    const xy = (c: number) => [c % this.size, Math.floor(c / this.size)] as [number, number];
    return { ship: sh.id, length: sh.cells.length, x: sh.p.x, y: sh.p.y, dir: sh.p.dir, cells: sh.cells.map(xy), hits: sh.cells.filter((_, k) => sh.hit[k]).map(xy), sunk: sh.sunk };
  }
  private ownRows(s: number): string[] {
    const out: string[] = [];
    for (let y = 0; y < this.size; y++) {
      let r = '';
      for (let x = 0; x < this.size; x++) {
        const c = y * this.size + x, si = this.occ[s][c], k = this.known[s][c];
        r += si >= 0 ? (k >= 2 ? 'X' : 'S') : k === 1 ? 'o' : '.';
      }
      out.push(r);
    }
    return out;
  }
  private targetRows(s: number): string[] {
    const out: string[] = [];
    for (let y = 0; y < this.size; y++) {
      let r = '';
      for (let x = 0; x < this.size; x++) { const k = this.known[s][y * this.size + x]; r += k === 0 ? '?' : k === 1 ? 'o' : k === 2 ? 'X' : '#'; }
      out.push(r);
    }
    return out;
  }

  observe(slot: number): Record<string, unknown> {
    if (slot < 0 || slot >= this.n) return { error: 'unknown slot' };
    const deployed = this.phase !== FleetStrikePhase.Deploy;
    const myTeam = this.teams[slot];
    const xy = (c: number) => [c % this.size, Math.floor(c / this.size)] as [number, number];
    return {
      game: 'fleetstrike', mode: this.cfg.modeId, t: r3(this.t), window: this.win?.index ?? null, turn: this.turn, max_turns: this.spec.maxTurns,
      phase: this.finished ? 'ended' : deployed ? 'battle' : 'deploy',
      your_turn: !this.finished && !!this.win && (this.phase === FleetStrikePhase.Deploy || this.actor === slot) && !this.out[slot],
      grid: { size: this.size, coords: `x = column 0..${this.size - 1} (left to right), y = row 0..${this.size - 1} (top to bottom)` },
      fleet_spec: this.spec.fleet.map((id) => ({ ship: id, length: FS_SHIPS[id].length })),
      you: {
        slot, team: myTeam, eliminated: this.out[slot], salvo: deployed ? this.salvo(slot) : FS_MAX_SALVO, ships_afloat: deployed ? this.afloat(slot) : this.spec.fleet.length,
        formation: this.loadouts[slot].formation,
        fleet: deployed ? this.ships[slot].map((sh) => this.shipView(sh)) : null,
        board_rows: deployed ? this.ownRows(slot) : null,
      },
      partners: this.order.filter((s) => s !== slot && this.teams[s] === myTeam).map((s) => ({
        slot: s, name: this.name(s), eliminated: this.out[s], fleet: deployed ? this.ships[s].map((sh) => this.shipView(sh)) : null,
      })),
      players: this.order.map((s, k) => ({
        slot: s, seat: k, name: this.name(s), team: this.teams[s], is_you: s === slot, is_partner: s !== slot && this.teams[s] === myTeam,
        eliminated: this.out[s], ships_afloat: deployed ? this.afloat(s) : this.spec.fleet.length, cells_left: deployed ? this.cellsLeft(s) : null,
      })),
      targets: this.order.filter((s) => this.teams[s] !== myTeam).map((s) => ({
        slot: s, name: this.name(s), team: this.teams[s], eliminated: this.out[s],
        ships_left: this.ships[s].filter((x) => !x.sunk).map((x) => x.id),
        ships_sunk: this.ships[s].filter((x) => x.sunk).map((x) => ({ ship: x.id, cells: x.cells.map(xy) })),
        board_rows: this.targetRows(s),
        open_hits: Array.from(this.known[s]).map((k, c) => (k === 2 ? c : -1)).filter((c) => c >= 0).map(xy),
      })),
      acting_player: this.finished || !deployed ? null : this.actor,
      recent: this.log.slice(-4),
    };
  }

  legalActions(slot: number): Record<string, unknown> {
    if (this.finished || !this.win || this.out[slot]) return { your_turn: false, actions: [], note: 'wait for your turn' };
    if (this.phase === FleetStrikePhase.Deploy) {
      const fleet = this.spec.fleet.map((ship, i) => ({ ship, x: 0, y: i * 2, dir: 'h' as const }));
      return {
        your_turn: true, phase: 'deploy', actions: ['deploy'], fleet_spec: this.spec.fleet.map((id) => ({ ship: id, length: FS_SHIPS[id].length })),
        grid_size: this.size, formations: FS_FORMATIONS, example: { type: 'deploy', formation: 'spread' }, example_custom: { type: 'deploy', fleet },
      };
    }
    if (slot !== this.actor) return { your_turn: false, actions: [], note: 'wait for your turn' };
    const views = this.views(slot);
    const ex = fleetStrikeDecide('density', views, this.salvo(slot), this.size, mulberry32(this.turn * 7919 + slot));
    return {
      your_turn: true, phase: 'battle', actions: ['fire'], salvo: this.salvo(slot),
      targets: views.map((v) => ({ slot: v.slot, unknown_cells: Array.from(v.grid).filter((g) => g === 0).length, ships_left: v.remaining })),
      example: { type: 'fire', shots: ex },
    };
  }

  private views(slot: number): FsTargetView[] {
    return this.enemiesOf(slot).map((s) => ({ slot: s, grid: this.known[s], remaining: this.ships[s].filter((x) => !x.sunk).map((x) => x.id), cellsLeft: this.cellsLeft(s) }));
  }

  private checkFire(slot: number, a: FleetStrikeAction & { type: 'fire' }): string | null {
    const sv = this.salvo(slot);
    if (a.shots.length > sv) return `your salvo is ${sv} shot${sv === 1 ? '' : 's'} this turn (one per ship afloat, max ${FS_MAX_SALVO})`;
    const enemies = this.enemiesOf(slot);
    const seen = new Set<string>();
    for (const s of a.shots) {
      const target = s.target < 0 ? (enemies.length === 1 ? enemies[0] : -1) : s.target;
      if (target < 0) return 'several rivals are afloat: every shot needs "target" (a player slot)';
      if (!enemies.includes(target)) return `slot ${target} is not a rival fleet still afloat (targets: ${enemies.join(', ')})`;
      if (s.x < 0 || s.y < 0 || s.x >= this.size || s.y >= this.size) return `shot x=${s.x}, y=${s.y} is off the ${this.size}x${this.size} grid`;
      if (this.known[target][s.y * this.size + s.x] !== 0) return `cell x=${s.x}, y=${s.y} on slot ${target} has already been fired at`;
      const k = `${target}:${s.x}:${s.y}`;
      if (seen.has(k)) return `duplicate shot at x=${s.x}, y=${s.y}`;
      seen.add(k);
    }
    return null;
  }

  submit(slot: number, raw: unknown): { ok: true } | { ok: false; error: string } {
    if (!this.win) return { ok: false, error: 'no decision window is open' };
    if (slot < 0 || slot >= this.n) return { ok: false, error: 'unknown slot' };
    const v = parseFleetStrikeAction(raw);
    if (!v.ok) return v;
    if (this.phase === FleetStrikePhase.Deploy) {
      if (v.action.type !== 'deploy') return { ok: false, error: 'the match starts with the deploy window: send {"type":"deploy","formation":"spread"} or {"type":"deploy","fleet":[...]}' };
      if (v.action.fleet) { const e = checkPlacement(v.action.fleet, this.spec.fleet, this.size); if (e) return { ok: false, error: e }; }
      this.pendingDeploy.set(slot, v.action);
      return { ok: true };
    }
    if (slot !== this.actor) return { ok: false, error: `it is not your turn (acting player is slot ${this.actor})` };
    if (v.action.type !== 'fire') return { ok: false, error: 'the fleets are deployed: send {"type":"fire","shots":[{"target":1,"x":4,"y":5}]}' };
    const err = this.checkFire(slot, v.action);
    if (err) return { ok: false, error: err };
    const enemies = this.enemiesOf(slot);
    this.pending = { type: 'fire', shots: v.action.shots.map((s) => ({ target: s.target < 0 ? enemies[0] : s.target, x: s.x, y: s.y })) };
    return { ok: true };
  }

  closeWindow(): void {
    if (!this.win) return;
    if (this.phase === FleetStrikePhase.Deploy) return this.closeDeploy();
    const slot = this.actor;
    let auto: FleetStrikeAction & { type: 'fire' } = { type: 'fire', shots: fleetStrikeDecide(this.strat[slot].preset, this.views(slot), this.salvo(slot), this.size, this.drng[slot]) };
    if (!auto.shots.length || this.checkFire(slot, auto)) {
      const e = this.enemiesOf(slot)[0];
      const c = Array.from(this.known[e]).findIndex((k) => k === 0);
      auto = { type: 'fire', shots: [{ target: e, x: c % this.size, y: Math.floor(c / this.size) }] };
    }
    const sub = this.pending;
    const act = sub ?? auto;
    this.windows.push({ index: this.win.index, t: this.win.gameTime, actions: { [slot]: act }, fallback: sub ? [] : [slot] });
    this.win = null;
    this.winIndex++;
    this.pending = null;
    this.fire(slot, act.shots);
  }

  private closeDeploy() {
    const actions: Record<number, unknown> = {};
    const fallback: number[] = [];
    for (let s = 0; s < this.n; s++) {
      const sub = this.pendingDeploy.get(s);
      // placement rng is consumed for every slot (submissions never shift streams)
      const formation: FsFormation = sub?.formation ?? this.loadouts[s].formation;
      const auto = autoPlacement(formation, this.spec.fleet, this.size, this.prng[s]);
      const fleet = sub?.fleet ?? auto;
      if (!sub) fallback.push(s);
      this.stats[s].custom = !!sub?.fleet;
      actions[s] = { type: 'deploy', fleet };
      this.ships[s] = this.spec.fleet.map((id) => {
        const p = fleet.find((x) => x.ship === id)!;
        const cells = cellsOf(p, this.size);
        return { id, p: { ...p }, cells, hit: cells.map(() => false), sunk: false };
      });
      this.ships[s].forEach((sh, i) => sh.cells.forEach((c) => (this.occ[s][c] = i)));
      this.emit({ t: r3(this.t), type: 'deploy', player: s, ships: this.ships[s].length, custom: !!sub?.fleet });
    }
    this.windows.push({ index: this.win!.index, t: this.win!.gameTime, actions, fallback });
    this.win = null;
    this.winIndex++;
    this.pendingDeploy.clear();
    this.span(DEPLOY_SEC);
    this.phase = FleetStrikePhase.Battle;
    this.seat = 0;
    this.beginTurn();
  }

  private beginTurn() {
    for (let k = 0; k < this.n && this.out[this.actor]; k++) this.seat = (this.seat + 1) % this.n;
    this.turn++;
    this.emit({ t: r3(this.t), type: 'turn', player: this.actor, turn: this.turn, salvo: this.salvo(this.actor) });
  }

  private fire(slot: number, shots: FsShot[]) {
    this.emit({ t: r3(this.t), type: 'salvo', player: slot, shots: shots.length });
    this.span(AIM_SEC);
    const entry: (typeof this.log)[number] = { player: slot, shots: [] };
    let salvoHits = 0;
    shots.forEach((s, k) => {
      if (this.out[s.target]) return; // fleet already gone (sunk earlier in this salvo)
      const c = s.y * this.size + s.x;
      const si = this.occ[s.target][c];
      const sh = si >= 0 ? this.ships[s.target][si] : null;
      // result first (the event is the launch), state changes land after the flight
      const sinks = !!sh && sh.cells.every((x, j) => x === c || sh.hit[j]);
      const result: FsShotResult = !sh ? 'miss' : sinks ? 'sunk' : 'hit';
      const xy = (x: number) => [x % this.size, Math.floor(x / this.size)] as [number, number];
      const extra = sinks && sh ? { ship: sh.id, cells: sh.cells.map(xy) } : {};
      this.emit({ t: r3(this.t), type: 'shot', player: slot, target: s.target, x: s.x, y: s.y, result, ...extra, k });
      entry.shots.push({ target: s.target, x: s.x, y: s.y, result, ...(sinks && sh ? { ship: sh.id } : {}) });
      this.span(FS_FLIGHT_SEC);
      this.stats[slot].shots++;
      if (!sh) this.known[s.target][c] = 1;
      else {
        sh.hit[sh.cells.indexOf(c)] = true;
        this.known[s.target][c] = 2;
        this.stats[slot].hits++;
        salvoHits++;
        if (sinks) {
          sh.sunk = true;
          sh.cells.forEach((x) => (this.known[s.target][x] = 3));
          this.stats[slot].sunk++;
          this.stats[s.target].lost++;
          this.highlights.push({ t: r3(this.t), label: `${this.name(slot)} sinks the ${FS_SHIPS[sh.id].label} of ${this.name(s.target)}`, intensity: sh.id === 'titan' ? 0.8 : 0.7 });
        }
      }
      this.span(SHOT_SEC - FS_FLIGHT_SEC + (result === 'sunk' ? SINK_SEC : 0));
      if (result === 'sunk' && this.afloat(s.target) === 0) {
        this.out[s.target] = true;
        this.elimOrder.push(s.target);
        this.emit({ t: r3(this.t), type: 'eliminated', player: s.target, by: slot });
        this.highlights.push({ t: r3(this.t), label: `${this.name(s.target)}'s fleet is destroyed`, intensity: 0.9 });
      }
    });
    this.stats[slot].bestSalvo = Math.max(this.stats[slot].bestSalvo, salvoHits);
    if (salvoHits >= 3) this.highlights.push({ t: r3(this.t), label: `${this.name(slot)} lands a full salvo`, intensity: 0.65 });
    this.log.push(entry);
    this.trackComeback();
    const alive = [...new Set(this.order.filter((s) => !this.out[s]).map((s) => this.teams[s]))];
    if (alive.length <= 1) return this.endMatch(alive[0] ?? null, 'fleet_destroyed');
    if (this.turn >= this.spec.maxTurns) return this.endMatch(null, 'turn_limit');
    this.seat = (this.seat + 1) % this.n;
    this.beginTurn();
  }

  private teamCells(t: number) { return this.order.filter((s) => this.teams[s] === t).reduce((a, s) => a + this.cellsLeft(s), 0); }
  private trackComeback() {
    const ts = [...new Set(this.teams)];
    for (const t of ts) {
      const gap = Math.max(...ts.filter((o) => o !== t).map((o) => this.teamCells(o))) - this.teamCells(t);
      if (gap > (this.behind.get(t) ?? 0)) this.behind.set(t, gap);
    }
  }

  private endMatch(winnerTeam: number | null, reason: string) {
    this.reason = reason;
    const teamIds = [...new Set(this.teams)];
    if (winnerTeam === null) {
      const best = Math.max(...teamIds.map((t) => this.teamCells(t)));
      const top = teamIds.filter((t) => this.teamCells(t) === best);
      winnerTeam = top.length === 1 ? top[0] : null;
    }
    this.winnerTeam = winnerTeam;
    this.winnerSlot = winnerTeam === null ? null : this.order.find((s) => this.teams[s] === winnerTeam && !this.out[s]) ?? this.order.find((s) => this.teams[s] === winnerTeam)!;
    // placements: winner first, then by how late the team was knocked out, then ship cells left
    const lastOut = (t: number) => { const idx = this.elimOrder.map((s, i) => (this.teams[s] === t && this.order.filter((o) => this.teams[o] === t).every((o) => this.out[o]) ? i : -1)); const m = Math.max(...idx); return m < 0 ? 1e6 : m; };
    const score = (t: number) => (t === winnerTeam ? 1e12 : lastOut(t) * 1000 + this.teamCells(t));
    const tp: Record<number, number> = {};
    for (const t of teamIds) tp[t] = 1 + teamIds.filter((o) => score(o) > score(t)).length;
    this.place = this.teams.map((t) => tp[t]);
    if (this.winnerSlot !== null) {
      this.emit({ t: r3(this.t), type: 'win', player: this.winnerSlot, team: winnerTeam!, reason });
      const cb = (this.behind.get(winnerTeam!) ?? 0) >= 4;
      this.highlights.push({ t: r3(this.t), label: cb ? `Comeback! ${this.name(this.winnerSlot)} wins from behind` : `${this.name(this.winnerSlot)} rules the waves`, intensity: 1 });
    } else this.highlights.push({ t: r3(this.t), label: 'Fleets level at the turn limit', intensity: 0.8 });
    const xy = (c: number) => [c % this.size, Math.floor(c / this.size)] as [number, number];
    this.emit({ t: r3(this.t), type: 'reveal', fleets: this.cfg.participants.map((_, s) => ({ player: s, ships: this.ships[s].map((sh) => ({ ship: sh.id, cells: sh.cells.map(xy), sunk: sh.sunk })) })) });
    this.emit({ t: r3(this.t), type: 'end', reason, winner: this.winnerSlot });
    this.finished = true;
    this.phase = FleetStrikePhase.Ended;
    this.span(END_SEC);
  }

  frame(): number[] { const a = this.frames.all; return a.length ? a[a.length - 1].slice() : []; }
  drainFrames(): number[][] { return this.frames.drain(); }
  drainEvents(): GameEvent[] { return this.ev.drain(); }

  finish(): GameReplay {
    if (this.replay) return this.replay;
    let guard = 0;
    while (!this.finished && guard++ < 5000) { this.advance(); if (this.win) this.closeWindow(); }
    const teamIds = [...new Set(this.teams)].sort((a, b) => a - b);
    const teamScores = teamIds.map((t) => this.teamCells(t));
    const stats = this.cfg.participants.map((_, i) => ({
      shipsLeft: this.afloat(i), cellsLeft: this.cellsLeft(i), shots: this.stats[i].shots, hits: this.stats[i].hits,
      accuracy: this.stats[i].shots ? Math.round((this.stats[i].hits / this.stats[i].shots) * 1000) / 1000 : 0,
      shipsSunk: this.stats[i].sunk, shipsLost: this.stats[i].lost, bestSalvo: this.stats[i].bestSalvo, customDeploy: this.stats[i].custom,
      fallbackWindows: this.windows.filter((w) => w.fallback.includes(i)).length,
    }));
    const stateStr = [r3(this.t), this.reason, this.winnerSlot, this.turn, this.known.map((k) => Array.from(k).join('')).join('/'), this.ships.map((ss) => ss.map((s) => s.cells.join('.')).join(',')).join('/'), this.ev.all.length, this.frames.all.length].join('|');
    this.replay = {
      game: 'fleetstrike', rulesVersion: FLEETSTRIKE_RULES_VERSION, modeId: this.cfg.modeId, venue: this.cfg.venue, seed: this.cfg.seed >>> 0,
      participants: this.cfg.participants.map((p, i) => ({ id: p.id, name: p.name, ownerName: p.ownerName, team: this.teams[i], kind: p.kind, loadout: this.loadouts[i] })),
      hz: FLEETSTRIKE_REPLAY_HZ, stride: FLEETSTRIKE_FRAME_STRIDE, frames: this.frames.all, events: this.ev.all,
      highlights: this.highlights.slice().sort((a, b) => a.t - b.t), windows: this.windows,
      result: { winnerTeam: this.winnerTeam, reason: this.reason, placements: this.place, teamScores, duration: r3(this.t), stats, checksum: fnv1a(stateStr) },
    };
    const extra = this.replay as unknown as Record<string, unknown>;
    extra.seats = this.order;
    extra.grid = { size: this.size, fleet: this.spec.fleet };
    extra.turns = this.turn;
    return this.replay;
  }
}
