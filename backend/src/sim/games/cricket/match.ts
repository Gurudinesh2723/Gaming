/** PROXPLAY CRICKET: GameMatch implementation. One decision window per ball (both players act at once), 30 Hz timeline. */
import { fnv1a, mulberry32, type Rng } from '../../rng';
import { EventLog, FrameLog, isObj, r3, unknownKeys } from '../common';
import type { DecisionWindow, GameEvent, GameMatch, GameReplay, Participant } from '../types';
import {
  BALL_SEC, CRICKET_FRAME_STRIDE, CRICKET_GLOBAL_FIELDS, CRICKET_MODES, CRICKET_REPLAY_HZ, CRICKET_RULES_VERSION, CricketPhase, CricketRole,
  DELIVERIES, IMPACT_SEC, LAND_SEC, OUTCOMES, RELEASE_SEC, SHOTS, SUPER_ROUNDS,
  type CricketAction, type CricketEvent, type CricketModeSpec, type CricketStrategy, type Delivery, type Shot,
} from './types';
import { cricketDecide, resolveBall, type BallResult, type CricketView } from './engine';
import { toCricketLoadout, toCricketStrategy } from './catalog';

const FRAME_DT = 1 / CRICKET_REPLAY_HZ;
const INTRO_SEC = 3, OVER_BREAK_SEC = 1.4, INNINGS_BREAK_SEC = 4, END_SEC = 3.5;

/** Validates the raw action shape for a role. */
export function parseCricketAction(raw: unknown, role: 'batting' | 'bowling'): { ok: true; action: CricketAction } | { ok: false; error: string } {
  const field = role === 'batting' ? 'shot' : 'delivery';
  const list = (role === 'batting' ? SHOTS : DELIVERIES) as readonly string[];
  if (typeof raw === 'string') raw = { [field]: raw };
  if (!isObj(raw)) return { ok: false, error: `action must be a JSON object like {"${field}":"${list[2]}"} (you are ${role})` };
  const uk = unknownKeys(raw, [field]);
  if (uk) return { ok: false, error: `you are ${role} this ball: send {"${field}": ${list.map((x) => `"${x}"`).join('|')}}; ${uk}` };
  const v = raw[field];
  if (typeof v !== 'string' || !list.includes(v)) return { ok: false, error: `${field} must be one of ${list.join('|')} (you are ${role} this ball)` };
  return { ok: true, action: (role === 'batting' ? { shot: v as Shot } : { delivery: v as Delivery }) };
}

interface Bat { runs: number; wickets: number; balls: number; fours: number; sixes: number; superRuns: number; dots: number }
interface Bowl { wickets: number; runs: number; balls: number; dots: number }
interface BallLog { innings: number; ball: number; batter: number; delivery: Delivery; shot: Shot; outcome: string; runs: number }

export class CricketMatch implements GameMatch {
  readonly hz = CRICKET_REPLAY_HZ;
  readonly stride = CRICKET_FRAME_STRIDE;
  private spec: CricketModeSpec;
  private strat: CricketStrategy[];
  private rng: Rng;
  private drng: Rng[];
  private t = 0;
  private win: DecisionWindow | null = null;
  private winIndex = 0;
  private pending = new Map<number, CricketAction>();
  private windows: GameReplay['windows'] = [];
  private ev = new EventLog<GameEvent>();
  private frames = new FrameLog();
  private highlights: GameReplay['highlights'] = [];
  private replay: GameReplay | null = null;
  private finished = false;
  private winner: number | null = null;
  private reason = 'tied';
  private margin = '';
  // match state
  private batFirst: number;
  /** 1, 2 = main innings; 3.. = super balls (3 = round 1 first batter, 4 = round 1 second batter, ...) */
  private innings = 1;
  private batter: number;
  private bowler: number;
  private inBalls = 0;
  private inRuns = 0;
  private inWkts = 0;
  private target: number | null = null;
  private superRuns: [number, number] = [0, 0]; // per round, by slot
  private bat: Bat[] = [0, 1].map(() => ({ runs: 0, wickets: 0, balls: 0, fours: 0, sixes: 0, superRuns: 0, dots: 0 }));
  private bowl: Bowl[] = [0, 1].map(() => ({ wickets: 0, runs: 0, balls: 0, dots: 0 }));
  private shotsOf: Shot[][] = [[], []];
  private delivOf: Delivery[][] = [[], []];
  private log: BallLog[] = [];
  private thisOver: string[] = [];
  private wicketStreak = 0;
  private lastBall: (BallLog & { wicket: string | null; dist: number }) | null = null;
  // presentation (frame) state
  private g: number[] = new Array(CRICKET_GLOBAL_FIELDS).fill(0);

