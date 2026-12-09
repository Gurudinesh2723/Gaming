/** CORE RUN: GameMatch implementation. One decision window per roll of the acting agent; 10 Hz timeline. */
import { fnv1a, mulberry32 } from '../../rng';
import { EventLog, FrameLog, isObj, r3, unknownKeys } from '../common';
import type { DecisionWindow, GameEvent, GameMatch, GameReplay, Participant } from '../types';
import { coreRunBoard, coreRunMoves, coreRunPushPath, type CoreRunBoard } from './board';
import { coreRunDecide, coreRunLanding, toCoreRunLoadout, toCoreRunStrategy, type CoreRunDecideCtx } from './catalog';
import {
  CORERUN_ARENAS, CORERUN_BUMP, CORERUN_FRAME_STRIDE, CORERUN_HEADER, CORERUN_MAX_EXTRA_ROLLS, CORERUN_REPLAY_HZ, CORERUN_ROUNDS,
  CORERUN_RULES_VERSION, CoreRunPhase, type CoreRunArena, type CoreRunEvent, type CoreRunOutcome, type CoreRunStrategy,
} from './types';

const FRAME_DT = 1 / CORERUN_REPLAY_HZ;
const INTRO_SEC = 1.8, ROLL_SEC = 1.1, HOP_SEC = 0.22, PUSH_SEC = 0.16, LAND_SEC = 0.4, JUMP_SEC = 0.7, SKIP_SEC = 0.9, ROUND_SEC = 0.8, END_SEC = 4;

export function coreRunArenaFor(venue: string | undefined, seed: number): CoreRunArena {
  return CORERUN_ARENAS.includes(venue as CoreRunArena) ? (venue as CoreRunArena) : CORERUN_ARENAS[(seed >>> 0) % CORERUN_ARENAS.length];
}

interface Option { to: number; path: number[]; outcome: CoreRunOutcome }

/** Validates the raw action shape against the open options. */
export function parseCoreRunAction(raw: unknown, options: { to: number }[]): { ok: true; tile: number } | { ok: false; error: string } {
  let v: unknown = raw;
  if (isObj(raw)) {
    const uk = unknownKeys(raw, ['tile']);
    if (uk) return { ok: false, error: uk };
    v = raw.tile;
  }
  const tile = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof tile !== 'number' || !Number.isInteger(tile)) return { ok: false, error: 'action must be {"tile": <tile id>}, e.g. {"tile": 12}; pick one from legal_actions.options' };
  if (!options.some((o) => o.to === tile)) return { ok: false, error: `tile ${tile} is not reachable with this roll; reachable: ${options.map((o) => o.to).join(', ')}` };
  return { ok: true, tile };
}

export class CoreRunMatch implements GameMatch {
  readonly hz = CORERUN_REPLAY_HZ;
  readonly stride = CORERUN_FRAME_STRIDE;
  readonly arena: CoreRunArena;
  readonly board: CoreRunBoard;
  private n: number;
  private teams: number[];
  private strat: CoreRunStrategy[];
  private seed: number;
  private rng: () => number;
  private order: number[];
  private pos: number[];
  private skip: boolean[];
  private pips: number[];
  private place: number[];
  private round = 1;
  private turnIdx = 0;
  private turnNo = 0;
  private actor = -1;
  private d1 = 0;
  private d2 = 0;
  private steps = 0;
  private extra = 0;
  private options: Option[] = [];
  private t = 0;
  private win: DecisionWindow | null = null;
  private winIndex = 0;
  private pending: number | null = null;
  private windows: GameReplay['windows'] = [];
  private ev = new EventLog<GameEvent>();
  private frames = new FrameLog();
  private highlights: GameReplay['highlights'] = [];
  private finished = false;
  private winner: number | null = null;
  private reason = 'flag';
  private stats: { rolled: number; tiles: number; bumps: number; bumped: number; boosts: number; traps: number; portals: number; swaps: number }[];
  private replay: GameReplay | null = null;

