/**
 * KART RIOT GameMatch. Built for REAL TIME windows (GameDef.realtimeWindows): a decision tick every KR_TICK_SEC, the
 * server never waits, a submitted plan stays in effect until replaced (or KR_PLAN_TTL passes), and every tick records
 * the plan each kart used so a replay reproduces the match exactly.
 */
import { fnv1a, mulberry32, type Rng } from '../../rng';
import { EventLog, FrameLog, isObj, r2, r3, unknownKeys } from '../common';
import type { DecisionWindow, GameEvent, GameMatch, GameReplay, Participant } from '../types';
import { krDrive } from './ai';
import { KART_VENUES, toKartLoadout, toKartStrategy } from './catalog';
import { KR_MAPS } from './maps';
import {
  KR_FRAME_STRIDE, KR_ITEM_LABEL, KR_PLAN_TTL, KR_REPLAY_HZ, KR_RULES_VERSION, KR_SIM_HZ, KR_STAGE_GOAL, KR_STAGE_LABEL, KR_TICK_SEC,
  KrFlagState, KrPhase, type KrFire, type KrPlan, type KrStrategy,
} from './types';
import { KartWorld, NEUTRAL_PLAN } from './world';

const STEPS_PER_TICK = Math.round(KR_TICK_SEC * KR_SIM_HZ);
const FRAME_EVERY = KR_SIM_HZ / KR_REPLAY_HZ;
const PHASE = ['intro', 'countdown', 'play', 'results', 'ended'];
const FLAG_STATE = ['home', 'carried', 'dropped'];
const FIRES: KrFire[] = ['auto', 'now', 'hold'];
export const KR_EXAMPLE_PLAN = { chase: 3, fire: 'auto' };

export function parseKartPlan(raw: unknown, ctx: { slots: number }): { ok: true; plan: KrPlan } | { ok: false; error: string } {
  if (!isObj(raw)) return { ok: false, error: 'action must be a JSON object (a plan) like {"goto":[10,-4],"fire":"auto"} or {"chase":3}' };
  const uk = unknownKeys(raw, ['goto', 'chase', 'throttle', 'fire']);
  if (uk) return { ok: false, error: uk };
  if (!['goto', 'chase', 'throttle', 'fire'].some((k) => k in raw)) return { ok: false, error: 'a plan needs at least one of goto, chase, throttle, fire (for example {"chase":3,"fire":"auto"})' };
  let go: [number, number] | null = null;
  if (raw.goto !== undefined && raw.goto !== null) {
    const v = raw.goto;
    if (!Array.isArray(v) || v.length !== 2 || v.some((n) => typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > 60)) return { ok: false, error: 'goto must be [x, z] with numbers in -60..60' };
    go = [r3(v[0] as number), r3(v[1] as number)];
  }
  let chase: number | null = null;
  if (raw.chase !== undefined && raw.chase !== null) {
    if (typeof raw.chase !== 'number' || !Number.isInteger(raw.chase) || raw.chase < 0 || raw.chase >= ctx.slots) return { ok: false, error: `chase must be a kart slot 0..${ctx.slots - 1} or null` };
    chase = raw.chase;
  }
  let throttle = 1;
  if (raw.throttle !== undefined) {
    if (typeof raw.throttle !== 'number' || !Number.isFinite(raw.throttle) || raw.throttle < 0 || raw.throttle > 1) return { ok: false, error: 'throttle must be a number 0..1' };
    throttle = r3(raw.throttle);
  }
  if (raw.fire !== undefined && (typeof raw.fire !== 'string' || !(FIRES as string[]).includes(raw.fire))) return { ok: false, error: `fire must be one of ${FIRES.join('|')}` };
  return { ok: true, plan: { goto: go, chase, throttle, fire: (raw.fire ?? 'auto') as KrFire } };
}

const wire = (p: KrPlan) => ({ ...(p.goto ? { goto: p.goto } : {}), ...(p.chase !== null ? { chase: p.chase } : {}), throttle: p.throttle, fire: p.fire });

