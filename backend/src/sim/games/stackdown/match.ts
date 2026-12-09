/** STACKDOWN — GameMatch implementation: one decision window per action of the acting player, 30 Hz state timeline. */
import { fnv1a, mulberry32, type Rng } from '../../rng';
import { EventLog, FrameLog, isObj, r3, unknownKeys } from '../common';
import type { DecisionWindow, GameEvent, GameMatch, GameReplay, Participant } from '../types';
import { STACKDOWN_DECK, isAction, isWild, sdCard, sdCardById, shuffle } from './cards';
import {
  SD_COLORS, STACKDOWN_FRAME_STRIDE, STACKDOWN_GLOBAL_FIELDS, STACKDOWN_HAND, STACKDOWN_MAX_TURNS, STACKDOWN_REPLAY_HZ,
  STACKDOWN_RULES_VERSION, StackdownPhase, type SdCard, type SdColor, type StackdownAction, type StackdownEvent,
  type StackdownPresetId, type StackdownStrategy,
} from './types';
import { toStackdownLoadout, toStackdownStrategy } from './catalog';

const FRAME_DT = 1 / STACKDOWN_REPLAY_HZ;
const DEAL_SEC = 1.6, STARTER_SEC = 0.7, PLAY_SEC = 0.85, DRAW_SEC = 0.45, DRAW_PER = 0.12, PASS_SEC = 0.35, END_SEC = 2.5;

export interface SdView {
  hand: SdCard[]; color: SdColor; top: SdCard; playable: SdCard[]; drawn: SdCard | null;
  pendingWild4: boolean; offenderCount: number; nextCount: number; nextIsOpponent: boolean; minOppCount: number; canCatch: boolean;
}

/** Validates the raw action shape (not legality vs state). */
export function parseStackdownAction(raw: unknown): { ok: true; action: StackdownAction } | { ok: false; error: string } {
  if (typeof raw === 'string' && ['draw', 'pass', 'challenge'].includes(raw)) raw = { type: raw };
  if (!isObj(raw)) return { ok: false, error: 'action must be a JSON object like {"type":"play","card":"blue-7-a"} or {"type":"draw"}' };
  const t = raw.type;
  if (t !== 'play' && t !== 'draw' && t !== 'pass' && t !== 'challenge') return { ok: false, error: 'type must be one of play|draw|pass|challenge' };
  const uk = unknownKeys(raw, t === 'play' ? ['type', 'card', 'color', 'call_last', 'catch'] : ['type', 'catch']);
  if (uk) return { ok: false, error: uk };
  if (raw.catch !== undefined && typeof raw.catch !== 'boolean') return { ok: false, error: 'catch must be a boolean' };
  const c = raw.catch === true ? { catch: true } : {};
  if (t !== 'play') return { ok: true, action: { type: t, ...c } as StackdownAction };
  if (typeof raw.card !== 'string' || !sdCardById(raw.card)) return { ok: false, error: 'card must be a card id from your hand (e.g. "blue-7-a")' };
  if (raw.color !== undefined && !SD_COLORS.includes(raw.color as SdColor)) return { ok: false, error: `color must be one of ${SD_COLORS.join('|')}` };
  if (raw.call_last !== undefined && typeof raw.call_last !== 'boolean') return { ok: false, error: 'call_last must be a boolean' };
  return { ok: true, action: { type: 'play', card: raw.card, ...(raw.color ? { color: raw.color as SdColor } : {}), ...(raw.call_last ? { call_last: true } : {}), ...c } };
}