  constructor(private cfg: { seed: number; modeId: string; venue?: string; participants: Participant[] }) {
    const ps = cfg.participants;
    this.n = ps.length;
    if (this.n < 2 || this.n > 8) throw new Error('corerun requires 2..8 participants');
    this.seed = cfg.seed >>> 0;
    this.rng = mulberry32((this.seed * 2246822519 + 0x9e3779b9) >>> 0);
    this.arena = coreRunArenaFor(cfg.venue, this.seed);
    this.board = coreRunBoard(this.arena, this.n);
    this.teams = ps.map((p, i) => (Number.isInteger(p.team) ? p.team : i));
    this.strat = ps.map((p) => toCoreRunStrategy(p.strategy));
    this.pos = ps.map((_, i) => this.board.houses[i]);
    this.skip = ps.map(() => false);
    this.pips = ps.map(() => 0);
    this.place = ps.map(() => 0);
    this.stats = ps.map(() => ({ rolled: 0, tiles: 0, bumps: 0, bumped: 0, boosts: 0, traps: 0, portals: 0, swaps: 0 }));
    const start = Math.floor(this.rng() * this.n);
    this.order = ps.map((_, i) => (start + i) % this.n);
    this.emit({ t: 0, type: 'start', arena: this.arena, players: this.n, distance: this.dist(this.pos[0]), rounds: CORERUN_ROUNDS });
    this.span(INTRO_SEC, CoreRunPhase.Intro);
    this.emit({ t: r3(this.t), type: 'round', round: 1 });
    this.beginTurn();
  }

  get done() { return this.finished; }
  get time() { return r3(this.t); }
  get window() { return this.win; }
  actingSlots(): number[] { return this.win ? [this.actor] : []; }
  get seatList(): number[] { return this.cfg.participants.map((_, i) => i); }
  private dist(tile: number) { return this.board.dist[tile][this.board.core]; }
  private name(slot: number) { return this.cfg.participants[slot].name; }

  // ------------------------------------------------------------------ timeline
  private emit(e: CoreRunEvent) { this.ev.push(e as unknown as GameEvent); }
  private writeFrame(phase: CoreRunPhase): number[] {
    const f: number[] = new Array(this.n * CORERUN_FRAME_STRIDE + CORERUN_HEADER);
    for (let s = 0; s < this.n; s++) {
      const o = s * CORERUN_FRAME_STRIDE;
      f[o] = this.pos[s];
      f[o + 1] = this.dist(this.pos[s]);
      f[o + 2] = !this.finished && this.actor === s ? 1 : 0;
      f[o + 3] = this.place[s];
      f[o + 4] = this.skip[s] ? 1 : 0;
      f[o + 5] = this.pips[s];
    }
    const h = this.n * CORERUN_FRAME_STRIDE;
    f[h] = CORERUN_ARENAS.indexOf(this.arena); f[h + 1] = this.round; f[h + 2] = this.turnNo; f[h + 3] = this.d1; f[h + 4] = this.d2;
    f[h + 5] = phase; f[h + 6] = this.actor; f[h + 7] = this.steps;
    return f;
  }
  private span(sec: number, phase: CoreRunPhase) {
    const t0 = this.t, t1 = t0 + sec;
    let k = Math.ceil(t0 * CORERUN_REPLAY_HZ - 1e-6);
    if (this.frames.all.length === 0) k = 0;
    const f = this.writeFrame(phase);
    for (; k * FRAME_DT < t1 - 1e-6; k++) this.frames.push(f.slice());
    this.t = t1;
  }

