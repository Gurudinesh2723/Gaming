/** QUAD DROP: GameMatch implementation. Turn based: one decision window per turn for the acting player only. */
import { fnv1a, mulberry32, type Rng } from '../../rng';
import { EventLog, FrameLog, isObj, r3, unknownKeys } from '../common';
import type { DecisionWindow, GameEvent, GameMatch, GameReplay, Participant } from '../types';
import { QdBoard, qdMoves, quadDropDecide } from './board';
import { toQuadDropLoadout, toQuadDropStrategy } from './catalog';
import {
  QD_BLOCKER, QD_EMPTY, QUADDROP_CONNECT, QUADDROP_FRAME_STRIDE, QUADDROP_GLOBAL_FIELDS, QUADDROP_REPLAY_HZ, QUADDROP_RULES_VERSION,
  QuadDropPhase, qdBoardFor, type QdBoardSpec, type QuadDropAction, type QuadDropEvent, type QuadDropStrategy,
} from './types';

const FRAME_DT = 1 / QUADDROP_REPLAY_HZ;
const SETUP_SEC = 1.6, POP_SEC = 1.25, PASS_SEC = 0.4, END_SEC = 3.2;
const dropSec = (fall: number) => 0.55 + 0.07 * fall;
export const QD_PIECES = ['A', 'B', 'C', 'D', 'E', 'F'];

/** Validates the raw action shape (not legality vs state). Accepts {"type":"drop","column":3}, {"column":3} or 3. */
export function parseQuadDropAction(raw: unknown): { ok: true; action: QuadDropAction } | { ok: false; error: string } {
  if (typeof raw === 'number') raw = { type: 'drop', column: raw };
  if (!isObj(raw)) return { ok: false, error: 'action must be a JSON object like {"type":"drop","column":3} or {"type":"pop","column":0}' };
  const t = raw.type ?? 'drop';
  if (t !== 'drop' && t !== 'pop') return { ok: false, error: 'type must be drop|pop' };
  const uk = unknownKeys(raw, ['type', 'column']);
  if (uk) return { ok: false, error: uk };
  const c = raw.column;
  if (typeof c !== 'number' || !Number.isInteger(c)) return { ok: false, error: 'column must be an integer column index (0 = leftmost)' };
  return { ok: true, action: { type: t, column: c } };
}

/** Seat order: FFA in slot order; team modes interleave teams so turns alternate sides. */
export function qdSeatOrder(teams: number[]): number[] {
  const ids = [...new Set(teams)];
  const by = ids.map((t) => teams.map((x, i) => (x === t ? i : -1)).filter((i) => i >= 0));
  if (by.every((g) => g.length === 1)) return teams.map((_, i) => i);
  const out: number[] = [];
  const max = Math.max(...by.map((g) => g.length));
  for (let k = 0; k < max; k++) for (const g of by) if (g[k] !== undefined) out.push(g[k]);
  return out;
}

export class QuadDropMatch implements GameMatch {
  readonly hz = QUADDROP_REPLAY_HZ;
  readonly stride = QUADDROP_FRAME_STRIDE;
  readonly spec: QdBoardSpec;
  private n: number;
  private teams: number[];
  private order: number[];
  private strat: QuadDropStrategy[];
  private rng: Rng;
  private drng: Rng[];
  private board: QdBoard;
  private pops: number[];
  private seat = 0;
  private turn = 0;
  private t = 0;
  private win: DecisionWindow | null = null;
  private winIndex = 0;
  private pending: QuadDropAction | null = null;
  private windows: GameReplay['windows'] = [];
  private ev = new EventLog<GameEvent>();
  private frames = new FrameLog();
  private highlights: GameReplay['highlights'] = [];
  private finished = false;
  private winnerTeam: number | null = null;
  private winnerSlot: number | null = null;
  private reason = 'four_in_a_row';
  private place: number[];
  private last: { col: number; kind: number } = { col: -1, kind: 0 };
  private log: { player: number; action: string; column: number; row?: number }[] = [];
  private threats = new Map<number, number[]>();
  private stats: { drops: number; pops: number; blocks: number; threats: number; doubleThreats: number }[];
  private blockers: [number, number][] = [];
  private replay: GameReplay | null = null;