  constructor(private cfg: { seed: number; modeId: string; venue?: string; participants: Participant[] }) {
    if (cfg.participants.length !== 2) throw new Error('cricket requires exactly 2 participants');
    this.spec = CRICKET_MODES[cfg.modeId] ?? CRICKET_MODES['2over'];
    const seed = cfg.seed >>> 0;
    this.rng = mulberry32(seed ^ 0xc41c4e7);
    this.drng = [mulberry32((seed * 2654435761 + 0x3131) >>> 0), mulberry32((seed * 2654435761 + 0x4242) >>> 0)];
    this.strat = cfg.participants.map((p) => toCricketStrategy(p.strategy));
    const toss = this.rng() < 0.5 ? 0 : 1;
    this.batFirst = toss; // the toss winner bats first
    this.batter = toss; this.bowler = 1 - toss;
    this.g.fill(-1);
    this.setG();
    this.emit({ t: 0, type: 'toss', winner: toss, bats: toss });
    this.span(INTRO_SEC, CricketPhase.Intro);
    this.startInnings();
  }

  get done() { return this.finished; }
  get time() { return r3(this.t); }
  get window() { return this.win; }
  private get superBall() { return this.innings >= 3; }
  private get superRound() { return this.innings >= 3 ? Math.floor((this.innings - 3) / 2) + 1 : 0; }
  private get ballsInInnings() { return this.superBall ? 1 : this.spec.balls; }
  private get wktsInInnings() { return this.superBall ? 1 : this.spec.wickets; }

  // ------------------------------------------------------------------ timeline
  private emit(e: CricketEvent) { this.ev.push(e as unknown as GameEvent); }
  private setG() {
    const G = this.g;
    G[0] = this.innings; G[1] = this.inBalls; G[4] = this.target ?? 0; G[10] = this.batter; G[11] = this.bowler;
  }
  private writeFrame(phase: CricketPhase): number[] {
    const f: number[] = new Array(2 * CRICKET_FRAME_STRIDE + CRICKET_GLOBAL_FIELDS);
    for (let s = 0; s < 2; s++) {
      const o = s * CRICKET_FRAME_STRIDE, b = this.bat[s];
      f[o] = b.runs; f[o + 1] = b.wickets; f[o + 2] = b.balls;
      f[o + 3] = this.finished ? CricketRole.None : s === this.batter ? CricketRole.Batting : CricketRole.Bowling;
      f[o + 4] = b.superRuns; f[o + 5] = b.fours + b.sixes;
    }
    const go = 2 * CRICKET_FRAME_STRIDE;
    for (let k = 0; k < CRICKET_GLOBAL_FIELDS; k++) f[go + k] = this.g[k];
    f[go + 2] = phase;
    return f;
  }
  /** Emit frames at absolute multiples of 1/hz for `sec`; `fill(frame, tl)` may patch each frame. */
  private span(sec: number, phase: CricketPhase, fill?: (f: number[], tl: number) => void) {
    const t0 = this.t, t1 = t0 + sec;
    let k = Math.ceil(t0 * CRICKET_REPLAY_HZ - 1e-6);
    if (this.frames.all.length === 0) k = 0;
    const base = this.writeFrame(phase);
    for (; k * FRAME_DT < t1 - 1e-6; k++) {
      const f = base.slice();
      if (fill) fill(f, k * FRAME_DT - t0);
      this.frames.push(f);
    }
    this.t = t1;
  }

  private startInnings() {
    this.inBalls = 0; this.inRuns = 0; this.inWkts = 0; this.thisOver = []; this.wicketStreak = 0;
    if (this.innings === 2) this.target = this.bat[this.batFirst].runs + 1;
    else if (this.superBall && this.innings % 2 === 0) this.target = this.superRuns[1 - this.batter] + 1;
    else if (this.superBall) this.target = null;
    this.setG();
    this.g[5] = -1; this.g[6] = -1; this.g[7] = -1; this.g[3] = 0; this.g[8] = 0; this.g[9] = 0;
    if (this.superBall && this.innings % 2 === 1) this.emit({ t: r3(this.t), type: 'super_start', round: this.superRound });
    this.emit({ t: r3(this.t), type: 'innings_start', innings: this.innings, batter: this.batter, bowler: this.bowler, target: this.target, balls: this.ballsInInnings, wickets: this.wktsInInnings });
  }

