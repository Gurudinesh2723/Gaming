/**
 * ProxPlay policies.
 *
 * 1. Rule policy — driven entirely by StrategyParams + TeamTactic (+ a few preset signatures):
 *    aggression        → engage distance, thrust level, dash range/alignment tolerance
 *    defense           → guard trigger (closing-speed threshold + range), escort behaviour
 *    conservation      → thrust budget cap, minimum spin to dash
 *    risk              → willingness to operate near rim gaps (gap-avoidance weight)
 *    escape            → spin threshold & radius at which the top retreats
 *    knockoutPreference→ approach angle that drives the target toward its nearest gap
 *    teamCoordination  → weight of tactic bonuses and ally signals
 *    targetSelection   → base target scoring function
 *    positioning       → patrol orbit radius when not engaging
 *    endgame           → late-match modulation of aggression/conservation
 *    Presets with signatures: adaptive-fighter (mode switching), counter-attacker (waits for a dash/charge,
 *    then strikes), precision-striker (dashes only when aligned & close), opportunistic-finisher (only
 *    engages weakened targets).
 *
 * 2. MLP policy (policy.kind === 'mlp') — HYBRID RESIDUAL: a tanh MLP maps the observation vector to an
 *    ACT_SIZE adjustment vector that is added on top of the agent's rule action (move/thrust offsets,
 *    dash/guard overrides when |out| > 0.5, focus signal). An all-zero output layer reproduces the rule
 *    policy exactly, so training starts from the strategy the user configured and ES learns corrections.
 */
import { ARENA_RADIUS, RING_OUT_GAPS } from './types';
import type { AgentAction, PolicySpec, StrategyConfig } from './types';
import type { Body, World } from './state';

export const OBS_SIZE = 40;
export const ACT_SIZE = 6;
export const MLP_HIDDEN = 16;
export const MLP_LAYERS = [OBS_SIZE, MLP_HIDDEN, ACT_SIZE];

const R = ARENA_RADIUS;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const clamp01 = (v: number) => clamp(v, 0, 1);

export function gapPoints(): { x: number; z: number; angle: number }[] {
  return RING_OUT_GAPS.map((g) => ({ x: Math.cos(g.angle) * R, z: Math.sin(g.angle) * R, angle: g.angle }));
}
const GAPS = gapPoints();

function nearestGap(x: number, z: number) {
  let best = GAPS[0], bd = Infinity;
  for (const g of GAPS) {
    const d = Math.hypot(g.x - x, g.z - z);
    if (d < bd) { bd = d; best = g; }
  }
  return { g: best, d: bd };
}

function norm(x: number, z: number): [number, number] {
  const l = Math.hypot(x, z);
  return l < 1e-9 ? [0, 0] : [x / l, z / l];
}

const dist = (a: Body, b: Body) => Math.hypot(a.x - b.x, a.z - b.z);

/** Speed at which `from` approaches `to` (positive = closing). */
function closing(from: Body, to: Body) {
  const [nx, nz] = norm(to.x - from.x, to.z - from.z);
  return (from.vx - to.vx) * nx + (from.vz - to.vz) * nz;
}

/** Clamp/validate an action from any source. */
export function sanitizeAction(a: Partial<AgentAction> | undefined | null): AgentAction {
  const num = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : 0);
  const sig = Math.round(num(a?.signal, 0, 3));
  return {
    moveX: num(a?.moveX, -1, 1), moveZ: num(a?.moveZ, -1, 1), thrust: num(a?.thrust, 0, 1),
    dash: a?.dash === true, guard: a?.guard === true, signal: sig,
  };
}

// ---------------------------------------------------------------- rule policy

