/**
 * RELIC RUSH (id relicrush) GameMatch. A decision tick every RR_TICK_SEC of game time is exposed as a "window", but the
 * game is built for REAL TIME windows (GameDef.realtimeWindows): the server never waits, a plan stays in charge until
 * replaced, answers to obstacle rows persist until the row is passed, and every tick records the plan each runner
 * used, so a replay reproduces the run exactly.
 */
import { fnv1a, mulberry32, type Rng } from '../../rng';
import { EventLog, FrameLog, isObj, r2, r3, unknownKeys } from '../common';
import type { DecisionWindow, GameEvent, GameMatch, GameReplay, Participant } from '../types';
import { presetPlan } from './ai';
import { toRelicRushLoadout, toRelicRushStrategy } from './catalog';
import { cellNeeds, gustOn, gustToggleIn, paceAt } from './course';
import {
  RELICRUSH_FRAME_STRIDE, RELICRUSH_REPLAY_HZ, RELICRUSH_RULES_VERSION, RR_ACCEL, RR_FINAL_CAP, RR_HORIZON, RR_ITEMS, RR_ITEM_CODE, RR_MOVES,
  RR_PLAN_TTL, RR_SIM_HZ, RR_STAGE_CAP, RR_STUMBLE_WINDOW, RR_TICK_SEC, RR_VMAX, RrPhase,
  type RelicRushPlan, type RrAnswer, type RrItem, type RrMove,
} from './types';
import { RelicWorld, type Runner } from './world';

const STEPS_PER_TICK = Math.round(RR_TICK_SEC * RR_SIM_HZ);
const FRAME_EVERY = RR_SIM_HZ / RELICRUSH_REPLAY_HZ;
const PHASE_NAME = ['intro', 'countdown', 'race', 'results', 'ended'];
const LANE_NAME: Record<number, string> = { [-1]: 'left', 0: 'center', 1: 'right' };
const ITEM_NAME = ['none', 'dash', 'shield', 'magnet'];

export const RELICRUSH_EXAMPLE_PLAN = { lane: 'center', answers: [{ id: 12, lane: 'left', move: 'jump' }], use: 'none' };

function parseLane(v: unknown): -1 | 0 | 1 | null | string {
  if (v === undefined || v === null) return null;
  if (v === 'left' || v === -1) return -1;
  if (v === 'center' || v === 'centre' || v === 0) return 0;
  if (v === 'right' || v === 1) return 1;
  return 'lane must be "left", "center" or "right" (or -1, 0, 1)';
}

export function parseRelicRushPlan(raw: unknown): { ok: true; plan: RelicRushPlan } | { ok: false; error: string } {
  if (!isObj(raw)) return { ok: false, error: 'action must be a JSON object (a plan) like {"lane":"center","answers":[{"id":12,"lane":"left","move":"jump"}]}' };
  const uk = unknownKeys(raw, ['lane', 'answers', 'use']);
  if (uk) return { ok: false, error: uk };
  if (raw.lane === undefined && raw.answers === undefined && raw.use === undefined) return { ok: false, error: 'a plan needs at least one of lane, answers, use' };
  const lane = parseLane(raw.lane);
  if (typeof lane === 'string') return { ok: false, error: lane };
  const answers: Record<number, RrAnswer> = {};
  if (raw.answers !== undefined) {
    if (!Array.isArray(raw.answers)) return { ok: false, error: 'answers must be an array of {id, lane?, move}' };
    if (raw.answers.length > 24) return { ok: false, error: 'at most 24 answers per plan' };
    for (const a of raw.answers) {
      if (!isObj(a)) return { ok: false, error: 'each answer must be an object {id, lane?, move}' };
      const uka = unknownKeys(a, ['id', 'lane', 'move']);
      if (uka) return { ok: false, error: `answer: ${uka}` };
      if (typeof a.id !== 'number' || !Number.isInteger(a.id) || a.id < 0) return { ok: false, error: 'answer id must be an obstacle id (integer) from "ahead"' };
      if (typeof a.move !== 'string' || !(RR_MOVES as string[]).includes(a.move)) return { ok: false, error: `answer move must be one of ${RR_MOVES.join('|')}` };
      const al = parseLane(a.lane);
      if (typeof al === 'string') return { ok: false, error: `answer ${al}` };
      answers[a.id] = { lane: al, move: a.move as RrMove };
    }
  }
  if (raw.use !== undefined && (typeof raw.use !== 'string' || !['none', ...RR_ITEMS].includes(raw.use))) return { ok: false, error: `use must be one of none|${RR_ITEMS.join('|')}` };
  return { ok: true, plan: { lane, answers, use: (raw.use ?? 'none') as RrItem | 'none' } };
}

