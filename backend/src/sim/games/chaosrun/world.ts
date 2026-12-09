/**
 * KNOCKDOWN DASH (id chaosrun) world: round flow, runner physics and the built in AUTOPILOT that executes plans.
 * Agents never steer frame by frame: a plan {lane, pace, ability, waitAt, depth} stays in effect and the autopilot
 * turns it into motion every physics step (30 Hz), including obstacle timing for the `careful` pace and the armed
 * ability trigger. Everything here is deterministic (no Math.random, fixed iteration order).
 */
import { mulberry32, type Rng } from '../../rng';
import {
  beltAt, beltSpeed, bridgeAt, bridgeRoll, fanAt, finalRadius, generateCourse, gustAt, tideAt, tideFlooded, gridAt, laserHits, nextRing, pendulumVX, pendulumX, rotorAngle, roundPlan,
  segmentAt, sweeperAngle, sweeperOmega, tileIndex, tileStateAt,
} from './course';
import {
  CR_COUNTDOWN_SEC, CR_DASH_CHARGES, CR_DASH_COOLDOWN, CR_DASH_SEC, CR_DASH_SPEED, CR_END_SEC, CR_FALL_Y, CR_FINAL_CAP, CR_FRAME_DEFS,
  CR_GO_SPEED, CR_GRAVITY, CR_INTRO_SEC, CR_JUMP_COOLDOWN, CR_JUMP_VY, CR_RACE_CAP, CR_RADIUS, CR_RESPAWN_SEC, CR_RESULTS_SEC,
  CR_SHIELD_CHARGES, CR_SHIELD_SEC, CR_SIM_HZ, CR_SPRINT_SPEED, CR_STAMINA_DRAIN, CR_STAMINA_REGEN, CR_STAMINA_REST, CR_STUMBLE_SEC,
  CR_STUN_SEC, CR_TILE_CRACK_SEC, CHAOSRUN_FRAME_STRIDE, CrPhase, CrState,
  type ChaosRunLoadout, type ChaosRunPlan, type ChaosRunStrategy, type CrCourse, type CrFrameDef, type CrRoundPlan,
} from './types';

export const DT = 1 / CR_SIM_HZ;
const R = CR_RADIUS;
const r2 = (v: number) => Math.round(v * 100) / 100 || 0;
const r3 = (v: number) => Math.round(v * 1000) / 1000 || 0;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

export const DEFAULT_PLAN: ChaosRunPlan = { lane: 0, pace: 'go', ability: 'jump', waitAt: null, depth: 0 };

export interface Runner {
  idx: number; name: string; team: number; cfg: ChaosRunLoadout; fd: CrFrameDef; strat: ChaosRunStrategy;
  inRound: boolean; qualified: boolean; order: number; qualifyT: number;
  out: boolean; outRound: number; outRank: number; outT: number; dropping: boolean;
  x: number; y: number; z: number; vx: number; vy: number; vz: number; yaw: number; grounded: boolean;
  stun: number; stumble: number; respawnT: number; dashT: number; dashCd: number; jumpCd: number;
  dashCharges: number; shieldCharges: number; shieldT: number; stamina: number; sprinting: boolean; waiting: boolean;
  bestZ: number; hitCd: number; lastHit: { kind: string; t: number; by: number } | null;
  plan: ChaosRunPlan; planT: number; extPlan: boolean;
  laneBias: number;
  // stats
  falls: number; hits: number; zaps: number; jumps: number; dashes: number; shields: number; blocks: number; bumps: number;
  shoves: number; pushOffs: number; roundsQualified: number; distance: number; sprintTime: number; waitTime: number; finalSurvived: number;
}

export interface Highlight { t: number; label: string; intensity: number }
export interface CrEvent { t: number; type: string; [k: string]: unknown }

export class ChaosWorld {
  t = 0;
  step = 0;
  runners: Runner[];
  plan: CrRoundPlan[];
  courses: CrCourse[];
  round = 0;
  phase: CrPhase = CrPhase.Intro;
  phaseStart = 0;
  goT = 0;
  goTimes: number[] = [];
  qualifiedCount = 0;
  /** final: slots in the order they fell */
  finalOut: number[] = [];
  winner = -1;
  ended: string | null = null;
  /** crack times per grid of the current course: key gridId*1000 + tile */
  cracks = new Map<number, number>();
  ringsDropped = 0;
  events: CrEvent[] = [];
  pending: CrEvent[] = [];
  highlights: Highlight[] = [];
  private rng: Rng;

  constructor(public seed: number, ps: { name: string; team: number; cfg: ChaosRunLoadout; strat: ChaosRunStrategy }[]) {
    this.rng = mulberry32(((seed >>> 0) ^ 0xc4a05) >>> 0);
    this.plan = roundPlan(ps.length, seed);
    this.courses = this.plan.map((p) => generateCourse(seed, p));
    this.runners = ps.map((p, i) => ({
      idx: i, name: p.name, team: p.team, cfg: p.cfg, fd: CR_FRAME_DEFS[p.cfg.frame] ?? CR_FRAME_DEFS.strider, strat: p.strat,
      inRound: true, qualified: false, order: 0, qualifyT: -1, out: false, outRound: -1, outRank: 0, outT: -1, dropping: false,
      x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, grounded: true,
      stun: 0, stumble: 0, respawnT: 0, dashT: 0, dashCd: 0, jumpCd: 0, dashCharges: CR_DASH_CHARGES, shieldCharges: CR_SHIELD_CHARGES, shieldT: 0,
      stamina: 1, sprinting: false, waiting: false, bestZ: -10, hitCd: 0, lastHit: null,
      plan: { ...DEFAULT_PLAN }, planT: -1e9, extPlan: false, laneBias: 0,
      falls: 0, hits: 0, zaps: 0, jumps: 0, dashes: 0, shields: 0, blocks: 0, bumps: 0, shoves: 0, pushOffs: 0, roundsQualified: 0,
      distance: 0, sprintTime: 0, waitTime: 0, finalSurvived: 0,
    }));
    this.startRound(0);
  }

  get course(): CrCourse { return this.courses[this.round]; }
  get roundPlan(): CrRoundPlan { return this.plan[this.round]; }
  get isFinal() { return this.course.type === 'final'; }

