/** CHESS: GameMatch implementation. One decision window per move of the side to move; 10 Hz state timeline. */
import { fnv1a, mulberry32 } from '../../rng';
import { EventLog, FrameLog, isObj, r3, unknownKeys } from '../common';
import type { DecisionWindow, GameEvent, GameMatch, GameReplay, Participant } from '../types';
import { BLACK, FLAG_CASTLE, FLAG_EP, KING, PAWN, PIECE_NAMES, Position, QUEEN, ROOK, START_FEN, WHITE, mFlag, mFrom, mPromo, mTo, resolveMove, sq64 } from './board';
import { chooseMove } from './engine';
import { toChessLoadout, toChessStrategy } from './catalog';
import {
  CHESS_ADJUDICATION_LEAD, CHESS_FRAME_STRIDE, CHESS_GLOBAL_FIELDS, CHESS_MAX_PLIES, CHESS_REPLAY_HZ, CHESS_RULES_VERSION,
  ChessPhase, type ChessEvent, type ChessStrategy,
} from './types';

const FRAME_DT = 1 / CHESS_REPLAY_HZ;
const INTRO_SEC = 1.6, MOVE_SEC = 1.5, CAPTURE_SEC = 0.45, CHECK_SEC = 0.35, END_SEC = 3.5;
const VALUE = [0, 1, 3, 3, 5, 9, 0];

/** Validates the raw action shape and resolves it against the legal moves of `pos`. */
export function parseChessAction(raw: unknown, pos: Position, legal: number[]): { ok: true; move: number } | { ok: false; error: string } {
  let text: unknown = raw;
  if (isObj(raw)) {
    const uk = unknownKeys(raw, ['move', 'uci', 'san']);
    if (uk) return { ok: false, error: uk };
    text = raw.move ?? raw.uci ?? raw.san;
    if (text === undefined) return { ok: false, error: 'action must be {"move": "<uci or san>"}, e.g. {"move":"e2e4"} or {"move":"Nf3"}' };
  }
  if (typeof text !== 'string' || !text.trim()) return { ok: false, error: 'action must be {"move": "<uci or san>"}, e.g. {"move":"e2e4"} or {"move":"Nf3"}' };
  if (text.length > 16) return { ok: false, error: 'move text is too long (use UCI like "e2e4" or SAN like "Nf3")' };
  const m = resolveMove(pos, text, legal);
  if (m === null) return { ok: false, error: `"${text}" is not a legal move here. Legal moves are listed in legal_actions.moves (UCI like "e2e4" or SAN like "Nf3").` };
  return { ok: true, move: m };
}

export class ChessMatch implements GameMatch {
  readonly hz = CHESS_REPLAY_HZ;
  readonly stride = CHESS_FRAME_STRIDE;
  private pos = Position.fromFen(START_FEN);
  private white: number;
  private teams: number[];
  private strat: ChessStrategy[];
  private seed: number;
  private ply = 0;
  private reps = new Map<string, number>();
  private sans: string[] = [];
  private ucis: string[] = [];
  private last: { from: number; to: number; uci: string; san: string } | null = null;
  private legalCache: { ply: number; moves: number[] } | null = null;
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
  private reason = 'checkmate';
  private result: number[] = [0, 0];
  private stats: { moves: number; captures: number; checks: number; castled: boolean; promotions: number; captured: number }[];
  private replay: GameReplay | null = null;

  constructor(private cfg: { seed: number; modeId: string; venue?: string; participants: Participant[] }) {
    const ps = cfg.participants;
    if (ps.length !== 2) throw new Error('chess requires exactly 2 participants');
    this.seed = cfg.seed >>> 0;
    this.teams = ps.map((p, i) => (Number.isInteger(p.team) ? p.team : i));
    this.strat = ps.map((p) => toChessStrategy(p.strategy));
    this.white = mulberry32(this.seed ^ 0xc4e55c4e)() < 0.5 ? 0 : 1;
    this.stats = ps.map(() => ({ moves: 0, captures: 0, checks: 0, castled: false, promotions: 0, captured: 0 }));
    this.reps.set(this.pos.key(), 1);
    this.emit({ t: 0, type: 'start', white: this.white, black: 1 - this.white });
    this.span(INTRO_SEC, ChessPhase.Intro);
    this.beginTurn();
  }

  get done() { return this.finished; }
  get time() { return r3(this.t); }
  get window() { return this.win; }
  /** turn based: only the side to move has a window */
  actingSlots(): number[] { return this.win ? [this.actor] : []; }
  /** [white slot, black slot] for live viewers */
  get seatList(): number[] { return [this.white, 1 - this.white]; }
  private get actor() { return this.pos.side === WHITE ? this.white : 1 - this.white; }
  private colorOf(slot: number): 'white' | 'black' { return slot === this.white ? 'white' : 'black'; }
  private legal(): number[] {
    if (!this.legalCache || this.legalCache.ply !== this.ply) this.legalCache = { ply: this.ply, moves: this.pos.legal() };
    return this.legalCache.moves;
  }

