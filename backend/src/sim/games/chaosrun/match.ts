/**
 * KNOCKDOWN DASH (id chaosrun) GameMatch. A decision tick every CR_TICK_SEC of game time is exposed as a "window", but the game is
 * built for REAL TIME windows (GameDef.realtimeWindows): the server never waits for agents, a plan stays in effect
 * until replaced, and every tick records which plan each runner used, so a replay reproduces the run exactly.
 */
import { fnv1a, mulberry32, type Rng } from '../../rng';
import { EventLog, FrameLog, isObj, r2, r3, unknownKeys } from '../common';
import type { DecisionWindow, GameEvent, GameMatch, GameReplay, Participant } from '../types';
import { presetPlan } from './ai';
import { toChaosRunLoadout, toChaosRunStrategy } from './catalog';
import {
  beltSpeed, bridgeAt, bridgeRoll, dutyToggleIn, finalRadius, gridAt, gustAt, laserGapX, tideFlooded, laserOn, nextRing, pendulumVX, pendulumX, rotorAngle, segmentAt, sweeperAngle,
  sweeperOmega, tileStateAt,
} from './course';
import {
  CHAOSRUN_FRAME_STRIDE, CHAOSRUN_REPLAY_HZ, CHAOSRUN_RULES_VERSION, CR_ABILITIES, CR_DASH_CHARGES, CR_FINAL_CAP, CR_PACES, CR_PLAN_TTL,
  CR_RACE_CAP, CR_SHIELD_CHARGES, CR_SIM_HZ, CR_TICK_SEC, CR_TILE_CRACK_SEC, CrPhase,
  type ChaosRunPlan, type CrAbility, type CrPace,
} from './types';
import { ChaosWorld, type Runner } from './world';

const STEPS_PER_TICK = Math.round(CR_TICK_SEC * CR_SIM_HZ);
const FRAME_EVERY = CR_SIM_HZ / CHAOSRUN_REPLAY_HZ;
const PHASE_NAME = ['intro', 'countdown', 'race', 'results', 'final', 'ended'];
const deg = (rad: number) => Math.round((rad * 180) / Math.PI * 10) / 10 || 0;

export const CHAOSRUN_EXAMPLE_PLAN = { lane: 0.3, pace: 'go', ability: 'jump' };

export function parseChaosRunPlan(raw: unknown): { ok: true; plan: ChaosRunPlan } | { ok: false; error: string } {
  if (!isObj(raw)) return { ok: false, error: 'action must be a JSON object (a plan) like {"lane":0.3,"pace":"go","ability":"jump"}' };
  const uk = unknownKeys(raw, ['lane', 'pace', 'ability', 'wait_at', 'depth']);
  if (uk) return { ok: false, error: uk };
  if (typeof raw.pace !== 'string' || !(CR_PACES as string[]).includes(raw.pace)) return { ok: false, error: `pace is required: one of ${CR_PACES.join('|')}` };
  const num = (k: string, lo: number, hi: number): number | string | undefined => {
    const v = raw[k];
    if (v === undefined || v === null) return undefined;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) return `${k} must be a number in ${lo}..${hi}`;
    return v;
  };
  const lane = num('lane', -1, 1);
  if (typeof lane === 'string') return { ok: false, error: lane };
  const depth = num('depth', -1, 1);
  if (typeof depth === 'string') return { ok: false, error: depth };
  const waitAt = num('wait_at', -10, 1000);
  if (typeof waitAt === 'string') return { ok: false, error: waitAt + ' (course metres; null clears it)' };
  if (raw.ability !== undefined && (typeof raw.ability !== 'string' || !(CR_ABILITIES as string[]).includes(raw.ability))) return { ok: false, error: `ability must be one of ${CR_ABILITIES.join('|')}` };
  return { ok: true, plan: { lane: r3(lane ?? 0), pace: raw.pace as CrPace, ability: (raw.ability ?? 'none') as CrAbility, waitAt: waitAt === undefined ? null : r2(waitAt), depth: r3(depth ?? 0) } };
}