  emit(e: CrEvent) { this.events.push(e); this.pending.push(e); }
  hl(label: string, intensity: number) { this.highlights.push({ t: r3(this.t), label, intensity }); }

  /* ---------------------------------------------------------------- round flow */
  private startRound(k: number) {
    this.round = k;
    this.phase = CrPhase.Intro;
    this.phaseStart = this.t;
    this.qualifiedCount = 0;
    this.cracks.clear();
    this.ringsDropped = 0;
    const entrants = this.runners.filter((r) => !r.out);
    // fair grid: seeded shuffle each round
    const order = entrants.map((r) => r.idx);
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(this.rng() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    const c = this.course;
    order.forEach((slot, k2) => {
      const r = this.runners[slot];
      Object.assign(r, {
        inRound: true, qualified: false, order: 0, qualifyT: -1, vx: 0, vy: 0, vz: 0, grounded: true, stun: 0, stumble: 0, respawnT: 0,
        dashT: 0, dashCd: 0, jumpCd: 0, dashCharges: CR_DASH_CHARGES, shieldCharges: CR_SHIELD_CHARGES, shieldT: 0, stamina: 1,
        sprinting: false, waiting: false, hitCd: 0, lastHit: null, laneBias: r2((this.rng() - 0.5) * 0.6), y: 0,
      });
      r.plan = { ...r.plan, waitAt: null };
      if (c.type === 'final') {
        const a = (k2 / order.length) * Math.PI * 2 + 0.3;
        r.x = r2(Math.sin(a) * 6.5); r.z = r2(Math.cos(a) * 6.5);
        r.yaw = Math.atan2(-r.x, -r.z);
      } else {
        const perRow = 4;
        r.x = r2(-4.5 + (k2 % perRow) * 3 + ((Math.floor(k2 / perRow) % 2) ? 1.5 : 0) - 0.75);
        r.z = r2(-1.2 - Math.floor(k2 / perRow) * 1.9);
        r.yaw = 0;
      }
      r.bestZ = r.z;
    });
    for (const r of this.runners) if (r.out) r.inRound = false;
    this.emit({
      t: r3(this.t), type: 'round', round: k, kind: c.type, label: c.label, quota: this.roundPlan.quota, entrants: order.slice().sort((a, b) => a - b),
      grid: order, of: this.plan.length,
    });
  }

  private go() {
    this.goT = this.t;
    this.goTimes[this.round] = r3(this.t);
    this.phase = this.isFinal ? CrPhase.Final : CrPhase.Race;
    this.phaseStart = this.t;
    this.emit({ t: r3(this.t), type: 'go', round: this.round });
    if (this.isFinal) this.hl('Final showdown', 0.8);
  }

  private endRace() {
    const c = this.course;
    const quota = this.roundPlan.quota;
    const racing = this.runners.filter((r) => r.inRound && !r.qualified);
    racing.sort((a, b) => b.bestZ - a.bestZ || a.idx - b.idx);
    // time cap: fill the remaining spots by progress
    for (const r of racing) {
      if (this.qualifiedCount >= quota) break;
      this.qualify(r, 'progress');
    }
    const eliminated = racing.filter((r) => !r.qualified);
    eliminated.forEach((r, i) => {
      r.out = true; r.outRound = this.round; r.outRank = i; r.outT = r3(this.t); r.dropping = true;
      r.respawnT = 0; r.stun = 0;
      this.emit({ t: r3(this.t), type: 'knockout', slot: r.idx, round: this.round, rank: this.qualifiedCount + i + 1, progress: r2(Math.max(0, r.bestZ) / c.length) });
    });
    this.emit({ t: r3(this.t), type: 'round_end', round: this.round, qualified: this.runners.filter((r) => r.qualified).sort((a, b) => a.order - b.order).map((r) => r.idx), eliminated: eliminated.map((r) => r.idx) });
    this.phase = CrPhase.Results;
    this.phaseStart = this.t;
  }

  private qualify(r: Runner, reason: 'finish' | 'progress') {
    r.qualified = true;
    r.order = ++this.qualifiedCount;
    r.qualifyT = r3(this.t);
    r.roundsQualified++;
    r.stun = 0; r.dashT = 0;
    this.emit({ t: r3(this.t), type: 'qualify', slot: r.idx, round: this.round, order: r.order, time: r2(this.t - this.goT), reason, last: r.order === this.roundPlan.quota });
    const quota = this.roundPlan.quota;
    if (reason === 'finish' && r.order === quota) {
      // photo finish: the next runner is right behind
      const next = this.runners.filter((o) => o.inRound && !o.qualified && o.respawnT <= 0).sort((a, b) => b.z - a.z)[0];
      if (next && this.course.length - next.z < 1.6) this.hl(`Photo finish: ${r.name} takes the last spot`, 0.85);
      else this.hl(`${r.name} grabs the last qualifying spot`, 0.55);
    }
    if (reason === 'finish' && this.t - this.goT > CR_RACE_CAP - 4) this.hl(`Last second save: ${r.name} qualifies`, 0.6);
  }

  private endFinal() {
    const alive = this.runners.filter((r) => r.inRound && !r.out);
    alive.sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z) || a.idx - b.idx);
    let win = alive[0];
    if (!win) {
      // the last two fell in the same instant: the later faller (deterministic: last in the list) wins
      win = this.runners[this.finalOut.pop()!];
      Object.assign(win, { out: false, dropping: false, x: 0, z: 0, y: 0, vx: 0, vy: 0, vz: 0, grounded: true });
      this.events = this.events.filter((e) => !(e.type === 'knockout' && e.slot === win.idx && e.round === this.round));
      this.pending = this.pending.filter((e) => !(e.type === 'knockout' && e.slot === win.idx && e.round === this.round));
    }
    this.winner = win.idx;
    // cap: everyone but the winner is out now (closest to the centre ranks higher)
    for (let i = alive.length - 1; i >= 1; i--) {
      const r = alive[i];
      r.out = true; r.outRound = this.round; r.outT = r3(this.t); r.outRank = 0;
      this.finalOut.push(r.idx);
    }
    win.qualified = true; win.order = 1;
    this.emit({ t: r3(this.t), type: 'winner', slot: win.idx, reason: alive.length > 1 ? 'final_time_cap' : 'last_robot_standing' });
    this.hl(`${win.name} wins Knockdown Dash`, 1);
    this.phase = CrPhase.Ended;
    this.phaseStart = this.t;
  }

  /* ---------------------------------------------------------------- stepping */
  tick() {
    this.t = this.step / CR_SIM_HZ + DT;
    this.step++;
    const pt = this.t - this.phaseStart;
    switch (this.phase) {
      case CrPhase.Intro: if (pt >= CR_INTRO_SEC - 1e-9) { this.phase = CrPhase.Countdown; this.phaseStart = this.t; this.emit({ t: r3(this.t), type: 'countdown', round: this.round }); } break;
      case CrPhase.Countdown: if (pt >= CR_COUNTDOWN_SEC - 1e-9) this.go(); break;
      case CrPhase.Race:
        this.physics();
        if (this.qualifiedCount >= this.roundPlan.quota || this.t - this.goT >= CR_RACE_CAP) this.endRace();
        break;
      case CrPhase.Final: {
        this.dropRings();
        this.physics();
        const alive = this.runners.filter((r) => r.inRound && !r.out);
        if (alive.length <= 1 || this.t - this.goT >= CR_FINAL_CAP) this.endFinal();
        break;
      }
      case CrPhase.Results:
        this.settle();
        if (pt >= CR_RESULTS_SEC - 1e-9) this.startRound(this.round + 1);
        break;
      case CrPhase.Ended:
        this.settle();
        if (pt >= CR_END_SEC - 1e-9) this.ended = 'complete';
        break;
    }
  }

  /** results / end: qualified runners walk to their podium spot, the eliminated drop through trapdoors */
  private settle() {
    for (const r of this.runners) {
      if (r.dropping) {
        r.vy -= CR_GRAVITY * DT * 0.6; r.y += r.vy * DT;
        if (r.y < -9) { r.dropping = false; }
      } else if (r.inRound && r.qualified && !this.isFinal) this.toPodium(r);
    }
  }

  private toPodium(r: Runner) {
    const c = this.course;
    const k = r.order - 1;
    const tx = -5 + (k % 6) * 2, tz = c.length + 4 + Math.floor(k / 6) * 2.2;
    const dx = tx - r.x, dz = tz - r.z, d = Math.hypot(dx, dz);
    if (d > 0.15) {
      const s = Math.min(3.2, d * 2);
      r.vx = (dx / d) * s; r.vz = (dz / d) * s;
      r.x += r.vx * DT; r.z += r.vz * DT; r.yaw = Math.atan2(r.vx, r.vz);
    } else { r.vx = 0; r.vz = 0; r.yaw += (Math.PI - wrap(r.yaw)) * 0.05; }
    r.y = 0; r.grounded = true;
  }

  private dropRings() {
    const f = this.course.final!;
    while (this.ringsDropped < f.rings.length && this.t >= this.goT + f.rings[this.ringsDropped].at) {
      const ring = f.rings[this.ringsDropped];
      this.emit({ t: r3(this.t), type: 'ring', round: this.round, i: this.ringsDropped, r: ring.rIn });
      this.ringsDropped++;
    }
  }

  /* ---------------------------------------------------------------- floor */
  /** floor height under (x, z) or null for void */
  floorAt(x: number, z: number, t = this.t): number | null {
    const c = this.course;
    if (c.final) {
      const rad = finalRadius(c.final, this.goT, t);
      return Math.hypot(x, z) <= rad ? 0 : null;
    }
    const seg = segmentAt(c, z);
    if (!seg) return null;
    if (seg.kind === 'floor') {
      const g = gridAt(c, z);
      if (!g) return Math.abs(x) <= seg.hw ? 0 : null;
      const i = tileIndex(g, x, z);
      if (i < 0) return null;
      return tileStateAt(this.cracks.get(g.id * 1000 + i), t, CR_TILE_CRACK_SEC) === 'gone' ? null : 0;
    }
    if (Math.abs(x) > seg.hw) return null;
    if (seg.kind === 'tide') {
      const tb = tideAt(c, z);
      if (tb && tideFlooded(tb, t)) return null; // flooded basin: no footing, you are swept under
    }
    if (seg.kind === 'bridge') {
      const b = bridgeAt(c, z);
      if (b) return -x * Math.sin(bridgeRoll(b, t)); // + roll tips the right (+x) side down; runners slide that way
    }
    return 0;
  }

  /** which hazard (if any) touches a runner at (x, z) with feet height yRel above the floor at time t */
  hazardAt(x: number, z: number, yRel: number, t: number, ignoreJumpable = false): { kind: string; id: number; vx: number; vz: number } | null {
    const c = this.course;
    if (c.final) {
      for (let k = 0; k < 2; k++) {
        const a = sweeperAngle(c.final, this.goT, t, k);
        if (a === null) continue;
        if (ignoreJumpable || yRel > 0.55) continue;
        const L = finalRadius(c.final, this.goT, t);
        const hit = armHit(0, 0, a, L, x, z);
        if (hit !== null) {
          const om = sweeperOmega(c.final, this.goT, t, k);
          return { kind: 'sweeper', id: k, vx: om * Math.cos(a) * hit, vz: -om * Math.sin(a) * hit };
        }
      }
      return null;
    }
    for (const p of c.pendulums) {
      if (Math.abs(z - p.z) > p.hz + R) continue;
      const px = pendulumX(p, t);
      if (Math.abs(x - px) < p.hx + R && yRel < 2) return { kind: 'hammer', id: p.id, vx: pendulumVX(p, t), vz: 0 };
    }
    for (const ro of c.rotors) {
      if (Math.abs(z - ro.z) > ro.r + R || ignoreJumpable || yRel > 0.55) continue;
      const a = rotorAngle(ro, t);
      const hit = armHit(ro.x, ro.z, a, ro.r, x, z);
      if (hit !== null) return { kind: 'spinner', id: ro.id, vx: ro.omega * Math.cos(a) * hit, vz: -ro.omega * Math.sin(a) * hit };
    }
    for (const l of c.lasers) {
      if (Math.abs(z - l.z) > R + 0.12) continue;
      if (l.mode === 'low' && ignoreJumpable) continue;
      if (laserHits(l, x, yRel, t)) return { kind: 'laser', id: l.id, vx: 0, vz: 0 };
    }
    return null;
  }

  /* ---------------------------------------------------------------- physics */
  private physics() {
    const c = this.course;
    const fin = !!c.final;
    const act = this.runners.filter((r) => r.inRound && !r.out && !(r.qualified && !fin));
    for (const r of this.runners) if (r.inRound && r.qualified && !fin) this.toPodium(r);
    for (const r of act) this.stepRunner(r, fin);
    this.collide(act);
    for (const r of act) this.postStep(r, fin);
  }

  private stepRunner(r: Runner, fin: boolean) {
    r.hitCd = Math.max(0, r.hitCd - DT);
    r.jumpCd = Math.max(0, r.jumpCd - DT);
    r.dashCd = Math.max(0, r.dashCd - DT);
    r.shieldT = Math.max(0, r.shieldT - DT);
    if (r.respawnT > 0) {
      r.respawnT -= DT;
      if (r.respawnT <= 0) this.respawn(r);
      return;
    }
    const ctl = this.autopilot(r, fin);
    // abilities
    if (ctl.jump && r.grounded && r.jumpCd <= 0 && r.stun <= 0) {
      r.vy = CR_JUMP_VY * r.fd.jump; r.grounded = false; r.jumpCd = CR_JUMP_COOLDOWN; r.jumps++;
      const sp = Math.hypot(r.vx, r.vz);
      if (sp > 0.5) { r.vx *= 1.08; r.vz *= 1.08; } else if (!fin) r.vz = Math.max(r.vz, 2.5);
    }
    if (ctl.dash && r.dashCharges > 0 && r.dashCd <= 0 && r.stun <= 0) {
      r.dashCharges--; r.dashCd = CR_DASH_COOLDOWN; r.dashT = CR_DASH_SEC; r.dashes++;
      this.emit({ t: r3(this.t), type: 'dash', slot: r.idx });
    }
    if (ctl.shield && r.shieldCharges > 0 && r.shieldT <= 0) {
      r.shieldCharges--; r.shieldT = CR_SHIELD_SEC; r.shields++;
      this.emit({ t: r3(this.t), type: 'shield', slot: r.idx });
    }
    // stamina
    const wantSprint = ctl.sprint && r.stamina > 0.02;
    r.sprinting = wantSprint && Math.hypot(ctl.vx, ctl.vz) > CR_GO_SPEED * 0.9;
    if (r.sprinting) { r.stamina = Math.max(0, r.stamina - CR_STAMINA_DRAIN * DT); r.sprintTime += DT; }
    else r.stamina = Math.min(1, r.stamina + (ctl.wait ? CR_STAMINA_REST : CR_STAMINA_REGEN) * DT);
    r.waiting = ctl.wait;
    if (ctl.wait) r.waitTime += DT;
    // movement
    let dvx = ctl.vx, dvz = ctl.vz;
    if (r.stun > 0) { r.stun -= DT; dvx = 0; dvz = 0; }
    if (r.dashT > 0) {
      r.dashT -= DT;
      const d = Math.hypot(dvx, dvz) || 1;
      const dir = fin ? [dvx / d, dvz / d] : [dvx / d * 0.4, 1];
      const n = Math.hypot(dir[0], dir[1]) || 1;
      dvx = (dir[0] / n) * CR_DASH_SPEED; dvz = (dir[1] / n) * CR_DASH_SPEED;
    }
    const acc = r.grounded ? (r.stumble > 0 ? 8 : r.dashT > 0 ? 40 : 16) : 2.5;
    r.stumble = Math.max(0, r.stumble - DT);
    let ax = dvx - r.vx, az = dvz - r.vz;
    const am = Math.hypot(ax, az), lim = acc * DT;
    if (am > lim) { ax *= lim / am; az *= lim / am; }
    const onBridge = r.grounded && !fin ? bridgeAt(this.course, r.z) : null;
    // rolling bridge: limited lateral grip, the low side pulls (a shield anchors you)
    if (onBridge && r.shieldT <= 0) ax = clamp(ax, -7 * DT, 7 * DT);
    // wind tunnel: a gust cuts lateral grip and pushes toward one edge (a shield anchors you)
    const fan = fin ? null : fanAt(this.course, r.z);
    const gust = fan && r.shieldT <= 0 ? gustAt(fan, this.t) : 0;
    if (gust > 0) { const gl = (r.grounded ? 16 - 11.5 * gust : 2.5) * DT; ax = clamp(ax, -gl, gl); }
    r.vx += ax; r.vz += az;
    if (onBridge && r.shieldT <= 0) r.vx += 14 * Math.sin(bridgeRoll(onBridge, this.t)) * DT;
    if (fan && gust > 0) {
      r.vx += fan.dir * fan.force * gust * DT;
      const keep = r.lastHit && r.lastHit.kind !== 'wind' && this.t - r.lastHit.t < 2.6;
      if (gust > 0.3 && !keep) r.lastHit = { kind: 'wind', t: this.t, by: -1 };
    }
    if (!r.grounded) r.vy -= CR_GRAVITY * DT;
    const ox = r.x, oz = r.z;
    r.x += r.vx * DT; r.y += r.vy * DT; r.z += r.vz * DT;
    r.distance += Math.hypot(r.x - ox, r.z - oz);
    // conveyor belts carry whoever stands on them (forward or backward)
    if (!fin && r.grounded) { const bt = beltAt(this.course, r.x, r.z); if (bt) r.z += beltSpeed(bt, this.t) * DT; }
  }

  private postStep(r: Runner, fin: boolean) {
    if (r.respawnT > 0 || r.out) return;
    const c = this.course;
    if (!fin) {
      const seg = segmentAt(c, r.z);
      if (seg?.rail && Math.abs(r.x) > seg.hw - R) { r.x = Math.sign(r.x) * (seg.hw - R); r.vx *= -0.2; }
      if (r.z < -9.6) { r.z = -9.6; r.vz = Math.max(0, r.vz); }
    }
    const fy = this.floorAt(r.x, r.z);
    if (r.grounded) {
      if (fy === null) { r.grounded = false; r.vy = Math.min(r.vy, 0); }
      else r.y = fy;
    } else if (fy !== null && r.y <= fy + 0.02 && r.vy <= 0 && r.y > fy - 0.7) {
      r.y = fy; r.vy = 0; r.grounded = true;
    }
    // falling floor: standing on a solid tile cracks it
    if (r.grounded && !fin) {
      const g = gridAt(c, r.z);
      if (g) {
        const i = tileIndex(g, r.x, r.z);
        const key = g.id * 1000 + i;
        if (i >= 0 && tileStateAt(this.cracks.get(key), this.t, CR_TILE_CRACK_SEC) === 'solid') {
          this.cracks.set(key, r3(this.t));
          this.emit({ t: r3(this.t), type: 'tile', grid: g.id, i });
        }
      }
    }
    // hazards
    if (r.hitCd <= 0) {
      const yRel = r.y - (fy ?? 0);
      const h = this.hazardAt(r.x, r.z, yRel, this.t);
      if (h) this.hit(r, h);
    }
    if (r.y < CR_FALL_Y) this.fell(r, fin);
    if (!fin) {
      if (r.respawnT <= 0) r.bestZ = Math.max(r.bestZ, r.z);
      if (r.z >= c.length && !r.qualified && r.respawnT <= 0) this.qualify(r, 'finish');
    }
    const sp = Math.hypot(r.vx, r.vz);
    if (sp > 0.4 && r.stun <= 0) r.yaw += wrap(Math.atan2(r.vx, r.vz) - r.yaw) * Math.min(1, DT * 10);
  }

  private hit(r: Runner, h: { kind: string; id: number; vx: number; vz: number }) {
    r.hitCd = h.kind === 'laser' ? 1.0 : 0.7;
    if (r.shieldT > 0) {
      r.shieldT = 0; r.blocks++;
      this.emit({ t: r3(this.t), type: 'block', slot: r.idx, kind: h.kind });
      const edge = this.course.final ? Math.hypot(r.x, r.z) > finalRadius(this.course.final, this.goT, this.t) - 1.6 : !segmentAt(this.course, r.z)?.rail && Math.abs(r.x) > (segmentAt(this.course, r.z)?.hw ?? 9) - 1.4;
      if (edge) this.hl(`Last second save: ${r.name} shields at the edge`, 0.6);
      return;
    }
    const m = r.fd.mass;
    if (h.kind === 'laser') {
      r.zaps++;
      r.stun = CR_STUN_SEC; r.vz = -1.8; r.vx *= 0.3; r.vy = 1.4; r.grounded = false; r.dashT = 0;
      r.hitCd = CR_STUN_SEC + 1.1; // brief immunity so a zap costs time, never traps you
      r.lastHit = { kind: 'laser', t: this.t, by: -1 };
      this.emit({ t: r3(this.t), type: 'zap', slot: r.idx, id: h.id });
      return;
    }
    r.hits++;
    let kx = h.vx, kz = h.vz;
    const sp = Math.hypot(kx, kz);
    if (sp < 0.5) { kx = Math.sign(r.x || 1); kz = 0; }
    const n = Math.hypot(kx, kz) || 1;
    const power = (h.kind === 'hammer' ? 3.6 + 0.42 * sp : h.kind === 'sweeper' ? 2.6 + 0.35 * sp : 3.0 + 0.45 * sp) / m;
    r.vx = (kx / n) * power; r.vz = (kz / n) * power * 0.7 - (h.kind === 'hammer' ? 0.8 : 0); r.vy = 3.0; r.grounded = false;
    r.stumble = CR_STUMBLE_SEC; r.stun = 0.35; r.dashT = 0;
    r.lastHit = { kind: h.kind, t: this.t, by: -1 };
    this.emit({ t: r3(this.t), type: 'hit', slot: r.idx, kind: h.kind, id: h.id, power: r2(power) });
  }

  private fell(r: Runner, fin: boolean) {
    r.falls++;
    const recent = r.lastHit && this.t - r.lastHit.t < 2.6 ? r.lastHit : null;
    const cause = recent ? (recent.kind === 'push' ? 'push' : recent.kind) : !fin && tideAt(this.course, r.z) ? 'tide' : 'edge';
    const by = recent && recent.by >= 0 ? recent.by : undefined;
    this.emit({ t: r3(this.t), type: 'fall', slot: r.idx, round: this.round, cause, ...(by !== undefined ? { by } : {}), final: fin });
    if (by !== undefined) this.runners[by].pushOffs++;
    if (fin) {
      r.out = true; r.outRound = this.round; r.outT = r3(this.t); r.dropping = true; r.respawnT = 0;
      this.finalOut.push(r.idx);
      const left = this.runners.filter((o) => o.inRound && !o.out).length;
      r.finalSurvived = r2(this.t - this.goT);
      if (cause !== 'edge') this.hl(`${r.name} knocked out of the final by ${cause === 'push' ? this.runners[by!].name : 'the sweeper'}`, 0.8);
      if (left === 2) this.hl('Last two standing', 0.9);
      this.emit({ t: r3(this.t), type: 'knockout', slot: r.idx, round: this.round, rank: left + 1 });
      return;
    }
    if (cause === 'hammer' || cause === 'spinner') this.hl(`${r.name} hammered off the course`, 0.7);
    else if (cause === 'push') this.hl(`${this.runners[by!].name} shoves ${r.name} off the edge`, 0.75);
    r.respawnT = CR_RESPAWN_SEC;
    r.vx = 0; r.vz = 0; r.vy = 0; r.stun = 0; r.dashT = 0;
  }

  private respawn(r: Runner) {
    const c = this.course;
    let cp = -2;
    for (const z of c.checkpoints) if (z <= r.bestZ + 0.01 && z <= r.z + 40) cp = Math.max(cp, z - 1.2);
    // never respawn inside a bridge or a tile grid: checkpoints are section starts on solid pads
    const seg = segmentAt(c, cp);
    const hw = seg ? seg.hw : 4;
    r.x = clamp(((r.idx % 5) - 2) * 1.1, -hw + 0.6, hw - 0.6);
    r.z = cp; r.y = 0; r.vx = 0; r.vy = 0; r.vz = 0; r.grounded = true; r.respawnT = 0; r.yaw = 0;
    r.shieldT = Math.max(r.shieldT, 0.8);
    r.lastHit = null;
    this.emit({ t: r3(this.t), type: 'respawn', slot: r.idx, z: r2(cp) });
  }

  private collide(list: Runner[]) {
    const n = list.length;
    for (let i = 0; i < n; i++) {
      const a = list[i];
      if (a.respawnT > 0) continue;
      for (let j = i + 1; j < n; j++) {
        const b = list[j];
        if (b.respawnT > 0) continue;
        const dx = b.x - a.x, dz = b.z - a.z;
        if (Math.abs(dx) > 2 * R || Math.abs(dz) > 2 * R || Math.abs(a.y - b.y) > 1.2) continue;
        const d = Math.hypot(dx, dz);
        if (d >= 2 * R || d < 1e-6) continue;
        const nx = dx / d, nz = dz / d;
        const ma = a.fd.mass, mb = b.fd.mass;
        const over = 2 * R - d;
        a.x -= nx * over * (mb / (ma + mb)); a.z -= nz * over * (mb / (ma + mb));
        b.x += nx * over * (ma / (ma + mb)); b.z += nz * over * (ma / (ma + mb));
        const rel = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
        if (rel < 0) {
          const jimp = (1.2 * Math.min(4, -rel)) / (1 / ma + 1 / mb);
          a.vx -= (jimp / ma) * nx; a.vz -= (jimp / ma) * nz;
          b.vx += (jimp / mb) * nx; b.vz += (jimp / mb) * nz;
          if (-rel > 2.5) { a.bumps++; b.bumps++; }
        }
        // a dash is a shove
        for (const [p, q, s] of [[a, b, 1], [b, a, -1]] as const) {
          if (p.dashT > 0 && q.hitCd <= 0) {
            if (q.shieldT > 0) { q.shieldT = 0; q.blocks++; q.hitCd = 0.5; this.emit({ t: r3(this.t), type: 'block', slot: q.idx, kind: 'push' }); continue; }
            const pw = 3.4 * p.fd.mass / q.fd.mass;
            q.vx += nx * s * pw; q.vz += nz * s * pw; q.vy = 2.2; q.grounded = false; q.stumble = CR_STUMBLE_SEC; q.hitCd = 1.2;
            q.lastHit = { kind: 'push', t: this.t, by: p.idx };
            p.shoves++;
            this.emit({ t: r3(this.t), type: 'push', slot: p.idx, target: q.idx });
          }
        }
      }
    }
  }

  /* ---------------------------------------------------------------- autopilot */
  /** turns the current plan into desired velocity + ability triggers (deterministic, no rng) */
  autopilot(r: Runner, fin: boolean): { vx: number; vz: number; jump: boolean; dash: boolean; shield: boolean; sprint: boolean; wait: boolean } {
    const p = r.plan;
    const out = { vx: 0, vz: 0, jump: false, dash: false, shield: false, sprint: false, wait: false };
    const sprint = p.pace === 'sprint' && r.stamina > 0.02;
    const speed = (sprint ? CR_SPRINT_SPEED : CR_GO_SPEED) * r.fd.speed;
    out.sprint = sprint;
    if (fin) return this.autopilotFinal(r, out, speed);
    const c = this.course;
    const seg = segmentAt(c, r.z) ?? c.segments[0];
    const segAhead = segmentAt(c, r.z + 3) ?? seg;
    const hw = Math.min(seg.hw, segAhead.hw);
    let tx = clamp(p.lane + (r.extPlan ? 0 : r.laneBias * 0.3), -1, 1) * Math.max(0, hw - 0.75);
    const br = bridgeAt(c, r.z) ?? bridgeAt(c, r.z + 2);
    if (br) tx = clamp(p.lane * 0.3, -1, 1) * Math.max(0, br.hw - 0.6);
    // falling floor: pick the column with intact tiles ahead
    const g = gridAt(c, r.z + 1.5) ?? gridAt(c, r.z + 3.5);
    if (g) tx = this.routeColumn(g, r, tx);
    let vz = speed;
    if (p.pace === 'wait') { vz = 0; out.wait = true; }
    if (p.waitAt !== null && r.z < p.waitAt + 0.05) {
      const lim = Math.max(0, (p.waitAt - r.z) * 2.5);
      if (lim < vz) { vz = lim; if (lim < 0.3) out.wait = true; }
    }
    if (r.z >= c.length) vz = Math.max(vz, CR_GO_SPEED);
    // careful: hold before an obstacle until a clean crossing is predicted
    const armedJump = p.ability === 'jump' && r.jumpCd <= 0.6;
    if (p.pace === 'careful' && vz > 0) {
      const hold = this.carefulHold(r, tx, Math.max(vz, 2), armedJump);
      if (hold !== null) { vz = Math.min(vz, Math.max(0, (hold - r.z) * 2.2)); if (vz < 0.3) out.wait = true; }
    }
    let vx = clamp((tx - r.x) * 2.4, -3.4, 3.4);
    // never walk into the void on purpose
    if (r.grounded && vz > 0.2) {
      const probeZ = r.z + 0.55 + vz * 0.12;
      const probeX = r.x + vx * 0.12;
      if (this.floorAt(probeX, probeZ, this.t + 0.12) === null) {
        const land = this.floorAt(r.x, r.z + 3.0 * r.fd.jump, this.t + 0.6) !== null;
        if (p.ability === 'jump' && r.jumpCd <= 0 && land) out.jump = true;
        else {
          let best: number | null = null;
          for (const off of [1, -1, 2, -2, 3, -3, 4, -4]) {
            const xx = r.x + off * 0.9;
            if (Math.abs(xx) <= hw && this.floorAt(xx, probeZ, this.t + 0.25) !== null) { best = xx; break; }
          }
          if (best !== null) { vx = clamp((best - r.x) * 3, -3.4, 3.4); vz = Math.min(vz, 1.0); }
          else { vz = 0; out.wait = true; }
        }
      }
    }
    // standing on a cracking tile: get off (jump if armed)
    if (r.grounded) {
      const gg = gridAt(c, r.z);
      if (gg) {
        const i = tileIndex(gg, r.x, r.z);
        if (i >= 0 && tileStateAt(this.cracks.get(gg.id * 1000 + i), this.t, CR_TILE_CRACK_SEC) === 'cracking') {
          if (p.ability === 'jump' && r.jumpCd <= 0 && this.floorAt(r.x, r.z + 3, this.t + 0.6) !== null) out.jump = true;
          if (vz < 1.5 && !out.wait) vz = Math.max(vz, 1.5);
        }
      }
    }
    // imminent contact: jump the low ones, shield the rest
    const imminent = this.predictHit(r, vx, vz, 0.42);
    if (imminent) {
      const jumpable = imminent.kind === 'spinner' || imminent.kind === 'sweeper' || (imminent.kind === 'laser' && c.lasers.find((l) => l.id === imminent.id)?.mode === 'low');
      if (p.ability === 'jump' && jumpable && r.jumpCd <= 0) out.jump = true;
      else if (p.ability === 'shield' && r.shieldT <= 0) out.shield = true;
    }
    if (p.ability === 'shield' && br && r.shieldT <= 0 && Math.abs(bridgeRoll(br, this.t)) > 0.3 && bridgeAt(c, r.z)) out.shield = true;
    // dash: clear path ahead and solid floor to land on
    if (p.ability === 'dash' && r.dashCharges > 0 && r.dashCd <= 0 && r.grounded && vz > 1 && !out.wait) {
      if (!this.predictHit(r, vx * 0.4, CR_DASH_SPEED, 1.0) && this.floorAt(r.x, r.z + 4.5, this.t + 0.5) !== null && !bridgeAt(c, r.z + 3)) out.dash = true;
    }
    out.vx = vx; out.vz = vz;
    return out;
  }

  private autopilotFinal(r: Runner, out: { vx: number; vz: number; jump: boolean; dash: boolean; shield: boolean; sprint: boolean; wait: boolean }, speed: number) {
    const f = this.course.final!;
    const p = r.plan;
    const rad = finalRadius(f, this.goT, this.t);
    const nr = nextRing(f, this.goT, this.t);
    const safe = nr && this.goT + nr.at - this.t < 3.5 ? nr.rIn : rad;
    const lim = Math.max(0.3, safe - 1.1);
    let tx = p.lane * lim, tz = p.depth * lim;
    const d0 = Math.hypot(tx, tz);
    if (d0 > lim) { tx *= lim / d0; tz *= lim / d0; }
    let dx = tx - r.x, dz = tz - r.z;
    const d = Math.hypot(dx, dz);
    // outside the safe radius: always head inward first
    const myR = Math.hypot(r.x, r.z);
    if (myR > safe - 0.7) { dx = -r.x; dz = -r.z; }
    let s = p.pace === 'wait' ? 0 : Math.min(speed, Math.max(d, myR > safe - 0.7 ? 1 : 0) * 2.2);
    if (p.pace === 'wait' && myR > safe - 0.7) s = 2.5;
    if (p.pace === 'careful') s = Math.min(s, CR_GO_SPEED * 0.85);
    const n = Math.hypot(dx, dz) || 1;
    out.vx = (dx / n) * s; out.vz = (dz / n) * s;
    out.wait = s < 0.3;
    const imminent = this.predictHit(r, out.vx, out.vz, 0.4);
    if (imminent) {
      if (p.ability === 'jump' && r.jumpCd <= 0) out.jump = true;
      else if (p.ability === 'shield' && r.shieldT <= 0) out.shield = true;
      else if (p.pace === 'careful' && r.jumpCd <= 0 && r.grounded) out.jump = true; // careful always hops the bar
    }
    if (p.ability === 'dash' && r.dashCharges > 0 && r.dashCd <= 0 && r.grounded && d > 1.2) {
      // dash only toward a rival in reach, never toward the edge
      const victim = this.runners.find((o) => o !== r && o.inRound && !o.out && Math.hypot(o.x - r.x, o.z - r.z) < 3.2 && ((o.x - r.x) * dx + (o.z - r.z) * dz) / (n * Math.hypot(o.x - r.x, o.z - r.z)) > 0.8);
      if (victim && Math.hypot(r.x + (dx / n) * 3.5, r.z + (dz / n) * 3.5) < safe - 0.8) out.dash = true;
    }
    return out;
  }

  /** predicted hazard contact over the next `horizon` seconds at the given velocity (feet on the floor) */
  predictHit(r: Runner, vx: number, vz: number, horizon: number) {
    for (let k = 1; k <= 4; k++) {
      const dt = (horizon * k) / 4;
      const h = this.hazardAt(r.x + vx * dt, r.z + vz * dt, 0, this.t + dt);
      if (h) return h;
    }
    return null;
  }

  /** careful pace: z to hold at, or null when crossing now is clean */
  private carefulHold(r: Runner, tx: number, v: number, armedJump: boolean): number | null {
    const c = this.course;
    const t = this.t;
    const ahead = (z0: number, z1: number) => z1 > r.z - 0.2 && z0 < r.z + 4.5;
    const crossSafe = (zA: number, zB: number, test: (x: number, tt: number) => boolean) => {
      const t0 = Math.max(0, (zA - r.z) / v), t1 = Math.max(t0 + 0.05, (zB - r.z) / v);
      for (let k = 0; k <= 6; k++) { const tt = t + t0 + ((t1 - t0) * k) / 6; if (test(r.x + (tx - r.x) * Math.min(1, (tt - t) * 2), tt)) return false; }
      return true;
    };
    for (const p of c.pendulums) {
      const zA = p.z - p.hz - R - 0.15, zB = p.z + p.hz + R + 0.15;
      if (!ahead(zA, zB) || r.z > zA) continue;
      if (!crossSafe(zA, zB, (x, tt) => Math.abs(x - pendulumX(p, tt)) < p.hx + R + 0.25)) return zA - 0.9;
    }
    for (const ro of c.rotors) {
      const zA = ro.z - ro.r - R, zB = ro.z + ro.r + R;
      if (!ahead(zA, zB) || armedJump || r.z > zA) continue;
      if (!crossSafe(zA, zB, (x, tt) => armHit(ro.x, ro.z, rotorAngle(ro, tt), ro.r, x, r.z + (tt - t) * v) !== null)) return zA - 0.7;
    }
    for (const l of c.lasers) {
      const zA = l.z - R - 0.2, zB = l.z + R + 0.2;
      if (!ahead(zA, zB) || r.z > zA) continue;
      if (l.mode === 'low') continue; // jump it (or take the zap)
      if (!crossSafe(zA, zB, (x, tt) => laserHits(l, x, 0, tt))) return zA - 0.6;
    }
    for (const f of c.fans ?? []) {
      const zA = f.z0 - R - 0.2, zB = f.z1 + R;
      if (!ahead(zA, zB) || r.z > zA) continue;
      if (!crossSafe(zA, zB, (_x, tt) => gustAt(f, tt) > 0.2)) return zA - 0.5;
    }
    for (const tb of c.tides ?? []) {
      const zA = tb.z0 - R, zB = tb.z1 + R + 0.2;
      if (!ahead(zA - 0.3, zB) || r.z > zA - 0.1) continue;
      if (!crossSafe(zA, zB, (_x, tt) => tideFlooded(tb, tt) || tideFlooded(tb, tt + 0.15))) return zA - 0.45;
    }
    for (const b of c.bridges) {
      if (!ahead(b.z0 - 0.5, b.z0) || r.z > b.z0 - 0.3) continue;
      const tc = ((b.z1 - b.z0) / v) * 0.75;
      let ok = true;
      for (let k = 0; k <= 6; k++) { const tt = t + (b.z0 - r.z) / v + (tc * k) / 6; if (Math.abs(bridgeRoll(b, tt)) > 0.5) { ok = false; break; } }
      if (!ok) return b.z0 - 0.8;
    }
    return null;
  }

  private routeColumn(g: { id: number; x0: number; z0: number; cols: number; rows: number; size: number }, r: Runner, tx: number): number {
    let best = tx, bestCost = Infinity;
    const row0 = Math.max(0, Math.floor((r.z + 0.6 - g.z0) / g.size));
    for (let col = 0; col < g.cols; col++) {
      const cx = g.x0 + (col + 0.5) * g.size;
      let cost = Math.abs(cx - tx) * 0.35 + Math.abs(cx - r.x) * 0.25;
      for (let k = 0; k < 3; k++) {
        const row = row0 + k;
        if (row >= g.rows) break;
        const st = tileStateAt(this.cracks.get(g.id * 1000 + row * g.cols + col), this.t + (k * g.size) / CR_GO_SPEED, CR_TILE_CRACK_SEC);
        cost += (st === 'gone' ? 5 : st === 'cracking' ? 3 : 0) * (1 - k * 0.2);
      }
      // other runners on that column right ahead make tiles crack
      for (const o of this.runners) if (o !== r && o.inRound && !o.qualified && o.z > r.z && o.z < r.z + 5 && Math.abs(o.x - cx) < g.size / 2) cost += 1.2;
      if (cost < bestCost) { bestCost = cost; best = cx; }
    }
    return best;
  }

  /* ---------------------------------------------------------------- frames */
  frame(): number[] {
    const out: number[] = [];
    const fin = this.isFinal;
    for (const r of this.runners) {
      let state = CrState.Idle;
      if (!r.inRound && r.out && !r.dropping) state = CrState.Spectate;
      else if (r.dropping) state = CrState.Fall;
      else if (r.out) state = CrState.Out;
      else if (r.respawnT > 0) state = CrState.Respawn;
      else if (r.qualified && !fin) state = CrState.Qualified;
      else if (this.phase === CrPhase.Intro || this.phase === CrPhase.Countdown) state = CrState.Idle;
      else if (r.stun > 0 && r.lastHit?.kind === 'laser') state = CrState.Zapped;
      else if (!r.grounded && r.y < -0.4) state = CrState.Fall;
      else if (r.stumble > 0) state = CrState.Stumble;
      else if (r.dashT > 0) state = CrState.Dash;
      else if (!r.grounded) state = CrState.Jump;
      else if (Math.hypot(r.vx, r.vz) < 0.35) state = r.waiting ? CrState.Wait : CrState.Idle;
      else state = CrState.Run;
      if (this.phase === CrPhase.Ended && r.idx === this.winner) state = CrState.Qualified;
      const flags = (r.shieldT > 0 ? 1 : 0) | (r.sprinting ? 2 : 0) | (!r.grounded ? 4 : 0) | (r.out ? 8 : 0) | (r.respawnT > 0 ? 16 : 0);
      if (state === CrState.Spectate) out.push(0, 0, 0, 0, state, 0, flags, 0);
      else out.push(r2(r.x), r2(r.y), r2(r.z), r2(wrap(r.yaw)), state, Math.round(Math.hypot(r.vx, r.vz) * 10) / 10, flags, r.order);
    }
    const c = this.course;
    let leader = -1, bz = -Infinity;
    for (const r of this.runners) if (r.inRound && !r.out && !r.qualified && r.respawnT <= 0 && r.z > bz) { bz = r.z; leader = r.idx; }
    const active = this.runners.filter((r) => r.inRound && !r.out && (fin || !r.qualified)).length;
    out.push(this.round, this.phase, r3(this.t - this.phaseStart), fin ? active : this.qualifiedCount, this.roundPlan.quota, active,
      c.final ? r2(finalRadius(c.final, this.goT, this.phase === CrPhase.Final || this.phase === CrPhase.Ended ? this.t : this.goT - 1)) : 0, fin ? (this.winner >= 0 ? this.winner : -1) : leader);
    void CHAOSRUN_FRAME_STRIDE;
    return out;
  }
}

/** distance along the arm (0..L) at which a runner at (x, z) touches it, or null */
export function armHit(cx: number, cz: number, a: number, L: number, x: number, z: number): number | null {
  const ux = Math.sin(a), uz = Math.cos(a);
  const dx = x - cx, dz = z - cz;
  const along = dx * ux + dz * uz;
  if (along < 0 || along > L + R) return null;
  const perp = Math.abs(dx * uz - dz * ux);
  return perp < R + 0.2 ? Math.min(L, along) : null;
}

export function wrap(a: number) {
  const t = Math.PI * 2;
  a = (a + Math.PI) % t;
  if (a < 0) a += t;
  return a - Math.PI;
}
