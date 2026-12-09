/**
 * FREEZE LINE world: round flow, the Beacon Sentinel signal machine, agent motion and the built in AUTOPILOT that
 * executes plans. Agents never steer frame by frame: a plan {pace, brake, margin, restart, lane, pad, push} stays in
 * effect and the autopilot turns it into motion every physics step (30 Hz), including the reaction to the eye charge,
 * the warning beat, the STOP light and the go chime. Deterministic: no Math.random, fixed iteration order, fixed rng
 * consumption (plans never shift any random stream).
 */
import { mulberry32, type Rng } from '../../rng';
import { devilAt, generateField, inGap, inSlick, nearestGap, roundPlan } from './field';
import {
  FL_CHARGE_SEC, FL_COUNTDOWN_SEC, FL_END_SEC, FL_FLAG, FL_FRAME_DEFS, FL_FRAME_STRIDE, FL_GLOBAL_FIELDS, FL_GRACE, FL_INTRO_SEC, FL_PACE_DEF,
  FL_RADIUS, FL_RESULTS_SEC, FL_SIM_HZ, FL_STAGES, FL_STAMINA_DRAIN, FL_STAMINA_REGEN, FL_STAMINA_REST, FL_ZAP_SEC, FL_ZAP_SPEED,
  FlLight, FlPhase, FlState,
  type FlField, type FlFrameDef, type FlPace, type FlRoundPlan, type FlStageDef, type FreezeLineLoadout, type FreezeLinePlan, type FreezeLineStrategy,
} from './types';

export const DT = 1 / FL_SIM_HZ;
const R = FL_RADIUS;
const r2 = (v: number) => Math.round(v * 100) / 100 || 0;
const r3 = (v: number) => Math.round(v * 1000) / 1000 || 0;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const PACE_IDX: Record<FlPace, number> = { walk: 0, jog: 1, sprint: 2 };

export const DEFAULT_PLAN: FreezeLinePlan = { pace: 'jog', brake: 'cue', margin: 0.15, restart: 'chime', lane: null, pad: false, push: false };

export interface Agent {
  idx: number; name: string; team: number; cfg: FreezeLineLoadout; fd: FlFrameDef; strat: FreezeLineStrategy;
  inRound: boolean; crossed: boolean; order: number; crossT: number; rescued: boolean; revived: boolean;
  out: boolean; outRound: number; outRank: number; outT: number; outReason: string;
  zapT: number; zapCause: string;
  x: number; z: number; vx: number; vz: number; yaw: number; home: number;
  pace: FlPace; stamina: number; tired: boolean;
  halted: boolean; resumeAt: number; brakeAt: number; fooled: boolean;
  react: number; lateNoise: number; padDash: number; stopT: number; protRed: number; wobble: number; pushBy: number; pushT: number;
  plan: FreezeLinePlan; planT: number; extPlan: boolean;
  // stats
  roundsCleared: number; reds: number; nearMisses: number; padSaves: number; pushZaps: number; pushed: number; fooledCount: number;
  devilHits: number; sprintTime: number; distance: number; bestCross: number;
}

export interface Highlight { t: number; label: string; intensity: number }
export interface FlEvent { t: number; type: string; [k: string]: unknown }

interface Seg { light: FlLight; dur: number; chime?: boolean }

export class FreezeWorld {
  t = 0;
  step = 0;
  agents: Agent[];
  plan: FlRoundPlan[];
  fields: FlField[];
  round = 0;
  phase: FlPhase = FlPhase.Intro;
  phaseStart = 0;
  goT = 0;
  goTimes: number[] = [];
  crossedCount = 0;
  winner = -1;
  winReason = '';
  ended: string | null = null;
  endAt = Infinity;
  // signal machine
  light: FlLight = FlLight.Off;
  lightT0 = 0;
  lightEnd = Infinity;
  redId = 0;
  redT0 = -1;
  lastChimeT = -1;
  lastCueT = -1;
  private queue: Seg[] = [];
  private cycles = 0;
  /** pads used this round (pad id) */
  padsUsed = new Set<number>();
  /** pads reserved by a pad dash during the current warning */
  padRes = new Map<number, number>();
  zapsThisRed = 0;
  events: FlEvent[] = [];
  pending: FlEvent[] = [];
  highlights: Highlight[] = [];
  private rng: Rng;
  private sig: Rng;
  private exec: Rng;