/** Built-in strategy decision (deterministic given rng). */
export function stackdownDecide(preset: StackdownPresetId, v: SdView, rng: Rng): StackdownAction {
  const roll = rng();
  const catchFlag = v.canCatch ? { catch: true } : {};
  if (v.pendingWild4) {
    const p = preset === 'aggressor' ? 0.45 : preset === 'defender' ? 0.3 : preset === 'controller' ? 0.2 : 0.1;
    const lean = v.offenderCount >= 5 ? 0.25 : 0;
    return roll < p + lean ? { type: 'challenge', ...catchFlag } : { type: 'draw', ...catchFlag };
  }
  const colorCount = (c: SdColor) => v.hand.filter((h) => h.color === c).length;
  const dominant = [...SD_COLORS].sort((a, b) => colorCount(b) - colorCount(a) || SD_COLORS.indexOf(a) - SD_COLORS.indexOf(b))[0];
  const options = v.drawn ? v.playable.filter((c) => c.id === v.drawn!.id) : v.playable;
  if (!options.length) return v.drawn ? { type: 'pass', ...catchFlag } : { type: 'draw', ...catchFlag };
  const n = v.hand.length;
  const score = (c: SdCard) => {
    let s = c.points * 0.5;
    const wild = isWild(c), act = isAction(c), hits = c.value === 'draw2' || c.value === 'wild4' || c.value === 'skip';
    switch (preset) {
      case 'aggressor': s += act ? 40 : 0; s += c.value === 'draw2' ? 15 : 0; s += c.value === 'wild4' ? 10 : wild ? -10 : 0; break;
      case 'hoarder': s += wild ? (n <= 2 ? 60 : -80) : 0; s += c.points; break;
      case 'controller': s += c.color ? colorCount(c.color) * 12 : (dominant !== v.color ? 25 : -30); s += c.color === dominant ? 10 : 0; break;
      case 'defender': s += hits ? (v.nextIsOpponent && v.nextCount <= 2 ? 90 : -20) : 0; s += wild ? -15 : 0; break;
      default: s += act ? 10 : 0; s += wild ? (n <= 3 ? 30 : -25) : 0; s += c.color ? colorCount(c.color) * 4 : 0; s += hits && v.minOppCount <= 2 ? 30 : 0;
    }
    return s;
  };
  let best = options[0], bs = -Infinity;
  for (const c of options) { const s = score(c); if (s > bs + 1e-9) { bs = s; best = c; } }
  if (v.drawn && preset === 'hoarder' && isWild(best) && n > 2) return { type: 'pass', ...catchFlag };
  const a: StackdownAction = { type: 'play', card: best.id, ...catchFlag };
  if (isWild(best)) a.color = dominant;
  if (n === 2) a.call_last = true;
  return a;
}

export class StackdownMatch implements GameMatch {
  readonly hz = STACKDOWN_REPLAY_HZ;
  readonly stride = STACKDOWN_FRAME_STRIDE;
  private n: number;
  private teams: number[];
  private seats: number[];
  private seatOf: number[];
  private strat: StackdownStrategy[];
  private rng: Rng;
  private drng: Rng[];
  private hands: number[][];
  private pile: number[] = [];
  private discard: number[] = [];
  private color: SdColor = 'blue';
  private dir = 1;
  private pos = 0; // seat index of the acting player
  private turn = 0;
  private called: boolean[];
  private vulnerable: number | null = null;
  private pendingW4: { by: number; guilty: boolean } | null = null;
  private drawn: number | null = null; // card index drawn this turn (may be played)
  private log: { player: number; action: string; card?: string; color?: SdColor; n?: number }[] = [];
  private t = 0;
  private win: DecisionWindow | null = null;
  private winIndex = 0;
  private pending: StackdownAction | null = null;
  private windows: GameReplay['windows'] = [];
  private ev = new EventLog<GameEvent>();
  private frames = new FrameLog();
  private highlights: GameReplay['highlights'] = [];
  private handLog: { t: number; hands: number[][] }[] = [];
  private finished = false;
  private winner: number | null = null;
  private reason = 'empty_hand';
  private place: number[];
  private stats: { played: number; drawn: number; actions: number; wilds: number; lastCalls: number; caught: number; challenges: number }[];
  private replay: GameReplay | null = null;

