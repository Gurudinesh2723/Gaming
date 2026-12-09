/** PROXPLAY KNOCKOUT — GameMatch implementation: windows per exchange, timeline rendering at 30 Hz. */
import { fnv1a, mulberry32, type Rng } from '../../rng';
import { EventLog, FrameLog, clamp, isObj, r3, unknownKeys } from '../common';
import type { DecisionWindow, GameEvent, GameMatch, GameReplay, Participant } from '../types';
import {
  KNOCKOUT_EXCHANGE_SEC, KNOCKOUT_EXCHANGES_PER_ROUND, KNOCKOUT_FRAME_STRIDE, KNOCKOUT_REPLAY_HZ, KNOCKOUT_ROUNDS,
  KNOCKOUT_RULES_VERSION, KNOCKOUT_WINDUP_SEC, KnockoutAnim, KnockoutPhase,
} from './types';
import type { BoxerConfig, KnockoutAction, KnockoutEvent, KnockoutMove, KnockoutPresetId, KnockoutStrategy } from './types';
import {
  FRAME_DT, MOVES, PUNCHES, builtinDecide, exchangePose, getUpChance, newBoxer, resolveExchange, scoreRound, smooth, writeFrame,
  type Boxer, type ExchangeResult, type PoseOut,
} from './engine';
import { toBoxerConfig, toKnockoutStrategy } from './catalog';

const INTRO_SEC = 1.5, BREAK_SEC = 3, COUNT_SEC = 0.5, GETUP_SEC = 0.8, END_SEC = 2.5;

export function validateKnockoutAction(raw: unknown): { ok: true; action: KnockoutAction } | { ok: false; error: string } {
  if (typeof raw === 'string' && (MOVES as string[]).includes(raw)) raw = { move: raw };
  if (!isObj(raw)) return { ok: false, error: 'action must be a JSON object like {"move":"jab","target":"head"}' };
  const uk = unknownKeys(raw, ['move', 'target']);
  if (uk) return { ok: false, error: uk };
  if (typeof raw.move !== 'string' || !(MOVES as string[]).includes(raw.move)) return { ok: false, error: `move must be one of ${MOVES.join('|')}` };
  const move = raw.move as KnockoutMove;
  if (raw.target !== undefined && raw.target !== null && raw.target !== 'head' && raw.target !== 'body') return { ok: false, error: 'target must be "head" or "body"' };
  const isP = (PUNCHES as string[]).includes(move);
  if (!isP) return { ok: true, action: { move } };
  return { ok: true, action: { move, target: (raw.target as 'head' | 'body' | undefined) ?? 'head' } };
}

export class KnockoutMatch implements GameMatch {
  readonly hz = KNOCKOUT_REPLAY_HZ;
  readonly stride = KNOCKOUT_FRAME_STRIDE;
  private bx: [Boxer, Boxer];
  private strat: KnockoutStrategy[];
  private rng: Rng;
  private drng: Rng[];
  private t = 0;
  private round = 1;
  private exchange = 1;
  private centre = 0;
  private win: DecisionWindow | null = null;
  private winIndex = 0;
  private pending = new Map<number, KnockoutAction>();
  private windows: GameReplay['windows'] = [];
  private ev = new EventLog<GameEvent>();
  private frames = new FrameLog();
  private highlights: GameReplay['highlights'] = [];
  private cards: [number, number][] = [];
  private finished = false;
  private winner: number | null = null;
  private reason: 'KO' | 'TKO' | 'decision' | 'draw' = 'decision';
  private lastEx: Record<string, unknown> | null = null;
  private replay: GameReplay | null = null;
  private last: [PoseOut, PoseOut];

  constructor(private cfg: { seed: number; modeId: string; venue?: string; participants: Participant[] }) {
    if (cfg.participants.length !== 2) throw new Error('knockout requires exactly 2 participants');
    const seed = cfg.seed >>> 0;
    this.rng = mulberry32(seed ^ 0x6b0c6b0c);
    this.drng = [mulberry32((seed * 2654435761 + 0x1111) >>> 0), mulberry32((seed * 2654435761 + 0x2222) >>> 0)];
    const cfgs = cfg.participants.map((p) => toBoxerConfig(p.loadout));
    this.bx = [newBoxer(0, cfgs[0]), newBoxer(1, cfgs[1])];
    this.strat = cfg.participants.map((p) => toKnockoutStrategy(p.strategy));
    this.last = [this.idlePose(0, 0), this.idlePose(1, 0)];
    // intro: walk from corners to centre
    this.span(INTRO_SEC, KnockoutPhase.Intro, (k) => [this.walk(0, -2.4, -0.9, k), this.walk(1, 2.4, 0.9, k)]);
    this.emit({ t: r3(this.t), type: 'round_start', round: 1 });
  }