  constructor(public seed: number, ps: { name: string; team: number; cfg: FreezeLineLoadout; strat: FreezeLineStrategy }[]) {
    this.rng = mulberry32(((seed >>> 0) ^ 0xf2e1) >>> 0);
    this.sig = mulberry32(((seed >>> 0) * 747796405 + 0x51a) >>> 0);
    this.exec = mulberry32(((seed >>> 0) * 2891336453 + 0xe7ec) >>> 0);
    this.plan = roundPlan(ps.length);
    this.fields = this.plan.map((p) => generateField(seed, p));
    this.agents = ps.map((p, i) => ({
      idx: i, name: p.name, team: p.team, cfg: p.cfg, fd: FL_FRAME_DEFS[p.cfg.frame] ?? FL_FRAME_DEFS.dash, strat: p.strat,
      inRound: true, crossed: false, order: 0, crossT: -1, rescued: false, revived: false, out: false, outRound: -1, outRank: 0, outT: -1, outReason: '',
      zapT: -1, zapCause: '', x: 0, z: 0, vx: 0, vz: 0, yaw: 0, home: 0, pace: 'jog', stamina: 1, tired: false,
      halted: true, resumeAt: Infinity, brakeAt: Infinity, fooled: false, react: 0.12, lateNoise: 0, padDash: -1, stopT: 0, protRed: -1, wobble: 0, pushBy: -1, pushT: -9,
      plan: { ...DEFAULT_PLAN }, planT: -1e9, extPlan: false,
      roundsCleared: 0, reds: 0, nearMisses: 0, padSaves: 0, pushZaps: 0, pushed: 0, fooledCount: 0, devilHits: 0, sprintTime: 0, distance: 0, bestCross: -1,
    }));
    this.startRound(0);
  }

  get field(): FlField { return this.fields[this.round]; }
  get stage(): FlStageDef { return FL_STAGES[this.field.kind]; }
  get roundPlan(): FlRoundPlan { return this.plan[this.round]; }
  get isFinal() { return this.roundPlan.final; }
  /** the eye is visible to agents (fog hides it) */
  get towerVisible() { return !this.stage.fog; }
  racers(): Agent[] { return this.agents.filter((a) => a.inRound && !a.out && !a.crossed); }

  emit(e: FlEvent) { this.events.push(e); this.pending.push(e); }
  hl(label: string, intensity: number) { this.highlights.push({ t: r3(this.t), label, intensity }); }