  constructor(private cfg: { seed: number; modeId: string; venue?: string; participants: Participant[] }) {
    const ps = cfg.participants;
    this.n = ps.length;
    if (this.n < 2 || this.n > 6) throw new Error('quaddrop requires 2..6 participants');
    this.spec = qdBoardFor(cfg.modeId === '1v1' || cfg.modeId === '2v2' || cfg.modeId === 'ffa4' ? cfg.modeId : this.n === 2 ? '1v1' : 'ffa4');
    this.teams = ps.map((p, i) => (Number.isInteger(p.team) ? p.team : i));
    this.strat = ps.map((p) => toQuadDropStrategy(p.strategy));
    const seed = cfg.seed >>> 0;
    this.rng = mulberry32(seed ^ 0x9d40d407);
    this.drng = ps.map((_, i) => mulberry32((seed * 2246822519 + 0x2000 * (i + 1)) >>> 0));
    this.pops = ps.map(() => this.spec.pops);
    this.place = ps.map(() => 0);
    this.stats = ps.map(() => ({ drops: 0, pops: 0, blocks: 0, threats: 0, doubleThreats: 0 }));
    this.board = new QdBoard(this.spec.cols, this.spec.rows, this.teams);
    // seeded blocker shards on the floor: distinct columns, never the exact centre column
    const mid = (this.spec.cols - 1) / 2;
    const cols = Array.from({ length: this.spec.cols }, (_, c) => c).filter((c) => Math.abs(c - mid) > 0.6);
    for (let k = 0; k < this.spec.blockers && cols.length; k++) {
      const c = cols.splice(Math.floor(this.rng() * cols.length), 1)[0];
      this.board.cells[c] = QD_BLOCKER;
      this.blockers.push([c, 0]);
    }
    this.blockers.sort((a, b) => a[0] - b[0]);
    const base = qdSeatOrder(this.teams);
    const start = Math.floor(this.rng() * this.n);
    this.order = base.map((_, i) => base[(i + start) % this.n]);
    this.emit({ t: 0, type: 'setup', cols: this.spec.cols, rows: this.spec.rows, connect: QUADDROP_CONNECT, blockers: this.blockers, order: this.order, pops: this.spec.pops });
    this.span(SETUP_SEC, QuadDropPhase.Setup);
    this.seat = 0;
    this.beginTurn();
  }

  get done() { return this.finished; }
  get time() { return r3(this.t); }
  get window() { return this.win; }
  /** turn based: only the acting player has an open window */
  actingSlots(): number[] { return this.win ? [this.actor] : []; }
  /** public seat (turn) order for live viewers */
  get seatList(): number[] { return this.order.slice(); }
  private get actor() { return this.order[this.seat]; }

  // ------------------------------------------------------------------ timeline
  private emit(e: QuadDropEvent) { this.ev.push(e as unknown as GameEvent); }
  private writeFrame(phase: QuadDropPhase): number[] {
    const S = QUADDROP_FRAME_STRIDE, b = this.board;
    const f: number[] = new Array(this.n * S + QUADDROP_GLOBAL_FIELDS + b.cells.length);
    for (let s = 0; s < this.n; s++) {
      const o = s * S;
      f[o] = !this.finished && phase === QuadDropPhase.Turn && this.actor === s ? 1 : 0;
      f[o + 1] = this.pops[s];
      f[o + 2] = this.place[s];
      f[o + 3] = b.threes(this.teams[s]);
      f[o + 4] = b.discsOf(s);
    }
    const g = this.n * S;
    f[g] = phase; f[g + 1] = this.turn; f[g + 2] = b.cols; f[g + 3] = b.rows; f[g + 4] = this.last.col; f[g + 5] = this.last.kind;
    for (let i = 0; i < b.cells.length; i++) f[g + QUADDROP_GLOBAL_FIELDS + i] = b.cells[i];
    return f;
  }
  private span(sec: number, phase: QuadDropPhase) {
    const t0 = this.t, t1 = t0 + sec;
    let k = Math.ceil(t0 * QUADDROP_REPLAY_HZ - 1e-6);
    if (this.frames.all.length === 0) k = 0;
    const f = this.writeFrame(phase);
    for (; k * FRAME_DT < t1 - 1e-6; k++) this.frames.push(f.slice());
    this.t = t1;
  }

