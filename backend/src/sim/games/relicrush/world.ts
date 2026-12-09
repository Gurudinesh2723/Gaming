/**
 * RELIC RUSH world: stage flow, runners on the 3 lane causeway, the Relic Warden chase and obstacle resolution.
 * Agents answer obstacle rows (lane + move) through plans; rows without an answer get the runner's REFLEX (the
 * fallback preset reading the row late, with a seeded chance to misread that grows with pace). Deterministic: no
 * Math.random, fixed iteration order, every random roll drawn up front per stage.
 */
import { mulberry32, type Rng } from '../../rng';
import { cellNeeds, generateCourse, gustOn, inZone, paceAt, stagePlan } from './course';
import { reflexAnswer } from './ai';
import {
  RELICRUSH_FRAME_STRIDE, RFL, RR_BLOCK_GAP, RR_COIN_HEAD, RR_COUNTDOWN_SEC, RR_DASH_MUL, RR_DASH_SEC, RR_END_SEC, RR_FINAL_CAP,
  RR_GLARE_LEN, RR_GLARE_MUL, RR_GUARD_DELAY, RR_GUARD_FEED, RR_GUARD_GAP0, RR_GUARD_GAP1, RR_GUARD_START, RR_HEAD_MAX, RR_INTRO_SEC,
  RR_ITEM_CODE, RR_ITEMS, RR_JUMP_H, RR_JUMP_SEC, RR_LANE_SEC, RR_LANE_SEC_ICE, RR_LEAD_SEC, RR_MAGNET_SEC, RR_RESULTS_SEC, RR_SAND_MUL,
  RR_SHIELD_SEC, RR_SIM_HZ, RR_SLIDE_SEC, RR_STAGE_CAP, RR_STUMBLE_MUL, RR_STUMBLE_SEC, RR_STUMBLE_WINDOW, RrPhase, RrState,
  type RelicRushLoadout, type RelicRushPlan, type RelicRushStrategy, type RrAnswer, type RrCell, type RrCourse, type RrItem, type RrRow,
  type RrStagePlan,
} from './types';

export const DT = 1 / RR_SIM_HZ;
const r2 = (v: number) => Math.round(v * 100) / 100 || 0;
const r3 = (v: number) => Math.round(v * 1000) / 1000 || 0;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
/** how far ahead (seconds of running) the reflex reads a row */
export const REFLEX_SEC = 1.05;

export const emptyPlan = (): RelicRushPlan => ({ lane: null, answers: {}, use: 'none' });

export interface Runner {
  idx: number; name: string; team: number; cfg: RelicRushLoadout; strat: RelicRushStrategy;
  inStage: boolean; qualified: boolean; order: number; finishT: number;
  out: boolean; outStage: number; outSeq: number; outT: number; outReason: string;
  s: number; prevS: number; lane: number; laneTarget: number; speed: number;
  jumpT: number; slideT: number; stumbleT: number; lastStumble: number; pushT: number; pushLane: number;
  shieldT: number; magnetT: number; dashT: number; item: number;
  coins: number; coinsPrev: number; head: number;
  blocked: boolean; glare: boolean; nearT: number;
  /** index of the next row this runner has not crossed */
  next: number;
  plan: RelicRushPlan; planT: number; extPlan: boolean;
  /** explicit answers (agent) and reflex answers per row id */
  answers: Map<number, RrAnswer>; reflex: Map<number, RrAnswer>;
  /** per row: reflex mistake roll and the move fired for it */
  fired: number;
  // stats
  stumbles: number; saves: number; jumps: number; slides: number; turns: number; shortcuts: number; dashes: number; shields: number; magnets: number;
  coinsTotal: number; items: number; stagesCleared: number; distance: number; nearMisses: number; leadTime: number; blocks: number;
}

export interface Highlight { t: number; label: string; intensity: number }
export interface RrEvent { t: number; type: string; [k: string]: unknown }