  // ------------------------------------------------------------------ GameMatch
  advance(): void {
    if (this.win || this.finished) return;
    this.win = { index: this.winIndex, gameTime: r3(this.t) };
    this.pending.clear();
    this.emit({ t: r3(this.t), type: 'window', index: this.winIndex });
  }

  roleOf(slot: number): 'batting' | 'bowling' { return slot === this.batter ? 'batting' : 'bowling'; }

  private view(slot: number): CricketView {
    const role = this.roleOf(slot);
    const opp = 1 - slot;
    const needed = this.target !== null ? Math.max(0, this.target - this.inRuns) : null;
    return {
      role, ballsLeft: this.ballsInInnings - this.inBalls, wicketsLeft: this.wktsInInnings - this.inWkts, needed,
      oppRecent: (role === 'batting' ? this.delivOf[opp] : this.shotsOf[opp]).slice(-12),
      myRecent: (role === 'batting' ? this.shotsOf[slot] : this.delivOf[slot]).slice(-12),
      superBall: this.superBall,
    };
  }

  observe(slot: number): Record<string, unknown> {
    if (slot !== 0 && slot !== 1) return { error: 'unknown slot' };
    const opp = 1 - slot;
    const role = this.roleOf(slot);
    const ps = this.cfg.participants;
    const card = (s: number) => ({
      slot: s, name: ps[s].name, runs: this.bat[s].runs, wickets_lost: this.bat[s].wickets, balls_faced: this.bat[s].balls,
      fours: this.bat[s].fours, sixes: this.bat[s].sixes, super_runs: this.bat[s].superRuns,
      wickets_taken: this.bowl[s].wickets, runs_conceded: this.bowl[s].runs, balls_bowled: this.bowl[s].balls,
    });
    const ballsLeft = this.ballsInInnings - this.inBalls;
    const needed = this.target !== null ? Math.max(0, this.target - this.inRuns) : null;
    return {
      game: 'cricket', mode: this.cfg.modeId, t: r3(this.t), window: this.win?.index ?? null,
      overs: this.spec.overs, balls_per_innings: this.spec.balls, wickets_per_innings: this.spec.wickets,
      innings: this.superBall ? 'super_ball' : this.innings, super_round: this.superBall ? this.superRound : null,
      role, you: card(slot), opponent: card(opp),
      score: {
        batting: this.batter, runs: this.inRuns, wickets: this.inWkts, balls: this.inBalls, balls_left: ballsLeft,
        wickets_left: this.wktsInInnings - this.inWkts, overs: `${Math.floor(this.inBalls / 6)}.${this.inBalls % 6}`,
      },
      target: this.target, runs_needed: needed,
      required_per_ball: needed !== null && ballsLeft > 0 ? r3(needed / ballsLeft) : null,
      first_innings: this.innings >= 2 ? { batter: this.batFirst, runs: this.bat[this.batFirst].runs, wickets: this.bat[this.batFirst].wickets } : null,
      this_over: this.thisOver.slice(),
      opponent_recent: (role === 'batting' ? this.delivOf[opp] : this.shotsOf[opp]).slice(-12),
      your_recent: (role === 'batting' ? this.shotsOf[slot] : this.delivOf[slot]).slice(-12),
      opponent_choices: { shots: this.shotsOf[opp].slice(-30), deliveries: this.delivOf[opp].slice(-30) },
      last_ball: this.lastBall,
      recent_balls: this.log.slice(-12),
    };
  }

  legalActions(slot: number): Record<string, unknown> {
    const role = this.roleOf(slot);
    return role === 'batting'
      ? { role, field: 'shot', shot: [...SHOTS], example: { shot: 'drive' } }
      : { role, field: 'delivery', delivery: [...DELIVERIES], example: { delivery: 'good_length' } };
  }

