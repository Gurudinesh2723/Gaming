/**
 * SURVIVAL CROWN GameMatch. Built for REAL TIME windows (GameDef.realtimeWindows): a decision tick every SC_TICK_SEC,
 * the server never waits, a submitted plan stays in effect until replaced (or SC_PLAN_TTL passes), and every tick
 * records the plan each agent used so a replay reproduces the match exactly.
 */
import { fnv1a, mulberry32, type Rng } from '../../rng';
import { EventLog, FrameLog, isObj, r2, r3, unknownKeys } from '../common';
import type { DecisionWindow, GameEvent, GameMatch, GameReplay, Participant } from '../types';
import { scZoneAt } from './arena';
import { scDrive } from './ai';
import { toSurvivalLoadout, toSurvivalStrategy } from './catalog';
import {
  SC_BOLT_RANGE, SC_CAP, SC_DASH_COOLDOWN, SC_DROP_SEC, SC_GEAR_UP_SEC, SC_FRAME_STRIDE, SC_PLAN_TTL, SC_REPLAY_HZ, SC_ROUND_GOAL, SC_ROUND_LABEL,
  SC_RULES_VERSION, SC_SIGHT, SC_SIM_HZ, SC_TICK_SEC, SC_WEAPONS, ScPhase, ScState, type ScPlan, type ScStrategy, type ScUse,
} from './types';
import { NEUTRAL_PLAN, SurvivalWorld } from './world';

const STEPS_PER_TICK = Math.round(SC_TICK_SEC * SC_SIM_HZ);
const FRAME_EVERY = SC_SIM_HZ / SC_REPLAY_HZ;
const PHASE = ['intro', 'countdown', 'play', 'results', 'ended'];
const USES: ScUse[] = ['none', 'dash', 'medkit'];
export const SC_EXAMPLE_PLAN = { goto: [4, -6], aim: 3, fire: true, use: 'none' };

export function parseSurvivalPlan(raw: unknown, ctx: { slots: number }): { ok: true; plan: ScPlan } | { ok: false; error: string } {
  if (!isObj(raw)) return { ok: false, error: 'action must be a JSON object (a plan) like {"goto":[4,-6],"aim":3,"fire":true,"use":"none"}' };
  const uk = unknownKeys(raw, ['move', 'goto', 'aim', 'fire', 'use', 'land']);
  if (uk) return { ok: false, error: uk };
  if (!['move', 'goto', 'aim', 'fire', 'use', 'land'].some((k) => k in raw)) return { ok: false, error: 'a plan needs at least one of move, goto, aim, fire, use, land (for example {"goto":[4,-6],"aim":3,"fire":true})' };
  const pair = (k: string, lim: number): [number, number] | null | string => {
    const v = raw[k];
    if (v === undefined || v === null) return null;
    if (!Array.isArray(v) || v.length !== 2 || v.some((n) => typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > lim)) return `${k} must be [x, z] with numbers in -${lim}..${lim}`;
    return [r3(v[0] as number), r3(v[1] as number)];
  };
  const move = pair('move', 1), go = pair('goto', 60), land = pair('land', 60);
  for (const p of [move, go, land]) if (typeof p === 'string') return { ok: false, error: p };
  let aim: number | null = null;
  if (raw.aim !== undefined && raw.aim !== null) {
    if (typeof raw.aim !== 'number' || !Number.isInteger(raw.aim) || raw.aim < 0 || raw.aim >= ctx.slots) return { ok: false, error: `aim must be an agent slot 0..${ctx.slots - 1} or null` };
    aim = raw.aim;
  }
  if (raw.fire !== undefined && typeof raw.fire !== 'boolean') return { ok: false, error: 'fire must be a boolean' };
  if (raw.use !== undefined && (typeof raw.use !== 'string' || !(USES as string[]).includes(raw.use))) return { ok: false, error: `use must be one of ${USES.join('|')}` };
  return { ok: true, plan: { move: move as [number, number] | null, goto: go as [number, number] | null, aim, fire: raw.fire === true, use: (raw.use ?? 'none') as ScUse, land: land as [number, number] | null } };
}