  constructor(private cfg: { seed: number; modeId: string; venue?: string; participants: Participant[] }) {
    const ps = cfg.participants;
    this.n = ps.length;
    if (this.n < 2 || this.n > 6) throw new Error('stackdown requires 2..6 participants');
    this.teams = ps.map((p, i) => (Number.isInteger(p.team) ? p.team : i));
    this.seats = seatOrder(this.teams);
    this.seatOf = []; this.seats.forEach((s, i) => (this.seatOf[s] = i));
    this.strat = ps.map((p) => toStackdownStrategy(p.strategy));
    const seed = cfg.seed >>> 0;
    this.rng = mulberry32(seed ^ 0x5d0c5d0c);
    this.drng = ps.map((_, i) => mulberry32((seed * 2654435761 + 0x1000 * (i + 1)) >>> 0));
    this.called = ps.map(() => false);
    this.place = ps.map(() => 0);
    this.stats = ps.map(() => ({ played: 0, drawn: 0, actions: 0, wilds: 0, lastCalls: 0, caught: 0, challenges: 0 }));
    this.pile = shuffle(STACKDOWN_DECK.map((c) => c.index), this.rng);
    this.hands = ps.map(() => []);
    for (let k = 0; k < STACKDOWN_HAND; k++) for (const s of this.seats) this.hands[s].push(this.pile.pop()!);
    this.emit({ t: 0, type: 'deal', players: this.n, hand: STACKDOWN_HAND, dealer: this.seats[this.n - 1] });
    this.snapHands();
    this.span(DEAL_SEC, StackdownPhase.Deal);
    // starter: re-flip a Wild Draw Four
    let top = this.pile.pop()!;
    while (sdCard(top)!.value === 'wild4') { this.pile.unshift(top); shuffle(this.pile, this.rng); top = this.pile.pop()!; }
    this.discard.push(top);
    const sc = sdCard(top)!;
    this.color = sc.color ?? SD_COLORS[Math.floor(this.rng() * 4)];
    this.emit({ t: r3(this.t), type: 'starter', card: sc.id, index: sc.index, color: this.color });
    this.span(STARTER_SEC, StackdownPhase.Deal);
    this.pos = 0;
    // starter action effects apply to the first player
    if (sc.value === 'skip' || (sc.value === 'reverse' && this.n === 2)) { this.emit({ t: r3(this.t), type: 'skip', player: this.seats[0] }); this.pos = this.step(1); }
    else if (sc.value === 'reverse') { this.dir = -1; this.emit({ t: r3(this.t), type: 'reverse', direction: -1 }); this.pos = this.n - 1; }
    else if (sc.value === 'draw2') { const p = this.seats[0]; this.give(p, 2, 'draw2'); this.emit({ t: r3(this.t), type: 'skip', player: p }); this.pos = this.step(1); this.span(DRAW_SEC, StackdownPhase.Turn); }
    this.beginTurn();
  }

  get done() { return this.finished; }
  get time() { return r3(this.t); }
  get window() { return this.win; }
  /** Slots that must act in the open window (turn based: only the acting player). */
  actingSlots(): number[] { return this.win ? [this.actor] : []; }
  /** public seat order (slot per seat, clockwise) for live viewers */
  get seatList(): number[] { return this.seats.slice(); }
  private get actor() { return this.seats[this.pos]; }

  // ------------------------------------------------------------------ timeline
  private emit(e: StackdownEvent) { this.ev.push(e as unknown as GameEvent); }
  private snapHands() { this.handLog.push({ t: r3(this.t), hands: this.hands.map((h) => h.slice()) }); }
  private writeFrame(phase: StackdownPhase): number[] {
    const f: number[] = new Array(this.n * STACKDOWN_FRAME_STRIDE + STACKDOWN_GLOBAL_FIELDS);
    for (let s = 0; s < this.n; s++) {
      const o = s * STACKDOWN_FRAME_STRIDE;
      f[o] = this.hands[s].length; f[o + 1] = this.called[s] ? 1 : 0; f[o + 2] = !this.finished && phase === StackdownPhase.Turn && this.actor === s ? 1 : 0; f[o + 3] = this.place[s];
    }
    const g = this.n * STACKDOWN_FRAME_STRIDE;
    f[g] = this.dir; f[g + 1] = this.discard.length ? SD_COLORS.indexOf(this.color) : -1; f[g + 2] = this.discard.length ? this.discard[this.discard.length - 1] : -1;
    f[g + 3] = this.pile.length; f[g + 4] = this.discard.length; f[g + 5] = this.turn; f[g + 6] = phase;
    return f;
  }
  private span(sec: number, phase: StackdownPhase) {
    const t0 = this.t, t1 = t0 + sec;
    let k = Math.ceil(t0 * STACKDOWN_REPLAY_HZ - 1e-6);
    if (this.frames.all.length === 0) k = 0;
    const f = this.writeFrame(phase);
    for (; k * FRAME_DT < t1 - 1e-6; k++) this.frames.push(f.slice());
    this.t = t1;
  }
  private step(k: number) { return (((this.pos + this.dir * k) % this.n) + this.n) % this.n; }

