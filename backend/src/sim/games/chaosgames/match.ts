/**
 * CHAOS GAMES GameMatch. Real time windows (GameDef.realtimeWindows): a decision tick every CG_TICK_SEC, the server never
 * waits, a plan stays in effect until replaced (or CG_PLAN_TTL passes), every tick records the plan each runner used.
 */
import { fnv1a, mulberry32, type Rng } from '../../rng';
import { EventLog, FrameLog, isObj, r2, r3, unknownKeys } from '../common';
import type { DecisionWindow, GameEvent, GameMatch, GameReplay, Participant } from '../types';
import { bumperPos, lavaState, obsActive, obsAngle, obsX, platPos, ringState } from './course';
import { cgDrive } from './ai';
import { toChaosGamesLoadout, toChaosGamesStrategy } from './catalog';
import {
  CG_CAP, CG_FRAME_STRIDE, CG_MINI_LABEL, CG_MINI_SEC, CG_PLAN_TTL, CG_REPLAY_HZ, CG_ROUND_GOAL, CG_ROUND_LABEL, CG_RULES_VERSION, CG_SIM_HZ, CG_TICK_SEC,
  CG_TILE_DROP, CgPhase, CgState, type CgPlan, type CgStrategy,
} from './types';
import { ChaosWorldG, NEUTRAL_PLAN } from './world';

const STEPS_PER_TICK = Math.round(CG_TICK_SEC * CG_SIM_HZ);
const FRAME_EVERY = CG_SIM_HZ / CG_REPLAY_HZ;
const PHASE = ['intro', 'countdown', 'play', 'results', 'ended'];
const KEYS = ['move', 'goto', 'jump', 'auto_jump', 'dive', 'push'];
export const CG_EXAMPLE_PLAN = { goto: [0, 20], auto_jump: true, jump: false, dive: false, push: false };

export function parseChaosGamesPlan(raw: unknown): { ok: true; plan: Omit<CgPlan, 'seq'> } | { ok: false; error: string } {
  if (!isObj(raw)) return { ok: false, error: 'action must be a JSON object (a plan) like {"goto":[0,20],"jump":true}' };
  const uk = unknownKeys(raw, KEYS);
  if (uk) return { ok: false, error: uk };
  if (!KEYS.some((k) => k in raw)) return { ok: false, error: 'a plan needs at least one of move, goto, jump, dive, push (for example {"goto":[0,20],"jump":true})' };
  const pair = (k: string, lim: number): [number, number] | null | string => {
    const v = raw[k];
    if (v === undefined || v === null) return null;
    if (!Array.isArray(v) || v.length !== 2 || v.some((n) => typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > lim)) return `${k} must be [x, z] with numbers in -${lim}..${lim}`;
    return [r3(v[0] as number), r3(v[1] as number)];
  };
  const move = pair('move', 1), go = pair('goto', 300);
  for (const p of [move, go]) if (typeof p === 'string') return { ok: false, error: p };
  for (const k of ['jump', 'auto_jump', 'dive', 'push']) if (raw[k] !== undefined && typeof raw[k] !== 'boolean') return { ok: false, error: `${k} must be a boolean` };
  return { ok: true, plan: { move: move as [number, number] | null, goto: go as [number, number] | null, jump: raw.jump === true, autoJump: raw.auto_jump === true, dive: raw.dive === true, push: raw.push === true } };
}
const wire = (p: CgPlan) => ({ ...(p.move ? { move: p.move } : {}), ...(p.goto ? { goto: p.goto } : {}), jump: p.jump, auto_jump: p.autoJump, dive: p.dive, push: p.push });

export class ChaosGamesMatch implements GameMatch {
  readonly hz = CG_REPLAY_HZ;
  readonly stride = CG_FRAME_STRIDE;
  readonly realtime = true;
  readonly w: ChaosWorldG;
  private strats: CgStrategy[];
  private rngs: Rng[];
  private win: DecisionWindow | null = null;
  private winIndex = 0;
  private nextWindowStep = 0;
  private pending = new Map<number, Omit<CgPlan, 'seq'>>();
  private windows: GameReplay['windows'] = [];
  private extra = new EventLog<GameEvent>();
  private frames = new FrameLog();
  private replay: GameReplay | null = null;
  private fallbackCount: number[];
  private venue: string;

