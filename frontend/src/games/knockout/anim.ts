/**
 * Hand-authored keyframe animation set for the ProxPlay Knockout robots (no assets, no mixers).
 * A pose is a flat Float32Array of joint Euler angles (order 'YXZ') + hip offsets. Clips are lists of key poses
 * authored *semantically* (flex / abduct / yaw / elbow per arm …) on top of each frame type's guard stance, compiled
 * once per frame type; sampling = two-key smoothstep blend into a caller-owned array (zero allocations per frame).
 *
 * Local frame: +X forward (toward the opponent), +Y up, robot's LEFT = -Z. Orthodox stance (left hand leads).
 */
import { KnockoutAnim, type BoxerFrame } from '@vortrix/sim';

export const J = { hips: 0, spine: 1, chest: 2, neck: 3, head: 4, shL: 5, elL: 6, wrL: 7, shR: 8, elR: 9, wrR: 10, hipL: 11, kneeL: 12, ankleL: 13, hipR: 14, kneeR: 15, ankleR: 16 } as const;
export const JOINTS = 17;
export const CH = JOINTS * 3 + 3; // + hipY, hipX, hipZ
export const HIP_Y = JOINTS * 3, HIP_X = HIP_Y + 1, HIP_Z = HIP_Y + 2;

type V3 = [number, number, number];
export interface Arm { flex?: number; abd?: number; yaw?: number; elbow?: number; wrist?: number }
export interface Leg { flex?: number; abd?: number; knee?: number; ankle?: number }
export interface PoseSpec {
  hipY?: number; hipX?: number; hipZ?: number;
  hips?: Partial<{ side: number; turn: number; lean: number }>;
  spine?: Partial<{ side: number; turn: number; lean: number }>;
  chest?: Partial<{ side: number; turn: number; lean: number }>;
  neck?: Partial<{ side: number; turn: number; lean: number }>;
  head?: Partial<{ side: number; turn: number; lean: number }>;
  armL?: Arm; armR?: Arm; legL?: Leg; legR?: Leg;
}

/** semantic → channels. lean > 0 = forward. side > 0 = bend toward the robot's right (+Z). turn > 0 = right side forward. */
function torso(p: Float32Array, j: number, t: PoseSpec['hips']) {
  if (!t) return;
  if (t.side !== undefined) p[j * 3] = -t.side;
  if (t.turn !== undefined) p[j * 3 + 1] = t.turn;
  if (t.lean !== undefined) p[j * 3 + 2] = -t.lean;
}
function arm(p: Float32Array, s: -1 | 1, sh: number, el: number, wr: number, a?: Arm) {
  if (!a) return;
  if (a.abd !== undefined) p[sh * 3] = -s * a.abd;
  if (a.yaw !== undefined) p[sh * 3 + 1] = s * a.yaw;
  if (a.flex !== undefined) p[sh * 3 + 2] = a.flex;
  if (a.elbow !== undefined) p[el * 3 + 2] = a.elbow;
  if (a.wrist !== undefined) p[wr * 3 + 2] = a.wrist;
}
function leg(p: Float32Array, s: -1 | 1, hip: number, knee: number, ankle: number, l?: Leg) {
  if (!l) return;
  if (l.abd !== undefined) p[hip * 3] = -s * l.abd;
  if (l.flex !== undefined) p[hip * 3 + 2] = l.flex;
  if (l.knee !== undefined) p[knee * 3 + 2] = -l.knee;
  if (l.ankle !== undefined) p[ankle * 3 + 2] = l.ankle;
}
export function applySpec(p: Float32Array, s: PoseSpec) {
  if (s.hipY !== undefined) p[HIP_Y] = s.hipY;
  if (s.hipX !== undefined) p[HIP_X] = s.hipX;
  if (s.hipZ !== undefined) p[HIP_Z] = s.hipZ;
  torso(p, J.hips, s.hips); torso(p, J.spine, s.spine); torso(p, J.chest, s.chest); torso(p, J.neck, s.neck); torso(p, J.head, s.head);
  arm(p, -1, J.shL, J.elL, J.wrL, s.armL); arm(p, 1, J.shR, J.elR, J.wrR, s.armR);
  leg(p, -1, J.hipL, J.kneeL, J.ankleL, s.legL); leg(p, 1, J.hipR, J.kneeR, J.ankleR, s.legR);
  return p;
}

