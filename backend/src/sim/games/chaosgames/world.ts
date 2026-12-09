/**
 * CHAOS GAMES authoritative world: four stages in one match, fixed 30 Hz steps, seeded randomness only.
 * Runners are kinematic capsules with gravity: they stand on (and ride) platforms, jump, dive and shove; obstacles knock
 * them back; falling off means a respawn at the last checkpoint in the races and elimination in the arenas.
 */
import { mulberry32 } from '../../rng';
import { bumperPos, cgCourse, cgRoundPlan, lavaState, miniTarget, obsActive, obsAngle, obsX, platPos, ringState, type CgCourse, type CgPlat } from './course';
import {
  CG_ACCEL, CG_AIR_CONTROL, CG_CAP, CG_COUNTDOWN_SEC, CG_DIVE_COOLDOWN, CG_DIVE_SEC, CG_DIVE_SPEED, CG_END_SEC, CG_GRAVITY, CG_INTRO_SEC,
  CG_JUMP_VY, CG_MINI_SEC, CG_PUSH_COOLDOWN, CG_PUSH_IMPULSE, CG_PUSH_RANGE, CG_RADIUS, CG_RESPAWN_SEC, CG_RESULTS_SEC, CG_SIM_HZ, CG_SPEED,
  CG_STUN_SEC, CG_TILE_DROP, CgFlag, CgPhase, CgState, type CgPlan, type CgRoundPlan,
} from './types';

export const DT = 1 / CG_SIM_HZ;
export interface CgEvent { t: number; type: string; [k: string]: unknown }
export const NEUTRAL_PLAN: CgPlan = { move: null, goto: null, jump: false, autoJump: false, dive: false, push: false, seq: 0 };

export interface Runner {
  idx: number; name: string;
  x: number; y: number; z: number; yaw: number; vx: number; vy: number; vz: number;
  grounded: boolean; on: number; inMatch: boolean; alive: boolean; order: number; progress: number; best: number;
  state: CgState; respawnT: number; stunT: number; hitT: number; diveT: number; diveCd: number; pushCd: number; pushedT: number; downT: number;
  jumpSeq: number; diveSeq: number; pushSeq: number; cp: number;
  plan: CgPlan; planAt: number; external: boolean; elimRound: number; elimKey: number;
  stats: { falls: number; jumps: number; dives: number; pushes: number; hits: number; roundsSurvived: number; qualified: number; place: number; tilesCracked: number };
}

export class ChaosWorldG {
  readonly plan: CgRoundPlan[];
  readonly courses: CgCourse[];
  readonly runners: Runner[];
  step = 0; round = 0; phase: CgPhase = CgPhase.Intro; phaseT0 = 0;
  goTimes: number[] = [];
  ended: string | null = null; winner = -1;
  events: CgEvent[] = []; pending: CgEvent[] = [];
  highlights: { t: number; label: string; intensity: number }[] = [];
  /** falling tiles: tile id → crack time (absolute) */
  cracks = new Map<number, number>();
  private qualified = 0;
  /** chaos arena: round time each mini game started */
  miniStarts: number[] = [];
  private seqOut = 0;
  private rng: () => number;

  constructor(readonly seed: number, names: string[]) {
    this.rng = mulberry32((seed ^ 0x1f123bb5) >>> 0);
    this.plan = cgRoundPlan(names.length);
    this.courses = this.plan.map((p) => cgCourse(seed, p.round, p.entrants));
    this.runners = names.map((name, idx) => ({
      idx, name, x: 0, y: 0, z: 0, yaw: 0, vx: 0, vy: 0, vz: 0, grounded: true, on: -1, inMatch: true, alive: true, order: 0, progress: 0, best: 0,
      state: CgState.Idle, respawnT: 0, stunT: 0, hitT: 0, diveT: 0, diveCd: 0, pushCd: 0, pushedT: 0, downT: 0, jumpSeq: -1, diveSeq: -1, pushSeq: -1, cp: 0,
      plan: { ...NEUTRAL_PLAN }, planAt: -1e9, external: false, elimRound: -1, elimKey: 0,
      stats: { falls: 0, jumps: 0, dives: 0, pushes: 0, hits: 0, roundsSurvived: 0, qualified: 0, place: 0, tilesCracked: 0 },
    }));
    this.startRound(0);
  }

