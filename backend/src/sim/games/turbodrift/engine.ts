/**
 * PROXPLAY TURBO DRIFT engine: deterministic kart race on a closed circuit.
 *
 *  - Fixed 60 Hz step. mulberry32 only (grid order + strategy rolls). Karts live in track coordinates (dist, d).
 *  - Speed: engine pulls toward a target = min(top speed × throttle × draft × boost, corner limit, traffic). The
 *    corner limit looks 96 m ahead: v = sqrt(grip × g × R_eff), R_eff = radius minus your lateral offset toward the
 *    inside (inside line = shorter but slower), with braking distance at 16 m/s².
 *  - Progress along the centre line = v / (1 − d·k): the inside of a corner covers less distance.
 *  - Drift (in corners): +5% grip, small speed scrub, charges the boost tank. Slipstream: within 2.5 to 18 m behind a
 *    kart in the same lane, up to +7.5% top speed and a trickle of boost. Boost: ×boostPower top speed, more accel.
 *  - Contact: rear contact (the kart behind loses the closing speed, the front kart is shoved) and side contact
 *    (pushed apart by mass share). Hard hits spin the lighter or struck kart. Ion mines: speed × 0.45 and a spin.
 *  - Finished karts drive a cool down lap as ghosts (no contact).
 */
import { mulberry32, type Rng } from '../../rng';
import { clamp, r2, r3 } from '../common';
import {
  KART_CHASSIS, TURBO_GRACE, TURBO_HAZARD_CHARGES, TURBO_HAZARD_LIFE, TURBO_PRESETS, TURBO_START_T, TURBO_TIME_LIMIT,
  type KartStats,
} from './catalog';
import { HALF_WIDTH, LANE_W, cornersAhead, curvatureAt, getTrack, trackPose, type Track } from './track';
import { TURBO_FRAME_STRIDE, TurboField, TurboFlag } from './types';
import type { KartConfig, TurboAction, TurboHazard, TurboLane, TurboStrategy, TurboVenueId } from './types';

export const DT = 1 / 60;
export const G = 9.81;
export const KART_LEN = 2.5;
export const KART_W = 1.55;
const BRAKE_PLAN = 16;
const BRAKE_MAX = 21;
const LAT_ACC = 7;
const D_MAX = HALF_WIDTH - 1.0;

export const DEFAULT_ACTION: TurboAction = { lane: 'hold', throttle: 1, boost: false, drift: true, hazard: false };

export interface Kart {
  idx: number; team: number; name: string; cfg: KartConfig; st: KartStats; strat: TurboStrategy;
  dist: number; prevDist: number; d: number; v: number; vd: number; boost: number; charges: number;
  boosting: boolean; drifting: boolean; drafting: boolean; draftK: number; tow: number; sliding: boolean; spinT: number; spinA: number;
  finished: boolean; finishT: number; place: number;
  steer: number; slip: number; act: TurboAction; holdD: number; targetD: number;
  lapsDone: number; lapStartT: number; lastLap: number; bestLap: number;
  // stats
  overtakes: number; passed: number; boostTime: number; boostUsed: number; driftTime: number; draftTime: number; bumps: number; spins: number;
  hazardsDropped: number; hazardsHit: number; hazardsLanded: number; topSpeed: number; speedSum: number; steps: number; laneChanges: number;
  lastLane: number; leadLaps: number; boostAtFinalLap: number; boostFinalLap: number;
}

export interface TurboEvent { t: number; type: string; [k: string]: unknown }

export interface World {
  t: number; step: number; track: Track; venue: TurboVenueId; karts: Kart[]; teams: number;
  hazards: TurboHazard[]; nextHazard: number;
  started: boolean; order: number[]; leaderTable: number[]; maxDist: number;
  finishCount: number; firstFinishT: number; finalLapAnnounced: boolean;
  bumpCd: Map<number, number>;
}

export const laneOf = (d: number) => clamp(Math.round(d / LANE_W), -1, 1) || 0;

