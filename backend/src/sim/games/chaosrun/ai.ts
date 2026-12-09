/**
 * KNOCKDOWN DASH built in presets: each returns a PLAN at every decision tick (the same thing an external agent submits).
 * House bots, builtin agents and the external fallback all use these. Deterministic (rng per runner).
 */
import type { Rng } from '../../rng';
import { beltSpeed, bridgeAt, bridgeRoll, fanAt, finalRadius, gustAt, laserGapX, laserOn, pendulumX, sweeperAngle, tideFlooded } from './course';
import { CR_GO_SPEED, CR_SPRINT_SPEED, CrPhase, type ChaosRunPlan, type CrAbility, type CrPace } from './types';
import type { ChaosWorld, Runner } from './world';

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const r2 = (v: number) => Math.round(v * 100) / 100 || 0;

interface Ahead { kind: 'hammer' | 'spinner' | 'laser' | 'low' | 'bridge' | 'floor' | 'belt' | 'wind' | 'tide'; z: number; dz: number; id: number }

/** obstacles whose zone starts within `range` metres ahead */
export function obstaclesAhead(w: ChaosWorld, r: Runner, range: number): Ahead[] {
  const c = w.course;
  const out: Ahead[] = [];
  const add = (kind: Ahead['kind'], z: number, id: number) => { const dz = z - r.z; if (dz > -1 && dz < range) out.push({ kind, z, dz, id }); };
  for (const p of c.pendulums) add('hammer', p.z, p.id);
  for (const ro of c.rotors) add('spinner', ro.z - ro.r, ro.id);
  for (const l of c.lasers) add(l.mode === 'low' ? 'low' : 'laser', l.z, l.id);
  for (const b of c.bridges) add('bridge', b.z0, b.id);
  for (const g of c.grids) add('floor', g.z0, g.id);
  for (const b of c.belts ?? []) if (b.x0 < -1) add('belt', b.z0, b.id);
  for (const f of c.fans ?? []) add('wind', f.z0, f.id);
  for (const t of c.tides ?? []) add('tide', t.z0, t.id);
  return out.sort((a, b) => a.dz - b.dz);
}

/** conveyor: lane (-1..1) whose belts carry you forward best over the next stretch (arrival times at speed v) */
function beltLane(w: ChaosWorld, r: Runner, v: number, predict: boolean): number | null {
  const belts = (w.course.belts ?? []).filter((b) => b.z1 > r.z - 0.5 && b.z0 < r.z + 9);
  if (!belts.length) return null;
  const score = new Map<number, number>();
  for (const b of belts) {
    const cx = (b.x0 + b.x1) / 2;
    const ta = predict ? w.t + Math.max(0, (b.z0 + b.z1) / 2 - r.z) / v : w.t;
    score.set(cx, (score.get(cx) ?? 0) + beltSpeed(b, ta) * (b.z0 <= r.z ? 1.4 : 1));
  }
  let best = 0, bs = -Infinity;
  for (const [cx, sc] of score) if (sc > bs + 1e-9) { bs = sc; best = cx; }
  return clamp(best / 3.75, -1, 1);
}

function rankOf(w: ChaosWorld, r: Runner) {
  return 1 + w.qualifiedCount + w.runners.filter((o) => o !== r && o.inRound && !o.out && !o.qualified && o.bestZ > r.bestZ).length;
}