/* ---------------------------------------------------------------- stances per frame type */
const BASE_GUARD: PoseSpec = {
  hipY: -0.09, hipX: 0, hipZ: 0,
  hips: { side: 0, turn: -0.42, lean: 0.08 },
  spine: { side: 0, turn: 0.05, lean: 0.06 },
  chest: { side: 0, turn: 0.08, lean: 0.12 },
  neck: { side: 0, turn: 0.12, lean: -0.05 },
  head: { side: 0, turn: 0.15, lean: -0.08 },
  armL: { flex: 0.75, abd: 0.28, yaw: 0.25, elbow: 2.05, wrist: -0.2 },
  armR: { flex: 0.55, abd: 0.32, yaw: 0.45, elbow: 2.3, wrist: -0.2 },
  legL: { flex: 0.32, abd: 0.12, knee: 0.38, ankle: 0.05 },
  legR: { flex: -0.22, abd: 0.14, knee: 0.42, ankle: 0.2 },
};

const STANCE: Record<BoxerFrame, PoseSpec> = {
  slugger: { hipY: -0.12, chest: { lean: 0.2 }, armL: { abd: 0.42, flex: 0.8 }, armR: { abd: 0.45 }, legL: { abd: 0.2 }, legR: { abd: 0.22 } },
  outboxer: { hipY: -0.05, chest: { lean: 0.04 }, hips: { turn: -0.55 }, armL: { flex: 0.45, elbow: 1.5, abd: 0.18 }, armR: { flex: 0.6, elbow: 2.35 } },
  swarmer: { hipY: -0.2, hips: { turn: -0.25, lean: 0.18 }, chest: { lean: 0.3 }, head: { lean: 0.05 }, armL: { flex: 1.0, abd: 0.12, yaw: 0.45, elbow: 2.45 }, armR: { flex: 0.95, abd: 0.12, yaw: 0.6, elbow: 2.5 }, legL: { knee: 0.6 }, legR: { knee: 0.62 } },
  counterpuncher: { hipY: -0.1, hips: { turn: -0.62 }, chest: { lean: 0.16 }, armL: { flex: 0.95, abd: 0.2, elbow: 2.3, yaw: 0.35 }, armR: { flex: 0.85, abd: 0.22, elbow: 2.45, yaw: 0.55 } },
};

function guard(frame: BoxerFrame) {
  const p = new Float32Array(CH);
  applySpec(p, BASE_GUARD);
  return applySpec(p, STANCE[frame]);
}

/* ---------------------------------------------------------------- clips */
export interface Key { t: number; s: PoseSpec }
export const PUNCH_IMPACT: Record<string, number> = { jab: 0.25 / 0.7, cross: 0.4 / 0.85, hook: 0.55 / 1.0, uppercut: 0.6 / 1.05 };