export class KartMatch implements GameMatch {
  readonly hz = KR_REPLAY_HZ;
  readonly stride = KR_FRAME_STRIDE;
  readonly realtime = true;
  readonly w: KartWorld;
  private strats: KrStrategy[];
  private rngs: Rng[];
  private win: DecisionWindow | null = null;
  private winIndex = 0;
  private nextWindowStep = 0;
  private pending = new Map<number, KrPlan>();
  private windows: GameReplay['windows'] = [];
  private extra = new EventLog<GameEvent>();
  private frames = new FrameLog();
  private replay: GameReplay | null = null;
  private fallbackCount: number[];
  readonly venue: string;

  constructor(private cfg: { seed: number; modeId: string; venue?: string; participants: Participant[] }) {
    const n = cfg.participants.length;
    if (n < 2) throw new Error('kartriot requires at least 2 karts');
    if (n > 16) throw new Error('kartriot supports at most 16 karts');
    const seed = cfg.seed >>> 0;
    const ids = KART_VENUES.map((v) => v.id);
    this.venue = ids.includes(cfg.venue ?? '') ? (cfg.venue as string) : ids[seed % ids.length];
    const map = KART_VENUES.find((v) => v.id === this.venue)!.map;
    this.w = new KartWorld(seed, cfg.modeId, cfg.participants.map((p) => p.name), cfg.participants.map((p) => p.team | 0), map);
    cfg.participants.forEach((p, i) => { this.w.karts[i].external = p.kind === 'external'; });
    this.strats = cfg.participants.map((p) => toKartStrategy(p.strategy));
    this.rngs = cfg.participants.map((_, i) => mulberry32((seed * 2654435761 + (i + 1) * 0x9e3779b9 + 0x4b) >>> 0));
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
  }

  actingSlots(): number[] { return this.win ? this.w.karts.filter((k) => k.inMatch).map((k) => k.idx) : []; }

  liveExtra(): Record<string, unknown> {
    const w = this.w;
    return { stages: w.stages, goTimes: w.goTimes, stage: w.stage, tickSec: KR_TICK_SEC, realtime: true, seed: w.seed, mode: this.cfg.modeId };
  }