export function presetPlan(w: ChaosWorld, r: Runner, rng: Rng): ChaosRunPlan {
  const jitter = rng() - 0.5; // always consumed (fixed rng stream per runner)
  const roll = rng();
  if (w.isFinal) return finalPlan(w, r, jitter, roll);
  const c = w.course;
  const ahead = obstaclesAhead(w, r, 14);
  const next = ahead[0];
  const quota = w.roundPlan.quota;
  const rank = rankOf(w, r);
  const left = c.length - r.z;
  const racing = w.phase === CrPhase.Race;
  let lane = 0, pace: CrPace = 'go', ability: CrAbility = 'jump';
  const waitAt: number | null = null;
  switch (r.strat.preset) {
    case 'steady': {
      lane = clamp(r.laneBias * 0.5, -0.3, 0.3);
      pace = next && next.kind !== 'floor' ? 'careful' : left < 25 && rank > quota && r.stamina > 0.3 ? 'sprint' : 'go';
      const hit = ahead.find((a) => a.dz < 8 && (a.kind === 'hammer' || a.kind === 'laser'));
      ability = hit && r.shieldCharges > 0 && rank > quota - 1 ? 'shield' : 'jump';
      const gustZone = fanAt(c, r.z) ?? fanAt(c, r.z + 4);
      if (gustZone) lane = -gustZone.dir * 0.55; // stay upwind
      const bl = beltLane(w, r, CR_GO_SPEED, false);
      if (bl !== null && (next?.kind === 'belt' || (c.belts ?? []).some((b) => r.z >= b.z0 && r.z < b.z1))) { lane = bl; if (next?.kind === 'belt') pace = 'go'; }
      break;
    }
    case 'sprinter': {
      pace = r.stamina > 0.18 ? 'sprint' : 'go';
      // emptiest lane among three
      let best = 0, bestN = Infinity;
      for (const l of [-0.6, 0, 0.6]) {
        const hw = 4;
        const n = w.runners.filter((o) => o !== r && o.inRound && !o.qualified && !o.out && o.z > r.z - 1 && o.z < r.z + 9 && Math.abs(o.x - l * hw) < 1.6).length + Math.abs(l) * 0.3 + Math.abs(l - jitter) * 0.1;
        if (n < bestN) { bestN = n; best = l; }
      }
      lane = best;
      const danger = ahead.find((a) => a.dz < 6 && a.kind !== 'floor');
      ability = r.dashCharges > 0 && !danger ? 'dash' : 'jump';
      break;
    }
    case 'saver': {
      lane = r2(clamp(r.laneBias + jitter * 0.2, -0.5, 0.5));
      pace = next?.kind === 'bridge' && next.dz < 6 ? 'careful' : 'go';
      const late = r.z > c.length * 0.72 || (rank > quota && left < 55);
      ability = late && r.dashCharges > 0 && !(next && next.dz < 5 && next.kind !== 'floor') ? 'dash' : 'jump';
      if (late && r.stamina > 0.25) pace = 'sprint';
      if (next?.kind === 'bridge' && next.dz < 4 && r.shieldCharges > 0 && rank >= quota - 1) ability = 'shield';
      break;
    }
    case 'reader': {
      ability = 'jump';
      pace = r.stamina > 0.35 ? 'sprint' : 'go';
      lane = 0;
      const v = pace === 'sprint' ? CR_SPRINT_SPEED : CR_GO_SPEED;
      const h = ahead.find((a) => a.kind !== 'floor' && a.dz > 0.3);
      if (h) {
        const ta = w.t + Math.max(0, h.dz) / v;
        if (h.kind === 'hammer') {
          const p = c.pendulums.find((q) => q.id === h.id)!;
          const hx = pendulumX(p, ta);
          lane = clamp(-Math.sign(hx || 1) * 0.8, -1, 1);
          if (Math.abs(hx) < 1.6) pace = 'careful';
        } else if (h.kind === 'laser') {
          const l = c.lasers.find((q) => q.id === h.id)!;
          if (l.mode === 'gap') lane = clamp(laserGapX(l, ta) / 3.5, -1, 1);
          else if (laserOn(l, ta) || laserOn(l, ta + 0.25)) pace = 'careful';
        } else if (h.kind === 'bridge') {
          const b = c.bridges.find((q) => q.id === h.id)!;
          const tc = (b.z1 - b.z0) / v;
          let worst = 0;
          for (let k = 0; k <= 4; k++) worst = Math.max(worst, Math.abs(bridgeRoll(b, ta + (tc * k) / 4)));
          if (worst > 0.33) pace = 'careful';
          if (b.amp > 0.5 && r.shieldCharges > 0) ability = 'shield';
        }
      }
      if (!h || h.dz > 8) { if (r.dashCharges > 0 && r.z > 4) ability = 'dash'; }
      const onBridge = bridgeAt(c, r.z);
      if (onBridge && Math.abs(bridgeRoll(onBridge, w.t)) > 0.3 && r.shieldCharges > 0) ability = 'shield';
      // new obstacles: read their phases
      const bl = beltLane(w, r, v, true);
      if (bl !== null) lane = bl;
      const fz = fanAt(c, r.z) ?? fanAt(c, r.z + 3) ?? fanAt(c, r.z + 6);
      if (fz) {
        lane = -fz.dir * 0.75;
        const ta = w.t + Math.max(0, fz.z0 - r.z) / v, tc = (fz.z1 - Math.max(fz.z0, r.z)) / v;
        let worst = 0;
        for (let k = 0; k <= 4; k++) worst = Math.max(worst, gustAt(fz, ta + (tc * k) / 4));
        if (worst > 0.5 && r.z < fz.z0) pace = 'careful';
        if (worst > 0.5 && r.z >= fz.z0 && r.shieldCharges > 0 && Math.abs(r.x) > 2) ability = 'shield';
      }
      const tb = ahead.find((a) => a.kind === 'tide' && a.dz < 6);
      if (tb) {
        const b = c.tides!.find((q) => q.id === tb.id)!;
        const ta = w.t + Math.max(0, tb.dz) / v, tc = (b.z1 - b.z0 + 1) / v;
        let wet = false;
        for (let k = 0; k <= 5; k++) if (tideFlooded(b, ta + (tc * k) / 5)) wet = true;
        if (wet) pace = 'careful';
      }
      break;
    }
  }
  if (!racing) { pace = 'go'; ability = 'jump'; }
  return { lane: r2(lane), pace, ability, waitAt, depth: 0 };
}