export function createWorld(seed: number, venue: TurboVenueId, parts: { name: string; team: number; cfg: KartConfig; strat: TurboStrategy }[]): World {
  const track = getTrack(venue);
  const rng = mulberry32((seed ^ 0x51ed27) >>> 0);
  // seeded grid order (fair: no slot is always on pole)
  const grid = parts.map((_, i) => i);
  for (let i = grid.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [grid[i], grid[j]] = [grid[j], grid[i]]; }
  const karts: Kart[] = parts.map((p, i) => {
    const g = grid.indexOf(i);
    const row = Math.floor(g / 2), col = g % 2;
    const d = (col === 0 ? -1 : 1) * LANE_W * 0.6;
    const dist = -(4 + row * 7 + col * 2.2);
    return {
      idx: i, team: p.team, name: p.name, cfg: p.cfg, st: KART_CHASSIS[p.cfg.chassis].stats, strat: p.strat,
      dist, prevDist: dist, d, v: 0, vd: 0, boost: 0.35, charges: TURBO_HAZARD_CHARGES,
      boosting: false, drifting: false, drafting: false, draftK: 0, tow: 0, sliding: false, spinT: 0, spinA: 0,
      finished: false, finishT: -1, place: 0,
      steer: 0, slip: 0, act: { ...DEFAULT_ACTION }, holdD: d, targetD: d,
      lapsDone: 0, lapStartT: TURBO_START_T, lastLap: -1, bestLap: -1,
      overtakes: 0, passed: 0, boostTime: 0, boostUsed: 0, driftTime: 0, draftTime: 0, bumps: 0, spins: 0,
      hazardsDropped: 0, hazardsHit: 0, hazardsLanded: 0, topSpeed: 0, speedSum: 0, steps: 0, laneChanges: 0,
      lastLane: laneOf(d), leadLaps: 0, boostAtFinalLap: -1, boostFinalLap: 0,
    };
  });
  const order = karts.map((k) => k.idx).sort((a, b) => karts[b].dist - karts[a].dist);
  return {
    t: 0, step: 0, track, venue, karts, teams: new Set(parts.map((p) => p.team)).size,
    hazards: [], nextHazard: 1, started: false, order, leaderTable: [], maxDist: -40,
    finishCount: 0, firstFinishT: -1, finalLapAnnounced: false, bumpCd: new Map(),
  };
}

/* ------------------------------------------------------------------------------------------------ helpers */
const totalDist = (w: World) => w.track.length * w.track.laps;
/** nearest unfinished kart ahead (by dist) within range; same lane band if `band` */
function kartAhead(w: World, k: Kart, range: number, band?: number): { o: Kart; gap: number } | null {
  let best: Kart | null = null, bg = Infinity;
  for (const o of w.karts) {
    if (o === k || o.finished) continue;
    const g = o.dist - k.dist;
    if (g <= 0 || g > range) continue;
    if (band !== undefined && Math.abs(o.d - k.d) > band) continue;
    if (g < bg) { bg = g; best = o; }
  }
  return best ? { o: best, gap: bg } : null;
}
function kartBehind(w: World, k: Kart, range: number, rivalsOnly: boolean, band?: number): { o: Kart; gap: number } | null {
  let best: Kart | null = null, bg = Infinity;
  for (const o of w.karts) {
    if (o === k || o.finished) continue;
    if (rivalsOnly && o.team === k.team) continue;
    const g = k.dist - o.dist;
    if (g <= 0 || g > range) continue;
    if (band !== undefined && Math.abs(o.d - k.d) > band) continue;
    if (g < bg) { bg = g; best = o; }
  }
  return best ? { o: best, gap: bg } : null;
}

/** Corner speed limit at track position s and lateral offset d. */
function vLimit(w: World, k: Kart, s: number, d: number, grip: number): number {
  const kk = curvatureAt(w.track, s);
  const a = Math.abs(kk);
  if (a < 1e-4) return 99;
  const R = Math.max(4, 1 / a - d * Math.sign(kk));
  return Math.sqrt(grip * G * R);
}

function gripOf(w: World, k: Kart, drifting: boolean) { return k.st.grip * w.track.grip * (drifting ? 0.985 : 1); }