const wire = (p: ScPlan) => ({ ...(p.move ? { move: p.move } : {}), ...(p.goto ? { goto: p.goto } : {}), aim: p.aim, fire: p.fire, use: p.use, ...(p.land ? { land: p.land } : {}) });

export class SurvivalMatch implements GameMatch {
  readonly hz = SC_REPLAY_HZ;
  readonly stride = SC_FRAME_STRIDE;
  readonly realtime = true;
  readonly w: SurvivalWorld;
  private strats: ScStrategy[];
  private rngs: Rng[];
  private win: DecisionWindow | null = null;
  private winIndex = 0;
  private nextWindowStep = 0;
  private pending = new Map<number, ScPlan>();
  private windows: GameReplay['windows'] = [];
  private extra = new EventLog<GameEvent>();
  private frames = new FrameLog();
  private replay: GameReplay | null = null;
  private fallbackCount: number[];
  private venue: string;

  constructor(private cfg: { seed: number; modeId: string; venue?: string; participants: Participant[] }) {
    if (cfg.participants.length < 2) throw new Error('survivalcrown requires at least 2 agents');
    if (cfg.participants.length > 16) throw new Error('survivalcrown supports at most 16 agents');
    const seed = cfg.seed >>> 0;
    this.w = new SurvivalWorld(seed, cfg.participants.map((p) => p.name));
    cfg.participants.forEach((p, i) => { this.w.agents[i].external = p.kind === 'external'; });
    this.strats = cfg.participants.map((p) => (p.kind === 'external' ? { preset: 'balanced', skill: 0.7 } : toSurvivalStrategy(p.strategy)));
    this.rngs = cfg.participants.map((_, i) => mulberry32((seed * 2654435761 + (i + 1) * 0x9e3779b9 + 0x51) >>> 0));
    this.fallbackCount = cfg.participants.map(() => 0);
    const VENUES = ['citadel-dusk', 'ember-colosseum', 'storm-bastion'];
    this.venue = VENUES.includes(cfg.venue ?? '') ? (cfg.venue as string) : VENUES[seed % VENUES.length];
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

  actingSlots(): number[] { return this.win ? this.w.agents.filter((a) => a.inMatch).map((a) => a.idx) : []; }

  liveExtra(): Record<string, unknown> {
    const w = this.w;
    return { plan: w.plan, goTimes: w.goTimes, round: w.round, taken: [...w.taken], tickSec: SC_TICK_SEC, realtime: true, seed: w.seed };
  }

  observe(slot: number): Record<string, unknown> {
    const w = this.w;
    const a = w.agents[slot];
    if (!a) return { error: 'unknown slot' };
    const ar = w.arena, rt = Math.max(0, w.rt);
    const zone = scZoneAt(ar, rt);
    let next: { radius: number; next_in: number } | null = null;
    if (ar.zone) for (const k of ar.zone) if (k.t > rt && k.r < (zone?.r ?? 1e9) - 0.01) { next = { radius: r2(k.r), next_in: r2(k.t - rt) }; break; }
    const dist = (x: number, z: number) => r2(Math.hypot(x - a.x, z - a.z));
    const enemies = w.agents.filter((b) => b !== a && (a.alive ? w.sees(a, b) : b.alive)).map((b) => ({
      slot: b.idx, name: b.name, x: r2(b.x), z: r2(b.z), distance: dist(b.x, b.z), hp: Math.round(b.hp), shield: Math.round(b.shield), weapon: b.weapon, armor: b.armor,
      firing: b.fireT > 0, is_your_target: a.target === b.idx,
    }));
    const near = (x: number, z: number, r: number) => Math.hypot(x - a.x, z - a.z) < r;
    const playing = w.phase === ScPhase.Play;
    const pickups = ar.pickups.filter((p) => !w.taken.has(p.id) && (playing ? rt >= p.at : p.at === 0) && near(p.x, p.z, SC_SIGHT)).map((p) => ({ id: p.id, kind: p.kind, x: r2(p.x), z: r2(p.z), distance: dist(p.x, p.z) }));
    const meteors = playing && ar.type === 'drop' ? ar.meteors.filter((m) => rt >= m.warn && rt < m.impact).map((m) => ({ x: r2(m.x), z: r2(m.z), r: m.r, impact_in: r2(m.impact - rt) })) : [];
    const cover = [...ar.circles.filter((c) => near(c.x, c.z, 24)).map((c) => ({ kind: c.kind, x: r2(c.x), z: r2(c.z), r: r2(c.r) })),
      ...ar.boxes.filter((b) => near(b.x, b.z, 24)).map((b) => ({ kind: b.kind, x: r2(b.x), z: r2(b.z), w: b.w, d: b.d, rot: r3(b.rot) }))];
    const incoming = w.bolts.filter((b) => b.owner !== slot && near(b.x, b.z, 14)).map((b) => ({ x: r2(b.x), z: r2(b.z), dx: r3(b.dx), dz: r3(b.dz) }));
    const cap = SC_CAP[ar.type];
    const wpn = SC_WEAPONS[Math.max(0, a.weapon - 1)];
    return {
      game: 'survivalcrown', mode: this.cfg.modeId, venue: this.venue, t: r3(w.t), window: this.win?.index ?? null, tick_sec: SC_TICK_SEC, realtime: true,
      round: {
        index: w.round, of: 4, type: ar.type, label: SC_ROUND_LABEL[ar.type], goal: SC_ROUND_GOAL[ar.type], phase: PHASE[w.phase],
        time_left: playing ? r2(Math.max(0, cap - rt)) : cap, keep: w.rplan.keep, alive: w.aliveList().length, entrants: w.rplan.entrants,
        firing_allowed_in: ar.type === 'drop' ? (playing ? r2(Math.max(0, SC_DROP_SEC + SC_GEAR_UP_SEC - rt)) : SC_DROP_SEC + SC_GEAR_UP_SEC) : 0,
      },
      arena: {
        radius: ar.R, zone: zone ? { radius: r2(zone.r), damage_per_sec: r2(zone.dmg), ...(next ? { next_radius: next.radius, next_in: next.next_in } : {}) } : null,
        crown: ar.crown ? { x: ar.crown.x, z: ar.crown.z, r: ar.crown.r } : null,
      },
      you: {
        slot, name: a.name, x: r2(a.x), z: r2(a.z), y: r2(a.y), yaw: r3(a.yaw), hp: Math.round(a.hp), shield: Math.round(a.shield),
        weapon: a.weapon, weapon_name: wpn.label, damage_per_bolt: wpn.dmg, armor: a.armor, medkits: a.medkits,
        dash_ready: a.dashCd <= 0, dash_cooldown: r2(a.dashCd), healing: a.healT > 0, hit_recently: a.hitT > 0, score: r2(a.score), crown_meter: r3(Math.min(1, a.crown)),
        target: a.target, state: ScState[a.state].toLowerCase(), in_match: a.inMatch, alive: a.alive, bolt_range: SC_BOLT_RANGE, sight: SC_SIGHT, dash_cooldown_total: SC_DASH_COOLDOWN,
        ...(ar.type === 'drop' && !playing ? { drop_lane: [r2(a.dropX), r2(a.dropZ)], land_limit: 14 } : {}),
        current_plan: wire(a.plan),
      },
      enemies, pickups, meteors, cover, incoming,
      uplinks: ar.beacons.map((b, k) => ({ id: b.id, x: r2(b.x), z: r2(b.z), r: b.r, holder: w.beaconOwner[k] ?? -1 })),
      scoreboard: w.aliveList().map((b) => ({ slot: b.idx, score: r2(b.score), crown_meter: r3(Math.min(1, b.crown)) })).sort((p, q) => q.score - p.score || q.crown_meter - p.crown_meter).slice(0, 8),
    };
  }

  legalActions(slot: number): Record<string, unknown> {
    const a = this.w.agents[slot];
    return {
      move: '[dx, dz] world direction, -1..1 each (optional)', goto: '[x, z] world point to walk to, steering around cover (optional, overrides move)',
      aim: 'slot of a visible enemy or null', fire: [true, false], use: a && a.medkits > 0 ? USES : ['none', 'dash'],
      land: this.w.type === 'drop' ? '[x, z] landing point within 14 m of your drop lane, only before the pods fall' : 'not used this round',
      example: SC_EXAMPLE_PLAN,
    };
  }

  submit(slot: number, raw: unknown): { ok: true } | { ok: false; error: string } {
    const a = this.w.agents[slot];
    if (!a) return { ok: false, error: 'unknown slot' };
    if (!this.win) return { ok: false, error: 'no decision tick is open right now: send your plan at the next tick' };
    if (!a.inMatch) return { ok: false, error: 'you are eliminated: your plans no longer count' };
    const v = parseSurvivalPlan(raw, { slots: this.w.agents.length });
    if (!v.ok) return v;
    this.pending.set(slot, v.plan);
    return { ok: true };
  }

  closeWindow(): void {
    if (!this.win) return;
    const w = this.w;
    const actions: Record<number, unknown> = {};
    const fallback: number[] = [];
    for (const a of w.agents) {
      const rng = this.rngs[a.idx];
      if (!a.inMatch) { a.plan = { ...NEUTRAL_PLAN }; continue; }
      const auto = scDrive(this.observe(a.idx) as never, this.strats[a.idx], rng); // fixed rng use: submissions never shift other streams
      const sub = this.pending.get(a.idx);
      if (sub) { a.plan = sub; a.planAt = w.t; }
      else if (a.external && w.t - a.planAt <= SC_PLAN_TTL) { /* keep the agent's last plan */ }
      else { a.plan = auto; fallback.push(a.idx); this.fallbackCount[a.idx]++; }
      actions[a.idx] = wire(a.plan);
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
    while (!this.done && guard++ < 20000) { this.advance(); if (this.win) this.closeWindow(); }
    const w = this.w;
    const order = w.finalOrder();
    const n = w.agents.length;
    const placements = new Array<number>(n);
    order.forEach((s, i) => { placements[s] = i + 1; w.agents[s].stats.place = i + 1; });
    const stats = w.agents.map((a, i) => ({
      place: placements[i], roundsSurvived: a.stats.roundsSurvived, kills: a.stats.kills, damageDealt: r2(a.stats.damageDealt), damageTaken: r2(a.stats.damageTaken),
      shots: a.stats.shots, hits: a.stats.hits, accuracy: a.stats.shots ? r3(a.stats.hits / a.stats.shots) : 0, pickups: a.stats.pickups, contracts: a.stats.contracts,
      uplinkPoints: r2(a.stats.uplinkPoints), crownTime: r2(a.stats.crownTime), meteorHits: a.stats.meteorHits, stormDamage: r2(a.stats.stormDamage),
      dashes: a.stats.dashes, heals: a.stats.heals, eliminatedRound: a.inMatch ? -1 : a.elimRound + 1, fallbackWindows: this.fallbackCount[i],
    }));
    const stateStr = [r3(w.t), w.ended, w.winner, order.join(','), ...w.agents.map((a) => `${r3(a.x)},${r3(a.z)},${r3(a.hp)},${a.elimRound},${a.elimKey}`), w.events.length].join('|');
    const events = [...(w.events as GameEvent[]), ...this.extra.all].sort((x, y) => x.t - y.t);
    this.replay = {
      game: 'survivalcrown', rulesVersion: SC_RULES_VERSION, modeId: this.cfg.modeId, venue: this.venue, seed: this.cfg.seed >>> 0,
      participants: this.cfg.participants.map((p, i) => ({ id: p.id, name: p.name, ownerName: p.ownerName, team: p.team | 0, kind: p.kind, loadout: toSurvivalLoadout(p.loadout, i) })),
      hz: SC_REPLAY_HZ, stride: SC_FRAME_STRIDE, frames: this.frames.all, events,
      highlights: w.highlights.slice().sort((x, y) => x.t - y.t), windows: this.windows,
      result: { winnerTeam: w.winner >= 0 ? (this.cfg.participants[w.winner].team | 0) : null, reason: w.ended ?? 'complete', placements, teamScores: placements.map((p) => n - p + 1), duration: r3(w.t), stats, checksum: fnv1a(stateStr) },
    };
    Object.assign(this.replay, { plan: w.plan, goTimes: w.goTimes, seed: w.seed, tickSec: SC_TICK_SEC, realtime: true });
    return this.replay;
  }
}
