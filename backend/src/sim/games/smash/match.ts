/** PROXPLAY SMASH — GameMatch: windows every 2 s, 30 Hz replay frames, placements & stats. */
import { fnv1a, mulberry32, type Rng } from '../../rng';
import { EventLog, FrameLog, isObj, r2, r3, rankByScore, unknownKeys } from '../common';
import type { DecisionWindow, GameEvent, GameMatch, GameReplay, Participant } from '../types';
import {
  CHASSIS, SMASH_MODES, SMASH_OVERTIME, SMASH_SHRINK, SMASH_TIME_LIMIT, SMASH_WINDOW_SEC, VENUE_IDS, toCar, toSmashStrategy,
} from './catalog';
import { DEFAULT_ACTION, SmashSim, autoTarget, createWorld, strategyAction, type Car } from './engine';
import { SMASH_ARENA_RADIUS, SMASH_FRAME_STRIDE, SMASH_REPLAY_HZ, SMASH_RULES_VERSION } from './types';
import type { SmashAction, SmashManeuver, SmashVenueId } from './types';

export const SMASH_MANEUVERS: SmashManeuver[] = ['ram', 'circle', 'evade', 'defend', 'hold'];
const STEPS_PER_WINDOW = SMASH_WINDOW_SEC * 60;

export function validateSmashAction(raw: unknown, ctx: { teams: number[]; wrecked: boolean[]; me: number }): { ok: true; action: SmashAction } | { ok: false; error: string } {
  if (!isObj(raw)) return { ok: false, error: 'action must be a JSON object like {"maneuver":"ram","target":2,"throttle":1,"boost":true,"brace":false}' };
  const uk = unknownKeys(raw, ['target', 'maneuver', 'throttle', 'boost', 'brace']);
  if (uk) return { ok: false, error: uk };
  if (typeof raw.maneuver !== 'string' || !(SMASH_MANEUVERS as string[]).includes(raw.maneuver)) return { ok: false, error: `maneuver must be one of ${SMASH_MANEUVERS.join('|')}` };
  let throttle = 1;
  if (raw.throttle !== undefined) {
    if (typeof raw.throttle !== 'number' || !Number.isFinite(raw.throttle) || raw.throttle < 0 || raw.throttle > 1) return { ok: false, error: 'throttle must be a number in 0..1' };
    throttle = raw.throttle;
  }
  for (const k of ['boost', 'brace'] as const) if (raw[k] !== undefined && typeof raw[k] !== 'boolean') return { ok: false, error: `${k} must be a boolean` };
  let target: number | null = null;
  if (raw.target !== undefined && raw.target !== null) {
    const t = raw.target;
    if (typeof t !== 'number' || !Number.isInteger(t) || t < 0 || t >= ctx.teams.length) return { ok: false, error: `target must be an enemy slot 0..${ctx.teams.length - 1} or null` };
    if (t === ctx.me) return { ok: false, error: 'target cannot be yourself' };
    if (ctx.teams[t] === ctx.teams[ctx.me]) return { ok: false, error: `target ${t} is your teammate` };
    if (ctx.wrecked[t]) return { ok: false, error: `target ${t} is already wrecked` };
    target = t;
  }
  return { ok: true, action: { target, maneuver: raw.maneuver as SmashManeuver, throttle, boost: raw.boost === true, brace: raw.brace === true } };
}

export class SmashMatch implements GameMatch {
  readonly hz = SMASH_REPLAY_HZ;
  readonly stride = SMASH_FRAME_STRIDE;
  private sim: SmashSim;
  private venue: SmashVenueId;
  private drng: Rng[];
  private win: DecisionWindow | null = null;
  private winIndex = 0;
  private nextWindowStep = 0;
  private pending = new Map<number, SmashAction>();
  private windows: GameReplay['windows'] = [];
  private extra = new EventLog<GameEvent>();
  private frames = new FrameLog();
  private replay: GameReplay | null = null;