/** Resolve the lane request into a target lateral offset (re-evaluated every step). */
function resolveLane(w: World, k: Kart): number {
  const lane: TurboLane = k.act.lane;
  let target = k.holdD;
  if (typeof lane === 'number') target = lane * LANE_W;
  else if (lane === 'inside' || lane === 'outside') {
    const c = cornersAhead(w.track, k.dist, 140, 1)[0];
    if (c) target = (lane === 'inside' ? c.corner.dir : -c.corner.dir) * LANE_W;
  } else if (lane === 'draft') {
    const a = kartAhead(w, k, 45);
    if (a) target = laneOf(a.o.d) * LANE_W;
  } else if (lane === 'block') {
    // cover the inside into a corner, otherwise mirror the closest rival behind
    const c = cornersAhead(w.track, k.dist, 140, 1)[0];
    const b = kartBehind(w, k, 30, true);
    if (c && c.in < 45) target = c.corner.dir * LANE_W;
    else if (b) target = laneOf(b.o.d) * LANE_W;
    else if (c) target = c.corner.dir * LANE_W;
  }
  // dodge ion mines that are visible early enough (14 to 55 m ahead in the target lane)
  for (const hz of w.hazards) {
    const ahead = relAhead(w, hz.dist, k.dist);
    if (ahead < 8 || ahead > 60) continue;
    if (Math.abs(hz.d - target) > 1.6) continue;
    const cur = laneOf(target);
    const alt = cur === 0 ? (k.d >= 0 ? 1 : -1) : 0;
    target = alt * LANE_W;
  }
  return target;
}
/** metres from `from` forward to a point at `at` on the lap (wrapping) */
function relAhead(w: World, at: number, from: number) {
  const L = w.track.length;
  return (((at - from) % L) + L) % L;
}

/* ------------------------------------------------------------------------------------------------ sim */
export class TurboSim {
  events: TurboEvent[] = [];
  pending: TurboEvent[] = [];
  highlights: { t: number; label: string; intensity: number }[] = [];
  ended: 'race-complete' | 'time' | null = null;
  constructor(public w: World) {}

  emit(e: TurboEvent) { this.events.push(e); this.pending.push(e); }
  private hl(label: string, intensity: number) { this.highlights.push({ t: r3(this.w.t), label, intensity }); }
  private xz(dist: number, d: number) { const p = trackPose(this.w.track, dist, d); return { x: r2(p.x), z: r2(p.z) }; }

  step() {
    const w = this.w;
    if (this.ended) return;
    w.step++;
    w.t = w.step * DT;
    const t = w.t;
    if (!w.started) {
      // countdown lights at 0.6 / 1.2 / 1.8 s, lights out at TURBO_START_T
      for (const [lt, n] of [[0.6, 1], [1.2, 2], [1.8, 3]] as const) if (Math.abs(t - lt) < DT / 2) this.emit({ t: r3(t), type: 'lights', n });
      if (t >= TURBO_START_T - 1e-9) { w.started = true; this.emit({ t: r3(t), type: 'go' }); }
      else return;
    }
    for (const k of w.karts) this.drive(k);
    this.contacts();
    this.mines();
    this.progress();
    this.standings();
    this.checkEnd();
  }