  submit(slot: number, raw: unknown): { ok: true } | { ok: false; error: string } {
    if (!this.win) return { ok: false, error: 'no decision window is open' };
    if (slot !== 0 && slot !== 1) return { ok: false, error: 'unknown slot' };
    const v = parseCricketAction(raw, this.roleOf(slot));
    if (!v.ok) return v;
    this.pending.set(slot, v.action);
    return { ok: true };
  }

  closeWindow(): void {
    if (!this.win) return;
    const acts: CricketAction[] = [];
    const fallback: number[] = [];
    const actions: Record<number, unknown> = {};
    for (let i = 0; i < 2; i++) {
      // every slot draws its decision rng (fixed consumption: submissions never shift other streams)
      const view = this.view(i);
      const auto = cricketDecide(this.strat[i].preset, view, this.drng[i]);
      const autoAct: CricketAction = view.role === 'batting' ? { shot: auto as Shot } : { delivery: auto as Delivery };
      const sub = this.pending.get(i);
      if (sub) acts.push(sub); else { acts.push(autoAct); fallback.push(i); }
      actions[i] = acts[i];
    }
    this.windows.push({ index: this.win.index, t: this.win.gameTime, actions, fallback });
    this.win = null;
    this.winIndex++;
    this.pending.clear();
    const shot = (acts[this.batter] as { shot: Shot }).shot;
    const delivery = (acts[this.bowler] as { delivery: Delivery }).delivery;
    this.playBall(delivery, shot);
  }

  private playBall(delivery: Delivery, shot: Shot) {
    const t0 = this.t;
    const res: BallResult = resolveBall(delivery, shot, this.rng);
    const bt = this.batter, bw = this.bowler;
    const P = this.cfg.participants;
    const ballsLeftBefore = this.ballsInInnings - this.inBalls;
    const neededBefore = this.target !== null ? this.target - this.inRuns : null;
    this.shotsOf[bt].push(shot); this.delivOf[bw].push(delivery);
    this.inBalls++;
    this.g[1] = this.inBalls;
    const pre = this.writeFrame(CricketPhase.Ball);
    // apply the result to the real state
    const b = this.bat[bt], w = this.bowl[bw];
    this.inRuns += res.runs;
    if (this.superBall) b.superRuns += res.runs; else { b.runs += res.runs; b.balls++; }
    if (res.runs === 4) b.fours++;
    if (res.runs === 6) b.sixes++;
    if (!this.superBall) { w.runs += res.runs; w.balls++; }
    if (res.runs === 0) { b.dots++; if (!this.superBall) w.dots++; }
    if (res.wicket) { this.inWkts++; if (!this.superBall) { b.wickets++; w.wickets++; } this.wicketStreak++; } else this.wicketStreak = 0;
    if (this.superBall) this.superRuns[bt] += res.runs;
    const mark = res.wicket ? 'W' : res.runs === 0 ? 'dot' : String(res.runs);
    this.thisOver.push(mark);
    const entry: BallLog = { innings: this.innings, ball: this.inBalls, batter: bt, delivery, shot, outcome: res.outcome, runs: res.runs };
    this.log.push(entry);
    this.lastBall = { ...entry, wicket: res.wicket, dist: res.dist };
    const over = Math.floor((this.inBalls - 1) / 6) + 1;
    this.emit({
      t: r3(t0), type: 'ball', innings: this.innings, ball: this.inBalls, over, batter: bt, bowler: bw, delivery, shot,
      outcome: res.outcome, runs: res.runs, wicket: res.wicket, dir: res.dir, dist: res.dist,
      releaseT: r3(t0 + RELEASE_SEC), impactT: r3(t0 + IMPACT_SEC), landT: r3(t0 + LAND_SEC), score: this.inRuns, wickets: this.inWkts,
    });
    // highlights
    const imp = t0 + IMPACT_SEC;
    const chased = this.target !== null && this.inRuns >= this.target;
    const lastBall = ballsLeftBefore === 1;
    if (res.runs === 6) this.highlights.push({ t: r3(imp), label: `SIX! ${P[bt].name} clears the rope by ${Math.round(res.dist - 65)} m`, intensity: 0.8 });
    if (res.wicket) this.highlights.push({ t: r3(imp), label: `WICKET! ${P[bt].name} ${wicketText(res.wicket)} ${P[bw].name}`, intensity: this.wicketStreak >= 3 ? 0.95 : 0.85 });
    if (this.wicketStreak === 3) this.highlights.push({ t: r3(imp + 0.2), label: `Hat trick for ${P[bw].name}`, intensity: 0.95 });
    if (lastBall && neededBefore !== null && neededBefore <= 6 && !this.superBall) {
      this.highlights.push({ t: r3(imp), label: chased ? `Last ball finish! ${P[bt].name} gets home` : `${P[bw].name} defends ${neededBefore} off the last ball`, intensity: 1 });
    }
    // timeline of the ball: run up, release, impact, flight, settle
    const post = this.writeFrame(CricketPhase.Ball);
    const G = 2 * CRICKET_FRAME_STRIDE;
    const dIdx = DELIVERIES.indexOf(delivery), sIdx = SHOTS.indexOf(shot), oIdx = OUTCOMES.indexOf(res.outcome);
    this.span(BALL_SEC, CricketPhase.Ball, (f, tl) => {
      const src = tl >= LAND_SEC - 1e-6 ? post : pre;
      for (let i = 0; i < f.length; i++) f[i] = src[i];
      f[G + 3] = r3(tl);
      f[G + 5] = tl >= RELEASE_SEC - 1e-6 ? dIdx : -1;
      f[G + 6] = tl >= IMPACT_SEC - 1e-6 ? sIdx : -1;
      f[G + 7] = tl >= IMPACT_SEC - 1e-6 ? oIdx : -1;
      f[G + 8] = tl >= IMPACT_SEC - 1e-6 ? res.dir : 0;
      f[G + 9] = tl >= IMPACT_SEC - 1e-6 ? res.dist : 0;
    });
    // keep the finished ball visible in the global header until the next ball
    this.g[3] = BALL_SEC; this.g[5] = dIdx; this.g[6] = sIdx; this.g[7] = oIdx; this.g[8] = res.dir; this.g[9] = res.dist;
    this.afterBall();
  }