  /* ---------------------------------------------------------------- round flow */
  private startRound(k: number) {
    this.round = k;
    this.phase = FlPhase.Intro;
    this.phaseStart = this.t;
    this.crossedCount = 0;
    this.padsUsed.clear();
    this.padRes.clear();
    this.queue = [];
    this.cycles = 0;
    this.setLight(FlLight.Off, Infinity, false, true);
    const f = this.field;
    const entrants = this.agents.filter((a) => !a.out);
    // balanced start: seeded shuffle, staggered rows across the full width, alternating row offsets
    const order = entrants.map((a) => a.idx);
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(this.rng() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    const hw = f.width / 2 - 0.9;
    const perRow = Math.max(4, Math.min(order.length, Math.floor((hw * 2) / 1.05) + 1));
    const rows = Math.ceil(order.length / perRow);
    order.forEach((slot, n) => {
      const a = this.agents[slot];
      const row = Math.floor(n / perRow), col = n % perRow;
      const inRow = Math.min(perRow, order.length - row * perRow);
      const gap = inRow > 1 ? (hw * 2) / (inRow - 1 + 0.5) : 0;
      const x = inRow > 1 ? -hw + col * gap + (row % 2 ? gap * 0.5 : 0) : 0;
      Object.assign(a, {
        inRound: true, crossed: false, order: 0, crossT: -1, rescued: false, revived: false, x: r2(clamp(x, -hw, hw)), z: r2(-0.8 - row * 1.25 + (rows > 1 ? 0 : 0)), vx: 0, vz: 0, yaw: 0,
        stamina: 1, tired: false, halted: true, resumeAt: Infinity, brakeAt: Infinity, fooled: false, padDash: -1, stopT: 0, protRed: -1, wobble: 0, pushBy: -1, pushT: -9,
      });
      a.home = r3(clamp(a.x / (f.width / 2), -1, 1));
    });
    for (const a of this.agents) if (a.out) a.inRound = false;
    this.emit({ t: r3(this.t), type: 'round', round: k, kind: f.kind, label: f.label, quota: this.roundPlan.quota, entrants: order.slice().sort((a, b) => a - b), grid: order, of: this.plan.length, final: this.isFinal });
  }

  private go() {
    this.goT = this.t;
    this.goTimes[this.round] = r3(this.t);
    this.phase = FlPhase.Race;
    this.phaseStart = this.t;
    for (const a of this.racers()) { a.halted = false; a.resumeAt = Infinity; a.brakeAt = Infinity; }
    this.emit({ t: r3(this.t), type: 'go', round: this.round });
    // the first green of a round is a fair long one
    this.queue = [];
    const st = this.stage;
    this.queue.push({ light: FlLight.Green, dur: r2(st.green[1] - 0.3 + this.sig() * 1.2), chime: true });
    this.planCycleTail();
    this.nextSeg();
  }

  /** signal script: the warning, the STOP (sometimes a double STOP), then the next green (sometimes short, sometimes with a flicker) */
  private planCycleTail() {
    const st = this.stage, s = this.sig;
    // fixed number of draws per cycle (deterministic stream)
    const u = [s(), s(), s(), s(), s(), s(), s(), s()];
    this.cycles++;
    const late = this.t - this.goT > st.cap * 0.6;
    this.queue.push({ light: FlLight.Charge, dur: FL_CHARGE_SEC });
    this.queue.push({ light: FlLight.Cue, dur: st.warn });
    const red = st.red[0] + u[0] * (st.red[1] - st.red[0]);
    if (u[1] < st.doubleRed && this.cycles > 1) {
      this.queue.push({ light: FlLight.Red, dur: r2(red * 0.65) });
      this.queue.push({ light: FlLight.Fake, dur: r2(0.45 + u[2] * 0.3) });
      this.queue.push({ light: FlLight.Red, dur: r2(1.4 + u[3] * 1.0) });
    } else this.queue.push({ light: FlLight.Red, dur: r2(red) });
    // next green
    let g = st.green[0] + u[4] * (st.green[1] - st.green[0]);
    if (u[5] < st.shortGreen + (late ? 0.08 : 0)) g = 0.9 + u[6] * 0.6;
    if (u[7] < st.flicker && g > 2.2) {
      const a = r2(0.7 + (g - 2) * u[6] * 0.6);
      this.queue.push({ light: FlLight.Green, dur: a, chime: true });
      this.queue.push({ light: FlLight.Flicker, dur: 0.35 });
      this.queue.push({ light: FlLight.Green, dur: r2(Math.max(0.6, g - a - 0.35)) });
    } else this.queue.push({ light: FlLight.Green, dur: r2(g), chime: true });
  }

  private nextSeg() {
    if (!this.queue.length) this.planCycleTail();
    const s = this.queue.shift()!;
    this.setLight(s.light, this.t + s.dur, !!s.chime, false);
  }

  private setLight(l: FlLight, end: number, chime: boolean, silent: boolean) {
    const prev = this.light;
    this.light = l;
    this.lightT0 = this.t;
    this.lightEnd = end;
    if (silent) return;
    // per signal change: one reaction draw and one late timing draw for EVERY agent (fixed consumption)
    for (const a of this.agents) { a.react = 0.08 + this.exec() * 0.12; a.lateNoise = this.exec() - 0.5; }
    const t = this.t;
    const vis = this.towerVisible;
    const racers = this.racers();
    switch (l) {
      case FlLight.Green:
        if (chime) {
          this.lastChimeT = t;
          this.emit({ t: r3(t), type: 'chime', round: this.round });
          for (const a of racers) if (a.halted) a.resumeAt = Math.min(a.resumeAt, t + a.react);
        } else if (prev === FlLight.Flicker) {
          for (const a of racers) if (a.halted && a.fooled) a.resumeAt = Math.min(a.resumeAt, t + a.react + (a.plan.restart === 'chime' ? 0.35 : 0));
        }
        for (const a of racers) { a.brakeAt = a.halted ? a.brakeAt : Infinity; a.padDash = -1; }
        this.padRes.clear();
        this.emit({ t: r3(t), type: 'light', light: 'green', chime });
        break;
      case FlLight.Charge:
        if (vis) for (const a of racers) if (!a.halted && a.plan.brake === 'early') a.brakeAt = Math.min(a.brakeAt, t + a.react);
        this.emit({ t: r3(t), type: 'light', light: 'charge' });
        break;
      case FlLight.Flicker:
        if (vis) for (const a of racers) if (!a.halted && a.plan.brake === 'early') { a.brakeAt = Math.min(a.brakeAt, t + a.react); a.fooled = true; }
        this.emit({ t: r3(t), type: 'flicker' });
        break;
      case FlLight.Cue: {
        this.lastCueT = t;
        const st = this.stage;
        for (const a of racers) {
          if (a.halted) continue;
          if (a.plan.pad) {
            // pad dash: a free pad you can reach before the scan replaces braking
            const p = this.padTarget(a);
            const v = Math.max(Math.hypot(a.vx, a.vz), 0.5);
            if (p && !this.padRes.has(p.id) && Math.hypot(p.x - a.x, p.z - a.z) < v * (st.warn + FL_GRACE) * 0.6) { a.padDash = p.id; this.padRes.set(p.id, a.idx); a.brakeAt = Infinity; continue; }
          }
          if (a.plan.brake === 'late') {
            const v = Math.max(Math.hypot(a.vx, a.vz), this.targetSpeed(a) * 0.9);
            const stop = v / this.brakeRate(a);
            const pushDelay = a.plan.push && this.pushTarget(a) >= 0 ? 0.15 : 0;
            // timing error grows with speed: a sprinter squeezing the grace is a gamble
            const noise = a.lateNoise * 2 * (0.08 + 0.1 * Math.min(1.2, v / 5.5));
            a.brakeAt = Math.min(a.brakeAt, t + Math.max(a.react, st.warn + FL_GRACE - stop - a.plan.margin + noise + pushDelay));
          } else {
            const pushDelay = a.plan.push && this.pushTarget(a) >= 0 ? 0.25 : 0;
            a.brakeAt = Math.min(a.brakeAt, t + a.react + pushDelay);
          }
        }
        this.emit({ t: r3(t), type: 'cue', warn: st.warn });
        break;
      }
      case FlLight.Red:
        this.redId++;
        this.redT0 = t;
        this.zapsThisRed = 0;
        for (const a of racers) {
          a.reds++;
          a.resumeAt = Infinity;
          if (!a.halted && a.padDash < 0) a.brakeAt = Math.min(a.brakeAt, t + a.react);
          a.fooled = false;
        }
        this.emit({ t: r3(t), type: 'red', id: this.redId, double: prev === FlLight.Fake });
        break;
      case FlLight.Fake:
        // a silent green inside a double STOP: only agents restarting on the light (and able to see it) fall for it
        if (vis) for (const a of racers) if (a.halted && a.plan.restart === 'light') a.resumeAt = Math.min(a.resumeAt, t + a.react);
        this.emit({ t: r3(t), type: 'light', light: 'fake_green' });
        break;
    }
  }

  /** a new plan applied while a warning or STOP is running: a pace or braking change means brake now (never a free speed up) */
  applyPlan(a: Agent, plan: FreezeLinePlan) {
    const old = a.plan;
    a.plan = plan;
    if (this.phase !== FlPhase.Race || a.halted || !a.inRound || a.out || a.crossed) return;
    const warning = this.light === FlLight.Cue || this.light === FlLight.Red || (this.light === FlLight.Charge && plan.brake === 'early' && this.towerVisible);
    if (warning && (old.pace !== plan.pace || old.brake !== plan.brake || old.margin !== plan.margin)) a.brakeAt = Math.min(a.brakeAt, this.t + a.react);
  }

  /* ---------------------------------------------------------------- motion helpers */
  targetSpeed(a: Agent): number {
    let pace = a.plan.pace;
    if (pace === 'sprint' && a.tired) pace = 'jog';
    return FL_PACE_DEF[pace].speed * a.fd.speed;
  }
  brakeRate(a: Agent): number {
    const pace = a.pace;
    return FL_PACE_DEF[pace].brake * a.fd.brake * this.stage.brakeK * (this.stage.slick && inSlick(this.field, a.x, a.z) ? 0.55 : 1);
  }
  private accelRate(a: Agent): number {
    return FL_PACE_DEF[a.pace].accel * this.stage.accelK * (a.cfg.frame === 'spark' ? 1.15 : 1);
  }
  /** nearest rival straight ahead (push target) or -1 */
  pushTarget(a: Agent): number {
    let best = -1, bd = 2.4;
    for (const o of this.agents) {
      if (o === a || !o.inRound || o.out || o.crossed) continue;
      const dz = o.z - a.z, dx = o.x - a.x;
      if (dz > 0.3 && dz < bd && Math.abs(dx) < 1.1) { bd = dz; best = o.idx; }
    }
    return best;
  }
  /** nearest free pad ahead within reach */
  padTarget(a: Agent): { x: number; z: number; id: number } | null {
    let best: { x: number; z: number; id: number } | null = null, bd = 13;
    for (const p of this.field.pads) {
      if (this.padsUsed.has(p.id)) continue;
      const dz = p.z - a.z;
      if (dz < -0.6 || dz > 12) continue;
      const d = Math.hypot(p.x - a.x, dz * 0.8);
      if (d < bd) { bd = d; best = { x: p.x, z: p.z, id: p.id }; }
    }
    return best;
  }
  onPad(a: Agent): number {
    for (const p of this.field.pads) if (!this.padsUsed.has(p.id) && Math.hypot(p.x - a.x, p.z - a.z) <= p.r) return p.id;
    return -1;
  }

  /* ---------------------------------------------------------------- tick */
  tick() {
    this.step++;
    this.t = this.step * DT;
    const t = this.t;
    if (this.phase === FlPhase.Intro && t - this.phaseStart >= FL_INTRO_SEC) {
      this.phase = FlPhase.Countdown; this.phaseStart = t;
      this.emit({ t: r3(t), type: 'countdown', round: this.round });
    } else if (this.phase === FlPhase.Countdown && t - this.phaseStart >= FL_COUNTDOWN_SEC) this.go();
    else if (this.phase === FlPhase.Results && t - this.phaseStart >= FL_RESULTS_SEC) this.startRound(this.round + 1);
    else if (this.phase === FlPhase.Ended && t >= this.endAt && !this.ended) this.ended = this.winReason || 'finish_line';
    if (this.phase === FlPhase.Race) {
      while (t >= this.lightEnd - 1e-9) this.nextSeg();
      this.moveAll();
      this.checkRound();
    } else this.idleMotion();
  }

  /** outside the race: crossed agents walk into the finish pen and stop, everyone else stays put */
  private idleMotion() {
    for (const a of this.agents) {
      if (!a.inRound || a.out) continue;
      if (a.crossed) {
        const tz = this.field.length + 3.2;
        a.vz = a.z < tz ? Math.max(0.0, Math.min(1.4, (tz - a.z) * 1.2)) : 0;
        a.vx = 0;
        a.z += a.vz * DT;
      } else { a.vx = 0; a.vz = 0; }
    }
  }

  private moveAll() {
    const f = this.field, st = this.stage, t = this.t, hw = f.width / 2;
    const L = f.length;
    const roundT = t - this.goT;
    const racers = this.racers();
    const light = this.light;
    const redPast = light === FlLight.Red && t >= this.redT0 + FL_GRACE;
    // devils
    const devs = f.devils.map((d) => devilAt(d, roundT, hw));
    for (const a of racers) {
      // pace (stamina)
      if (a.plan.pace === 'sprint' && !a.tired) a.pace = 'sprint'; else a.pace = a.plan.pace === 'walk' ? 'walk' : 'jog';
      if (!a.halted && t >= a.brakeAt) { a.halted = true; a.brakeAt = Infinity; a.resumeAt = Infinity; }
      if (a.halted && t >= a.resumeAt && light !== FlLight.Red) { a.halted = false; a.resumeAt = Infinity; a.fooled = false; }
      const moving = !a.halted;
      // steering target
      let tx = (a.plan.lane ?? a.home) * (hw - 1);
      let pz = -1;
      if (a.padDash >= 0) {
        const p = f.pads[a.padDash];
        if (this.padsUsed.has(p.id) && a.protRed !== this.redId) { a.padDash = -1; a.halted = true; a.resumeAt = Infinity; }
        else { tx = p.x; pz = p.z; }
      } else if (a.plan.pad) { const p = this.padTarget(a); if (p) { tx = p.x; pz = p.z; } }
      // barrier gaps ahead
      for (const b of f.barriers) {
        const dz = b.z - a.z;
        if (dz > -0.2 && dz < 9) { if (!inGap(b, tx, R + 0.15)) tx = nearestGap(b, a.x * 0.5 + tx * 0.5); break; }
      }
      // keep clear of dust devils
      for (const d of devs) { const dx = a.x - d.x, dz = d.z - a.z; if (dz > -3 && dz < 8 && Math.abs(dx) < 4.6) tx = d.x + (dx >= 0 ? 5 : -5); }
      // push: line up on the rival ahead during the warning
      if (a.plan.push && (light === FlLight.Cue || light === FlLight.Charge) && moving) { const k = this.pushTarget(a); if (k >= 0) tx = this.agents[k].x; }
      tx = clamp(tx, -hw + R + 0.2, hw - R - 0.2);
      let vT = moving ? this.targetSpeed(a) : 0;
      if (a.padDash >= 0) {
        // run onto the pad and come to rest on its centre
        const p = f.pads[a.padDash];
        const d = Math.hypot(p.x - a.x, p.z - a.z);
        vT = d < 0.25 ? 0 : Math.min(this.targetSpeed(a), Math.sqrt(2 * this.brakeRate(a) * 0.8 * d));
        if (light === FlLight.Red && d < 0.25) { a.padDash = -1; a.halted = true; a.resumeAt = Infinity; }
      }
      // pad sitters ease onto the pad and hold there once the warning sounds
      if (moving && pz >= 0 && (light === FlLight.Cue || light === FlLight.Charge) && Math.abs(pz - a.z) < 3) vT = Math.min(vT, Math.max(0, (pz - a.z) * 2.2));
      // gentle spacing: ease off when a rival is right in front (not for pushers)
      if (moving && !a.plan.push) for (const o of racers) {
        if (o === a) continue;
        const dz = o.z - a.z, dx = o.x - a.x;
        if (dz > 0 && dz < 1.0 && Math.abs(dx) < 0.62) { vT = Math.min(vT, Math.hypot(o.vx, o.vz) + 0.4); tx += dx > 0 ? -0.9 : 0.9; }
      }
      const vxT = moving ? clamp((tx - a.x) * 1.4, -1, 1) * Math.max(0.6, (a.padDash >= 0 ? this.targetSpeed(a) : vT) * 0.42) : 0;
      const acc = this.accelRate(a), brk = this.brakeRate(a);
      const dvz = vT - a.vz;
      a.vz += dvz > 0 ? Math.min(dvz, acc * DT) : Math.max(dvz, -brk * DT);
      const dvx = vxT - a.vx;
      a.vx += clamp(dvx, -(dvx * a.vx < 0 || vxT === 0 ? brk : acc) * DT, (dvx * a.vx < 0 || vxT === 0 ? brk : acc) * DT);
      // stamina
      const sp = Math.hypot(a.vx, a.vz);
      if (a.pace === 'sprint' && moving) { a.stamina = Math.max(0, a.stamina - FL_STAMINA_DRAIN * DT); a.sprintTime += DT; }
      else a.stamina = Math.min(1, a.stamina + (sp < 0.2 ? FL_STAMINA_REST : FL_STAMINA_REGEN) * DT);
      if (a.stamina < 0.04) a.tired = true; else if (a.tired && a.stamina > 0.3) a.tired = false;
      a.wobble = Math.max(0, a.wobble - DT);
    }
    // devils shove what they touch
    for (const a of racers) for (let k = 0; k < devs.length; k++) {
      const d = devs[k], dx = a.x - d.x, dz = a.z - d.z, dist = Math.hypot(dx, dz);
      if (dist < f.devils[k].r + R) {
        const nx = dist > 1e-6 ? dx / dist : 1, nz = dist > 1e-6 ? dz / dist : 0;
        a.vx += (nx * 0.8 - nz * 1.6) * DT * 4; a.vz += (nz * 0.8 + nx * 1.6) * DT * 4;
        if (a.wobble <= 0) { a.devilHits++; this.emit({ t: r3(t), type: 'devil', slot: a.idx, devil: k }); }
        a.wobble = 0.5; a.pushBy = -2; a.pushT = t;
      }
    }
    // integrate + barriers + edges
    for (const a of racers) {
      const ox = a.x, oz = a.z;
      a.x += a.vx * DT; a.z += a.vz * DT;
      for (const b of f.barriers) {
        const z0 = b.z - b.depth / 2 - R, z1 = b.z + b.depth / 2 + R;
        if (a.z > z0 && oz <= z0 + 1e-6 && !inGap(b, a.x, R * 0.6)) { a.z = z0; a.vz = Math.min(0, a.vz); }
        else if (a.z > z0 && a.z < z1 && !inGap(b, a.x, R * 0.6) && oz > z0 + 1e-6) { a.x = ox; a.vx = 0; }
      }
      if (a.x < -hw + R) { a.x = -hw + R; a.vx = Math.max(0, a.vx); }
      if (a.x > hw - R) { a.x = hw - R; a.vx = Math.min(0, a.vx); }
      if (a.z < -4) { a.z = -4; a.vz = Math.max(0, a.vz); }
      a.distance += Math.hypot(a.x - ox, a.z - oz);
    }
    // contacts (push rule: a bump can knock a frozen rival into motion)
    for (let i = 0; i < racers.length; i++) {
      const a = racers[i];
      for (let j = i + 1; j < racers.length; j++) {
        const b = racers[j];
        const dx = b.x - a.x, dz = b.z - a.z;
        if (Math.abs(dx) > 2 * R || Math.abs(dz) > 2 * R) continue;
        const d = Math.hypot(dx, dz);
        if (d >= 2 * R || d < 1e-6) continue;
        const nx = dx / d, nz = dz / d, over = 2 * R - d;
        const ma = a.fd.mass, mb = b.fd.mass;
        a.x -= nx * over * (mb / (ma + mb)); a.z -= nz * over * (mb / (ma + mb));
        b.x += nx * over * (ma / (ma + mb)); b.z += nz * over * (ma / (ma + mb));
        const rel = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
        if (rel <= 0) continue;
        const jmp = (1.35 * rel) / (1 / ma + 1 / mb);
        a.vx -= (jmp / ma) * nx; a.vz -= (jmp / ma) * nz;
        b.vx += (jmp / mb) * nx; b.vz += (jmp / mb) * nz;
        if (rel > 0.7) {
          const hit = Math.hypot(b.vx, b.vz) > Math.hypot(a.vx, a.vz) ? b : a, by = hit === b ? a : b;
          hit.wobble = 0.45; hit.pushBy = by.idx; hit.pushT = t; hit.pushed++;
          this.emit({ t: r3(t), type: 'bump', slot: hit.idx, by: by.idx, dv: r2(rel), red: light === FlLight.Red });
        }
      }
    }
    // the Sentinel's scan: anyone moving after the grace is zapped (a safe pad saves you once)
    const graceNow = light === FlLight.Red && this.redT0 + FL_GRACE > t - DT - 1e-9 && this.redT0 + FL_GRACE <= t + 1e-9;
    if (graceNow) {
      // standing on a free pad when the scan starts claims it: it protects you for this whole STOP, then goes dark
      for (const a of racers) {
        const pad = this.onPad(a);
        if (pad < 0) continue;
        this.padsUsed.add(pad); a.protRed = this.redId;
        const moving = Math.hypot(a.vx, a.vz) >= FL_ZAP_SPEED;
        if (moving) { a.padSaves++; this.hl(`Safe pad save: ${a.name}`, 0.5); }
        this.emit({ t: r3(t), type: 'pad_save', slot: a.idx, pad, saved: moving });
      }
    }
    for (const a of racers) {
      const sp = Math.hypot(a.vx, a.vz);
      if (sp >= FL_ZAP_SPEED) a.stopT = t; // last time seen moving
      if (redPast && sp >= FL_ZAP_SPEED && a.protRed !== this.redId) {
        this.zap(a, a.pushBy >= 0 && t - a.pushT < 0.9 ? 'push' : a.pushBy === -2 && t - a.pushT < 0.9 ? 'devil' : 'moving', sp);
      }
      if (a.yaw === a.yaw && sp > 0.3) a.yaw = Math.atan2(a.vx, a.vz);
    }
    // near misses: the moment the grace runs out
    if (graceNow) {
      let best: Agent | null = null;
      for (const a of this.racers()) if (t - a.stopT < 0.14 && Math.hypot(a.vx, a.vz) < FL_ZAP_SPEED && a.protRed !== this.redId) {
        a.nearMisses++;
        this.emit({ t: r3(t), type: 'near_miss', slot: a.idx, margin: r3(t - a.stopT) });
        if (!best || a.stopT > best.stopT) best = a;
      }
      if (best && t - best.stopT < 0.05) this.hl(`Near miss: ${best.name} freezes on the buzzer`, 0.55);
    }
    // crossings
    // crossings: whoever is further over the line crossed first; never more than the quota
    const over = this.racers().filter((a) => a.z >= L).sort((a, b) => b.z - a.z || a.idx - b.idx);
    for (const a of over) { if (this.crossedCount >= this.roundPlan.quota) break; this.cross(a, 'finish'); }
  }

  private zap(a: Agent, cause: string, speed: number) {
    const t = this.t;
    a.out = true; a.outRound = this.round; a.outT = r3(t); a.zapT = r3(t); a.zapCause = cause; a.outReason = 'zapped';
    this.zapsThisRed++;
    const by = cause === 'push' ? a.pushBy : -1;
    if (by >= 0) this.agents[by].pushZaps++;
    this.emit({ t: r3(t), type: 'zap', slot: a.idx, cause, speed: r2(speed), by, round: this.round, x: r2(a.x), z: r2(a.z) });
    if (cause === 'push' && by >= 0) this.hl(`${this.agents[by].name} bumps ${a.name} into a zap`, 0.75);
    else if (this.zapsThisRed === 4) this.hl('Mass freeze out', 0.8);
    else if (a.z > this.field.length - 6) this.hl(`Zapped at the line: ${a.name}`, 0.75);
  }

  private cross(a: Agent, reason: 'finish' | 'progress') {
    const t = this.t;
    a.crossed = true;
    a.order = ++this.crossedCount;
    a.crossT = r3(t);
    a.rescued = reason === 'progress';
    a.roundsCleared++;
    a.wobble = 0;
    const time = r2(t - this.goT);
    if (reason === 'finish') a.bestCross = a.bestCross < 0 ? time : Math.min(a.bestCross, time);
    const quota = this.roundPlan.quota;
    const last = a.order === quota && !this.isFinal;
    this.emit({ t: r3(t), type: 'cross', slot: a.idx, round: this.round, order: a.order, time, reason, last, final: this.isFinal });
    if (reason !== 'finish') return;
    const next = this.racers().sort((p, q) => q.z - p.z)[0];
    const tight = next && this.field.length - next.z < 0.9;
    if (tight && (last || (this.isFinal && a.order <= 3))) {
      this.emit({ t: r3(t), type: 'photo_finish', slot: a.idx, rival: next.idx, gap: r2(this.field.length - next.z), order: a.order });
      this.hl(`Photo finish: ${a.name} by ${r2(this.field.length - next.z)} m`, 0.9);
    } else if (last) this.hl(`${a.name} takes the last spot`, 0.55);
    if (this.isFinal && a.order === 1) this.hl(`${a.name} crosses first`, 1);
  }

  private checkRound() {
    const rp = this.roundPlan;
    const capped = this.t - this.goT >= this.stage.cap;
    const left = this.racers().length;
    if (this.crossedCount >= rp.quota || left === 0 || capped) this.endRace(capped);
  }

  private endRace(capped: boolean) {
    const rp = this.roundPlan;
    const t = this.t;
    if (capped) this.emit({ t: r3(t), type: 'timeout', round: this.round });
    // rescue: a round always sends at least min(quota, 2) agents on (final: a winner)
    const need = this.isFinal ? 1 : Math.min(rp.quota, 2);
    if (this.crossedCount < need) {
      const alive = this.racers().sort((a, b) => b.z - a.z || a.idx - b.idx);
      for (const a of alive) { if (this.crossedCount >= need) break; this.cross(a, 'progress'); }
      const zapped = this.agents.filter((a) => a.out && a.outRound === this.round).sort((a, b) => b.zapT - a.zapT || b.z - a.z || a.idx - b.idx);
      for (const a of zapped) {
        if (this.crossedCount >= need) break;
        a.out = false; a.outRound = -1; a.outReason = ''; a.zapT = -1; a.revived = true;
        this.events = this.events.filter((e) => !(e.type === 'zap' && e.slot === a.idx && e.round === this.round));
        this.pending = this.pending.filter((e) => !(e.type === 'zap' && e.slot === a.idx && e.round === this.round));
        this.cross(a, 'progress');
      }
    }
    // everyone else in the round is out: alive ones by progress, then the zapped (latest zap ranks higher)
    const missed = this.racers().sort((a, b) => b.z - a.z || a.idx - b.idx);
    const zapped = this.agents.filter((a) => a.out && a.outRound === this.round && a.zapT >= 0).sort((a, b) => b.zapT - a.zapT || b.z - a.z || a.idx - b.idx);
    let rank = 0;
    for (const a of missed) {
      a.out = true; a.outRound = this.round; a.outT = r3(t); a.outReason = capped ? 'time' : 'cut'; a.outRank = rank++;
      a.vx = 0; a.vz = 0;
      this.emit({ t: r3(t), type: 'knockout', slot: a.idx, round: this.round, reason: a.outReason, progress: r2(Math.max(0, a.z) / this.field.length) });
    }
    for (const a of zapped) a.outRank = rank++;
    this.setLight(FlLight.Off, Infinity, false, true);
    const crossed = this.agents.filter((a) => a.inRound && a.crossed).sort((a, b) => a.order - b.order).map((a) => a.idx);
    this.emit({ t: r3(t), type: 'round_end', round: this.round, crossed, eliminated: [...missed, ...zapped].map((a) => a.idx), capped });
    if (this.isFinal) {
      const w = this.agents.find((a) => a.inRound && a.crossed && a.order === 1)!;
      this.winner = w.idx;
      this.winReason = w.rescued ? (w.revived ? 'last_zapped' : 'closest_at_cap') : 'finish_line';
      this.phase = FlPhase.Ended;
      this.phaseStart = t;
      this.endAt = t + FL_END_SEC;
      this.emit({ t: r3(t), type: 'winner', slot: w.idx, reason: this.winReason });
      this.hl(`${w.name} wins Freeze Line`, 1);
    } else {
      this.phase = FlPhase.Results;
      this.phaseStart = t;
    }
  }

  /* ---------------------------------------------------------------- frame */
  stateOf(a: Agent): FlState {
    if (!a.inRound) return FlState.Spectate;
    if (a.out) return a.zapT >= 0 && this.t - a.zapT < FL_ZAP_SEC && a.outRound === this.round ? FlState.Zapped : FlState.Out;
    if (a.crossed) return FlState.Crossed;
    if (this.phase !== FlPhase.Race) return FlState.Idle;
    const sp = Math.hypot(a.vx, a.vz);
    if (a.wobble > 0 && sp > 0.4) return FlState.Wobble;
    if (a.halted) return sp > 0.08 ? FlState.Brake : FlState.Frozen;
    return sp > 0.08 ? FlState.Move : FlState.Idle;
  }

  frame(): number[] {
    const out: number[] = [];
    const t = this.t;
    let leader = -1, lz = -1e9;
    for (const a of this.agents) {
      const st = this.stateOf(a);
      const sp = st === FlState.Out || st === FlState.Spectate ? 0 : Math.hypot(a.vx, a.vz);
      let flags = 0;
      if (a.inRound && !a.out && !a.crossed) {
        if (this.onPad(a) >= 0) flags |= FL_FLAG.Pad;
        if (a.protRed === this.redId && this.light === FlLight.Red) flags |= FL_FLAG.PadUsed;
        if (a.wobble > 0) flags |= FL_FLAG.Pushed;
        if (a.pace === 'sprint' && !a.halted) flags |= FL_FLAG.Sprint;
        if (this.stage.slick && inSlick(this.field, a.x, a.z)) flags |= FL_FLAG.Slick;
        if (a.tired) flags |= FL_FLAG.Stamina;
        if (a.z > lz) { lz = a.z; leader = a.idx; }
      }
      if (a.out) flags |= FL_FLAG.Out;
      out.push(r3(a.x), r3(a.z), r3(a.yaw), st, r2(sp), PACE_IDX[a.pace], flags, a.inRound && a.crossed ? a.order : 0);
    }
    const lightT = this.light === FlLight.Off ? 0 : t - this.lightT0;
    out.push(this.round, this.phase, r3(t - this.phaseStart), this.light, r3(lightT), this.crossedCount, this.roundPlan.quota, this.racers().length, leader,
      this.phase === FlPhase.Race ? r2(Math.max(0, this.stage.cap - (t - this.goT))) : this.phase < FlPhase.Race ? this.stage.cap : 0);
    if (out.length !== this.agents.length * FL_FRAME_STRIDE + FL_GLOBAL_FIELDS) throw new Error('freezeline frame layout');
    return out;
  }
}
