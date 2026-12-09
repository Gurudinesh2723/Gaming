/**
 * PROXPLAY SMASH engine — deterministic top-down rigid-body demolition derby.
 *
 *  - Fixed 60 Hz step, 2 substeps for integration + collisions. mulberry32 only.
 *  - Car = rigid body (mass, yaw inertia m(L²+W²)/12) whose collision shape is a capsule approximated by two
 *    circles of radius W/2 on the long axis. Contacts are resolved with impulses at the contact point
 *    (restitution + Coulomb friction), so off-centre hits spin cars.
 *  - Tyres: engine force along heading scaled by surface traction; lateral grip removes sideways velocity up to
 *    a friction limit (beyond it the car slides → Skidding flag); yaw control toward steer × turn rate is
 *    limited by grip (ice = long spins). Linear drag + rolling resistance per surface, speed cap per surface.
 *  - Damage ∝ (closing speed at contact − 2)^1.35 × mass ratio × zone factor (front bumper 0.55, rear 1.1,
 *    sides 1.35) × attacker ram bonus (front hits) ÷ armour × brace (0.55) × overtime. Energy 0 → wrecked.
 *  - Brace: −45% damage taken but −55% engine power and −30% top speed. Boost: tank 0..1, ×power & +35% top speed.
 *  - Arena: circular wall radius 30 m shrinking to 16 m between 70 and 105 s; damage ×1.4 from 90 s (anti-stall).
 */
import { mulberry32, type Rng } from '../../rng';
import { clamp, clamp01, r3, wrapAngle } from '../common';
import {
  CHASSIS, SMASH_OVERTIME, SMASH_PRESETS, SMASH_SHRINK, SMASH_TIME_LIMIT, VENUES, arenaRadiusAt, venueFeatures,
  type ChassisStats, type SurfacePhys, type VenuePatch, type VenuePhys,
} from './catalog';
import { SMASH_ARENA_RADIUS, SMASH_FRAME_STRIDE, SmashField, SmashFlag } from './types';
import type { CarConfig, SmashAction, SmashEvent, SmashHitZone, SmashObstacle, SmashStrategy, SmashVenueId } from './types';

export const SMASH_TUNING = { DMG_K: 0.42, MIN_IMPACT: 3, FRIENDLY: 0.3, E_CAR: 0.38, E_WALL: 0.4, MU: 0.45, LAT_G: 19, YAW_K: 11 };
const ZONE_F: Record<SmashHitZone, number> = { front: 0.55, rear: 1.1, left: 1.35, right: 1.35 };
const ZONES: SmashHitZone[] = ['front', 'rear', 'left', 'right'];

export interface Car {
  idx: number; team: number; name: string; cfg: CarConfig; st: ChassisStats; strat: SmashStrategy;
  x: number; z: number; h: number; vx: number; vz: number; w: number;
  im: number; iI: number; off: number; rad: number;
  energy: number; boost: number; boosting: boolean; boostOffT: number; braced: boolean; brake: boolean;
  wrecked: boolean; wreckT: number; skidding: boolean; steer: number; throttle: number;
  dents: [number, number, number, number];
  lastHitBy: number; lastHitT: number; preVx: number; preVz: number; flankT: number; flankSide: number; runupT: number;
  act: SmashAction; target: number; randTarget: number; striking: number; circleT: number; stuckT: number; reverseT: number; hazardT: number; orbitDir: number;
  // stats
  dealt: number; taken: number; hits: number; bigHits: number; boosts: number; kills: number; distance: number;
  speedSum: number; slideSum: number; steps: number; skidSteps: number; maxImpact: number; wallHits: number;
}

export interface SmashWorld {
  t: number; step: number; venue: SmashVenueId; phys: VenuePhys; obstacles: SmashObstacle[]; patches: VenuePatch[];
  cars: Car[]; teams: number; rng: Rng; radius: number;
  onBoost?: (c: Car) => void;
}

export const DEFAULT_ACTION: SmashAction = { target: null, maneuver: 'ram', throttle: 1, boost: true, brace: false };