  private drive(k: Kart) {
    const w = this.w, tr = w.track, st = k.st;
    k.prevDist = k.dist;
    if (k.finished) {
      // cool down lap: ease to 60% pace on the centre line, ghosted
      k.boosting = k.drifting = k.drafting = k.sliding = false;
      const vt = st.vmax * 0.55;
      k.v += clamp(vt - k.v, -8 * DT, 4 * DT);
      k.vd = clamp((0 - k.d) * 1.2, -2, 2);
      k.d += k.vd * DT;
      k.dist += k.v * DT;
      k.steer *= 0.9; k.slip *= 0.9;
      return;
    }
    const kk = curvatureAt(tr, k.dist);
    const cornering = Math.abs(kk) > 1 / 90;
    // ---- lateral
    k.targetD = clamp(resolveLane(w, k), -LANE_W, LANE_W);
    const latMax = 3.8 * (st.grip / 1.3);
    let vdT = clamp((k.targetD - k.d) * 2.2, -latMax, latMax);
    if (k.spinT > 0) vdT = 0;
    // do not swing into a kart that is fully alongside
    if (Math.abs(vdT) > 0.3) {
      for (const o of w.karts) {
        if (o === k || o.finished) continue;
        const ds = o.dist - k.dist, dd = o.d - k.d;
        if (Math.abs(ds) < KART_LEN * 0.85 && Math.sign(dd) === Math.sign(vdT) && Math.abs(dd) < KART_W + 1.2) { vdT = 0; break; }
      }
    }
    k.vd += clamp(vdT - k.vd, -LAT_ACC * DT, LAT_ACC * DT);
    // ---- drift / draft
    k.drifting = k.act.drift && cornering && k.v > 12 && k.spinT <= 0;
    const grip = gripOf(w, k, k.drifting);
    const dr = kartAhead(w, k, 24 + KART_LEN, 1.7);
    k.draftK = dr && dr.gap > 2.5 + KART_LEN * 0.5 && k.v > 15 ? clamp(1 - (dr.gap - 3) / 22, 0, 1) : 0;
    k.drafting = k.draftK > 0.05;
    // slingshot: the tow survives ~2 s after pulling out of the slipstream
    k.tow = Math.max(k.draftK, k.tow - 0.5 * DT);
    const throttleK = 0.55 + 0.45 * k.act.throttle;
    let vTop = st.vmax * throttleK * (1 + 0.09 * Math.max(k.draftK, k.tow * 0.85) * tr.draftMul);
    // ---- corner limit lookahead
    let vCorner = 99;
    for (let q = 0; q <= 96; q += 4) {
      const dq = q < 14 ? k.d : k.targetD;
      const vl = vLimit(w, k, k.dist + q, dq, grip);
      if (vl >= 99) continue;
      const allowed = Math.sqrt(vl * vl + 2 * BRAKE_PLAN * q);
      if (allowed < vCorner) vCorner = allowed;
    }
    // ---- boost: only with room to use it
    const wantBoost = k.act.boost && k.boost > 0.01 && k.spinT <= 0 && vCorner > k.v + 2.5;
    if (wantBoost && !k.boosting) this.emit({ t: r3(w.t), type: 'boost', a: k.idx });
    k.boosting = wantBoost;
    if (k.boosting) {
      vTop *= st.boostPower * tr.boostMul;
      const use = Math.min(k.boost, (0.3 / st.tank) * DT);
      k.boost -= use; k.boostUsed += use; k.boostTime += DT;
      if (k.lapsDone >= tr.laps - 1) k.boostFinalLap += use;
    }
    // ---- traffic: do not ram the kart ahead in our lane unless we are pulling out
    let vFollow = 99;
    const fa = kartAhead(w, k, 14, KART_W + 0.1);
    if (fa && Math.abs(k.targetD - fa.o.d) < KART_W + 0.2) vFollow = fa.o.v + (fa.gap - KART_LEN - 0.8) * 2.2;
    let target = Math.min(vTop, vCorner, vFollow);
    if (k.spinT > 0) { k.spinT -= DT; target = 0; k.spinA += DT * 7; }
    if (k.v < target) {
      const top = Math.max(vTop, 1);
      const a = st.accel * Math.max(0.08, 1 - (k.v / (top * 1.02)) ** 2) * (k.boosting ? 1.7 : 1);
      k.v = Math.min(target, k.v + a * DT);
    } else {
      k.v = Math.max(target, k.v - (k.spinT > 0 ? 9 : BRAKE_MAX) * DT);
    }
    // ---- grip at this point: overcooked karts slide wide (and may spin)
    const vHere = vLimit(w, k, k.dist, k.d, grip);
    k.sliding = false;
    if (k.v > vHere * 1.03) {
      k.sliding = true;
      k.v -= (k.v - vHere) * 2.5 * DT;
      k.vd += -Math.sign(kk) * 5 * DT;
      if (k.v > vHere * 1.2 && k.spinT <= 0) this.spin(k, 'overcook', null);
    }
    if (k.drifting) {
      k.v -= 0.5 * DT;
      k.driftTime += DT;
      // comeback charge: drifting fills the tank up to 50% faster the further you trail the kart ahead (0 to 3 s)
      const behindBy = k.place === 0 ? clamp(this.gapToAhead(k) / 3, 0, 1) : 0;
      k.boost = Math.min(1, k.boost + (0.09 * Math.min(1, Math.abs(kk) * 35) * st.driftCharge * (1 + 0.5 * behindBy) / st.tank) * DT);
    }
    if (k.drafting) { k.draftTime += DT; k.boost = Math.min(1, k.boost + (0.03 * k.draftK / st.tank) * DT); }
    k.v = Math.max(0, k.v);
    // ---- integrate
    k.d += k.vd * DT;
    if (Math.abs(k.d) > D_MAX) { k.d = Math.sign(k.d) * D_MAX; k.vd = 0; k.v *= 1 - 0.6 * DT; }
    const rate = k.v / clamp(1 - k.d * kk, 0.6, 1.4);
    k.dist += rate * DT;
    // ---- visuals + stats
    const slipT = (k.v > 1 ? Math.atan2(k.vd, k.v) : 0) + (k.drifting ? Math.sign(kk) * 0.34 : 0) + (k.sliding ? -Math.sign(kk) * 0.12 : 0);
    k.slip += (slipT - k.slip) * Math.min(1, DT * 8);
    k.steer += (clamp(kk * 9 + k.vd * 0.12 - (k.drifting ? Math.sign(kk) * 0.55 : 0), -1, 1) - k.steer) * Math.min(1, DT * 10);
    const ln = laneOf(k.d);
    if (ln !== k.lastLane && Math.abs(k.d - ln * LANE_W) < 0.4) { k.laneChanges++; k.lastLane = ln; }
    k.topSpeed = Math.max(k.topSpeed, k.v); k.speedSum += k.v; k.steps++;
  }

