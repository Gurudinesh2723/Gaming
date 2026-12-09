/**
 * ProxPlay match simulation — deterministic 2D-in-plane game physics.
 *
 * MODEL (a game abstraction, not rigid-body 3D):
 *  - Arena: circular bowl of radius ARENA_RADIUS on the (x,z) plane. The bowl slope is modelled as a
 *    spring-like acceleration toward the centre (a = -slope * position), except in the mouth of a rim
 *    gap (last GAP_LIP metres) where an exit lip tilts outward. Floor drag is linear.
 *  - Rim: a wall with restitution everywhere except the RING_OUT_GAPS arcs. A top whose centre crosses
 *    the rim inside a gap arc is rung out (KO). Elsewhere it bounces off the wall.
 *  - Each top: position, velocity, spin energy (0..1), spin angle, wobble (tilt) that grows as spin
 *    drops and spikes on impacts. Mass and handling come from computeStats(top).
 *  - Control: policies emit an action at 10 Hz (every 6 steps). Thrust accelerates along the move
 *    direction (scaled by speed stat and remaining spin) and costs spin; dash is an impulse with a
 *    1.5 s cooldown and a spin cost; guard braces (+knockback resist, +damage resist, -mobility).
 *  - Collisions: circle–circle, resolved with an impulse along the contact normal using effective
 *    (knockback-resistant) masses, restitution, plus a spin "kick" (spinning tops repel harder) and a
 *    Full positional correction prevents interpenetration; 2 substeps
 *    per 1/60 s step and a hard speed cap (9 m/s) prevent tunnelling.
 *  - Damage: spin drained from each top on approaching contact, scaled by relative normal speed^1.3,
 *    contact angle (head-on vs glancing), who was driving into whom, attacker attack vs defender
 *    defense (guard x1.6), spin differential and dashing.
 *  - KOs: spin-out (spin < SPIN_OUT), ring-out (through a gap), burst (heavy hit on a low-spin top with
 *    low burstResist; probability drawn from the seeded RNG, scaled by impact). KO_POINTS go to the
 *    opposing team (2-team formats) or to the KO credit's team (FFA).
 *  - End: team-wipe / last-standing / time limit (tie-break: points, then remaining spin, then draw).
 *  - Determinism: fixed dt = 1/60, mulberry32 seeded RNG only, fixed iteration order.
 */
import {
  ARENA_RADIUS, FRAME_STRIDE, KO_POINTS, REPLAY_HZ, RING_OUT_GAPS, RULES_VERSION, SIM_HZ,
} from './types';
import type {
  AgentMatchStats, AgentSpec, KOKind, MatchConfig, MatchResult, Replay, SimEvent, StrategyConfig, TopConfig,
} from './types';
import { ARENA_PHYSICS, FORMATS, computeStats, defaultTop, presetStrategy } from './catalog';
import { fnv1a, mulberry32 } from './rng';
import { decide, sanitizeAction, validPolicy } from './policy';
import { NO_ACTION, type Body, type World } from './state';

const DT = 1 / SIM_HZ;
const SUBSTEPS = 2;
const DECISION_EVERY = SIM_HZ / 10;
const FRAME_EVERY = SIM_HZ / REPLAY_HZ;
const SPIN_OUT = 0.04;
const MAX_SPEED = 9;
export const TUNING = { KICK: 2.0, DMG_K: 0.0026, BURST_MIN_DMG: 0.035, BURST_K: 5, GAP_LIP: 1.2, LIP_ACC: 5, THRUST_COST: 0.0045 };
const { KICK, DMG_K, BURST_MIN_DMG, BURST_K, GAP_LIP, LIP_ACC, THRUST_COST } = TUNING;
const R = ARENA_RADIUS;
const TWO_PI = Math.PI * 2;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

function inGap(x: number, z: number): boolean {
  const a = Math.atan2(z, x);
  for (const g of RING_OUT_GAPS) {
    let d = a - g.angle;
    d = ((d % TWO_PI) + TWO_PI * 1.5) % TWO_PI - Math.PI;
    if (Math.abs(d) <= g.halfWidth) return true;
  }
  return false;
}

function safeTop(top: TopConfig | undefined): TopConfig {
  return top && typeof top === 'object' ? top : defaultTop('balance');
}

