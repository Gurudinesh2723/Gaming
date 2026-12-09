/**
 * PROXPLAY POKER: GameMatch implementation (no limit Texas Hold'em, 2..6 players, match internal chips).
 * Turn based: a decision window opens only for the acting player. 30 Hz state timeline.
 * Hidden information: hole cards never appear in frames or events before the hand's showdown reveal.
 */
import { fnv1a, mulberry32, type Rng } from '../../rng';
import { EventLog, FrameLog, isObj, r3, unknownKeys } from '../common';
import type { DecisionWindow, GameEvent, GameMatch, GameReplay, Participant } from '../types';
import { FULL_DECK, cardId, evalBest, evalScore, shuffle } from './cards';
import {
  BLIND_LEVELS, POKER_FRAME_STRIDE, POKER_GLOBAL_FIELDS, POKER_MODES, POKER_REPLAY_HZ, POKER_RULES_VERSION, POKER_START_CHIPS,
  PokerLast, PokerPhase, PokerStatus, type PokerAction, type PokerActionType, type PokerEvent, type PokerModeSpec, type PokerStrategy,
} from './types';
import { pokerDecide, type PokerView } from './engine';
import { toPokerLoadout, toPokerStrategy } from './catalog';

const FRAME_DT = 1 / POKER_REPLAY_HZ;
const INTRO_SEC = 1.2, DEAL_SEC = 1.3, THINK_SEC = 0.35, ACTION_SEC = 0.8, STREET_SEC = 1.1, SHOWDOWN_SEC = 2.8, AWARD_SEC = 1.7, GAP_SEC = 0.7, END_SEC = 3;
const STREETS = ['preflop', 'flop', 'turn', 'river', 'showdown'] as const;
const ACTIONS: PokerActionType[] = ['fold', 'check', 'call', 'raise', 'all_in'];

/** Validates the raw action shape (not legality vs state). */
export function parsePokerAction(raw: unknown): { ok: true; action: PokerAction } | { ok: false; error: string } {
  if (typeof raw === 'string') raw = { action: raw };
  if (!isObj(raw)) return { ok: false, error: 'action must be a JSON object like {"action":"call"} or {"action":"raise","amount":120}' };
  const uk = unknownKeys(raw, ['action', 'amount']);
  if (uk) return { ok: false, error: uk };
  let a = typeof raw.action === 'string' ? raw.action.toLowerCase() : raw.action;
  if (a === 'bet') a = 'raise';
  if (a === 'allin' || a === 'all-in' || a === 'shove') a = 'all_in';
  if (typeof a !== 'string' || !ACTIONS.includes(a as PokerActionType)) return { ok: false, error: `action must be one of ${ACTIONS.join('|')} ("bet" is accepted as raise)` };
  if (a === 'raise') {
    const n = raw.amount;
    if (typeof n !== 'number' || !Number.isFinite(n) || !Number.isInteger(n) || n <= 0) return { ok: false, error: 'raise needs "amount": a whole number of chips, the TOTAL bet you raise to on this street (see min_raise_to / max_raise_to)' };
    return { ok: true, action: { action: 'raise', amount: n } };
  }
  if (raw.amount !== undefined) return { ok: false, error: '"amount" is only used with "raise"' };
  return { ok: true, action: { action: a as PokerActionType } };
}

interface PotOut { amount: number; eligible: number[] }

export class PokerMatch implements GameMatch {
  readonly hz = POKER_REPLAY_HZ;
  readonly stride = POKER_FRAME_STRIDE;
  private n: number;
  private spec: PokerModeSpec;
  private teams: number[];
  private strat: PokerStrategy[];
  private external: boolean[];
  private rng: Rng;
  private drng: Rng[];
  private t = 0;
  private win: DecisionWindow | null = null;
  private winIndex = 0;
  private pending: PokerAction | null = null;
  private windows: GameReplay['windows'] = [];
  private ev = new EventLog<GameEvent>();
  private frames = new FrameLog();
  private highlights: GameReplay['highlights'] = [];
  private replay: GameReplay | null = null;
  private finished = false;
  private winner: number | null = null;
  private reason = 'last_stack';
  // table state
  private chips: number[];
  private status: PokerStatus[];
  private bet: number[];
  private contrib: number[];
  private hole: (number[] | null)[];
  private revealed: boolean[];
  private lastAct: PokerLast[];
  private acted: boolean[];
  private canRaise: boolean[];
  private place: number[];
  private board: number[] = [];
  private deck: number[] = [];
  private deckPos = 0;
  private hand = 0;
  private level = -1;
  private button = -1;
  private sbSlot = -1;
  private bbSlot = -1;
  private sb = 0;
  private bb = 0;
  private street = 0;
  private currentBet = 0;
  private minRaise = 0;
  private raises = 0;
  private actor: number | null = null;
  private phase = PokerPhase.Deal;
  private handActions: { player: number; street: string; action: string; amount: number; to: number }[] = [];
  private lastHand: Record<string, unknown> | null = null;
  private handLog: { hand: number; holes: (string[] | null)[]; board: string[]; button: number }[] = [];
  private stats: { handsPlayed: number; handsWon: number; showdowns: number; showdownsWon: number; folds: number; raises: number; calls: number; allIns: number; biggestPot: number; vpip: number }[];
  private vpipHand: boolean[];

