/**
 * SPIRE OF RINGS: GameMatch implementation. One decision window per step; every unfinished board of the stage has one
 * acting agent in it (actingSlots). Boards resolve concurrently: each keeps its own timeline inside the step and the
 * step lasts as long as the longest board. Cups run heats, semis and the final inside this one match.
 */
import { fnv1a, mulberry32 } from '../../rng';
import { EventLog, FrameLog, isObj, r3 } from '../common';
import type { DecisionWindow, GameEvent, GameMatch, GameReplay, Participant } from '../types';
import { spireDecide } from './ai';
import { SPIRE_PLANS, toSpireLoadout, toSpireStrategy, type SpireStagePlan } from './catalog';
import {
  absOf, boardRanking, climbRotations, cloneBoard, isHole, mod12, progressDist, releaseLocks, relicReady, resolveAfter, resolveMove,
  spireLayout, spireStarts, SR_T, type SpBoard, type SpireLayout, type StatKey, type TurnIO,
} from './spire';
import {
  SPIRE_CARD_CODE, SPIRE_KINDS, SPIRE_NAMES, SPIRE_RULES_VERSION, SPIRE_TILE_NAMES, SPIRE_VENUES, SR_ECHO_AFTER, SR_FRAME_STRIDE,
  SR_GLOBAL_FIELDS, SR_HAND, SR_MAX_RINGS, SR_REPLAY_HZ, SR_REPLAY_HZ_BIG, SR_WIND_CHANCE, SpireFlag, SpireGlobal, SpirePhase, SpireTile,
  type SpireAction, type SpireCard, type SpireKind, type SpireStageInfo, type SpireStrategy,
} from './types';

type Stats = Record<StatKey | 'skipped' | 'summits', number>;
/** Extra roll beat (camera focus on the single board) so duels and races are not over in a blink. */
const SR_ROLL_BEAT: Record<string, number> = { '1v1': 2.2, ffa6: 0.8 };
const STAT_KEYS: (StatKey | 'skipped' | 'summits')[] = ['climbs', 'ropes', 'drops', 'shoves', 'shoved', 'relics', 'keys', 'shields', 'rotations', 'snakes', 'pits', 'tiles', 'skipped', 'summits'];

export function spireKindFor(venue: string | undefined, seed: number): SpireKind {
  const byVenue = SPIRE_KINDS.find((k) => SPIRE_VENUES[k] === venue || k === venue);
  return byVenue ?? SPIRE_KINDS[(seed >>> 0) % SPIRE_KINDS.length];
}