  private spin(k: Kart, cause: 'bump' | 'hazard' | 'overcook', by: number | null) {
    k.spinT = cause === 'hazard' ? 0.75 : 0.8;
    k.spins++;
    const p = this.xz(k.dist, k.d);
    this.emit({ t: r3(this.w.t), type: 'spin', a: k.idx, cause, by, ...p });
    this.hl(`${k.name} spins`, 0.5);
  }

  private contacts() {
    const w = this.w;
    const ks = w.karts;
    for (let i = 0; i < ks.length; i++) for (let j = i + 1; j < ks.length; j++) {
      const a = ks[i], b = ks[j];
      if (a.finished || b.finished) continue;
      const ds = b.dist - a.dist, dd = b.d - a.d;
      if (Math.abs(ds) >= KART_LEN || Math.abs(dd) >= KART_W) continue;
      const penS = KART_LEN - Math.abs(ds), penD = KART_W - Math.abs(dd);
      const mA = a.st.mass, mB = b.st.mass, M = mA + mB;
      let I = 0, hitter = a, hit = b, kind: 'rear' | 'side' = 'side';
      if (penD < penS * 0.7) {
        // side by side: push apart laterally by mass share
        const sd = dd === 0 ? (a.idx < b.idx ? 1 : -1) : Math.sign(dd);
        a.d -= sd * penD * (mB / M); b.d += sd * penD * (mA / M);
        const vrel = (b.vd - a.vd) * sd; // < 0 closing
        if (vrel < 0) {
          a.vd += sd * vrel * (mB / M) * 1.6; b.vd -= sd * vrel * (mA / M) * 1.6;
          I = clamp(-vrel / 4.5, 0, 1);
          hitter = Math.abs(a.vd) > Math.abs(b.vd) ? a : b; hit = hitter === a ? b : a;
        }
        a.v *= 1 - 0.03 * I; b.v *= 1 - 0.03 * I;
      } else {
        kind = 'rear';
        const rear = ds > 0 ? a : b, front = rear === a ? b : a;
        rear.dist = front.dist - KART_LEN;
        const vrel = rear.v - front.v;
        if (vrel > 0) {
          rear.v -= vrel * (front.st.mass / M) * 1.4;
          front.v += vrel * (rear.st.mass / M) * 0.5;
          front.vd += (front.d >= rear.d ? 1 : -1) * vrel * 0.22;
          I = clamp(vrel / 8, 0, 1);
        }
        hitter = rear; hit = front;
      }
      if (I > 0.12) {
        const key = Math.min(a.idx, b.idx) * 64 + Math.max(a.idx, b.idx);
        const cd = w.bumpCd.get(key) ?? -1;
        if (w.t - cd > 0.5) {
          w.bumpCd.set(key, w.t);
          a.bumps++; b.bumps++;
          const p = this.xz((a.dist + b.dist) / 2, (a.d + b.d) / 2);
          this.emit({ t: r3(w.t), type: 'bump', a: hitter.idx, b: hit.idx, kind, intensity: r3(I), ...p });
          if (I > 0.62) {
            const victim = kind === 'rear' ? hit : (hit.st.mass <= hitter.st.mass ? hit : hitter);
            if (victim.spinT <= 0) { this.spin(victim, 'bump', victim === hit ? hitter.idx : hit.idx); victim.v *= 0.62; }
          }
        }
      }
    }
  }