  constructor(private cfg: { seed: number; modeId: string; venue?: string; participants: Participant[] }) {
    const ps = cfg.participants;
    this.n = ps.length;
    if (this.n < 2 || this.n > 6) throw new Error('poker requires 2..6 participants');
    this.spec = POKER_MODES[cfg.modeId] ?? POKER_MODES['1v1'];
    this.teams = ps.map((p, i) => (Number.isInteger(p.team) ? p.team : i));
    this.strat = ps.map((p) => toPokerStrategy(p.strategy));
    this.external = ps.map((p) => p.kind === 'external');
    const seed = cfg.seed >>> 0;
    this.rng = mulberry32(seed ^ 0x9e3779b1);
    this.drng = ps.map((_, i) => mulberry32((seed * 2654435761 + 0x5151 * (i + 1)) >>> 0));
    const z = () => ps.map(() => 0);
    this.chips = ps.map(() => POKER_START_CHIPS);
    this.status = ps.map(() => PokerStatus.Active);
    this.bet = z(); this.contrib = z(); this.place = z();
    this.hole = ps.map(() => null);
    this.revealed = ps.map(() => false);
    this.lastAct = ps.map(() => PokerLast.None);
    this.acted = ps.map(() => false);
    this.canRaise = ps.map(() => true);
    this.vpipHand = ps.map(() => false);
    this.stats = ps.map(() => ({ handsPlayed: 0, handsWon: 0, showdowns: 0, showdownsWon: 0, folds: 0, raises: 0, calls: 0, allIns: 0, biggestPot: 0, vpip: 0 }));
    this.span(INTRO_SEC, PokerPhase.Between);
    this.startHand();
  }

  get done() { return this.finished; }
  get time() { return r3(this.t); }
  get window() { return this.win; }
  /** Turn based: only the acting player has a window. */
  actingSlots(): number[] { return this.win && this.actor !== null ? [this.actor] : []; }
  /** seat order for live viewers (seat i = slot i) */
  get seatList(): number[] { return this.cfg.participants.map((_, i) => i); }

  // ------------------------------------------------------------------ timeline
  private emit(e: PokerEvent) { this.ev.push(e as unknown as GameEvent); }
  private writeFrame(phase: PokerPhase): number[] {
    const S = POKER_FRAME_STRIDE;
    const f: number[] = new Array(this.n * S + POKER_GLOBAL_FIELDS);
    for (let s = 0; s < this.n; s++) {
      const o = s * S;
      f[o] = this.chips[s]; f[o + 1] = this.bet[s]; f[o + 2] = this.status[s];
      f[o + 3] = !this.finished && this.actor === s && phase === PokerPhase.Betting ? 1 : 0;
      const h = this.revealed[s] ? this.hole[s] : null; // NEVER write hidden hole cards
      f[o + 4] = h ? h[0] : -1; f[o + 5] = h ? h[1] : -1;
      f[o + 6] = this.lastAct[s]; f[o + 7] = this.place[s];
    }
    const g = this.n * S;
    f[g] = this.hand; f[g + 1] = this.street; f[g + 2] = this.contrib.reduce((a, b) => a + b, 0);
    for (let i = 0; i < 5; i++) f[g + 3 + i] = this.board[i] ?? -1;
    f[g + 8] = this.button; f[g + 9] = this.sb; f[g + 10] = this.bb; f[g + 11] = phase; f[g + 12] = this.currentBet;
    return f;
  }
  private span(sec: number, phase: PokerPhase) {
    this.phase = phase;
    const t0 = this.t, t1 = t0 + sec;
    let k = Math.ceil(t0 * POKER_REPLAY_HZ - 1e-6);
    if (this.frames.all.length === 0) k = 0;
    const f = this.writeFrame(phase);
    for (; k * FRAME_DT < t1 - 1e-6; k++) this.frames.push(f.slice());
    this.t = t1;
  }
  private nextSeat(from: number, pred: (s: number) => boolean): number {
    for (let k = 1; k <= this.n; k++) { const s = (from + k) % this.n; if (pred(s)) return s; }
    return -1;
  }
  private inHand(s: number) { return this.status[s] === PokerStatus.Active || this.status[s] === PokerStatus.AllIn; }