/** plan as recorded / shown (wire format) */
const wirePlan = (p: RelicRushPlan) => {
  const ans = Object.entries(p.answers).map(([id, a]) => ({ id: Number(id), ...(a.lane !== null ? { lane: LANE_NAME[a.lane] } : {}), move: a.move }));
  return { ...(p.lane !== null ? { lane: LANE_NAME[p.lane] } : {}), ...(ans.length ? { answers: ans } : {}), ...(p.use !== 'none' ? { use: p.use } : {}) };
};

export class RelicRushMatch implements GameMatch {
  readonly hz = RELICRUSH_REPLAY_HZ;
  readonly stride = RELICRUSH_FRAME_STRIDE;
  /** server hint: this engine is meant for non pausing real time windows */
  readonly realtime = true;
  readonly w: RelicWorld;
  private drng: Rng[];
  private win: DecisionWindow | null = null;
  private winIndex = 0;
  private nextWindowStep = 0;
  private pending = new Map<number, RelicRushPlan>();
  private windows: GameReplay['windows'] = [];
  private extra = new EventLog<GameEvent>();
  private frames = new FrameLog();
  private replay: GameReplay | null = null;
  private fallbackCount: number[];

  constructor(private cfg: { seed: number; modeId: string; venue?: string; participants: Participant[] }) {
    if (cfg.participants.length < 2) throw new Error('relicrush requires at least 2 runners');
    if (cfg.participants.length > 16) throw new Error('relicrush supports at most 16 runners');
    const seed = cfg.seed >>> 0;
    this.w = new RelicWorld(seed, cfg.participants.map((p, i) => ({ name: p.name, team: p.team | 0, cfg: toRelicRushLoadout(p.loadout, i), strat: toRelicRushStrategy(p.strategy) })));
    this.drng = cfg.participants.map((_, i) => mulberry32((seed * 2654435761 + (i + 1) * 0x9e3779b9 + 0x51) >>> 0));
    this.fallbackCount = cfg.participants.map(() => 0);
    this.frames.push(this.w.frame());
  }

  get done() { return this.w.ended !== null; }
  get time() { return r3(this.w.t); }
  get window() { return this.win; }

  advance(): void {
    if (this.win || this.done) return;
    const w = this.w;
    while (!this.done && w.step < this.nextWindowStep) {
      w.tick();
      if (w.step % FRAME_EVERY === 0 || this.done) this.frames.push(w.frame());
    }
    if (this.done) return;
    this.win = { index: this.winIndex, gameTime: r3(w.t) };
    this.pending.clear();
    this.extra.push({ t: r3(w.t), type: 'window', index: this.winIndex });
  }

  /** every runner still in the match can plan (eliminated runners watch from the stands) */
  actingSlots(): number[] { return this.win ? this.w.runners.filter((r) => !r.out).map((r) => r.idx) : []; }

  /** world state a late joining viewer needs: all courses, go times, live dynamic obstacle state */
  liveExtra(): Record<string, unknown> {
    const w = this.w;
    return {
      plan: w.plan, courses: w.courses, goTimes: w.goTimes, stage: w.stage, phase: w.phase,
      topple: [...w.toppleAt.entries()], crumbles: [...w.crumbles.entries()], planks: [...w.planks.entries()],
      coins: [...w.coinTaken.entries()], items: [...w.itemTaken], tickSec: RR_TICK_SEC, realtime: true,
    };
  }

