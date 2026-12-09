/** DOTS AND BOXES: GameMatch implementation. One decision window per line of the player to move; 10 Hz timeline. */
import { fnv1a, mulberry32 } from '../../rng';
import { EventLog, FrameLog, isObj, r3, unknownKeys } from '../common';
import type { DecisionWindow, GameEvent, GameMatch, GameReplay, Participant } from '../types';
import { DotsGrid, dotsDecide } from './board';
import { toDotsLoadout, toDotsStrategy } from './catalog';
import {
  DOTS_FRAME_STRIDE, DOTS_HEADER, DOTS_REPLAY_HZ, DOTS_RULES_VERSION, DOTS_SIZES, DotsPhase, type DotsEvent, type DotsStrategy,
} from './types';

const FRAME_DT = 1 / DOTS_REPLAY_HZ;
const INTRO_SEC = 1.4, LINE_SEC = 0.75, BOX_SEC = 0.32, CHAIN_SEC = 0.5, END_SEC = 3.5;

/** Validates the raw action shape and resolves the line index on grid g. */
export function parseDotsAction(raw: unknown, g: DotsGrid): { ok: true; line: number } | { ok: false; error: string } {
  let text: unknown = raw;
  if (isObj(raw)) {
    const uk = unknownKeys(raw, ['line']);
    if (uk) return { ok: false, error: uk };
    text = raw.line;
  }
  if (typeof text !== 'string' || !text.trim()) return { ok: false, error: 'action must be {"line": "h-r-c" | "v-r-c"}, e.g. {"line":"h-0-3"}' };
  const i = g.parseLine(text);
  if (i < 0) return { ok: false, error: `"${text.slice(0, 20)}" is not a line on this ${g.rows}x${g.cols} board (h-r-c: r 0..${g.rows}, c 0..${g.cols - 1}; v-r-c: r 0..${g.rows - 1}, c 0..${g.cols})` };
  if (!g.isOpen(i)) return { ok: false, error: `line ${g.lineId(i)} is already drawn` };
  return { ok: true, line: i };
}

export class DotsMatch implements GameMatch {
  readonly hz = DOTS_REPLAY_HZ;
  readonly stride = DOTS_FRAME_STRIDE;
  private n: number;
  private g: DotsGrid;
  private teams: number[];
  private strat: DotsStrategy[];
  private seed: number;
  private actor = 0;
  private turn = 0;
  private moves = 0;
  private streak = 0;
  private lastLine = -1;
  private score: number[];
  private place: number[];
  private log: { player: number; line: string; boxes: number }[] = [];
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
  private reason = 'all_boxes';
  private stats: { lines: number; boxes: number; given: number; doubles: number; longest: number; sacrifices: number }[];
  private replay: GameReplay | null = null;

  constructor(private cfg: { seed: number; modeId: string; venue?: string; participants: Participant[] }) {
    const ps = cfg.participants;
    this.n = ps.length;
    if (this.n < 2 || this.n > 4) throw new Error('dotsboxes requires 2..4 participants');
    const size = DOTS_SIZES[cfg.modeId] ?? (this.n === 2 ? DOTS_SIZES['1v1'] : DOTS_SIZES.ffa4);
    this.g = new DotsGrid(size.rows, size.cols);
    this.seed = cfg.seed >>> 0;
    this.teams = ps.map((p, i) => (Number.isInteger(p.team) ? p.team : i));
    this.strat = ps.map((p) => toDotsStrategy(p.strategy));
    this.score = ps.map(() => 0);
    this.place = ps.map(() => 0);
    this.stats = ps.map(() => ({ lines: 0, boxes: 0, given: 0, doubles: 0, longest: 0, sacrifices: 0 }));
    this.emit({ t: 0, type: 'start', rows: size.rows, cols: size.cols, players: this.n });
    this.span(INTRO_SEC, DotsPhase.Intro);
    this.beginTurn();
  }

  get done() { return this.finished; }
  get time() { return r3(this.t); }
  get window() { return this.win; }
  actingSlots(): number[] { return this.win ? [this.actor] : []; }
  get seatList(): number[] { return this.cfg.participants.map((_, i) => i); }