  observe(slot: number): Record<string, unknown> {
    const w = this.w;
    const k = w.karts[slot];
    if (!k) return { error: 'unknown slot' };
    const m = w.map, plan = w.plan, rt = Math.max(0, w.rt);
    const playing = w.phase === KrPhase.Play;
    const dist = (x: number, z: number) => r2(Math.hypot(x - k.x, z - k.z));
    const ts = w.teamStage;
    const carrying = (i: number) => (w.flags.some((f) => f.state === KrFlagState.Carried && f.carrier === i) ? 'flag' : w.type === 'crown' && w.crown.carrier === i ? 'crown' : null);
    const speed = (x: { vx: number; vz: number }) => r2(Math.hypot(x.vx, x.vz));
    const karts = w.karts.filter((o) => o !== k && o.alive).map((o) => ({
      slot: o.idx, name: o.name, team: ts ? o.team : -1, x: r2(o.x), z: r2(o.z), yaw: r3(o.yaw), speed: speed(o), hp: Math.round(Math.max(0, o.hp)),
      item: o.item, shield: o.shieldT > 0 || o.guardT > 0, wrecked: o.wrecked, carrying: carrying(o.idx), distance: dist(o.x, o.z),
      bearing: r3(Math.atan2(o.z - k.z, o.x - k.x) - k.yaw), is_enemy: w.enemy(k, o), score: r2(o.score), lives: w.type === 'final' ? o.lives : null,
    }));
    const projectiles = w.projs.filter((p) => Math.hypot(p.x - k.x, p.z - k.z) < 32 && p.owner !== slot).map((p) => ({
      kind: p.kind, x: r2(p.x), z: r2(p.z), yaw: r3(p.yaw), owner: p.owner, targeting_you: p.target === slot,
    }));
    const mines = w.mines.filter((mn) => Math.hypot(mn.x - k.x, mn.z - k.z) < 26).map((mn) => ({ x: r2(mn.x), z: r2(mn.z), armed: mn.armT <= 0, owner: mn.owner, yours: mn.owner === slot }));
    return {
      game: 'kartriot', mode: this.cfg.modeId, venue: this.venue, t: r3(w.t), window: this.win?.index ?? null, tick_sec: KR_TICK_SEC, realtime: true,
      stage: {
        index: w.stage, of: w.stages.length, type: plan.type, label: KR_STAGE_LABEL[plan.type], goal: KR_STAGE_GOAL[plan.type], map: plan.map, phase: PHASE[w.phase],
        time_left: playing ? r2(Math.max(0, plan.cap - rt)) : plan.cap, keep: plan.keep, entrants: plan.entrants, in_stage: w.inStage().length,
      },
      arena: {
        width: m.W, depth: m.D, grip: m.grip, ring_radius: plan.type === 'final' && w.ringR < 90 ? r2(w.ringR) : null,
        cover: [...m.boxes.map((b) => ({ shape: 'box', kind: b.kind, x: b.x, z: b.z, w: b.w, d: b.d, rot: r3(b.rot), h: b.h })), ...m.circles.map((c) => ({ shape: 'circle', kind: c.kind, x: c.x, z: c.z, r: c.r, h: c.h }))],
        pads: m.pads.map((p) => ({ kind: p.kind, x: p.x, z: p.z, r: p.r })),
        belts: m.belts.map((b) => ({ x: b.x, z: b.z, w: b.w, d: b.d, push: [b.px, b.pz] })),
        crates: m.crates.map((c, i) => ({ id: c.id, x: c.x, z: c.z, ready: playing && rt >= w.crateAt[i], ready_in: playing ? r2(Math.max(0, w.crateAt[i] - rt)) : 0 })),
        bases: plan.type === 'flag' ? m.bases.map((b, team) => ({ team, x: b.x, z: b.z })) : null,
        crown: plan.type === 'crown' ? { x: r2(w.crown.x), z: r2(w.crown.z), state: ['home', 'carried', 'dropped'][w.crown.state], carrier: w.crown.carrier } : null,
      },
      flags: plan.type === 'flag' ? w.flags.map((f, team) => ({ team, x: r2(f.x), z: r2(f.z), state: FLAG_STATE[f.state], carrier: f.carrier })) : null,
      team_score: plan.type === 'flag' ? [...w.teamScore] : null,
      you: {
        slot, name: k.name, team: ts ? k.team : -1, x: r2(k.x), z: r2(k.z), y: r2(k.y), yaw: r3(k.yaw), speed: speed(k), hp: Math.round(Math.max(0, k.hp)),
        item: k.item, item_name: k.item ? KR_ITEM_LABEL[k.item] : null, gatling_rounds: k.gatRounds, shield: r2(k.shieldT), boost: r2(k.boostT), spawn_guard: r2(k.guardT),
        wrecked: k.wrecked, respawn_in: k.wrecked ? r2(Math.max(0, k.wreckT)) : 0, lives: plan.type === 'final' ? k.lives : null, airborne: k.air, spinning: k.spinT > 0,
        score: r2(k.score), kills: k.kills, deaths: k.deaths, carrying: carrying(slot), alive: k.alive, in_match: k.inMatch, current_plan: wire(k.plan),
      },
      karts, projectiles, mines,
      scoreboard: w.standings().slice(0, 8).map((s) => ({ slot: s, score: r2(w.karts[s].score), kills: w.karts[s].kills, deaths: w.karts[s].deaths })),
    };
  }

  legalActions(_slot: number): Record<string, unknown> {
    return {
      goto: '[x, z] world point to drive to; the engine steers around cover (optional)',
      chase: 'slot of a kart to chase; the engine steers to its live position every step (optional, overrides goto)',
      throttle: '0..1, default 1', fire: FIRES,
      example: KR_EXAMPLE_PLAN,
    };
  }

  submit(slot: number, raw: unknown): { ok: true } | { ok: false; error: string } {
    const k = this.w.karts[slot];
    if (!k) return { ok: false, error: 'unknown slot' };
    if (!this.win) return { ok: false, error: 'no decision tick is open right now: send your plan at the next tick' };
    if (!k.inMatch) return { ok: false, error: 'you are out of the match: your plans no longer count' };
    const v = parseKartPlan(raw, { slots: this.w.karts.length });
    if (!v.ok) return v;
    this.pending.set(slot, v.plan);
    return { ok: true };
  }