  // ------------------------------------------------------------------ timeline
  private emit(e: ChessEvent) { this.ev.push(e as unknown as GameEvent); }
  private writeFrame(phase: ChessPhase): number[] {
    const f: number[] = new Array(2 * CHESS_FRAME_STRIDE + CHESS_GLOBAL_FIELDS);
    const [mw, mb] = this.pos.material();
    const checkSide = !this.finished || this.reason === 'checkmate' ? (this.pos.inCheck() ? this.pos.side : 0) : 0;
    for (let s = 0; s < 2; s++) {
      const o = s * CHESS_FRAME_STRIDE;
      const isW = s === this.white;
      f[o] = isW ? 0 : 1;
      f[o + 1] = !this.finished && phase === ChessPhase.Play && this.actor === s ? 1 : 0;
      f[o + 2] = isW ? mw : mb;
      f[o + 3] = checkSide === (isW ? WHITE : BLACK) ? 1 : 0;
      f[o + 4] = this.result[s];
    }
    const g = 2 * CHESS_FRAME_STRIDE;
    const sq = this.pos.squares();
    for (let i = 0; i < 64; i++) f[g + i] = sq[i];
    f[g + 64] = this.ply;
    f[g + 65] = this.last ? this.last.from : -1;
    f[g + 66] = this.last ? this.last.to : -1;
    f[g + 67] = phase;
    f[g + 68] = checkSide ? sq64(checkSide === WHITE ? this.pos.kw : this.pos.kb) : -1;
    f[g + 69] = this.pos.half;
    return f;
  }
  private span(sec: number, phase: ChessPhase) {
    const t0 = this.t, t1 = t0 + sec;
    let k = Math.ceil(t0 * CHESS_REPLAY_HZ - 1e-6);
    if (this.frames.all.length === 0) k = 0;
    const f = this.writeFrame(phase);
    for (; k * FRAME_DT < t1 - 1e-6; k++) this.frames.push(f.slice());
    this.t = t1;
  }

  private beginTurn() {
    this.emit({ t: r3(this.t), type: 'turn', player: this.actor, color: this.colorOf(this.actor), ply: this.ply });
  }

  advance(): void {
    if (this.win || this.finished) return;
    this.win = { index: this.winIndex, gameTime: r3(this.t) };
    this.pending = null;
    this.emit({ t: r3(this.t), type: 'window', index: this.winIndex, player: this.actor });
  }

  observe(slot: number): Record<string, unknown> {
    if (slot !== 0 && slot !== 1) return { error: 'unknown slot' };
    const p = this.pos;
    const [mw, mb] = p.material();
    const opp = 1 - slot;
    const fen = p.fen();
    const parts = fen.split(' ');
    return {
      game: 'chess', mode: this.cfg.modeId, t: r3(this.t), window: this.win?.index ?? null,
      ply: this.ply, move_number: p.full, max_plies: CHESS_MAX_PLIES, plies_left: Math.max(0, CHESS_MAX_PLIES - this.ply),
      your_turn: !this.finished && this.actor === slot,
      you: { slot, team: this.teams[slot], color: this.colorOf(slot) },
      opponent: { slot: opp, name: this.cfg.participants[opp].name, color: this.colorOf(opp) },
      side_to_move: p.side === WHITE ? 'white' : 'black',
      fen, board: p.ascii(), board_note: "rank 8 first, file a first; uppercase = white, lowercase = black, '.' = empty",
      in_check: !this.finished && p.inCheck(),
      last_move: this.last ? { uci: this.last.uci, san: this.last.san } : null,
      moves_san: this.sans.slice(),
      material: { white: mw, black: mb },
      castling: parts[2], en_passant: parts[3] === '-' ? null : parts[3], halfmove_clock: p.half,
      repetitions: this.reps.get(p.key()) ?? 1,
      legal_moves: this.finished ? 0 : this.legal().length,
      ...(this.finished ? { result: { winner: this.winner, reason: this.reason } } : {}),
    };
  }

  legalActions(slot: number): Record<string, unknown> {
    if (this.finished || slot !== this.actor) return { your_turn: false, moves: [], note: 'wait for your turn' };
    const legal = this.legal();
    const moves = legal.map((m) => ({ uci: this.pos.uci(m), san: this.pos.san(m, legal) }));
    return {
      your_turn: true, color: this.colorOf(slot), in_check: this.pos.inCheck(), count: moves.length, moves,
      format: '{"move":"<uci>"} e.g. {"move":"e2e4"}; SAN like {"move":"Nf3"} is accepted too',
      example: { move: moves[0]?.uci ?? '' },
    };
  }