  // ------------------------------------------------------------------ hands
  private startHand() {
    if (this.finished) return;
    if (this.hand >= this.spec.maxHands) return this.endMatch('hand_cap');
    this.hand++;
    const P = this.cfg.participants;
    const lv = Math.min(BLIND_LEVELS.length - 1, Math.floor((this.hand - 1) / this.spec.levelEvery));
    if (lv !== this.level) { this.level = lv; [this.sb, this.bb] = BLIND_LEVELS[lv]; this.emit({ t: r3(this.t), type: 'level', level: lv + 1, sb: this.sb, bb: this.bb }); }
    const alive = (s: number) => this.chips[s] > 0;
    this.button = this.button < 0 ? 0 : this.nextSeat(this.button, alive);
    for (let s = 0; s < this.n; s++) {
      this.status[s] = alive(s) ? PokerStatus.Active : PokerStatus.Out;
      this.bet[s] = 0; this.contrib[s] = 0; this.hole[s] = null; this.revealed[s] = false; this.lastAct[s] = PokerLast.None;
      this.acted[s] = false; this.canRaise[s] = true; this.vpipHand[s] = false;
    }
    const players = this.seatList.filter(alive);
    this.board = []; this.street = 0; this.handActions = []; this.raises = 0;
    if (players.length === 2) { this.sbSlot = this.button; this.bbSlot = this.nextSeat(this.button, alive); }
    else { this.sbSlot = this.nextSeat(this.button, alive); this.bbSlot = this.nextSeat(this.sbSlot, alive); }
    this.emit({ t: r3(this.t), type: 'hand_start', hand: this.hand, button: this.button, sb: this.sb, bb: this.bb, stacks: this.chips.slice(), players });
    this.post(this.sbSlot, this.sb, 'small');
    this.post(this.bbSlot, this.bb, 'big');
    // deal: starting with the small blind, two cards each (heads up: the button gets deck[0..1])
    this.deck = shuffle(FULL_DECK.slice(), this.rng);
    this.deckPos = 0;
    const order: number[] = [];
    const seated = (s: number) => this.status[s] !== PokerStatus.Out;
    for (let s = this.sbSlot, k = 0; k < players.length; k++, s = this.nextSeat(s, seated)) order.push(s);
    for (const s of order) this.hole[s] = [this.deck[this.deckPos++], this.deck[this.deckPos++]];
    for (const s of players) this.stats[s].handsPlayed++;
    this.handLog.push({ hand: this.hand, holes: this.hole.map((h) => (h ? h.map(cardId) : null)), board: [], button: this.button });
    this.emit({ t: r3(this.t), type: 'deal', hand: this.hand, players: order });
    this.currentBet = this.bb; this.minRaise = this.bb;
    this.span(DEAL_SEC, PokerPhase.Deal);
    void P;
    const first = players.length === 2 ? this.sbSlot : this.nextSeat(this.bbSlot, seated);
    this.proceed(first);
  }

  private post(s: number, amt: number, kind: 'small' | 'big') {
    const a = Math.min(amt, this.chips[s]);
    this.chips[s] -= a; this.bet[s] += a; this.contrib[s] += a;
    if (this.chips[s] === 0) this.status[s] = PokerStatus.AllIn;
    this.lastAct[s] = PokerLast.Blind;
    this.emit({ t: r3(this.t), type: 'blind', player: s, amount: a, kind });
  }

  private needsAction(s: number) { return this.status[s] === PokerStatus.Active && (!this.acted[s] || this.bet[s] < this.currentBet); }