const CLIPS: Partial<Record<KnockoutAnim, Key[]>> = {
  [KnockoutAnim.Jab]: (() => { const i = PUNCH_IMPACT.jab; return [
    { t: 0, s: {} },
    { t: i * 0.45, s: { hips: { turn: -0.5 }, armL: { flex: 0.95, elbow: 1.7 } } },
    { t: i, s: { hipX: 0.1, hips: { turn: -0.7 }, chest: { turn: -0.2, lean: 0.22 }, armL: { flex: 1.52, abd: 0.08, yaw: 0.12, elbow: 0.08, wrist: 0 }, head: { turn: 0.35 } } },
    { t: i + 0.12, s: { hipX: 0.08, hips: { turn: -0.66 }, chest: { turn: -0.18, lean: 0.2 }, armL: { flex: 1.45, abd: 0.1, yaw: 0.12, elbow: 0.25 } } },
    { t: 0.8, s: { armL: { flex: 0.85, elbow: 1.8 } } },
    { t: 1, s: {} },
  ]; })(),
  [KnockoutAnim.Cross]: (() => { const i = PUNCH_IMPACT.cross; return [
    { t: 0, s: {} },
    { t: i * 0.5, s: { hipY: -0.13, hips: { turn: -0.6 }, armR: { flex: 0.7, elbow: 2.2 } } },
    { t: i, s: { hipX: 0.16, hipY: -0.1, hips: { turn: 0.35 }, chest: { turn: 0.25, lean: 0.25 }, armR: { flex: 1.5, abd: 0.12, yaw: -0.05, elbow: 0.06, wrist: 0 }, legR: { flex: -0.1, knee: 0.25, ankle: 0.45 }, head: { turn: -0.25 } } },
    { t: i + 0.12, s: { hipX: 0.12, hips: { turn: 0.25 }, chest: { turn: 0.2, lean: 0.22 }, armR: { flex: 1.4, yaw: 0.0, elbow: 0.3 } } },
    { t: 0.85, s: { armR: { flex: 0.65, elbow: 2.2 } } },
    { t: 1, s: {} },
  ]; })(),
  [KnockoutAnim.Hook]: (() => { const i = PUNCH_IMPACT.hook; return [
    { t: 0, s: {} },
    { t: i * 0.55, s: { hipY: -0.15, hips: { turn: -0.85 }, chest: { turn: -0.35, side: 0.15 }, armL: { flex: 0.6, abd: 1.25, yaw: -0.2, elbow: 1.55 } } },
    { t: i, s: { hipX: 0.12, hipY: -0.12, hips: { turn: 0.15 }, chest: { turn: 0.45, side: -0.12, lean: 0.2 }, armL: { flex: 0.2, abd: 1.45, yaw: 1.15, elbow: 1.5, wrist: 0 }, head: { turn: -0.2 } } },
    { t: i + 0.14, s: { hipX: 0.1, hips: { turn: 0.3 }, chest: { turn: 0.55 }, armL: { flex: 0.2, abd: 1.3, yaw: 1.45, elbow: 1.55 } } },
    { t: 0.88, s: { armL: { flex: 0.8, abd: 0.4, yaw: 0.3, elbow: 1.9 } } },
    { t: 1, s: {} },
  ]; })(),
  [KnockoutAnim.Uppercut]: (() => { const i = PUNCH_IMPACT.uppercut; return [
    { t: 0, s: {} },
    { t: i * 0.6, s: { hipY: -0.26, hips: { turn: -0.2, lean: 0.15 }, chest: { side: 0.3, lean: 0.3, turn: -0.1 }, armR: { flex: 0.2, abd: 0.25, yaw: 0.2, elbow: 1.7 }, legL: { knee: 0.7 }, legR: { knee: 0.75 } } },
    { t: i, s: { hipX: 0.12, hipY: -0.02, hips: { turn: 0.35, lean: 0 }, chest: { side: -0.12, lean: -0.05, turn: 0.3 }, armR: { flex: 1.95, abd: 0.15, yaw: 0.35, elbow: 1.35, wrist: -0.3 }, head: { lean: -0.2 }, legL: { knee: 0.2 }, legR: { knee: 0.25, ankle: 0.4 } } },
    { t: i + 0.14, s: { hipX: 0.1, hipY: -0.03, chest: { lean: 0 }, armR: { flex: 1.85, elbow: 1.5 } } },
    { t: 0.9, s: { armR: { flex: 0.6, elbow: 2.2 } } },
    { t: 1, s: {} },
  ]; })(),
  [KnockoutAnim.Block]: [
    { t: 0, s: {} },
    { t: 0.15, s: { hipY: -0.16, chest: { lean: 0.32 }, head: { lean: 0.25 }, armL: { flex: 1.25, abd: 0.08, yaw: 0.55, elbow: 2.55, wrist: -0.4 }, armR: { flex: 1.2, abd: 0.08, yaw: 0.65, elbow: 2.55, wrist: -0.4 } } },
    { t: 0.85, s: { hipY: -0.17, chest: { lean: 0.34 }, head: { lean: 0.28 }, armL: { flex: 1.25, abd: 0.08, yaw: 0.55, elbow: 2.6 }, armR: { flex: 1.2, abd: 0.08, yaw: 0.65, elbow: 2.6 } } },
    { t: 1, s: {} },
  ],
  [KnockoutAnim.Dodge]: [
    { t: 0, s: {} },
    { t: 0.45, s: { hipY: -0.32, hips: { side: -0.15 }, chest: { side: -0.42, lean: 0.38 }, head: { side: -0.2, lean: 0.15 }, legL: { knee: 0.85 }, legR: { knee: 0.9 } } },
    { t: 0.6, s: { hipY: -0.3, hips: { side: -0.12 }, chest: { side: -0.38, lean: 0.36 }, legL: { knee: 0.8 }, legR: { knee: 0.85 } } },
    { t: 1, s: {} },
  ],
  [KnockoutAnim.Clinch]: [
    { t: 0, s: {} },
    { t: 0.25, s: { hipX: 0.22, chest: { lean: 0.5 }, head: { lean: 0.2, turn: 0.4 }, armL: { flex: 1.35, abd: 0.55, yaw: 0.9, elbow: 1.3 }, armR: { flex: 1.35, abd: 0.6, yaw: 0.95, elbow: 1.3 } } },
    { t: 0.75, s: { hipX: 0.26, chest: { lean: 0.55, side: 0.08 }, head: { lean: 0.25, turn: 0.45 }, armL: { flex: 1.3, abd: 0.6, yaw: 1.0, elbow: 1.5 }, armR: { flex: 1.3, abd: 0.65, yaw: 1.05, elbow: 1.5 } } },
    { t: 1, s: {} },
  ],
  [KnockoutAnim.Recover]: [
    { t: 0, s: {} },
    { t: 0.2, s: { hipX: -0.1, hipY: -0.04, hips: { turn: -0.3 }, chest: { lean: -0.02 }, head: { lean: 0.05 }, armL: { flex: 0.45, abd: 0.25, elbow: 1.4 }, armR: { flex: 0.4, abd: 0.25, elbow: 1.5 } } },
    { t: 0.8, s: { hipX: -0.1, hipY: -0.03, hips: { turn: -0.3 }, chest: { lean: 0.0 }, armL: { flex: 0.4, abd: 0.28, elbow: 1.3 }, armR: { flex: 0.42, abd: 0.25, elbow: 1.4 } } },
    { t: 1, s: {} },
  ],
  [KnockoutAnim.HitHead]: [
    { t: 0, s: {} },
    { t: 0.12, s: { hipX: -0.12, chest: { lean: -0.25, turn: -0.2 }, neck: { lean: -0.3, side: 0.15 }, head: { lean: -0.55, turn: -0.35, side: 0.25 }, armL: { abd: 0.6, flex: 0.5, elbow: 1.3 }, armR: { abd: 0.65, flex: 0.45, elbow: 1.4 } } },
    { t: 0.45, s: { hipX: -0.14, chest: { lean: -0.05 }, neck: { lean: -0.1 }, head: { lean: -0.2, turn: -0.15 }, armL: { abd: 0.4, flex: 0.6, elbow: 1.7 }, armR: { abd: 0.45 } } },
    { t: 1, s: {} },
  ],
  [KnockoutAnim.HitBody]: [
    { t: 0, s: {} },
    { t: 0.14, s: { hipX: -0.08, hipY: -0.18, hips: { lean: 0.2 }, chest: { lean: 0.55 }, head: { lean: 0.1 }, armL: { flex: 0.35, abd: 0.15, elbow: 2.1 }, armR: { flex: 0.3, abd: 0.12, elbow: 2.2 }, legL: { knee: 0.6 }, legR: { knee: 0.65 } } },
    { t: 0.5, s: { hipX: -0.1, hipY: -0.14, chest: { lean: 0.4 }, armL: { flex: 0.5 }, armR: { flex: 0.45 } } },
    { t: 1, s: {} },
  ],
  [KnockoutAnim.Stagger]: [
    { t: 0, s: {} },
    { t: 0.12, s: { hipX: -0.2, hipY: -0.2, chest: { lean: -0.3, side: 0.3 }, head: { lean: -0.5, side: 0.3, turn: -0.4 }, armL: { abd: 0.9, flex: 0.2, elbow: 0.6 }, armR: { abd: 0.85, flex: 0.1, elbow: 0.7 }, legL: { knee: 0.75, flex: 0.1 }, legR: { knee: 0.5 } } },
    { t: 0.45, s: { hipX: -0.28, hipY: -0.26, chest: { lean: 0.2, side: -0.25 }, head: { lean: 0.1, side: -0.3 }, armL: { abd: 0.5, flex: 0.3, elbow: 1.0 }, armR: { abd: 0.6, flex: 0.3, elbow: 0.9 }, legL: { knee: 0.9 }, legR: { knee: 0.8 } } },
    { t: 0.75, s: { hipX: -0.2, hipY: -0.16, chest: { lean: 0.15, side: 0.1 }, armL: { abd: 0.35, flex: 0.6, elbow: 1.6 }, armR: { abd: 0.35, flex: 0.5, elbow: 1.7 } } },
    { t: 1, s: {} },
  ],
};