  get done() { return this.finished; }
  get time() { return r3(this.t); }
  get window() { return this.win; }

  // ------------------------------------------------------------------ timeline helpers
  private emit(e: KnockoutEvent) { this.ev.push(e as unknown as GameEvent); }
  private idlePose(i: number, k: number): PoseOut { return { x: this.centre + (i === 0 ? -0.9 : 0.9), z: 0, anim: KnockoutAnim.Idle, prog: k, target: 0, react: 0, down: 0 }; }
  private walk(i: number, from: number, toHalf: number, k: number): PoseOut {
    const to = this.centre + toHalf;
    return { x: from + (to - from) * smooth(k), z: 0, anim: KnockoutAnim.Idle, prog: k, target: 0, react: 0, down: 0 };
  }
  /** Emit frames for `sec` seconds; pose(k) gets progress 0..1. Frames are at absolute multiples of 1/30 s. */
  private span(sec: number, phase: KnockoutPhase, pose: (k: number, tl: number) => [PoseOut, PoseOut], count: () => number = () => 0) {
    const t0 = this.t, t1 = t0 + sec;
    let n = Math.ceil(t0 * KNOCKOUT_REPLAY_HZ - 1e-6);
    if (this.frames.all.length === 0) n = 0;
    for (; n * FRAME_DT < t1 - 1e-6; n++) {
      const tl = n * FRAME_DT - t0;
      const p = pose(clamp(tl / sec, 0, 1), tl);
      this.last = p;
      this.frames.push(writeFrame(this.bx, p, this.round, this.exchange, phase, count()));
    }
    this.t = t1;
  }

  // ------------------------------------------------------------------ GameMatch
  advance(): void {
    if (this.win || this.finished) return;
    this.win = { index: this.winIndex, gameTime: r3(this.t) };
    this.pending.clear();
    this.emit({ t: r3(this.t), type: 'window', index: this.winIndex });
  }

  observe(slot: number): Record<string, unknown> {
    const me = this.bx[slot], op = this.bx[1 - slot];
    if (!me) return { error: 'unknown slot' };
    const totals = this.totals();
    const pub = (b: Boxer) => ({ health: r3(b.health), stamina: r3((b.stamina / b.st.staminaMax) * 100), guard: r3(b.guard), knockdowns: b.knockdowns, frame: b.cfg.frame });
    return {
      game: 'knockout', mode: '1v1', t: r3(this.t), window: this.win?.index ?? null,
      round: this.round, rounds: KNOCKOUT_ROUNDS, exchange: this.exchange, exchangesPerRound: KNOCKOUT_EXCHANGES_PER_ROUND,
      you: { slot, ...pub(me), counterReady: me.counterReady, combo: me.combo, lastMoves: me.history.slice(-6) },
      opponent: { slot: 1 - slot, name: this.cfg.participants[1 - slot].name, ...pub(op), lastMoves: op.history.slice(-6) },
      scorecards: this.cards.map((c) => ({ you: c[slot], opponent: c[1 - slot] })),
      totals: { you: totals[slot], opponent: totals[1 - slot] },
      lastExchange: this.lastEx ? this.relLast(slot) : null,
    };
  }

  private relLast(slot: number) {
    const l = this.lastEx as { moves: KnockoutAction[]; outcome: string[]; damage: number[] };
    return { yourMove: l.moves[slot], opponentMove: l.moves[1 - slot], yourOutcome: l.outcome[slot], opponentOutcome: l.outcome[1 - slot], damageDealt: l.damage[slot], damageTaken: l.damage[1 - slot] };
  }

  legalActions(_slot: number): Record<string, unknown> {
    return { move: [...MOVES], target: ['head', 'body'], targetAppliesTo: [...PUNCHES], example: { move: 'jab', target: 'head' } };
  }

  submit(slot: number, raw: unknown): { ok: true } | { ok: false; error: string } {
    if (!this.win) return { ok: false, error: 'no decision window is open' };
    if (slot !== 0 && slot !== 1) return { ok: false, error: 'unknown slot' };
    const v = validateKnockoutAction(raw);
    if (!v.ok) return v;
    this.pending.set(slot, v.action);
    return { ok: true };
  }

  private totals(): [number, number] {
    return this.cards.reduce<[number, number]>((a, c) => [a[0] + c[0], a[1] + c[1]], [0, 0]);
  }