  // ------------------------------------------------------------------ cards
  private drawOne(): number | null {
    if (!this.pile.length) {
      if (this.discard.length <= 1) return null;
      const top = this.discard.pop()!;
      this.pile = shuffle(this.discard, this.rng);
      this.discard = [top];
      this.emit({ t: r3(this.t), type: 'reshuffle', n: this.pile.length });
    }
    return this.pile.pop() ?? null;
  }
  /** slot draws n cards (returns the cards actually drawn) */
  private give(slot: number, n: number, reason: 'no_play' | 'draw2' | 'wild4' | 'challenge' | 'caught' | 'penalty'): number[] {
    const got: number[] = [];
    for (let i = 0; i < n; i++) { const c = this.drawOne(); if (c === null) break; got.push(c); this.hands[slot].push(c); }
    this.stats[slot].drawn += got.length;
    if (this.hands[slot].length !== 1) this.called[slot] = false;
    if (this.vulnerable === slot && this.hands[slot].length !== 1) this.vulnerable = null;
    this.emit({ t: r3(this.t), type: 'draw', player: slot, n: got.length, reason });
    this.log.push({ player: slot, action: 'draw', n: got.length });
    this.snapHands();
    return got;
  }
  private canPlay(c: SdCard, slot: number): boolean {
    if (c.value === 'wild') return true;
    if (c.value === 'wild4') return !this.hands[slot].some((i) => sdCard(i)!.color === this.color);
    const top = sdCard(this.discard[this.discard.length - 1])!;
    return c.color === this.color || (!isWild(top) && c.value === top.value);
  }
  private playable(slot: number): SdCard[] {
    if (this.pendingW4) return [];
    const ids = this.drawn !== null ? [this.drawn] : this.hands[slot];
    return ids.map((i) => sdCard(i)!).filter((c) => this.canPlay(c, slot));
  }
  private catchable(slot: number): boolean {
    const v = this.vulnerable;
    return v !== null && v !== slot && this.teams[v] !== this.teams[slot] && this.hands[v].length === 1 && !this.called[v];
  }

  // ------------------------------------------------------------------ turns
  private beginTurn() {
    this.turn++;
    this.drawn = null;
    const p = this.actor;
    if (this.vulnerable === p) this.vulnerable = null; // safe once their next turn starts
    this.emit({ t: r3(this.t), type: 'turn', player: p, turn: this.turn });
  }
  private endTurn(skipNext = false) {
    this.pos = this.step(skipNext ? 2 : 1);
    if (this.turn >= STACKDOWN_MAX_TURNS) return this.endHand(null, 'turn_limit');
    this.beginTurn();
  }

  advance(): void {
    if (this.win || this.finished) return;
    this.win = { index: this.winIndex, gameTime: r3(this.t) };
    this.pending = null;
    this.emit({ t: r3(this.t), type: 'window', index: this.winIndex, player: this.actor });
  }