export function createWorld(seed: number, venue: SmashVenueId, cars: { name: string; team: number; cfg: CarConfig; strat: SmashStrategy }[]): SmashWorld {
  const rng = mulberry32((seed >>> 0) ^ 0x5a5a1234);
  const feat = venueFeatures(venue);
  const teams = Math.max(2, ...cars.map((c) => c.team + 1));
  const w: SmashWorld = { t: 0, step: 0, venue, phys: VENUES[venue].phys, obstacles: feat.obstacles, patches: feat.patches, cars: [], teams, rng, radius: SMASH_ARENA_RADIUS };
  // spawn: teams evenly around the ring (random global rotation → no fixed side advantage)
  const rot = rng() * Math.PI * 2;
  const teamIds = [...new Set(cars.map((c) => c.team))].sort((a, b) => a - b);
  const spawnR = 19;
  cars.forEach((c, idx) => {
    const st = CHASSIS[c.cfg.chassis].stats;
    const ti = teamIds.indexOf(c.team);
    const mates = cars.filter((o) => o.team === c.team);
    const k = mates.indexOf(c);
    const spread = mates.length > 1 ? (k / (mates.length - 1) - 0.5) * 0.5 * (mates.length - 1) : 0;
    const base = rot + (ti * Math.PI * 2) / teamIds.length;
    const ang = base + (ti % 2 === 1 && teamIds.length === 2 ? -spread : spread);
    const x = Math.cos(ang) * spawnR + (rng() - 0.5) * 1.2, z = Math.sin(ang) * spawnR + (rng() - 0.5) * 1.2;
    const hj = (rng() - 0.5) * 0.12;
    w.cars.push({
      idx, team: c.team, name: c.name, cfg: c.cfg, st, strat: c.strat,
      x, z, h: wrapAngle(ang + Math.PI + hj), vx: 0, vz: 0, w: 0,
      im: 1 / st.mass, iI: 12 / (st.mass * (st.length * st.length + st.width * st.width)), off: st.length / 2 - st.width / 2, rad: st.width / 2,
      energy: 100, boost: 1, boosting: false, boostOffT: 10, braced: false, brake: false, wrecked: false, wreckT: -1, skidding: false, steer: 0, throttle: 0,
      dents: [0, 0, 0, 0], lastHitBy: -1, lastHitT: -1e9, preVx: 0, preVz: 0, flankT: 0, flankSide: idx % 2 ? 1 : -1, runupT: 0,
      act: { ...DEFAULT_ACTION }, target: -1, randTarget: -1, striking: 0, circleT: 0, stuckT: 0, reverseT: 0, hazardT: -1e9, orbitDir: idx % 2 ? 1 : -1,
      dealt: 0, taken: 0, hits: 0, bigHits: 0, boosts: 0, kills: 0, distance: 0, speedSum: 0, slideSum: 0, steps: 0, skidSteps: 0, maxImpact: 0, wallHits: 0,
    });
  });
  return w;
}

// ------------------------------------------------------------------ surface

function surfaceAt(w: SmashWorld, x: number, z: number): { s: SurfacePhys; patch: VenuePatch | null } {
  for (const p of w.patches) {
    const dx = x - p.x, dz = z - p.z;
    if (dx * dx + dz * dz < p.r * p.r) return { s: { ...w.phys, ...p.mod }, patch: p };
  }
  return { s: w.phys, patch: null };
}

// ------------------------------------------------------------------ simulation

export class SmashSim {
  readonly w: SmashWorld;
  events: SmashEvent[] = [];
  pending: SmashEvent[] = [];
  highlights: { t: number; label: string; intensity: number }[] = [];
  private pairT = new Map<number, number>();
  private shrinkAnnounced = false;
  private otAnnounced = false;
  ended: 'last-standing' | 'team-wipe' | 'time' | null = null;

  constructor(w: SmashWorld) { this.w = w; }

  emit(e: SmashEvent) { this.events.push(e); this.pending.push(e); }

  /** One 1/60 s step. Controls are recomputed at 10 Hz. */
  step() {
    const w = this.w;
    if (this.ended) return;
    if (w.step % 6 === 0) for (const c of w.cars) control(w, c);
    const dt = 1 / 120;
    for (let s = 0; s < 2; s++) {
      for (const c of w.cars) this.integrate(c, dt);
      this.collisions();
    }
    w.step++;
    w.t = Math.round(w.step) / 60;
    w.radius = arenaRadiusAt(w.t);
    if (!this.shrinkAnnounced && w.t >= SMASH_SHRINK.start) {
      this.shrinkAnnounced = true;
      this.emit({ t: r3(w.t), type: 'arena', phase: 'shrink-start', radius: SMASH_ARENA_RADIUS, finalRadius: SMASH_SHRINK.finalRadius, until: SMASH_SHRINK.end });
    }
    if (!this.otAnnounced && w.t >= SMASH_OVERTIME.start) {
      this.otAnnounced = true;
      this.emit({ t: r3(w.t), type: 'arena', phase: 'overtime', radius: r3(w.radius), finalRadius: SMASH_SHRINK.finalRadius, until: SMASH_TIME_LIMIT });
      this.highlights.push({ t: r3(w.t), label: `Overtime · damage ×${SMASH_OVERTIME.damageMul}`, intensity: 0.5 });
    }
    for (const c of w.cars) {
      if (c.wrecked) continue;
      const sp = Math.hypot(c.vx, c.vz);
      c.steps++; c.speedSum += sp; c.distance += sp / 60;
      const vs = Math.abs(-c.vx * Math.sin(c.h) + c.vz * Math.cos(c.h));
      c.slideSum += vs;
      if (c.skidding) c.skidSteps++;
      this.hazards(c, sp);
    }
    this.checkEnd();
  }

  private hazards(c: Car, sp: number) {
    const w = this.w;
    if (w.t - c.hazardT < 0.8) return;
    const { patch } = surfaceAt(w, c.x, c.z);
    let kind: 'mud-splash' | 'sand-plume' | 'ice-spin' | null = null, inten = 0;
    if (w.venue === 'mudpit' && (patch || c.boosting) && sp > 4) { kind = 'mud-splash'; inten = clamp01(sp / 12); }
    else if (w.venue === 'dunes' && (c.boosting || (patch && sp > 5))) { kind = 'sand-plume'; inten = clamp01(sp / 16); }
    else if (w.venue === 'ice' && c.skidding && Math.abs(c.w) > 2.2) { kind = 'ice-spin'; inten = clamp01(Math.abs(c.w) / 5); }
    if (kind) { c.hazardT = w.t; this.emit({ t: r3(w.t), type: 'hazard', kind, a: c.idx, x: r3(c.x), z: r3(c.z), intensity: r3(inten) }); }
  }