  private afterBall() {
    const P = this.cfg.participants;
    const chased = this.target !== null && this.inRuns >= this.target;
    const allOut = this.inWkts >= this.wktsInInnings;
    const ballsDone = this.inBalls >= this.ballsInInnings;
    if (!(chased || allOut || ballsDone)) {
      if (this.inBalls % 6 === 0) {
        this.emit({ t: r3(this.t), type: 'over', innings: this.innings, over: this.inBalls / 6, runs: this.inRuns, wickets: this.inWkts });
        this.thisOver = [];
        this.span(OVER_BREAK_SEC, CricketPhase.OverBreak);
      }
      return;
    }
    const reason = chased ? 'chased' : allOut ? 'all_out' : 'balls';
    this.emit({ t: r3(this.t), type: 'innings_end', innings: this.innings, batter: this.batter, runs: this.inRuns, wickets: this.inWkts, balls: this.inBalls, reason });
    if (this.innings === 1) {
      this.highlights.push({ t: r3(this.t), label: `${P[this.batter].name} sets ${this.inRuns + 1} to win`, intensity: 0.5 });
      return this.nextInnings();
    }
    if (this.innings === 2) {
      const first = this.bat[this.batFirst].runs, second = this.inRuns;
      if (second > first) return this.endMatch(this.batter, 'chased', `by ${this.wktsInInnings - this.inWkts} wicket${this.wktsInInnings - this.inWkts === 1 ? '' : 's'} (${this.ballsInInnings - this.inBalls} ball${this.ballsInInnings - this.inBalls === 1 ? '' : 's'} left)`);
      if (second < first) return this.endMatch(this.bowler, 'defended', `by ${first - second} run${first - second === 1 ? '' : 's'}`);
      this.highlights.push({ t: r3(this.t), label: `Scores level on ${first}: super ball!`, intensity: 0.9 });
      return this.nextInnings();
    }
    // super ball
    if (this.innings % 2 === 1) return this.nextInnings();
    const a = this.superRuns[this.bowler], bRuns = this.superRuns[this.batter];
    if (bRuns > a) return this.endMatch(this.batter, 'super_ball', `in super ball round ${this.superRound}`);
    if (bRuns < a) return this.endMatch(this.bowler, 'super_ball', `in super ball round ${this.superRound}`);
    if (this.superRound >= SUPER_ROUNDS) return this.endMatch(null, 'tied', 'tied after super balls');
    this.superRuns = [0, 0];
    return this.nextInnings();
  }