  // ------------------------------------------------------------------ turn flow
  private beginTurn() {
    // walk forward past trapped agents until someone rolls (or the race ends)
    for (;;) {
      if (this.finished) return;
      const slot = this.order[this.turnIdx];
      this.actor = slot;
      this.turnNo++;
      this.extra = 0;
      this.d1 = this.d2 = this.steps = 0;
      this.emit({ t: r3(this.t), type: 'turn', player: slot, round: this.round, turn: this.turnNo });
      if (this.skip[slot]) {
        this.skip[slot] = false;
        this.emit({ t: r3(this.t), type: 'skip', player: slot });
        this.span(SKIP_SEC, CoreRunPhase.Move);
        if (!this.nextSlot()) return;
        continue;
      }
      this.roll(false);
      return;
    }
  }
  /** advance turnIdx (and round); false when the race is over */
  private nextSlot(): boolean {
    this.turnIdx++;
    if (this.turnIdx >= this.n) {
      this.turnIdx = 0;
      if (this.round >= CORERUN_ROUNDS) { this.endClosest(); return false; }
      this.round++;
      this.emit({ t: r3(this.t), type: 'round', round: this.round });
      this.actor = -1;
      this.span(ROUND_SEC, CoreRunPhase.Intro);
    }
    return true;
  }
  private roll(extra: boolean) {
    const slot = this.actor;
    this.d1 = 1 + Math.floor(this.rng() * 6);
    this.d2 = 1 + Math.floor(this.rng() * 6);
    this.steps = this.d1 + this.d2;
    this.pips[slot] += this.steps;
    this.stats[slot].rolled += this.steps;
    this.emit({ t: r3(this.t), type: 'roll', player: slot, d1: this.d1, d2: this.d2, steps: this.steps, extra });
    this.span(ROLL_SEC, CoreRunPhase.Roll);
    this.options = coreRunMoves(this.board, this.pos[slot], this.steps).map((m) => ({ ...m, outcome: this.outcomeOf(slot, m.to) }));
  }
  private outcomeOf(slot: number, to: number): CoreRunOutcome {
    if (to === this.board.core) return 'flag';
    if (this.pos.some((p, i) => i !== slot && p === to)) return 'bump';
    return this.board.nodes[to].special ?? 'move';
  }
  private ctx(slot: number): CoreRunDecideCtx {
    const rest = this.order.slice(this.turnIdx + 1);
    const pending = this.round < CORERUN_ROUNDS ? this.order.filter((s) => s !== slot) : rest;
    return { board: this.board, me: slot, pos: this.pos.slice(), round: this.round, pending };
  }

  advance(): void {
    if (this.win || this.finished) return;
    this.win = { index: this.winIndex, gameTime: r3(this.t) };
    this.pending = null;
    this.emit({ t: r3(this.t), type: 'window', index: this.winIndex, player: this.actor });
  }

  observe(slot: number): Record<string, unknown> {
    if (!Number.isInteger(slot) || slot < 0 || slot >= this.n) return { error: 'unknown slot' };
    const b = this.board, mine = !this.finished && this.actor === slot && this.win !== null;
    const turnsLeft = (s: number) => { const k = this.order.indexOf(s); const thisRound = k > this.turnIdx || (k === this.turnIdx && this.actor !== s) ? 1 : 0; return Math.max(0, CORERUN_ROUNDS - this.round) + thisRound; };
    return {
      game: 'corerun', mode: this.cfg.modeId, arena: this.arena, t: r3(this.t), window: this.win?.index ?? null,
      round: this.round, rounds: CORERUN_ROUNDS, turn: this.turnNo, your_turn: mine, acting_player: this.finished ? null : this.actor,
      roll: this.actor === slot && this.steps ? { d1: this.d1, d2: this.d2, steps: this.steps } : null,
      flag_tile: b.core,
      you: { slot, team: this.teams[slot], tile: this.pos[slot], distance_to_flag: this.dist(this.pos[slot]), house: b.houses[slot], skip_next_turn: this.skip[slot] },
      players: this.cfg.participants.map((p, i) => ({ slot: i, name: p.name, tile: this.pos[i], distance_to_flag: this.dist(this.pos[i]), skip_next_turn: this.skip[i], turns_left: turnsLeft(i), is_you: i === slot })),
      options: mine ? this.options.map((o) => this.optionView(slot, o)) : [],
      board: {
        tiles: b.nodes.map((nd) => ({ id: nd.id, type: nd.type, special: nd.special ?? null, portal_to: nd.pair ?? null, owner: nd.owner ?? null, neighbors: nd.adj, distance_to_flag: b.dist[nd.id][b.core] })),
      },
    };
  }
  private optionView(slot: number, o: Option) {
    const land = coreRunLanding(this.ctx(slot), o.to);
    return { tile: o.to, outcome: o.outcome, distance_after: this.dist(land), lands_on: land, path: o.path };
  }

  legalActions(slot: number): Record<string, unknown> {
    if (this.finished || slot !== this.actor || !this.win) return { your_turn: false, options: [], note: 'wait for your turn' };
    const opts = this.options.map((o) => this.optionView(slot, o));
    return { your_turn: true, roll: { d1: this.d1, d2: this.d2, steps: this.steps }, count: opts.length, options: opts, format: '{"tile": <tile id>}', example: { tile: opts[0].tile } };
  }