  private integrate(c: Car, dt: number) {
    const w = this.w;
    if (c.wrecked) {
      const k = Math.exp(-2.5 * dt);
      c.vx *= k; c.vz *= k; c.w *= Math.exp(-3 * dt);
      c.x += c.vx * dt; c.z += c.vz * dt; c.h = wrapAngle(c.h + c.w * dt);
      return;
    }
    const { s } = surfaceAt(w, c.x, c.z);
    const st = c.st;
    // boost tank
    if (c.boosting) {
      c.boost -= 0.6 * dt;
      if (c.boost <= 0) { c.boost = 0; c.boosting = false; }
      c.boostOffT = 0;
    } else { c.boost = Math.min(1, c.boost + st.boostRegen * dt); c.boostOffT += dt; }
    const co = Math.cos(c.h), si = Math.sin(c.h);
    let vf = c.vx * co + c.vz * si;
    let vs = -c.vx * si + c.vz * co;
    const vcap = st.vmax * s.speedCap * (c.boosting ? 1.4 : 1) * (c.braced ? 0.7 : 1);
    let acc = 0;
    const thr = c.throttle;
    if (thr > 0) {
      const pow = st.accel * s.traction * thr * (c.boosting ? st.boostPower * w.phys.boostMul : 1) * (c.braced ? 0.45 : 1);
      acc = pow * clamp(1 - vf / vcap, 0, 1.5);
    } else if (thr < 0) {
      acc = st.accel * 0.6 * s.traction * thr * clamp(1 + vf / (0.4 * vcap), 0, 1.5);
    }
    if (c.brake) acc -= Math.sign(vf) * Math.min(Math.abs(vf) / dt, 12 * s.grip * st.grip);
    vf += acc * dt;
    if (vf > vcap) vf -= (vf - vcap) * Math.min(1, 1.5 * dt);
    // lateral tyre grip (friction-limited)
    const maxLat = SMASH_TUNING.LAT_G * s.grip * st.grip * dt;
    if (Math.abs(vs) > maxLat) { vs -= Math.sign(vs) * maxLat; c.skidding = Math.abs(vs) > 1.5; } else { vs = 0; c.skidding = false; }
    let vx = vf * co - vs * si, vz = vf * si + vs * co;
    // drag + rolling resistance
    const dk = Math.max(0, 1 - s.drag * dt);
    vx *= dk; vz *= dk;
    const sp = Math.hypot(vx, vz);
    if (sp > 1e-6) { const nsp = Math.max(0, sp - s.roll * dt); vx *= nsp / sp; vz *= nsp / sp; }
    c.vx = vx; c.vz = vz;
    // yaw
    const spdF = clamp(Math.abs(vf) / 6, 0.15, 1);
    const desired = c.steer * st.turn * spdF * (vf < -0.5 ? -1 : 1);
    c.w += (desired - c.w) * clamp(SMASH_TUNING.YAW_K * s.grip * st.grip * dt, 0, 1);
    c.h = wrapAngle(c.h + c.w * dt);
    c.x += c.vx * dt; c.z += c.vz * dt;
  }

  // ------------------------------------------------------------------ collisions

  private collisions() {
    const cars = this.w.cars;
    for (const c of cars) { c.preVx = c.vx; c.preVz = c.vz; }
    for (let i = 0; i < cars.length; i++) {
      for (let j = i + 1; j < cars.length; j++) this.carCar(cars[i], cars[j]);
    }
    for (const c of cars) { this.walls(c); this.obstaclesHit(c); }
  }

  private circles(c: Car): [number, number, number, number] {
    const ox = Math.cos(c.h) * c.off, oz = Math.sin(c.h) * c.off;
    return [c.x + ox, c.z + oz, c.x - ox, c.z - oz];
  }