  private status(r: Runner) {
    const w = this.w;
    if (r.out) return 'eliminated';
    if (w.phase === RrPhase.Intro || w.phase === RrPhase.Countdown) return 'on_the_start_line';
    if (r.qualified) return w.isFinal ? 'escaped' : 'qualified';
    return 'running';
  }

  observe(slot: number): Record<string, unknown> {
    const w = this.w;
    const me = w.runners[slot];
    if (!me) return { error: 'unknown slot' };
    const c = w.course;
    const t = w.t;
    const sp = w.stagePlan;
    const racing = w.racing();
    const v = w.phase === RrPhase.Race ? paceAt(w.stage, t - w.goT) : paceAt(w.stage, 0);
    const rank = me.inStage && !me.out ? (me.qualified ? me.order : w.qualifiedCount + 1 + racing.filter((o) => o !== me && o.s > me.s).length) : null;
    const answers: Record<string, unknown>[] = [];
    for (const [id, a] of me.answers) if (c.rows.findIndex((rw) => rw.id === id) >= me.next) answers.push({ id, ...(a.lane !== null ? { lane: LANE_NAME[a.lane] } : {}), move: a.move });
    const tail = racing.reduce<Runner | null>((m, r) => (!m || r.s < m.s ? r : m), null);
    const item = ITEM_NAME[me.item] ?? 'none';
    const you = {
      slot, name: me.name, status: this.status(me), eliminated: me.out, qualified: me.qualified, order: me.order || null,
      s: r2(me.s), lane: LANE_NAME[Math.max(-1, Math.min(1, Math.round(me.lane)))], lane_pos: r3(me.lane), speed: r2(me.speed),
      to_finish: r2(Math.max(0, c.finish - me.s)), progress: r3(Math.max(0, me.s) / c.finish), rank,
      airborne: me.jumpT > 0, sliding: me.slideT > 0, stumbling: me.stumbleT > 0, blocked: me.blocked, in_glare: me.glare,
      last_stumble_ago: me.lastStumble > -1e8 ? r2(t - me.lastStumble) : null,
      next_stumble_is_catch: t - me.lastStumble < RR_STUMBLE_WINDOW && me.shieldT <= 0,
      shield_for: r2(me.shieldT), magnet_for: r2(me.magnetT), dash_for: r2(me.dashT), item, coins: me.coins, coins_total: me.coinsTotal,
      head_start: me.head, plan: wirePlan(me.plan), plan_source: me.extPlan && t - me.planT <= RR_PLAN_TTL ? 'you' : 'fallback',
      plan_age: me.extPlan ? r2(t - me.planT) : null, answers,
    };
    const ahead = c.rows.slice(me.next).filter((row) => row.s - me.s <= RR_HORIZON).map((row) => {
      const lanes = [-1, 0, 1].map((L) => w.cellAt(row, L));
      const mine = me.answers.get(row.id);
      const o: Record<string, unknown> = {
        id: row.id, kind: row.kind, ds: r2(row.s - me.s), eta: r2((row.s - me.s) / Math.max(1, v)),
        lanes: { left: lanes[0], center: lanes[1], right: lanes[2] },
        needs: { left: cellNeeds(lanes[0]), center: cellNeeds(lanes[1]), right: cellNeeds(lanes[2]) },
        ...(mine ? { your_answer: { ...(mine.lane !== null ? { lane: LANE_NAME[mine.lane] } : {}), move: mine.move } } : {}),
      };
      if (row.kind === 'corner') { o.turn = row.turn === 1 ? 'right' : 'left'; o.needs = 'turn'; delete o.lanes; }
      if (row.plank) o.shortcut = { inner_lane: LANE_NAME[row.turn!], holds_left: Math.max(0, row.plank.holds - (w.planks.get(row.id) ?? 0)), gain_m: row.plank.gain };
      if (row.topple) { const at = w.toppleAt.get(row.id); o.topple = { lane: LANE_NAME[row.topple.lane], becomes: row.topple.becomes, triggered: at !== undefined, lands_in: at !== undefined ? r2(Math.max(0, at - t)) : null, trigger_ds: r2(row.s - row.topple.dist - me.s) }; }
      if (row.crumble) o.crumble = { lane: LANE_NAME[row.crumble.lane], holds_left: Math.max(0, row.crumble.holds - (w.crumbles.get(row.id) ?? 0)) };
      return o;
    });
    const inView = (s0: number, s1: number) => s1 >= me.s - 1 && s0 - me.s <= RR_HORIZON;
    const coins = c.coins.filter((cr) => inView(cr.s0, cr.s0 + cr.n * cr.gap)).map((cr) => {
      const mask = w.coinTaken.get(cr.id) ?? 0; let left = 0;
      for (let k = 0; k < cr.n; k++) if (!(mask & (1 << k)) && cr.s0 + k * cr.gap > me.s) left++;
      return { lane: LANE_NAME[cr.lane], ds: r2(cr.s0 - me.s), length: r2(cr.n * cr.gap), coins_left: left };
    }).filter((x) => x.coins_left > 0);
    const pickups = c.items.filter((it) => !w.itemTaken.has(it.id) && inView(it.s, it.s)).map((it) => ({ id: it.id, item: it.item, lane: LANE_NAME[it.lane], ds: r2(it.s - me.s) }));
    const zones: Record<string, unknown>[] = [];
    for (const z of c.sand) if (inView(z.s0, z.s1)) zones.push({ type: 'sand_chute', ds: r2(z.s0 - me.s), length: r2(z.s1 - z.s0), effect: 'speed x1.22, no lane changes' });
    for (const z of c.slick) if (inView(z.s0, z.s1)) zones.push({ type: 'slick_ice', ds: r2(z.s0 - me.s), length: r2(z.s1 - z.s0), effect: 'lane changes take 0.5 s instead of 0.26 s' });
    for (const g of c.gusts) if (inView(g.s0, g.s1)) zones.push({ type: 'wind_gust', id: g.id, ds: r2(g.s0 - me.s), length: r2(g.s1 - g.s0), pushes: g.dir === 1 ? 'right' : 'left', blowing: gustOn(g, t), next_toggle_in: r2(gustToggleIn(g, t)), period: g.period, duty: g.duty });
    const nearby = w.runners
      .filter((o) => o !== me && o.inStage && !o.out && !o.qualified && Math.abs(o.s - me.s) < 16)
      .sort((a, b) => Math.abs(a.s - me.s) - Math.abs(b.s - me.s) || a.idx - b.idx).slice(0, 8)
      .map((o) => ({ slot: o.idx, name: o.name, lane: LANE_NAME[Math.max(-1, Math.min(1, Math.round(o.lane)))], ds: r2(o.s - me.s), speed: r2(o.speed), item: ITEM_NAME[o.item], shield: o.shieldT > 0, dashing: o.dashT > 0, leader: o.idx === w.leader }));
    return {
      game: 'relicrush', mode: this.cfg.modeId, t: r3(t), tick_sec: RR_TICK_SEC, plan_ttl_sec: RR_PLAN_TTL, window: this.win?.index ?? null,
      phase: PHASE_NAME[w.phase],
      stage: {
        index: w.stage, of: w.plan.length, venue: c.kind, label: c.label, title: sp.title, final: sp.final, quota: sp.quota, entrants: sp.entrants,
        qualified: w.qualifiedCount, spots_left: sp.final ? null : Math.max(0, sp.quota - w.qualifiedCount), running: racing.length,
        time_in_stage: w.phase === RrPhase.Race ? r2(t - w.goT) : 0, time_cap: sp.final ? RR_FINAL_CAP : RR_STAGE_CAP, finish: c.finish,
      },
      stages: w.plan.map((p) => ({ index: p.stage, venue: p.kind, entrants: p.entrants, quota: p.quota, final: p.final })),
      pace: { now: r2(v), accel: RR_ACCEL, max: RR_VMAX },
      you,
      warden: { s: r2(w.guard.s), chasing: w.guard.state > 0, speed: r2(w.guard.speed), gap_to_you: me.out || me.qualified ? null : r2(me.s - w.guard.s), hunting: tail ? tail.idx : null },
      ahead, coins, pickups, zones, nearby,
      qualified: w.runners.filter((r) => r.qualified && r.inStage).sort((a, b) => a.order - b.order).map((r) => ({ slot: r.idx, name: r.name, order: r.order })),
    };
  }