  private nextInnings() {
    const second = 1 - this.batFirst;
    this.span(INNINGS_BREAK_SEC, CricketPhase.InningsBreak);
    this.innings++;
    if (this.innings === 2) { this.batter = second; this.bowler = this.batFirst; }
    else {
      // super balls: the side that batted second bats first in every round
      const first = this.innings % 2 === 1;
      this.batter = first ? second : this.batFirst; this.bowler = 1 - this.batter;
    }
    this.startInnings();
  }

  private endMatch(winner: number | null, reason: string, margin: string) {
    this.winner = winner; this.reason = reason; this.margin = margin;
    const P = this.cfg.participants;
    if (winner !== null) this.highlights.push({ t: r3(this.t), label: `${P[winner].name} wins ${margin}`, intensity: 1 });
    this.emit({ t: r3(this.t), type: 'end', winner, reason, margin });
    this.finished = true;
    this.span(END_SEC, CricketPhase.Ended);
  }

  frame(): number[] { const a = this.frames.all; return a.length ? a[a.length - 1].slice() : []; }
  drainFrames(): number[][] { return this.frames.drain(); }
  drainEvents(): GameEvent[] { return this.ev.drain(); }

  finish(): GameReplay {
    if (this.replay) return this.replay;
    let guard = 0;
    while (!this.finished && guard++ < 1000) { this.advance(); if (this.win) this.closeWindow(); }
    const teams = this.cfg.participants.map((p, i) => (Number.isInteger(p.team) ? p.team : i));
    const winnerTeam = this.winner === null ? null : teams[this.winner];
    const placements = this.winner === null ? [1, 1] : [this.winner === 0 ? 1 : 2, this.winner === 1 ? 1 : 2];
    const stats = [0, 1].map((i) => {
      const b = this.bat[i], w = this.bowl[i];
      return {
        runs: b.runs, ballsFaced: b.balls, fours: b.fours, sixes: b.sixes, wicketsLost: b.wickets,
        strikeRate: r3(b.balls ? (100 * b.runs) / b.balls : 0), dotsFaced: b.dots, superRuns: b.superRuns,
        wicketsTaken: w.wickets, runsConceded: w.runs, ballsBowled: w.balls, dotsBowled: w.dots,
        economy: r3(w.balls ? (6 * w.runs) / w.balls : 0), battedFirst: i === this.batFirst,
        fallbackWindows: this.windows.filter((x) => x.fallback.includes(i)).length,
      };
    });
    const ts = [0, 0];
    teams.forEach((t, i) => { if (t === 0 || t === 1) ts[t] = this.bat[i].runs; });
    const stateStr = [r3(this.t), this.reason, this.winner, this.margin, ...this.bat.map((b) => `${b.runs},${b.wickets},${b.balls},${b.superRuns}`), this.log.map((l) => l.outcome).join(''), this.ev.all.length, this.frames.all.length].join('|');
    this.replay = {
      game: 'cricket' as GameReplay['game'], rulesVersion: CRICKET_RULES_VERSION, modeId: this.cfg.modeId, venue: this.cfg.venue, seed: this.cfg.seed >>> 0,
      participants: this.cfg.participants.map((p, i) => ({ id: p.id, name: p.name, ownerName: p.ownerName, team: teams[i], kind: p.kind, loadout: toCricketLoadout(p.loadout) })),
      hz: CRICKET_REPLAY_HZ, stride: CRICKET_FRAME_STRIDE, frames: this.frames.all, events: this.ev.all,
      highlights: this.highlights.slice().sort((a, b) => a.t - b.t), windows: this.windows,
      result: { winnerTeam, reason: this.reason, placements, teamScores: ts, duration: r3(this.t), stats, checksum: fnv1a(stateStr) },
    };
    const extra = this.replay as unknown as Record<string, unknown>;
    extra.margin = this.margin;
    extra.battedFirst = this.batFirst;
    extra.balls = this.log;
    return this.replay;
  }
}

function wicketText(k: string) {
  return k === 'bowled' ? 'is bowled by' : k === 'lbw' ? 'is trapped in front by' : k === 'caught_behind' ? 'edges behind off' : k === 'run_out' ? 'is run out against' : k === 'stumped' ? 'is stumped off' : 'is caught off';
}