  constructor(private cfg: { seed: number; modeId: string; venue?: string; participants: Participant[] }) {
    if (cfg.participants.length < 2) throw new Error('chaosgames requires at least 2 runners');
    if (cfg.participants.length > 16) throw new Error('chaosgames supports at most 16 runners');
    const seed = cfg.seed >>> 0;
    this.w = new ChaosWorldG(seed, cfg.participants.map((p) => p.name));
    cfg.participants.forEach((p, i) => { this.w.runners[i].external = p.kind === 'external'; });
    this.strats = cfg.participants.map((p) => toChaosGamesStrategy(p.strategy));
    this.rngs = cfg.participants.map((_, i) => mulberry32((seed * 2654435761 + (i + 1) * 0x9e3779b9 + 0x77) >>> 0));
    this.fallbackCount = cfg.participants.map(() => 0);
    const VENUES = ['candy-carnival', 'neon-funhouse', 'sky-playground'];
    this.venue = VENUES.includes(cfg.venue ?? '') ? (cfg.venue as string) : VENUES[seed % VENUES.length];
    this.frames.push(this.w.frame());
  }

  get done() { return this.w.ended !== null; }
  get time() { return r3(this.w.t); }
  get window() { return this.win; }

  advance(): void {
    if (this.win || this.done) return;
    const w = this.w;
    while (!this.done && w.step < this.nextWindowStep) { w.tick(); if (w.step % FRAME_EVERY === 0 || this.done) this.frames.push(w.frame()); }
    if (this.done) return;
    this.win = { index: this.winIndex, gameTime: r3(w.t) };
    this.pending.clear();
  }

  actingSlots(): number[] { return this.win ? this.w.runners.filter((a) => a.inMatch).map((a) => a.idx) : []; }
  liveExtra(): Record<string, unknown> { const w = this.w; return { plan: w.plan, goTimes: w.goTimes, round: w.round, cracks: [...w.cracks.entries()], tickSec: CG_TICK_SEC, realtime: true, seed: w.seed }; }