export class MatchSim {
  readonly config: MatchConfig;
  readonly agents: AgentSpec[];
  private w: World;
  private stepCount = 0;
  private events: SimEvent[] = [];
  private pending: SimEvent[] = [];
  private frames: number[][] = [];
  private highlights: { t: number; label: string; intensity: number }[] = [];
  private pairCd = new Map<number, number>();
  private result: MatchResult | null = null;
  private endReason: 'team-wipe' | 'last-standing' | 'time' | null = null;
  private lastKoT = -1;

  constructor(config: MatchConfig, agents: AgentSpec[]) {
    const fmt = FORMATS[config.format] ?? FORMATS['2v2'];
    this.config = { ...config, seed: config.seed >>> 0 };
    this.agents = agents;
    const timeLimit = Math.max(5, Math.min(600, config.timeLimitSec ?? fmt.timeLimitSec));
    const teamCount = Math.max(fmt.teams, ...agents.map((a) => (a.team | 0) + 1));
    const rng = mulberry32(this.config.seed ^ 0x5eed1234);
    const bodies: Body[] = agents.map((spec, idx) => {
      const top = safeTop(spec.top);
      const stats = computeStats(top);
      const strategy: StrategyConfig = spec.strategy?.params ? spec.strategy : presetStrategy('balanced-tactician');
      return {
        idx, slot: 0, team: spec.team | 0, spec: { ...spec, top, strategy, policy: validPolicy(spec.policy) ? spec.policy : { kind: 'rule' } },
        stats, radius: 0.3 + 0.08 * (stats.mass - 1),
        x: 0, z: 0, vx: 0, vz: 0, spin: 1, angle: 0, prec: 0, hitWobble: 0, alive: true, guard: false,
        dashCd: 0.5, dashT: 0, lastDashAt: -1e9, action: NO_ACTION, targetIdx: -1, signal: 0, signalT: -1e9,
        lastHitBy: -1, lastHitT: -1e9, energySpent: 0, damageDealt: 0, damageTaken: 0, collisions: 0, dashes: 0,
        elims: 0, koKind: null, koTime: null,
      };
    });
    this.w = {
      t: 0, timeLimit, teams: teamCount, bodies, scores: new Array(teamCount).fill(0), rng,
      phys: ARENA_PHYSICS[config.arena] ?? ARENA_PHYSICS.titanium, teamTarget: new Array(teamCount).fill(-1),
    };
    this.spawn();
    this.frames.push(this.frame());
  }

  /** Team formations on opposite sides (2 teams) or evenly around the bowl (FFA). */
  private spawn() {
    const { bodies, teams, rng } = this.w;
    for (let team = 0; team < teams; team++) {
      const members = bodies.filter((b) => b.team === team);
      const base = teams === 2 ? (team === 0 ? Math.PI : 0) : Math.PI + (team * TWO_PI) / teams;
      const n = members.length;
      members.forEach((b, i) => {
        const spread = n <= 1 ? 0 : (i / (n - 1) - 0.5) * Math.min(1.5, 0.45 * (n - 1));
        // alternate between two rows for big teams
        const rad = n > 3 && i % 2 === 1 ? 2.3 : 3.0;
        // mirror team 1 formation across the z axis so sides are symmetric
        const ang = base + (teams === 2 && team === 1 ? -spread : spread);
        b.x = Math.cos(ang) * rad + (rng() - 0.5) * 0.06;
        b.z = Math.sin(ang) * rad + (rng() - 0.5) * 0.06;
        b.spin = 0.97 + rng() * 0.03;
        b.angle = rng() * TWO_PI;
        b.slot = i;
      });
    }
  }

  get done(): boolean { return this.result !== null; }
  get time(): number { return this.w.t; }

  /** Current state as a replay frame (FRAME_STRIDE numbers per agent). */
  frame(): number[] {
    const f: number[] = new Array(this.w.bodies.length * FRAME_STRIDE);
    for (const b of this.w.bodies) {
      const o = b.idx * FRAME_STRIDE;
      const tilt = Math.min(0.6, (1 - b.spin) * (1 - b.spin) * 0.3 * (1.2 - b.stats.stability) + b.hitWobble);
      f[o] = r3(b.x); f[o + 1] = r3(b.z); f[o + 2] = r3(b.angle); f[o + 3] = r3(b.spin);
      f[o + 4] = r3(Math.cos(b.prec) * tilt); f[o + 5] = r3(Math.sin(b.prec) * tilt);
      f[o + 6] = r3(b.vx); f[o + 7] = r3(b.vz); f[o + 8] = b.alive ? 1 : 0;
    }
    return f;
  }