  private carCar(A: Car, B: Car) {
    const minD = A.rad + B.rad;
    const reach = A.off + B.off + minD;
    const dx0 = B.x - A.x, dz0 = B.z - A.z;
    if (dx0 * dx0 + dz0 * dz0 > reach * reach) return;
    const ca = this.circles(A), cb = this.circles(B);
    let best = -1, bnx = 0, bnz = 0, bpx = 0, bpz = 0;
    for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) {
      const ax = ca[a * 2], az = ca[a * 2 + 1], bx = cb[b * 2], bz = cb[b * 2 + 1];
      const dx = bx - ax, dz = bz - az;
      const d = Math.hypot(dx, dz);
      const pen = minD - d;
      if (pen > best && pen > 0) {
        best = pen;
        const nx = d > 1e-6 ? dx / d : 1, nz = d > 1e-6 ? dz / d : 0;
        bnx = nx; bnz = nz; bpx = ax + nx * A.rad; bpz = az + nz * A.rad;
      }
    }
    if (best <= 0) return;
    // contact point: midway between the two surfaces
    bpx -= bnx * best / 2; bpz -= bnz * best / 2;
    const impact = resolve(A, B, bnx, bnz, bpx, bpz, best, SMASH_TUNING.E_CAR);
    if (impact > SMASH_TUNING.MIN_IMPACT) this.carDamage(A, B, impact, bpx, bpz);
  }

  private carDamage(A: Car, B: Car, impact: number, px: number, pz: number) {
    const w = this.w;
    const zA = zoneOf(A, px, pz), zB = zoneOf(B, px, pz);
    const base = SMASH_TUNING.DMG_K * w.phys.dmgMul * Math.pow(impact - 2, 1.35) * (w.t >= SMASH_OVERTIME.start ? SMASH_OVERTIME.damageMul : 1);
    const friendly = A.team === B.team ? SMASH_TUNING.FRIENDLY : 1;
    const mt = A.st.mass + B.st.mass;
    // who drove into whom: each car's own approach speed along the contact normal (pre-impulse velocities)
    const nx = (B.x - A.x), nz = (B.z - A.z), nl = Math.hypot(nx, nz) || 1;
    const apA = Math.max(0, (A.preVx * nx + A.preVz * nz) / nl), apB = Math.max(0, -(B.preVx * nx + B.preVz * nz) / nl);
    const shA = apA / (apA + apB + 1e-6), shB = 1 - shA;
    const ra = 0.85 + 0.3 * w.rng(), rb = 0.85 + 0.3 * w.rng();
    const dmg = (V: Car, zV: SmashHitZone, H: Car, zH: SmashHitZone, shH: number, rnd: number) =>
      V.wrecked ? 0 : base * Math.pow((2 * H.st.mass) / mt, 0.5) * ZONE_F[zV] * (zH === 'front' ? H.st.ram : 1) / V.st.armor * (V.braced ? 0.55 : 1) * (H.braced ? 0.7 : 1) * friendly * (0.7 + 0.6 * shH) * rnd;
    const dA = dmg(A, zA, B, zB, shB, ra), dB = dmg(B, zB, A, zA, shA, rb);
    this.applyDamage(A, dA, zA, B);
    this.applyDamage(B, dB, zB, A);
    A.maxImpact = Math.max(A.maxImpact, impact); B.maxImpact = Math.max(B.maxImpact, impact);
    const key = A.idx * 64 + B.idx;
    if (impact > 3.5 && w.t - (this.pairT.get(key) ?? -1) > 0.3) {
      // after a solid hit both cars peel off to build a fresh run-up instead of shoving (keeps speed & big hits coming)
      if (impact > 6) { A.runupT = 0.9 + 0.5 * w.rng(); B.runupT = 0.9 + 0.5 * w.rng(); }
      this.pairT.set(key, w.t);
      if (!A.wrecked || !B.wrecked) { A.hits++; B.hits++; }
      const intensity = clamp01((impact - 3) / 18 + (dA + dB) / 60);
      if (intensity >= 0.55) { A.bigHits++; B.bigHits++; }
      this.emit({ t: r3(w.t), type: 'collision', a: A.idx, b: B.idx, intensity: r3(intensity), x: r3(px), z: r3(pz), zone: zA, zoneB: zB, dmgA: r3(dA), dmgB: r3(dB) });
      if (intensity >= 0.75) {
        const [hitter, victim, zone] = dB >= dA ? [A, B, zB] : [B, A, zA];
        this.highlights.push({ t: r3(w.t), label: `${zone === 'left' || zone === 'right' ? 'T bone' : zone === 'rear' ? 'Rear ender' : 'Head on'} · ${hitter.name} smashes ${victim.name}`, intensity: r3(intensity) });
      }
    }
  }

  applyDamage(V: Car, d: number, zone: SmashHitZone, by: Car | null) {
    if (d <= 0 || V.wrecked) return;
    const w = this.w;
    V.energy -= d; V.taken += d;
    V.dents[ZONES.indexOf(zone)] = Math.min(1, V.dents[ZONES.indexOf(zone)] + d / 35);
    if (by && by.team !== V.team) { by.dealt += d; V.lastHitBy = by.idx; V.lastHitT = w.t; }
    if (V.energy <= 0) {
      V.energy = 0; V.wrecked = true; V.wreckT = w.t; V.boosting = false; V.braced = false; V.throttle = 0; V.steer = 0;
      const killer = V.lastHitBy >= 0 && w.t - V.lastHitT < 5 ? w.cars[V.lastHitBy] : null;
      if (killer) killer.kills++;
      this.emit({ t: r3(w.t), type: 'wreck', a: V.idx, by: killer ? killer.idx : null, x: r3(V.x), z: r3(V.z) });
      this.highlights.push({ t: r3(w.t), label: `Wrecked · ${V.name}${killer ? ` by ${killer.name}` : ''}`, intensity: 0.9 });
    }
  }

  private walls(c: Car) {
    const w = this.w;
    if (Math.hypot(c.x, c.z) + c.off + c.rad < w.radius) return;
    const cc = this.circles(c);
    let best = 0, nx = 0, nz = 0, px = 0, pz = 0;
    for (let k = 0; k < 2; k++) {
      const x = cc[k * 2], z = cc[k * 2 + 1];
      const r = Math.hypot(x, z);
      const pen = r + c.rad - w.radius;
      if (pen > best && r > 1e-6) { best = pen; nx = x / r; nz = z / r; px = x + nx * c.rad; pz = z + nz * c.rad; }
    }
    if (best <= 0) return;
    const impact = resolve(c, null, nx, nz, px, pz, best, SMASH_TUNING.E_WALL);
    if (impact > 4) {
      const zone = zoneOf(c, px, pz);
      const d = 0.35 * SMASH_TUNING.DMG_K * Math.pow(impact - 2, 1.35) * ZONE_F[zone] / c.st.armor * (c.braced ? 0.55 : 1);
      const recent = c.lastHitBy >= 0 && w.t - c.lastHitT < 1.5 ? w.cars[c.lastHitBy] : null; // shoved into the wall
      this.applyDamage(c, d, zone, recent);
      c.wallHits++;
      if (impact > 6) this.emit({ t: r3(w.t), type: 'wall', a: c.idx, intensity: r3(clamp01((impact - 4) / 16)), x: r3(px), z: r3(pz) });
    }
  }

  private obstaclesHit(c: Car) {
    const w = this.w;
    if (!w.obstacles.length) return;
    let cc: [number, number, number, number] | null = null;
    w.obstacles.forEach((o, oi) => {
      const qx = o.x - c.x, qz = o.z - c.z, reach = o.r + c.off + c.rad;
      if (qx * qx + qz * qz > reach * reach) return;
      cc ??= this.circles(c);
      let best = 0, nx = 0, nz = 0, px = 0, pz = 0;
      for (let k = 0; k < 2; k++) {
        const dx = o.x - cc[k * 2], dz = o.z - cc[k * 2 + 1];
        const d = Math.hypot(dx, dz);
        const pen = c.rad + o.r - d;
        if (pen > best && d > 1e-6) { best = pen; nx = dx / d; nz = dz / d; px = cc[k * 2] + nx * c.rad; pz = cc[k * 2 + 1] + nz * c.rad; }
      }
      if (best <= 0) return;
      const impact = resolve(c, null, nx, nz, px, pz, best, SMASH_TUNING.E_WALL);
      if (impact > 4) {
        const zone = zoneOf(c, px, pz);
        const d = 0.5 * SMASH_TUNING.DMG_K * Math.pow(impact - 2, 1.35) * ZONE_F[zone] / c.st.armor * (c.braced ? 0.55 : 1);
        const recent = c.lastHitBy >= 0 && w.t - c.lastHitT < 1.5 ? w.cars[c.lastHitBy] : null;
        this.applyDamage(c, d, zone, recent);
        if (impact > 5) {
          this.emit({ t: r3(w.t), type: 'obstacle', a: c.idx, intensity: r3(clamp01((impact - 4) / 16)), x: r3(px), z: r3(pz), obstacle: oi });
          this.emit({ t: r3(w.t), type: 'hazard', kind: 'scrap-hit', a: c.idx, x: r3(px), z: r3(pz), intensity: r3(clamp01((impact - 4) / 16)) });
        }
      }
    });
  }

  private checkEnd() {
    const w = this.w;
    const alive = new Set(w.cars.filter((c) => !c.wrecked).map((c) => c.team));
    if (alive.size <= 1) this.ended = w.teams === new Set(w.cars.map((c) => c.team)).size && w.cars.length === w.teams ? 'last-standing' : 'team-wipe';
    else if (w.t >= SMASH_TIME_LIMIT - 1e-9) this.ended = 'time';
    if (this.ended) this.emit({ t: r3(w.t), type: 'end', reason: this.ended });
  }

  frame(): number[] {
    const cars = this.w.cars;
    const f = new Array<number>(cars.length * SMASH_FRAME_STRIDE);
    for (const c of cars) {
      const o = c.idx * SMASH_FRAME_STRIDE;
      f[o + SmashField.X] = r3(c.x); f[o + SmashField.Z] = r3(c.z); f[o + SmashField.Heading] = r3(c.h);
      f[o + SmashField.VX] = r3(c.vx); f[o + SmashField.VZ] = r3(c.vz);
      f[o + SmashField.Energy] = r3(c.energy / 100); f[o + SmashField.Boost] = r3(c.boost);
      f[o + SmashField.Flags] = (c.braced ? SmashFlag.Braced : 0) | (c.boosting ? SmashFlag.Boosting : 0) | (c.wrecked ? SmashFlag.Wrecked : 0) | (c.skidding ? SmashFlag.Skidding : 0);
      f[o + SmashField.DentFront] = r3(c.dents[0]); f[o + SmashField.DentRear] = r3(c.dents[1]);
      f[o + SmashField.DentLeft] = r3(c.dents[2]); f[o + SmashField.DentRight] = r3(c.dents[3]);
      f[o + SmashField.Steer] = r3(c.steer);
    }
    return f;
  }
}