  /** Find the next decision starting at seat `from` (inclusive), or move the hand along. */
  private proceed(from: number) {
    for (let guard = 0; guard < 20; guard++) {
      const live = this.seatList.filter((s) => this.inHand(s));
      if (live.length === 1) return this.winByFold(live[0]);
      const canAct = this.seatList.filter((s) => this.status[s] === PokerStatus.Active);
      let actor = -1;
      for (let k = 0; k < this.n; k++) { const s = (from + k) % this.n; if (this.needsAction(s)) { actor = s; break; } }
      const noBetting = canAct.length <= 1 && (actor < 0 || this.bet[actor] >= this.currentBet);
      if (actor >= 0 && !noBetting) {
        this.actor = actor;
        this.emit({ t: r3(this.t), type: 'turn', player: actor, toCall: Math.min(this.chips[actor], this.currentBet - this.bet[actor]) });
        this.span(THINK_SEC, PokerPhase.Betting);
        return;
      }
      // street over
      this.actor = null;
      for (let s = 0; s < this.n; s++) { this.bet[s] = 0; this.acted[s] = false; this.canRaise[s] = true; }
      this.currentBet = 0; this.minRaise = this.bb; this.raises = 0;
      if (this.street >= 3) return this.showdown();
      if (canAct.length <= 1) this.reveal(true); // betting is closed: hands are shown, then the board runs out
      this.street++;
      const k = this.street === 1 ? 3 : 1;
      const cards: number[] = [];
      for (let i = 0; i < k; i++) cards.push(this.deck[this.deckPos++]);
      this.board.push(...cards);
      this.handLog[this.handLog.length - 1].board = this.board.map(cardId);
      for (let s = 0; s < this.n; s++) if (this.lastAct[s] !== PokerLast.Fold && this.status[s] === PokerStatus.Active) this.lastAct[s] = PokerLast.None;
      this.emit({ t: r3(this.t), type: 'street', street: STREETS[this.street] as 'flop' | 'turn' | 'river', cards: cards.map(cardId), indices: cards, pot: this.pot() });
      this.span(STREET_SEC + (canAct.length <= 1 ? 0.6 : 0), PokerPhase.Deal);
      from = this.nextSeat(this.button, (s) => this.status[s] === PokerStatus.Active);
      if (from < 0) from = 0;
    }
  }
  private pot() { return this.contrib.reduce((a, b) => a + b, 0); }

  private reveal(early: boolean) {
    const live = this.seatList.filter((s) => this.inHand(s));
    const hands = live.map((s) => {
      const h = this.hole[s]!;
      const full = this.board.length >= 3 ? evalBest([...h, ...this.board]) : null;
      return { player: s, cards: h.map(cardId), indices: h.slice(), rank: early || !full ? '' : full.label, best: early || !full ? [] : full.best.map(cardId) };
    });
    for (const s of live) this.revealed[s] = true;
    this.emit({ t: r3(this.t), type: 'showdown', hands });
  }

  // ------------------------------------------------------------------ actions
  /** Legal ranges for the acting slot. */
  private ranges(s: number) {
    const toCall = Math.min(this.chips[s], Math.max(0, this.currentBet - this.bet[s]));
    const maxTo = this.bet[s] + this.chips[s];
    const others = this.seatList.some((o) => o !== s && this.status[o] === PokerStatus.Active);
    const raiseOk = this.canRaise[s] && this.chips[s] > toCall && others;
    const minTo = Math.min(maxTo, this.currentBet + this.minRaise);
    return { toCall, minTo, maxTo, raiseOk, canCheck: toCall === 0 };
  }

  private check(s: number, a: PokerAction): string | null {
    const r = this.ranges(s);
    switch (a.action) {
      case 'fold': return null;
      case 'check': return r.canCheck ? null : `cannot check: ${r.toCall} to call (call, raise or fold)`;
      case 'call': return r.toCall > 0 ? null : 'nothing to call: check or raise';
      case 'all_in': return this.chips[s] <= r.toCall || r.raiseOk ? null : 'raising is closed for you this round (a short all in did not reopen the betting): call or fold';
      case 'raise':
        if (!r.raiseOk) return r.toCall >= this.chips[s] ? 'you cannot raise: calling puts you all in (use "call" or "all_in")' : 'raising is not allowed now (betting was not reopened or nobody else can act): call, check or fold';
        if (a.amount! > r.maxTo) return `amount ${a.amount} is more than you have: max_raise_to is ${r.maxTo} (that is all in)`;
        if (a.amount! < r.minTo) return `amount ${a.amount} is below the minimum raise: min_raise_to is ${r.minTo} (amount is the TOTAL bet for this street)`;
        return null;
    }
    return 'unknown action';
  }