  observe(slot: number): Record<string, unknown> {
    const w = this.w, a = w.runners[slot];
    if (!a) return { error: 'unknown slot' };
    const c = w.course, rt = Math.max(0, w.rt), playing = w.phase === CgPhase.Play;
    const mclk = w.miniClock();
    const near = (x: number, y: number, z: number, r: number, dy = 99) => Math.hypot(x - a.x, z - a.z) < r && Math.abs(y - a.y) < dy;
    const tileState = (id: number) => {
      const p = c.plats[id];
      if (p.kind !== 'hex' && !(c.type === 'grand' && p.ring >= 0)) return 'solid';
      const rs = ringState(c, p.ring, mclk.mi, mclk.mt);
      if (rs === 2) return 'gone';
      if (p.kind === 'hex') {
        const lv = lavaState(c, p.tile, mclk.mi, mclk.mt);
        if (lv === 2) return 'lava';
        const ct = w.cracks.get(p.tile);
        if (ct !== undefined) return w.t >= ct + CG_TILE_DROP ? 'gone' : 'cracked';
        if (lv === 1) return 'warning';
      }
      return rs === 1 ? 'warning' : 'solid';
    };
    const plats = c.plats.map((p, i) => ({ p, i })).filter(({ p }) => { const pp = platPos(p, rt); return p.shape === 'ring' || near(pp.x, pp.y, pp.z, 26, c.type === 'tower' ? 5 : 99); }).map(({ p, i }) => {
      const pp = platPos(p, rt);
      return { id: i, kind: p.kind, shape: p.shape, x: r2(pp.x), y: r2(pp.y), z: r2(pp.z), w: p.w, d: p.d, r: p.r, r0: p.r0, vx: r2(pp.vx), vz: r2(pp.vz), ...(p.motion ? { motion: p.motion } : {}), state: tileState(i), ...(p.ring >= 0 ? { ring: p.ring } : {}) };
    });
    const obstacles = c.obs.filter((o) => o.kind !== 'column' && obsActive(o, rt)).map((o) => {
      const base = { id: o.id, kind: o.kind, x: o.x, y: o.y, z: o.z };
      if (o.kind === 'bar' || o.kind === 'sweeper') return { ...base, angle: r3(obsAngle(o, rt) % (Math.PI * 2)), angular_speed: r3(o.omega + o.accel * Math.max(0, rt - o.from)), length: o.len, centred: o.kind === 'bar', high: o.high };
      if (o.kind === 'bumper') { const bp = bumperPos(o, rt); return { ...base, x: r2(bp.x), z: r2(bp.z), r: o.r }; }
      return { ...base, x: r2(obsX(o, rt)), half_width: o.hx, half_depth: o.hz, velocity_x: r2(o.amp * o.omega * Math.cos(o.omega * rt + o.phase)), amplitude: o.amp, angular_speed: o.omega };
    }).filter((o) => near(o.x, o.y, o.z, 30, c.type === 'tower' ? 4 : 99));
    const others = w.runners.filter((b) => b !== a && b.alive && b.respawnT <= 0 && near(b.x, b.y, b.z, 18, 3)).map((b) => ({ slot: b.idx, x: r2(b.x), y: r2(b.y), z: r2(b.z), vx: r2(b.vx), vz: r2(b.vz), qualified: b.order > 0 }));
    const mi = mclk.mi;
    const cap = CG_CAP[c.type];
    return {
      game: 'chaosgames', mode: this.cfg.modeId, venue: this.venue, t: r3(w.t), window: this.win?.index ?? null, tick_sec: CG_TICK_SEC, realtime: true,
      round: {
        index: w.round, of: 4, type: c.type, label: CG_ROUND_LABEL[c.type], goal: CG_ROUND_GOAL[c.type], phase: PHASE[w.phase], time_left: playing ? r2(Math.max(0, cap - rt)) : cap,
        keep: w.rplan.keep, alive: w.aliveList().length, qualified: w.qualifiedCount, entrants: w.rplan.entrants,
        mini: c.type === 'arena' && playing ? { kind: c.minis[mi], label: CG_MINI_LABEL[c.minis[mi]], time_left: r2(CG_MINI_SEC - mclk.mt), next: c.minis[mi + 1] ?? null } : null,
      },
      course: c.type === 'dash' ? { finish_z: c.length } : c.type === 'tower' ? { top: c.top, level_step: 1.25 } : { radius: c.type === 'arena' ? 4 * c.hexR * 1.6 : 14, ring_drops: c.ringDrops.filter((d) => d.mini === mclk.mi).map((d) => ({ ring: d.ring, at_in: r2(d.at - mclk.mt) })).filter((d) => d.at_in > -1) },
      you: {
        slot, name: a.name, x: r2(a.x), y: r2(a.y), z: r2(a.z), yaw: r3(a.yaw), vx: r2(a.vx), vy: r2(a.vy), vz: r2(a.vz), grounded: a.grounded, on: a.on,
        stunned: a.stunT > 0, dive_ready: a.diveCd <= 0, push_ready: a.pushCd <= 0, progress: r2(a.best), checkpoint: a.cp, qualified: a.order > 0, respawning: a.respawnT > 0,
        alive: a.alive, in_match: a.inMatch, state: CgState[a.state].toLowerCase(), current_plan: wire(a.plan),
      },
      platforms: plats, obstacles, others,
    };
  }

  legalActions(_slot: number): Record<string, unknown> {
    return { move: '[dx, dz] direction, -1..1 each', goto: '[x, z] point to run to', jump: [true, false], auto_jump: [true, false], dive: [true, false], push: this.w.type === 'arena' || this.w.type === 'grand' ? [true, false] : [false], example: CG_EXAMPLE_PLAN };
  }