  // ------------------------------------------------------------------ turns
  private canMove(slot: number) { return qdMoves(this.board, slot, this.pops[slot]).length > 0; }
  private beginTurn() {
    // skip players without a legal move (full board, no pops); nobody can move → end
    for (let k = 0; k < this.n; k++) {
      if (this.canMove(this.actor)) break;
      if (k === this.n - 1) return this.endMatch(null, 'board_full');
      this.emit({ t: r3(this.t), type: 'pass', player: this.actor });
      this.log.push({ player: this.actor, action: 'pass', column: -1 });
      this.span(PASS_SEC, QuadDropPhase.Turn);
      this.seat = (this.seat + 1) % this.n;
    }
    this.turn++;
    this.emit({ t: r3(this.t), type: 'turn', player: this.actor, turn: this.turn });
  }

  advance(): void {
    if (this.win || this.finished) return;
    this.win = { index: this.winIndex, gameTime: r3(this.t) };
    this.pending = null;
    this.emit({ t: r3(this.t), type: 'window', index: this.winIndex, player: this.actor });
  }

  private rowsText(): string[] {
    const b = this.board, out: string[] = [];
    for (let r = b.rows - 1; r >= 0; r--) {
      let s = '';
      for (let c = 0; c < b.cols; c++) { const v = b.cells[r * b.cols + c]; s += v === QD_EMPTY ? '.' : v === QD_BLOCKER ? '#' : QD_PIECES[v]; }
      out.push(s);
    }
    return out;
  }

  observe(slot: number): Record<string, unknown> {
    if (slot < 0 || slot >= this.n) return { error: 'unknown slot' };
    const b = this.board;
    const cells: number[][] = [];
    for (let r = 0; r < b.rows; r++) cells.push(Array.from(b.cells.slice(r * b.cols, (r + 1) * b.cols)));
    const myTeam = this.teams[slot];
    const oppTeams = [...new Set(this.teams)].filter((t) => t !== myTeam);
    const acting = this.finished ? null : this.actor;
    return {
      game: 'quaddrop', mode: this.cfg.modeId, t: r3(this.t), window: this.win?.index ?? null, turn: this.turn, max_turns: this.spec.maxTurns,
      your_turn: !this.finished && this.actor === slot,
      you: { slot, team: myTeam, piece: QD_PIECES[slot], pops_left: this.pops[slot] },
      board: {
        cols: b.cols, rows: b.rows, connect: QUADDROP_CONNECT,
        rows_top_down: this.rowsText(),
        cells_bottom_up: cells,
        heights: Array.from({ length: b.cols }, (_, c) => b.height(c)),
        blockers: this.blockers,
      },
      legend: { '.': 'empty', '#': 'blocker shard (neutral, permanent)', ...Object.fromEntries(this.cfg.participants.map((_, i) => [QD_PIECES[i], `slot ${i}`])) },
      players: this.order.map((s, k) => ({
        slot: s, seat: k, piece: QD_PIECES[s], name: this.cfg.participants[s].name, team: this.teams[s], pops_left: this.pops[s],
        is_you: s === slot, is_partner: s !== slot && this.teams[s] === myTeam,
      })),
      acting_player: acting,
      next_player: this.order[(this.seat + 1) % this.n],
      winning_drops: b.winningDrops(myTeam),
      opponent_threats: oppTeams.map((t) => ({ team: t, columns: b.winningDrops(t) })).filter((x) => x.columns.length),
      recent: this.log.slice(-8),
    };
  }