  private mines() {
    const w = this.w;
    for (let hi = w.hazards.length - 1; hi >= 0; hi--) {
      const hz = w.hazards[hi];
      if (w.t - hz.t > TURBO_HAZARD_LIFE) {
        w.hazards.splice(hi, 1);
        this.emit({ t: r3(w.t), type: 'hazard_expire', id: hz.id });
        continue;
      }
      for (const k of w.karts) {
        if (k.finished) continue;
        if (w.t - hz.t < 0.5 || (k.idx === hz.owner && w.t - hz.t < 3)) continue; // arming delay
        const moved = k.dist - k.prevDist;
        if (moved <= 0) continue;
        const rel = relAhead(w, hz.dist, k.prevDist);
        if (rel > moved || Math.abs(k.d - hz.d) > 1.35) continue;
        w.hazards.splice(hi, 1);
        k.hazardsHit++;
        if (hz.owner !== k.idx) w.karts[hz.owner].hazardsLanded++;
        k.v *= 0.6; k.boost = Math.max(0, k.boost - 0.12);
        const p = this.xz(k.dist, k.d);
        this.emit({ t: r3(w.t), type: 'hazard_hit', id: hz.id, a: k.idx, by: hz.owner, ...p });
        this.hl(`${k.name} hits a mine`, 0.55);
        if (k.spinT <= 0) this.spin(k, 'hazard', hz.owner);
        break;
      }
    }
  }

  dropMine(k: Kart) {
    const w = this.w;
    if (k.charges <= 0 || k.finished || !w.started) return false;
    k.charges--; k.hazardsDropped++;
    const hz: TurboHazard = { id: w.nextHazard++, owner: k.idx, dist: r2(k.dist - 3.2), d: r2(laneOf(k.d) * LANE_W * 0.85 + k.d * 0.15), t: r3(w.t) };
    w.hazards.push(hz);
    const p = this.xz(hz.dist, hz.d);
    this.emit({ t: r3(w.t), type: 'hazard_drop', id: hz.id, a: k.idx, dist: hz.dist, d: hz.d, ...p });
    return true;
  }

  private progress() {
    const w = this.w, tr = w.track, L = tr.length;
    const total = totalDist(w);
    for (const k of w.karts) {
      if (k.finished) continue;
      const laps = Math.max(0, Math.floor(k.dist / L));
      while (k.lapsDone < laps && k.lapsDone < tr.laps) {
        k.lapsDone++;
        const crossT = w.t - (k.dist - k.lapsDone * L) / Math.max(1e-6, k.dist - k.prevDist) * DT;
        const lt = crossT - k.lapStartT;
        k.lapStartT = crossT;
        k.lastLap = lt;
        const best = k.bestLap < 0 || lt < k.bestLap;
        if (best) k.bestLap = lt;
        if (k.lapsDone < tr.laps) this.emit({ t: r3(w.t), type: 'lap', a: k.idx, lap: k.lapsDone, time: r3(lt), best });
        if (k.lapsDone === tr.laps - 1 && k.boostAtFinalLap < 0) k.boostAtFinalLap = k.boost;
        if (k.lapsDone === tr.laps - 1 && !w.finalLapAnnounced && w.order[0] === k.idx) {
          w.finalLapAnnounced = true;
          this.emit({ t: r3(w.t), type: 'final_lap', a: k.idx });
          this.hl('Final lap', 0.6);
        }
      }
      if (k.dist >= total) {
        k.finished = true;
        k.finishT = w.t - (k.dist - total) / Math.max(1e-6, k.dist - k.prevDist) * DT;
        k.place = ++w.finishCount;
        if (w.firstFinishT < 0) w.firstFinishT = k.finishT;
        this.emit({ t: r3(w.t), type: 'finish', a: k.idx, place: k.place, time: r3(k.finishT - TURBO_START_T), lap: r3(k.lastLap) });
        if (k.place === 1) this.hl(`${k.name} takes the flag`, 0.9);
        if (k.place === 2) {
          const first = w.karts.find((o) => o.place === 1)!;
          const gap = k.finishT - first.finishT;
          if (gap < 0.15) { this.emit({ t: r3(w.t), type: 'photo_finish', a: first.idx, b: k.idx, gap: r3(gap) }); this.hl('Photo finish', 1); }
        }
      }
    }
  }