/** Impulse resolution at a contact point. n points from A toward B (or toward the static surface). Returns closing speed. */
function resolve(A: Car, B: Car | null, nx: number, nz: number, px: number, pz: number, pen: number, e: number): number {
  const imA = A.wrecked ? A.im * 0.6 : A.im, iIA = A.iI;
  const imB = B ? (B.wrecked ? B.im * 0.6 : B.im) : 0, iIB = B ? B.iI : 0;
  // positional correction
  const totI = imA + imB;
  const corr = Math.max(0, pen - 0.01) * 0.8 / totI;
  A.x -= nx * corr * imA; A.z -= nz * corr * imA;
  if (B) { B.x += nx * corr * imB; B.z += nz * corr * imB; }
  const rAx = px - A.x, rAz = pz - A.z;
  const vAx = A.vx - A.w * rAz, vAz = A.vz + A.w * rAx;
  let rBx = 0, rBz = 0, vBx = 0, vBz = 0;
  if (B) { rBx = px - B.x; rBz = pz - B.z; vBx = B.vx - B.w * rBz; vBz = B.vz + B.w * rBx; }
  const rvx = vBx - vAx, rvz = vBz - vAz;
  const vn = rvx * nx + rvz * nz;
  if (vn >= 0) return 0;
  const rAn = rAx * nz - rAz * nx, rBn = rBx * nz - rBz * nx;
  const denom = imA + imB + rAn * rAn * iIA + rBn * rBn * iIB;
  const j = (-(1 + e) * vn) / denom;
  A.vx -= j * nx * imA; A.vz -= j * nz * imA; A.w -= j * rAn * iIA;
  if (B) { B.vx += j * nx * imB; B.vz += j * nz * imB; B.w += j * rBn * iIB; }
  // friction
  let tx = rvx - vn * nx, tz = rvz - vn * nz;
  const tl = Math.hypot(tx, tz);
  if (tl > 1e-6) {
    tx /= tl; tz /= tl;
    const rAt = rAx * tz - rAz * tx, rBt = rBx * tz - rBz * tx;
    const dT = imA + imB + rAt * rAt * iIA + rBt * rBt * iIB;
    const jt = Math.min(tl / dT, SMASH_TUNING.MU * j);
    A.vx += jt * tx * imA; A.vz += jt * tz * imA; A.w += jt * rAt * iIA;
    if (B) { B.vx -= jt * tx * imB; B.vz -= jt * tz * imB; B.w -= jt * rBt * iIB; }
  }
  // clamp spin rate
  A.w = clamp(A.w, -8, 8); if (B) B.w = clamp(B.w, -8, 8);
  return -vn;
}