  // ------------------------------------------------------------------ timeline
  private emit(e: DotsEvent) { this.ev.push(e as unknown as GameEvent); }
  private writeFrame(phase: DotsPhase): number[] {
    const g = this.g;
    const f: number[] = new Array(this.n * DOTS_FRAME_STRIDE + DOTS_HEADER + g.L + g.B);
    for (let s = 0; s < this.n; s++) {
      const o = s * DOTS_FRAME_STRIDE;
      f[o] = this.score[s];
      f[o + 1] = !this.finished && phase === DotsPhase.Play && this.actor === s ? 1 : 0;
      f[o + 2] = this.place[s];
      f[o + 3] = this.actor === s ? this.streak : 0;
    }
    const h = this.n * DOTS_FRAME_STRIDE;
    f[h] = g.rows; f[h + 1] = g.cols; f[h + 2] = this.turn; f[h + 3] = this.lastLine; f[h + 4] = phase; f[h + 5] = this.moves;
    const lo = h + DOTS_HEADER;
    for (let i = 0; i < g.L; i++) f[lo + i] = g.lines[i];
    const bo = lo + g.L;
    for (let b = 0; b < g.B; b++) f[bo + b] = g.owner[b];
    return f;
  }
  private span(sec: number, phase: DotsPhase) {
    const t0 = this.t, t1 = t0 + sec;
    let k = Math.ceil(t0 * DOTS_REPLAY_HZ - 1e-6);
    if (this.frames.all.length === 0) k = 0;
    const f = this.writeFrame(phase);
    for (; k * FRAME_DT < t1 - 1e-6; k++) this.frames.push(f.slice());
    this.t = t1;
  }
  private beginTurn() {
    this.turn++;
    this.streak = 0;
    this.emit({ t: r3(this.t), type: 'turn', player: this.actor, turn: this.turn });
  }

  advance(): void {
    if (this.win || this.finished) return;
    this.win = { index: this.winIndex, gameTime: r3(this.t) };
    this.pending = null;
    this.emit({ t: r3(this.t), type: 'window', index: this.winIndex, player: this.actor });
  }

  observe(slot: number): Record<string, unknown> {
    if (!Number.isInteger(slot) || slot < 0 || slot >= this.n) return { error: 'unknown slot' };
    const g = this.g;
    const grid = <T,>(fn: (b: number) => T) => Array.from({ length: g.rows }, (_, r) => Array.from({ length: g.cols }, (_, c) => fn(r * g.cols + c)));
    const open: string[] = [], drawn: { line: string; by: number }[] = [], comp: string[] = [], safe: string[] = [];
    for (let i = 0; i < g.L; i++) {
      if (g.lines[i] >= 0) { drawn.push({ line: g.lineId(i), by: g.lines[i] }); continue; }
      open.push(g.lineId(i));
      if (g.completes(i)) comp.push(g.lineId(i)); else if (g.isSafe(i)) safe.push(g.lineId(i));
    }
    return {
      game: 'dotsboxes', mode: this.cfg.modeId, t: r3(this.t), window: this.win?.index ?? null, rows: g.rows, cols: g.cols,
      turn: this.turn, your_turn: !this.finished && this.actor === slot, acting_player: this.finished ? null : this.actor,
      you: { slot, team: this.teams[slot], score: this.score[slot] },
      players: this.cfg.participants.map((p, i) => ({ slot: i, name: p.name, team: this.teams[i], score: this.score[i], is_you: i === slot })),
      open_lines: open, drawn_lines: drawn,
      boxes: grid((b) => (g.owner[b] >= 0 ? g.owner[b] : null)), box_sides: grid((b) => g.sides[b]),
      completes_box: comp, safe_lines: safe, boxes_left: g.boxesLeft(), streak: this.streak,
      last_line: this.lastLine >= 0 ? { line: g.lineId(this.lastLine), by: g.lines[this.lastLine], boxes: this.log[this.log.length - 1]?.boxes ?? 0 } : null,
      recent: this.log.slice(-10),
    };
  }