  observe(slot: number): Record<string, unknown> {
    if (slot < 0 || slot >= this.n) return { error: 'unknown slot' };
    const top = this.discard.length ? sdCard(this.discard[this.discard.length - 1])! : null;
    const me = this.seatOf[slot];
    return {
      game: 'stackdown', mode: this.cfg.modeId, t: r3(this.t), window: this.win?.index ?? null, turn: this.turn, max_turns: STACKDOWN_MAX_TURNS,
      your_turn: !this.finished && this.actor === slot,
      you: { slot, team: this.teams[slot], seat: me, hand: this.hands[slot].map((i) => cardView(sdCard(i)!)), called_last: this.called[slot] },
      top_card: top ? cardView(top) : null, current_color: this.color, direction: this.dir === 1 ? 'clockwise' : 'counterclockwise',
      draw_pile: this.pile.length, discard_pile: this.discard.length,
      acting_player: this.finished ? null : this.actor,
      players: this.seats.map((s) => ({
        slot: s, seat: this.seatOf[s], name: this.cfg.participants[s].name, team: this.teams[s], cards: this.hands[s].length, called_last: this.called[s],
        is_you: s === slot, is_partner: s !== slot && this.teams[s] === this.teams[slot],
      })),
      next_player: this.seats[this.step(1)],
      pending_wild_draw_four: this.pendingW4 && this.actor === slot ? { by: this.pendingW4.by } : null,
      drawn_card: this.drawn !== null && this.actor === slot ? cardView(sdCard(this.drawn)!) : null,
      catch_available: this.catchable(slot) ? { target: this.vulnerable } : null,
      recent: this.log.slice(-10),
    };
  }

  legalActions(slot: number): Record<string, unknown> {
    if (this.finished || slot !== this.actor) return { your_turn: false, actions: [], note: 'wait for your turn' };
    const pl = this.playable(slot);
    const actions: string[] = [];
    if (pl.length) actions.push('play');
    if (this.pendingW4) actions.push('challenge', 'draw');
    else if (this.drawn !== null) actions.push('pass');
    else actions.push('draw');
    const can = this.catchable(slot);
    return {
      your_turn: true, actions, playable: pl.map((c) => c.id), needs_color: pl.filter(isWild).map((c) => c.id), colors: [...SD_COLORS],
      can_challenge: !!this.pendingW4, can_pass: this.drawn !== null && !this.pendingW4, catch_available: can,
      call_last_required: this.hands[slot].length === 2,
      example: pl.length ? { type: 'play', card: pl[0].id, ...(isWild(pl[0]) ? { color: this.color } : {}), ...(this.hands[slot].length === 2 ? { call_last: true } : {}) } : { type: this.pendingW4 ? 'challenge' : this.drawn !== null ? 'pass' : 'draw' },
    };
  }

  /** Full legality check vs the current state. */
  private check(slot: number, a: StackdownAction): string | null {
    if (a.catch && !this.catchable(slot)) return 'catch:true is only allowed when catch_available is set (an opponent has 1 card and did not call last card)';
    if (this.pendingW4) {
      if (a.type === 'challenge' || a.type === 'draw') return null;
      return 'a Wild Draw Four was played on you: respond with {"type":"challenge"} or {"type":"draw"} (accept the 4 cards)';
    }
    if (a.type === 'challenge') return 'challenge is only allowed right after a Wild Draw Four is played on you';
    if (a.type === 'pass') return this.drawn !== null ? null : 'pass is only allowed after you drew a card this turn that you do not want to play';
    if (a.type === 'draw') return this.drawn !== null ? 'you already drew this turn: play the drawn card or pass' : null;
    const c = sdCardById(a.card)!;
    if (!this.hands[slot].includes(c.index)) return `card ${a.card} is not in your hand`;
    if (this.drawn !== null && c.index !== this.drawn) return `after drawing you may only play the drawn card (${sdCard(this.drawn)!.id}) or pass`;
    if (!this.canPlay(c, slot)) return c.value === 'wild4' ? 'Wild Draw Four is only allowed when you hold no card of the current colour' : `${a.card} does not match the current colour (${this.color}) or the top card`;
    if (isWild(c) && !a.color) return 'playing a wild card requires "color": blue|orange|green|gold';
    if (!isWild(c) && a.color) return '"color" is only allowed when playing a wild card';
    return null;
  }