/** Which side of car c a world point touches. 'right' = +90° from heading (toward +z when heading is +x). */
export function zoneOf(c: Car, px: number, pz: number): SmashHitZone {
  const dx = px - c.x, dz = pz - c.z;
  const co = Math.cos(c.h), si = Math.sin(c.h);
  const lx = dx * co + dz * si, ly = -dx * si + dz * co;
  if (Math.abs(lx) / (c.st.length / 2) > Math.abs(ly) / (c.st.width / 2) * 0.9) return lx >= 0 ? 'front' : 'rear';
  return ly >= 0 ? 'right' : 'left';
}

// ------------------------------------------------------------------ AI: targeting, maneuvers, strategies

const dist = (a: Car, b: Car) => Math.hypot(a.x - b.x, a.z - b.z);
function closing(from: Car, to: Car): number {
  const dx = to.x - from.x, dz = to.z - from.z, d = Math.hypot(dx, dz) || 1;
  return ((from.vx - to.vx) * dx + (from.vz - to.vz) * dz) / d;
}
const enemiesOf = (w: SmashWorld, c: Car) => w.cars.filter((o) => !o.wrecked && o.team !== c.team);

export function autoTarget(w: SmashWorld, c: Car): Car | null {
  const en = enemiesOf(w, c);
  if (!en.length) return null;
  const mode = c.strat.targeting;
  const mates = w.cars.filter((o) => !o.wrecked && o.team === c.team && o !== c);
  let best: Car | null = null, bs = -Infinity;
  for (const e of en) {
    const d = dist(c, e);
    let s: number;
    switch (mode) {
      case 'weakest': s = -e.energy - d * 0.6; break;
      case 'threat': s = Math.max(0, closing(e, c)) * 1.2 + e.st.mass / 400 + (c.lastHitBy === e.idx && w.t - c.lastHitT < 4 ? 8 : 0) + (w.t - e.lastHitT < 2 ? 6 : 0) - d * 0.5; break;
      case 'biggest': s = (e.st.mass / 1000) * (e.energy / 100) * 12 + e.dealt * 0.05 - d * 0.3; break;
      case 'random': s = e.idx === c.randTarget ? 100 : -d; break;
      default: s = -d;
    }
    if (c.strat.teamwork > 0.5) for (const m of mates) if (m.target === e.idx) s += 8 * c.strat.teamwork;
    if (e.idx === c.target) s += 4;
    if (s > bs) { bs = s; best = e; }
  }
  return best;
}

function mostDangerous(w: SmashWorld, c: Car): Car | null {
  let best: Car | null = null, bs = -Infinity;
  for (const e of enemiesOf(w, c)) {
    const d = dist(c, e);
    const s = Math.max(0, closing(e, c)) / Math.max(3, d) * 10 - d * 0.15;
    if (s > bs) { bs = s; best = e; }
  }
  return best;
}