export function rulePolicy(w: World, me: Body, cfg: StrategyConfig): AgentAction {
  const p = cfg.params;
  const tactic = cfg.teamTactic;
  const preset = cfg.preset;
  const enemies = w.bodies.filter((b) => b.alive && b.team !== me.team);
  const allies = w.bodies.filter((b) => b.alive && b.team === me.team && b !== me);
  if (enemies.length === 0) return { moveX: -me.x, moveZ: -me.z, thrust: 0.1, dash: false, guard: false, signal: 0 };

  let agg = p.aggression, def = p.defense, cons = p.conservation, risk = p.risk, esc = p.escape;
  const ko = p.knockoutPreference;
  let coord = p.teamCoordination;

  // --- situational context
  const timeFrac = w.t / w.timeLimit;
  const myScore = w.scores[me.team] ?? 0;
  let bestOther = -Infinity;
  for (let i = 0; i < w.scores.length; i++) if (i !== me.team) bestOther = Math.max(bestOther, w.scores[i]);
  const scoreDiff = myScore - bestOther;
  const teamSpin = (me.spin + allies.reduce((s, b) => s + b.spin, 0)) / (allies.length + 1);
  const enemySpin = enemies.reduce((s, b) => s + b.spin, 0) / enemies.length;
  const behind = scoreDiff < 0 || (scoreDiff === 0 && teamSpin < enemySpin);

  // --- endgame modulation
  if (timeFrac > 0.7) {
    if (p.endgame === 'aggressive') { agg += 0.3; cons -= 0.25; }
    else if (p.endgame === 'conservative') { agg -= 0.25; cons += 0.25; esc += 0.15; }
    else if (behind) { agg += 0.35; cons -= 0.25; risk += 0.15; }
    else { agg -= 0.2; def += 0.2; cons += 0.15; }
  }

  // --- adaptive-fighter: explicit mode switching
  const outnumbered = enemies.length > allies.length + 1;
  if (preset === 'adaptive-fighter') {
    if (me.spin - enemySpin > 0.1 && !outnumbered) { agg += 0.3; cons -= 0.2; }
    else if (me.spin < 0.35) { def += 0.3; esc += 0.3; agg -= 0.25; }
    if (outnumbered) { cons += 0.2; coord += 0.3; }
    if (behind && timeFrac > 0.5) { agg += 0.2; risk += 0.1; }
  }
  agg = clamp01(agg); def = clamp01(def); cons = clamp01(cons); risk = clamp01(risk); esc = clamp01(esc); coord = clamp01(coord);

  // --- shared team info
  let leader: Body = me, weakest: Body = me;
  for (const a of allies) { if (a.spin > leader.spin) leader = a; if (a.spin < weakest.spin) weakest = a; }
  let cx = me.x, cz = me.z;
  for (const a of allies) { cx += a.x; cz += a.z; }
  cx /= allies.length + 1; cz /= allies.length + 1;

  // nearest enemy
  let nearest = enemies[0], nd = Infinity;
  for (const e of enemies) { const d = dist(me, e); if (d < nd) { nd = d; nearest = e; } }

  // thrust budget from conservation
  let budget = 1 - 0.7 * cons;
  if (me.spin < 0.5) budget *= 1 - 0.5 * cons;
  budget = Math.max(0.08, budget);

  // gap avoidance vector (risk-averse tops steer away from rim gaps)
  const { g: myGap, d: myGapD } = nearestGap(me.x, me.z);
  let avoidX = 0, avoidZ = 0;
  const avoidR = 2.2;
  if (myGapD < avoidR) {
    const wgt = (1 - risk) * 2.2 * (1 - myGapD / avoidR);
    const [ax, az] = norm(me.x - myGap.x, me.z - myGap.z);
    avoidX += ax * wgt; avoidZ += az * wgt;
  }
  const myR = Math.hypot(me.x, me.z);
  if (myR > R * 0.78) { // generic rim caution
    const wgt = (1 - risk * 0.6) * (myR / R - 0.78) * 4;
    avoidX -= (me.x / myR) * wgt; avoidZ -= (me.z / myR) * wgt;
  }

  const recentSignal = (b: Body, s: number) => b.signal === s && w.t - b.signalT < 1.2;
  const jitter = (w.rng() - 0.5) * 0.3;
  const finish = (mx: number, mz: number, thrust: number, dash: boolean, guard: boolean, signal: number): AgentAction => {
    const [nx, nz] = norm(mx + avoidX, mz + avoidZ);
    const c = Math.cos(jitter), s = Math.sin(jitter);
    return sanitizeAction({ moveX: nx * c - nz * s, moveZ: nx * s + nz * c, thrust: Math.min(thrust, budget), dash, guard, signal });
  };

  // --- guard decision (defense)
  let guard = false;
  const defEff = tactic === 'defensive-formation' ? clamp01(def + 0.4 * coord) : def;
  for (const e of enemies) {
    const d = dist(me, e);
    const cl = closing(e, me);
    if (d < 0.8 + 1.4 * defEff && cl > 4.4 - 3.6 * defEff && defEff > 0.12) { guard = true; break; }
  }

  // --- retreat (escape)
  const escThresh = 0.08 + 0.4 * esc;
  if (me.spin < escThresh && nd < 1.2 + 2.2 * esc && me.spin < nearest.spin + 0.1) {
    const [ax, az] = norm(me.x - nearest.x, me.z - nearest.z);
    // bias toward a safe mid-ring point away from gaps
    const [sx, sz] = norm(-me.x, -me.z);
    const toSafe = myR > 2.5 ? 0.8 : 0.2;
    const sig = coord > 0.3 && allies.length ? 2 : 0;
    return finish(ax + sx * toSafe, az + sz * toSafe, 0.3 + 0.5 * esc, false, guard || (def > 0.5 && nd < 1), sig);
  }

  // --- protect-weakest escort role
  if (tactic === 'protect-weakest' && coord > 0.35 && weakest !== me && allies.length) {
    let threat: Body | null = null, td = Infinity;
    for (const e of enemies) { const d = dist(e, weakest); if (d < td) { td = d; threat = e; } }
    if (threat && td < 1.5 + 2.5 * coord) {
      const [ux, uz] = norm(threat.x - weakest.x, threat.z - weakest.z);
      const px = weakest.x + ux * 0.9, pz = weakest.z + uz * 0.9;
      const d = Math.hypot(px - me.x, pz - me.z);
      if (d > 0.4) {
        me.targetIdx = threat.idx;
        return finish(px - me.x, pz - me.z, 0.4 + 0.4 * coord, false, guard || def > 0.45, 0);
      }
    }
  }

  // --- target selection
  const allyTargets = new Map<number, number>();
  for (const a of allies) if (a.targetIdx >= 0) allyTargets.set(a.targetIdx, (allyTargets.get(a.targetIdx) ?? 0) + 1);
  let helpEnemy = -1, focusEnemy = -1, regroup = false;
  for (const a of allies) {
    if (recentSignal(a, 2)) {
      let he = -1, hd = Infinity;
      for (const e of enemies) { const d = dist(e, a); if (d < hd) { hd = d; he = e.idx; } }
      helpEnemy = he;
    }
    if (recentSignal(a, 1) && a.targetIdx >= 0) focusEnemy = a.targetIdx;
    if (recentSignal(a, 3)) regroup = true;
  }
  let target = enemies[0], bestScore = -Infinity;
  for (const e of enemies) {
    const d = dist(me, e);
    let s: number;
    switch (p.targetSelection) {
      case 'weakest': s = -e.spin * 4 - d * 0.3; break;
      case 'strongest': s = e.spin * (0.5 + e.stats.attack) * 3 - d * 0.3; break;
      case 'isolated': {
        let iso = 10;
        for (const o of enemies) if (o !== e) iso = Math.min(iso, dist(o, e));
        s = Math.min(iso, 6) * 0.7 - d * 0.3; break;
      }
      case 'threat': s = Math.max(0, closing(e, me)) * 0.6 + e.stats.attack + e.spin - d * 0.5; break;
      case 'edge-closest': s = (Math.hypot(e.x, e.z) / R) * 4 - d * 0.3; break;
      default: s = -d;
    }
    let tb = 0;
    switch (tactic) {
      case 'focus-fire': if (w.teamTarget[me.team] === e.idx) tb += 2; break;
      case 'distributed-attack': tb -= 1.5 * (allyTargets.get(e.idx) ?? 0); break;
      case 'target-isolation': {
        let iso = 10;
        for (const o of enemies) if (o !== e) iso = Math.min(iso, dist(o, e));
        tb += Math.min(iso, 6) * 0.5; break;
      }
      case 'support-strongest': if (leader !== me && leader.targetIdx === e.idx) tb += 2; break;
      case 'protect-weakest': tb -= dist(e, weakest) * 0.6; break;
      case 'arena-control': tb += (1 - Math.hypot(e.x, e.z) / R) * 2; break;
      case 'defensive-formation': tb -= Math.hypot(e.x - cx, e.z - cz) * 0.6; break;
    }
    if (e.idx === helpEnemy) tb += 2.5;
    if (e.idx === focusEnemy) tb += 1.5;
    s += tb * coord * 2;
    if (e.idx === me.targetIdx) s += 0.5; // hysteresis
    if (s > bestScore) { bestScore = s; target = e; }
  }
  me.targetIdx = target.idx;
  if (allies.length === 0 || w.teamTarget[me.team] < 0 || !w.bodies[w.teamTarget[me.team]]?.alive || allies.every((a) => a.idx > me.idx)) {
    w.teamTarget[me.team] = target.idx;
  }

  const td = dist(me, target);
  // --- engage decision
  let engageDist = 1.2 + 4.5 * agg;
  if (preset === 'opportunistic-finisher' && !(target.spin < me.spin - 0.05 || target.spin < 0.4)) engageDist = Math.min(engageDist, 1.0);
  if (tactic === 'defensive-formation' && Math.hypot(target.x - cx, target.z - cz) > 2 + 3 * (1 - coord)) engageDist = Math.min(engageDist, 1.2);
  if (cons > 0.6 && me.spin < 0.45) engageDist *= 1 - (cons - 0.6);
  let signal = 0;
  if (outnumbered && coord > 0.5 && enemies.length - allies.length - 1 >= 2 && allies.every((a) => a.idx > me.idx)) signal = 3;

  // counter-attacker: wait and guard until an opponent commits, then punish
  if (preset === 'counter-attacker') {
    const committed = enemies.find((e) => dist(me, e) < 2.6 && (e.dashT > 0 || w.t - e.lastDashAt < 0.7 || closing(e, me) > 2.4));
    if (committed && me.dashCd <= 0 && me.spin > 0.1 + 0.3 * cons) {
      me.targetIdx = committed.idx;
      const [ux, uz] = norm(committed.x - me.x, committed.z - me.z);
      return finish(ux, uz, 0.9, true, false, coord > 0.4 && allies.length ? 1 : 0);
    }
    if (td > 1.4) engageDist = Math.min(engageDist, 1.6 + agg);
    guard = guard || (td < 2 && def > 0.4);
  }

  if (td < engageDist) {
    // --- attack
    const lead = Math.min(0.4, td / 6);
    const px = target.x + target.vx * lead, pz = target.z + target.vz * lead;
    let [dx, dz] = norm(px - me.x, pz - me.z);
    // knock-out angle: hit the target from the side opposite its nearest gap
    const { g: tg } = nearestGap(target.x, target.z);
    const [gx, gz] = norm(tg.x - target.x, tg.z - target.z);
    const hx = target.x - gx * (me.radius + target.radius), hz = target.z - gz * (me.radius + target.radius);
    const [kx, kz] = norm(hx - me.x, hz - me.z);
    const tR = Math.hypot(target.x, target.z) / R;
    const koW = ko * (0.25 + 0.75 * tR) * (0.4 + 0.6 * risk);
    dx = dx * (1 - koW) + kx * koW; dz = dz * (1 - koW) + kz * koW;
    // less avoidance while hunting if risk tolerant
    avoidX *= 1 - 0.5 * risk; avoidZ *= 1 - 0.5 * risk;
    const thrust = 0.35 + 0.65 * agg;
    // dash
    const [hx2, hz2] = Math.hypot(me.vx, me.vz) > 0.5 ? norm(me.vx, me.vz) : norm(dx, dz);
    const [ux, uz] = norm(target.x - me.x, target.z - me.z);
    const align = hx2 * ux + hz2 * uz;
    let dash = false;
    if (me.dashCd <= 0 && me.spin > 0.1 + 0.35 * cons) {
      if (preset === 'precision-striker') dash = align > 0.96 && td < 1.4 && !target.guard;
      else dash = td < 0.9 + 1.8 * agg && align > 0.85 - 0.35 * agg;
    }
    if (dash && coord > 0.4 && allies.length) signal = 1;
    return finish(dx, dz, thrust, dash, guard && !dash, signal);
  }

  // --- positioning / patrol
  let posR = p.positioning === 'center' ? 0.7 : p.positioning === 'mid-ring' ? 2.2 : 3.4;
  if (tactic === 'arena-control') posR = posR * (1 - coord) + 0.6 * coord;
  const myAng = Math.atan2(me.z, me.x);
  const dir = (me.slot % 2 === 0 ? 1 : -1) * (w.teams === 2 && me.team === 1 ? -1 : 1); // mirrored per side
  const ta = myAng + dir * 0.6;
  let mx = Math.cos(ta) * posR - me.x, mz = Math.sin(ta) * posR - me.z;
  [mx, mz] = norm(mx, mz);
  let tw = 0, tx = 0, tz = 0;
  if (tactic === 'defensive-formation' || regroup) { tx += cx - me.x; tz += cz - me.z; tw += coord; }
  if (tactic === 'support-strongest' && leader !== me) { tx += leader.x - me.x; tz += leader.z - me.z; tw += coord; }
  if (tw > 0) { const [nx, nz] = norm(tx, tz); mx += nx * tw; mz += nz * tw; }
  // drift toward target slowly so matches don't stall
  const [ux, uz] = norm(target.x - me.x, target.z - me.z);
  const drift = 0.25 + 0.5 * agg + (timeFrac > 0.5 ? 0.3 : 0);
  mx += ux * drift; mz += uz * drift;
  return finish(mx, mz, 0.25 + 0.4 * agg, false, guard, signal);
}