  submit(slot: number, raw: unknown): { ok: true } | { ok: false; error: string } {
    if (!this.win) return { ok: false, error: 'no decision window is open' };
    if (!Number.isInteger(slot) || slot < 0 || slot >= this.n) return { ok: false, error: 'unknown slot' };
    if (slot !== this.actor) return { ok: false, error: `it is not your turn (acting player is slot ${this.actor})` };
    const v = parseCoreRunAction(raw, this.options);
    if (!v.ok) return v;
    this.pending = v.tile;
    return { ok: true };
  }

  private builtin(slot: number): number {
    const rng = mulberry32((this.seed * 2654435761 + (this.winIndex + 1) * 2246822519 + slot * 3266489917) >>> 0);
    return coreRunDecide(this.strat[slot].preset, this.ctx(slot), this.options, rng);
  }

  closeWindow(): void {
    if (!this.win) return;
    const slot = this.actor, sub = this.pending;
    const tile = sub ?? this.builtin(slot);
    this.windows.push({ index: this.win.index, t: this.win.gameTime, actions: { [slot]: { tile } }, fallback: sub !== null ? [] : [slot] });
    this.win = null;
    this.winIndex++;
    this.pending = null;
    const opt = this.options.find((o) => o.to === tile) ?? this.options[0];
    this.options = [];
    this.move(slot, opt, sub === null);
  }

  private move(slot: number, opt: Option, fallback: boolean) {
    const from = this.pos[slot];
    this.emit({ t: r3(this.t), type: 'move', player: slot, from, to: opt.to, path: opt.path, outcome: opt.outcome, fallback });
    for (const tile of opt.path) { this.pos[slot] = tile; this.stats[slot].tiles++; this.span(HOP_SEC, CoreRunPhase.Move); }
    if (this.pos[slot] === this.board.core) return this.endFlag(slot);
    const again = this.land(slot);
    this.span(LAND_SEC, CoreRunPhase.Move);
    if (this.finished) return;
    if (again && this.extra < CORERUN_MAX_EXTRA_ROLLS) { this.extra++; this.roll(true); return; }
    if (this.nextSlot()) this.beginTurn();
  }

  /** resolve the tile the agent landed on; true = roll again */
  private land(slot: number): boolean {
    const b = this.board, tile = this.pos[slot], nd = b.nodes[tile], t = () => r3(this.t);
    const victims = this.pos.map((p, i) => (i !== slot && p === tile ? i : -1)).filter((i) => i >= 0);
    if (victims.length) {
      this.stats[slot].bumps += victims.length;
      this.emit({ t: t(), type: 'bump', player: slot, victims });
      const lead = victims.reduce((m, v) => Math.min(m, this.dist(this.pos[v])), 99);
      this.highlights.push({ t: t(), label: `${this.name(slot)} bumps ${victims.map((v) => this.name(v)).join(' and ')}`, intensity: lead <= 4 ? 0.8 : 0.55 });
      for (const v of victims) {
        this.stats[v].bumped++;
        const path = coreRunPushPath(b, tile, b.houses[v], CORERUN_BUMP);
        this.emit({ t: t(), type: 'pushed', player: v, from: tile, to: path[path.length - 1] ?? tile, path });
        for (const p of path) { this.pos[v] = p; this.span(PUSH_SEC, CoreRunPhase.Move); }
      }
      return false;
    }
    if (nd.special === 'boost') { this.stats[slot].boosts++; this.emit({ t: t(), type: 'boost', player: slot }); return true; }
    if (nd.special === 'trap') {
      this.stats[slot].traps++;
      this.skip[slot] = true;
      this.emit({ t: t(), type: 'trap', player: slot });
      return false;
    }
    if (nd.special === 'portal' && nd.pair !== undefined) {
      this.stats[slot].portals++;
      this.emit({ t: t(), type: 'portal', player: slot, from: tile, to: nd.pair });
      this.span(JUMP_SEC * 0.5, CoreRunPhase.Move);
      this.pos[slot] = nd.pair;
      this.span(JUMP_SEC * 0.5, CoreRunPhase.Move);
      this.highlights.push({ t: t(), label: `${this.name(slot)} jumps through a portal`, intensity: 0.4 });
      return false;
    }
    if (nd.special === 'swap') {
      let lead = -1;
      this.pos.forEach((p, i) => { if (i !== slot && (lead < 0 || this.dist(p) < this.dist(this.pos[lead]))) lead = i; });
      if (lead >= 0 && this.dist(this.pos[lead]) < this.dist(tile)) {
        this.stats[slot].swaps++;
        const to = this.pos[lead];
        this.emit({ t: t(), type: 'swap', player: slot, with: lead, from: tile, to });
        this.span(JUMP_SEC * 0.5, CoreRunPhase.Move);
        this.pos[lead] = tile;
        this.pos[slot] = to;
        this.span(JUMP_SEC * 0.5, CoreRunPhase.Move);
        this.highlights.push({ t: t(), label: `${this.name(slot)} swaps places with ${this.name(lead)}`, intensity: 0.6 });
      }
    }
    return false;
  }