  get t() { return this.step * DT; }
  get course() { return this.courses[this.round]; }
  get rplan() { return this.plan[this.round]; }
  get type() { return this.rplan.type; }
  get pt() { return this.t - this.phaseT0; }
  get rt() { const g = this.goTimes[this.round]; return g === undefined ? -1 : this.t - g; }
  get qualifiedCount() { return this.qualified; }
  aliveList() { return this.runners.filter((r) => r.alive); }
  /** still competing in this round (alive and not already qualified) */
  racing(r: Runner) { return r.alive && r.order === 0 && r.respawnT <= 0; }
  ev(e: Omit<CgEvent, 't'>) { const x = { t: Math.round(this.t * 1000) / 1000, ...e } as CgEvent; this.events.push(x); this.pending.push(x); }

  private startRound(r: number) {
    this.round = r; this.phase = CgPhase.Intro; this.phaseT0 = this.t; this.qualified = 0; this.cracks.clear(); this.miniStarts = [];
    const c = this.courses[r];
    const ins = this.runners.filter((a) => a.inMatch).map((a) => a.idx);
    for (let i = ins.length - 1; i > 0; i--) { const j = Math.floor(this.rng() * (i + 1)); [ins[i], ins[j]] = [ins[j], ins[i]]; }
    ins.forEach((slot, k) => {
      const a = this.runners[slot], s = c.spawns[k % c.spawns.length];
      Object.assign(a, { x: s.x, y: s.y, z: s.z, yaw: s.yaw, vx: 0, vy: 0, vz: 0, grounded: true, on: -1, alive: true, order: 0, progress: 0, best: 0, state: CgState.Idle, respawnT: 0, stunT: 0, hitT: 0, diveT: 0, diveCd: 0, pushCd: 0, pushedT: 0, downT: 0, cp: 0 });
    });
    this.ev({ type: 'round', round: r, kind: c.type, entrants: ins.length, keep: this.plan[r].keep });
    this.highlights.push({ t: this.t, label: `Stage ${r + 1}`, intensity: 0.4 });
  }

  /** current mini game index and seconds since it started (grand: -1 and round time) */
  miniClock(): { mi: number; mt: number } {
    const rt = Math.max(0, this.rt);
    if (this.type !== 'arena' || !this.miniStarts.length) return { mi: -1, mt: rt };
    const mi = this.miniStarts.length - 1;
    return { mi, mt: rt - this.miniStarts[mi] };
  }

  /** platform usable now (lava, dropped rings, fallen tiles) */
  available(p: CgPlat, rt: number): boolean {
    const c = this.course;
    const { mi, mt } = this.miniClock();
    void rt;
    if (p.kind === 'hex') {
      if (lavaState(c, p.tile, mi, mt) === 2) return false;
      if (ringState(c, p.ring, mi, mt) === 2) return false;
      const ct = this.cracks.get(p.tile);
      if (ct !== undefined && this.t >= ct + CG_TILE_DROP) return false;
      return true;
    }
    if (p.ring >= 0 && c.type === 'grand') return ringState(c, p.ring, -1, Math.max(0, this.rt)) !== 2;
    return true;
  }

  private contains(p: CgPlat, x: number, z: number, px: number, pz: number): boolean {
    if (p.kind === 'hex') return hexContains(this.course.hexR * 1.01, x - px, z - pz);
    if (p.shape === 'box') return Math.abs(x - px) <= p.w / 2 && Math.abs(z - pz) <= p.d / 2;
    const d = Math.hypot(x - px, z - pz);
    return p.shape === 'disc' ? d <= p.r : d >= p.r0 && d <= p.r;
  }

