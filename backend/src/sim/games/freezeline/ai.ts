/**
 * FREEZE LINE built in presets: each returns a PLAN at every decision tick (the same thing an external agent submits).
 * House bots, builtin agents and the external fallback all use these. Deterministic (rng per agent, fixed draws).
 */
import type { Rng } from '../../rng';
import { FL_GRACE, FL_PACE_DEF, FlLight, FlPhase, type FlPace, type FreezeLinePlan } from './types';
import type { Agent, FreezeWorld } from './world';

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const r2 = (v: number) => Math.round(v * 100) / 100 || 0;

/** metres per second this agent must average from now to make the line before the round cap */
export function neededSpeed(w: FreezeWorld, a: Agent): number {
  const left = Math.max(0, w.field.length - a.z);
  const tl = w.phase === FlPhase.Race ? Math.max(0.5, w.stage.cap - (w.t - w.goT)) : w.stage.cap;
  return left / tl;
}

/** how many rivals are ahead of this agent (crossed included) */
export function rankOf(w: FreezeWorld, a: Agent): number {
  return 1 + w.crossedCount + w.racers().filter((o) => o !== a && o.z > a.z).length;
}

/** worst case stop time of a pace for this agent on this stage (s) */
function stopTime(w: FreezeWorld, a: Agent, p: FlPace) {
  return (FL_PACE_DEF[p].speed * a.fd.speed) / (FL_PACE_DEF[p].brake * a.fd.brake * w.stage.brakeK * (w.stage.slick ? 0.8 : 1));
}
/** a pace is safe on the warning beat when its stop fits in warning + grace with a slow reaction */
function safeOnCue(w: FreezeWorld, a: Agent, p: FlPace, early: boolean) {
  return stopTime(w, a, p) + 0.2 <= w.stage.warn + FL_GRACE + (early ? 0.25 : 0) - 0.02;
}

export function presetPlan(w: FreezeWorld, a: Agent, rng: Rng): FreezeLinePlan {
  const jitter = rng() - 0.5; // always consumed (fixed rng stream per agent)
  const roll = rng();
  const st = w.stage;
  const greenAge = w.light === FlLight.Green ? w.t - w.lightT0 : 0;
  const need = neededSpeed(w, a);
  const rank = rankOf(w, a);
  const quota = w.roundPlan.quota;
  const behind = rank > quota * 0.85;
  const canSeeEye = !st.fog;
  const lane = clamp(a.home + jitter * 0.3, -1, 1);
  const base: FreezeLinePlan = { pace: 'jog', brake: 'cue', margin: 0.15, restart: 'chime', lane: r2(lane), pad: false, push: false };
  const sprintOk = !a.tired && (safeOnCue(w, a, 'sprint', false) ? true : canSeeEye && safeOnCue(w, a, 'sprint', true));
  switch (a.strat.preset) {
    case 'steady': {
      base.pace = behind && need > 1.6 && sprintOk ? 'sprint' : 'jog';
      if (base.pace === 'sprint' && !safeOnCue(w, a, 'sprint', false)) base.brake = 'early';
      base.pad = st.devils;
      return base;
    }
    case 'daredevil': {
      base.pace = a.tired ? 'jog' : 'sprint';
      base.brake = 'late';
      base.margin = r2(0.08 + roll * 0.12);
      base.restart = st.lowGravity || roll < 0.4 ? 'chime' : 'light';
      base.pad = roll < 0.35;
      return base;
    }
    case 'reader': {
      // sprint a fresh green, ease off as it grows old; brake on the eye when it can be trusted, squeeze old greens late
      const fresh = greenAge < 1.6 + roll * 0.6;
      const eye = canSeeEye && !st.mirage;
      if (fresh && sprintOk && (eye || safeOnCue(w, a, 'sprint', false))) { base.pace = 'sprint'; base.brake = eye && !safeOnCue(w, a, 'sprint', false) ? 'early' : 'cue'; }
      else { base.pace = 'jog'; base.brake = greenAge > 3 ? 'cue' : 'late'; base.margin = r2(0.12 + roll * 0.06); }
      base.pad = true;
      return base;
    }
    case 'bumper': {
      base.pace = 'jog';
      base.brake = 'late';
      base.margin = r2(0.04 + roll * 0.1);
      base.push = true;
      return base;
    }
    case 'clock':
    default: {
      // cruise when safely inside the cut, push the pace when the cut line is close or the clock is short
      const tight = rank > quota * 0.6 || need > 1.2;
      if (tight && sprintOk && need > 1.5) { base.pace = 'sprint'; base.brake = safeOnCue(w, a, 'sprint', false) ? 'cue' : 'early'; }
      else { base.pace = 'jog'; base.brake = tight ? 'late' : 'cue'; base.margin = r2(0.1 + roll * 0.08); }
      base.pad = true;
      return base;
    }
  }
}