  legalActions(slot: number): Record<string, unknown> {
    if (this.finished || slot !== this.actor) return { your_turn: false, lines: [], note: 'wait for your turn' };
    const g = this.g;
    const lines: string[] = [], comp: string[] = [], safe: string[] = [];
    for (let i = 0; i < g.L; i++) if (g.lines[i] < 0) { lines.push(g.lineId(i)); if (g.completes(i)) comp.push(g.lineId(i)); else if (g.isSafe(i)) safe.push(g.lineId(i)); }
    const ex = comp[0] ?? safe[0] ?? lines[0];
    return { your_turn: true, count: lines.length, lines, completes_box: comp, safe_lines: safe, format: '{"line":"h-r-c"} or {"line":"v-r-c"}', example: { line: ex } };
  }

  submit(slot: number, raw: unknown): { ok: true } | { ok: false; error: string } {
    if (!this.win) return { ok: false, error: 'no decision window is open' };
    if (!Number.isInteger(slot) || slot < 0 || slot >= this.n) return { ok: false, error: 'unknown slot' };
    if (slot !== this.actor) return { ok: false, error: `it is not your turn (acting player is slot ${this.actor})` };
    const v = parseDotsAction(raw, this.g);
    if (!v.ok) return v;
    this.pending = v.line;
    return { ok: true };
  }

  private builtin(slot: number): number {
    const rng = mulberry32((this.seed * 2654435761 + (this.moves + 1) * 2246822519 + slot * 3266489917) >>> 0);
    return dotsDecide(this.strat[slot].preset, this.g, rng, this.n);
  }

  closeWindow(): void {
    if (!this.win) return;
    const slot = this.actor;
    const sub = this.pending;
    const line = sub ?? this.builtin(slot);
    this.windows.push({ index: this.win.index, t: this.win.gameTime, actions: { [slot]: { line: this.g.lineId(line) } }, fallback: sub !== null ? [] : [slot] });
    this.win = null;
    this.winIndex++;
    this.pending = null;
    this.drawLine(slot, line, sub === null);
  }

  private drawLine(slot: number, line: number, fallback: boolean) {
    const g = this.g;
    const id = g.lineId(line);
    const wasSafe = g.isSafe(line);
    const done = g.draw(line, slot);
    this.moves++;
    this.lastLine = line;
    const st = this.stats[slot];
    st.lines++;
    // boxes now available to the next player (a handout) when this line completed nothing
    const gives = done.length ? 0 : wasSafe ? 0 : g.clone().takeAll(0);
    if (gives) { st.given += gives; st.sacrifices++; }
    const t = r3(this.t);
    this.emit({ t, type: 'line', player: slot, line: id, index: line, boxes: done.length, fallback, gives });
    this.log.push({ player: slot, line: id, boxes: done.length });
    const name = this.cfg.participants[slot].name;
    if (done.length) {
      for (const b of done) {
        this.streak++;
        this.score[slot]++;
        st.boxes++;
        this.emit({ t, type: 'box', player: slot, box: b, r: Math.floor(b / g.cols), c: b % g.cols, streak: this.streak });
      }
      if (done.length === 2) { st.doubles++; this.emit({ t, type: 'double', player: slot, line: id }); }
      if (this.streak > st.longest) st.longest = this.streak;
      if (this.streak === 5) this.highlights.push({ t, label: `${name} runs a 5 box chain`, intensity: 0.7 });
      else if (this.streak === 8) this.highlights.push({ t, label: `${name} sweeps 8 boxes in one turn`, intensity: 0.85 });
    } else if (gives >= 3) this.highlights.push({ t, label: `${name} is forced to open a ${gives} box chain`, intensity: 0.45 });
    if (!g.boxesLeft()) {
      this.span(LINE_SEC + BOX_SEC * done.length, DotsPhase.Play);
      return this.end();
    }
    if (done.length) {
      // another turn for the same player
      this.span(LINE_SEC * 0.8 + BOX_SEC * done.length, DotsPhase.Play);
      return;
    }
    this.span(LINE_SEC, DotsPhase.Play);
    this.closeStreak();
    this.actor = (this.actor + 1) % this.n;
    this.beginTurn();
  }