function finalPlan(w: ChaosWorld, r: Runner, jitter: number, roll: number): ChaosRunPlan {
  const f = w.course.final!;
  const rad = finalRadius(f, w.goT, w.t) || f.r0;
  let lane = 0, depth = 0, pace: CrPace = 'go', ability: CrAbility = 'jump';
  const rivals = w.runners.filter((o) => o !== r && o.inRound && !o.out);
  switch (r.strat.preset) {
    case 'steady': pace = 'careful'; lane = jitter * 0.2; depth = -jitter * 0.2; break;
    case 'sprinter': {
      // hunt the rival closest to the edge
      const v = rivals.sort((a, b) => Math.hypot(b.x, b.z) - Math.hypot(a.x, a.z) || a.idx - b.idx)[0];
      if (v) { lane = clamp(v.x / Math.max(1, rad - 1), -1, 1); depth = clamp(v.z / Math.max(1, rad - 1), -1, 1); }
      pace = r.stamina > 0.2 ? 'sprint' : 'go';
      ability = r.dashCharges > 0 && roll < 0.7 ? 'dash' : 'jump';
      break;
    }
    case 'saver': {
      lane = jitter * 0.3; depth = 0.15;
      const a = sweeperAngle(f, w.goT, w.t, 0);
      ability = a !== null && r.shieldCharges > 0 && roll < 0.35 ? 'shield' : 'jump';
      if (rivals.length === 1 && r.dashCharges > 0) { ability = 'dash'; lane = clamp(rivals[0].x / rad, -1, 1); depth = clamp(rivals[0].z / rad, -1, 1); }
      break;
    }
    case 'reader': {
      // stand on the side of the centre away from the sweeper arm (it reaches the full radius but turns away)
      const a = sweeperAngle(f, w.goT, w.t + 0.8, 0);
      if (a !== null) { lane = -Math.sin(a) * 0.25; depth = -Math.cos(a) * 0.25; }
      pace = 'go';
      break;
    }
  }
  return { lane: r2(lane), pace, ability, waitAt: null, depth: r2(depth) };
}