// ---------------------------------------------------------------- observation

/** Normalised observation vector (length OBS_SIZE). Team 1 in 2-team formats is mirrored in x so policies are side-agnostic. */
export function observe(w: World, me: Body): number[] {
  const m = w.teams === 2 && me.team === 1 ? -1 : 1;
  const o: number[] = [];
  const V = 8;
  o.push((me.x * m) / R, me.z / R, (me.vx * m) / V, me.vz / V, me.spin, me.dashCd <= 0 ? 1 : 0, me.guard ? 1 : 0);
  const others = (team: boolean) => w.bodies
    .filter((b) => b.alive && b !== me && (b.team === me.team) === team)
    .sort((a, b) => dist(me, a) - dist(me, b) || a.idx - b.idx);
  const en = others(false);
  for (let i = 0; i < 3; i++) {
    const e = en[i];
    if (e) o.push(((e.x - me.x) * m) / (2 * R), (e.z - me.z) / (2 * R), ((e.vx - me.vx) * m) / V, (e.vz - me.vz) / V, e.spin, 1);
    else o.push(0, 0, 0, 0, 0, 0);
  }
  const al = others(true);
  for (let i = 0; i < 2; i++) {
    const a = al[i];
    if (a) o.push(((a.x - me.x) * m) / (2 * R), (a.z - me.z) / (2 * R), a.spin, 1);
    else o.push(0, 0, 0, 0);
  }
  const { g, d } = nearestGap(me.x, me.z);
  o.push(Math.hypot(me.x, me.z) / R, ((g.x - me.x) * m) / (2 * R), (g.z - me.z) / (2 * R), d / (2 * R));
  let best = 0;
  for (let i = 0; i < w.scores.length; i++) if (i !== me.team) best = Math.max(best, w.scores[i]);
  const myAlive = al.length + 1, enAlive = Math.max(1, en.length);
  o.push(w.t / w.timeLimit, Math.tanh(((w.scores[me.team] ?? 0) - best) / 3), Math.tanh(myAlive / enAlive - 1));
  for (let i = 0; i < o.length; i++) o[i] = Number.isFinite(o[i]) ? clamp(o[i], -2, 2) : 0;
  return o;
}