/** Low-level controller, 10 Hz: maneuver → steer/throttle/boost/brace. */
export function control(w: SmashWorld, c: Car) {
  if (c.wrecked) { c.throttle = 0; c.steer = 0; c.boosting = false; c.braced = false; c.brake = false; return; }
  const a = c.act;
  let tgt: Car | null = null;
  if (a.target != null) { const t = w.cars[a.target]; if (t && !t.wrecked && t.team !== c.team) tgt = t; }
  if (!tgt) tgt = autoTarget(w, c);
  c.target = tgt ? tgt.idx : -1;
  const threat = mostDangerous(w, c) ?? tgt;
  const sp = Math.hypot(c.vx, c.vz);
  const fx = Math.cos(c.h), fz = Math.sin(c.h);
  let gx = 0, gz = 0, spdF = 1, wantBoost = false, brake = false, avoidWall = 1;
  let maneuver = a.maneuver;
  if (c.striking > 0) { c.striking -= 0.1; maneuver = 'ram'; }
  if (!tgt) maneuver = 'hold';
  switch (maneuver) {
    case 'ram': {
      const d = dist(c, tgt!);
      const lead = clamp(d / Math.max(10, sp + 6), 0, 1);
      gx = tgt!.x + tgt!.vx * lead; gz = tgt!.z + tgt!.vz * lead;
      if (d > 9) { // swing wide to hit the flank instead of the armoured nose/rear
        const tfx = Math.cos(tgt!.h), tfz = Math.sin(tgt!.h);
        const ux = (c.x - tgt!.x) / d, uz = (c.z - tgt!.z) / d;
        const along = ux * tfx + uz * tfz;
        if (Math.abs(along) > 0.6) {
          const side = (-tfz * ux + tfx * uz) >= 0 ? 1 : -1;
          gx += -tfz * side * 3; gz += tfx * side * 3;
        }
      }
      if (c.runupT > 0) { // peel away from the target to set up the next high-speed hit
        c.runupT -= 0.1;
        const ux = (c.x - tgt!.x) / (d || 1), uz = (c.z - tgt!.z) / (d || 1);
        gx = c.x + (ux - uz * c.flankSide * 0.8) * 12; gz = c.z + (uz + ux * c.flankSide * 0.8) * 12;
        if (d > 15) c.runupT = 0;
      } else if (c.flankT > 0) { // break a head-on shoving match: loop round to its flank
        c.flankT -= 0.1;
        const tfx = Math.cos(tgt!.h), tfz = Math.sin(tgt!.h);
        gx = tgt!.x - tfz * c.flankSide * 7 - tfx * 2; gz = tgt!.z + tfx * c.flankSide * 7 - tfz * 2;
      }
      wantBoost = d < 26 && d > 4 && c.runupT <= 0;
      avoidWall = d < 12 ? 0.3 : 1;
      break;
    }
    case 'circle': {
      const d = dist(c, tgt!);
      const ux = (c.x - tgt!.x) / (d || 1), uz = (c.z - tgt!.z) / (d || 1);
      const ang = 0.7 * c.orbitDir;
      const rx = ux * Math.cos(ang) - uz * Math.sin(ang), rz = ux * Math.sin(ang) + uz * Math.cos(ang);
      gx = tgt!.x + rx * 11; gz = tgt!.z + rz * 11;
      spdF = 0.85;
      const tfx = Math.cos(tgt!.h), tfz = Math.sin(tgt!.h);
      const exposure = Math.abs(ux * tfx + uz * tfz); // 0 = I'm at its side
      c.circleT += 0.1;
      if ((exposure < 0.45 && d < 18) || d < 6 || c.circleT > 5) { c.striking = 1.5; c.circleT = 0; gx = tgt!.x + tgt!.vx * 0.3; gz = tgt!.z + tgt!.vz * 0.3; spdF = 1; wantBoost = true; }
      break;
    }
    case 'evade': {
      const th = threat!;
      const d = dist(c, th);
      let ax = (c.x - th.x) / (d || 1), az = (c.z - th.z) / (d || 1);
      // sidestep perpendicular to the threat's velocity
      const tv = Math.hypot(th.vx, th.vz);
      if (tv > 2) { const px = -th.vz / tv, pz = th.vx / tv; const sgn = px * ax + pz * az >= 0 ? 1 : -1; ax += px * sgn * 0.8; az += pz * sgn * 0.8; }
      const r = Math.hypot(c.x, c.z);
      ax -= (c.x / (r || 1)) * clamp((r - w.radius * 0.45) / (w.radius * 0.4), 0, 1.2);
      az -= (c.z / (r || 1)) * clamp((r - w.radius * 0.45) / (w.radius * 0.4), 0, 1.2);
      gx = c.x + ax * 15; gz = c.z + az * 15;
      wantBoost = d < 12 && closing(th, c) > 4;
      break;
    }
    case 'defend': {
      const th = threat!;
      const d = dist(c, th);
      gx = th.x; gz = th.z;
      spdF = d > 16 ? 0.4 : 0.18;
      if (sp > 7) brake = true;
      break;
    }
    case 'hold':
    default: {
      if (threat) { gx = threat.x; gz = threat.z; } else { gx = 0; gz = 0; }
      spdF = sp < 2 ? 0.2 : 0;
      brake = sp > 1;
    }
  }
  // wall avoidance (look ahead)
  const ax = c.x + c.vx * 0.7 + fx * 3, az = c.z + c.vz * 0.7 + fz * 3;
  const ar = Math.hypot(ax, az);
  const k = clamp((ar - (w.radius - 7)) / 5, 0, 1) * avoidWall;
  if (k > 0) { gx = gx * (1 - k) + (-c.x * 0.5) * k; gz = gz * (1 - k) + (-c.z * 0.5) * k; }
  let err = wrapAngle(Math.atan2(gz - c.z, gx - c.x) - c.h);
  // slip compensation: on low grip, steer so the velocity (not just the nose) points at the goal
  if (sp > 3 && c.reverseT <= 0) {
    const slip = wrapAngle(Math.atan2(c.vz, c.vx) - c.h);
    if (Math.abs(slip) < 1.2) err = wrapAngle(err - slip * clamp(1.1 - w.phys.grip, 0, 0.9));
  }
  // obstacle avoidance
  for (const o of w.obstacles) {
    const rx = o.x - c.x, rz = o.z - c.z;
    const along = rx * fx + rz * fz;
    if (along <= 0 || along > 12) continue;
    const lat = -rx * fz + rz * fx;
    const clear = o.r + c.rad + 1.2;
    if (Math.abs(lat) < clear && !(tgt && Math.hypot(tgt.x - o.x, tgt.z - o.z) < o.r + 4 && maneuver === 'ram')) {
      err += (lat >= 0 ? -1 : 1) * (1 - along / 12) * 1.3;
    }
  }
  let steer = clamp(2.2 * err, -1, 1);
  let throttle = clamp(a.throttle, 0, 1) * spdF;
  if (Math.abs(err) > 1.6 && sp > 8) throttle *= 0.4;
  // stuck recovery
  if (sp < 2 && throttle > 0.3 && c.reverseT <= 0) { c.stuckT += 0.1; if (c.stuckT > 0.5) { c.reverseT = 0.7; c.stuckT = 0; } } else c.stuckT = Math.max(0, c.stuckT - 0.05);
  if (c.reverseT > 0) {
    throttle = -0.8; steer = -steer; c.reverseT -= 0.1;
    if (c.reverseT <= 0) { c.flankT = 2; c.flankSide = w.rng() < 0.5 ? -1 : 1; }
  }
  c.steer = steer; c.throttle = throttle; c.brake = brake;
  // boost
  const boostOk = a.boost && wantBoost && c.boost > 0.08 && Math.abs(err) < 0.3 && throttle > 0.5;
  if (boostOk && !c.boosting) {
    c.boosting = true;
    if (c.boostOffT > 0.4) { c.boosts++; emitBoost(w, c); }
  } else if (!boostOk) c.boosting = false;
  // brace: automatic when an impact is imminent (or always-on while defending/holding)
  let imminent = false;
  for (const o of w.cars) {
    if (o === c || o.wrecked) continue;
    const d = dist(c, o);
    const cl = closing(o, c) + closing(c, o) * 0.5;
    if (d < 9 && cl > 5 && d / cl < 0.6) { imminent = true; break; }
  }
  c.braced = a.brace && (imminent || ((maneuver === 'defend' || maneuver === 'hold') && !!threat && dist(c, threat) < 8));
  if (c.braced) c.boosting = false;
}