/** Validates a raw action against the acting agent's board. */
export function parseSpireAction(raw: unknown, b: SpBoard, ai: number): { ok: true; action: SpireAction } | { ok: false; error: string } {
  const shape = 'action must be an object like {"dir": "cw", "rotate": {"ring": 1, "steps": -1}, "card": null}; see legal_actions';
  if (!isObj(raw)) return { ok: false, error: shape };
  const allowed = ['dir', 'rotate', 'card', 'key_ring', 'boost'];
  const bad = Object.keys(raw).filter((k) => !allowed.includes(k));
  if (bad.length) return { ok: false, error: `unknown field(s): ${bad.join(', ')} (allowed: ${allowed.join(', ')})` };
  const L = b.L, a = b.agents[ai], top = L.rings - 1;
  if (raw.dir !== 'cw' && raw.dir !== 'ccw') return { ok: false, error: '"dir" must be "cw" or "ccw" (moving is mandatory every turn)' };
  let rotate: SpireAction['rotate'] = null;
  if (raw.rotate !== undefined && raw.rotate !== null) {
    const ro = raw.rotate;
    if (!isObj(ro)) return { ok: false, error: '"rotate" must be null or {"ring": <ring>, "steps": -2|-1|1|2}' };
    const extra = Object.keys(ro).filter((k) => k !== 'ring' && k !== 'steps');
    if (extra.length) return { ok: false, error: `unknown field(s) in rotate: ${extra.join(', ')} (allowed: ring, steps)` };
    const ring = ro.ring, steps = ro.steps;
    if (typeof ring !== 'number' || !Number.isInteger(ring) || ring < 0 || ring > top) return { ok: false, error: `rotate.ring must be an integer ring of your board, 0 to ${top}` };
    if (steps !== -2 && steps !== -1 && steps !== 1 && steps !== 2) return { ok: false, error: 'rotate.steps must be -2, -1, 1 or 2' };
    if (b.lock[ring] !== -1) return { ok: false, error: `ring ${ring} is locked by a Key (slot ${b.lock[ring]}) until that agent's next turn` };
    rotate = { ring, steps };
  }
  let card: SpireAction['card'] = null;
  if (raw.card !== undefined && raw.card !== null) {
    if (raw.card !== 'rope' && raw.card !== 'key') return { ok: false, error: '"card" must be null, "rope" or "key" (a Shield is passive)' };
    card = raw.card;
    if (!a.cards.includes(card)) return { ok: false, error: `you hold no ${card} card (your cards: ${a.cards.join(', ') || 'none'})` };
    if (card === 'rope' && a.ring >= top) return { ok: false, error: 'a Rope cannot be used on the top ring (the summit door needs an exact roll)' };
  }
  let key_ring: number | undefined;
  if (raw.key_ring !== undefined && raw.key_ring !== null) {
    if (card !== 'key') return { ok: false, error: '"key_ring" is only used with "card": "key"' };
    const kr = raw.key_ring;
    if (typeof kr !== 'number' || !Number.isInteger(kr) || kr < 0 || kr > top) return { ok: false, error: `key_ring must be an integer ring of your board, 0 to ${top}` };
    if (b.lock[kr] !== -1) return { ok: false, error: `ring ${kr} is already locked by slot ${b.lock[kr]}` };
    key_ring = kr;
  }
  if (card === 'key' && key_ring === undefined) return { ok: false, error: '"card": "key" needs "key_ring": <ring to lock>' };
  let boost = false;
  if (raw.boost !== undefined && raw.boost !== null) {
    if (typeof raw.boost !== 'boolean') return { ok: false, error: '"boost" must be true or false' };
    if (raw.boost && a.noClimb < SR_ECHO_AFTER) return { ok: false, error: `"boost" needs the Echo of the Spire (${SR_ECHO_AFTER} own turns in a row without a climb; you have ${a.noClimb})` };
    boost = raw.boost;
  }
  return { ok: true, action: { dir: raw.dir, rotate, card, ...(key_ring !== undefined ? { key_ring } : {}), ...(boost ? { boost: true } : {}) } };
}

interface Snap { agents: { slot: number; ring: number; tile: number; flags: number; place: number; hand: number }[]; actor: number; die: number; round: number; off: number[]; lock: number[]; spent: number[] }

export class SpireMatch implements GameMatch {
  readonly hz: number;
  readonly stride = SR_FRAME_STRIDE;
  private n: number;
  private teams: number[];
  private strat: SpireStrategy[];
  private seed: number;
  private rng: () => number;
  private plans: SpireStagePlan[];
  private stageIdx = -1;
  private stages: SpireStageInfo[] = [];
  private layout!: SpireLayout;
  private boards: SpBoard[] = [];
  private boardOf: number[];
  private idxOf: number[];
  private eliminated: boolean[];
  private qualified: boolean[];
  private boardPlace: number[];
  private finalPlace: number[];
  private stageReached: number[];
  private summitRound: number[];
  private rollSec: number;
  private t = 0;
  private phase = SpirePhase.Intro;
  private win: DecisionWindow | null = null;
  private winIndex = 0;
  private pending = new Map<number, SpireAction>();
  private windows: GameReplay['windows'] = [];
  private ev = new EventLog<GameEvent>();
  private frames = new FrameLog();
  private highlights: GameReplay['highlights'] = [];
  private finished = false;
  private winner = -1;
  private reason = 'summit';
  private stats: Stats[];
  private replay: GameReplay | null = null;