  submit(slot: number, raw: unknown): { ok: true } | { ok: false; error: string } {
    const a = this.w.runners[slot];
    if (!a) return { ok: false, error: 'unknown slot' };
    if (!this.win) return { ok: false, error: 'no decision tick is open right now: send your plan at the next tick' };
    if (!a.inMatch) return { ok: false, error: 'you are eliminated: your plans no longer count' };
    const v = parseChaosGamesPlan(raw);
    if (!v.ok) return v;
    this.pending.set(slot, v.plan);
    return { ok: true };
  }

  closeWindow(): void {
    if (!this.win) return;
    const w = this.w;
    const actions: Record<number, unknown> = {};
    const fallback: number[] = [];
    for (const a of w.runners) {
      if (!a.inMatch) { a.plan = { ...NEUTRAL_PLAN }; continue; }
      const auto = cgDrive(this.observe(a.idx) as never, this.strats[a.idx], this.rngs[a.idx]);
      const sub = this.pending.get(a.idx);
      if (sub) { a.plan = { ...sub, seq: w.nextSeq() }; a.planAt = w.t; }
      else if (a.external && w.t - a.planAt <= CG_PLAN_TTL) { /* keep the last plan (its one shot abilities already fired) */ }
      else { a.plan = { ...auto, seq: w.nextSeq() }; fallback.push(a.idx); this.fallbackCount[a.idx]++; }
      actions[a.idx] = wire(a.plan);
    }
    this.windows.push({ index: this.win.index, t: this.win.gameTime, actions, fallback });
    this.win = null; this.winIndex++;
    this.nextWindowStep = w.step + STEPS_PER_TICK;
    this.pending.clear();
  }

  frame(): number[] { return this.w.frame(); }
  drainFrames(): number[][] { return this.frames.drain(); }
  drainEvents(): GameEvent[] { const a = this.w.pending as GameEvent[]; this.w.pending = []; return [...a, ...this.extra.drain()].sort((x, y) => x.t - y.t); }

  finish(): GameReplay {
    if (this.replay) return this.replay;
    let guard = 0;
    while (!this.done && guard++ < 20000) { this.advance(); if (this.win) this.closeWindow(); }
    const w = this.w;
    const order = w.finalOrder();
    const n = w.runners.length;
    const placements = new Array<number>(n);
    order.forEach((s, i) => { placements[s] = i + 1; w.runners[s].stats.place = i + 1; });
    const stats = w.runners.map((a, i) => ({ place: placements[i], roundsSurvived: a.stats.roundsSurvived, qualified: a.stats.qualified, jumps: a.stats.jumps, dives: a.stats.dives, pushes: a.stats.pushes, hits: a.stats.hits, falls: a.stats.falls, tilesCracked: a.stats.tilesCracked, eliminatedRound: a.inMatch ? -1 : a.elimRound + 1, fallbackWindows: this.fallbackCount[i] }));
    const stateStr = [r3(w.t), w.ended, w.winner, order.join(','), ...w.runners.map((a) => `${r3(a.x)},${r3(a.y)},${r3(a.z)},${a.elimRound},${a.elimKey}`), w.events.length].join('|');
    const events = [...(w.events as GameEvent[]), ...this.extra.all].sort((x, y) => x.t - y.t);
    this.replay = {
      game: 'chaosgames', rulesVersion: CG_RULES_VERSION, modeId: this.cfg.modeId, venue: this.venue, seed: this.cfg.seed >>> 0,
      participants: this.cfg.participants.map((p, i) => ({ id: p.id, name: p.name, ownerName: p.ownerName, team: p.team | 0, kind: p.kind, loadout: toChaosGamesLoadout(p.loadout, i) })),
      hz: CG_REPLAY_HZ, stride: CG_FRAME_STRIDE, frames: this.frames.all, events, highlights: w.highlights.slice().sort((x, y) => x.t - y.t), windows: this.windows,
      result: { winnerTeam: w.winner >= 0 ? (this.cfg.participants[w.winner].team | 0) : null, reason: w.ended ?? 'complete', placements, teamScores: placements.map((p) => n - p + 1), duration: r3(w.t), stats, checksum: fnv1a(stateStr) },
    };
    Object.assign(this.replay, { plan: w.plan, goTimes: w.goTimes, seed: w.seed, tickSec: CG_TICK_SEC, realtime: true });
    return this.replay;
  }
}