  legalActions(slot: number): Record<string, unknown> {
    const me = this.w.runners[slot];
    const item = me ? ITEM_NAME[me.item] : 'none';
    const c = this.w.course;
    const next = me ? c.rows.slice(me.next).find((row) => row.s - me.s <= RR_HORIZON) : undefined;
    const example = next
      ? next.kind === 'corner' ? { answers: [{ id: next.id, move: 'turn' }] }
        : (() => { const L = [-1, 0, 1].find((l) => this.w.cellAt(next, l) === 'open') ?? 0; return { lane: LANE_NAME[L], answers: [{ id: next.id, lane: LANE_NAME[L], move: 'run' }] }; })()
      : { lane: 'center' };
    return {
      lane: ['left', 'center', 'right'], move: [...RR_MOVES], use: item !== 'none' ? ['none', item] : ['none'],
      answers: 'array of {id, lane?, move} for obstacle rows in "ahead" (up to 54 m ahead)',
      realtime: true, tick_sec: RR_TICK_SEC, note: 'submit whenever you like; the plan applies at the next tick, answers stay until their row is passed',
      example,
    };
  }

  submit(slot: number, raw: unknown): { ok: true } | { ok: false; error: string } {
    if (!this.win) return { ok: false, error: 'no decision tick is open' };
    const w = this.w;
    if (!Number.isInteger(slot) || slot < 0 || slot >= w.runners.length) return { ok: false, error: 'unknown slot' };
    const me = w.runners[slot];
    if (me.out) return { ok: false, error: 'you are eliminated; watch the rest of the run from the stands' };
    const v = parseRelicRushPlan(raw);
    if (!v.ok) return v;
    const c = w.course;
    for (const id of Object.keys(v.plan.answers).map(Number)) {
      const i = c.rows.findIndex((row) => row.id === id);
      if (i < 0) return { ok: false, error: `obstacle ${id} is not on this stage's course` };
      if (i >= me.next && c.rows[i].s - me.s > RR_HORIZON + 2) return { ok: false, error: `obstacle ${id} is not in view yet (answer rows listed in "ahead")` };
    }
    if (v.plan.use !== 'none' && me.item !== RR_ITEM_CODE[v.plan.use]) return { ok: false, error: `you do not hold a ${v.plan.use} (holding: ${ITEM_NAME[me.item]})` };
    const prev = this.pending.get(slot);
    if (prev) v.plan.answers = { ...prev.answers, ...v.plan.answers }; // several plans in one tick: answers merge, the rest of the latest wins
    this.pending.set(slot, v.plan);
    return { ok: true };
  }