/** plan as recorded / shown (wire format) */
const wirePlan = (p: ChaosRunPlan) => ({ lane: p.lane, pace: p.pace, ability: p.ability, ...(p.waitAt !== null ? { wait_at: p.waitAt } : {}), ...(p.depth ? { depth: p.depth } : {}) });

export class ChaosRunMatch implements GameMatch {
  readonly hz = CHAOSRUN_REPLAY_HZ;
  readonly stride = CHAOSRUN_FRAME_STRIDE;
  /** server hint: this engine is meant for non pausing real time windows */
  readonly realtime = true;
  readonly w: ChaosWorld;
  private drng: Rng[];
  private win: DecisionWindow | null = null;
  private winIndex = 0;
  private nextWindowStep = 0;
  private pending = new Map<number, ChaosRunPlan>();
  private windows: GameReplay['windows'] = [];
  private extra = new EventLog<GameEvent>();
  private frames = new FrameLog();
  private replay: GameReplay | null = null;
  private fallbackCount: number[];

  constructor(private cfg: { seed: number; modeId: string; venue?: string; participants: Participant[] }) {
    if (cfg.participants.length < 2) throw new Error('chaosrun requires at least 2 runners');
    if (cfg.participants.length > 16) throw new Error('chaosrun supports at most 16 runners');
    const seed = cfg.seed >>> 0;
    this.w = new ChaosWorld(seed, cfg.participants.map((p, i) => ({ name: p.name, team: p.team | 0, cfg: toChaosRunLoadout(p.loadout, i), strat: toChaosRunStrategy(p.strategy) })));
    this.drng = cfg.participants.map((_, i) => mulberry32((seed * 2654435761 + (i + 1) * 0x9e3779b9 + 0x3c) >>> 0));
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

  /** every runner still in the match can plan (eliminated runners spectate) */
  actingSlots(): number[] { return this.win ? this.w.runners.filter((r) => !r.out).map((r) => r.idx) : []; }

  /** world state a late joining viewer needs: all courses, round go times, live tile state */
  liveExtra(): Record<string, unknown> {
    const w = this.w;
    return {
      plan: w.plan, courses: w.courses, goTimes: w.goTimes, round: w.round, phase: w.phase,
      tiles: [...w.cracks.entries()].map(([k, t]) => [Math.floor(k / 1000), k % 1000, t]),
      tickSec: CR_TICK_SEC, realtime: true,
    };
  }

  private status(r: Runner) {
    const w = this.w;
    if (r.out) return 'eliminated';
    if (w.phase === CrPhase.Intro || w.phase === CrPhase.Countdown) return 'on_the_grid';
    if (w.phase === CrPhase.Results || w.phase === CrPhase.Ended) return r.qualified || !r.out ? 'qualified' : 'eliminated';
    if (r.qualified && !w.isFinal) return 'qualified';
    if (r.respawnT > 0) return 'respawning';
    return w.isFinal ? 'surviving' : 'racing';
  }

  observe(slot: number): Record<string, unknown> {
    const w = this.w;
    const me = w.runners[slot];
    if (!me) return { error: 'unknown slot' };
    const c = w.course;
    const t = w.t;
    const rp = w.roundPlan;
    const racers = w.runners.filter((r) => r.inRound && !r.out && !r.qualified);
    const rank = me.inRound && !me.out ? (me.qualified ? me.order : w.qualifiedCount + 1 + racers.filter((o) => o !== me && o.bestZ > me.bestZ).length) : null;
    const seg = segmentAt(c, me.z);
    const you = {
      slot, name: me.name, status: this.status(me), eliminated: me.out, qualified: me.qualified && !w.isFinal, qualify_order: me.order || null,
      x: r2(me.x), y: r2(me.y), z: r2(me.z), vx: r2(me.vx), vz: r2(me.vz), speed: r2(Math.hypot(me.vx, me.vz)), grounded: me.grounded,
      progress: c.length ? r3(Math.max(0, me.z) / c.length) : null, to_finish: c.length ? r2(Math.max(0, c.length - me.z)) : null, rank,
      stamina: r3(me.stamina), stunned: me.stun > 0, respawn_in: me.respawnT > 0 ? r2(me.respawnT) : 0,
      abilities: {
        jump: { cooldown: r2(me.jumpCd) }, dash: { charges: me.dashCharges, cooldown: r2(me.dashCd), max: CR_DASH_CHARGES },
        shield: { charges: me.shieldCharges, active_for: r2(me.shieldT), max: CR_SHIELD_CHARGES },
      },
      frame: me.cfg.frame,
      plan: wirePlan(me.plan), plan_source: me.extPlan && t - me.planT <= CR_PLAN_TTL ? 'you' : 'fallback', plan_age: me.extPlan ? r2(t - me.planT) : null,
      on: seg ? { kind: seg.kind, half_width: seg.hw, rails: seg.rail } : null,
    };
    const nearby = w.runners
      .filter((o) => o !== me && o.inRound && !o.out && Math.hypot(o.x - me.x, o.z - me.z) < 14)
      .sort((a, b) => Math.hypot(a.x - me.x, a.z - me.z) - Math.hypot(b.x - me.x, b.z - me.z) || a.idx - b.idx)
      .slice(0, 8)
      .map((o) => ({ slot: o.idx, name: o.name, x: r2(o.x), z: r2(o.z), dx: r2(o.x - me.x), dz: r2(o.z - me.z), speed: r2(Math.hypot(o.vx, o.vz)), qualified: o.qualified && !w.isFinal, dashing: o.dashT > 0, shield: o.shieldT > 0 }));
    const round = {
      index: w.round, of: w.plan.length, level: c.level ?? w.round + 1, type: c.type, label: c.label, quota: rp.quota, entrants: rp.entrants, qualified: w.qualifiedCount,
      spots_left: Math.max(0, rp.quota - w.qualifiedCount), racing: racers.length, time_in_round: w.phase >= CrPhase.Race ? r2(t - w.goT) : 0,
      starts_in: w.phase === CrPhase.Intro || w.phase === CrPhase.Countdown ? r2(Math.max(0, (w.phaseStart + (w.phase === CrPhase.Intro ? 8 : 3)) - t)) : 0,
      time_cap: c.final ? CR_FINAL_CAP : CR_RACE_CAP, course_length: c.length || null,
    };
    const base: Record<string, unknown> = {
      game: 'chaosrun', mode: this.cfg.modeId, t: r3(t), tick_sec: CR_TICK_SEC, plan_ttl_sec: CR_PLAN_TTL, window: this.win?.index ?? null,
      phase: PHASE_NAME[w.phase], round, rounds: w.plan.map((p) => ({ index: p.round, type: p.type, entrants: p.entrants, quota: p.quota })), you, nearby,
    };
    if (c.final) {
      const f = c.final;
      const nr = nextRing(f, w.goT, t);
      const sweepers = [0, 1].map((k) => { const a = sweeperAngle(f, w.goT, t, k); return a === null ? null : { arm: k, angle_rad: r3(a), omega_rad_s: r3(sweeperOmega(f, w.goT, t, k)), length: r2(finalRadius(f, w.goT, t)), bar_height: 0.55 }; }).filter(Boolean);
      base.final = {
        radius_now: r2(w.phase === CrPhase.Final ? finalRadius(f, w.goT, t) : f.r0), next_ring: nr ? { drops_in: r2(Math.max(0, w.goT + nr.at - t)), radius_after: nr.rIn } : null,
        sweepers, sweeper_formula: 'arm at angle a points along (sin a, cos a) in (x, z); jump it (ability jump) or shield it',
        second_sweeper_in: r2(Math.max(0, w.goT + f.sweeper2At - t)),
        survivors: w.runners.filter((r) => r.inRound && !r.out).map((r) => ({ slot: r.idx, name: r.name, x: r2(r.x), z: r2(r.z), dist_from_centre: r2(Math.hypot(r.x, r.z)), dash_charges: r.dashCharges, shield: r.shieldT > 0 })),
      };
    } else {
      const z0 = me.z - 2, z1 = me.z + 40;
      const inR = (za: number, zb: number) => zb >= z0 && za <= z1;
      base.course_ahead = c.segments.filter((s) => inR(s.z0, s.z1)).map((s) => ({ kind: s.kind, z0: s.z0, z1: s.z1, half_width: s.hw, rails: s.rail }));
      const hz: Record<string, unknown>[] = [];
      for (const p of c.pendulums) if (inR(p.z, p.z)) hz.push({ type: 'swing_hammer', id: p.id, z: p.z, dz: r2(p.z - me.z), x_now: r2(pendulumX(p, t)), vx_now: r2(pendulumVX(p, t)), amplitude: p.amp, period: r3((2 * Math.PI) / p.omega), phase_rad: p.phase, head_half_width: p.hx, head_half_depth: p.hz, jumpable: false });
      for (const ro of c.rotors) if (inR(ro.z - ro.r, ro.z + ro.r)) hz.push({ type: 'spin_hammer', id: ro.id, x: ro.x, z: ro.z, dz: r2(ro.z - me.z), reach: ro.r, angle_now_rad: r3(((rotorAngle(ro, t) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)), omega_rad_s: ro.omega, bar_height: 0.55, jumpable: true });
      for (const l of c.lasers) if (inR(l.z, l.z)) hz.push({
        type: 'laser_gate', id: l.id, mode: l.mode, z: l.z, dz: r2(l.z - me.z), on_now: laserOn(l, t), jumpable: l.mode === 'low',
        ...(l.mode === 'gap' ? { gap_center_now: r2(laserGapX(l, t)), gap_width: l.gap, amplitude: l.amp, period: r3((2 * Math.PI) / l.omega), phase_rad: l.phase } : {}),
        ...(l.mode === 'pulse' ? { period: l.period, duty: l.duty, phase: l.phase, next_toggle_in: r2(nextToggle(l.period, l.duty, l.phase, t)) } : {}),
      });
      for (const b of c.bridges) if (inR(b.z0, b.z1)) hz.push({ type: 'rolling_bridge', id: b.id, z0: b.z0, z1: b.z1, dz: r2(b.z0 - me.z), half_width: b.hw, roll_now_deg: deg(bridgeRoll(b, t)), roll_amplitude_deg: deg(b.amp), period: r3((2 * Math.PI) / b.omega), phase_rad: b.phase, level_in: r2(levelIn(b, t)) });
      for (const b of c.belts ?? []) if (inR(b.z0, b.z1)) hz.push({ type: 'conveyor_belt', id: b.id, z0: b.z0, z1: b.z1, x0: b.x0, x1: b.x1, dz: r2(b.z0 - me.z), speed_now: r2(beltSpeed(b, t)), max_speed: b.speed, period: r3((2 * Math.PI) / b.omega), phase_rad: b.phase, jumpable: false });
      for (const f of c.fans ?? []) if (inR(f.z0, f.z1)) hz.push({ type: 'wind_gust', id: f.id, z0: f.z0, z1: f.z1, dz: r2(f.z0 - me.z), direction: f.dir, force: f.force, gust_now: r3(gustAt(f, t)), on_now: gustAt(f, t) > 0, period: f.period, duty: f.duty, phase: f.phase, next_toggle_in: r2(dutyToggleIn(f.period, f.duty, f.phase, t)), jumpable: false });
      for (const b of c.tides ?? []) if (inR(b.z0, b.z1)) hz.push({ type: 'tide_basin', id: b.id, z0: b.z0, z1: b.z1, dz: r2(b.z0 - me.z), half_width: b.hw, flooded_now: tideFlooded(b, t), period: b.period, duty: b.duty, phase: b.phase, next_toggle_in: r2(dutyToggleIn(b.period, b.duty, b.phase, t)), jumpable: false });
      base.hazards = hz.sort((a, b) => (a.dz as number) - (b.dz as number));
      const grids = c.grids.filter((g) => inR(g.z0, g.z0 + g.rows * g.size)).map((g) => {
        const gone: number[][] = [], cracking: number[][] = [];
        for (let i = 0; i < g.rows * g.cols; i++) {
          const st = tileStateAt(w.cracks.get(g.id * 1000 + i), t, CR_TILE_CRACK_SEC);
          if (st === 'gone') gone.push([i % g.cols, Math.floor(i / g.cols)]);
          else if (st === 'cracking') cracking.push([i % g.cols, Math.floor(i / g.cols), r2(w.cracks.get(g.id * 1000 + i)! + CR_TILE_CRACK_SEC - t)]);
        }
        return { id: g.id, x0: g.x0, z0: g.z0, cols: g.cols, rows: g.rows, tile_size: g.size, gone, cracking };
      });
      if (grids.length) base.falling_floor = grids;
      base.formulas = {
        swing_hammer: 'head centre x(t) = amplitude * sin(2*pi*t/period + phase_rad); t is the game time (field t)',
        laser_gap: 'gap centre x(t) = amplitude * sin(2*pi*t/period + phase_rad)',
        laser_pulse: 'on while frac(t/period + phase) < duty',
        rolling_bridge: 'roll(t) = roll_amplitude * sin(2*pi*t/period + phase_rad); runners slide toward the low side, fall off beyond half_width',
        spin_hammer: 'arm angle a(t) = angle_now + omega*(t - now); arm points along (sin a, cos a) from (x, z)',
        conveyor_belt: 'belt speed along +z v(t) = max_speed * clamp(2.5 * sin(2*pi*t/period + phase_rad), -1, 1); it carries you while you stand on x0..x1, z0..z1',
        wind_gust: 'gust on while frac(t/period + phase) < duty (0.35 s ramps); it pushes toward direction (+1 = +x) and cuts your lateral grip; a shield anchors you',
        tide_basin: 'flooded (no floor: you are swept under and respawn) while frac(t/period + phase) < duty',
      };
    }
    base.qualified = w.runners.filter((r) => r.qualified && r.inRound && !w.isFinal).sort((a, b) => a.order - b.order).map((r) => ({ slot: r.idx, name: r.name, order: r.order }));
    return base;
  }

  legalActions(slot: number): Record<string, unknown> {
    const me = this.w.runners[slot];
    const fin = this.w.isFinal;
    const abil = ['none', 'jump', ...(me && me.dashCharges > 0 ? ['dash'] : []), ...(me && me.shieldCharges > 0 ? ['shield'] : [])];
    return {
      lane: { min: -1, max: 1, meaning: fin ? 'target x across the arena (fraction of the safe radius)' : 'target lateral position, -1 left edge .. 1 right edge' },
      pace: [...CR_PACES], ability: abil, wait_at: fin ? null : { min: -10, max: this.w.course.length, meaning: 'optional hold point in course metres; null clears' },
      depth: fin ? { min: -1, max: 1, meaning: 'target z across the arena' } : null,
      realtime: true, tick_sec: CR_TICK_SEC, note: 'submit a new plan whenever you like; it applies at the next tick and stays in effect until you replace it',
      example: fin ? { lane: 0, depth: 0, pace: 'careful', ability: 'jump' } : { ...CHAOSRUN_EXAMPLE_PLAN },
    };
  }

  submit(slot: number, raw: unknown): { ok: true } | { ok: false; error: string } {
    if (!this.win) return { ok: false, error: 'no decision tick is open' };
    const w = this.w;
    if (!Number.isInteger(slot) || slot < 0 || slot >= w.runners.length) return { ok: false, error: 'unknown slot' };
    if (w.runners[slot].out) return { ok: false, error: 'you are eliminated; watch the rest of the run' };
    const v = parseChaosRunPlan(raw);
    if (!v.ok) return v;
    this.pending.set(slot, v.plan); // latest submission in a tick wins
    return { ok: true };
  }

  closeWindow(): void {
    if (!this.win) return;
    const w = this.w;
    const actions: Record<number, unknown> = {};
    const fallback: number[] = [];
    for (const r of w.runners) {
      // builtin plan always computed (fixed rng consumption → submissions never shift other streams)
      const auto = presetPlan(w, r, this.drng[r.idx]);
      if (r.out) continue;
      const sub = this.pending.get(r.idx);
      if (sub) { r.plan = sub; r.planT = w.t; r.extPlan = true; actions[r.idx] = wirePlan(sub); }
      else if (r.extPlan && w.t - r.planT <= CR_PLAN_TTL) actions[r.idx] = wirePlan(r.plan); // plan persists
      else { r.plan = auto; fallback.push(r.idx); this.fallbackCount[r.idx]++; actions[r.idx] = wirePlan(auto); }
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

  /** placements: final order, then each earlier round's knockouts by progress */
  placementOrder(): number[] {
    const w = this.w;
    const order: number[] = [];
    if (w.winner >= 0) order.push(w.winner);
    const lastRound = w.plan.length - 1;
    order.push(...w.finalOut.slice().reverse().filter((s) => s !== w.winner));
    for (let k = lastRound - 1; k >= 0; k--) {
      order.push(...w.runners.filter((r) => r.out && r.outRound === k).sort((a, b) => a.outRank - b.outRank || a.idx - b.idx).map((r) => r.idx));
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
    const winnerTeam = w.winner >= 0 ? rs[w.winner].team : null;
    const reason = w.winner >= 0 ? (w.events.find((e) => e.type === 'winner')?.reason as string) ?? 'last_robot_standing' : 'draw';
    const nTeams = Math.max(...rs.map((r) => r.team)) + 1;
    const teamScores = Array.from({ length: nTeams }, (_, tm) => rs.filter((r) => r.team === tm).reduce((a, r) => a + (rs.length - placements[r.idx] + 1), 0));
    const stats = rs.map((r, i) => ({
      frame: r.cfg.frame, place: placements[i], roundsQualified: r.roundsQualified, eliminatedRound: r.out ? r.outRound + 1 : -1,
      falls: r.falls, hits: r.hits, zaps: r.zaps, jumps: r.jumps, dashes: r.dashes, shields: r.shields, blocks: r.blocks, shoves: r.shoves,
      pushOffs: r.pushOffs, bumps: r.bumps, distance: r2(r.distance), sprintTime: r2(r.sprintTime), waitTime: r2(r.waitTime),
      finalSurvived: r.finalSurvived, fallbackWindows: this.fallbackCount[i],
    }));
    const stateStr = [r3(w.t), reason, w.winner, ...rs.map((r) => `${r3(r.x)},${r3(r.z)},${r.outRound},${r.order},${r.falls},${r.hits}`), w.events.length, order.join(',')].join('|');
    const events = [...(w.events as GameEvent[]), ...this.extra.all].sort((a, b) => a.t - b.t);
    this.replay = {
      game: 'chaosrun', rulesVersion: CHAOSRUN_RULES_VERSION, modeId: this.cfg.modeId, venue: this.cfg.venue, seed: this.cfg.seed >>> 0,
      participants: this.cfg.participants.map((p, i) => ({ id: p.id, name: p.name, ownerName: p.ownerName, team: rs[i].team, kind: p.kind, loadout: rs[i].cfg })),
      hz: CHAOSRUN_REPLAY_HZ, stride: CHAOSRUN_FRAME_STRIDE, frames: this.frames.all, events,
      highlights: w.highlights.slice().sort((a, b) => a.t - b.t), windows: this.windows,
      result: { winnerTeam, reason, placements, teamScores, duration: r3(w.t), stats, checksum: fnv1a(stateStr) },
    };
    Object.assign(this.replay, { plan: w.plan, courses: w.courses, goTimes: w.goTimes, tickSec: CR_TICK_SEC, realtime: true });
    return this.replay;
  }
}

function nextToggle(period: number, duty: number, phase: number, t: number) {
  const f = t / period + phase;
  const fr = f - Math.floor(f);
  return (fr < duty ? duty - fr : 1 - fr) * period;
}
function levelIn(b: { amp: number; omega: number; phase: number }, t: number) {
  for (let k = 0; k < 120; k++) { const tt = t + k * 0.05; if (Math.abs(b.amp * Math.sin(b.omega * tt + b.phase)) < 0.1) return tt - t; }
  return 6;
}
void gridAt; void bridgeAt;