// ---------------------------------------------------------------- MLP

export function mlpParamCount(layers: number[]): number {
  let n = 0;
  for (let i = 0; i + 1 < layers.length; i++) n += layers[i] * layers[i + 1] + layers[i + 1];
  return n;
}

/** Forward pass: tanh on every layer (including output, so outputs are in -1..1). */
export function mlpForward(layers: number[], weights: number[], input: number[]): number[] {
  let x = input;
  let off = 0;
  for (let l = 0; l + 1 < layers.length; l++) {
    const nin = layers[l], nout = layers[l + 1];
    const y = new Array<number>(nout);
    for (let j = 0; j < nout; j++) {
      let s = weights[off + nin * nout + j] ?? 0;
      for (let i = 0; i < nin; i++) s += (x[i] ?? 0) * (weights[off + j * nin + i] ?? 0);
      y[j] = Math.tanh(s);
    }
    off += nin * nout + nout;
    x = y;
  }
  return x;
}

export function validPolicy(p: PolicySpec): boolean {
  if (!p || p.kind === 'rule') return true;
  if (p.kind !== 'mlp' || !Array.isArray(p.layers) || !Array.isArray(p.weights)) return false;
  if (p.layers[0] !== OBS_SIZE || p.layers[p.layers.length - 1] !== ACT_SIZE) return false;
  return p.weights.length === mlpParamCount(p.layers) && p.weights.every((v) => Number.isFinite(v));
}

/** Hybrid residual: rule action + MLP adjustments (see header). */
export function applyResidual(base: AgentAction, out: number[], mirror: number): AgentAction {
  const a = { ...base };
  a.moveX = base.moveX + out[0] * 0.8 * mirror;
  a.moveZ = base.moveZ + out[1] * 0.8;
  a.thrust = base.thrust + out[2] * 0.5;
  if (out[3] > 0.5) a.dash = true; else if (out[3] < -0.5) a.dash = false;
  if (out[4] > 0.5) a.guard = true; else if (out[4] < -0.5) a.guard = false;
  if (out[5] > 0.6) a.signal = 1;
  return sanitizeAction(a);
}

export function decide(w: World, me: Body): AgentAction {
  const spec = me.spec;
  const base = rulePolicy(w, me, spec.strategy);
  if (spec.policy && spec.policy.kind === 'mlp' && validPolicy(spec.policy)) {
    const out = mlpForward(spec.policy.layers, spec.policy.weights, observe(w, me));
    return applyResidual(base, out, w.teams === 2 && me.team === 1 ? -1 : 1);
  }
  return base;
}
