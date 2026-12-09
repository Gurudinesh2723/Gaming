/** CHAIN BURST: GameMatch implementation. Turn based (one window per placement of the acting player), 5 Hz timeline. */
import { fnv1a, mulberry32, type Rng } from '../../rng';
import { EventLog, FrameLog, isObj, r3, rankByScore, unknownKeys } from '../common';
import type { DecisionWindow, GameEvent, GameMatch, GameReplay, Participant } from '../types';
import { Board, clampOverloaded, stepWave } from './board';
import { resolveColors, toChainburstLoadout, toChainburstStrategy } from './catalog';
import { chainburstDecide, type CbView } from './strategy';
import {
  CHAINBURST_FRAME_STRIDE, CHAINBURST_GLOBAL_FIELDS, CHAINBURST_MAX_PLAYERS, CHAINBURST_MIN_PLAYERS, CHAINBURST_REPLAY_HZ,
  CHAINBURST_RULES_VERSION, CHAINBURST_WAVE_CAP, ChainburstPhase, cbEncodeCell, chainburstGridFor, type ChainburstStrategy, type ChainburstGridSpec,
} from './types';

const DT = 1 / CHAINBURST_REPLAY_HZ;
const INTRO_SEC = 2.4, PLACE_SEC = 0.4, SETTLE_SEC = 0.2, ELIM_SEC = 0.6, END_SEC = 3;
/** cascades longer than this many ticks are compressed (several waves per tick) so a move never animates for ages */
const FULL_WAVES = 8, MAX_TICKS = 22;

/** Parses `{cell:[r,c]}`, `{cell:index}` or `{row,col}` into a cell index (shape + bounds only). */
export function parseChainburstAction(raw: unknown, rows: number, cols: number): { ok: true; cell: number } | { ok: false; error: string } {
  if (!isObj(raw)) return { ok: false, error: 'action must be a JSON object like {"cell":[row,col]}' };
  const hasRC = 'row' in raw || 'col' in raw;
  const uk = unknownKeys(raw, hasRC ? ['row', 'col'] : ['cell']);
  if (uk) return { ok: false, error: uk };
  let r: unknown, c: unknown;
  if (hasRC) { r = raw.row; c = raw.col; }
  else if (Array.isArray(raw.cell) && raw.cell.length === 2) { r = raw.cell[0]; c = raw.cell[1]; }
  else if (typeof raw.cell === 'number') {
    if (!Number.isInteger(raw.cell) || raw.cell < 0 || raw.cell >= rows * cols) return { ok: false, error: `cell index must be an integer 0..${rows * cols - 1} (row * ${cols} + col)` };
    return { ok: true, cell: raw.cell };
  } else return { ok: false, error: 'cell must be [row, col] (0 based), e.g. {"cell":[2,3]}' };
  if (!Number.isInteger(r) || !Number.isInteger(c)) return { ok: false, error: 'row and col must be integers' };
  if ((r as number) < 0 || (r as number) >= rows || (c as number) < 0 || (c as number) >= cols) return { ok: false, error: `cell [${r}, ${c}] is off the board (rows 0..${rows - 1}, cols 0..${cols - 1})` };
  return { ok: true, cell: (r as number) * cols + (c as number) };
}

interface PStats { placed: number; explosions: number; biggestChain: number; captured: number; eliminations: number; peakOrbs: number; eliminatedRound: number }

export class ChainburstMatch implements GameMatch {
  readonly hz = CHAINBURST_REPLAY_HZ;
  readonly stride = CHAINBURST_FRAME_STRIDE;
  readonly n: number;
  readonly spec: ChainburstGridSpec;
  readonly colors: string[];
  private board: Board;
  private strat: ChainburstStrategy[];
  private drng: Rng[];
  private alive: boolean[];
  private place: number[];
  private actor = 0;
  private round = 1;
  private moves = 0;
  private lastCell = -1;
  private wave = 0;
  private phase = ChainburstPhase.Intro;
  private log: { player: number; cell: [number, number]; round: number; waves: number; captured: number; eliminated: number[] }[] = [];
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
  private reason = 'last_colour_standing';
  private stats: PStats[];
  private elimOrder: number[][] = [];
  private replay: GameReplay | null = null;