/** Absolute (non-guard-relative) poses */
const LYING: PoseSpec = {
  hipY: -0.86, hipX: -0.35, hipZ: 0,
  hips: { side: 0.1, turn: 0.2, lean: -1.5 },
  spine: { side: 0, turn: 0.05, lean: 0.05 }, chest: { side: 0.05, turn: 0.1, lean: 0.06 }, neck: { side: 0.1, turn: 0.3, lean: 0.1 }, head: { side: 0.2, turn: 0.4, lean: 0 },
  armL: { flex: 2.4, abd: 1.0, yaw: 0, elbow: 0.6, wrist: 0 }, armR: { flex: 2.2, abd: 1.2, yaw: 0, elbow: 0.9, wrist: 0 },
  legL: { flex: 0.75, abd: 0.12, knee: 1.35, ankle: 0.35 }, legR: { flex: 0.12, abd: 0.22, knee: 0.15, ankle: 0.5 },
};
const KNEEL: PoseSpec = {
  hipY: -0.5, hipX: -0.1, hips: { side: 0, turn: -0.2, lean: 0.25 }, chest: { lean: 0.35, side: 0 }, head: { lean: 0.2, turn: 0, side: 0 },
  armL: { flex: 0.6, abd: 0.35, yaw: 0, elbow: 0.4 }, armR: { flex: 0.8, abd: 0.2, yaw: 0, elbow: 1.2 },
  legL: { flex: 1.45, abd: 0.15, knee: 1.5, ankle: 0.1 }, legR: { flex: -0.15, abd: 0.1, knee: 2.0, ankle: 0.9 },
};
const VICTORY: PoseSpec = {
  hipY: 0.0, hipX: 0, hips: { turn: 0, lean: -0.05, side: 0 }, spine: { lean: -0.05, turn: 0 }, chest: { lean: -0.15, turn: 0, side: 0 }, neck: { lean: -0.15, turn: 0 }, head: { lean: -0.25, turn: 0, side: 0 },
  armL: { flex: 2.75, abd: 0.55, yaw: 0, elbow: 0.35, wrist: 0 }, armR: { flex: 2.8, abd: 0.5, yaw: 0, elbow: 0.3, wrist: 0 },
  legL: { flex: 0.05, abd: 0.15, knee: 0.08, ankle: 0 }, legR: { flex: -0.05, abd: 0.15, knee: 0.08, ankle: 0 },
};