  private standings() {
    const w = this.w, ks = w.karts;
    // leader timing table (time the leading distance crossed every 5 m) → gaps in seconds
    let md = -Infinity;
    for (const k of ks) md = Math.max(md, k.finished ? Math.max(k.dist, totalDist(w)) : k.dist);
    const lead = Math.floor((md + 40) / 5);
    while (w.leaderTable.length <= lead) w.leaderTable.push(w.t);
    w.maxDist = md;
    // committed order with 0.6 m hysteresis (no flapping side by side)
    const o = w.order;
    const before = o[0];
    for (let pass = 0; pass < ks.length; pass++) {
      let swapped = false;
      for (let i = 0; i < o.length - 1; i++) {
        const a = ks[o[i]], b = ks[o[i + 1]];
        let swap = false;
        if (a.finished && b.finished) swap = b.finishT < a.finishT;
        else if (b.finished && !a.finished) swap = true;
        else if (!a.finished && !b.finished) swap = b.dist > a.dist + 0.6;
        if (!swap) continue;
        o[i] = b.idx; o[i + 1] = a.idx; swapped = true;
        if (!a.finished && !b.finished && w.t > TURBO_START_T + 1.5) {
          b.overtakes++; a.passed++;
          const p = this.xz(b.dist, b.d);
          this.emit({ t: r3(w.t), type: 'overtake', a: b.idx, b: a.idx, pos: i + 1, lap: Math.min(w.track.laps, b.lapsDone + 1), ...p });
          if (i === 0) this.hl(`${b.name} takes the lead`, 0.75);
          else this.hl(`${b.name} passes ${a.name}`, 0.4);
        }
      }
      if (!swapped) break;
    }
    if (o[0] !== before && w.t > TURBO_START_T + 1.5 && !ks[o[0]].finished) {
      const lead = ks[o[0]];
      const last = lead.lapsDone >= w.track.laps - 1;
      this.emit({ t: r3(w.t), type: 'lead_change', a: o[0], b: before, lap: Math.min(w.track.laps, lead.lapsDone + 1), lastLap: last });
      if (last) this.hl('Last lap lead change', 0.95);
    }
    for (let i = 0; i < o.length; i++) ks[o[i]].place = ks[o[i]].finished ? ks[o[i]].place : 0;
    if (w.started && !ks[o[0]].finished) ks[o[0]].leadLaps += DT;
  }

  private checkEnd() {
    const w = this.w;
    const ks = w.karts;
    if (ks.every((k) => k.finished)) { this.end('race-complete'); return; }
    if (w.firstFinishT > 0) {
      const grace = Math.max(TURBO_GRACE, 0.12 * (w.firstFinishT - TURBO_START_T));
      if (w.t >= w.firstFinishT + grace) { this.end('race-complete'); return; }
    }
    if (w.t >= TURBO_TIME_LIMIT) this.end('time');
  }

  private end(reason: 'race-complete' | 'time') {
    this.ended = reason;
    this.emit({ t: r3(this.w.t), type: 'end', reason });
  }

  /** seconds to the kart directly ahead in the order (0 for the leader) */
  gapToAhead(k: Kart): number {
    const i = this.w.order.indexOf(k.idx);
    if (i <= 0) return 0;
    return Math.max(0, this.gapOf(k) - this.gapOf(this.w.karts[this.w.order[i - 1]]));
  }

  /** position (1-based) of slot k in the committed order */
  posOf(i: number) { return this.w.order.indexOf(i) + 1; }

  /** seconds behind the leading distance */
  gapOf(k: Kart): number {
    const w = this.w;
    if (k.finished) {
      const first = w.karts.reduce((m, o) => (o.finished && (m < 0 || o.finishT < m) ? o.finishT : m), -1);
      return Math.max(0, k.finishT - first);
    }
    const idx = Math.floor((k.dist + 40) / 5);
    if (idx < 0 || idx >= w.leaderTable.length) return 0;
    return Math.max(0, w.t - w.leaderTable[idx]);
  }

  frame(): number[] {
    const w = this.w;
    const out: number[] = new Array(w.karts.length * TURBO_FRAME_STRIDE);
    for (const k of w.karts) {
      const o = k.idx * TURBO_FRAME_STRIDE;
      out[o + TurboField.Dist] = r2(k.dist);
      out[o + TurboField.D] = r2(k.d);
      out[o + TurboField.Speed] = r2(k.v);
      out[o + TurboField.Boost] = r3(k.boost);
      out[o + TurboField.Flags] = (k.boosting ? TurboFlag.Boosting : 0) | (k.drifting ? TurboFlag.Drifting : 0) | (k.drafting ? TurboFlag.Drafting : 0)
        | (k.spinT > 0 ? TurboFlag.Spun : 0) | (k.finished ? TurboFlag.Finished : 0) | (k.sliding ? TurboFlag.Sliding : 0);
      out[o + TurboField.Pos] = this.posOf(k.idx);
      out[o + TurboField.Slip] = r3(k.spinT > 0 ? wrapPi(k.slip + k.spinA) : k.slip);
      out[o + TurboField.Steer] = r3(k.steer);
      out[o + TurboField.Charges] = k.charges;
      out[o + TurboField.Gap] = r2(this.gapOf(k));
    }
    return out;
  }
}
const wrapPi = (a: number) => { a = (a + Math.PI) % (Math.PI * 2); if (a < 0) a += Math.PI * 2; return a - Math.PI; };