  /** the previous player's turn ended: report a long capture run */
  private closeStreak() {
    if (this.streak >= 3) {
      const p = this.actor;
      this.emit({ t: r3(this.t), type: 'chain', player: p, length: this.streak });
      if (this.streak >= 4 && this.streak < 5) this.highlights.push({ t: r3(this.t), label: `${this.cfg.participants[p].name} takes a ${this.streak} box chain`, intensity: 0.55 });
      this.span(CHAIN_SEC, DotsPhase.Play);
    }
  }

  private end() {
    this.closeStreak();
    this.finished = true;
    const best = Math.max(...this.score);
    const tops = this.score.map((s, i) => (s === best ? i : -1)).filter((i) => i >= 0);
    this.place = this.score.map((s) => 1 + this.score.filter((o) => o > s).length);
    const t = r3(this.t);
    if (tops.length === 1) {
      this.winner = tops[0];
      this.reason = 'all_boxes';
      this.emit({ t, type: 'win', player: this.winner, team: this.teams[this.winner], reason: this.reason, score: best });
      this.highlights.push({ t, label: `${this.cfg.participants[this.winner].name} wins ${this.score.join(' : ')}`, intensity: 1 });
    } else {
      this.winner = null;
      this.reason = 'tie';
      this.emit({ t, type: 'draw', reason: 'tie' });
      this.highlights.push({ t, label: `Shared top score: ${this.score.join(' : ')}`, intensity: 0.8 });
    }
    this.emit({ t, type: 'end', reason: this.reason, winner: this.winner });
    this.span(END_SEC, DotsPhase.Ended);
  }

  frame(): number[] { const a = this.frames.all; return a.length ? a[a.length - 1].slice() : []; }
  drainFrames(): number[][] { return this.frames.drain(); }
  drainEvents(): GameEvent[] { return this.ev.drain(); }

  finish(): GameReplay {
    if (this.replay) return this.replay;
    let guard = 0;
    while (!this.finished && guard++ < 1000) { this.advance(); if (this.win) this.closeWindow(); }
    const teamIds = [...new Set(this.teams)].sort((a, b) => a - b);
    const winnerTeam = this.winner === null ? null : this.teams[this.winner];
    const teamScores = teamIds.map((tm) => this.teams.reduce((a, x, i) => a + (x === tm ? this.score[i] : 0), 0));
    const stats = this.cfg.participants.map((_, i) => ({
      boxes: this.score[i], lines: this.stats[i].lines, longestChain: this.stats[i].longest, doubleBoxes: this.stats[i].doubles,
      boxesGiven: this.stats[i].given, handouts: this.stats[i].sacrifices, fallbackWindows: this.windows.filter((w) => w.fallback.includes(i)).length,
    }));
    const g = this.g;
    const stateStr = [r3(this.t), this.reason, this.winner, this.moves, Array.from(g.lines).join('.'), Array.from(g.owner).join('.'), this.ev.all.length, this.frames.all.length].join('|');
    this.replay = {
      game: 'dotsboxes', rulesVersion: DOTS_RULES_VERSION, modeId: this.cfg.modeId, venue: this.cfg.venue, seed: this.seed,
      participants: this.cfg.participants.map((p, i) => ({ id: p.id, name: p.name, ownerName: p.ownerName, team: this.teams[i], kind: p.kind, loadout: toDotsLoadout(p.loadout) })),
      hz: DOTS_REPLAY_HZ, stride: DOTS_FRAME_STRIDE, frames: this.frames.all, events: this.ev.all,
      highlights: this.highlights.slice().sort((a, b) => a.t - b.t), windows: this.windows,
      result: { winnerTeam, reason: this.reason, placements: this.place.slice(), teamScores, duration: r3(this.t), stats, checksum: fnv1a(stateStr) },
    };
    const extra = this.replay as unknown as Record<string, unknown>;
    extra.rows = g.rows;
    extra.cols = g.cols;
    extra.seats = this.seatList;
    return this.replay;
  }
}