export interface Rig { guard: Float32Array; clips: Map<KnockoutAnim, { t: Float32Array; poses: Float32Array[] }>; lying: Float32Array; kneel: Float32Array; victory: Float32Array }

const rigCache = new Map<BoxerFrame, Rig>();
export function rigFor(frame: BoxerFrame): Rig {
  let r = rigCache.get(frame);
  if (r) return r;
  const g = guard(frame);
  const clips = new Map<KnockoutAnim, { t: Float32Array; poses: Float32Array[] }>();
  for (const [k, keys] of Object.entries(CLIPS) as unknown as [string, Key[]][]) {
    clips.set(Number(k) as KnockoutAnim, { t: Float32Array.from(keys.map((x) => x.t)), poses: keys.map((x) => applySpec(Float32Array.from(g), x.s)) });
  }
  const abs = (s: PoseSpec) => applySpec(Float32Array.from(g), s);
  r = { guard: g, clips, lying: abs(LYING), kneel: abs(KNEEL), victory: abs(VICTORY) };
  rigCache.set(frame, r);
  return r;
}

const ease = (u: number) => u * u * (3 - 2 * u);
export function lerpPose(a: Float32Array, b: Float32Array, u: number, out: Float32Array) {
  for (let i = 0; i < CH; i++) out[i] = a[i] + (b[i] - a[i]) * u;
  return out;
}