  submit(slot: number, raw: unknown): { ok: true } | { ok: false; error: string } {
    if (!this.win) return { ok: false, error: 'no decision window is open' };
    if (slot !== 0 && slot !== 1) return { ok: false, error: 'unknown slot' };
    if (slot !== this.actor) return { ok: false, error: `it is not your turn (${this.colorOf(this.actor)} to move)` };
    const v = parseChessAction(raw, this.pos, this.legal());
    if (!v.ok) return v;
    this.pending = v.move;
    return { ok: true };
  }

  /** builtin move for the acting slot (seeded per ply: submissions never shift any random stream) */
  private builtin(slot: number): number {
    const rng = mulberry32((this.seed * 2246822519 + (this.ply + 1) * 3266489917 + slot * 668265263) >>> 0);
    return chooseMove(this.pos, this.strat[slot].preset, rng, this.ply, this.reps) ?? this.legal()[0];
  }

  closeWindow(): void {
    if (!this.win) return;
    const slot = this.actor;
    const sub = this.pending;
    const m = sub ?? this.builtin(slot);
    this.windows.push({ index: this.win.index, t: this.win.gameTime, actions: { [slot]: { move: this.pos.uci(m) } }, fallback: sub !== null ? [] : [slot] });
    this.win = null;
    this.winIndex++;
    this.pending = null;
    this.play(slot, m, sub === null);
  }

  private play(slot: number, m: number, fallback: boolean) {
    const p = this.pos;
    const legal = this.legal();
    const san = p.san(m, legal), uci = p.uci(m);
    const from = mFrom(m), to = mTo(m), flag = mFlag(m), promo = mPromo(m);
    const piece = p.b[from];
    const cap = p.captured(m);
    const capSq = flag & FLAG_EP ? to - 16 * p.side : to;
    const castle = flag & FLAG_CASTLE ? (to > from ? 'K' : 'Q') : '';
    p.make(m);
    this.ply++;
    const check = p.inCheck();
    const mate = check && !p.hasLegal();
    const name = this.cfg.participants[slot].name;
    const st = this.stats[slot];
    st.moves++;
    if (cap) { st.captures++; st.captured += VALUE[Math.abs(cap)]; }
    if (check) st.checks++;
    if (castle) st.castled = true;
    if (promo) st.promotions++;
    this.sans.push(san); this.ucis.push(uci);
    this.last = { from: sq64(from), to: sq64(to), uci, san };
    const key = p.key();
    this.reps.set(key, (this.reps.get(key) ?? 0) + 1);
    const t = r3(this.t);
    this.emit({
      t, type: 'move', player: slot, color: this.colorOf(slot), ply: this.ply, uci, san, from: sq64(from), to: sq64(to), piece,
      captured: cap, capSq: sq64(capSq), promo: promo ? promo * Math.sign(piece) : 0, castle, check, mate, fallback,
    });
    if (cap) {
      this.emit({ t, type: 'capture', player: slot, piece: cap, square: sq64(capSq), value: VALUE[Math.abs(cap)] });
      const ct = Math.abs(cap);
      if (ct === QUEEN) this.highlights.push({ t, label: `${name} captures the queen (${san})`, intensity: 0.85 });
      else if (ct === ROOK) this.highlights.push({ t, label: `${name} wins a rook (${san})`, intensity: 0.55 });
    }
    if (promo) {
      this.emit({ t, type: 'promotion', player: slot, piece: promo * Math.sign(piece), square: sq64(to) });
      this.highlights.push({ t, label: `${name} promotes to a ${PIECE_NAMES[promo]}`, intensity: 0.7 });
    }
    if (castle && Math.abs(piece) === KING) this.highlights.push({ t, label: `${name} castles ${castle === 'K' ? 'kingside' : 'queenside'}`, intensity: 0.2 });
    if (check && !mate) {
      this.emit({ t, type: 'check', player: 1 - slot, square: sq64(p.side === WHITE ? p.kw : p.kb) });
      this.highlights.push({ t, label: `Check! ${san}`, intensity: 0.35 });
    }
    void PAWN;
    // ---- end conditions
    if (mate) return this.end(slot, 'checkmate', MOVE_SEC + CAPTURE_SEC);
    if (!p.hasLegal()) return this.end(null, 'stalemate', MOVE_SEC);
    if (p.insufficient()) return this.end(null, 'insufficient_material', MOVE_SEC);
    if ((this.reps.get(key) ?? 0) >= 3) return this.end(null, 'threefold', MOVE_SEC);
    if (p.half >= 100) return this.end(null, 'fifty_move', MOVE_SEC);
    if (this.ply >= CHESS_MAX_PLIES) {
      const [mw, mb] = p.material();
      const lead = mw - mb;
      if (Math.abs(lead) >= CHESS_ADJUDICATION_LEAD) return this.end(lead > 0 ? this.white : 1 - this.white, 'adjudication', MOVE_SEC);
      return this.end(null, 'adjudication_draw', MOVE_SEC);
    }
    this.span(MOVE_SEC + (cap ? CAPTURE_SEC : 0) + (check ? CHECK_SEC : 0), ChessPhase.Play);
    this.beginTurn();
  }