  drainEvents(): SimEvent[] { const e = this.pending; this.pending = []; return e; }

  private emit(e: SimEvent) { this.events.push(e); this.pending.push(e); }

  step(): void {
    if (this.result) return;
    const w = this.w;
    if (this.stepCount % DECISION_EVERY === 0) this.decideAll();
    for (let s = 0; s < SUBSTEPS; s++) this.physics(DT / SUBSTEPS, s === 0);
    w.t = r3k(w.t + DT);
    this.stepCount++;
    if (this.stepCount % FRAME_EVERY === 0) this.frames.push(this.frame());
    this.checkEnd();
  }

  private decideAll() {
    const w = this.w;
    const actions = w.bodies.map((b) => (b.alive ? sanitizeAction(decide(w, b)) : NO_ACTION));
    for (const b of w.bodies) {
      if (!b.alive) continue;
      const a = actions[b.idx];
      b.action = a;
      b.guard = a.guard && b.dashT <= 0;
      if (a.signal !== 0 && (a.signal !== b.signal || w.t - b.signalT > 1)) {
        this.emit({ t: r3(w.t), type: 'signal', a: b.idx, signal: a.signal });
        b.signal = a.signal; b.signalT = w.t;
      }
      if (a.dash && b.dashCd <= 0 && b.spin > 0.08) {
        let dx = a.moveX, dz = a.moveZ;
        const l = Math.hypot(dx, dz);
        if (l > 0.05) {
          dx /= l; dz /= l;
          const imp = 3 + 3 * b.stats.speed;
          b.vx += dx * imp; b.vz += dz * imp;
          const cost = 0.014 * (0.7 + 0.6 * b.stats.speed);
          b.spin -= cost; b.energySpent += cost;
          b.dashCd = 1.5; b.dashT = 0.3; b.lastDashAt = w.t; b.dashes++; b.guard = false;
          this.emit({ t: r3(w.t), type: 'dash', a: b.idx });
        }
      }
    }
  }