  private endFlag(slot: number) {
    this.reason = 'flag';
    this.emit({ t: r3(this.t), type: 'flag', player: slot });
    this.finish0(slot, `${this.name(slot)} reaches the flag first`);
  }
  private endClosest() {
    // closest to the flag; ties go to more pips rolled, then to the earlier seat in turn order
    let best = this.order[0];
    for (const s of this.order) {
      const a = this.dist(this.pos[s]), b = this.dist(this.pos[best]);
      if (a < b || (a === b && this.pips[s] > this.pips[best])) best = s;
    }
    this.reason = 'closest';
    this.finish0(best, `${this.name(best)} finishes closest to the flag`);
  }
  private finish0(w: number, label: string) {
    this.finished = true;
    this.winner = w;
    // places: winner 1st, the rest by distance (ties share a place)
    const others = this.seatList.filter((s) => s !== w);
    this.place[w] = 1;
    for (const s of others) this.place[s] = 2 + others.filter((o) => this.dist(this.pos[o]) < this.dist(this.pos[s])).length;
    const t = r3(this.t);
    this.emit({ t, type: 'win', player: w, team: this.teams[w], reason: this.reason, distance: this.dist(this.pos[w]) });
    this.emit({ t, type: 'end', reason: this.reason, winner: w });
    this.highlights.push({ t, label, intensity: 1 });
    this.actor = -1;
    this.span(END_SEC, CoreRunPhase.Ended);
  }

  frame(): number[] { const a = this.frames.all; return a.length ? a[a.length - 1].slice() : []; }
  drainFrames(): number[][] { return this.frames.drain(); }
  drainEvents(): GameEvent[] { return this.ev.drain(); }

  finish(): GameReplay {
    if (this.replay) return this.replay;
    let guard = 0;
    while (!this.finished && guard++ < 500) { this.advance(); if (this.win) this.closeWindow(); }
    const teamIds = [...new Set(this.teams)].sort((a, b) => a - b);
    const winnerTeam = this.winner === null ? null : this.teams[this.winner];
    const teamScores = teamIds.map((tm) => this.teams.reduce((a, x, i) => a + (x === tm && i === this.winner ? 1 : 0), 0));
    const stats = this.cfg.participants.map((_, i) => ({
      distance: this.dist(this.pos[i]), rolled: this.stats[i].rolled, tiles: this.stats[i].tiles, bumps: this.stats[i].bumps, bumped: this.stats[i].bumped,
      boosts: this.stats[i].boosts, traps: this.stats[i].traps, portals: this.stats[i].portals, swaps: this.stats[i].swaps,
      fallbackWindows: this.windows.filter((w) => w.fallback.includes(i)).length,
    }));
    const stateStr = [r3(this.t), this.reason, this.winner, this.turnNo, this.pos.join('.'), this.pips.join('.'), this.ev.all.length, this.frames.all.length].join('|');
    this.replay = {
      game: 'corerun', rulesVersion: CORERUN_RULES_VERSION, modeId: this.cfg.modeId, venue: this.arena, seed: this.seed,
      participants: this.cfg.participants.map((p, i) => ({ id: p.id, name: p.name, ownerName: p.ownerName, team: this.teams[i], kind: p.kind, loadout: toCoreRunLoadout(p.loadout) })),
      hz: CORERUN_REPLAY_HZ, stride: CORERUN_FRAME_STRIDE, frames: this.frames.all, events: this.ev.all,
      highlights: this.highlights.slice().sort((a, b) => a.t - b.t), windows: this.windows,
      result: { winnerTeam, reason: this.reason, placements: this.place.slice(), teamScores, duration: r3(this.t), stats, checksum: fnv1a(stateStr) },
    };
    const extra = this.replay as unknown as Record<string, unknown>;
    extra.arena = this.arena;
    extra.seats = this.seatList;
    return this.replay;
  }
}