  closeWindow(): void {
    if (!this.win) return;
    const w = this.w;
    const actions: Record<number, unknown> = {};
    const fallback: number[] = [];
    for (const r of w.runners) {
      // the builtin plan is always computed (fixed rng consumption: submissions never shift other streams)
      const auto = presetPlan(w, r, this.drng[r.idx]);
      if (r.out) continue;
      const sub = this.pending.get(r.idx);
      if (sub) {
        r.plan = { lane: sub.lane, answers: {}, use: 'none' };
        for (const [id, a] of Object.entries(sub.answers)) r.answers.set(Number(id), a);
        if (sub.use !== 'none') w.useItem(r, sub.use);
        r.planT = w.t; r.extPlan = true;
        actions[r.idx] = wirePlan(sub);
      } else if (r.extPlan && w.t - r.planT <= RR_PLAN_TTL) actions[r.idx] = wirePlan(r.plan);
      else {
        r.plan = { lane: auto.lane, answers: {}, use: 'none' };
        if (auto.use !== 'none') w.useItem(r, auto.use);
        fallback.push(r.idx); this.fallbackCount[r.idx]++;
        actions[r.idx] = wirePlan(auto);
      }
    }
    this.windows.push({ index: this.win.index, t: this.win.gameTime, actions, fallback });
    this.win = null;
    this.winIndex++;
    this.nextWindowStep = w.step + STEPS_PER_TICK;
    this.pending.clear();
  }