  legalActions(slot: number): Record<string, unknown> {
    if (this.finished || slot !== this.actor) return { your_turn: false, actions: [], note: 'wait for your turn' };
    const b = this.board;
    const drops = Array.from({ length: b.cols }, (_, c) => c).filter((c) => b.canDrop(c));
    const pops = this.pops[slot] > 0 ? Array.from({ length: b.cols }, (_, c) => c).filter((c) => b.canPop(c, slot)) : [];
    const mine = b.winningDrops(this.teams[slot]);
    const mid = Math.floor((b.cols - 1) / 2);
    const ex = mine.length ? mine[0] : drops.length ? drops.slice().sort((a, c) => Math.abs(a - mid) - Math.abs(c - mid))[0] : -1;
    return {
      your_turn: true, actions: [...(drops.length ? ['drop'] : []), ...(pops.length ? ['pop'] : [])],
      drop_columns: drops, pop_columns: pops, pops_left: this.pops[slot],
      example: ex >= 0 ? { type: 'drop', column: ex } : pops.length ? { type: 'pop', column: pops[0] } : null,
    };
  }

  private check(slot: number, a: QuadDropAction): string | null {
    const b = this.board;
    if (a.column < 0 || a.column >= b.cols) return `column must be 0..${b.cols - 1}`;
    if (a.type === 'drop') return b.canDrop(a.column) ? null : `column ${a.column} is full`;
    if (this.pops[slot] <= 0) return 'you have no pops left';
    const v = b.cells[a.column];
    if (v === QD_BLOCKER) return `column ${a.column} has a blocker shard on the floor (cannot pop)`;
    if (v === QD_EMPTY) return `column ${a.column} is empty`;
    if (!b.canPop(a.column, slot)) return `the floor disc of column ${a.column} is not yours${this.cfg.modeId === '2v2' ? " (or your partner's)" : ''}`;
    return null;
  }

  submit(slot: number, raw: unknown): { ok: true } | { ok: false; error: string } {
    if (!this.win) return { ok: false, error: 'no decision window is open' };
    if (slot !== this.actor) return { ok: false, error: `it is not your turn (acting player is slot ${this.actor})` };
    const v = parseQuadDropAction(raw);
    if (!v.ok) return v;
    const err = this.check(slot, v.action);
    if (err) return { ok: false, error: err };
    this.pending = v.action;
    return { ok: true };
  }

  closeWindow(): void {
    if (!this.win) return;
    const slot = this.actor;
    // the acting slot's rng is consumed every window (submissions never shift streams)
    let auto = quadDropDecide(this.strat[slot].preset, { board: this.board, slot, order: this.order, seat: this.seat, pops: this.pops }, this.drng[slot]);
    if (!auto || this.check(slot, auto)) auto = qdMoves(this.board, slot, this.pops[slot])[0] ?? null;
    const sub = this.pending;
    const act = sub ?? auto!;
    this.windows.push({ index: this.win.index, t: this.win.gameTime, actions: { [slot]: act }, fallback: sub ? [] : [slot] });
    this.win = null;
    this.winIndex++;
    this.pending = null;
    this.resolve(slot, act);
  }

  private name(s: number) { return this.cfg.participants[s].name; }

