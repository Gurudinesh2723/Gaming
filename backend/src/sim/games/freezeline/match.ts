/**
 * FREEZE LINE GameMatch. A decision tick every FL_TICK_SEC of game time is exposed as a "window", but the game runs
 * REAL TIME windows (GameDef.realtimeWindows): the server never waits for agents, a plan stays in effect until
 * replaced, and every tick records which plan each agent used, so a replay reproduces the match exactly.
 */
import { fnv1a, mulberry32, type Rng } from '../../rng';
import { EventLog, FrameLog, isObj, r2, r3, unknownKeys } from '../common';
import type { DecisionWindow, GameEvent, GameMatch, GameReplay, Participant } from '../types';
import { presetPlan, rankOf } from './ai';
import { toFreezeLineLoadout, toFreezeLineStrategy } from './catalog';
import { devilAt, inSlick } from './field';
import {
  FL_BRAKES, FL_CHARGE_SEC, FL_FRAME_STRIDE, FL_GRACE, FL_LIGHT_NAME, FL_PACE_DEF, FL_PACES, FL_PLAN_TTL, FL_REPLAY_HZ, FL_RESTARTS, FL_SIM_HZ,
  FL_TICK_SEC, FL_ZAP_SPEED, FREEZELINE_RULES_VERSION, FlLight, FlPhase,
  type FlBrake, type FlPace, type FlRestart, type FreezeLinePlan,
} from './types';
import { FreezeWorld, type Agent } from './world';

const STEPS_PER_TICK = Math.round(FL_TICK_SEC * FL_SIM_HZ);
const FRAME_EVERY = FL_SIM_HZ / FL_REPLAY_HZ;
const PHASE_NAME = ['intro', 'countdown', 'race', 'results', 'ended'];

export const FREEZELINE_EXAMPLE_PLAN = { pace: 'jog', brake: 'cue', restart: 'chime' };

export function parseFreezeLinePlan(raw: unknown): { ok: true; plan: FreezeLinePlan } | { ok: false; error: string } {
  if (!isObj(raw)) return { ok: false, error: 'action must be a JSON object (a plan) like {"pace":"jog","brake":"cue","restart":"chime"}' };
  const uk = unknownKeys(raw, ['pace', 'brake', 'margin', 'restart', 'lane', 'pad', 'push']);
  if (uk) return { ok: false, error: uk };
  if (typeof raw.pace !== 'string' || !(FL_PACES as string[]).includes(raw.pace)) return { ok: false, error: `pace is required: one of ${FL_PACES.join('|')}` };
  if (raw.brake !== undefined && (typeof raw.brake !== 'string' || !(FL_BRAKES as string[]).includes(raw.brake))) return { ok: false, error: `brake must be one of ${FL_BRAKES.join('|')}` };
  if (raw.restart !== undefined && (typeof raw.restart !== 'string' || !(FL_RESTARTS as string[]).includes(raw.restart))) return { ok: false, error: `restart must be one of ${FL_RESTARTS.join('|')}` };
  const num = (k: string, lo: number, hi: number): number | string | undefined => {
    const v = raw[k];
    if (v === undefined || v === null) return undefined;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) return `${k} must be a number in ${lo}..${hi}`;
    return v;
  };
  const lane = num('lane', -1, 1);
  if (typeof lane === 'string') return { ok: false, error: lane + ' (null keeps your own line)' };
  const margin = num('margin', 0, 1);
  if (typeof margin === 'string') return { ok: false, error: margin };
  for (const k of ['pad', 'push']) if (raw[k] !== undefined && typeof raw[k] !== 'boolean') return { ok: false, error: `${k} must be true or false` };
  return {
    ok: true,
    plan: {
      pace: raw.pace as FlPace, brake: (raw.brake ?? 'cue') as FlBrake, margin: r2(margin ?? 0.15), restart: (raw.restart ?? 'chime') as FlRestart,
      lane: lane === undefined ? null : r3(lane), pad: raw.pad === true, push: raw.push === true,
    },
  };
}

/** plan as recorded / shown (wire format, compact) */
const wirePlan = (p: FreezeLinePlan) => ({
  pace: p.pace, brake: p.brake, restart: p.restart, ...(p.brake === 'late' ? { margin: p.margin } : {}), ...(p.lane !== null ? { lane: p.lane } : {}),
  ...(p.pad ? { pad: true } : {}), ...(p.push ? { push: true } : {}),
});