  submit(slot: number, raw: unknown): { ok: true } | { ok: false; error: string } {
    if (!this.win) return { ok: false, error: 'no decision window is open' };
    if (slot !== this.actor) return { ok: false, error: `it is not your turn (acting player is slot ${this.actor})` };
    const v = parseStackdownAction(raw);
    if (!v.ok) return v;
    const err = this.check(slot, v.action);
    if (err) return { ok: false, error: err };
    this.pending = v.action;
    return { ok: true };
  }

  private view(slot: number): SdView {
    const nxt = this.seats[this.step(1)];
    const opp = this.seats.filter((s) => this.teams[s] !== this.teams[slot]).map((s) => this.hands[s].length);
    return {
      hand: this.hands[slot].map((i) => sdCard(i)!), color: this.color, top: sdCard(this.discard[this.discard.length - 1])!, playable: this.playable(slot),
      drawn: this.drawn !== null ? sdCard(this.drawn)! : null, pendingWild4: !!this.pendingW4, offenderCount: this.pendingW4 ? this.hands[this.pendingW4.by].length : 0,
      nextCount: this.hands[nxt].length, nextIsOpponent: this.teams[nxt] !== this.teams[slot], minOppCount: opp.length ? Math.min(...opp) : 99, canCatch: this.catchable(slot),
    };
  }

  closeWindow(): void {
    if (!this.win) return;
    const slot = this.actor;
    // the acting slot's rng is consumed every window (submissions never shift streams)
    let auto = stackdownDecide(this.strat[slot].preset, this.view(slot), this.drng[slot]);
    if (this.check(slot, auto)) auto = { type: this.pendingW4 ? 'draw' : this.drawn !== null ? 'pass' : 'draw' };
    const sub = this.pending;
    const act = sub ?? auto;
    this.windows.push({ index: this.win.index, t: this.win.gameTime, actions: { [slot]: act }, fallback: sub ? [] : [slot] });
    this.win = null;
    this.winIndex++;
    this.pending = null;
    this.resolve(slot, act);
  }