  private resolve(slot: number, a: QuadDropAction) {
    const b = this.board, team = this.teams[slot];
    const threatsBefore = new Map([...new Set(this.teams)].map((t) => [t, b.winningDrops(t)]));
    let winnerTeam = -1, line: number[] | null = null;
    if (a.type === 'drop') {
      const r = b.drop(a.column, slot);
      this.stats[slot].drops++;
      this.last = { col: a.column, kind: 1 };
      this.emit({ t: r3(this.t), type: 'drop', player: slot, column: a.column, row: r });
      this.log.push({ player: slot, action: 'drop', column: a.column, row: r });
      line = b.lineOf(team, r * b.cols + a.column);
      if (line) winnerTeam = team;
      this.span(dropSec(b.rows - r), QuadDropPhase.Turn);
    } else {
      b.pop(a.column);
      this.pops[slot]--;
      this.stats[slot].pops++;
      this.last = { col: a.column, kind: 2 };
      this.emit({ t: r3(this.t), type: 'pop', player: slot, column: a.column, popsLeft: this.pops[slot] });
      this.log.push({ player: slot, action: 'pop', column: a.column });
      const lines = b.linesAfterPop(a.column);
      if (lines.has(team)) { winnerTeam = team; line = lines.get(team)!; }
      else if (lines.size) {
        // the pop completed someone else's line: the first of them in turn order wins
        for (let k = 1; k <= this.n && winnerTeam < 0; k++) { const t = this.teams[this.order[(this.seat + k) % this.n]]; if (lines.has(t)) { winnerTeam = t; line = lines.get(t)!; } }
      }
      this.highlights.push({ t: r3(this.t), label: `${this.name(slot)} pops column ${a.column + 1}`, intensity: 0.55 });
      this.span(POP_SEC, QuadDropPhase.Turn);
    }
    if (winnerTeam >= 0 && line) {
      const ws = winnerTeam === team ? slot : this.order.find((s) => this.teams[s] === winnerTeam)!;
      return this.endMatch(ws, a.type === 'pop' && winnerTeam !== team ? 'gifted_line' : 'four_in_a_row', line);
    }
    // blocks + new threats
    for (const [t, before] of threatsBefore) {
      if (t === team) continue;
      if (a.type === 'drop' && before.includes(a.column)) {
        this.stats[slot].blocks++;
        const against = this.order.find((s) => this.teams[s] === t)!;
        this.emit({ t: r3(this.t), type: 'block', player: slot, column: a.column, against });
        if (before.length === 1) this.highlights.push({ t: r3(this.t), label: `${this.name(slot)} blocks a winning line`, intensity: 0.6 });
      }
    }
    for (const t of new Set(this.teams)) {
      const now = b.winningDrops(t);
      const prev = this.threats.get(t) ?? [];
      const fresh = now.filter((c) => !prev.includes(c));
      if (fresh.length) {
        const who = t === team ? slot : this.order.find((s) => this.teams[s] === t)!;
        const dbl = now.length >= 2;
        this.stats[who].threats++;
        if (dbl) this.stats[who].doubleThreats++;
        this.emit({ t: r3(this.t), type: 'threat', player: who, team: t, columns: now, double: dbl });
        if (dbl) this.highlights.push({ t: r3(this.t), label: `Double threat for ${this.name(who)}`, intensity: 0.75 });
      }
      this.threats.set(t, now);
    }
    if (this.turn >= this.spec.maxTurns) return this.endMatch(null, 'turn_limit');
    this.seat = (this.seat + 1) % this.n;
    this.beginTurn();
  }

