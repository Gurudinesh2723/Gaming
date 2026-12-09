/**
 * PRISM CIRCUIT: GameMatch implementation. One decision window per step; every unfinished board of the stage has one
 * acting agent in it (actingSlots). Boards resolve concurrently: each keeps its own timeline inside the step and the
 * step lasts as long as the longest board. Cups run heats, semis and the final inside this one match.
 */
import { fnv1a, mulberry32 } from '../../rng';
import { EventLog, FrameLog, isObj, r3 } from '../common';
import type { DecisionWindow, GameEvent, GameMatch, GameReplay, Participant } from '../types';
import { prismDecide } from './ai';
import { PRISM_PLANS, toPrismLoadout, toPrismStrategy, type PrismStagePlan } from './catalog';
import {
  PC_T, boardRanking, cloneBoard, legalChoices, levelOf, prismTrack, recolourTrack, resolveTurn, switchTarget, toLine, trayCode,
  trayTotal, type PcBoard, type PrismLayout, type StatKey, type TurnIO,
} from './track';
import {
  PC_COLOURS, PC_FRAME_STRIDE, PC_GLOBAL_FIELDS, PC_LANES, PC_MAX_BOARDS, PC_OVERCHARGE, PC_REPLAY_HZ, PC_REPLAY_HZ_BIG, PC_TILE_NAMES,
  PRISM_KINDS, PRISM_NAMES, PRISM_RULES_VERSION, PRISM_VENUES, PcFlag, PcGlobal, PcPhase,
  type PrismAction, type PrismKind, type PrismStageInfo, type PrismStrategy,
} from './types';

type Stats = Record<StatKey | 'finishes' | 'extra_turns', number>;
/** Extra roll beat (camera focus on the single board) so duels and races are not over in a blink. */
const PC_ROLL_BEAT: Record<string, number> = { '1v1': 2.8, ffa6: 1.0 };
const STAT_KEYS: (StatKey | 'finishes' | 'extra_turns')[] = ['collects', 'prisms', 'bumps', 'bumped', 'boosts', 'switches', 'pads', 'ramps', 'tiles', 'overcharges', 'finishes', 'extra_turns'];

export function prismKindFor(venue: string | undefined, seed: number): PrismKind {
  const byVenue = PRISM_KINDS.find((k) => PRISM_VENUES[k] === venue || k === venue);
  return byVenue ?? PRISM_KINDS[(seed >>> 0) % PRISM_KINDS.length];
}

/** Validates a raw action against the acting agent's board. */
export function parsePrismAction(raw: unknown, b: PcBoard, ai: number): { ok: true; action: PrismAction } | { ok: false; error: string } {
  const shape = 'action must be an object like {"choice": "move"} or {"choice": "switch", "side": "out"}; see legal_actions';
  if (!isObj(raw)) return { ok: false, error: shape };
  const allowed = ['choice', 'side'];
  const bad = Object.keys(raw).filter((k) => !allowed.includes(k));
  if (bad.length) return { ok: false, error: `unknown field(s): ${bad.join(', ')} (allowed: ${allowed.join(', ')})` };
  const a = b.agents[ai];
  const choice = raw.choice;
  if (choice !== 'move' && choice !== 'switch' && choice !== 'boost') return { ok: false, error: '"choice" must be "move", "switch" or "boost"' };
  if (choice !== 'switch') {
    if (raw.side !== undefined && raw.side !== null) return { ok: false, error: '"side" is only used with "choice": "switch"' };
    if (choice === 'boost' && b.colour !== a.home) {
      return { ok: false, error: `"boost" needs the colour die to show your home colour ${PC_COLOURS[a.home]} (it shows ${PC_COLOURS[b.colour] ?? 'nothing'})` };
    }
    return { ok: true, action: { choice } };
  }
  if (raw.side !== 'in' && raw.side !== 'out') return { ok: false, error: '"switch" needs "side": "in" (toward lane 0) or "out" (toward lane 5)' };
  if (switchTarget(b.L, a.lane, raw.side) < 0) {
    const why = b.L.levels === 3 ? 'lanes of another level are reached by ramps only' : 'there is no lane on that side';
    return { ok: false, error: `cannot switch ${raw.side} from lane ${a.lane}: ${why}` };
  }
  return { ok: true, action: { choice, side: raw.side } };
}

interface Snap { agents: { slot: number; lane: number; index: number; level: number; flags: number; place: number; tray: number }[]; actor: number; move: number; colour: number; round: number; epoch: number }