  constructor(private cfg: { seed: number; modeId: string; venue?: string; participants: Participant[] }) {
    if (cfg.participants.length < 2) throw new Error('smash requires at least 2 participants');
    const seed = cfg.seed >>> 0;
    this.venue = (VENUE_IDS.includes(cfg.venue as SmashVenueId) ? cfg.venue : VENUE_IDS[seed % VENUE_IDS.length]) as SmashVenueId;
    const w = createWorld(seed, this.venue, cfg.participants.map((p) => ({ name: p.name, team: p.team | 0, cfg: toCar(p.loadout), strat: toSmashStrategy(p.strategy) })));
    this.sim = new SmashSim(w);
    w.onBoost = (c: Car) => this.sim.emit({ t: r3(w.t), type: 'boost', a: c.idx });
    this.drng = cfg.participants.map((_, i) => mulberry32((seed * 2654435761 + (i + 1) * 0x9e3779b9) >>> 0));
    this.frames.push(this.sim.frame());
  }

  get done() { return this.sim.ended !== null; }
  get time() { return r3(this.sim.w.t); }
  get window() { return this.win; }

  advance(): void {
    if (this.win || this.done) return;
    const w = this.sim.w;
    while (!this.done && w.step < this.nextWindowStep) {
      this.sim.step();
      if (w.step % 2 === 0 || this.done) this.frames.push(this.sim.frame());
    }
    if (this.done) return;
    this.win = { index: this.winIndex, gameTime: r3(w.t) };
    this.pending.clear();
    this.extra.push({ t: r3(w.t), type: 'window', index: this.winIndex });
  }

  observe(slot: number): Record<string, unknown> {
    const w = this.sim.w;
    const me = w.cars[slot];
    if (!me) return { error: 'unknown slot' };
    const pub = (c: Car) => {
      const d = Math.hypot(c.x - me.x, c.z - me.z);
      const bearing = Math.atan2(c.z - me.z, c.x - me.x) - me.h;
      // which of their sides faces me
      const ux = (me.x - c.x) / (d || 1), uz = (me.z - c.z) / (d || 1);
      const lx = ux * Math.cos(c.h) + uz * Math.sin(c.h), ly = -ux * Math.sin(c.h) + uz * Math.cos(c.h);
      const facing = Math.abs(lx) > Math.abs(ly) ? (lx > 0 ? 'front' : 'rear') : ly > 0 ? 'right' : 'left';
      return {
        slot: c.idx, name: c.name, team: c.team, chassis: c.cfg.chassis, wrecked: c.wrecked,
        x: r2(c.x), z: r2(c.z), heading: r3(c.h), vx: r2(c.vx), vz: r2(c.vz), speed: r2(Math.hypot(c.vx, c.vz)),
        energy: r2(c.energy), boost: r2(c.boost), braced: c.braced,
        distance: r2(d), bearing: r3(Math.atan2(Math.sin(bearing), Math.cos(bearing))), sideFacingYou: facing,
      };
    };
    const myHits = this.sim.events.filter((e) => e.type === 'collision' && (e.a === slot || e.b === slot) && e.t > w.t - SMASH_WINDOW_SEC)
      .map((e) => e.type === 'collision' ? { t: e.t, other: e.a === slot ? e.b : e.a, zone: e.a === slot ? e.zone : e.zoneB, damage: e.a === slot ? e.dmgA : e.dmgB, dealt: e.a === slot ? e.dmgB : e.dmgA } : null);
    return {
      game: 'smash', mode: this.cfg.modeId, venue: this.venue, t: r3(w.t), timeLimit: SMASH_TIME_LIMIT, window: this.win?.index ?? null, windowSec: SMASH_WINDOW_SEC,
      arena: { radius: r2(w.radius), shrinkStart: SMASH_SHRINK.start, shrinkEnd: SMASH_SHRINK.end, finalRadius: SMASH_SHRINK.finalRadius, overtimeAt: SMASH_OVERTIME.start },
      obstacles: w.obstacles,
      you: {
        slot, name: me.name, team: me.team, chassis: me.cfg.chassis, wrecked: me.wrecked, x: r2(me.x), z: r2(me.z), heading: r3(me.h),
        vx: r2(me.vx), vz: r2(me.vz), speed: r2(Math.hypot(me.vx, me.vz)), energy: r2(me.energy), boost: r2(me.boost), braced: me.braced,
        dents: { front: r2(me.dents[0]), rear: r2(me.dents[1]), left: r2(me.dents[2]), right: r2(me.dents[3]) },
        currentAction: me.act, currentTarget: me.target, preset: me.strat.preset,
      },
      allies: w.cars.filter((c) => c.team === me.team && c !== me).map(pub),
      enemies: w.cars.filter((c) => c.team !== me.team).map(pub),
      recentHits: myHits,
    };
  }