  constructor(private cfg: { seed: number; modeId: string; venue?: string; participants: Participant[] }) {
    const ps = cfg.participants;
    this.n = ps.length;
    if (this.n < CHAINBURST_MIN_PLAYERS || this.n > CHAINBURST_MAX_PLAYERS) throw new Error(`chainburst requires ${CHAINBURST_MIN_PLAYERS}..${CHAINBURST_MAX_PLAYERS} participants`);
    this.spec = chainburstGridFor(this.n);
    this.board = new Board(this.spec.rows, this.spec.cols, this.n);
    this.colors = resolveColors(ps.map((p) => toChainburstLoadout(p.loadout).color));
    this.strat = ps.map((p) => toChainburstStrategy(p.strategy));
    const seed = cfg.seed >>> 0;
    this.drng = ps.map((_, i) => mulberry32((seed * 2654435761 + 0x2000 * (i + 1) + 0xcb) >>> 0));
    this.alive = ps.map(() => true);
    this.place = ps.map(() => 0);
    this.stats = ps.map(() => ({ placed: 0, explosions: 0, biggestChain: 0, captured: 0, eliminations: 0, peakOrbs: 0, eliminatedRound: 0 }));
    this.emit({ t: 0, type: 'start', rows: this.spec.rows, cols: this.spec.cols, players: this.n, colors: this.colors, overchargeFrom: this.spec.overchargeFrom, roundCap: this.spec.roundCap });
    this.span(INTRO_SEC);
    this.phase = ChainburstPhase.Turn;
    this.emit({ t: r3(this.t), type: 'round', round: 1, alive: this.n });
    this.beginTurn();
  }

  get done() { return this.finished; }
  get time() { return r3(this.t); }
  get window() { return this.win; }
  /** turn based: only the acting player has a window */
  actingSlots(): number[] { return this.win ? [this.actor] : []; }
  private get add() { return this.round >= this.spec.overchargeFrom ? 2 : 1; }
  private get elimActive() { return this.moves + 1 >= this.n; }

  // ------------------------------------------------------------------ timeline
  private emit(e: GameEvent) { this.ev.push(e); }
  private writeFrame(): number[] {
    const S = CHAINBURST_FRAME_STRIDE, b = this.board;
    const f: number[] = new Array(this.n * S + CHAINBURST_GLOBAL_FIELDS + b.size);
    const cells: number[] = new Array(this.n).fill(0);
    for (let i = 0; i < b.size; i++) if (b.owner[i] >= 0) cells[b.owner[i]]++;
    for (let s = 0; s < this.n; s++) {
      const o = s * S;
      f[o] = b.orbsOf[s]; f[o + 1] = cells[s]; f[o + 2] = this.alive[s] ? 1 : 0;
      f[o + 3] = !this.finished && this.phase !== ChainburstPhase.Intro && this.actor === s ? 1 : 0; f[o + 4] = this.place[s];
    }
    const g = this.n * S;
    f[g] = this.round; f[g + 1] = this.phase; f[g + 2] = b.rows; f[g + 3] = b.cols; f[g + 4] = this.moves;
    f[g + 5] = this.add === 2 ? 1 : 0; f[g + 6] = this.lastCell; f[g + 7] = this.wave;
    const c0 = g + CHAINBURST_GLOBAL_FIELDS;
    for (let i = 0; i < b.size; i++) f[c0 + i] = cbEncodeCell(b.owner[i], b.orbs[i]);
    return f;
  }
  private span(sec: number) {
    const t1 = this.t + sec;
    let k = this.frames.all.length === 0 ? 0 : Math.ceil(this.t * CHAINBURST_REPLAY_HZ - 1e-6);
    const f = this.writeFrame();
    for (; k * DT < t1 - 1e-6; k++) this.frames.push(f); // identical frames share one array (never mutated)
    this.t = t1;
  }