  private resolve(slot: number, a: StackdownAction) {
    if (a.catch && this.catchable(slot)) {
      const v = this.vulnerable!;
      this.emit({ t: r3(this.t), type: 'caught', player: v, by: slot });
      this.highlights.push({ t: r3(this.t), label: `${this.cfg.participants[slot].name} catches ${this.cfg.participants[v].name}: +2`, intensity: 0.6 });
      this.stats[v].caught++;
      this.vulnerable = null;
      this.give(v, 2, 'caught');
      this.span(DRAW_SEC, StackdownPhase.Turn);
    }
    if (this.pendingW4) {
      const w = this.pendingW4; this.pendingW4 = null;
      if (a.type === 'challenge') {
        this.stats[slot].challenges++;
        const res = w.guilty ? 'guilty' : 'innocent';
        this.emit({ t: r3(this.t), type: 'challenge', player: slot, target: w.by, result: res });
        this.log.push({ player: slot, action: `challenge_${res}` });
        this.highlights.push({ t: r3(this.t), label: w.guilty ? `Challenge wins! ${this.cfg.participants[w.by].name} draws 4` : `Challenge fails: ${this.cfg.participants[slot].name} draws 6`, intensity: 0.7 });
        if (w.guilty) { this.give(w.by, 4, 'challenge'); this.span(DRAW_SEC + 4 * DRAW_PER, StackdownPhase.Turn); return; } // challenger now plays normally
        this.give(slot, 6, 'challenge');
      } else this.give(slot, 4, 'wild4');
      this.emit({ t: r3(this.t), type: 'skip', player: slot });
      this.span(DRAW_SEC + 4 * DRAW_PER, StackdownPhase.Turn);
      return this.endTurn();
    }
    if (a.type === 'draw') {
      const got = this.give(slot, 1, 'no_play');
      this.span(DRAW_SEC, StackdownPhase.Turn);
      if (!got.length) { this.emit({ t: r3(this.t), type: 'pass', player: slot }); this.log.push({ player: slot, action: 'pass' }); return this.endTurn(); }
      this.drawn = got[0];
      if (!this.canPlay(sdCard(this.drawn)!, slot)) { this.emit({ t: r3(this.t), type: 'pass', player: slot }); this.log.push({ player: slot, action: 'pass' }); this.span(PASS_SEC, StackdownPhase.Turn); return this.endTurn(); }
      return; // same player decides again: play the drawn card or pass
    }
    if (a.type === 'pass') { this.emit({ t: r3(this.t), type: 'pass', player: slot }); this.log.push({ player: slot, action: 'pass' }); this.span(PASS_SEC, StackdownPhase.Turn); return this.endTurn(); }
    if (a.type !== 'play') return this.endTurn();
    // play
    const c = sdCardById(a.card)!;
    const hadColor = this.hands[slot].some((i) => i !== c.index && sdCard(i)!.color === this.color);
    this.hands[slot].splice(this.hands[slot].indexOf(c.index), 1);
    this.discard.push(c.index);
    this.drawn = null;
    this.color = c.color ?? a.color!;
    const st = this.stats[slot];
    st.played++; if (isAction(c)) st.actions++; if (isWild(c)) st.wilds++;
    const left = this.hands[slot].length;
    this.emit({ t: r3(this.t), type: 'play', player: slot, card: c.id, index: c.index, color: this.color, left });
    this.log.push({ player: slot, action: 'play', card: c.id, color: this.color });
    this.snapHands();
    if (isWild(c)) this.emit({ t: r3(this.t), type: 'wild', player: slot, color: this.color });
    if (left === 1) {
      if (a.call_last) { this.called[slot] = true; st.lastCalls++; this.emit({ t: r3(this.t), type: 'last_call', player: slot }); this.vulnerable = null; }
      else { this.called[slot] = false; this.vulnerable = slot; }
    } else this.called[slot] = false;
    this.span(PLAY_SEC, StackdownPhase.Turn);
    if (left === 0) return this.endHand(slot, 'empty_hand');
    const nextSlot = this.seats[this.step(1)];
    if (c.value === 'skip' || (c.value === 'reverse' && this.n === 2)) {
      if (c.value === 'reverse') this.emit({ t: r3(this.t), type: 'reverse', direction: this.dir });
      this.emit({ t: r3(this.t), type: 'skip', player: nextSlot });
      return this.endTurn(true);
    }
    if (c.value === 'reverse') { this.dir = -this.dir; this.emit({ t: r3(this.t), type: 'reverse', direction: this.dir }); return this.endTurn(); }
    if (c.value === 'draw2') {
      this.give(nextSlot, 2, 'draw2'); this.emit({ t: r3(this.t), type: 'skip', player: nextSlot });
      this.span(DRAW_SEC + 2 * DRAW_PER, StackdownPhase.Turn);
      return this.endTurn(true);
    }
    if (c.value === 'wild4') { this.pendingW4 = { by: slot, guilty: hadColor }; return this.endTurn(); } // next player responds (challenge or draw)
    return this.endTurn();
  }

  private points(s: number) { return this.hands[s].reduce((a, i) => a + sdCard(i)!.points, 0); }

  private endHand(winner: number | null, reason: string) {
    if (winner === null) {
      // turn limit: fewest points left wins (ties: fewer cards, then seat order)
      const order = this.seats.slice().sort((a, b) => this.teamPts(a) - this.teamPts(b) || this.hands[a].length - this.hands[b].length || this.seatOf[a] - this.seatOf[b]);
      winner = order[0];
    }
    this.winner = winner; this.reason = reason;
    const wt = this.teams[winner];
    this.emit({ t: r3(this.t), type: 'win', player: winner, team: wt, reason });
    this.highlights.push({ t: r3(this.t), label: reason === 'empty_hand' ? `${this.cfg.participants[winner].name} empties the hand` : `${this.cfg.participants[winner].name} wins on points at the turn limit`, intensity: 1 });
    this.place = this.placements();
    this.emit({ t: r3(this.t), type: 'end', reason, winner });
    this.finished = true;
    this.snapHands();
    this.span(END_SEC, StackdownPhase.Ended);
  }
  private teamPts(s: number) {
    return this.seats.filter((o) => this.teams[o] === this.teams[s]).reduce((a, o) => a + this.points(o), 0) / Math.max(1, this.seats.filter((o) => this.teams[o] === this.teams[s]).length);
  }
  private placements(): number[] {
    const wt = this.teams[this.winner!];
    const teamIds = [...new Set(this.teams)];
    const score = (t: number) => (t === wt ? -1 : this.seats.filter((s) => this.teams[s] === t).reduce((a, s) => a + this.points(s), 0));
    const tp: Record<number, number> = {};
    for (const t of teamIds) tp[t] = 1 + teamIds.filter((o) => score(o) < score(t)).length;
    return this.teams.map((t) => tp[t]);
  }