  closeWindow(): void {
    if (!this.win) return;
    const acts: KnockoutAction[] = [];
    const fallback: number[] = [];
    const actions: Record<number, unknown> = {};
    for (let i = 0; i < 2; i++) {
      // every slot draws its decision rng (fixed consumption → submissions never shift other streams)
      const view = { me: this.bx[i], opp: this.bx[1 - i], round: this.round, exchange: this.exchange, myScore: this.totals()[i], oppScore: this.totals()[1 - i] };
      const auto = builtinDecide(this.strat[i].preset, view, this.drng[i]);
      const sub = this.pending.get(i);
      if (sub) acts.push(sub); else { acts.push(auto); fallback.push(i); }
      actions[i] = acts[i];
    }
    this.windows.push({ index: this.win.index, t: this.win.gameTime, actions, fallback });
    this.win = null;
    this.winIndex++;
    this.pending.clear();
    this.playExchange(acts as [KnockoutAction, KnockoutAction]);
  }

  private playExchange(acts: [KnockoutAction, KnockoutAction]) {
    const t0 = this.t;
    const res: ExchangeResult = resolveExchange(this.bx, acts, this.rng);
    const taken: [number, number] = [res.damage[1], res.damage[0]];
    this.lastEx = { moves: res.moves, outcome: res.outcome, damage: res.damage };
    this.emit({ t: r3(t0), type: 'exchange', round: this.round, idx: this.exchange, moves: res.moves, outcome: res.outcome, damage: res.damage, impactT: r3(t0 + KNOCKOUT_WINDUP_SEC), counter: res.counter });
    for (let i = 0; i < 2; i++) {
      if (res.outcome[i] === 'countered' && res.damage[i] >= 7) this.highlights.push({ t: r3(t0 + KNOCKOUT_WINDUP_SEC), label: `Counter! ${this.cfg.participants[i].name} makes ${acts[1 - i].move} pay`, intensity: 0.7 });
      else if (res.damage[i] >= 16) this.highlights.push({ t: r3(t0 + KNOCKOUT_WINDUP_SEC), label: `Huge ${acts[i].move} by ${this.cfg.participants[i].name}`, intensity: 0.65 });
    }
    const centre0 = this.centre;
    const kd = res.knockdown;
    this.span(KNOCKOUT_EXCHANGE_SEC, KnockoutPhase.Windup, (_k, tl) => {
      const p: [PoseOut, PoseOut] = [
        exchangePose(0, tl, centre0, res, taken[0], res.moves[1].target !== 'body'),
        exchangePose(1, tl, centre0, res, taken[1], res.moves[0].target !== 'body'),
      ];
      if (kd !== null && tl >= KNOCKOUT_WINDUP_SEC + 0.1) {
        const k = clamp((tl - KNOCKOUT_WINDUP_SEC - 0.1) / 0.6, 0, 1);
        p[kd] = { ...p[kd], anim: KnockoutAnim.Down, prog: k, down: 1, x: p[kd].x + (kd === 0 ? -0.35 : 0.35) * smooth(k) };
      }
      return p;
    });
    this.patchPhases(t0);
    // ring generalship: the boxer who dealt more pushes the centre toward the opponent
    this.centre = clamp(this.centre + (res.damage[0] - res.damage[1]) * 0.035, -1.5, 1.5);
    if (kd !== null) { if (this.knockdown(kd)) return; }
    this.exchange++;
    if (this.exchange > KNOCKOUT_EXCHANGES_PER_ROUND) this.endRound();
  }

  /** Overwrite phase field for the frames of the exchange just rendered (windup → impact → recover). */
  private patchPhases(t0: number) {
    const all = this.frames.all;
    const off = 2 * KNOCKOUT_FRAME_STRIDE + 2;
    for (let n = all.length - 1; n >= 0; n--) {
      const tl = n * FRAME_DT - t0;
      if (tl < -1e-6) break;
      all[n][off] = tl < KNOCKOUT_WINDUP_SEC - 1e-6 ? KnockoutPhase.Windup : tl < KNOCKOUT_WINDUP_SEC + 0.15 ? KnockoutPhase.Impact : KnockoutPhase.Recover;
    }
  }