  closeWindow(): void {
    if (!this.win) return;
    const w = this.w;
    const actions: Record<number, unknown> = {};
    const fallback: number[] = [];
    for (const k of w.karts) {
      const rng = this.rngs[k.idx];
      if (!k.inMatch || !k.alive) { k.plan = { ...NEUTRAL_PLAN }; continue; }
      const auto = krDrive(this.observe(k.idx) as never, this.strats[k.idx], rng); // fixed rng use: submissions never shift other streams
      const sub = this.pending.get(k.idx);
      if (sub) { k.plan = sub; k.planAt = w.t; }
      else if (k.external && w.t - k.planAt <= KR_PLAN_TTL) { /* keep the agent's last plan */ }
      else { k.plan = auto; fallback.push(k.idx); this.fallbackCount[k.idx]++; }
      actions[k.idx] = wire(k.plan);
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

  finish(): GameReplay {
    if (this.replay) return this.replay;
    let guard = 0;
    while (!this.done && guard++ < 40000) { this.advance(); if (this.win) this.closeWindow(); }
    const w = this.w;
    const order = w.finalOrder();
    const n = w.karts.length;
    const placements = new Array<number>(n);
    if (w.teamMode) {
      w.karts.forEach((k, i) => { placements[i] = w.winnerTeam === null ? 1 : k.homeTeam === w.winnerTeam ? 1 : 2; });
    } else order.forEach((s, i) => { placements[s] = i + 1; });
    w.karts.forEach((k, i) => { k.stats.place = placements[i]; });
    const stats = w.karts.map((k, i) => ({
      place: placements[i], kills: k.stats.kills, deaths: k.stats.deaths, damageDealt: r2(k.stats.damageDealt), damageTaken: r2(k.stats.damageTaken),
      shots: k.stats.shots, hits: k.stats.hits, accuracy: k.stats.shots ? r3(k.stats.hits / k.stats.shots) : 0, items: k.stats.items,
      captures: k.stats.captures, returns: k.stats.returns, crownTime: r2(k.stats.crownTime), stagesCleared: k.stats.stagesCleared, rams: k.stats.rams,
      jumps: k.stats.jumps, bestStreak: k.stats.bestStreak, eliminatedStage: k.inMatch ? -1 : k.elimStage + 1, fallbackWindows: this.fallbackCount[i],
    }));
    const teamScores = w.teamMode ? [0, 1].map((t) => w.teamScore[t]) : placements.map((p) => n - p + 1);
    const stateStr = [r3(w.t), w.ended, w.winner, w.winnerTeam, order.join(','), ...w.karts.map((k) => `${r3(k.x)},${r3(k.z)},${r3(k.hp)},${k.stats.kills},${k.stats.deaths},${k.elimStage}`), w.events.length].join('|');
    const events = [...(w.events as GameEvent[]), ...this.extra.all].sort((x, y) => x.t - y.t);
    this.replay = {
      game: 'kartriot', rulesVersion: KR_RULES_VERSION, modeId: this.cfg.modeId, venue: this.venue, seed: this.cfg.seed >>> 0,
      participants: this.cfg.participants.map((p, i) => ({ id: p.id, name: p.name, ownerName: p.ownerName, team: p.team | 0, kind: p.kind, loadout: toKartLoadout(p.loadout, i) })),
      hz: KR_REPLAY_HZ, stride: KR_FRAME_STRIDE, frames: this.frames.all, events,
      highlights: w.highlights.slice().sort((x, y) => x.t - y.t), windows: this.windows,
      result: { winnerTeam: w.teamMode ? w.winnerTeam : w.winner >= 0 ? (this.cfg.participants[w.winner].team | 0) : null, reason: w.ended ?? 'complete', placements, teamScores, duration: r3(w.t), stats, checksum: fnv1a(stateStr) },
    };
    Object.assign(this.replay, { stages: w.stages, goTimes: w.goTimes, seed: w.seed, tickSec: KR_TICK_SEC, realtime: true, mode: this.cfg.modeId });
    return this.replay;
  }
}

export { KR_MAPS };