  legalActions(slot: number): Record<string, unknown> {
    const w = this.sim.w;
    const me = w.cars[slot];
    const targets = me ? w.cars.filter((c) => !c.wrecked && c.team !== me.team).map((c) => c.idx) : [];
    return {
      maneuver: [...SMASH_MANEUVERS], target: [...targets, null], throttle: { min: 0, max: 1 }, boost: [true, false], brace: [true, false],
      example: { target: targets[0] ?? null, maneuver: 'ram', throttle: 1, boost: true, brace: false },
    };
  }

  submit(slot: number, raw: unknown): { ok: true } | { ok: false; error: string } {
    if (!this.win) return { ok: false, error: 'no decision window is open' };
    const w = this.sim.w;
    if (!Number.isInteger(slot) || slot < 0 || slot >= w.cars.length) return { ok: false, error: 'unknown slot' };
    if (w.cars[slot].wrecked) return { ok: false, error: 'your car is wrecked' };
    const v = validateSmashAction(raw, { teams: w.cars.map((c) => c.team), wrecked: w.cars.map((c) => c.wrecked), me: slot });
    if (!v.ok) return v;
    this.pending.set(slot, v.action);
    return { ok: true };
  }

  closeWindow(): void {
    if (!this.win) return;
    const w = this.sim.w;
    const actions: Record<number, unknown> = {};
    const fallback: number[] = [];
    for (const c of w.cars) {
      // builtin decision always computed (fixed rng consumption → submissions never shift other streams)
      const auto = strategyAction(w, c, this.drng[c.idx]);
      const sub = this.pending.get(c.idx);
      if (c.wrecked) { c.act = { ...DEFAULT_ACTION, throttle: 0 }; continue; }
      if (sub) c.act = sub; else { c.act = auto; fallback.push(c.idx); }
      actions[c.idx] = c.act;
      if (c.act.target == null) { const t = autoTarget(w, c); c.target = t ? t.idx : -1; }
    }
    this.windows.push({ index: this.win.index, t: this.win.gameTime, actions, fallback });
    this.win = null;
    this.winIndex++;
    this.nextWindowStep = w.step + STEPS_PER_WINDOW;
    this.pending.clear();
  }

  frame(): number[] { return this.sim.frame(); }
  drainFrames(): number[][] { return this.frames.drain(); }
  drainEvents(): GameEvent[] {
    const a = this.sim.pending as unknown as GameEvent[];
    this.sim.pending = [];
    return [...a, ...this.extra.drain()].sort((x, y) => x.t - y.t);
  }