  private apply(s: number, a: PokerAction) {
    const P = this.cfg.participants;
    const st = this.stats[s];
    let kind: PokerActionType = a.action;
    let to = this.bet[s];
    let put = 0;
    if (a.action === 'all_in') {
      const maxTo = this.bet[s] + this.chips[s];
      if (maxTo <= this.currentBet) kind = 'call';
      else { kind = 'raise'; a = { action: 'raise', amount: maxTo }; }
    }
    if (kind === 'fold') { this.status[s] = PokerStatus.Folded; this.lastAct[s] = PokerLast.Fold; st.folds++; }
    else if (kind === 'check') this.lastAct[s] = PokerLast.Check;
    else if (kind === 'call') {
      put = Math.min(this.chips[s], this.currentBet - this.bet[s]);
      this.lastAct[s] = PokerLast.Call; st.calls++;
    } else {
      const X = a.amount!;
      put = X - this.bet[s];
      const size = X - this.currentBet;
      if (size >= this.minRaise) {
        this.minRaise = size;
        for (let o = 0; o < this.n; o++) if (o !== s) { this.acted[o] = false; this.canRaise[o] = true; }
      } else for (let o = 0; o < this.n; o++) if (o !== s) this.canRaise[o] = !this.acted[o]; // short all in: no reopening
      this.currentBet = X; this.raises++;
      this.lastAct[s] = PokerLast.Raise; st.raises++;
    }
    if (put > 0) { this.chips[s] -= put; this.bet[s] += put; this.contrib[s] += put; to = this.bet[s]; }
    const allIn = this.chips[s] === 0 && kind !== 'fold' && this.status[s] === PokerStatus.Active && put > 0;
    if (allIn) { this.status[s] = PokerStatus.AllIn; this.lastAct[s] = PokerLast.AllIn; st.allIns++; }
    if (this.street === 0 && (kind === 'call' || kind === 'raise') && !this.vpipHand[s]) { this.vpipHand[s] = true; st.vpip++; }
    this.acted[s] = true;
    this.handActions.push({ player: s, street: STREETS[this.street], action: allIn ? 'all_in' : kind, amount: put, to });
    this.emit({ t: r3(this.t), type: 'action', player: s, action: allIn ? 'all_in' : kind, amount: put, to, pot: this.pot(), allIn });
    if (allIn && this.pot() >= this.totalChips() * 0.25) this.highlights.push({ t: r3(this.t), label: `${P[s].name} moves all in for ${to}`, intensity: 0.7 });
    this.span(ACTION_SEC, PokerPhase.Betting);
  }
  private totalChips() { return this.n * POKER_START_CHIPS; }

  // ------------------------------------------------------------------ GameMatch
  advance(): void {
    if (this.win || this.finished || this.actor === null) return;
    this.win = { index: this.winIndex, gameTime: r3(this.t) };
    this.pending = null;
    this.emit({ t: r3(this.t), type: 'window', index: this.winIndex, player: this.actor });
  }

  private view(s: number): PokerView {
    const r = this.ranges(s);
    return {
      hole: this.hole[s] ?? [], board: this.board.slice(), street: this.street, pot: this.pot(), toCall: r.toCall, stack: this.chips[s], bet: this.bet[s],
      currentBet: this.currentBet, minRaiseTo: r.minTo, maxRaiseTo: r.maxTo, canRaise: r.raiseOk, canCheck: r.canCheck, bb: this.bb,
      opponents: this.seatList.filter((o) => o !== s && this.inHand(o)).length, facingRaises: this.raises,
    };
  }

  private position(s: number) {
    if (this.hole[s] === null) return null;
    return s === this.button ? (s === this.sbSlot ? 'button_small_blind' : 'button') : s === this.sbSlot ? 'small_blind' : s === this.bbSlot ? 'big_blind' : null;
  }
  private statusName(s: number) { return ['out', 'active', 'folded', 'all_in'][this.status[s]]; }

  observe(slot: number): Record<string, unknown> {
    if (!Number.isInteger(slot) || slot < 0 || slot >= this.n) return { error: 'unknown slot' };
    const r = this.ranges(slot);
    const yourTurn = !this.finished && this.actor === slot;
    const nextLevelIn = this.spec.levelEvery - ((this.hand - 1) % this.spec.levelEvery);
    return {
      game: 'poker', mode: this.cfg.modeId, t: r3(this.t), window: this.win?.index ?? null,
      hand: this.hand, max_hands: this.spec.maxHands, blinds: { small: this.sb, big: this.bb, level: this.level + 1, next_level_in_hands: nextLevelIn },
      your_turn: yourTurn,
      you: {
        slot, seat: slot, chips: this.chips[slot], bet: this.bet[slot], status: this.statusName(slot), position: this.position(slot),
        hole: this.hole[slot] ? this.hole[slot]!.map(cardId) : [],
      },
      street: STREETS[this.street], board: this.board.map(cardId), pot: this.pot(), current_bet: this.currentBet,
      to_call: yourTurn ? r.toCall : null, min_raise_to: yourTurn && r.raiseOk ? r.minTo : null, max_raise_to: yourTurn && r.raiseOk ? r.maxTo : null,
      button: this.button, small_blind_player: this.sbSlot, big_blind_player: this.bbSlot, acting_player: this.finished ? null : this.actor,
      players: this.seatList.map((s) => ({
        slot: s, seat: s, name: this.cfg.participants[s].name, chips: this.chips[s], bet: this.bet[s], status: this.statusName(s), position: this.position(s),
        is_you: s === slot, last_action: ['none', 'fold', 'check', 'call', 'raise', 'all_in', 'blind', 'win'][this.lastAct[s]],
        shown_cards: this.revealed[s] && this.hole[s] ? this.hole[s]!.map(cardId) : null,
      })),
      actions_this_hand: this.handActions.slice(),
      last_hand: this.lastHand,
    };
  }