  /** Knockdown sequence; returns true if the fight ended. */
  private knockdown(i: number): boolean {
    const b = this.bx[i], o = 1 - i;
    b.knockdowns++; b.roundKD++;
    const name = this.cfg.participants[i].name, oname = this.cfg.participants[o].name;
    this.emit({ t: r3(this.t - 1), type: 'knockdown', a: i, by: o, round: this.round, idx: this.exchange });
    this.highlights.push({ t: r3(this.t - 1), label: `Knockdown! ${oname} drops ${name}`, intensity: 0.9 });
    const downX = this.last[i].x, otherX = this.last[o].x;
    const corner = o === 0 ? -2.3 : 2.3;
    const downPose = (k: number): PoseOut => ({ x: downX, z: 0, anim: KnockoutAnim.Down, prog: 1, target: 0, react: 0, down: 1 });
    const neutral = (k: number): PoseOut => ({ x: otherX + (corner - otherX) * smooth(Math.min(1, k * 3)), z: 0, anim: KnockoutAnim.Idle, prog: k, target: 0, react: 0, down: 0 });
    if (b.knockdowns >= 3) {
      this.emit({ t: r3(this.t), type: 'ko', a: i, by: o, kind: 'TKO', round: this.round });
      this.highlights.push({ t: r3(this.t), label: `TKO: referee waves it off for ${oname}`, intensity: 1 });
      this.endFight(o, 'TKO');
      return true;
    }
    const p = getUpChance(b);
    const up = this.rng() < p;
    const countTo = up ? clamp(Math.round(10 - 7 * p + this.rng() * 2), 2, 9) : 10;
    for (let n = 1; n <= countTo; n++) {
      this.emit({ t: r3(this.t), type: 'count', a: i, n });
      const pair = (k: number): [PoseOut, PoseOut] => (i === 0 ? [downPose(k), neutral(((n - 1) + k) / countTo)] : [neutral(((n - 1) + k) / countTo), downPose(k)]);
      this.span(COUNT_SEC, KnockoutPhase.Count, pair, () => n);
    }
    if (!up) {
      this.emit({ t: r3(this.t), type: 'ko', a: i, by: o, kind: 'KO', round: this.round });
      this.highlights.push({ t: r3(this.t), label: `KO! ${oname} knocks out ${name}`, intensity: 1 });
      this.endFight(o, 'KO');
      return true;
    }
    b.health = Math.min(100, b.health + 6); b.stamina = Math.min(b.st.staminaMax, b.stamina + 15); b.guard = Math.max(b.guard, 0.6);
    this.emit({ t: r3(this.t), type: 'getup', a: i, at: countTo });
    const cx = this.centre;
    this.span(GETUP_SEC, KnockoutPhase.Count, (k) => {
      const g: PoseOut = { x: downX + (cx + (i === 0 ? -0.9 : 0.9) - downX) * smooth(k), z: 0, anim: KnockoutAnim.GetUp, prog: k, target: 0, react: 0, down: 0 };
      const ot: PoseOut = { x: corner + (cx + (o === 0 ? -0.9 : 0.9) - corner) * smooth(k), z: 0, anim: KnockoutAnim.Idle, prog: k, target: 0, react: 0, down: 0 };
      return i === 0 ? [g, ot] : [ot, g];
    }, () => countTo);
    return false;
  }

  private endRound() {
    const card = scoreRound(this.bx);
    this.cards.push(card);
    const totals = this.totals();
    this.emit({ t: r3(this.t), type: 'round_end', round: this.round, scores: card, totals });
    for (const b of this.bx) { b.roundKD = 0; b.rDamage = 0; b.rLanded = 0; b.rDefended = 0; b.rThrown = 0; }
    if (this.round >= KNOCKOUT_ROUNDS) {
      let w: number | null = totals[0] > totals[1] ? 0 : totals[1] > totals[0] ? 1 : null;
      // level cards → the referee's tie-break: clearly more damage landed over the fight
      if (w === null) {
        const dd = this.bx[0].damageDealt - this.bx[1].damageDealt;
        if (Math.abs(dd) > 2) w = dd > 0 ? 0 : 1;
      }
      if (w !== null) this.highlights.push({ t: r3(this.t), label: `${this.cfg.participants[w].name} wins on points ${Math.max(...totals)} to ${Math.min(...totals)}`, intensity: 0.6 });
      this.endFight(w, w === null ? 'draw' : 'decision');
      return;
    }
    // round break: corners, recover some stamina
    const s0 = this.last;
    this.exchange = KNOCKOUT_EXCHANGES_PER_ROUND;
    this.span(BREAK_SEC, KnockoutPhase.RoundBreak, (k) => {
      const go = smooth(Math.min(1, k * 2.5)), back = smooth(Math.max(0, (k - 0.7) / 0.3));
      const mk = (i: number): PoseOut => {
        const corner = i === 0 ? -2.4 : 2.4, home = i === 0 ? -0.9 : 0.9;
        const x = s0[i].x + (corner - s0[i].x) * go + (home - corner) * back;
        return { x, z: 0, anim: k > 0.15 && k < 0.7 ? KnockoutAnim.Recover : KnockoutAnim.Idle, prog: k, target: 0, react: 0, down: 0 };
      };
      return [mk(0), mk(1)];
    });
    for (const b of this.bx) { b.stamina = Math.min(b.st.staminaMax, b.stamina + 25); b.guard = 1; b.health = Math.min(100, b.health + 3); }
    this.centre = 0;
    this.round++;
    this.exchange = 1;
    this.emit({ t: r3(this.t), type: 'round_start', round: this.round });
  }