  finish(): GameReplay {
    if (this.replay) return this.replay;
    let guard = 0;
    while (!this.done && guard++ < 10000) { this.advance(); if (this.win) this.closeWindow(); }
    const w = this.sim.w;
    const cars = w.cars;
    const teamIds = [...new Set(cars.map((c) => c.team))].sort((a, b) => a - b);
    const nTeams = Math.max(w.teams, ...teamIds.map((t) => t + 1));
    const teamEnergy = Array.from({ length: nTeams }, (_, t) => cars.filter((c) => c.team === t && !c.wrecked).reduce((a, c) => a + c.energy, 0));
    const teamAlive = Array.from({ length: nTeams }, (_, t) => cars.filter((c) => c.team === t && !c.wrecked).length);
    // last wreck time per team (for ordering eliminated teams)
    const teamOut = Array.from({ length: nTeams }, (_, t) => Math.max(-1, ...cars.filter((c) => c.team === t).map((c) => c.wreckT)));
    const teamScore = teamEnergy.map((e, t) => (teamAlive[t] > 0 ? 1000 + e : teamOut[t]));
    const present = (t: number) => teamIds.includes(t);
    const ranked = rankByScore(teamScore.map((s, t) => (present(t) ? s : -1e9)), 0.5);
    let winnerTeam: number | null = null;
    const top = teamIds.filter((t) => ranked[t] === 1);
    if (top.length === 1) winnerTeam = top[0];
    const ffa = cars.length === nTeams;
    const reason = winnerTeam === null ? 'draw' : this.sim.ended ?? 'time';
    const placements = ffa
      ? rankByScore(cars.map((c) => (c.wrecked ? c.wreckT : 1000 + c.energy)), 0.5)
      : cars.map((c) => ranked[c.team]);
    const stats = cars.map((c, i) => ({
      chassis: c.cfg.chassis, energy: r2(c.energy), wrecked: c.wrecked, wreckTime: c.wrecked ? r3(c.wreckT) : -1,
      wrecks: c.kills, damageDealt: r2(c.dealt), damageTaken: r2(c.taken), collisions: c.hits, bigHits: c.bigHits, boosts: c.boosts,
      wallHits: c.wallHits, maxImpact: r2(c.maxImpact), distance: r2(c.distance),
      avgSpeed: r3(c.steps ? c.speedSum / c.steps : 0), avgSlide: r3(c.steps ? c.slideSum / c.steps : 0), skidRatio: r3(c.steps ? c.skidSteps / c.steps : 0),
      fallbackWindows: this.windows.filter((wd) => wd.fallback.includes(i)).length,
    }));
    const stateStr = [r3(w.t), reason, winnerTeam, ...cars.map((c) => `${r3(c.x)},${r3(c.z)},${r3(c.h)},${r3(c.energy)},${c.wrecked ? 1 : 0}`), this.sim.events.length].join('|');
    const events = [...(this.sim.events as unknown as GameEvent[]), ...this.extra.all].sort((a, b) => a.t - b.t);
    this.replay = {
      game: 'smash', rulesVersion: SMASH_RULES_VERSION, modeId: this.cfg.modeId, venue: this.venue, seed: this.cfg.seed >>> 0,
      participants: this.cfg.participants.map((p, i) => ({ id: p.id, name: p.name, ownerName: p.ownerName, team: cars[i].team, kind: p.kind, loadout: cars[i].cfg })),
      hz: SMASH_REPLAY_HZ, stride: SMASH_FRAME_STRIDE, frames: this.frames.all, events,
      highlights: this.sim.highlights.slice().sort((a, b) => a.t - b.t), windows: this.windows,
      result: { winnerTeam, reason, placements, teamScores: teamEnergy.map(r2), duration: r3(w.t), stats, checksum: fnv1a(stateStr) },
    };
    Object.assign(this.replay, {
      arena: { radius: SMASH_ARENA_RADIUS, shrink: SMASH_SHRINK, overtime: SMASH_OVERTIME, obstacles: w.obstacles, patches: w.patches.map((p) => ({ x: p.x, z: p.z, r: p.r, kind: p.kind })) },
      cars: cars.map((c) => ({ chassis: c.cfg.chassis, length: c.st.length, width: c.st.width, mass: c.st.mass })),
    });
    return this.replay;
  }
}

export { SMASH_MODES, CHASSIS };