  legalActions(slot: number): Record<string, unknown> {
    if (this.finished || slot !== this.actor) return { your_turn: false, actions: [], note: 'wait for your turn' };
    const r = this.ranges(slot);
    const actions: string[] = ['fold'];
    if (r.canCheck) actions.push('check'); else actions.push('call');
    if (r.raiseOk) actions.push('raise');
    if (this.chips[slot] <= r.toCall || r.raiseOk) actions.push('all_in');
    return {
      your_turn: true, actions, to_call: r.toCall, min_raise_to: r.raiseOk ? r.minTo : null, max_raise_to: r.raiseOk ? r.maxTo : null,
      pot: this.pot(), current_bet: this.currentBet, your_chips: this.chips[slot],
      amount_means: 'raise amount = the TOTAL you bet on this street (not the increment)',
      example: r.canCheck ? { action: 'check' } : { action: 'call' },
      raise_example: r.raiseOk ? { action: 'raise', amount: r.minTo } : null,
    };
  }

  submit(slot: number, raw: unknown): { ok: true } | { ok: false; error: string } {
    if (!this.win || this.actor === null) return { ok: false, error: 'no decision window is open' };
    if (slot !== this.actor) return { ok: false, error: `it is not your turn (acting player is slot ${this.actor})` };
    const v = parsePokerAction(raw);
    if (!v.ok) return v;
    const err = this.check(slot, v.action);
    if (err) return { ok: false, error: err };
    this.pending = v.action;
    return { ok: true };
  }

  closeWindow(): void {
    if (!this.win || this.actor === null) return;
    const s = this.actor;
    const r = this.ranges(s);
    // built in agents use their preset; a missed window of an external agent checks when free, else folds
    let auto: PokerAction = r.canCheck ? { action: 'check' } : { action: 'fold' };
    if (!this.external[s]) {
      const d = pokerDecide(this.strat[s].preset, this.view(s), this.drng[s]);
      if (!this.check(s, d)) auto = d;
    }
    const sub = this.pending;
    const act = sub ?? auto;
    this.windows.push({ index: this.win.index, t: this.win.gameTime, actions: { [s]: act }, fallback: sub ? [] : [s] });
    this.win = null;
    this.winIndex++;
    this.pending = null;
    this.actor = null;
    this.apply(s, act);
    this.proceed((s + 1) % this.n);
  }

  // ------------------------------------------------------------------ pots
  /** Side pots from the hand contributions (folded chips stay in the pots they reached). */
  static sidePots(contrib: readonly number[], live: readonly boolean[]): PotOut[] {
    const rem = contrib.slice();
    const pots: PotOut[] = [];
    for (let guard = 0; guard < 16; guard++) {
      const lvls = rem.map((c, i) => (live[i] && c > 0 ? c : Infinity));
      const lvl = Math.min(...lvls);
      if (!Number.isFinite(lvl)) break;
      let amount = 0;
      const eligible: number[] = [];
      for (let i = 0; i < rem.length; i++) {
        const take = Math.min(rem[i], lvl);
        if (live[i] && rem[i] >= lvl) eligible.push(i);
        amount += take; rem[i] -= take;
      }
      pots.push({ amount, eligible });
    }
    const left = rem.reduce((a, b) => a + b, 0); // folded chips above every live level
    if (left > 0 && pots.length) pots[pots.length - 1].amount += left;
    return pots;
  }