  private endFight(winner: number | null, reason: 'KO' | 'TKO' | 'decision' | 'draw') {
    this.winner = winner; this.reason = reason;
    // partial round is scored for the record (KO/TKO stop the fight mid-round)
    if (reason === 'KO' || reason === 'TKO') {
      if (this.cards.length < this.round) this.cards.push(scoreRound(this.bx));
    }
    this.emit({ t: r3(this.t), type: 'end', reason, winner });
    const s0 = this.last;
    this.span(END_SEC, KnockoutPhase.Ended, (k) => {
      const mk = (i: number): PoseOut => {
        if (winner === null) return { ...s0[i], anim: KnockoutAnim.Idle, prog: k, react: 0 };
        if (i === winner) return { x: s0[i].x, z: 0, anim: KnockoutAnim.Victory, prog: k, target: 0, react: 0, down: 0 };
        if (reason === 'KO' || reason === 'TKO') return { x: s0[i].x, z: 0, anim: KnockoutAnim.KO, prog: k, target: 0, react: 0, down: 1 };
        return { ...s0[i], anim: KnockoutAnim.Idle, prog: k, react: 0, down: 0 };
      };
      return [mk(0), mk(1)];
    });
    this.finished = true;
  }

  frame(): number[] { const a = this.frames.all; return a.length ? a[a.length - 1].slice() : []; }
  drainFrames(): number[][] { return this.frames.drain(); }
  drainEvents(): GameEvent[] { return this.ev.drain(); }

  finish(): GameReplay {
    if (this.replay) return this.replay;
    let guard = 0;
    while (!this.finished && guard++ < 1000) { this.advance(); if (this.win) this.closeWindow(); }
    const totals = this.totals();
    const teams = this.cfg.participants.map((p, i) => (Number.isInteger(p.team) ? p.team : i));
    const winnerTeam = this.winner === null ? null : teams[this.winner];
    const placements = this.winner === null ? [1, 1] : [this.winner === 0 ? 1 : 2, this.winner === 1 ? 1 : 2];
    const stats = this.bx.map((b, i) => {
      const thrown = PUNCHES.reduce((a, m) => a + b.thrown[m], 0), landed = PUNCHES.reduce((a, m) => a + b.landed[m], 0);
      return {
        health: r3(b.health), stamina: r3(b.stamina), knockdowns: b.knockdowns, points: totals[i],
        punchesThrown: thrown, punchesLanded: landed, accuracy: r3(thrown ? landed / thrown : 0),
        jabs: b.thrown.jab, crosses: b.thrown.cross, hooks: b.thrown.hook, uppercuts: b.thrown.uppercut,
        damageDealt: r3(b.damageDealt), damageTaken: r3(b.damageTaken), counters: b.counters, defended: b.defended,
        fallbackWindows: this.windows.filter((w) => w.fallback.includes(i)).length,
      };
    });
    const stateStr = [r3(this.t), this.reason, this.winner, totals.join(','), ...this.bx.map((b) => `${r3(b.health)},${r3(b.stamina)},${b.knockdowns},${r3(b.damageDealt)}`), this.ev.all.length, this.frames.all.length].join('|');
    this.replay = {
      game: 'knockout', rulesVersion: KNOCKOUT_RULES_VERSION, modeId: this.cfg.modeId || '1v1', venue: this.cfg.venue, seed: this.cfg.seed >>> 0,
      participants: this.cfg.participants.map((p, i) => ({ id: p.id, name: p.name, ownerName: p.ownerName, team: teams[i], kind: p.kind, loadout: this.bx[i].cfg })),
      hz: KNOCKOUT_REPLAY_HZ, stride: KNOCKOUT_FRAME_STRIDE, frames: this.frames.all, events: this.ev.all,
      highlights: this.highlights.slice().sort((a, b) => a.t - b.t), windows: this.windows,
      result: {
        winnerTeam, reason: this.reason, placements,
        teamScores: teams[0] === 0 ? [totals[0], totals[1]] : [totals[1], totals[0]],
        duration: r3(this.t), stats, checksum: fnv1a(stateStr),
      },
    };
    (this.replay as unknown as Record<string, unknown>).scorecards = this.cards;
    return this.replay;
  }
}

export type { BoxerConfig, KnockoutPresetId };