  private endMatch(winner: number | null, reason: string, line?: number[]) {
    const b = this.board;
    this.reason = reason;
    const teamIds = [...new Set(this.teams)];
    const score = (t: number) => b.threes(t);
    if (winner === null) {
      // no line: most open threes wins; equal → draw
      const best = Math.max(...teamIds.map(score));
      const top = teamIds.filter((t) => score(t) === best);
      if (top.length === 1 && best > 0) { this.winnerTeam = top[0]; this.winnerSlot = this.order.find((s) => this.teams[s] === top[0])!; }
      else { this.winnerTeam = null; this.winnerSlot = null; }
    } else { this.winnerSlot = winner; this.winnerTeam = this.teams[winner]; }
    const wt = this.winnerTeam;
    const tp: Record<number, number> = {};
    for (const t of teamIds) {
      const sc = (x: number) => (x === wt ? 1e9 : score(x));
      tp[t] = 1 + teamIds.filter((o) => sc(o) > sc(t)).length;
    }
    this.place = this.teams.map((t) => tp[t]);
    if (this.winnerSlot !== null && line) {
      const cells = line.map((i) => [i % b.cols, Math.floor(i / b.cols)] as [number, number]);
      this.emit({ t: r3(this.t), type: 'win', player: this.winnerSlot, team: wt!, line: cells, reason });
      this.highlights.push({ t: r3(this.t), label: reason === 'gifted_line' ? `A pop hands ${this.name(this.winnerSlot)} four in a row` : `${this.name(this.winnerSlot)} lines up four`, intensity: 1 });
    } else if (this.winnerSlot !== null) {
      this.emit({ t: r3(this.t), type: 'win', player: this.winnerSlot, team: wt!, line: [], reason });
      this.highlights.push({ t: r3(this.t), label: `${this.name(this.winnerSlot)} wins on open lines`, intensity: 0.9 });
    } else this.highlights.push({ t: r3(this.t), label: 'Drawn tower', intensity: 0.8 });
    this.emit({ t: r3(this.t), type: 'end', reason, winner: this.winnerSlot });
    this.finished = true;
    this.span(END_SEC, QuadDropPhase.Ended);
  }

  frame(): number[] { const a = this.frames.all; return a.length ? a[a.length - 1].slice() : []; }
  drainFrames(): number[][] { return this.frames.drain(); }
  drainEvents(): GameEvent[] { return this.ev.drain(); }

  finish(): GameReplay {
    if (this.replay) return this.replay;
    let guard = 0;
    while (!this.finished && guard++ < 5000) { this.advance(); if (this.win) this.closeWindow(); }
    const teamIds = [...new Set(this.teams)].sort((a, b) => a - b);
    const b = this.board;
    const teamScores = teamIds.map((t) => (t === this.winnerTeam ? 1 : 0));
    const stats = this.cfg.participants.map((_, i) => ({
      discs: b.discsOf(i), drops: this.stats[i].drops, pops: this.stats[i].pops, popsLeft: this.pops[i], blocks: this.stats[i].blocks,
      threats: this.stats[i].threats, doubleThreats: this.stats[i].doubleThreats, openThrees: b.threes(this.teams[i]),
      fallbackWindows: this.windows.filter((w) => w.fallback.includes(i)).length,
    }));
    const stateStr = [r3(this.t), this.reason, this.winnerSlot, this.turn, Array.from(b.cells).join('.'), this.ev.all.length, this.frames.all.length].join('|');
    this.replay = {
      game: 'quaddrop', rulesVersion: QUADDROP_RULES_VERSION, modeId: this.cfg.modeId, venue: this.cfg.venue, seed: this.cfg.seed >>> 0,
      participants: this.cfg.participants.map((p, i) => ({ id: p.id, name: p.name, ownerName: p.ownerName, team: this.teams[i], kind: p.kind, loadout: toQuadDropLoadout(p.loadout) })),
      hz: QUADDROP_REPLAY_HZ, stride: QUADDROP_FRAME_STRIDE, frames: this.frames.all, events: this.ev.all,
      highlights: this.highlights.slice().sort((a, b) => a.t - b.t), windows: this.windows,
      result: { winnerTeam: this.winnerTeam, reason: this.reason, placements: this.place, teamScores, duration: r3(this.t), stats, checksum: fnv1a(stateStr) },
    };
    const extra = this.replay as unknown as Record<string, unknown>;
    extra.seats = this.order;
    extra.board = { cols: b.cols, rows: b.rows, blockers: this.blockers };
    extra.turns = this.turn;
    return this.replay;
  }
}