  frame(): number[] { return this.w.frame(); }
  drainFrames(): number[][] { return this.frames.drain(); }
  drainEvents(): GameEvent[] {
    const a = this.w.pending as GameEvent[];
    this.w.pending = [];
    return [...a, ...this.extra.drain()].sort((x, y) => x.t - y.t);
  }

  /** placements: final finish order, then the final's caught runners (latest first), then each earlier stage's knockouts */
  placementOrder(): number[] {
    const w = this.w;
    const order: number[] = [];
    const last = w.plan.length - 1;
    const fin = w.runners.filter((r) => r.inStage && !r.out && r.qualified && r.outStage < 0).sort((a, b) => a.order - b.order).map((r) => r.idx);
    if (w.winner >= 0 && !fin.includes(w.winner)) order.push(w.winner);
    order.push(...fin);
    for (let k = last; k >= 0; k--) {
      order.push(...w.runners.filter((r) => r.out && r.outStage === k && !order.includes(r.idx)).sort((a, b) => b.outSeq - a.outSeq || a.idx - b.idx).map((r) => r.idx));
    }
    for (const r of w.runners) if (!order.includes(r.idx)) order.push(r.idx);
    return order;
  }

  finish(): GameReplay {
    if (this.replay) return this.replay;
    let guard = 0;
    while (!this.done && guard++ < 100000) { this.advance(); if (this.win) this.closeWindow(); }
    const w = this.w;
    const rs = w.runners;
    const order = this.placementOrder();
    const placements = rs.map((r) => order.indexOf(r.idx) + 1);
    const winnerSlot = order[0];
    const winnerTeam = winnerSlot !== undefined ? rs[winnerSlot].team : null;
    const reason = (w.events.find((e) => e.type === 'winner')?.reason as string) ?? 'first_to_escape';
    const nTeams = Math.max(...rs.map((r) => r.team)) + 1;
    const teamScores = Array.from({ length: nTeams }, (_, tm) => rs.filter((r) => r.team === tm).reduce((a, r) => a + (rs.length - placements[r.idx] + 1), 0));
    const stats = rs.map((r, i) => ({
      frame: r.cfg.frame, place: placements[i], stagesCleared: r.stagesCleared, eliminatedStage: r.out ? r.outStage + 1 : -1, caughtBy: r.outReason || 'none',
      stumbles: r.stumbles, saves: r.saves, jumps: r.jumps, slides: r.slides, turns: r.turns, shortcuts: r.shortcuts, coins: r.coinsTotal,
      items: r.items, dashes: r.dashes, shields: r.shields, magnets: r.magnets, nearMisses: r.nearMisses, blocks: r.blocks,
      leadTime: r2(r.leadTime), distance: r2(r.distance), fallbackWindows: this.fallbackCount[i],
    }));
    const stateStr = [r3(w.t), reason, winnerSlot, ...rs.map((r) => `${r2(r.s)},${r3(r.lane)},${r.outStage},${r.outSeq},${r.order},${r.stumbles},${r.coinsTotal}`), w.events.length, order.join(',')].join('|');
    const events = [...(w.events as GameEvent[]), ...this.extra.all].sort((a, b) => a.t - b.t);
    this.replay = {
      game: 'relicrush', rulesVersion: RELICRUSH_RULES_VERSION, modeId: this.cfg.modeId, venue: this.cfg.venue, seed: this.cfg.seed >>> 0,
      participants: this.cfg.participants.map((p, i) => ({ id: p.id, name: p.name, ownerName: p.ownerName, team: rs[i].team, kind: p.kind, loadout: rs[i].cfg })),
      hz: RELICRUSH_REPLAY_HZ, stride: RELICRUSH_FRAME_STRIDE, frames: this.frames.all, events,
      highlights: w.highlights.slice().sort((a, b) => a.t - b.t), windows: this.windows,
      result: { winnerTeam, reason, placements, teamScores, duration: r3(w.t), stats, checksum: fnv1a(stateStr) },
    };
    Object.assign(this.replay, { plan: w.plan, courses: w.courses, goTimes: w.goTimes, tickSec: RR_TICK_SEC, realtime: true });
    return this.replay;
  }
}