  private physics(dt: number, first: boolean) {
    const w = this.w;
    const { slope, drag, rimRestitution } = w.phys;
    for (const b of w.bodies) {
      if (!b.alive) continue;
      const a = b.action;
      const st = b.stats;
      let mx = a.moveX, mz = a.moveZ;
      const l = Math.hypot(mx, mz);
      if (l > 1) { mx /= l; mz /= l; } else if (l < 0.05) { mx = 0; mz = 0; }
      const ctrl = (1.4 + 3.4 * st.speed) * a.thrust * (0.35 + 0.65 * b.spin) * (b.guard ? 0.45 : 1);
      // bowl slope toward centre; inside a gap mouth the floor lip tilts outward instead
      let sx = -slope * b.x, sz = -slope * b.z;
      const rr = Math.hypot(b.x, b.z);
      if (rr > R - GAP_LIP && inGap(b.x, b.z)) { sx = (b.x / rr) * LIP_ACC; sz = (b.z / rr) * LIP_ACC; }
      b.vx += (mx * ctrl + sx - drag * b.vx) * dt;
      b.vz += (mz * ctrl + sz - drag * b.vz) * dt;
      const vmax = (1.8 + 2.4 * st.speed) * (0.5 + 0.5 * b.spin) * (b.dashT > 0 ? 2 : 1);
      const sp = Math.hypot(b.vx, b.vz);
      if (sp > vmax) { const k = Math.max(vmax / sp, 1 - 3 * dt); b.vx *= k; b.vz *= k; }
      const sp2 = Math.hypot(b.vx, b.vz);
      if (sp2 > MAX_SPEED) { b.vx *= MAX_SPEED / sp2; b.vz *= MAX_SPEED / sp2; }
      b.x += b.vx * dt; b.z += b.vz * dt;
      // spin economy
      const wob = Math.min(0.6, (1 - b.spin) * (1 - b.spin) * 0.3 * (1.2 - st.stability) + b.hitWobble);
      const passive = (0.003 + 0.007 * (1 - st.stamina)) * (1 + 0.8 * wob);
      const thrustCost = a.thrust * THRUST_COST * (0.6 + st.speed) * (l > 0.05 ? 1 : 0.3) + (b.guard ? 0.002 : 0);
      b.spin -= (passive + thrustCost) * dt;
      b.energySpent += thrustCost * dt;
      if (first) {
        b.angle = (b.angle + (8 + 40 * b.spin) * dt * SUBSTEPS) % TWO_PI;
        b.prec = (b.prec + (3 + 6 * (1 - b.spin)) * dt * SUBSTEPS) % TWO_PI;
        b.hitWobble *= Math.exp(-2.5 * dt * SUBSTEPS);
        b.dashCd = Math.max(0, b.dashCd - dt * SUBSTEPS);
        b.dashT = Math.max(0, b.dashT - dt * SUBSTEPS);
      }
    }
    // collisions (fixed pair order)
    const bs = w.bodies;
    for (let i = 0; i < bs.length; i++) {
      const A = bs[i];
      if (!A.alive) continue;
      for (let j = i + 1; j < bs.length; j++) {
        const B = bs[j];
        if (B.alive) this.collide(A, B);
      }
    }
    // rim / gaps / spin-outs
    for (const b of bs) {
      if (!b.alive) continue;
      const r = Math.hypot(b.x, b.z);
      if (r + b.radius > R) {
        if (inGap(b.x, b.z)) {
          if (r > R + b.radius * 0.5) this.ko(b, 'ring-out');
        } else {
          const nx = b.x / r, nz = b.z / r;
          const vn = b.vx * nx + b.vz * nz;
          if (vn > 0) {
            b.vx -= (1 + rimRestitution) * vn * nx; b.vz -= (1 + rimRestitution) * vn * nz;
            b.spin -= 0.004 * vn;
            if (vn > 1.2) this.emit({ t: r3(w.t), type: 'wall', a: b.idx, intensity: r3(Math.min(1, vn / 7)), x: r3(b.x), z: r3(b.z) });
          }
          b.x = nx * (R - b.radius); b.z = nz * (R - b.radius);
        }
      }
      if (b.alive && b.spin < SPIN_OUT) this.ko(b, 'spin-out');
    }
  }

  private collide(A: Body, B: Body) {
    const w = this.w;
    let dx = B.x - A.x, dz = B.z - A.z;
    let d = Math.hypot(dx, dz);
    const minD = A.radius + B.radius;
    if (d >= minD) return;
    if (d < 1e-6) { dx = 1; dz = 0; d = 1e-6; }
    const nx = dx / d, nz = dz / d;
    const kb = (b: Body) => b.stats.mass * (1 + 0.35 * b.stats.defense + (b.guard ? 0.25 + 0.35 * b.stats.defense : 0));
    const ma = kb(A), mb = kb(B);
    const ia = 1 / ma, ib = 1 / mb;
    // positional correction (full)
    const overlap = minD - d;
    A.x -= nx * overlap * (ia / (ia + ib)); A.z -= nz * overlap * (ia / (ia + ib));
    B.x += nx * overlap * (ib / (ia + ib)); B.z += nz * overlap * (ib / (ia + ib));
    const rvx = B.vx - A.vx, rvz = B.vz - A.vz;
    const vrel = rvx * nx + rvz * nz;
    if (vrel >= 0) return; // separating
    const impact = -vrel;
    const avgSpin = (A.spin + B.spin) / 2;
    const kick = KICK * avgSpin * (0.5 + 0.5 * (A.stats.attack + B.stats.attack)) * Math.min(1, impact);
    const e = 0.5;
    const J = ((1 + e) * impact + kick) / (ia + ib);
    A.vx -= J * ia * nx; A.vz -= J * ia * nz;
    B.vx += J * ib * nx; B.vz += J * ib * nz;
    if (impact < 0.3) return;
    // damage
    const pa = Math.max(0, A.vx * nx + A.vz * nz + J * ia), pb = Math.max(0, -(B.vx * nx + B.vz * nz) + J * ib);
    const drive = pa + pb + 1e-3;
    const relSp = Math.hypot(rvx, rvz) + 1e-6;
    const headOn = impact / relSp;
    const base = DMG_K * Math.pow(impact, 1.3) * (0.35 + 0.65 * headOn);
    const ss = A.spin + B.spin + 1e-3;
    const dmg = (att: Body, def: Body, share: number) =>
      Math.min(0.22, base * (0.5 + att.stats.attack * (att.dashT > 0 ? 1.3 : 1)) / (0.5 + def.stats.defense * (def.guard ? 1.4 : 1))
        * (0.3 + 1.4 * share) * (0.6 + 0.8 * att.spin / ss));
    const dB = dmg(A, B, pa / drive), dA = dmg(B, A, pb / drive);
    A.spin -= dA; B.spin -= dB;
    A.damageTaken += dA; B.damageTaken += dB; A.damageDealt += dB; B.damageDealt += dA;
    A.hitWobble = Math.min(0.5, A.hitWobble + dA * 1.5); B.hitWobble = Math.min(0.5, B.hitWobble + dB * 1.5);
    A.lastHitBy = B.idx; A.lastHitT = w.t; B.lastHitBy = A.idx; B.lastHitT = w.t;
    const key = A.idx * 64 + B.idx;
    const meaningful = impact > 0.8;
    if (meaningful && w.t - (this.pairCd.get(key) ?? -1) > 0.15) {
      this.pairCd.set(key, w.t);
      A.collisions++; B.collisions++;
      const intensity = Math.min(1, (impact - 0.5) / 6 + (dA + dB) * 1.5);
      this.emit({ t: r3(w.t), type: 'collision', a: A.idx, b: B.idx, intensity: r3(intensity), x: r3((A.x + B.x) / 2), z: r3((A.z + B.z) / 2) });
      if (intensity >= 0.7) this.highlights.push({ t: r3(w.t), label: `Big hit: ${A.spec.name} vs ${B.spec.name}`, intensity: r3(intensity) });
    }
    // burst checks
    for (const [v, dv] of [[B, dB], [A, dA]] as [Body, number][]) {
      if (v.alive && dv > BURST_MIN_DMG && v.spin < 0.4) {
        const p = Math.min(0.3, dv * BURST_K * (1 - v.stats.burstResist) * (1 - v.spin));
        if (w.rng() < p) this.ko(v, 'burst');
      }
    }
  }