  // ------------------------------------------------------------------ turns
  private beginTurn() {
    this.emit({ t: r3(this.t), type: 'turn', player: this.actor, round: this.round, turn: this.moves + 1, overcharge: this.add === 2 });
  }
  /** next alive slot after the actor; wraps into a new round. Returns false when the match ended at the round cap. */
  private nextTurn(): boolean {
    let s = this.actor;
    for (let k = 0; k < this.n; k++) {
      s = (s + 1) % this.n;
      if (s <= this.actor) {
        // wrapped: a round completed
        if (this.round >= this.spec.roundCap) return false;
        this.round++;
        if (this.round === this.spec.overchargeFrom) {
          this.emit({ t: r3(this.t), type: 'overcharge', round: this.round, orbsPerPlacement: 2 });
          this.highlights.push({ t: r3(this.t), label: 'Overcharge: every placement adds 2 orbs', intensity: 0.55 });
        }
        this.emit({ t: r3(this.t), type: 'round', round: this.round, alive: this.alive.filter(Boolean).length });
      }
      if (this.alive[s]) { this.actor = s; return true; }
    }
    return false;
  }

  advance(): void {
    if (this.win || this.finished) return;
    this.win = { index: this.winIndex, gameTime: r3(this.t) };
    this.pending = null;
    this.emit({ t: r3(this.t), type: 'window', index: this.winIndex, player: this.actor });
  }

  observe(slot: number): Record<string, unknown> {
    if (!Number.isInteger(slot) || slot < 0 || slot >= this.n) return { error: 'unknown slot' };
    const b = this.board;
    const grid: number[][][] = [], crit: number[][] = [];
    for (let r = 0; r < b.rows; r++) {
      const row: number[][] = [], cr: number[] = [];
      for (let c = 0; c < b.cols; c++) { const i = r * b.cols + c; row.push([b.owner[i], b.orbs[i]]); cr.push(b.crit[i]); }
      grid.push(row); crit.push(cr);
    }
    const cells = new Array(this.n).fill(0);
    for (let i = 0; i < b.size; i++) if (b.owner[i] >= 0) cells[b.owner[i]]++;
    return {
      game: 'chainburst', mode: this.cfg.modeId, t: r3(this.t), window: this.win?.index ?? null,
      rows: b.rows, cols: b.cols, round: this.round, round_cap: this.spec.roundCap, overcharge_from_round: this.spec.overchargeFrom,
      orbs_per_placement: this.add, overcharge: this.add === 2, turn: this.moves + 1,
      your_turn: !this.finished && this.actor === slot && this.alive[slot],
      acting_player: this.finished ? null : this.actor,
      you: { slot, color: this.colors[slot], orbs: b.orbsOf[slot], cells: cells[slot], alive: this.alive[slot], eliminated: !this.alive[slot], place: this.place[slot] || null },
      players: this.cfg.participants.map((p, s) => ({ slot: s, name: p.name, color: this.colors[s], orbs: b.orbsOf[s], cells: cells[s], alive: this.alive[s], place: this.place[s] || null, is_you: s === slot })),
      grid, critical_mass: crit,
      last_moves: this.log.slice(-10),
    };
  }