export class RelicWorld {
  t = 0;
  step = 0;
  runners: Runner[];
  plan: RrStagePlan[];
  courses: RrCourse[];
  stage = 0;
  phase: RrPhase = RrPhase.Intro;
  phaseStart = 0;
  goT = 0;
  goTimes: number[] = [];
  qualifiedCount = 0;
  guard = { s: RR_GUARD_START, state: 0, feed: 0, speed: 0 };
  /** topple time per row id (pillar / icicle triggered), crumble crossings, plank uses */
  toppleAt = new Map<number, number>();
  crumbles = new Map<number, number>();
  planks = new Map<number, number>();
  coinTaken = new Map<number, number>();
  itemTaken = new Set<number>();
  /** final: finish order and catch order */
  finalOrder: number[] = [];
  elimSeq = 0;
  winner = -1;
  leader = -1;
  ended: string | null = null;
  events: RrEvent[] = [];
  pending: RrEvent[] = [];
  highlights: Highlight[] = [];
  /** reflex mistake rolls of this stage: [slot][row index] */
  rolls: number[][] = [];
  private rng: Rng;
  private lastLeadEv = -10;
  private gustState = new Map<number, boolean>();

  constructor(public seed: number, ps: { name: string; team: number; cfg: RelicRushLoadout; strat: RelicRushStrategy }[]) {
    this.rng = mulberry32(((seed >>> 0) ^ 0x7e11c5) >>> 0);
    this.plan = stagePlan(ps.length, seed);
    this.courses = this.plan.map((p) => generateCourse(seed, p));
    this.runners = ps.map((p, i) => ({
      idx: i, name: p.name, team: p.team, cfg: p.cfg, strat: p.strat,
      inStage: true, qualified: false, order: 0, finishT: -1, out: false, outStage: -1, outSeq: 0, outT: -1, outReason: '',
      s: 0, prevS: 0, lane: 0, laneTarget: 0, speed: 0, jumpT: 0, slideT: 0, stumbleT: 0, lastStumble: -1e9, pushT: 0, pushLane: 0,
      shieldT: 0, magnetT: 0, dashT: 0, item: 0, coins: 0, coinsPrev: 0, head: 0, blocked: false, glare: false, nearT: -1e9, next: 0,
      plan: emptyPlan(), planT: -1e9, extPlan: false, answers: new Map(), reflex: new Map(), fired: -1,
      stumbles: 0, saves: 0, jumps: 0, slides: 0, turns: 0, shortcuts: 0, dashes: 0, shields: 0, magnets: 0, coinsTotal: 0, items: 0,
      stagesCleared: 0, distance: 0, nearMisses: 0, leadTime: 0, blocks: 0,
    }));
    this.startStage(0);
  }

  get course(): RrCourse { return this.courses[this.stage]; }
  get stagePlan(): RrStagePlan { return this.plan[this.stage]; }
  get isFinal() { return this.stagePlan.final; }
  get pace() { return this.phase === RrPhase.Race ? paceAt(this.stage, this.t - this.goT) : 0; }

  emit(e: RrEvent) { this.events.push(e); this.pending.push(e); }
  hl(label: string, intensity: number) { this.highlights.push({ t: r3(this.t), label, intensity }); }

  /** racing = in the stage, not out, not yet across the line */
  racing(): Runner[] { return this.runners.filter((r) => r.inStage && !r.out && !r.qualified); }