  private end(winner: number | null, reason: string, settle: number) {
    // the final move settles on the board before the result
    this.span(settle, ChessPhase.Play);
    this.winner = winner;
    this.reason = reason;
    this.finished = true;
    const t = r3(this.t);
    const LABEL: Record<string, string> = {
      checkmate: 'checkmate', stalemate: 'Stalemate: draw', insufficient_material: 'Insufficient material: draw', threefold: 'Threefold repetition: draw',
      fifty_move: '50 move rule: draw', adjudication: 'wins on adjudication', adjudication_draw: 'Move limit: drawn on material',
    };
    if (winner !== null) {
      this.result = [winner === 0 ? 1 : 2, winner === 1 ? 1 : 2];
      this.emit({ t, type: 'win', player: winner, team: this.teams[winner], reason });
      const nm = this.cfg.participants[winner].name;
      this.highlights.push({ t, label: reason === 'checkmate' ? `Checkmate! ${nm} wins (${this.sans[this.sans.length - 1]})` : `${nm} ${LABEL[reason]}`, intensity: 1 });
    } else {
      this.result = [3, 3];
      this.emit({ t, type: 'draw', reason });
      this.highlights.push({ t, label: LABEL[reason] ?? 'Draw', intensity: 0.8 });
    }
    this.emit({ t, type: 'end', reason, winner });
    this.span(END_SEC, ChessPhase.Ended);
  }

  frame(): number[] { const a = this.frames.all; return a.length ? a[a.length - 1].slice() : []; }
  drainFrames(): number[][] { return this.frames.drain(); }
  drainEvents(): GameEvent[] { return this.ev.drain(); }

  finish(): GameReplay {
    if (this.replay) return this.replay;
    let guard = 0;
    while (!this.finished && guard++ < 2000) { this.advance(); if (this.win) this.closeWindow(); }
    const teamIds = [...new Set(this.teams)].sort((a, b) => a - b);
    const winnerTeam = this.winner === null ? null : this.teams[this.winner];
    const teamScores = teamIds.map((tm) => (winnerTeam === null ? 0.5 : tm === winnerTeam ? 1 : 0));
    const placements = this.winner === null ? [1, 1] : [this.winner === 0 ? 1 : 2, this.winner === 1 ? 1 : 2];
    const [mw, mb] = this.pos.material();
    const stats = this.cfg.participants.map((_, i) => ({
      color: this.colorOf(i), moves: this.stats[i].moves, captures: this.stats[i].captures, materialWon: this.stats[i].captured,
      material: i === this.white ? mw : mb, checks: this.stats[i].checks, castled: this.stats[i].castled, promotions: this.stats[i].promotions,
      fallbackWindows: this.windows.filter((w) => w.fallback.includes(i)).length,
    }));
    const stateStr = [r3(this.t), this.reason, this.winner, this.ply, this.ucis.join(' '), this.pos.fen(), this.ev.all.length, this.frames.all.length].join('|');
    this.replay = {
      game: 'chess', rulesVersion: CHESS_RULES_VERSION, modeId: this.cfg.modeId, venue: this.cfg.venue, seed: this.seed,
      participants: this.cfg.participants.map((p, i) => ({ id: p.id, name: p.name, ownerName: p.ownerName, team: this.teams[i], kind: p.kind, loadout: toChessLoadout(p.loadout) })),
      hz: CHESS_REPLAY_HZ, stride: CHESS_FRAME_STRIDE, frames: this.frames.all, events: this.ev.all,
      highlights: this.highlights.slice().sort((a, b) => a.t - b.t), windows: this.windows,
      result: { winnerTeam, reason: this.reason, placements, teamScores, duration: r3(this.t), stats, checksum: fnv1a(stateStr) },
    };
    const extra = this.replay as unknown as Record<string, unknown>;
    extra.seats = this.seatList;
    extra.white = this.white;
    extra.moves = this.sans.slice();
    extra.uci = this.ucis.slice();
    extra.finalFen = this.pos.fen();
    return this.replay;
  }
}