  private legalList(slot: number): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.board.size; i++) if (this.board.legal(slot, i)) out.push(i);
    return out;
  }

  legalActions(slot: number): Record<string, unknown> {
    if (this.finished || slot !== this.actor || !this.win) return { your_turn: false, cells: [], note: this.finished ? 'match over' : 'wait for your turn' };
    const list = this.legalList(slot);
    const cols = this.board.cols;
    // example: your fullest cell (ready to burst), else the first free corner, else the first legal cell
    let ex = list[0];
    let bo = -1;
    for (const i of list) if (this.board.owner[i] === slot && this.board.orbs[i] > bo) { bo = this.board.orbs[i]; ex = i; }
    if (bo < 0) { const corner = list.find((i) => this.board.crit[i] === 2); if (corner !== undefined) ex = corner; }
    return {
      your_turn: true, format: '{"cell":[row,col]} (0 based; also accepted: {"cell":index} with index = row*cols+col, or {"row":r,"col":c})',
      cells: list.map((i) => [Math.floor(i / cols), i % cols]), count: list.length, orbs_per_placement: this.add,
      example: { cell: [Math.floor(ex / cols), ex % cols] },
    };
  }

  submit(slot: number, raw: unknown): { ok: true } | { ok: false; error: string } {
    if (!this.win) return { ok: false, error: 'no decision window is open' };
    if (!Number.isInteger(slot) || slot < 0 || slot >= this.n) return { ok: false, error: 'unknown slot' };
    if (!this.alive[slot]) return { ok: false, error: 'you are eliminated' };
    if (slot !== this.actor) return { ok: false, error: `it is not your turn (acting player is slot ${this.actor})` };
    const p = parseChainburstAction(raw, this.board.rows, this.board.cols);
    if (!p.ok) return p;
    if (!this.board.legal(slot, p.cell)) {
      const [r, c] = this.board.rc(p.cell);
      return { ok: false, error: `cell [${r}, ${c}] belongs to ${this.cfg.participants[this.board.owner[p.cell]]?.name ?? 'another player'}: place only on an empty cell or one of yours` };
    }
    this.pending = p.cell;
    return { ok: true };
  }

  private view(slot: number): CbView {
    return { board: this.board, me: slot, add: this.add, elimActive: this.elimActive, opponents: this.alive.map((a, s) => (a && s !== slot ? s : -1)).filter((s) => s >= 0) };
  }

  closeWindow(): void {
    if (!this.win) return;
    const slot = this.actor;
    // the acting slot's rng is consumed every window, so submissions never shift the streams
    let auto = chainburstDecide(this.strat[slot].preset, this.view(slot), this.drng[slot]);
    if (!this.board.legal(slot, auto)) auto = this.legalList(slot)[0];
    const sub = this.pending;
    const cell = sub ?? auto;
    const cols = this.board.cols;
    this.windows.push({ index: this.win.index, t: this.win.gameTime, actions: { [slot]: { cell: [Math.floor(cell / cols), cell % cols] } }, fallback: sub !== null ? [] : [slot] });
    this.win = null;
    this.winIndex++;
    this.pending = null;
    this.resolve(slot, cell);
  }

  private resolve(slot: number, cell: number) {
    const b = this.board, add = this.add, elimActive = this.elimActive;
    const name = (s: number) => this.cfg.participants[s].name;
    const before = Array.from(b.orbsOf);
    const leaderBefore = Math.max(...before.filter((_, s) => s !== slot));
    b.place(slot, cell, add);
    this.lastCell = cell;
    this.stats[slot].placed++;
    const [row, col] = b.rc(cell);
    this.emit({ t: r3(this.t), type: 'place', player: slot, cell, row, col, orbs: b.orbs[cell], add });
    this.phase = ChainburstPhase.Turn;
    this.span(PLACE_SEC);
    // cascade: count waves on a clone first so long chains can be compressed into a bounded number of ticks
    let waves = 0, explosions = 0, captured = 0, capped = false;
    if (b.overloaded(cell)) {
      const probe = b.clone();
      let total = 0;
      { let fr = [cell], nx: number[] = []; while (fr.length && total < CHAINBURST_WAVE_CAP) { if (elimActive && probe.opponentOrbs(slot) === 0) break; const w = stepWave(probe, slot, fr, nx); if (!w.exploded.length) break; total++; const t2 = fr; fr = nx; nx = t2; } }
      const per = total <= FULL_WAVES + 6 ? 1 : Math.ceil((total - FULL_WAVES) / (MAX_TICKS - FULL_WAVES));
      this.phase = ChainburstPhase.Cascade;
      // Each tick (DT) the frame shows the state BEFORE that tick's waves while the burst animates; waves 1..FULL_WAVES
      // get a tick each, later waves are grouped `per` to a tick (extra waves of a tick are emitted with merged: true).
      let front = [cell], next: number[] = [];
      let inTick = 0, tickT = this.t;
      while (front.length) {
        if (elimActive && b.opponentOrbs(slot) === 0) break;
        if (waves >= CHAINBURST_WAVE_CAP) {
          capped = true;
          const removed = clampOverloaded(b);
          this.emit({ t: r3(this.t), type: 'overload', player: slot, removed });
          break;
        }
        const groupSize = waves < FULL_WAVES ? 1 : per;
        if (inTick === 0) {
          const seen = new Set<number>();
          const peek = front.filter((i) => b.orbs[i] >= b.crit[i] && !seen.has(i) && (seen.add(i), true)).sort((a, c) => a - c);
          if (!peek.length) break;
          this.wave = waves + 1;
          tickT = this.t;
          this.emit({ t: r3(tickT), type: 'wave', player: slot, k: waves + 1, cells: peek });
          this.span(DT);
        }
        const w = stepWave(b, slot, front, next);
        if (!w.exploded.length) break;
        if (inTick > 0) this.emit({ t: r3(tickT), type: 'wave', player: slot, k: waves + 1, cells: w.exploded, merged: true });
        waves++; explosions += w.exploded.length; captured += w.captured;
        inTick = inTick + 1 >= groupSize ? 0 : inTick + 1;
        const t2 = front; front = next; next = t2;
      }
      this.wave = 0;
      this.span(SETTLE_SEC);
      const st = this.stats[slot];
      st.explosions += explosions; st.captured += captured; st.biggestChain = Math.max(st.biggestChain, waves);
    }
    // eliminations
    const out: number[] = [];
    if (elimActive) for (let s = 0; s < this.n; s++) if (s !== slot && this.alive[s] && b.orbsOf[s] === 0) out.push(s);
    this.moves++;
    const aliveBefore = this.alive.filter(Boolean).length;
    if (waves > 0) this.emit({ t: r3(this.t), type: 'chain', player: slot, waves, explosions, captured, eliminated: out, capped });
    if (waves >= 8 || captured >= 12) {
      this.highlights.push({ t: r3(this.t), label: `Mega chain: ${name(slot)} (${waves} waves, ${captured} cells taken)`, intensity: Math.min(1, 0.6 + waves / 40 + captured / 80) });
    }
    if (out.length) {
      const placeOut = aliveBefore - out.length + 1;
      for (const s of out) {
        this.alive[s] = false; this.place[s] = placeOut; this.stats[s].eliminatedRound = this.round; this.stats[slot].eliminations++;
        this.emit({ t: r3(this.t), type: 'eliminated', player: s, by: slot, round: this.round, place: placeOut });
        if (out.length === 1) this.highlights.push({ t: r3(this.t), label: `${name(s)} eliminated by ${name(slot)}`, intensity: 0.5 });
      }
      this.elimOrder.push(out.slice());
      if (out.length >= 2) this.highlights.push({ t: r3(this.t), label: `Multi elimination: ${name(slot)} wipes out ${out.length} players`, intensity: 0.9 });
      this.span(ELIM_SEC);
    }
    // comeback: far behind the leader before the move, leading after it
    const after = b.orbsOf[slot];
    if (this.round >= 4 && before[slot] * 3 <= leaderBefore && after > Math.max(...Array.from(b.orbsOf).filter((_, s) => s !== slot))) {
      this.highlights.push({ t: r3(this.t), label: `Comeback: ${name(slot)} takes the lead`, intensity: 0.8 });
      this.emit({ t: r3(this.t), type: 'comeback', player: slot });
    }
    for (let s = 0; s < this.n; s++) this.stats[s].peakOrbs = Math.max(this.stats[s].peakOrbs, b.orbsOf[s]);
    this.log.push({ player: slot, cell: [row, col], round: this.round, waves, captured, eliminated: out });
    if (this.log.length > 40) this.log.splice(0, this.log.length - 40);
    const aliveNow = this.alive.filter(Boolean).length;
    if (aliveNow <= 1) return this.end(slot, 'last_colour_standing');
    if (!this.nextTurn()) return this.endAtCap();
    this.phase = ChainburstPhase.Turn;
    this.beginTurn();
  }

  private endAtCap() {
    const alive = this.alive.map((a, s) => (a ? s : -1)).filter((s) => s >= 0);
    const scores = alive.map((s) => this.board.orbsOf[s] * 1000 + this.board.cellsOf(s));
    const rk = rankByScore(scores);
    alive.forEach((s, k) => (this.place[s] = rk[k]));
    const top = alive.filter((_, k) => rk[k] === 1);
    this.emit({ t: r3(this.t), type: 'round_cap', round: this.round });
    if (top.length === 1) this.end(top[0], 'round_cap');
    else this.end(null, 'round_cap_draw');
  }

  private end(winner: number | null, reason: string) {
    this.winner = winner; this.reason = reason;
    if (winner !== null) {
      this.place[winner] = 1;
      this.emit({ t: r3(this.t), type: 'win', player: winner, team: this.cfg.participants[winner].team, reason });
      this.highlights.push({ t: r3(this.t), label: reason === 'last_colour_standing' ? `${this.cfg.participants[winner].name} is the last colour standing` : `${this.cfg.participants[winner].name} leads at the round cap`, intensity: 1 });
    }
    this.emit({ t: r3(this.t), type: 'end', reason, winner });
    this.finished = true;
    this.phase = ChainburstPhase.Ended;
    this.span(END_SEC);
  }

  /** for viewers joining a live match mid way (orchestrator init `extra`) */
  liveExtra(): Record<string, unknown> {
    return { colors: this.colors, grid: { rows: this.spec.rows, cols: this.spec.cols, overchargeFrom: this.spec.overchargeFrom, roundCap: this.spec.roundCap } };
  }

  frame(): number[] { const a = this.frames.all; return a.length ? a[a.length - 1].slice() : []; }
  drainFrames(): number[][] { return this.frames.drain(); }
  drainEvents(): GameEvent[] { return this.ev.drain(); }

  finish(): GameReplay {
    if (this.replay) return this.replay;
    let guard = 0;
    while (!this.finished && guard++ < 20000) { this.advance(); if (this.win) this.closeWindow(); }
    const teams = this.cfg.participants.map((p, i) => (Number.isInteger(p.team) ? p.team : i));
    const teamIds = [...new Set(teams)].sort((a, b) => a - b);
    const teamScores = teamIds.map((t) => teams.reduce((a, tt, s) => a + (tt === t ? this.board.orbsOf[s] : 0), 0));
    // team placements: a team's place is its best member's place (FFA: identical to per slot)
    const stats = this.cfg.participants.map((_, i) => ({
      orbs: this.board.orbsOf[i], cells: this.board.cellsOf(i), placed: this.stats[i].placed, explosions: this.stats[i].explosions,
      biggestChain: this.stats[i].biggestChain, captured: this.stats[i].captured, eliminations: this.stats[i].eliminations,
      peakOrbs: this.stats[i].peakOrbs, eliminatedRound: this.stats[i].eliminatedRound, color: this.colors[i],
      fallbackWindows: this.windows.filter((w) => w.fallback.includes(i)).length,
    }));
    const stateStr = [r3(this.t), this.reason, this.winner, this.moves, this.round, Array.from(this.board.owner).join('.'), Array.from(this.board.orbs).join('.'), this.ev.all.length, this.frames.all.length].join('|');
    this.replay = {
      game: 'chainburst', rulesVersion: CHAINBURST_RULES_VERSION, modeId: this.cfg.modeId, venue: this.cfg.venue, seed: this.cfg.seed >>> 0,
      participants: this.cfg.participants.map((p, i) => ({ id: p.id, name: p.name, ownerName: p.ownerName, team: teams[i], kind: p.kind, loadout: { ...toChainburstLoadout(p.loadout), color: this.colors[i] } })),
      hz: CHAINBURST_REPLAY_HZ, stride: CHAINBURST_FRAME_STRIDE, frames: this.frames.all, events: this.ev.all,
      highlights: this.highlights.slice().sort((a, b) => a.t - b.t), windows: this.windows,
      result: {
        winnerTeam: this.winner === null ? null : teams[this.winner], reason: this.reason, placements: this.place.map((p) => p || this.n),
        teamScores, duration: r3(this.t), stats, checksum: fnv1a(stateStr),
      },
    };
    const extra = this.replay as unknown as Record<string, unknown>;
    extra.colors = this.colors;
    extra.grid = { rows: this.spec.rows, cols: this.spec.cols, overchargeFrom: this.spec.overchargeFrom, roundCap: this.spec.roundCap };
    extra.rounds = this.round;
    extra.moves = this.moves;
    return this.replay;
  }
}