export class PrismMatch implements GameMatch {
  readonly hz: number;
  readonly stride = PC_FRAME_STRIDE;
  private n: number;
  private teams: number[];
  private strat: PrismStrategy[];
  private seed: number;
  private rng: () => number;
  private plans: PrismStagePlan[];
  private stageIdx = -1;
  private stages: PrismStageInfo[] = [];
  private layout!: PrismLayout;
  private boards: PcBoard[] = [];
  private boardOf: number[];
  private idxOf: number[];
  private eliminated: boolean[];
  private qualified: boolean[];
  private boardPlace: number[];
  private finalPlace: number[];
  private stageReached: number[];
  private finishRound: number[];
  private rollSec: number;
  private t = 0;
  private phase = PcPhase.Intro;
  private win: DecisionWindow | null = null;
  private winIndex = 0;
  private pending = new Map<number, PrismAction>();
  private windows: GameReplay['windows'] = [];
  private ev = new EventLog<GameEvent>();
  private frames = new FrameLog();
  private highlights: GameReplay['highlights'] = [];
  private finished = false;
  private winner = -1;
  private reason = 'finish';
  private stats: Stats[];
  private replay: GameReplay | null = null;
  /** boards whose acting agent earned the Overcharge extra roll */
  private extraTurn = new Set<number>();

  constructor(private cfg: { seed: number; modeId: string; venue?: string; participants: Participant[] }) {
    const ps = cfg.participants;
    this.n = ps.length;
    const plans = PRISM_PLANS[cfg.modeId];
    if (!plans) throw new Error(`prismcircuit: unknown mode ${cfg.modeId}`);
    const need = plans[0].boards * plans[0].size;
    if (this.n !== need) throw new Error(`prismcircuit ${cfg.modeId} requires ${need} participants`);
    this.seed = cfg.seed >>> 0;
    this.hz = this.n > 6 ? PC_REPLAY_HZ_BIG : PC_REPLAY_HZ;
    this.rollSec = PC_T.ROLL + (PC_ROLL_BEAT[cfg.modeId] ?? 0);
    this.rng = mulberry32((this.seed * 2246822519 + 0x6a09e667) >>> 0);
    const kind = prismKindFor(cfg.venue, this.seed);
    this.plans = plans.map((p) => ({ ...p, kind: p.kind ?? kind }));
    this.teams = ps.map((p, i) => (Number.isInteger(p.team) ? p.team : i));
    this.strat = ps.map((p) => toPrismStrategy(p.strategy));
    this.boardOf = ps.map(() => -1);
    this.idxOf = ps.map(() => -1);
    this.eliminated = ps.map(() => false);
    this.qualified = ps.map(() => false);
    this.boardPlace = ps.map(() => 0);
    this.finalPlace = ps.map(() => 0);
    this.stageReached = ps.map(() => 0);
    this.finishRound = ps.map(() => 0);
    this.stats = ps.map(() => Object.fromEntries(STAT_KEYS.map((k) => [k, 0])) as Stats);
    // stage 1 seating: duel and race keep seat order; cups shuffle every agent into the heats (seeded)
    const order = ps.map((_, i) => i);
    if (plans[0].boards > 1) this.shuffle(order);
    this.startStage(0, order);
    this.prepare();
  }