  /* ---------------------------------------------------------------- stage flow */
  private startStage(k: number) {
    this.stage = k;
    this.phase = RrPhase.Intro;
    this.phaseStart = this.t;
    this.qualifiedCount = 0;
    this.toppleAt.clear(); this.crumbles.clear(); this.planks.clear(); this.coinTaken.clear(); this.itemTaken.clear(); this.gustState.clear();
    this.finalOrder = [];
    this.guard = { s: RR_GUARD_START, state: 0, feed: 0, speed: 0 };
    const c = this.course;
    const entrants = this.runners.filter((r) => !r.out);
    const order = entrants.map((r) => r.idx);
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(this.rng() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    // fixed rng consumption: one mistake roll per runner (all slots) per row
    this.rolls = this.runners.map(() => c.rows.map(() => this.rng()));
    order.forEach((slot, k2) => {
      const r = this.runners[slot];
      const lane = ((k2 % 3) - 1);
      const head = k > 0 ? Math.min(RR_HEAD_MAX, r.coins * RR_COIN_HEAD) : 0;
      Object.assign(r, {
        inStage: true, qualified: false, order: 0, finishT: -1, jumpT: 0, slideT: 0, stumbleT: 0, lastStumble: -1e9, pushT: 0,
        shieldT: 0, magnetT: 0, dashT: 0, item: 0, coinsPrev: r.coins, coins: 0, head: r2(head), blocked: false, glare: false, nearT: -1e9, next: 0,
        speed: 0, fired: -1,
      });
      r.s = r2(-1.5 - Math.floor(k2 / 3) * 2.1 + head);
      r.prevS = r.s;
      r.lane = lane; r.laneTarget = lane;
      r.answers.clear(); r.reflex.clear();
      r.plan = { ...r.plan, answers: {}, use: 'none' };
    });
    for (const r of this.runners) if (r.out) r.inStage = false;
    this.emit({
      t: r3(this.t), type: 'stage', stage: k, kind: c.kind, label: c.label, title: this.stagePlan.title, quota: this.stagePlan.quota,
      entrants: order.slice().sort((a, b) => a - b), grid: order, of: this.plan.length, final: this.stagePlan.final,
      head: order.map((s) => this.runners[s].head),
    });
  }

  private go() {
    this.goT = this.t;
    this.goTimes[this.stage] = r3(this.t);
    this.phase = RrPhase.Race;
    this.phaseStart = this.t;
    this.emit({ t: r3(this.t), type: 'go', stage: this.stage });
    if (this.isFinal) this.hl('The final run begins in the Sky Citadel', 0.8);
  }

  private eliminate(r: Runner, reason: string) {
    if (r.out) return;
    r.out = true; r.outStage = this.stage; r.outSeq = ++this.elimSeq; r.outT = r3(this.t); r.outReason = reason;
    r.stumbleT = 0; r.dashT = 0; r.jumpT = reason === 'gap' || reason === 'plank' ? 0 : r.jumpT; r.slideT = 0;
    const left = this.racing().length;
    this.emit({ t: r3(this.t), type: 'caught', slot: r.idx, stage: this.stage, reason, s: r2(r.s), lane: Math.round(r.lane), left });
    if (this.isFinal) this.finalOrder.push(r.idx);
    if (reason === 'warden') { this.guard.feed = RR_GUARD_FEED; this.guard.state = 2; }
    const lbl = reason === 'warden' ? `The Warden catches ${r.name}` : reason === 'double_stumble' ? `${r.name} stumbles twice and is caught` : reason === 'gap' ? `${r.name} drops into the gap` : reason === 'plank' ? `${r.name} gambles on a broken plank` : `${r.name} is out`;
    this.hl(lbl, this.isFinal ? 0.85 : 0.55);
  }

  private qualify(r: Runner) {
    r.qualified = true;
    r.order = ++this.qualifiedCount;
    r.finishT = r3(this.t);
    r.stagesCleared++;
    r.stumbleT = 0;
    if (this.isFinal) {
      this.emit({ t: r3(this.t), type: 'finish', slot: r.idx, stage: this.stage, order: r.order, time: r2(this.t - this.goT) });
      if (r.order === 1) { this.winner = r.idx; this.hl(`${r.name} escapes the Sky Citadel with the relic`, 1); }
    } else {
      const quota = this.stagePlan.quota;
      this.emit({ t: r3(this.t), type: 'qualify', slot: r.idx, stage: this.stage, order: r.order, time: r2(this.t - this.goT), last: r.order === quota });
      if (r.order === quota) {
        const next = this.racing().sort((a, b) => b.s - a.s)[0];
        if (next && this.course.finish - next.s < 2) this.hl(`Photo finish: ${r.name} takes the last spot`, 0.85);
        else this.hl(`${r.name} grabs the last place through`, 0.55);
      }
    }
  }

  private endStage(capped: boolean) {
    const racing = this.racing().sort((a, b) => b.s - a.s || b.coins - a.coins || a.idx - b.idx);
    if (!this.isFinal) {
      const quota = this.stagePlan.quota;
      for (const r of racing) { if (this.qualifiedCount >= quota) break; this.qualify(r); }
      // the rest are caught at the gate, the furthest one last (ranks best among them)
      const rest = racing.filter((r) => !r.qualified).reverse();
      for (const r of rest) this.eliminate(r, capped ? 'time' : 'gate');
    } else {
      for (const r of racing) this.qualify(r);
      if (this.winner < 0) {
        const last = this.finalOrder[this.finalOrder.length - 1];
        this.winner = last ?? 0;
        this.hl(`${this.runners[this.winner].name} outlasts the field`, 1);
      }
    }
    const qualified = this.runners.filter((r) => r.inStage && r.qualified).sort((a, b) => a.order - b.order).map((r) => r.idx);
    const eliminated = this.runners.filter((r) => r.out && r.outStage === this.stage).map((r) => r.idx);
    this.emit({ t: r3(this.t), type: 'stage_end', stage: this.stage, qualified, eliminated, capped });
    if (this.isFinal) {
      const w = this.runners[this.winner];
      this.emit({ t: r3(this.t), type: 'winner', slot: this.winner, reason: w.qualified && w.order === 1 && !w.out ? 'first_to_escape' : 'last_caught' });
      this.phase = RrPhase.Ended;
    } else this.phase = RrPhase.Results;
    this.phaseStart = this.t;
  }

  /* ---------------------------------------------------------------- stepping */
  tick() {
    this.t = this.step / RR_SIM_HZ + DT;
    this.step++;
    const pt = this.t - this.phaseStart;
    switch (this.phase) {
      case RrPhase.Intro: if (pt >= RR_INTRO_SEC - 1e-9) { this.phase = RrPhase.Countdown; this.phaseStart = this.t; this.emit({ t: r3(this.t), type: 'countdown', stage: this.stage }); } break;
      case RrPhase.Countdown: if (pt >= RR_COUNTDOWN_SEC - 1e-9) this.go(); break;
      case RrPhase.Race: {
        this.physics();
        const racing = this.racing();
        const tr = this.t - this.goT;
        if (!this.isFinal) {
          const quota = this.stagePlan.quota;
          if (this.qualifiedCount >= quota || this.qualifiedCount + racing.length <= quota || tr >= RR_STAGE_CAP) this.endStage(tr >= RR_STAGE_CAP);
        } else if (racing.length === 0 || tr >= RR_FINAL_CAP) this.endStage(tr >= RR_FINAL_CAP);
        break;
      }
      case RrPhase.Results:
        this.settle();
        if (pt >= RR_RESULTS_SEC - 1e-9) this.startStage(this.stage + 1);
        break;
      case RrPhase.Ended:
        this.settle();
        if (pt >= RR_END_SEC - 1e-9) this.ended = 'complete';
        break;
    }
  }

  /** results / end: finished runners jog to a stop on the run out */
  private settle() {
    const c = this.course;
    for (const r of this.runners) {
      if (!r.inStage || r.out) continue;
      r.jumpT = 0; r.slideT = 0; r.stumbleT = 0; r.dashT = 0;
      const target = c.sMax - 3 - ((r.order - 1) % 3) * 0.2 - Math.floor((r.order - 1) / 3) * 1.8;
      r.speed = Math.max(0, Math.min(r.speed, (target - r.s) * 2));
      r.s = Math.min(target, r.s + r.speed * DT);
      if (r.order > 0) r.laneTarget = ((r.order - 1) % 3) - 1;
      r.lane += clamp(r.laneTarget - r.lane, -DT / RR_LANE_SEC, DT / RR_LANE_SEC);
    }
  }

  /** dynamic cell of a row lane (-1..1) now */
  cellAt(row: RrRow, lane: number, t = this.t): RrCell {
    const li = lane + 1;
    let c = row.lanes[li];
    if (row.topple && row.topple.lane === lane) { const at = this.toppleAt.get(row.id); if (at !== undefined && t >= at) c = row.topple.becomes; }
    if (row.crumble && row.crumble.lane === lane && (this.crumbles.get(row.id) ?? 0) >= row.crumble.holds) c = 'gap';
    return c;
  }

  /** the answer in force for a row: the agent's, else the reflex */
  answerFor(r: Runner, row: RrRow): RrAnswer | undefined { return r.answers.get(row.id) ?? r.reflex.get(row.id); }

  private stumble(r: Runner, row: RrRow | null, reason: string) {
    if (r.shieldT > 0) {
      r.shieldT = 0; r.saves++;
      this.emit({ t: r3(this.t), type: 'shield_save', slot: r.idx, row: row?.id ?? 0, reason });
      return;
    }
    if (this.t - r.lastStumble < RR_STUMBLE_WINDOW) {
      r.stumbles++;
      this.eliminate(r, 'double_stumble');
      return;
    }
    r.stumbles++;
    r.stumbleT = RR_STUMBLE_SEC; r.lastStumble = this.t; r.dashT = 0;
    this.emit({ t: r3(this.t), type: 'stumble', slot: r.idx, row: row?.id ?? 0, reason, s: r2(r.s) });
  }

  private resolveRow(r: Runner, row: RrRow) {
    const li = clamp(Math.round(r.lane), -1, 1);
    const ans = this.answerFor(r, row);
    const air = r.jumpT > 0, slide = r.slideT > 0;
    if (row.kind === 'corner') {
      const mv = ans?.move;
      if (mv === 'shortcut' && row.plank && li === row.turn) {
        const used = this.planks.get(row.id) ?? 0;
        if (used < row.plank.holds) {
          this.planks.set(row.id, used + 1);
          r.s += row.plank.gain; r.shortcuts++;
          this.emit({ t: r3(this.t), type: 'shortcut', slot: r.idx, row: row.id, ok: true, left: row.plank.holds - used - 1 });
          if (used + 1 === row.plank.holds) this.emit({ t: r3(this.t), type: 'plank_break', row: row.id });
        } else {
          this.emit({ t: r3(this.t), type: 'shortcut', slot: r.idx, row: row.id, ok: false, left: 0 });
          this.eliminate(r, 'plank');
        }
        return;
      }
      if (mv === 'turn' || mv === 'shortcut') { r.turns++; return; }
      this.stumble(r, row, 'wall');
      return;
    }
    const cell = this.cellAt(row, li);
    if (row.crumble && row.crumble.lane === li && cell !== 'gap' && !air) {
      const n = (this.crumbles.get(row.id) ?? 0) + 1;
      this.crumbles.set(row.id, n);
      if (n === row.crumble.holds) this.emit({ t: r3(this.t), type: 'crumble', row: row.id, lane: li });
    }
    switch (cell) {
      case 'open': return;
      case 'low': if (!air) this.stumble(r, row, 'low'); return;
      case 'high': if (!slide) this.stumble(r, row, air ? 'jumped_into_high' : 'high'); return;
      case 'gap': if (!air) this.eliminate(r, 'gap'); return;
      case 'block': {
        this.stumble(r, row, 'block');
        if (!r.out) {
          let best = li, bd = 9;
          for (const L of [-1, 0, 1]) { if (this.cellAt(row, L) === 'block') continue; const d = Math.abs(L - li); if (d < bd) { bd = d; best = L; } }
          r.laneTarget = best; r.pushT = 0.4; r.pushLane = best;
        }
        return;
      }
    }
  }

  private physics() {
    const c = this.course;
    const tr = this.t - this.goT;
    const v = paceAt(this.stage, tr);
    const racing = this.racing();
    // triggers: toppling pillars / icicles, gust onsets
    const front = racing.reduce((m, r) => Math.max(m, r.s), -1e9);
    for (const row of c.rows) {
      if (row.topple && !this.toppleAt.has(row.id) && front >= row.s - row.topple.dist) {
        this.toppleAt.set(row.id, r3(this.t + row.topple.delay));
        this.emit({ t: r3(this.t), type: 'topple', row: row.id, lane: row.topple.lane, kind: row.kind, at: r3(this.t + row.topple.delay) });
      }
    }
    for (const g of c.gusts) {
      const on = gustOn(g, this.t);
      const was = this.gustState.get(g.id) ?? on;
      this.gustState.set(g.id, on);
      if (on && !was) {
        let pushed = 0;
        for (const r of racing) {
          if (r.s < g.s0 || r.s > g.s1 || r.jumpT > 0 || r.dashT > 0) continue;
          const L = clamp(Math.round(r.lane) + g.dir, -1, 1);
          if (L !== Math.round(r.lane)) { r.pushT = 0.7; r.pushLane = L; r.laneTarget = L; pushed++; }
        }
        this.emit({ t: r3(this.t), type: 'gust', id: g.id, dir: g.dir, pushed });
      }
    }
    // leader and the relic glare
    let leader: Runner | null = null;
    for (const r of racing) if (!leader || r.s > leader.s) leader = r;
    if (leader && leader.idx !== this.leader) {
      this.leader = leader.idx;
      if (this.t - this.lastLeadEv > 3) { this.lastLeadEv = this.t; this.emit({ t: r3(this.t), type: 'lead', slot: leader.idx }); }
    }
    if (leader) leader.leadTime += DT;
    // runners, front to back (blocking needs the runner ahead already moved)
    const order = racing.slice().sort((a, b) => b.s - a.s || a.idx - b.idx);
    for (const r of order) this.moveRunner(r, v, leader, order);
    // finished runners jog on toward the run out
    for (const r of this.runners) if (r.inStage && !r.out && r.qualified) {
      const target = c.sMax - 3 - ((r.order - 1) % 3) * 0.2 - Math.floor((r.order - 1) / 3) * 1.8;
      r.speed = Math.max(0, Math.min(v, (target - r.s) * 1.5));
      r.s = Math.min(target, r.s + r.speed * DT);
      r.jumpT = Math.max(0, r.jumpT - DT); r.slideT = Math.max(0, r.slideT - DT); r.stumbleT = 0;
    }
    // the Relic Warden
    const g = this.guard;
    const still = this.racing();
    if (tr >= RR_GUARD_DELAY) {
      if (g.state === 0) { g.state = 1; this.emit({ t: r3(this.t), type: 'warden', stage: this.stage }); }
      let tail: Runner | null = null;
      for (const r of still) if (!tail || r.s < tail.s) tail = r;
      if (g.feed > 0) { g.feed -= DT; g.speed = v * 0.55; if (g.feed <= 0) g.state = 1; }
      else if (tail) {
        const gap = tail.s - g.s;
        const target = RR_GUARD_GAP0 + (RR_GUARD_GAP1 - RR_GUARD_GAP0) * clamp(tr / 45, 0, 1);
        // it never runs slower than the pace and lunges at a stumbling straggler (it hunts the slowest)
        let gv = v + clamp((gap - target) * 0.9, 0, 4.5);
        if (tail.stumbleT > 0 && gap < 7) gv += 3;
        g.speed = gv;
      } else g.speed = v * 0.6;
      g.s += g.speed * DT;
      for (const r of still) {
        const gap = r.s - g.s;
        if (g.feed <= 0 && gap <= 0.35) this.eliminate(r, 'warden');
        else if (gap < 1.4 && this.t - r.nearT > 4) { r.nearT = this.t; r.nearMisses++; this.emit({ t: r3(this.t), type: 'near_miss', slot: r.idx, gap: r2(gap) }); }
      }
    } else g.speed = 0;
  }

  private moveRunner(r: Runner, v: number, leader: Runner | null, order: Runner[]) {
    const c = this.course;
    r.prevS = r.s;
    // timers
    r.jumpT = Math.max(0, r.jumpT - DT); r.slideT = Math.max(0, r.slideT - DT); r.stumbleT = Math.max(0, r.stumbleT - DT);
    r.shieldT = Math.max(0, r.shieldT - DT); r.magnetT = Math.max(0, r.magnetT - DT); r.dashT = Math.max(0, r.dashT - DT); r.pushT = Math.max(0, r.pushT - DT);
    const sand = inZone(c.sand, r.s);
    // reflex reads upcoming rows it has no agent answer for
    for (let i = r.next; i < c.rows.length; i++) {
      const row = c.rows[i];
      if (row.s - r.s > v * REFLEX_SEC + 2.5) break;
      if (!r.answers.has(row.id) && !r.reflex.has(row.id)) r.reflex.set(row.id, reflexAnswer(this, r, row, this.rolls[r.idx][i] ?? 0.5, v));
    }
    // lane target: the next row's answer, else the plan's cruising lane
    let want = r.plan.lane ?? clamp(Math.round(r.laneTarget), -1, 1);
    for (let i = r.next; i < c.rows.length; i++) {
      const row = c.rows[i];
      if (row.s - r.s > v * 1.8 + 6) break;
      if (row.kind === 'corner' && !(row.plank && this.answerFor(r, row)?.move === 'shortcut')) continue;
      const a = this.answerFor(r, row);
      if (a && a.lane !== null) { want = a.lane; break; }
      if (a) { want = clamp(Math.round(r.lane), -1, 1); break; }
    }
    if (r.pushT > 0) want = r.pushLane;
    let yieldTo = false;
    if (!sand && Math.round(want) !== Math.round(r.laneTarget)) {
      // the lane must be free beside you (runners block lanes), unless you are dashing; if it is not, you ease off to
      // slip in behind the runner alongside
      const step = want > r.laneTarget ? 1 : -1;
      const nextLane = Math.round(r.laneTarget) + step;
      const occupied = r.dashT <= 0 && order.some((o) => o !== r && Math.abs(o.lane - nextLane) < 0.6 && Math.abs(o.s - r.s) < 0.8);
      if (!occupied) r.laneTarget = want;
      else yieldTo = true;
    }
    const laneSec = inZone(c.slick, r.s) ? RR_LANE_SEC_ICE : RR_LANE_SEC;
    if (!sand) r.lane += clamp(r.laneTarget - r.lane, -DT / laneSec, DT / laneSec);
    // speed
    let mul = 1;
    if (r.stumbleT > 0) mul = RR_STUMBLE_MUL;
    else if (r.dashT > 0) mul = RR_DASH_MUL;
    if (sand) mul *= RR_SAND_MUL;
    if (yieldTo) mul *= 0.8;
    r.glare = false;
    if (leader && leader !== r && r.dashT <= 0 && Math.abs(leader.lane - r.lane) < 0.5 && leader.s - r.s > 0 && leader.s - r.s < 9) { r.glare = true; mul *= RR_GLARE_MUL; }
    void RR_GLARE_LEN; void RR_GLARE_MUL;
    let ds = v * mul * DT;
    // blocking: the runner ahead in your lane holds you up
    r.blocked = false;
    if (r.dashT <= 0) {
      let ahead: Runner | null = null;
      for (const o of order) {
        if (o === r || o.s <= r.s || Math.abs(o.lane - r.lane) > 0.55) continue;
        if (!ahead || o.s < ahead.s) ahead = o;
      }
      if (ahead && r.s + ds > ahead.s - RR_BLOCK_GAP) {
        ds = Math.max(0, ahead.s - RR_BLOCK_GAP - r.s);
        if (!r.blocked) r.blocks++;
        r.blocked = true;
      }
    }
    r.speed = ds / DT;
    // arm moves for the next row
    const nextRow = c.rows[r.next];
    if (nextRow && nextRow.kind !== 'corner' && r.fired !== nextRow.id) {
      const a = this.answerFor(r, nextRow);
      const lead = (nextRow.s - r.s) / Math.max(0.1, v * mul);
      if (a && lead <= RR_LEAD_SEC) {
        if (a.move === 'jump' && r.jumpT <= 0) { r.jumpT = RR_JUMP_SEC; r.slideT = 0; r.jumps++; r.fired = nextRow.id; }
        else if (a.move === 'slide' && r.slideT <= 0 && r.jumpT <= 0.05) { r.slideT = RR_SLIDE_SEC; r.slides++; r.fired = nextRow.id; }
        else if (a.move !== 'jump' && a.move !== 'slide') r.fired = nextRow.id;
      }
    }
    r.s += ds;
    r.distance += ds;
    // crossings
    while (r.next < c.rows.length && c.rows[r.next].s <= r.s && !r.out) {
      const row = c.rows[r.next];
      r.next++;
      this.resolveRow(r, row);
    }
    if (r.out) return;
    // coins and pickups
    for (const cr of c.coins) {
      if (cr.s0 > r.s || cr.s0 + cr.n * cr.gap < r.prevS) continue;
      const near = r.magnetT > 0 || Math.abs(r.lane - cr.lane) < 0.55;
      if (!near) continue;
      let mask = this.coinTaken.get(cr.id) ?? 0;
      for (let k = 0; k < cr.n; k++) {
        const cs = cr.s0 + k * cr.gap;
        if (cs > r.prevS - (r.magnetT > 0 ? 3 : 0) && cs <= r.s && !(mask & (1 << k))) { mask |= 1 << k; r.coins++; r.coinsTotal++; }
      }
      this.coinTaken.set(cr.id, mask);
    }
    for (const it of c.items) {
      if (r.item || this.itemTaken.has(it.id) || it.s <= r.prevS || it.s > r.s || Math.abs(r.lane - it.lane) > 0.55) continue;
      this.itemTaken.add(it.id);
      r.item = RR_ITEM_CODE[it.item]; r.items++;
      this.emit({ t: r3(this.t), type: 'pickup', slot: r.idx, item: it.item, id: it.id });
    }
    if (r.s >= c.finish) this.qualify(r);
  }

  /** a held item fired from a plan */
  useItem(r: Runner, item: RrItem) {
    if (r.out || r.qualified || this.phase !== RrPhase.Race || r.item !== RR_ITEM_CODE[item]) return false;
    r.item = 0;
    if (item === 'dash') { r.dashT = RR_DASH_SEC; r.dashes++; }
    else if (item === 'shield') { r.shieldT = RR_SHIELD_SEC; r.shields++; }
    else { r.magnetT = RR_MAGNET_SEC; r.magnets++; }
    this.emit({ t: r3(this.t), type: 'use', slot: r.idx, item });
    return true;
  }

  frame(): number[] {
    const out: number[] = [];
    const fin = this.isFinal;
    const v = this.pace;
    for (const r of this.runners) {
      let state = RrState.Run;
      const since = this.t - r.outT;
      if (r.out && (!r.inStage || r.outStage !== this.stage || since > 2.2)) state = RrState.Spectate;
      else if (r.out) state = r.outReason === 'gap' || r.outReason === 'plank' ? RrState.Fall : RrState.Caught;
      else if (!r.inStage) state = RrState.Spectate;
      else if (this.phase === RrPhase.Ended && r.idx === this.winner) state = RrState.Won;
      else if (r.qualified) state = RrState.Qualified;
      else if (this.phase === RrPhase.Intro || this.phase === RrPhase.Countdown) state = RrState.Idle;
      else if (r.stumbleT > 0) state = RrState.Stumble;
      else if (r.jumpT > 0) state = RrState.Jump;
      else if (r.slideT > 0) state = RrState.Slide;
      else if (r.dashT > 0) state = RrState.Dash;
      const u = r.jumpT > 0 ? 1 - r.jumpT / RR_JUMP_SEC : 0;
      const y = r.jumpT > 0 ? 4 * RR_JUMP_H * u * (1 - u) : 0;
      const risk = this.t - r.lastStumble < RR_STUMBLE_WINDOW;
      const flags = (r.shieldT > 0 ? RFL.Shield : 0) | (r.magnetT > 0 ? RFL.Magnet : 0) | (r.dashT > 0 ? RFL.Dash : 0) | (r.idx === this.leader && !r.out && !r.qualified ? RFL.Leader : 0)
        | (r.glare ? RFL.Glare : 0) | (inZone(this.course.sand, r.s) ? RFL.Sand : 0) | (risk ? RFL.Risk : 0) | (r.blocked ? RFL.Blocked : 0);
      if (state === RrState.Spectate) out.push(0, 0, 0, state, 0, 0, 0, r.coins, 0);
      else out.push(r2(r.s), r3(r.lane), r2(y), state, flags, r2(r.speed), r.order, r.coins, r.item);
    }
    const g = this.guard;
    const active = this.runners.filter((r) => r.inStage && !r.out && !r.qualified).length;
    out.push(this.stage, this.phase, r3(this.t - this.phaseStart), r2(g.s), g.state, this.qualifiedCount, this.stagePlan.quota, active,
      fin && this.phase === RrPhase.Ended ? this.winner : this.leader, r2(v));
    void RELICRUSH_FRAME_STRIDE; void RR_ITEMS;
    return out;
  }
}