/* ------------------------------------------------------------------------------------------------ built in strategy */
/** The builtin driver's decision for one window (house bots, builtin agents, fallback). Always draws 6 rng values. */
export function strategyAction(w: World, k: Kart, rng: Rng): TurboAction {
  const r = [rng(), rng(), rng(), rng(), rng(), rng()];
  const P = k.strat;
  if (k.finished) return { ...DEFAULT_ACTION, drift: false };
  const tr = w.track;
  const finalLap = k.lapsDone >= tr.laps - 1;
  const grid = !w.started;
  const next = cornersAhead(tr, k.dist, 160, 2);
  const straight = next.length ? next[0].in : 160;
  const cornerDir = next.length ? next[0].corner.dir : 0;
  const ahead = kartAhead(w, k, 40);
  const behind = kartBehind(w, k, 30, true);
  let lane: TurboLane = cornerDir && straight < 110 ? 'inside' : 'hold';
  let attacking = false;
  let throttle = 1;
  let closing = false;
  if (!grid && ahead && ahead.gap < 40) {
    const aheadLane = laneOf(ahead.o.d);
    const longStraight = straight > 90;
    if (ahead.gap > 12) {
      // close the gap first: tuck into the slipstream (aggressive karts also burn boost to get there)
      if (r[1] < Math.max(P.draft, P.aggression * 0.9)) lane = 'draft';
      closing = P.aggression > 0.8 && longStraight && k.boost > 0.35;
    } else {
      const attackP = P.aggression * (longStraight ? 1 : 0.5) + (finalLap ? 0.25 : 0) + (P.draft > 0.8 && longStraight && k.boost > 0.2 ? 0.5 : 0);
      if (P.draft > 0.8 && !(longStraight && k.boost > 0.2) && !finalLap) lane = 'draft';
      else if (r[0] < attackP) {
        attacking = true;
        const pref = cornerDir && straight < 140 ? cornerDir : (aheadLane === 0 ? (k.d >= 0 ? 1 : -1) : 0);
        lane = (pref !== aheadLane ? pref : aheadLane === 0 ? -pref || 1 : 0) as -1 | 0 | 1;
      } else if (r[1] < P.draft) lane = 'draft';
    }
  }
  if (!grid && !attacking && behind && behind.gap < 16 && r[2] < P.defend) lane = 'block';
  // boost
  const saver = P.boostUse < 0.25;
  let boost = false;
  if (grid) boost = P.boostUse > 0.5;
  else if (finalLap) boost = k.boost > 0.02;
  else if (k.boost >= 0.96) boost = true; // overflow is wasted anyway
  else if (saver) boost = false;
  else if ((attacking || closing) && k.boost > 0.2) boost = r[3] < 0.5 + P.boostUse * 0.5;
  else if (P.defend > 0.8 && behind && behind.gap < 12 && k.boost > 0.3) boost = true;
  else boost = k.boost > 0.3 && r[3] < P.boostUse * 0.75;
  // drift
  const drift = r[4] < P.drift || (saver && !finalLap);
  // mines: rival close behind in our lane, or spend them late
  let hazard = false;
  if (!grid && k.charges > 0) {
    const tail = kartBehind(w, k, 26, true, 1.7);
    if (tail && tail.gap > 9 && r[5] < P.hazardUse) hazard = true;
    else if (finalLap && behind && behind.gap < 40 && r[5] < P.hazardUse * 0.6) hazard = true;
  }
  if (lane === 'draft' && ahead && ahead.gap < 7) throttle = 0.92;
  return { lane, throttle, boost, drift, hazard };
}

export function presetOf(id: string) { return TURBO_PRESETS[id as keyof typeof TURBO_PRESETS]; }