  private ko(b: Body, kind: KOKind) {
    const w = this.w;
    if (!b.alive) return;
    b.alive = false; b.koKind = kind; b.koTime = r3(w.t);
    b.spin = Math.max(0, b.spin); b.guard = false;
    const byIdx = b.lastHitBy >= 0 && w.t - b.lastHitT < 3 && w.bodies[b.lastHitBy].team !== b.team ? b.lastHitBy : null;
    const pts = KO_POINTS[kind];
    if (w.teams === 2) w.scores[1 - b.team] += pts;
    else if (byIdx !== null) w.scores[w.bodies[byIdx].team] += pts;
    if (byIdx !== null) w.bodies[byIdx].elims++;
    this.emit({ t: r3(w.t), type: 'ko', a: b.idx, by: byIdx, kind, x: r3(b.x), z: r3(b.z) });
    const label = kind === 'ring-out' ? 'Ring out' : kind === 'burst' ? 'Burst' : 'Spin out';
    this.highlights.push({ t: r3(w.t), label: `${label}: ${b.spec.name}${byIdx !== null ? ` by ${w.bodies[byIdx].spec.name}` : ''}`, intensity: kind === 'burst' ? 1 : kind === 'ring-out' ? 0.9 : 0.75 });
    this.lastKoT = w.t;
  }

  private checkEnd() {
    const w = this.w;
    const aliveTeams = new Set<number>();
    for (const b of w.bodies) if (b.alive) aliveTeams.add(b.team);
    const totalTeams = new Set(w.bodies.map((b) => b.team)).size;
    if (totalTeams >= 2 && aliveTeams.size <= 1) {
      this.endReason = w.teams === 2 ? 'team-wipe' : 'last-standing';
      const winner = aliveTeams.size === 1 ? [...aliveTeams][0] : this.tieBreak();
      this.finalize(winner);
    } else if (w.t >= w.timeLimit - 1e-9) {
      this.endReason = 'time';
      this.finalize(this.tieBreak());
    }
  }