function emitBoost(w: SmashWorld, c: Car) { w.onBoost?.(c); }

/** Built-in strategy → action for one window. */
export function strategyAction(w: SmashWorld, c: Car, rng: Rng): SmashAction {
  const s = c.strat;
  const en = enemiesOf(w, c);
  const pick = rng();
  if (s.targeting === 'random' && en.length) c.randTarget = en[Math.floor(pick * en.length)].idx;
  if (!en.length || c.wrecked) return { target: null, maneuver: 'hold', throttle: 0, boost: false, brace: true };
  const late = w.t > 60;
  const avgEnemy = en.reduce((a, e) => a + e.energy, 0) / en.length;
  const behind = c.energy < avgEnemy - 5;
  const tgt = autoTarget(w, c);
  const throttle = r3(0.7 + 0.3 * s.aggression);
  const boost = s.boostUse > 0.45 || late;
  const lowE = c.energy < 100 * s.caution * 0.4;
  let act: SmashAction;
  switch (s.preset) {
    case 'bulldozer':
      act = { target: null, maneuver: 'ram', throttle: 1, boost: true, brace: false };
      break;
    case 'hunter-killer':
      act = { target: null, maneuver: tgt && (tgt.energy < 45 || late) ? 'ram' : 'circle', throttle, boost, brace: c.energy < 60 };
      break;
    case 'survivor': {
      const th = mostDangerous(w, c);
      const nearWall = Math.hypot(c.x, c.z) > w.radius - 6;
      if ((tgt && tgt.energy < 30 && c.energy > 45) || (late && behind) || w.t > 75 || (en.length === 1 && w.t > 35)) act = { target: null, maneuver: 'ram', throttle, boost, brace: true };
      else if (th && nearWall && dist(c, th) < 12) act = { target: null, maneuver: 'defend', throttle, boost: false, brace: true };
      else if (th && dist(c, th) < 22 && closing(th, c) > 2.5) act = { target: null, maneuver: 'evade', throttle: 0.85, boost: true, brace: true };
      else act = { target: null, maneuver: 'circle', throttle: 0.8, boost: false, brace: true };
      break;
    }
    case 'opportunist': {
      const busy = tgt && (w.t - tgt.lastHitT < 2 || tgt.energy < 50 || (en.length === 1 && tgt.energy < c.energy));
      act = { target: null, maneuver: busy || late ? 'ram' : 'circle', throttle, boost, brace: c.energy < 50 };
      break;
    }
    case 'tactician':
    default: {
      const mates = w.cars.filter((o) => !o.wrecked && o.team === c.team && o !== c && o.target >= 0 && !w.cars[o.target].wrecked);
      const focus = mates.length && s.teamwork > 0.5 ? mates[0].target : null;
      act = { target: focus, maneuver: c.energy > 35 || late ? 'ram' : 'defend', throttle, boost, brace: true };
    }
  }
  if (lowE && !late && s.preset !== 'bulldozer' && act.maneuver !== 'evade') act = { ...act, maneuver: 'evade', brace: true };
  return act;
}

export { SMASH_PRESETS };