  constructor(private cfg: { seed: number; modeId: string; venue?: string; participants: Participant[] }) {
    const ps = cfg.participants;
    this.n = ps.length;
    const plans = SPIRE_PLANS[cfg.modeId];
    if (!plans) throw new Error(`spirerings: unknown mode ${cfg.modeId}`);
    const need = plans[0].boards * plans[0].size;
    if (this.n !== need) throw new Error(`spirerings ${cfg.modeId} requires ${need} participants`);
    this.seed = cfg.seed >>> 0;
    this.hz = this.n > 6 ? SR_REPLAY_HZ_BIG : SR_REPLAY_HZ;
    this.rollSec = SR_T.ROLL + (SR_ROLL_BEAT[cfg.modeId] ?? 0);
    this.rng = mulberry32((this.seed * 2246822519 + 0x2545f491) >>> 0);
    const kind = spireKindFor(cfg.venue, this.seed);
    this.plans = plans.map((p) => ({ ...p, kind: p.kind ?? kind }));
    this.teams = ps.map((p, i) => (Number.isInteger(p.team) ? p.team : i));
    this.strat = ps.map((p) => toSpireStrategy(p.strategy));
    this.boardOf = ps.map(() => -1);
    this.idxOf = ps.map(() => -1);
    this.eliminated = ps.map(() => false);
    this.qualified = ps.map(() => false);
    this.boardPlace = ps.map(() => 0);
    this.finalPlace = ps.map(() => 0);
    this.stageReached = ps.map(() => 0);
    this.summitRound = ps.map(() => 0);
    this.stats = ps.map(() => Object.fromEntries(STAT_KEYS.map((k) => [k, 0])) as Stats);
    // stage 1 seating: duel and race keep seat order; cups shuffle every agent into the heats (seeded)
    const order = ps.map((_, i) => i);
    if (plans[0].boards > 1) for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(this.rng() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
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

  // ------------------------------------------------------------------ stages
  private startStage(index: number, seats: number[]) {
    const plan = this.plans[index];
    const kind = plan.kind as SpireKind;
    this.stageIdx = index;
    this.layout = spireLayout(kind, (this.seed + index * 7919) >>> 0);
    const L = this.layout;
    this.boardOf.fill(-1);
    this.idxOf.fill(-1);
    this.qualified.fill(false);
    this.boardPlace.fill(0);
    this.boards = [];
    const starts = spireStarts(plan.size);
    for (let bi = 0; bi < plan.boards; bi++) {
      const slots = seats.slice(bi * plan.size, (bi + 1) * plan.size);
      const order = slots.map((_, i) => i);
      for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(this.rng() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
      const b: SpBoard = {
        id: bi, L, off: Array.from({ length: L.rings }, () => Math.floor(this.rng() * 12)), lock: new Array(L.rings).fill(-1),
        spent: new Array(L.rings).fill(0), relicBack: new Array(L.rings * 12).fill(0),
        agents: slots.map((slot, i) => ({ slot, ring: 0, tile: starts[i], cards: [], skip: false, summit: 0, noClimb: 0, skipped: 0 })),
        order, turnIdx: 0, round: 1, summits: 0, need: Math.min(plan.qualifiers, plan.size - 1), done: false, endReason: null, actor: -1, die: 0, echo: false,
      };
      // concurrent boards share the opening offsets (same spire, same start) for fairness
      if (bi > 0) b.off = this.boards[0].off.slice();
      slots.forEach((slot, i) => { this.boardOf[slot] = bi; this.idxOf[slot] = i; this.stageReached[slot] = index + 1; });
      this.boards.push(b);
    }
    const info: SpireStageInfo = {
      index, of: this.plans.length, kind, name: SPIRE_NAMES[kind], title: plan.title, venue: SPIRE_VENUES[kind],
      rings: L.rings, round_cap: L.roundCap, qualifiers: plan.qualifiers,
      layout: L.tiles.map((r) => r.slice()), gates: L.gates.map((g) => g.slice()), door: L.door,
      boards: this.boards.map((b) => b.agents.map((a) => a.slot)), starts: this.boards.map((b) => b.agents.map((a) => a.tile)),
      order: this.boards.map((b) => b.order.map((i) => b.agents[i].slot)),
    };
    this.stages.push(info);
    this.emit({ type: 'stage', ...info });
    this.highlights.push({ t: r3(this.t), label: `${plan.title}: ${SPIRE_NAMES[kind]}`, intensity: 0.4 });
    this.span(SR_T.INTRO, SpirePhase.Intro);
    for (const b of this.boards) this.emit({ type: 'round', board: b.id, round: 1 });
  }

  /** Runs skips / round ends, stage changes and the rolls until a window can open (or the match ends). */
  private prepare() {
    for (let guard = 0; guard < 200 && !this.finished; guard++) {
      this.runPhase(SpirePhase.Skip, (b, io) => this.startTurn(b, io));
      if (this.boards.every((b) => b.done)) { this.stageResults(); continue; }
      const rolled = this.boards.filter((b) => b.actor >= 0);
      if (!rolled.length) continue;
      for (const b of rolled) {
        const a = b.agents[b.actor];
        b.die = 1 + Math.floor(this.rng() * 6);
        b.echo = a.noClimb >= SR_ECHO_AFTER;
        this.emit({ type: 'roll', board: b.id, player: a.slot, die: b.die, echo: b.echo, sec: this.rollSec });
      }
      this.span(this.rollSec, SpirePhase.Roll);
      return;
    }
  }

  private startTurn(b: SpBoard, io: TurnIO) {
    for (let guard = 0; guard < 64; guard++) {
      if (b.done) { b.actor = -1; return; }
      const ai = b.order[b.turnIdx], a = b.agents[ai];
      if (a.summit) { this.advanceTurn(b, io); continue; }
      io.ev({ type: 'turn', board: b.id, player: a.slot, round: b.round });
      releaseLocks(b, a.slot, io);
      if (a.skip) {
        a.skip = false; a.skipped++; a.noClimb++;
        this.stats[a.slot].skipped++;
        io.ev({ type: 'skip', board: b.id, player: a.slot });
        io.mark(SR_T.SKIP);
        this.advanceTurn(b, io);
        continue;
      }
      b.actor = ai;
      return;
    }
    // every agent of the board skipped many times in a row (cannot happen with the rules): end the board by its cap
    this.endBoard(b, 'cap', io);
  }

  private advanceTurn(b: SpBoard, io: TurnIO) {
    b.turnIdx++;
    if (b.turnIdx < b.order.length) return;
    b.turnIdx = 0;
    const L = b.L;
    if (b.round >= L.roundCap) { this.endBoard(b, 'cap', io); return; }
    b.round++;
    io.ev({ type: 'round', board: b.id, round: b.round });
    for (let i = 0; i < b.relicBack.length; i++) {
      if (b.relicBack[i] && b.relicBack[i] <= b.round) {
        const r = Math.floor(i / 12), k = i % 12;
        b.relicBack[i] = 0;
        b.spent[r] &= ~(1 << k);
        io.ev({ type: 'relic_ready', board: b.id, ring: r, tile: k });
      }
    }
    if (L.autorotate) {
      const steps = L.autoDir.map((d, r) => (b.lock[r] === -1 ? d : 0));
      steps.forEach((s, r) => (b.off[r] = mod12(b.off[r] + s)));
      io.ev({ type: 'autorotate', board: b.id, steps });
      io.mark(SR_T.ROUND);
    }
    if (L.wind && this.rng() < SR_WIND_CHANCE) {
      const steps = L.autoDir.map((_, r) => { const s = Math.floor(this.rng() * 5) - 2; return b.lock[r] === -1 ? s : 0; });
      steps.forEach((s, r) => (b.off[r] = mod12(b.off[r] + s)));
      io.ev({ type: 'wind', board: b.id, steps });
      io.mark(SR_T.WIND);
      this.highlights.push({ t: r3(this.t), label: 'A wind gust spins the temple rings', intensity: 0.5 });
    }
  }

  private endBoard(b: SpBoard, reason: 'summit' | 'cap', io: TurnIO) {
    if (b.done) return;
    b.done = true;
    b.endReason = reason;
    b.actor = -1;
    const ranking = boardRanking(b, this.seedKey()).map((i) => b.agents[i].slot);
    ranking.forEach((slot, i) => (this.boardPlace[slot] = i + 1));
    io.ev({ type: 'board_end', board: b.id, reason, ranking });
  }

  private stageResults() {
    const plan = this.plans[this.stageIdx];
    const last = this.stageIdx === this.plans.length - 1;
    const t = r3(this.t);
    const rows: { slot: number; board: number; rank: number; ring: number; dist: number; skipped: number; sr: number; key: number }[] = [];
    for (const b of this.boards) {
      const rank = boardRanking(b, this.seedKey());
      rank.forEach((ai, i) => {
        const a = b.agents[ai];
        this.boardPlace[a.slot] = i + 1;
        rows.push({ slot: a.slot, board: b.id, rank: i + 1, ring: a.ring, dist: progressDist(b, a), skipped: a.skipped, sr: this.summitRound[a.slot] || 99, key: parseInt(fnv1a(`${this.seedKey()}:x:${a.slot}`), 16) });
      });
    }
    const cmp = (x: typeof rows[number], y: typeof rows[number]) => x.rank - y.rank || x.sr - y.sr || y.ring - x.ring || x.dist - y.dist || x.skipped - y.skipped || x.key - y.key || x.slot - y.slot;
    if (last) {
      // the final board decides places 1..n
      const fin = this.boards[0];
      boardRanking(fin, this.seedKey()).forEach((ai, i) => (this.finalPlace[fin.agents[ai].slot] = i + 1));
      if (this.boards.length > 1) rows.sort(cmp).forEach((r, i) => (this.finalPlace[r.slot] = i + 1));
      this.reason = fin.endReason ?? 'summit';
      this.span(SR_T.RESULTS, SpirePhase.Results);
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
    this.span(SR_T.RESULTS, SpirePhase.Results);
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
    this.highlights.push({ t, label: `${this.name(this.winner)} ${this.reason === 'summit' ? 'conquers the spire' : 'climbs highest'}`, intensity: 1 });
    this.span(SR_T.END, SpirePhase.Ended);
  }

  // ------------------------------------------------------------------ timeline
  private emit(e: Record<string, unknown>, t = r3(this.t)) { this.ev.push({ t, ...e } as GameEvent); }

  private snap(b: SpBoard): Snap {
    const top = b.L.rings - 1;
    return {
      agents: b.agents.map((a, i) => {
        let flags = 0;
        if (a.summit) flags |= SpireFlag.Summited;
        if (a.skip) flags |= SpireFlag.Skip;
        if (b.actor === i && !this.finished) flags |= SpireFlag.Acting;
        if (!a.summit && a.noClimb >= SR_ECHO_AFTER) flags |= SpireFlag.Echo;
        if (this.qualified[a.slot]) flags |= SpireFlag.Qualified;
        const hand = (a.cards[0] ? SPIRE_CARD_CODE[a.cards[0]] ?? 0 : 0) + 4 * (a.cards[1] ? SPIRE_CARD_CODE[a.cards[1]] ?? 0 : 0);
        return { slot: a.slot, ring: a.summit ? top + 1 : a.ring, tile: a.summit ? b.L.door : a.tile, flags, place: this.finished ? this.finalPlace[a.slot] : this.boardPlace[a.slot] || a.summit, hand };
      }),
      actor: b.actor >= 0 ? b.agents[b.actor].slot : -1, die: b.actor >= 0 ? b.die : 0, round: b.round, off: b.off.slice(), lock: b.lock.slice(), spent: b.spent.slice(),
    };
  }

  private writeFrame(phase: SpirePhase, snaps: (Snap | null)[]): number[] {
    const f: number[] = new Array(this.n * SR_FRAME_STRIDE + SR_GLOBAL_FIELDS).fill(0);
    for (let s = 0; s < this.n; s++) {
      const o = s * SR_FRAME_STRIDE;
      f[o] = -1;
      f[o + 3] = this.eliminated[s] ? SpireFlag.Eliminated : 0;
      f[o + 4] = this.finished || this.eliminated[s] ? this.finalPlace[s] : 0;
    }
    const h = this.n * SR_FRAME_STRIDE;
    f[h + SpireGlobal.Stage] = this.stageIdx;
    f[h + SpireGlobal.Kind] = SPIRE_KINDS.indexOf(this.layout.kind);
    f[h + SpireGlobal.Phase] = phase;
    f[h + SpireGlobal.Boards] = this.boards.length;
    f[h + SpireGlobal.Rings] = this.layout.rings;
    for (let i = 0; i < 6; i++) { f[h + SpireGlobal.Actor + i] = -1; }
    for (let i = 0; i < 36; i++) { f[h + SpireGlobal.Offsets + i] = -1; f[h + SpireGlobal.Spent + i] = 0; }
    this.boards.forEach((b, bi) => {
      const sn = snaps[bi] ?? this.snap(b);
      for (const a of sn.agents) {
        const o = a.slot * SR_FRAME_STRIDE;
        f[o] = bi; f[o + 1] = a.ring; f[o + 2] = a.tile; f[o + 3] = a.flags; f[o + 4] = a.place; f[o + 5] = a.hand;
      }
      f[h + SpireGlobal.Actor + bi] = sn.actor;
      f[h + SpireGlobal.Die + bi] = sn.die;
      f[h + SpireGlobal.Round + bi] = sn.round;
      for (let r = 0; r < sn.off.length; r++) {
        f[h + SpireGlobal.Offsets + bi * SR_MAX_RINGS + r] = sn.off[r] + (sn.lock[r] !== -1 ? 16 : 0);
        f[h + SpireGlobal.Spent + bi * SR_MAX_RINGS + r] = sn.spent[r];
      }
    });
    return f;
  }

  private pushFrames(t0: number, t1: number, frameAt: (tau: number) => number[]) {
    let k = Math.ceil(t0 * this.hz - 1e-6);
    if (this.frames.all.length === 0) k = 0;
    for (; k / this.hz < t1 - 1e-6; k++) this.frames.push(frameAt(k / this.hz - t0));
  }
  /** a span where nothing moves */
  private span(sec: number, phase: SpirePhase) {
    this.phase = phase;
    const f = this.writeFrame(phase, []);
    this.pushFrames(this.t, this.t + sec, () => f.slice());
    this.t += sec;
  }

  /** Runs `fn` on every board with its own timeline (concurrent boards); the phase lasts as long as the longest board. */
  private runPhase(phase: SpirePhase, fn: (b: SpBoard, io: TurnIO) => void) {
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
        draw: () => this.drawCard(b.L),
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

  private drawCard(L: SpireLayout): SpireCard {
    const d = L.deck, tot = d.rope + d.shield + d.key;
    const x = this.rng() * tot;
    return x < d.rope ? 'rope' : x < d.rope + d.shield ? 'shield' : 'key';
  }

  // ------------------------------------------------------------------ windows
  advance(): void {
    if (this.win || this.finished) return;
    this.win = { index: this.winIndex, gameTime: r3(this.t) };
    this.pending.clear();
    this.emit({ type: 'window', index: this.winIndex, players: this.actingSlots() });
  }

  private actorBoard(slot: number): SpBoard | null {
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
    const v = parseSpireAction(raw, b, b.actor);
    if (!v.ok) return v;
    this.pending.set(slot, v.action);
    return { ok: true };
  }

  private builtin(b: SpBoard): SpireAction {
    const slot = b.agents[b.actor].slot;
    const rng = mulberry32((this.seed * 2654435761 + (this.winIndex + 1) * 2246822519 + slot * 3266489917) >>> 0);
    return spireDecide(this.strat[slot].preset, b, b.actor, rng);
  }

  closeWindow(): void {
    if (!this.win) return;
    const acts = new Map<number, { act: SpireAction; fb: boolean }>();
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
    this.runPhase(SpirePhase.Move, (b, io) => {
      const x = acts.get(b.id);
      if (!x || b.actor < 0) return;
      this.resolveTurn(b, x.act, x.fb, io);
    });
    this.prepare();
  }

  private resolveTurn(b: SpBoard, act: SpireAction, fb: boolean, io: TurnIO) {
    const ai = b.actor, a = b.agents[ai], top = b.L.rings - 1;
    const ring0 = a.ring;
    const steps = b.die + (act.boost ? 1 : 0);
    const summit = resolveMove(b, ai, steps, act.dir === 'cw' ? 1 : -1, !!act.boost, fb, io);
    if (summit) {
      this.stats[a.slot].summits++;
      this.summitRound[a.slot] = b.round;
      this.boardPlace[a.slot] = a.summit;
      this.highlights.push({ t: r3(this.t), label: `${this.name(a.slot)} enters the summit chamber`, intensity: 0.9 });
    } else {
      resolveAfter(b, ai, act, io);
      if (a.ring === top && ring0 < top) this.highlights.push({ t: r3(this.t), label: `${this.name(a.slot)} reaches the top ring`, intensity: 0.55 });
      if (a.ring < ring0 && ring0 >= 2) this.highlights.push({ t: r3(this.t), label: `${this.name(a.slot)} falls a ring`, intensity: 0.5 });
    }
    b.actor = -1;
    b.die = 0;
    if (b.summits >= b.need) { this.endBoard(b, 'summit', io); return; }
    this.advanceTurn(b, io);
  }

  // ------------------------------------------------------------------ agent view
  private optionsFor(b: SpBoard, ai: number) {
    const a = b.agents[ai], L = b.L;
    const echo = a.noClimb >= SR_ECHO_AFTER;
    const out: Record<string, unknown>[] = [];
    for (const boost of echo ? [false, true] : [false]) {
      for (const sign of [1, -1] as const) {
        const c = cloneBoard(b);
        const evs: Record<string, unknown>[] = [];
        const io: TurnIO = { ev: (e) => evs.push(e), mark() {}, draw: () => '?' as unknown as SpireCard, stat() {} };
        const summit = resolveMove(c, ai, b.die + (boost ? 1 : 0), sign, boost, false, io);
        const m = c.agents[ai];
        const mv = evs.find((e) => e.type === 'move')!;
        const shove = evs.find((e) => e.type === 'shove');
        const eff = evs.find((e) => ['trap', 'snake', 'pit', 'relic', 'crumble', 'fall', 'shield'].includes(e.type as string));
        let effect = summit ? 'summit' : eff ? String(eff.type) : SPIRE_TILE_NAMES[L.tiles[m.ring][m.tile]];
        if (eff?.type === 'trap' || eff?.type === 'fall') effect = `${eff.type}_${eff.effect}`;
        if (eff?.type === 'shield') effect = `shield_blocks_${eff.blocked}`;
        if (eff?.type === 'relic') effect = eff.card === null ? 'relic_wasted' : 'relic';
        const cr = summit ? { now: false, rotations: [] } : climbRotations(L, c.off, c.lock, m.ring, m.tile);
        out.push({
          dir: sign === 1 ? 'cw' : 'ccw', boost, steps: b.die + (boost ? 1 : 0), path: mv.path, slide: mv.slide,
          ends: { ring: m.ring, tile: m.tile, abs_slot: absOf(c, m.ring, m.tile), type: SPIRE_TILE_NAMES[L.tiles[m.ring][m.tile]] },
          effect, summit, shoves: shove ? shove.victims : [], skip_next_turn: m.skip,
          climb_now: cr.now, climb_rotations: cr.rotations,
        });
      }
    }
    return out;
  }

  observe(slot: number): Record<string, unknown> {
    if (!Number.isInteger(slot) || slot < 0 || slot >= this.n) return { error: 'unknown slot' };
    const plan = this.plans[this.stageIdx], L = this.layout, top = L.rings - 1;
    const bi = this.boardOf[slot];
    const b = bi >= 0 ? this.boards[bi] : null;
    const mine = this.win !== null && this.actorBoard(slot) !== null;
    const me = b ? b.agents[this.idxOf[slot]] : null;
    const stage = { index: this.stageIdx, of: this.plans.length, title: plan.title, name: SPIRE_NAMES[L.kind], venue: SPIRE_VENUES[L.kind], kind: L.kind, round: b?.round ?? null, round_cap: L.roundCap, qualifiers: plan.qualifiers, boards: this.boards.length, rings: L.rings };
    const base = { game: 'spirerings', mode: this.cfg.modeId, t: r3(this.t), window: this.win?.index ?? null, stage };
    const you = { slot, team: this.teams[slot], eliminated: this.eliminated[slot], qualified: this.qualified[slot], final_place: this.finished || this.eliminated[slot] ? this.finalPlace[slot] : null };
    if (!b || !me) {
      return { ...base, board: null, your_turn: false, roll: null, you, note: this.eliminated[slot] ? 'You are out of this championship. Your final place is fixed; watch the rest.' : 'waiting' };
    }
    return {
      ...base,
      board: b.id, your_turn: mine, roll: mine ? b.die : null, echo_available: me.noClimb >= SR_ECHO_AFTER && !me.summit,
      you: {
        ...you, ring: me.ring, tile: me.tile, abs_slot: absOf(b, me.ring, me.tile), cards: me.cards.slice(), skip_next_turn: me.skip,
        finished: me.summit > 0, place_on_board: this.boardPlace[slot] || null, turns_without_climb: me.noClimb,
      },
      summit_door: { ring: top, tile: L.door },
      rings: b.off.map((off, r) => ({
        ring: r, offset: off, locked_by: b.lock[r] === -1 ? null : b.lock[r],
        tiles: L.tiles[r].map((type, k) => ({
          k, type: type === SpireTile.Lava && isHole(b, r, k) ? 'hole' : SPIRE_TILE_NAMES[type], abs_slot: mod12(k + off),
          ...(type === SpireTile.Relic ? { ready: relicReady(b, r, k) } : {}),
          ...(type === SpireTile.Ladder && r < top ? { aligned_gate: (() => { for (const g of L.gates[r + 1]) if (mod12(g + b.off[r + 1]) === mod12(k + off)) return g; return null; })() } : {}),
        })),
      })),
      players: b.agents.map((a) => ({
        slot: a.slot, name: this.name(a.slot), ring: a.ring, tile: a.tile, abs_slot: absOf(b, a.ring, a.tile), cards: a.cards.slice(),
        skip_next_turn: a.skip, summit_order: a.summit || null, turns_without_climb: a.noClimb, is_you: a.slot === slot,
      })),
      turn_order: b.order.map((i) => b.agents[i].slot),
      acting_player: b.actor >= 0 ? b.agents[b.actor].slot : null,
      options: mine ? this.optionsFor(b, b.actor) : [],
      boards: this.boards.map((x) => ({ board: x.id, round: x.round, done: x.done, summited: x.agents.filter((a) => a.summit).sort((p, q) => p.summit - q.summit).map((a) => a.slot) })),
    };
  }

  legalActions(slot: number): Record<string, unknown> {
    const b = this.win && !this.finished ? this.actorBoard(slot) : null;
    if (!b) return { your_turn: false, options: [], note: 'wait for your turn' };
    const a = b.agents[b.actor], L = b.L, top = L.rings - 1;
    const echo = a.noClimb >= SR_ECHO_AFTER;
    const options = this.optionsFor(b, b.actor);
    const unlocked = b.lock.map((l, r) => (l === -1 ? r : -1)).filter((r) => r >= 0);
    const cw = options.find((o) => o.dir === 'cw' && !o.boost) as { climb_now: boolean; climb_rotations: { ring: number; steps: number }[] };
    return {
      your_turn: true, roll: b.die, echo_available: echo,
      format: '{"dir": "cw"|"ccw", "rotate": {"ring": <int>, "steps": -2|-1|1|2} | null, "card": "rope"|"key"|null, "key_ring": <int, only with key>, "boost": <bool, only with the echo>}',
      dirs: ['cw', 'ccw'], boost: echo ? [false, true] : [false],
      rotate: { rings: unlocked, steps: [-2, -1, 1, 2], optional: true },
      cards: { rope: a.cards.includes('rope') && a.ring < top, key: a.cards.includes('key') ? unlocked : [], hand: a.cards.slice(), max_hand: SR_HAND },
      options,
      example: { dir: 'cw', rotate: !cw.climb_now && cw.climb_rotations.length ? cw.climb_rotations[0] : null, card: null },
    };
  }

  // ------------------------------------------------------------------ output
  frame(): number[] { const a = this.frames.all; return a.length ? a[a.length - 1].slice() : []; }
  drainFrames(): number[][] { return this.frames.drain(); }
  drainEvents(): GameEvent[] { return this.ev.drain(); }

  liveExtra(): Record<string, unknown> {
    return { spire: { stages: this.stages, stage: this.stageIdx } };
  }

  finish(): GameReplay {
    if (this.replay) return this.replay;
    let guard = 0;
    while (!this.finished && guard++ < 20000) { this.advance(); if (this.win) this.closeWindow(); }
    if (!this.finished) {
      // hard guard: rank whatever is on the boards now
      for (const b of this.boards) if (!b.done) { b.done = true; b.endReason = 'cap'; }
      while (!this.finished) this.stageResults();
    }
    const teamIds = [...new Set(this.teams)].sort((a, b) => a - b);
    const winnerTeam = this.teams[this.winner];
    const teamScores = teamIds.map((tm) => this.teams.reduce((m, x, i) => (x === tm ? Math.max(m, this.n - this.finalPlace[i] + 1) : m), 0));
    const stats = this.cfg.participants.map((_, i) => ({
      stage_reached: this.stageReached[i], board_place: this.boardPlace[i] || 0, ...this.stats[i],
      fallbackWindows: this.windows.filter((w) => w.fallback.includes(i)).length,
    }));
    const pos = this.boards.map((b) => b.agents.map((a) => `${a.slot}:${a.ring}:${a.tile}:${a.summit}`).join(',')).join('/');
    const stateStr = [r3(this.t), this.reason, this.finalPlace.join('.'), pos, this.boards.map((b) => b.off.join('.')).join('/'), this.ev.all.length, this.frames.all.length, this.winIndex].join('|');
    this.replay = {
      game: 'spirerings', rulesVersion: SPIRE_RULES_VERSION, modeId: this.cfg.modeId, venue: this.stages[0]?.venue, seed: this.seed,
      participants: this.cfg.participants.map((p, i) => ({ id: p.id, name: p.name, ownerName: p.ownerName, team: this.teams[i], kind: p.kind, loadout: toSpireLoadout(p.loadout) })),
      hz: this.hz, stride: SR_FRAME_STRIDE, frames: this.frames.all, events: this.ev.all,
      highlights: this.highlights.slice().sort((a, b) => a.t - b.t), windows: this.windows,
      result: { winnerTeam, reason: this.reason, placements: this.finalPlace.slice(), teamScores, duration: r3(this.t), stats, checksum: fnv1a(stateStr) },
    };
    Object.assign(this.replay, { spire: { stages: this.stages }, seats: this.seatList, mode: this.cfg.modeId });
    return this.replay;
  }
}