  tick() {
    if (this.ended) return;
    const pt = this.pt;
    switch (this.phase) {
      case CgPhase.Intro: if (pt >= CG_INTRO_SEC) { this.phase = CgPhase.Countdown; this.phaseT0 = this.t; this.ev({ type: 'countdown', round: this.round }); } break;
      case CgPhase.Countdown: if (pt >= CG_COUNTDOWN_SEC) { this.phase = CgPhase.Play; this.phaseT0 = this.t; this.goTimes[this.round] = this.t; this.ev({ type: 'go', round: this.round }); } break;
      case CgPhase.Play: this.play(); break;
      case CgPhase.Results:
        for (const a of this.runners) if (a.downT > 0) { a.downT -= DT; if (a.downT <= 0) a.state = CgState.Out; }
        if (pt >= (this.winner >= 0 ? CG_END_SEC : CG_RESULTS_SEC)) { if (this.winner >= 0) { this.phase = CgPhase.Ended; this.ended = 'champion'; } else this.startRound(this.round + 1); }
        break;
    }
    this.step++;
  }

  private play() {
    const c = this.course, rt = this.rt, type = c.type;
    const arenaLike = type === 'arena' || type === 'grand';
    // mini game transitions
    if (type === 'arena') {
      // a mini game ends when it has taken its share of eliminations or its time runs out; the next one starts on a fresh field
      const cur = this.miniStarts.length - 1;
      const alive = this.aliveList().length;
      const start = cur < 0 || (cur < 2 && (rt - this.miniStarts[cur] >= CG_MINI_SEC || alive <= miniTarget(this.rplan.entrants, this.rplan.keep, cur)));
      if (start) {
        this.miniStarts.push(rt); this.cracks.clear();
        const mi = this.miniStarts.length - 1;
        this.ev({ type: 'mini', index: mi, kind: c.minis[mi] });
      }
    }
    const { mi: cmi, mt: cmt } = this.miniClock();
    for (const d of c.ringDrops) if (d.mini === cmi) { if (Math.abs(cmt - d.at) < DT / 2) this.ev({ type: 'ring_drop', ring: d.ring }); else if (Math.abs(cmt - (d.at - 3)) < DT / 2) this.ev({ type: 'ring_warn', ring: d.ring }); }
    for (const w of c.lava) if (w.mini === cmi) { if (Math.abs(cmt - w.warn) < DT / 2) this.ev({ type: 'lava_warn', n: w.tiles.length }); if (Math.abs(cmt - w.on) < DT / 2) this.ev({ type: 'lava', n: w.tiles.length }); }
    const avail = c.plats.map((p) => this.available(p, rt));
    const pos = c.plats.map((p) => platPos(p, rt));
    const pushOn = type === 'grand' || (type === 'arena' && c.minis[cmi] === 'clash');
    for (const a of this.runners) {
      if (!a.alive) { if (a.downT > 0) { a.downT -= DT; if (a.downT <= 0) a.state = CgState.Out; } continue; }
      if (a.order > 0) { a.state = CgState.Qualified; continue; }
      if (a.respawnT > 0) {
        a.respawnT -= DT;
        if (a.respawnT <= 0) {
          const cp = c.checkpoints[Math.min(a.cp, c.checkpoints.length - 1)];
          const off = ((a.idx % 5) - 2) * 1.1;
          Object.assign(a, type === 'tower' ? { x: cp.x * Math.cos(a.idx), y: cp.y + 0.05, z: cp.x * Math.sin(a.idx) } : { x: cp.x + off, y: cp.y + 0.05, z: cp.z });
          a.vx = a.vy = a.vz = 0; a.grounded = false; a.state = CgState.Idle; a.stunT = 0.2;
          this.ev({ type: 'respawn', slot: a.idx });
        }
        continue;
      }
      const p = a.plan;
      a.stunT = Math.max(0, a.stunT - DT); a.hitT = Math.max(0, a.hitT - DT); a.diveCd = Math.max(0, a.diveCd - DT); a.pushCd = Math.max(0, a.pushCd - DT); a.pushedT = Math.max(0, a.pushedT - DT);
      // intent
      let mx = 0, mz = 0;
      if (p.goto) { mx = p.goto[0] - a.x; mz = p.goto[1] - a.z; if (Math.hypot(mx, mz) < 0.25) { mx = 0; mz = 0; } }
      else if (p.move) { mx = p.move[0]; mz = p.move[1]; }
      const mm = Math.hypot(mx, mz);
      if (mm > 1e-6) { mx /= mm; mz /= mm; }
      const ctl = a.stunT <= 0;
      // abilities (once per plan)
      if (ctl && p.autoJump && a.grounded && a.on >= 0 && this.autoJumpNow(a, avail, pos, rt)) { a.vy = CG_JUMP_VY; a.grounded = false; a.on = -1; a.stats.jumps++; this.ev({ type: 'jump', slot: a.idx, auto: true }); }
      if (ctl && p.jump && p.seq !== a.jumpSeq && a.grounded) { a.jumpSeq = p.seq; a.vy = CG_JUMP_VY; a.grounded = false; a.on = -1; a.stats.jumps++; this.ev({ type: 'jump', slot: a.idx }); }
      if (ctl && p.dive && p.seq !== a.diveSeq && a.diveCd <= 0) {
        a.diveSeq = p.seq; a.diveT = CG_DIVE_SEC; a.diveCd = CG_DIVE_COOLDOWN; a.stats.dives++;
        const dx = mm > 1e-6 ? mx : Math.cos(a.yaw), dz = mm > 1e-6 ? mz : Math.sin(a.yaw);
        a.vx = dx * CG_DIVE_SPEED; a.vz = dz * CG_DIVE_SPEED; if (a.grounded) a.vy = 2.2;
        this.ev({ type: 'dive', slot: a.idx });
      }
      if (ctl && pushOn && p.push && p.seq !== a.pushSeq && a.pushCd <= 0) {
        a.pushSeq = p.seq;
        let best: Runner | null = null, bd = CG_PUSH_RANGE;
        const fx = Math.cos(a.yaw), fz = Math.sin(a.yaw);
        for (const b of this.runners) {
          if (b === a || !b.alive || b.order > 0 || b.respawnT > 0) continue;
          const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz);
          if (d < bd && Math.abs(b.y - a.y) < 1 && (dx * fx + dz * fz) / Math.max(1e-6, d) > 0.3) { bd = d; best = b; }
        }
        if (best) {
          const dx = best.x - a.x, dz = best.z - a.z, d = Math.hypot(dx, dz) || 1;
          best.vx = (dx / d) * CG_PUSH_IMPULSE; best.vz = (dz / d) * CG_PUSH_IMPULSE; best.vy = 3; best.grounded = false; best.on = -1; best.stunT = 0.45; best.pushedT = 0.8;
          a.pushCd = CG_PUSH_COOLDOWN; a.stats.pushes++;
          this.ev({ type: 'push', slot: a.idx, target: best.idx });
        }
      }
      // horizontal velocity
      if (a.diveT > 0) a.diveT -= DT;
      else if (ctl) {
        const k = CG_ACCEL * (a.grounded ? 1 : CG_AIR_CONTROL) * DT;
        const tvx = mx * CG_SPEED, tvz = mz * CG_SPEED;
        const dvx = tvx - a.vx, dvz = tvz - a.vz, dv = Math.hypot(dvx, dvz);
        if (dv > k) { a.vx += (dvx / dv) * k; a.vz += (dvz / dv) * k; } else { a.vx = tvx; a.vz = tvz; }
      } else { a.vx *= 1 - 2.5 * DT; a.vz *= 1 - 2.5 * DT; }
      if (mm > 1e-6 && ctl) { let dy = Math.atan2(mz, mx) - a.yaw; while (dy > Math.PI) dy -= Math.PI * 2; while (dy < -Math.PI) dy += Math.PI * 2; a.yaw += Math.max(-12 * DT, Math.min(12 * DT, dy)); }
      // ride the platform underneath
      if (a.grounded && a.on >= 0) { const pp = pos[a.on]; a.x += pp.vx * DT; a.z += pp.vz * DT; }
      const py = a.y;
      a.x += a.vx * DT; a.z += a.vz * DT;
      a.vy -= CG_GRAVITY * DT; a.y += a.vy * DT;
      // support
      let land = -1, top = -1e9;
      for (let i = 0; i < c.plats.length; i++) {
        if (!avail[i]) continue;
        const pl = c.plats[i], pp = pos[i];
        if (!this.contains(pl, a.x, a.z, pp.x, pp.z)) continue;
        if (py >= pp.y - 0.08 && a.y <= pp.y + 0.02 && pp.y > top) { top = pp.y; land = i; }
      }
      if (land >= 0 && a.vy <= 0) {
        if (!a.grounded) this.ev({ type: 'land', slot: a.idx });
        a.y = top; a.vy = 0; a.grounded = true; a.on = land;
        // falling tiles crack when stepped on
        const pl = c.plats[land];
        if (type === 'arena' && pl.kind === 'hex' && c.minis[cmi] === 'tiles' && cmt > 1.5 && !this.cracks.has(pl.tile)) { this.cracks.set(pl.tile, this.t); a.stats.tilesCracked++; this.ev({ type: 'tile', tile: pl.tile, slot: a.idx }); }
      } else { a.grounded = false; a.on = -1; }
      // tower column
      for (const o of c.obs) if (o.kind === 'column' && a.y < o.len) {
        const d = Math.hypot(a.x - o.x, a.z - o.z), m = o.r + CG_RADIUS;
        if (d < m && d > 1e-6) { a.x = o.x + ((a.x - o.x) / d) * m; a.z = o.z + ((a.z - o.z) / d) * m; }
      }
      // obstacles
      if (a.hitT <= 0) this.obstacles(a, rt);
      // falling off
      if (a.y < c.fallY) {
        a.stats.falls++;
        if (arenaLike) {
          this.eliminate(a, 'down', this.t);
          this.ev({ type: 'fall', slot: a.idx, out: true, round: this.round });
        } else { a.respawnT = CG_RESPAWN_SEC; a.state = CgState.Respawn; this.ev({ type: 'fall', slot: a.idx, out: false }); }
        continue;
      }
      // progress, checkpoints, finish
      if (type === 'dash') {
        a.progress = Math.max(0, Math.min(c.length, a.z)); a.best = Math.max(a.best, a.progress);
        if (a.grounded) while (a.cp + 1 < c.checkpoints.length && a.z >= c.checkpoints[a.cp + 1].at) a.cp++;
        if (a.z >= c.length && a.y > -0.5) this.qualify(a);
      } else if (type === 'tower') {
        a.progress = Math.max(0, a.y); a.best = Math.max(a.best, a.progress);
        if (a.grounded) while (a.cp + 1 < c.checkpoints.length && a.y >= c.checkpoints[a.cp + 1].at - 0.01) a.cp++;
        if (a.grounded && a.y >= c.top - 0.05) this.qualify(a);
      } else a.progress = Math.max(0, 20 - Math.hypot(a.x, a.z));
      a.state = a.stunT > 0 ? (a.pushedT > 0 ? CgState.Stun : CgState.Stun) : a.diveT > 0 ? CgState.Dive : !a.grounded ? (a.vy > 0 ? CgState.Jump : CgState.Fall) : Math.hypot(a.vx, a.vz) > 0.8 ? CgState.Run : CgState.Idle;
      if (a.pushCd > CG_PUSH_COOLDOWN - 0.3) a.state = CgState.Push;
    }
    // bumping between runners (index order)
    const al = this.runners.filter((r) => this.racing(r));
    for (let i = 0; i < al.length; i++) for (let j = i + 1; j < al.length; j++) {
      const a = al[i], b = al[j];
      if (Math.abs(a.y - b.y) > 1.2) continue;
      const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz), m = CG_RADIUS * 2;
      if (d < m && d > 1e-6) { const k = (m - d) / 2; a.x -= (dx / d) * k; a.z -= (dz / d) * k; b.x += (dx / d) * k; b.z += (dz / d) * k; }
    }
    // end of stage
    const keep = this.rplan.keep;
    if (type === 'dash' || type === 'tower') {
      if (this.qualified >= keep) return this.endRound('qualified');
      if (this.runners.filter((r) => this.racing(r) || (r.alive && r.order === 0)).length === 0) return this.endRound('qualified');
    } else if (this.aliveList().length <= keep) return this.endRound('eliminations');
    if (type === 'arena' && this.miniStarts.length === 3 && cmt >= CG_MINI_SEC) return this.endRound('time-cap');
    if (rt >= CG_CAP[type]) this.endRound('time-cap');
  }

  /** armed jump trigger: about to step off the platform edge, or a low arm about to sweep through */
  private autoJumpNow(a: Runner, avail: boolean[], pos: { x: number; y: number; z: number; vx: number; vz: number }[], rt: number): boolean {
    const c = this.course;
    const sp = Math.hypot(a.vx, a.vz);
    if (sp > 1) {
      const k = 0.32 / sp, lx = a.x + a.vx * k, lz = a.z + a.vz * k;
      const pl = c.plats[a.on], pp = pos[a.on];
      if (!this.contains(pl, lx, lz, pp.x, pp.z)) {
        let other = false;
        for (let i = 0; i < c.plats.length; i++) if (i !== a.on && avail[i] && Math.abs(pos[i].y - pp.y) < 0.05 && this.contains(c.plats[i], lx, lz, pos[i].x, pos[i].z)) { other = true; break; }
        if (!other) {
          if (sp >= 4.6) return true;
          // too slow to clear a gap: an armed runner holds at the edge instead of stepping off
          a.vx = 0; a.vz = 0;
        }
      }
    }
    for (const o of c.obs) {
      if ((o.kind !== 'bar' && o.kind !== 'sweeper') || o.high || !obsActive(o, rt) || Math.abs(o.y - 0.55 - a.y) > 0.3) continue;
      for (const dt of [0.08, 0.16, 0.24]) {
        const ang = obsAngle(o, rt + dt), cx = Math.cos(ang), cz = Math.sin(ang);
        const ax = o.kind === 'bar' ? o.x - cx * o.len : o.x, az = o.kind === 'bar' ? o.z - cz * o.len : o.z, bx = o.x + cx * o.len, bz = o.z + cz * o.len;
        const sx = bx - ax, sz = bz - az, f = Math.max(0, Math.min(1, ((a.x + a.vx * dt - ax) * sx + (a.z + a.vz * dt - az) * sz) / (sx * sx + sz * sz)));
        if (Math.hypot(a.x + a.vx * dt - (ax + sx * f), a.z + a.vz * dt - (az + sz * f)) < CG_RADIUS + 0.45) return true;
      }
    }
    return false;
  }

  private obstacles(a: Runner, rt: number) {
    const c = this.course;
    const h = a.diveT > 0 ? 0.6 : 1.5;
    for (const o of c.obs) {
      if (!obsActive(o, rt)) continue;
      let hit = false, nx = 0, nz = 0, power = 9;
      if (o.kind === 'bar' || o.kind === 'sweeper') {
        const base = c.type === 'tower' ? o.y - 0.55 : 0;
        const feet = a.y, barY = o.y;
        if (!(feet < barY + 0.25 && feet + h > barY - 0.25)) continue;
        void base;
        const ang = obsAngle(o, rt), cx = Math.cos(ang), cz = Math.sin(ang);
        const ax = o.kind === 'bar' ? o.x - cx * o.len : o.x, az = o.kind === 'bar' ? o.z - cz * o.len : o.z;
        const bx = o.x + cx * o.len, bz = o.z + cz * o.len;
        const sx = bx - ax, sz = bz - az, L2 = sx * sx + sz * sz;
        const f = Math.max(0, Math.min(1, ((a.x - ax) * sx + (a.z - az) * sz) / L2));
        const qx = ax + sx * f, qz = az + sz * f, d = Math.hypot(a.x - qx, a.z - qz);
        if (d < CG_RADIUS + 0.32) {
          hit = true;
          // shove along the bar's travel direction
          const w = o.kind === 'bar' ? o.omega : o.omega + o.accel * Math.max(0, rt - o.from);
          const rx = qx - o.x, rz = qz - o.z;
          nx = -rz * Math.sign(w); nz = rx * Math.sign(w);
          const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
          power = 7 + Math.min(6, Math.abs(w) * Math.hypot(rx, rz) * 0.6);
        }
      } else if (o.kind === 'hammer' || o.kind === 'wall') {
        if (a.y > (o.kind === 'hammer' ? 2.4 : 1.9)) continue;
        const hx = obsX(o, rt);
        const dx = a.x - hx, dz = a.z - o.z;
        if (Math.abs(dx) < o.hx + CG_RADIUS && Math.abs(dz) < o.hz + CG_RADIUS) {
          hit = true;
          const v = o.amp * o.omega * Math.cos(o.omega * rt + o.phase);
          if (o.kind === 'hammer') { nx = Math.sign(v) || Math.sign(dx) || 1; nz = -0.35; power = 9 + Math.abs(v) * 0.6; }
          else { const ex = o.hx + CG_RADIUS - Math.abs(dx), ez = o.hz + CG_RADIUS - Math.abs(dz); if (ex < ez) { nx = Math.sign(dx) || 1; nz = 0; } else { nx = 0; nz = Math.sign(dz) || -1; } power = 6; a.x += nx * Math.min(ex, 0.5); a.z += nz * Math.min(ez, 0.5); }
        }
      } else if (o.kind === 'bumper') {
        if (a.y > 1.8) continue;
        const bp = bumperPos(o, rt);
        const dx = a.x - bp.x, dz = a.z - bp.z, d = Math.hypot(dx, dz);
        if (d < o.r + CG_RADIUS) { hit = true; nx = dx / (d || 1); nz = dz / (d || 1); power = 8; }
      }
      if (hit) {
        a.vx = nx * power; a.vz = nz * power; a.vy = Math.max(a.vy, 3.6); a.grounded = false; a.on = -1;
        a.stunT = CG_STUN_SEC; a.hitT = 0.5; a.diveT = 0; a.stats.hits++;
        this.ev({ type: 'hit', slot: a.idx, by: o.kind, id: o.id });
        return;
      }
    }
  }

  private qualify(a: Runner) {
    if (a.order > 0) return;
    a.order = ++this.qualified; a.stats.qualified++;
    a.vx = a.vz = 0; a.state = CgState.Qualified;
    this.ev({ type: 'qualify', slot: a.idx, order: a.order, last: this.qualified === this.rplan.keep });
  }

  private eliminate(a: Runner, how: 'down' | 'cut', key: number) {
    a.alive = false; a.inMatch = false; a.elimRound = this.round; a.elimKey = key;
    if (how === 'down') { a.state = CgState.Out; a.downT = 0; } else a.state = CgState.Out;
  }

  tieKey(i: number) { return Math.imul(((i + 1) * 2654435761) ^ this.seed ^ (this.round * 7919), 2246822519) >>> 0; }
  /** standings of the current round, best first (qualified by order, then progress / survival) */
  standings(): number[] {
    const arenaLike = this.type === 'arena' || this.type === 'grand';
    return this.aliveList().map((r) => r.idx).sort((p, q) => {
      const A = this.runners[p], B = this.runners[q];
      if ((A.order > 0) !== (B.order > 0)) return A.order > 0 ? -1 : 1;
      if (A.order > 0) return A.order - B.order;
      const ka = arenaLike ? A.progress : A.best, kb = arenaLike ? B.progress : B.best;
      if (Math.abs(ka - kb) > 1e-6) return kb - ka;
      return this.tieKey(p) - this.tieKey(q);
    });
  }

  private endRound(reason: string) {
    const keep = this.rplan.keep;
    let st = this.standings();
    if (st.length < keep) {
      // more runners fell in the same instant than places were left: the latest fallers are saved (published rule: latest fall, then seeded key)
      const fallen = this.runners.filter((r) => r.elimRound === this.round && !r.inMatch).sort((p, q) => q.elimKey - p.elimKey || this.tieKey(p.idx) - this.tieKey(q.idx));
      for (const r of fallen) {
        if (st.length >= keep) break;
        Object.assign(r, { alive: true, inMatch: true, elimRound: -1, elimKey: 0, y: 0, x: r.x * 0.3, z: r.z * 0.3, vx: 0, vy: 0, vz: 0, state: CgState.Victory });
        st.push(r.idx);
        this.ev({ type: 'saved', slot: r.idx });
      }
    }
    if (st.length > keep) {
      st.slice(keep).forEach((s, k) => { this.eliminate(this.runners[s], 'cut', 1e9 - k); this.ev({ type: 'cut', slot: s, round: this.round }); });
      st = st.slice(0, keep);
    }
    for (const s of st) { const a = this.runners[s]; a.stats.roundsSurvived++; a.state = CgState.Victory; a.order = Math.max(a.order, 1); }
    this.ev({ type: 'round_end', round: this.round, reason, survivors: st });
    this.phase = CgPhase.Results; this.phaseT0 = this.t;
    if (this.round === 3) {
      this.winner = st[0] ?? -1;
      if (this.winner >= 0) { this.ev({ type: 'winner', slot: this.winner, reason }); this.highlights.push({ t: this.t, label: 'Chaos Champion', intensity: 1 }); }
    }
  }

  finalOrder(): number[] {
    return this.runners.map((r) => r.idx).sort((p, q) => {
      if (p === this.winner) return -1; if (q === this.winner) return 1;
      const A = this.runners[p], B = this.runners[q];
      const ra = A.inMatch ? 99 : A.elimRound, rb = B.inMatch ? 99 : B.elimRound;
      if (ra !== rb) return rb - ra;
      if (A.elimKey !== B.elimKey) return B.elimKey - A.elimKey;
      return this.tieKey(p) - this.tieKey(q);
    });
  }

  nextSeq() { return ++this.seqOut; }

  frame(): number[] {
    const f: number[] = [];
    const c = this.course, rt = Math.max(0, this.rt);
    const st = this.phase === CgPhase.Play ? this.standings() : [];
    for (const a of this.runners) {
      const flags = (!a.inMatch ? CgFlag.Eliminated : 0) | (a.grounded ? CgFlag.Grounded : 0) | (a.pushedT > 0 ? CgFlag.Pushed : 0);
      f.push(r2(a.x), r2(a.y), r2(a.z), r3(a.yaw), a.state, flags, r2(a.best), r2(Math.hypot(a.vx, a.vz)), a.order, a.respawnT > 0 ? 1 : 0);
    }
    const { mi, mt } = this.phase === CgPhase.Play ? this.miniClock() : { mi: -1, mt: 0 };
    void c; void rt;
    f.push(this.round, this.phase, r2(this.pt), this.aliveList().length, this.rplan.keep, this.qualified, mi, r2(mi >= 0 ? mt : 0), st[0] ?? -1, 0);
    return f;
  }
}

/** pointy top hexagon (vertex toward +z / -z) of circumradius R, centred at the origin */
export function hexContains(R: number, dx: number, dz: number): boolean {
  const ax = Math.abs(dx), az = Math.abs(dz);
  return ax <= R * 0.8660254 && az <= R - ax * 0.5773503;
}

export const r2 = (v: number) => Math.round(v * 100) / 100 || 0;
export const r3 = (v: number) => Math.round(v * 1000) / 1000 || 0;