  private winByFold(w: number) {
    const P = this.cfg.participants;
    this.actor = null;
    const pot = this.pot();
    for (let s = 0; s < this.n; s++) this.bet[s] = 0;
    this.span(0.5, PokerPhase.Betting);
    this.emit({ t: r3(this.t), type: 'pot', index: 0, amount: pot, winners: [w], share: pot, hand: null });
    this.chips[w] += pot;
    this.contrib = this.contrib.map(() => 0);
    this.lastAct[w] = PokerLast.Win;
    this.stats[w].handsWon++;
    this.stats[w].biggestPot = Math.max(this.stats[w].biggestPot, pot);
    if (pot >= this.totalChips() * 0.3) this.highlights.push({ t: r3(this.t), label: `${P[w].name} takes a ${pot} chip pot without a showdown`, intensity: 0.7 });
    this.lastHand = { hand: this.hand, winners: [w], pot, showdown: false, shown: [] };
    this.span(AWARD_SEC, PokerPhase.Award);
    this.afterHand();
  }

  private showdown() {
    const P = this.cfg.participants;
    this.actor = null;
    this.street = 4;
    this.reveal(false);
    const live = this.seatList.map((s) => this.inHand(s));
    const scores = this.seatList.map((s) => (live[s] ? evalScore([...this.hole[s]!, ...this.board]) : -1));
    const labels = this.seatList.map((s) => (live[s] ? evalBest([...this.hole[s]!, ...this.board]).label : ''));
    for (let s = 0; s < this.n; s++) if (live[s]) this.stats[s].showdowns++;
    this.span(SHOWDOWN_SEC, PokerPhase.Showdown);
    const pots = PokerMatch.sidePots(this.contrib, live);
    const total = this.pot();
    const won = this.seatList.map(() => 0);
    pots.forEach((p, i) => {
      if (p.eligible.length === 1 && i === pots.length - 1 && pots.length > 1) {
        // uncalled chips go back to their owner
        const o = p.eligible[0];
        won[o] += p.amount;
        this.emit({ t: r3(this.t), type: 'return', player: o, amount: p.amount });
        return;
      }
      const best = Math.max(...p.eligible.map((s) => scores[s]));
      const winners = p.eligible.filter((s) => scores[s] === best);
      const share = Math.floor(p.amount / winners.length);
      let odd = p.amount - share * winners.length;
      // odd chips: first winner clockwise from the button
      const ordered = winners.slice().sort((a, b) => ((a - this.button - 1 + this.n) % this.n) - ((b - this.button - 1 + this.n) % this.n));
      for (const w of ordered) { won[w] += share + (odd > 0 ? 1 : 0); if (odd > 0) odd--; }
      this.emit({ t: r3(this.t), type: 'pot', index: i, amount: p.amount, winners: ordered, share, hand: labels[ordered[0]] });
    });
    for (let s = 0; s < this.n; s++) if (won[s] > 0) {
      this.chips[s] += won[s];
      const net = won[s] - this.contrib[s];
      if (net > 0) { this.lastAct[s] = PokerLast.Win; this.stats[s].handsWon++; this.stats[s].showdownsWon++; this.stats[s].biggestPot = Math.max(this.stats[s].biggestPot, total); }
    }
    // highlights: big pots and bluffs shown down
    const winners = this.seatList.filter((s) => won[s] > this.contrib[s]);
    if (total >= this.totalChips() * 0.35 && winners.length) this.highlights.push({ t: r3(this.t), label: `${P[winners[0]].name} wins a ${total} chip pot with ${labels[winners[0]].toLowerCase()}`, intensity: 0.85 });
    const riverAgg = [...this.handActions].reverse().find((a) => a.street === 'river' && a.action !== 'check' && a.action !== 'call' && a.action !== 'fold');
    if (riverAgg && live[riverAgg.player] && Math.floor(scores[riverAgg.player] / 13 ** 5) <= 0) {
      this.highlights.push({ t: r3(this.t - SHOWDOWN_SEC + 0.3), label: `Bluff shown! ${P[riverAgg.player].name} fired the river with ${labels[riverAgg.player].toLowerCase()}`, intensity: 0.8 });
    }
    this.lastHand = { hand: this.hand, winners, pot: total, showdown: true, shown: this.seatList.filter((s) => live[s]).map((s) => ({ player: s, cards: this.hole[s]!.map(cardId), rank: labels[s] })), board: this.board.map(cardId) };
    this.contrib = this.contrib.map(() => 0);
    this.span(AWARD_SEC, PokerPhase.Award);
    this.afterHand();
  }