  private tieBreak(): number | null {
    const w = this.w;
    const best = (vals: number[], eps: number): number | null => {
      let bi = -1, bv = -Infinity, tie = false;
      vals.forEach((v, i) => { if (v > bv + eps) { bv = v; bi = i; tie = false; } else if (Math.abs(v - bv) <= eps) tie = true; });
      return tie || bi < 0 ? null : bi;
    };
    const byPts = best(w.scores, 1e-9);
    if (byPts !== null) return byPts;
    const maxPts = Math.max(...w.scores);
    const spins = w.scores.map((s, team) => (s === maxPts ? w.bodies.filter((b) => b.alive && b.team === team).reduce((a, b) => a + b.spin, 0) : -1));
    return best(spins, 1e-6);
  }

  private finalize(winner: number | null) {
    const w = this.w;
    const lastFrame = this.frame();
    if (this.stepCount % FRAME_EVERY !== 0 || this.frames.length === 0) this.frames.push(lastFrame);
    else this.frames[this.frames.length - 1] = lastFrame;
    const reason = this.endReason ?? 'time';
    this.emit({ t: r3(w.t), type: 'end', reason });
    if (this.lastKoT >= 0 && reason !== 'time') {
      const h = [...this.highlights].reverse().find((x) => Math.abs(x.t - r3(this.lastKoT)) < 1e-9 && x.intensity >= 0.75);
      if (h) h.label = `Final KO: ${h.label}`;
    }
    const agentStats: AgentMatchStats[] = w.bodies.map((b) => ({
      agentId: b.spec.id, team: b.team, survived: b.alive, koKind: b.koKind, koTime: b.koTime,
      eliminations: b.elims, damageDealt: r3(b.damageDealt), damageTaken: r3(b.damageTaken),
      collisions: b.collisions, dashes: b.dashes, finalSpin: r3(Math.max(0, b.spin)),
      energyEfficiency: r3(b.damageDealt / (b.damageDealt + b.energySpent + 0.01)),
    }));
    const stateStr = [r3(w.t), w.scores.join(','), winner, ...w.bodies.map((b) => `${r3(b.x)},${r3(b.z)},${r3(b.spin)},${b.alive ? 1 : 0},${b.koKind}`), this.events.length].join('|');
    this.result = {
      winnerTeam: winner, reason: winner === null ? 'draw' : reason, teamScores: [...w.scores], duration: r3(w.t),
      agentStats, checksum: fnv1a(stateStr),
    };
  }

  /** Runs to completion (if needed) and returns the full Replay. */
  finish(): Replay {
    let guard = 0;
    while (!this.result && guard++ < 1e6) this.step();
    return {
      rulesVersion: RULES_VERSION,
      config: { ...this.config, rulesVersion: this.config.rulesVersion ?? RULES_VERSION },
      agents: this.w.bodies.map((b) => ({
        id: b.spec.id, name: b.spec.name, ownerName: b.spec.ownerName, team: b.team, top: b.spec.top,
        preset: b.spec.strategy.preset, stats: b.stats,
      })),
      hz: REPLAY_HZ,
      frames: this.frames,
      events: this.events,
      highlights: this.highlights.slice().sort((a, b) => a.t - b.t),
      result: this.result!,
    };
  }
}

/** Avoid float drift accumulating in time (keeps t exact on the 1/60 grid). */
function r3k(t: number) { return Math.round(t * SIM_HZ) / SIM_HZ; }

export function runMatch(config: MatchConfig, agents: AgentSpec[]): Replay {
  return new MatchSim(config, agents).finish();
}

/** Interpolated frame at time t (seconds). Alive flags and spin angle are not linearly blended naively. */
export function sampleReplayFrame(replay: Replay, t: number): number[] {
  const fr = replay.frames;
  if (!fr.length) return [];
  const pos = Math.max(0, t) * (replay.hz || REPLAY_HZ);
  const i = Math.floor(pos);
  if (i >= fr.length - 1) return fr[fr.length - 1].slice();
  const a = fr[i], b = fr[i + 1], k = pos - i;
  const out = new Array<number>(a.length);
  for (let j = 0; j < a.length; j++) {
    const f = j % FRAME_STRIDE;
    if (f === 8) out[j] = k < 1 ? a[j] : b[j];
    else if (f === 2) {
      let d = b[j] - a[j];
      if (d < 0) d += TWO_PI; // spin is always forward
      out[j] = (a[j] + d * k) % TWO_PI;
    } else out[j] = a[j] + (b[j] - a[j]) * k;
  }
  return out;
}