export class FreezeLineMatch implements GameMatch {
  readonly hz = FL_REPLAY_HZ;
  readonly stride = FL_FRAME_STRIDE;
  /** server hint: this engine is meant for non pausing real time windows */
  readonly realtime = true;
  readonly w: FreezeWorld;
  private drng: Rng[];
  private win: DecisionWindow | null = null;
  private winIndex = 0;
  private nextWindowStep = 0;
  private pending = new Map<number, FreezeLinePlan>();
  private windows: GameReplay['windows'] = [];
  private extra = new EventLog<GameEvent>();
  private frames = new FrameLog();
  private replay: GameReplay | null = null;
  private fallbackCount: number[];

  constructor(private cfg: { seed: number; modeId: string; venue?: string; participants: Participant[] }) {
    if (cfg.participants.length < 2) throw new Error('freezeline requires at least 2 agents');
    if (cfg.participants.length > 50) throw new Error('freezeline supports at most 50 agents');
    const seed = cfg.seed >>> 0;
    this.w = new FreezeWorld(seed, cfg.participants.map((p, i) => ({ name: p.name, team: p.team | 0, cfg: toFreezeLineLoadout(p.loadout, i), strat: toFreezeLineStrategy(p.strategy) })));
    this.drng = cfg.participants.map((_, i) => mulberry32((seed * 2654435761 + (i + 1) * 0x9e3779b9 + 0x7f) >>> 0));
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

  /** every agent still in the match can plan (eliminated agents watch from the stands) */
  actingSlots(): number[] { return this.win ? this.w.agents.filter((a) => !a.out).map((a) => a.idx) : []; }

  /** world state a late joining viewer needs: the round plan, every field, round go times */
  liveExtra(): Record<string, unknown> {
    const w = this.w;
    return { plan: w.plan, fields: w.fields, goTimes: w.goTimes, round: w.round, phase: w.phase, padsUsed: [...w.padsUsed], tickSec: FL_TICK_SEC, realtime: true };
  }

  private status(a: Agent) {
    const w = this.w;
    if (a.out) return a.zapT >= 0 ? 'zapped' : 'eliminated';
    if (w.phase === FlPhase.Intro || w.phase === FlPhase.Countdown) return 'on_the_line';
    if (a.crossed) return 'crossed';
    if (w.phase !== FlPhase.Race) return 'waiting';
    return a.halted ? 'stopped' : 'moving';
  }

  observe(slot: number): Record<string, unknown> {
    const w = this.w;
    const me = w.agents[slot];
    if (!me) return { error: 'unknown slot' };
    const f = w.field, st = w.stage, t = w.t, rp = w.roundPlan;
    const vis = w.towerVisible;
    const lightName = FL_LIGHT_NAME[w.light];
    const eyeHidden = !vis && (w.light === FlLight.Charge || w.light === FlLight.Flicker || w.light === FlLight.Fake || w.light === FlLight.Green || w.light === FlLight.Red);
    const sp = Math.hypot(me.vx, me.vz);
    const brakeRate = w.brakeRate(me);
    const you = {
      slot, name: me.name, status: this.status(me), eliminated: me.out, crossed: me.crossed, cross_order: me.order || null,
      x: r2(me.x), z: r2(me.z), vx: r2(me.vx), vz: r2(me.vz), speed: r2(sp), pace_now: me.pace, stamina: r3(me.stamina), tired: me.tired,
      to_line: r2(Math.max(0, f.length - me.z)), progress: r3(Math.max(0, me.z) / f.length), rank: me.inRound && !me.out ? (me.crossed ? me.order : rankOf(w, me)) : null,
      stop_time_now: r2(sp / brakeRate), on_slick: st.slick && inSlick(f, me.x, me.z), on_pad: w.onPad(me) >= 0, frame: me.cfg.frame,
      plan: wirePlan(me.plan), plan_source: me.extPlan && t - me.planT <= FL_PLAN_TTL ? 'you' : 'fallback', plan_age: me.extPlan ? r2(t - me.planT) : null,
    };
    const signal = {
      light: eyeHidden ? 'hidden' : lightName, for_sec: r2(w.light === FlLight.Off ? 0 : t - w.lightT0),
      sound: w.light === FlLight.Cue ? 'warning_beat' : w.lastChimeT >= 0 && t - w.lastChimeT < 0.6 ? 'go_chime' : null,
      since_go_chime: w.lastChimeT >= 0 && w.phase === FlPhase.Race ? r2(t - w.lastChimeT) : null, since_warning: w.lastCueT >= 0 && w.phase === FlPhase.Race ? r2(t - w.lastCueT) : null,
      tower_visible: vis, stops_this_round: w.redId > 0 ? me.reds : 0,
    };
    const nearby = w.agents
      .filter((o) => o !== me && o.inRound && !o.out && !o.crossed && Math.abs(o.z - me.z) < 10 && Math.abs(o.x - me.x) < 8)
      .sort((a, b) => Math.hypot(a.x - me.x, a.z - me.z) - Math.hypot(b.x - me.x, b.z - me.z) || a.idx - b.idx)
      .slice(0, 10)
      .map((o) => ({ slot: o.idx, name: o.name, dx: r2(o.x - me.x), dz: r2(o.z - me.z), speed: r2(Math.hypot(o.vx, o.vz)), moving: !o.halted }));
    const roundT = w.phase === FlPhase.Race ? t - w.goT : 0;
    const round = {
      index: w.round, of: w.plan.length, stage: f.kind, label: f.label, final: rp.final, quota: rp.quota, entrants: rp.entrants, crossed: w.crossedCount,
      spots_left: Math.max(0, rp.quota - w.crossedCount), racing: w.racers().length, time_left: w.phase === FlPhase.Race ? r2(Math.max(0, st.cap - roundT)) : st.cap, time_cap: st.cap,
      starts_in: w.phase === FlPhase.Intro || w.phase === FlPhase.Countdown ? r2(Math.max(0, w.phaseStart + (w.phase === FlPhase.Intro ? 9 : 3) - t)) : 0,
      field_length: f.length, field_width: f.width,
      modifiers: { fog: st.fog, mirage: st.mirage, slick: st.slick, dust_devils: st.devils, low_gravity: st.lowGravity },
    };
    const rules = {
      grace_sec: FL_GRACE, zap_speed: FL_ZAP_SPEED, warning_sec: st.warn, eye_charge_sec: FL_CHARGE_SEC, braking_factor: st.brakeK, slick_braking_factor: 0.55,
      paces: Object.fromEntries(FL_PACES.map((p) => [p, { speed: r2(FL_PACE_DEF[p].speed * me.fd.speed), brake: r2(FL_PACE_DEF[p].brake * me.fd.brake * st.brakeK), stop_time: r2((FL_PACE_DEF[p].speed * me.fd.speed) / (FL_PACE_DEF[p].brake * me.fd.brake * st.brakeK)) }])),
    };
    const ahead = (z: number) => z > me.z - 1 && z < me.z + 30;
    const hw = f.width / 2;
    const base: Record<string, unknown> = {
      game: 'freezeline', mode: this.cfg.modeId, t: r3(t), tick_sec: FL_TICK_SEC, plan_ttl_sec: FL_PLAN_TTL, window: this.win?.index ?? null,
      phase: PHASE_NAME[w.phase], round, rounds: w.plan.map((p) => ({ index: p.round, stage: p.kind, entrants: p.entrants, quota: p.quota, final: p.final })),
      you, signal, rules, nearby,
      barriers_ahead: f.barriers.filter((b) => ahead(b.z)).map((b) => ({ z: b.z, dz: r2(b.z - me.z), gaps: b.gaps })),
      pads_free: f.pads.filter((p) => !w.padsUsed.has(p.id) && ahead(p.z)).map((p) => ({ id: p.id, x: p.x, z: p.z, dz: r2(p.z - me.z), radius: p.r })),
      slick_zones: st.slick ? f.slicks.filter((s) => s.z1 > me.z - 1 && s.z0 < me.z + 30).map((s) => ({ x0: s.x0, x1: s.x1, z0: s.z0, z1: s.z1 })) : [],
      dust_devils: st.devils ? f.devils.map((d) => { const p = devilAt(d, roundT, hw); return { id: d.id, x: r2(p.x), z: r2(p.z), vx: r2(p.vx), vz: r2(p.vz), radius: d.r }; }) : [],
    };
    base.crossed_list = w.agents.filter((a) => a.inRound && a.crossed).sort((a, b) => a.order - b.order).map((a) => ({ slot: a.idx, name: a.name, order: a.order }));
    return base;
  }

  legalActions(_slot: number): Record<string, unknown> {
    const st = this.w.stage;
    return {
      pace: [...FL_PACES], brake: [...FL_BRAKES], restart: [...FL_RESTARTS], margin: { min: 0, max: 1, meaning: 'late braking safety margin in seconds' },
      lane: { min: -1, max: 1, meaning: 'target lateral line, -1 left edge .. 1 right edge; null keeps your own line' }, pad: 'boolean', push: 'boolean',
      realtime: true, tick_sec: FL_TICK_SEC, note: 'submit a new plan whenever you like; it applies at the next tick and stays in effect until you replace it',
      example: st.lowGravity ? { pace: 'jog', brake: 'cue', restart: 'chime' } : { ...FREEZELINE_EXAMPLE_PLAN },
    };
  }

  submit(slot: number, raw: unknown): { ok: true } | { ok: false; error: string } {
    if (!this.win) return { ok: false, error: 'no decision tick is open' };
    const w = this.w;
    if (!Number.isInteger(slot) || slot < 0 || slot >= w.agents.length) return { ok: false, error: 'unknown slot' };
    if (w.agents[slot].out) return { ok: false, error: 'you are out; watch the rest of the match from the stands' };
    const v = parseFreezeLinePlan(raw);
    if (!v.ok) return v;
    this.pending.set(slot, v.plan); // latest submission in a tick wins
    return { ok: true };
  }

  closeWindow(): void {
    if (!this.win) return;
    const w = this.w;
    const actions: Record<number, unknown> = {};
    const fallback: number[] = [];
    for (const a of w.agents) {
      // builtin plan always computed (fixed rng consumption → submissions never shift other streams)
      const auto = presetPlan(w, a, this.drng[a.idx]);
      if (a.out) continue;
      const sub = this.pending.get(a.idx);
      if (sub) { w.applyPlan(a, sub); a.planT = w.t; a.extPlan = true; actions[a.idx] = wirePlan(sub); }
      else if (a.extPlan && w.t - a.planT <= FL_PLAN_TTL) actions[a.idx] = wirePlan(a.plan);
      else { w.applyPlan(a, auto); fallback.push(a.idx); this.fallbackCount[a.idx]++; actions[a.idx] = wirePlan(auto); }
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

  /** placements: final crossing order, then the final's other entrants, then each earlier round's knockouts */
  placementOrder(): number[] {
    const w = this.w;
    const order: number[] = [];
    const last = w.plan.length - 1;
    order.push(...w.agents.filter((a) => a.inRound && a.crossed && w.round === last).sort((a, b) => a.order - b.order).map((a) => a.idx));
    for (let k = last; k >= 0; k--) {
      order.push(...w.agents.filter((a) => a.out && a.outRound === k).sort((a, b) => a.outRank - b.outRank || a.idx - b.idx).map((a) => a.idx));
    }
    for (const a of w.agents) if (!order.includes(a.idx)) order.push(a.idx);
    return order;
  }

  finish(): GameReplay {
    if (this.replay) return this.replay;
    let guard = 0;
    while (!this.done && guard++ < 100000) { this.advance(); if (this.win) this.closeWindow(); }
    const w = this.w;
    const as = w.agents;
    const order = this.placementOrder();
    const placements = as.map((a) => order.indexOf(a.idx) + 1);
    const winnerTeam = w.winner >= 0 ? as[w.winner].team : null;
    const reason = w.winner >= 0 ? w.winReason || 'finish_line' : 'draw';
    const nTeams = Math.max(...as.map((a) => a.team)) + 1;
    const teamScores = Array.from({ length: nTeams }, (_, tm) => as.filter((a) => a.team === tm).reduce((s, a) => s + (as.length - placements[a.idx] + 1), 0));
    const stats = as.map((a, i) => ({
      frame: a.cfg.frame, place: placements[i], stagesCleared: a.roundsCleared, eliminatedStage: a.out ? a.outRound + 1 : -1, outBy: a.out ? (a.zapT >= 0 ? a.zapCause : a.outReason) : 'none',
      stops: a.reds, nearMisses: a.nearMisses, padSaves: a.padSaves, pushZaps: a.pushZaps, bumped: a.pushed, devilHits: a.devilHits,
      distance: r2(a.distance), sprintTime: r2(a.sprintTime), bestCross: a.bestCross, fallbackWindows: this.fallbackCount[i],
    }));
    const stateStr = [r3(w.t), reason, w.winner, ...as.map((a) => `${r3(a.x)},${r3(a.z)},${a.outRound},${a.order},${a.reds},${a.zapT}`), w.events.length, order.join(',')].join('|');
    const events = [...(w.events as GameEvent[]), ...this.extra.all].sort((a, b) => a.t - b.t);
    this.replay = {
      game: 'freezeline', rulesVersion: FREEZELINE_RULES_VERSION, modeId: this.cfg.modeId, venue: this.cfg.venue, seed: this.cfg.seed >>> 0,
      participants: this.cfg.participants.map((p, i) => ({ id: p.id, name: p.name, ownerName: p.ownerName, team: as[i].team, kind: p.kind, loadout: as[i].cfg })),
      hz: FL_REPLAY_HZ, stride: FL_FRAME_STRIDE, frames: this.frames.all, events,
      highlights: w.highlights.slice().sort((a, b) => a.t - b.t), windows: this.windows,
      result: { winnerTeam, reason, placements, teamScores, duration: r3(w.t), stats, checksum: fnv1a(stateStr) },
    };
    Object.assign(this.replay, { plan: w.plan, fields: w.fields, goTimes: w.goTimes, tickSec: FL_TICK_SEC, realtime: true });
    return this.replay;
  }
}