  private afterHand() {
    const P = this.cfg.participants;
    {
      const busted = this.seatList.filter((s) => this.chips[s] === 0 && this.status[s] !== PokerStatus.Out && this.place[s] === 0);
      const aliveAfter = this.seatList.filter((s) => this.chips[s] > 0).length;
      // simultaneous busts: the bigger stack at the start of the hand places higher
      const startStacks = (this.ev.all.filter((e) => e.type === 'hand_start').at(-1) as unknown as { stacks: number[] }).stacks;
      busted.sort((a, b) => startStacks[b] - startStacks[a]);
      busted.forEach((s, i) => {
        this.place[s] = aliveAfter + 1 + i;
        this.status[s] = PokerStatus.Out;
        this.emit({ t: r3(this.t), type: 'bust', player: s, place: this.place[s] });
        this.highlights.push({ t: r3(this.t), label: `${P[s].name} is out in place ${this.place[s]}`, intensity: aliveAfter === 1 ? 0.6 : 0.75 });
      });
      if (aliveAfter <= 1) return this.endMatch('last_stack');
    }
    this.span(GAP_SEC, PokerPhase.Between);
    this.startHand();
  }

  private endMatch(reason: string) {
    const P = this.cfg.participants;
    this.actor = null;
    this.reason = reason;
    const score = this.chips;
    const contenders = this.seatList.filter((s) => this.place[s] === 0);
    for (const s of contenders) this.place[s] = 1 + contenders.filter((o) => score[o] > score[s]).length;
    const top = contenders.filter((s) => this.place[s] === 1);
    this.winner = top.length === 1 ? top[0] : null;
    if (this.winner !== null) {
      this.lastAct[this.winner] = PokerLast.Win;
      const label = reason === 'hand_cap' ? `${P[this.winner].name} wins with the biggest stack after ${this.hand} hands` : `${P[this.winner].name} takes every chip on the table`;
      this.highlights.push({ t: r3(this.t), label, intensity: 1 });
    }
    this.emit({ t: r3(this.t), type: 'end', winner: this.winner, reason: this.reason });
    this.finished = true;
    this.span(END_SEC, PokerPhase.Ended);
  }

  frame(): number[] { const a = this.frames.all; return a.length ? a[a.length - 1].slice() : []; }
  drainFrames(): number[][] { return this.frames.drain(); }
  drainEvents(): GameEvent[] { return this.ev.drain(); }

  finish(): GameReplay {
    if (this.replay) return this.replay;
    let guard = 0;
    while (!this.finished && guard++ < 20000) { this.advance(); if (this.win) this.closeWindow(); else if (!this.finished) break; }
    const teamIds = [...new Set(this.teams)].sort((a, b) => a - b);
    const score = this.chips;
    const teamScores = teamIds.map((t) => this.seatList.filter((s) => this.teams[s] === t).reduce((a, s) => a + score[s], 0));
    const winnerTeam = this.winner === null ? null : this.teams[this.winner];
    const stats = this.cfg.participants.map((_, i) => ({
      chips: this.chips[i], net: this.chips[i] - POKER_START_CHIPS, place: this.place[i],
      handsPlayed: this.stats[i].handsPlayed, handsWon: this.stats[i].handsWon, showdowns: this.stats[i].showdowns, showdownsWon: this.stats[i].showdownsWon,
      vpip: r3(this.stats[i].handsPlayed ? this.stats[i].vpip / this.stats[i].handsPlayed : 0), raises: this.stats[i].raises, calls: this.stats[i].calls,
      folds: this.stats[i].folds, allIns: this.stats[i].allIns, biggestPot: this.stats[i].biggestPot,
      fallbackWindows: this.windows.filter((w) => w.fallback.includes(i)).length,
    }));
    const stateStr = [r3(this.t), this.reason, this.winner, this.hand, this.chips.join(','), this.place.join(','), this.ev.all.length, this.frames.all.length].join('|');
    this.replay = {
      game: 'poker' as GameReplay['game'], rulesVersion: POKER_RULES_VERSION, modeId: this.cfg.modeId, venue: this.cfg.venue, seed: this.cfg.seed >>> 0,
      participants: this.cfg.participants.map((p, i) => ({ id: p.id, name: p.name, ownerName: p.ownerName, team: this.teams[i], kind: p.kind, loadout: toPokerLoadout(p.loadout) })),
      hz: POKER_REPLAY_HZ, stride: POKER_FRAME_STRIDE, frames: this.frames.all, events: this.ev.all,
      highlights: this.highlights.slice().sort((a, b) => a.t - b.t), windows: this.windows,
      result: { winnerTeam, reason: this.reason, placements: this.place.slice(), teamScores, duration: r3(this.t), stats, checksum: fnv1a(stateStr) },
    };
    const extra = this.replay as unknown as Record<string, unknown>;
    extra.seats = this.seatList;
    extra.hands = this.handLog; // director view (stored replays only; never streamed live)
    extra.handsPlayed = this.hand;
    return this.replay;
  }
}