  get done() { return this.finished; }
  get time() { return r3(this.t); }
  get window() { return this.win; }
  get seatList(): number[] { return this.cfg.participants.map((_, i) => i); }
  actingSlots(): number[] {
    if (!this.win) return [];
    return this.boards.filter((b) => b.actor >= 0).map((b) => b.agents[b.actor].slot);
  }
  private name(slot: number) { return this.cfg.participants[slot].name; }
  private seedKey() { return `${this.seed}:${this.stageIdx}`; }
  private shuffle<T>(a: T[]) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(this.rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

  // ------------------------------------------------------------------ stages
  private startStage(index: number, seats: number[]) {
    const plan = this.plans[index];
    const kind = plan.kind as PrismKind;
    this.stageIdx = index;
    this.layout = prismTrack(kind, (this.seed + index * 7919) >>> 0);
    const L = this.layout;
    this.boardOf.fill(-1);
    this.idxOf.fill(-1);
    this.qualified.fill(false);
    this.boardPlace.fill(0);
    this.boards = [];
    for (let bi = 0; bi < plan.boards; bi++) {
      const slots = seats.slice(bi * plan.size, (bi + 1) * plan.size);
      // lanes: a seeded rotation of the lanes (a duel uses the two middle lanes, which share a level in the final)
      const pool = plan.size === 2 ? [2, 3] : Array.from({ length: PC_LANES }, (_, k) => k);
      const lanes = this.shuffle(pool.slice()).slice(0, plan.size);
      const order = this.shuffle(slots.map((_, i) => i));
      const b: PcBoard = {
        id: bi, L, track: L.track.map((r) => r.slice()), epoch: 0,
        agents: slots.map((slot, i) => ({ slot, lane: lanes[i], index: 0, tray: [0, 0, 0, 0, 0, 0], home: lanes[i], finished: 0, unlocked: false, bumped: 0, bumps: 0, streak: 0, overUsed: false, dist: 0 })),
        order, turnIdx: 0, round: 1, finishedCount: 0, need: Math.min(plan.qualifiers, plan.size - 1), done: false, endReason: null, actor: -1, move: 0, colour: -1,
      };
      slots.forEach((slot, i) => { this.boardOf[slot] = bi; this.idxOf[slot] = i; this.stageReached[slot] = index + 1; });
      this.boards.push(b);
    }
    const info: PrismStageInfo = {
      index, of: this.plans.length, kind, name: PRISM_NAMES[kind], title: plan.title, venue: PRISM_VENUES[kind],
      lanes: L.lanes, levels: L.levels, lap: L.lap, round_cap: L.roundCap, qualifiers: plan.qualifiers, need: L.need,
      track: L.track.map((r) => r.slice()), cross: L.cross.slice(), partner: L.partner.slice(), recolour_every: L.recolourEvery,
      boards: this.boards.map((b) => b.agents.map((a) => a.slot)), lanes_of: this.boards.map((b) => b.agents.map((a) => a.lane)),
      home: this.boards.map((b) => b.agents.map((a) => a.home)), order: this.boards.map((b) => b.order.map((i) => b.agents[i].slot)),
    };
    this.stages.push(info);
    this.emit({ type: 'stage', ...info });
    this.highlights.push({ t: r3(this.t), label: `${plan.title}: ${PRISM_NAMES[kind]}`, intensity: 0.4 });
    this.span(PC_T.INTRO, PcPhase.Intro);
    for (const b of this.boards) this.emit({ type: 'round', board: b.id, round: 1 });
  }

  /** Picks the next actor on every board, stage changes and the rolls until a window can open (or the match ends). */
  private prepare() {
    for (let guard = 0; guard < 200 && !this.finished; guard++) {
      for (const b of this.boards) this.startTurn(b);
      if (this.boards.every((b) => b.done)) { this.stageResults(); continue; }
      const rolled = this.boards.filter((b) => b.actor >= 0);
      if (!rolled.length) continue;
      for (const b of rolled) {
        const a = b.agents[b.actor];
        b.move = 1 + Math.floor(this.rng() * 6);
        b.colour = Math.floor(this.rng() * 6);
        this.emit({ type: 'roll', board: b.id, player: a.slot, move: b.move, colour: b.colour, home: b.colour === a.home, sec: this.rollSec });
      }
      this.span(this.rollSec, PcPhase.Roll);
      return;
    }
  }

  private startTurn(b: PcBoard) {
    if (b.done || b.actor >= 0) return;
    for (let guard = 0; guard < 16; guard++) {
      const ai = b.order[b.turnIdx], a = b.agents[ai];
      if (a.finished) { this.advanceTurn(b, null); if (b.done) return; continue; }
      const extra = this.extraTurn.delete(b.id);
      this.emit({ type: 'turn', board: b.id, player: a.slot, round: b.round, extra });
      b.actor = ai;
      return;
    }
    // every agent of the board finished (cannot happen: the board ends earlier)
    this.endBoard(b, 'cap', null);
  }

  /** Next agent in turn order; a completed round may end the board at its cap or recolour the final. */
  private advanceTurn(b: PcBoard, io: TurnIO | null) {
    b.turnIdx++;
    if (b.turnIdx < b.order.length) return;
    b.turnIdx = 0;
    const L = b.L;
    if (b.round >= L.roundCap) { this.endBoard(b, 'cap', io); return; }
    b.round++;
    const ev = (e: Record<string, unknown>) => (io ? io.ev(e) : this.emit(e));
    ev({ type: 'round', board: b.id, round: b.round });
    if (L.recolourEvery && (b.round - 1) % L.recolourEvery === 0) {
      const cols = b.track[0].filter((t) => t >= 0 && t <= 5).length;
      const shift = 1 + Math.floor(this.rng() * (cols - 1));
      b.track = recolourTrack(b.track, shift);
      b.epoch++;
      ev({ type: 'recolour', board: b.id, epoch: b.epoch, round: b.round, shift, track: b.track.map((r) => r.slice()) });
      io?.mark(PC_T.RECOLOUR);
      this.highlights.push({ t: r3(this.t), label: 'The rings shift their colours', intensity: 0.5 });
    }
  }

  private endBoard(b: PcBoard, reason: 'finish' | 'cap', io: TurnIO | null) {
    if (b.done) return;
    b.done = true;
    b.endReason = reason;
    b.actor = -1;
    const ranking = boardRanking(b, this.seedKey()).map((i) => b.agents[i].slot);
    ranking.forEach((slot, i) => (this.boardPlace[slot] = i + 1));
    const e = { type: 'board_end', board: b.id, reason, ranking };
    if (io) io.ev(e); else this.emit(e);
  }

  private stageResults() {
    const plan = this.plans[this.stageIdx];
    const last = this.stageIdx === this.plans.length - 1;
    const t = r3(this.t);
    const need = this.layout.need;
    const rows: { slot: number; board: number; rank: number; fr: number; tray: number; dist: number; bumped: number; key: number }[] = [];
    for (const b of this.boards) {
      const rank = boardRanking(b, this.seedKey());
      rank.forEach((ai, i) => {
        const a = b.agents[ai];
        this.boardPlace[a.slot] = i + 1;
        rows.push({ slot: a.slot, board: b.id, rank: i + 1, fr: this.finishRound[a.slot] || 99, tray: trayTotal(a, need), dist: a.finished ? 0 : toLine(b.L, a.index), bumped: a.bumped, key: parseInt(fnv1a(`${this.seedKey()}:x:${a.slot}`), 16) });
      });
    }
    const cmp = (x: typeof rows[number], y: typeof rows[number]) => x.rank - y.rank || x.fr - y.fr || y.tray - x.tray || x.dist - y.dist || x.bumped - y.bumped || x.key - y.key || x.slot - y.slot;
    if (last) {
      const fin = this.boards[0];
      boardRanking(fin, this.seedKey()).forEach((ai, i) => (this.finalPlace[fin.agents[ai].slot] = i + 1));
      if (this.boards.length > 1) rows.sort(cmp).forEach((r, i) => (this.finalPlace[r.slot] = i + 1));
      this.reason = fin.endReason ?? 'finish';
      this.span(PC_T.RESULTS, PcPhase.Results);
      this.end();
      return;
    }
    const adv = rows.filter((r) => r.rank <= plan.qualifiers).sort(cmp);
    const out = rows.filter((r) => r.rank > plan.qualifiers).sort(cmp);
    for (const r of adv) { this.qualified[r.slot] = true; this.emit({ type: 'qualify', stage: this.stageIdx, board: r.board, player: r.slot, board_place: r.rank }, t); }
    out.forEach((r, i) => {
      this.eliminated[r.slot] = true;
      this.finalPlace[r.slot] = adv.length + i + 1;
      this.emit({ type: 'eliminated', stage: this.stageIdx, board: r.board, player: r.slot, board_place: r.rank, place: adv.length + i + 1 }, t);
    });
    this.span(PC_T.RESULTS, PcPhase.Results);
    // snake seeding: the best qualifiers are spread over the next stage's boards
    const next = this.plans[this.stageIdx + 1];
    const boards: number[][] = Array.from({ length: next.boards }, () => []);
    adv.forEach((r, i) => { const row = Math.floor(i / next.boards), col = i % next.boards; boards[row % 2 === 0 ? col : next.boards - 1 - col].push(r.slot); });
    this.startStage(this.stageIdx + 1, boards.flat());
  }

  private end() {
    this.finished = true;
    this.winner = this.finalPlace.indexOf(1);
    for (const b of this.boards) b.actor = -1;
    const t = r3(this.t);
    this.emit({ type: 'win', player: this.winner, team: this.teams[this.winner], reason: this.reason }, t);
    this.emit({ type: 'end', reason: this.reason, winner: this.winner, placements: this.finalPlace.slice() }, t);
    this.highlights.push({ t, label: `${this.name(this.winner)} ${this.reason === 'finish' ? 'wins the Prism Circuit' : 'leads at the round cap'}`, intensity: 1 });
    this.span(PC_T.END, PcPhase.Ended);
  }

  // ------------------------------------------------------------------ timeline
  private emit(e: Record<string, unknown>, t = r3(this.t)) { this.ev.push({ t, ...e } as GameEvent); }

  private snap(b: PcBoard): Snap {
    return {
      agents: b.agents.map((a, i) => {
        let flags = 0;
        if (a.finished) flags |= PcFlag.Finished;
        if (b.actor === i && !this.finished) flags |= PcFlag.Acting;
        if (a.unlocked) flags |= PcFlag.Unlocked;
        if (this.qualified[a.slot]) flags |= PcFlag.Qualified;
        if (a.overUsed) flags |= PcFlag.OverchargeUsed;
        flags += PcFlag.Streak * Math.min(a.streak, PC_OVERCHARGE - 1);
        return { slot: a.slot, lane: a.lane, index: a.finished ? 0 : a.index, level: levelOf(b.L, a.lane), flags, place: this.finished ? this.finalPlace[a.slot] : this.boardPlace[a.slot] || a.finished, tray: trayCode(a) };
      }),
      actor: b.actor >= 0 ? b.agents[b.actor].slot : -1, move: b.actor >= 0 ? b.move : 0, colour: b.actor >= 0 ? b.colour : -1, round: b.round, epoch: b.epoch,
    };
  }

  private writeFrame(phase: PcPhase, snaps: (Snap | null)[]): number[] {
    const f: number[] = new Array(this.n * PC_FRAME_STRIDE + PC_GLOBAL_FIELDS).fill(0);
    for (let s = 0; s < this.n; s++) {
      const o = s * PC_FRAME_STRIDE;
      f[o] = -1;
      f[o + 4] = this.eliminated[s] ? PcFlag.Eliminated : 0;
      f[o + 5] = this.finished || this.eliminated[s] ? this.finalPlace[s] : 0;
    }
    const h = this.n * PC_FRAME_STRIDE;
    f[h + PcGlobal.Stage] = this.stageIdx;
    f[h + PcGlobal.Kind] = PRISM_KINDS.indexOf(this.layout.kind);
    f[h + PcGlobal.Phase] = phase;
    f[h + PcGlobal.Boards] = this.boards.length;
    f[h + PcGlobal.Lap] = this.layout.lap;
    for (let i = 0; i < PC_MAX_BOARDS; i++) { f[h + PcGlobal.Actor + i] = -1; f[h + PcGlobal.Colour + i] = -1; }
    this.boards.forEach((b, bi) => {
      const sn = snaps[bi] ?? this.snap(b);
      for (const a of sn.agents) {
        const o = a.slot * PC_FRAME_STRIDE;
        f[o] = bi; f[o + 1] = a.lane; f[o + 2] = a.index; f[o + 3] = a.level; f[o + 4] = a.flags; f[o + 5] = a.place; f[o + 6] = a.tray;
      }
      f[h + PcGlobal.Actor + bi] = sn.actor;
      f[h + PcGlobal.Move + bi] = sn.move;
      f[h + PcGlobal.Colour + bi] = sn.colour;
      f[h + PcGlobal.Round + bi] = sn.round;
      f[h + PcGlobal.Epoch + bi] = sn.epoch;
    });
    return f;
  }

  private pushFrames(t0: number, t1: number, frameAt: (tau: number) => number[]) {
    let k = Math.ceil(t0 * this.hz - 1e-6);
    if (this.frames.all.length === 0) k = 0;
    for (; k / this.hz < t1 - 1e-6; k++) this.frames.push(frameAt(k / this.hz - t0));
  }
  /** a span where nothing moves */
  private span(sec: number, phase: PcPhase) {
    this.phase = phase;
    const f = this.writeFrame(phase, []);
    this.pushFrames(this.t, this.t + sec, () => f.slice());
    this.t += sec;
  }

  /** Runs `fn` on every board with its own timeline (concurrent boards); the phase lasts as long as the longest board. */
  private runPhase(phase: PcPhase, fn: (b: PcBoard, io: TurnIO) => void) {
    const t0 = this.t;
    const evs: GameEvent[] = [];
    const marks: { t: number; s: Snap }[][] = [];
    let maxT = 0;
    for (const b of this.boards) {
      let cur = 0;
      const ms: { t: number; s: Snap }[] = [{ t: 0, s: this.snap(b) }];
      const io: TurnIO = {
        ev: (e) => evs.push({ t: r3(t0 + cur), ...e } as GameEvent),
        mark: (dt) => { ms.push({ t: cur, s: this.snap(b) }); cur += dt; },
        stat: (slot, k) => { this.stats[slot][k]++; },
      };
      fn(b, io);
      ms.push({ t: cur, s: this.snap(b) });
      marks.push(ms);
      maxT = Math.max(maxT, cur);
    }
    evs.sort((a, b) => a.t - b.t);
    for (const e of evs) this.ev.push(e);
    if (maxT <= 0) return;
    this.phase = phase;
    this.pushFrames(t0, t0 + maxT, (tau) => this.writeFrame(phase, marks.map((ms) => {
      let s = ms[0].s;
      for (const m of ms) { if (m.t <= tau + 1e-9) s = m.s; else break; }
      return s;
    })));
    this.t = t0 + maxT;
  }

  // ------------------------------------------------------------------ windows
  advance(): void {
    if (this.win || this.finished) return;
    this.win = { index: this.winIndex, gameTime: r3(this.t) };
    this.pending.clear();
    this.emit({ type: 'window', index: this.winIndex, players: this.actingSlots() });
  }

  private actorBoard(slot: number): PcBoard | null {
    const bi = this.boardOf[slot];
    if (bi < 0) return null;
    const b = this.boards[bi];
    return b.actor >= 0 && b.agents[b.actor].slot === slot ? b : null;
  }

  submit(slot: number, raw: unknown): { ok: true } | { ok: false; error: string } {
    if (!this.win) return { ok: false, error: 'no decision window is open' };
    if (!Number.isInteger(slot) || slot < 0 || slot >= this.n) return { ok: false, error: 'unknown slot' };
    if (this.eliminated[slot]) return { ok: false, error: 'you are out of this championship; watch the rest of the match' };
    const b = this.actorBoard(slot);
    if (!b) return { ok: false, error: `it is not your turn (acting slots: ${this.actingSlots().join(', ') || 'none'})` };
    const v = parsePrismAction(raw, b, b.actor);
    if (!v.ok) return v;
    this.pending.set(slot, v.action);
    return { ok: true };
  }

  private builtin(b: PcBoard): PrismAction {
    const slot = b.agents[b.actor].slot;
    const rng = mulberry32((this.seed * 2654435761 + (this.winIndex + 1) * 2246822519 + slot * 3266489917) >>> 0);
    return prismDecide(this.strat[slot].preset, b, b.actor, rng);
  }

  closeWindow(): void {
    if (!this.win) return;
    const acts = new Map<number, { act: PrismAction; fb: boolean }>();
    const actions: Record<number, unknown> = {};
    const fallback: number[] = [];
    for (const b of this.boards) {
      if (b.actor < 0) continue;
      const slot = b.agents[b.actor].slot;
      const sub = this.pending.get(slot);
      const act = sub ?? this.builtin(b);
      if (!sub) fallback.push(slot);
      acts.set(b.id, { act, fb: !sub });
      actions[slot] = act;
    }
    this.windows.push({ index: this.win.index, t: this.win.gameTime, actions, fallback });
    this.win = null;
    this.winIndex++;
    this.pending.clear();
    this.runPhase(PcPhase.Move, (b, io) => {
      const x = acts.get(b.id);
      if (!x || b.actor < 0) return;
      this.playTurn(b, x.act, x.fb, io);
    });
    this.prepare();
  }

  private playTurn(b: PcBoard, act: PrismAction, fb: boolean, io: TurnIO) {
    const ai = b.actor, a = b.agents[ai];
    const wasUnlocked = a.unlocked;
    const res = resolveTurn(b, ai, act, fb, io);
    b.actor = -1;
    b.move = 0;
    b.colour = -1;
    if (res.finished) {
      this.stats[a.slot].finishes++;
      this.finishRound[a.slot] = b.round;
      this.boardPlace[a.slot] = a.finished;
      this.highlights.push({ t: r3(this.t), label: `${this.name(a.slot)} crosses the line with a full tray`, intensity: 0.9 });
    } else {
      if (a.unlocked && !wasUnlocked) this.highlights.push({ t: r3(this.t), label: `${this.name(a.slot)} fills the tray: finish lane open`, intensity: 0.6 });
      if (res.bumped.length >= 2) this.highlights.push({ t: r3(this.t), label: `${this.name(a.slot)} bumps ${res.bumped.length} rivals back`, intensity: 0.55 });
    }
    if (b.finishedCount >= b.need) { this.endBoard(b, 'finish', io); return; }
    if (res.extra) { this.stats[a.slot].extra_turns++; this.extraTurn.add(b.id); return; }
    this.advanceTurn(b, io);
    // finished agents are passed over here so round ends (and the final's recolour) get their beat on this timeline
    for (let guard = 0; guard < 16 && !b.done && b.agents[b.order[b.turnIdx]].finished; guard++) this.advanceTurn(b, io);
  }

  // ------------------------------------------------------------------ agent view
  private optionsFor(b: PcBoard, ai: number) {
    const L = b.L;
    return legalChoices(b, ai).map((act) => {
      const c = cloneBoard(b);
      const evs: Record<string, unknown>[] = [];
      const io: TurnIO = { ev: (e) => evs.push(e), mark() {}, stat() {} };
      const res = resolveTurn(c, ai, act, false, io);
      const m = c.agents[ai];
      const path: { lane: number; index: number }[] = [];
      for (const e of evs) if (e.type === 'move' || e.type === 'pad') for (const [lane, index] of e.path as [number, number][]) path.push({ lane, index });
      const col = evs.find((e) => e.type === 'collect');
      const pr = evs.find((e) => e.type === 'prism');
      return {
        choice: act.choice, ...(act.side ? { side: act.side } : {}),
        steps: act.choice === 'boost' ? 2 * b.move : act.choice === 'switch' ? b.move - 1 : b.move,
        path,
        ends: { lane: m.lane, index: m.index, level: levelOf(L, m.lane), tile: PC_TILE_NAMES[b.track[m.lane][m.index]] },
        collects: col ? PC_COLOURS[col.colour as number] : null,
        prism: pr ? { colour: PC_COLOURS[pr.colour as number], fills: pr.filled } : null,
        bumps: res.bumped,
        pad: evs.some((e) => e.type === 'pad'), ramp: evs.some((e) => e.type === 'ramp'),
        unlocks: evs.some((e) => e.type === 'unlock'), finishes: res.finished, overcharge: res.extra,
      };
    });
  }

  private trayView(tray: number[]) { return Object.fromEntries(PC_COLOURS.map((c, i) => [c, tray[i]])); }

  observe(slot: number): Record<string, unknown> {
    if (!Number.isInteger(slot) || slot < 0 || slot >= this.n) return { error: 'unknown slot' };
    const plan = this.plans[this.stageIdx], L = this.layout;
    const bi = this.boardOf[slot];
    const b = bi >= 0 ? this.boards[bi] : null;
    const mine = this.win !== null && this.actorBoard(slot) !== null;
    const me = b ? b.agents[this.idxOf[slot]] : null;
    const stage = {
      index: this.stageIdx, of: this.plans.length, title: plan.title, name: PRISM_NAMES[L.kind], venue: PRISM_VENUES[L.kind], kind: L.kind,
      round: b?.round ?? null, round_cap: L.roundCap, qualifiers: plan.qualifiers, boards: this.boards.length, lap: L.lap, levels: L.levels,
      need_per_colour: L.need, recolour_every: L.recolourEvery || null,
    };
    const base = { game: 'prismcircuit', mode: this.cfg.modeId, t: r3(this.t), window: this.win?.index ?? null, stage };
    const you = { slot, team: this.teams[slot], eliminated: this.eliminated[slot], qualified: this.qualified[slot], final_place: this.finished || this.eliminated[slot] ? this.finalPlace[slot] : null };
    if (!b || !me) {
      return { ...base, board: null, your_turn: false, dice: null, you, note: this.eliminated[slot] ? 'You are out of this championship. Your final place is fixed; watch the rest.' : 'waiting' };
    }
    return {
      ...base,
      board: b.id, your_turn: mine,
      dice: mine ? { move: b.move, colour: PC_COLOURS[b.colour] } : null,
      you: {
        ...you, lane: me.lane, index: me.index, level: levelOf(L, me.lane), home_colour: PC_COLOURS[me.home],
        tray: this.trayView(me.tray), need: PC_COLOURS.filter((_, c) => me.tray[c] < L.need),
        finish_unlocked: me.unlocked, finished: me.finished > 0, place_on_board: this.boardPlace[slot] || null,
        tiles_to_line: me.finished ? 0 : toLine(L, me.index), overcharge_streak: me.streak, overcharge_used: me.overUsed,
        boost_available: mine && b.colour === me.home,
      },
      track: {
        lap: L.lap,
        lanes: b.track.map((row, lane) => ({ lane, level: levelOf(L, lane), home: PC_COLOURS[lane], tiles: row.map((t) => PC_TILE_NAMES[t]) })),
        crossovers: L.cross.map((i) => ({ index: i, partner: L.partner[i] })),
        recolour_epoch: b.epoch,
      },
      players: b.agents.map((a) => ({
        slot: a.slot, name: this.name(a.slot), lane: a.lane, index: a.finished ? 0 : a.index, level: levelOf(L, a.lane), home_colour: PC_COLOURS[a.home],
        tray: this.trayView(a.tray), filled: trayTotal(a, L.need), finish_unlocked: a.unlocked, finish_order: a.finished || null, is_you: a.slot === slot,
      })),
      turn_order: b.order.map((i) => b.agents[i].slot),
      acting_player: b.actor >= 0 ? b.agents[b.actor].slot : null,
      options: mine ? this.optionsFor(b, b.actor) : [],
      boards: this.boards.map((x) => ({ board: x.id, round: x.round, done: x.done, finished: x.agents.filter((a) => a.finished).sort((p, q) => p.finished - q.finished).map((a) => a.slot) })),
    };
  }

  legalActions(slot: number): Record<string, unknown> {
    const b = this.win && !this.finished ? this.actorBoard(slot) : null;
    if (!b) return { your_turn: false, options: [], note: 'wait for your turn' };
    const a = b.agents[b.actor];
    const choices = legalChoices(b, b.actor);
    const options = this.optionsFor(b, b.actor);
    // example: the first option that fills a slot or finishes, else a plain move
    const good = options.find((o) => o.finishes) ?? options.find((o) => o.collects || o.prism?.fills) ?? options[0];
    return {
      your_turn: true, dice: { move: b.move, colour: PC_COLOURS[b.colour] }, home_colour: PC_COLOURS[a.home],
      format: '{"choice": "move" | "switch" | "boost", "side": "in" | "out" (only with switch)}',
      choices: choices.map((c) => (c.side ? { choice: c.choice, side: c.side } : { choice: c.choice })),
      options,
      example: good.side ? { choice: good.choice, side: good.side } : { choice: good.choice },
    };
  }

  // ------------------------------------------------------------------ output
  frame(): number[] { const a = this.frames.all; return a.length ? a[a.length - 1].slice() : []; }
  drainFrames(): number[][] { return this.frames.drain(); }
  drainEvents(): GameEvent[] { return this.ev.drain(); }

  liveExtra(): Record<string, unknown> {
    return { prism: { stages: this.stages, stage: this.stageIdx, tracks: this.boards.map((b) => b.track), epochs: this.boards.map((b) => b.epoch) } };
  }

  finish(): GameReplay {
    if (this.replay) return this.replay;
    let guard = 0;
    while (!this.finished && guard++ < 20000) { this.advance(); if (this.win) this.closeWindow(); }
    if (!this.finished) {
      // hard guard: rank whatever is on the boards now
      for (const b of this.boards) if (!b.done) { b.done = true; b.endReason = 'cap'; }
      for (let g2 = 0; g2 < 10 && !this.finished; g2++) {
        this.stageResults();
        for (const b of this.boards) if (!b.done) { b.done = true; b.endReason = 'cap'; }
      }
    }
    const teamIds = [...new Set(this.teams)].sort((a, b) => a - b);
    const winnerTeam = this.teams[this.winner];
    const teamScores = teamIds.map((tm) => this.teams.reduce((m, x, i) => (x === tm ? Math.max(m, this.n - this.finalPlace[i] + 1) : m), 0));
    const stats = this.cfg.participants.map((_, i) => ({
      stage_reached: this.stageReached[i], board_place: this.boardPlace[i] || 0, ...this.stats[i],
      fallbackWindows: this.windows.filter((w) => w.fallback.includes(i)).length,
    }));
    const pos = this.boards.map((b) => b.agents.map((a) => `${a.slot}:${a.lane}:${a.index}:${trayCode(a)}:${a.finished}`).join(',')).join('/');
    const stateStr = [r3(this.t), this.reason, this.finalPlace.join('.'), pos, this.boards.map((b) => b.epoch).join('.'), this.ev.all.length, this.frames.all.length, this.winIndex].join('|');
    this.replay = {
      game: 'prismcircuit', rulesVersion: PRISM_RULES_VERSION, modeId: this.cfg.modeId, venue: this.stages[0]?.venue, seed: this.seed,
      participants: this.cfg.participants.map((p, i) => ({ id: p.id, name: p.name, ownerName: p.ownerName, team: this.teams[i], kind: p.kind, loadout: toPrismLoadout(p.loadout) })),
      hz: this.hz, stride: PC_FRAME_STRIDE, frames: this.frames.all, events: this.ev.all,
      highlights: this.highlights.slice().sort((a, b) => a.t - b.t), windows: this.windows,
      result: { winnerTeam, reason: this.reason, placements: this.finalPlace.slice(), teamScores, duration: r3(this.t), stats, checksum: fnv1a(stateStr) },
    };
    Object.assign(this.replay, { prism: { stages: this.stages }, seats: this.seatList, mode: this.cfg.modeId });
    return this.replay;
  }
}