/** Write the pose for (anim, prog) into out. Time-based overlays are applied by the caller. */
export function samplePose(rig: Rig, anim: KnockoutAnim, prog: number, out: Float32Array) {
  const p = Math.max(0, Math.min(1, prog));
  switch (anim) {
    case KnockoutAnim.Down: {
      // stumble back, knees buckle, fall flat (impact at ~0.7)
      if (p < 0.35) return lerpPose(rig.guard, rig.kneel, ease(p / 0.35) * 0.55, out);
      lerpPose(rig.guard, rig.kneel, 0.55, out);
      return lerpPose(out, rig.lying, ease(Math.min(1, (p - 0.35) / 0.4)), out);
    }
    case KnockoutAnim.KO: return lerpPose(rig.lying, rig.lying, 1, out);
    case KnockoutAnim.GetUp: {
      if (p < 0.5) return lerpPose(rig.lying, rig.kneel, ease(p / 0.5), out);
      return lerpPose(rig.kneel, rig.guard, ease((p - 0.5) / 0.5), out);
    }
    case KnockoutAnim.Victory: return lerpPose(rig.guard, rig.victory, ease(Math.min(1, p * 4)), out);
    default: {
      const c = rig.clips.get(anim);
      if (!c) { out.set(rig.guard); return out; }
      const t = c.t;
      let k = 0;
      while (k < t.length - 2 && p > t[k + 1]) k++;
      const u = (p - t[k]) / Math.max(1e-5, t[k + 1] - t[k]);
      return lerpPose(c.poses[k], c.poses[k + 1], ease(Math.max(0, Math.min(1, u))), out);
    }
  }
}

export const PUNCH_ANIMS = new Set([KnockoutAnim.Jab, KnockoutAnim.Cross, KnockoutAnim.Hook, KnockoutAnim.Uppercut]);
/** which glove throws each punch: -1 left (lead), +1 right (rear) */
export const PUNCH_HAND: Partial<Record<KnockoutAnim, -1 | 1>> = { [KnockoutAnim.Jab]: -1, [KnockoutAnim.Cross]: 1, [KnockoutAnim.Hook]: -1, [KnockoutAnim.Uppercut]: 1 };
export type { V3 };