  frame(): number[] { const a = this.frames.all; return a.length ? a[a.length - 1].slice() : []; }
  drainFrames(): number[][] { return this.frames.drain(); }
  drainEvents(): GameEvent[] { return this.ev.drain(); }

  finish(): GameReplay {
    if (this.replay) return this.replay;
    let guard = 0;
    while (!this.finished && guard++ < 5000) { this.advance(); if (this.win) this.closeWindow(); }
    const teamIds = [...new Set(this.teams)].sort((a, b) => a - b);
    const winnerTeam = this.winner === null ? null : this.teams[this.winner];
    const teamScores = teamIds.map((t) => this.seats.filter((s) => this.teams[s] === t).reduce((a, s) => a + this.points(s), 0));
    const stats = this.cfg.participants.map((_, i) => ({
      cardsLeft: this.hands[i].length, pointsLeft: this.points(i), cardsPlayed: this.stats[i].played, cardsDrawn: this.stats[i].drawn,
      actionsPlayed: this.stats[i].actions, wildsPlayed: this.stats[i].wilds, lastCalls: this.stats[i].lastCalls, caught: this.stats[i].caught,
      challenges: this.stats[i].challenges, fallbackWindows: this.windows.filter((w) => w.fallback.includes(i)).length,
    }));
    const stateStr = [r3(this.t), this.reason, this.winner, this.turn, this.hands.map((h) => h.join('.')).join('/'), this.discard.join('.'), this.ev.all.length, this.frames.all.length].join('|');
    this.replay = {
      game: 'stackdown', rulesVersion: STACKDOWN_RULES_VERSION, modeId: this.cfg.modeId, venue: this.cfg.venue, seed: this.cfg.seed >>> 0,
      participants: this.cfg.participants.map((p, i) => ({ id: p.id, name: p.name, ownerName: p.ownerName, team: this.teams[i], kind: p.kind, loadout: toStackdownLoadout(p.loadout) })),
      hz: STACKDOWN_REPLAY_HZ, stride: STACKDOWN_FRAME_STRIDE, frames: this.frames.all, events: this.ev.all,
      highlights: this.highlights.slice().sort((a, b) => a.t - b.t), windows: this.windows,
      result: { winnerTeam, reason: this.reason, placements: this.place, teamScores, duration: r3(this.t), stats, checksum: fnv1a(stateStr) },
    };
    const extra = this.replay as unknown as Record<string, unknown>;
    extra.seats = this.seats;
    extra.hands = this.handLog; // director view (stored replays only; never streamed live)
    extra.turns = this.turn;
    return this.replay;
  }
}

function cardView(c: SdCard) { return { id: c.id, color: c.color, value: c.value, points: c.points }; }

/** Seat order (clockwise): FFA in slot order; team modes interleave teams so partners sit opposite. */
export function seatOrder(teams: number[]): number[] {
  const ids = [...new Set(teams)];
  const by = ids.map((t) => teams.map((x, i) => (x === t ? i : -1)).filter((i) => i >= 0));
  if (by.every((g) => g.length === 1)) return teams.map((_, i) => i);
  const out: number[] = [];
  const max = Math.max(...by.map((g) => g.length));
  for (let k = 0; k < max; k++) for (const g of by) if (g[k] !== undefined) out.push(g[k]);
  return out;
}
