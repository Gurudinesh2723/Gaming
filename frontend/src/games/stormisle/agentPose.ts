/**
 * Poses one Storm Isle robot from its frame fields: run cycle, aim and recoil, heal kneel, loot crouch, grapple, the
 * parachute hang, the void fall, the knocked down slump with its zap flicker, the win celebration. Writes the rig's
 * matrices into the shared instanced meshes. No allocations per call.
 */
import * as THREE from 'three';
import { SFL, ST, weaponKind, weaponTier } from './frames';
import { BODY, NJ, ZERO, type AgentMeshes } from './agentKit';

const T = new Array(NJ).fill(0);
const M4 = new THREE.Matrix4(), V = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), C = new THREE.Color();
const FOOT = new THREE.Matrix4();
const WSHAPE: [number, number, number][] = [[0, 0, 0], [0.95, 0.12, 0.15], [0.7, 0.2, 0.2], [1.45, 0.08, 0.12], [1.0, 0.035, 0.14]];
const TIER = ['#9aa4b4', '#c9d2de', '#3FA9FF', '#FFB23F'].map((h) => new THREE.Color(h));
const BLADE = new THREE.Color('#9ff6ff').multiplyScalar(2);
const DEG = Math.PI / 180;

/** level of detail: far distance for every third frame posing; lite drops the small parts (phones on low quality) */
export const LOD = { far: 110, lite: false };

/** returns false when the robot is hidden (pip still drawn when `pipOnly`) */
export function poseAgent(K: AgentMeshes, i: number, x: number, y: number, z: number, yawDeg: number, state: number, flags: number, wcode: number,
  t: number, dt: number, camDist: number, frameNo: number, pipScale: number, downAge: number): boolean {
  const r = K.rigs[i], M = K.m;
  if (state === ST.Out || state === ST.Airship) { if (r.seen) K.hide(i); r.seen = false; r.last = state; return false; }
  // overview pip: constant screen size, above the head, only when the robot itself is small on screen
  if (pipScale > 0) { M4.compose(V.set(x, y + 3.2 + pipScale * 1.2, z), Q.identity(), S.setScalar(pipScale)); M.pip.setMatrixAt(i, M4); }
  else M.pip.setMatrixAt(i, ZERO);
  if (camDist > 520) { if (r.seen) K.hide(i, true); r.seen = false; r.last = state; return true; }
  if (state !== r.last) { r.stateT = 0; r.last = state; }
  r.stateT += dt;
  const far = camDist > LOD.far && state !== ST.Down;
  if (far && r.seen && (frameNo + i) % 3) return true;
  const ddt = far ? dt * 3 : dt;
  r.seen = true;
  const armed = wcode > 0;
  const run = state === ST.Run;
  r.phase += ddt * (run ? 9.5 : 0);
  const sw = Math.sin(r.phase), cw = Math.cos(r.phase);
  T.fill(0);
  // [lean, legL, legR, kneeL, kneeR, armL, armR, foreL, foreR, spreadL, spreadR, crouch]
  switch (state) {
    case ST.Run:
      T[0] = 0.28; T[1] = sw * 0.85; T[2] = -T[1]; T[3] = Math.max(0, -cw) * 1.5 + 0.1; T[4] = Math.max(0, cw) * 1.5 + 0.1;
      if (armed) { T[5] = 1.0 + sw * 0.08; T[6] = 0.9 - sw * 0.08; T[7] = -0.9; T[8] = -0.5; T[9] = -0.35; }
      else { T[5] = -sw * 1.0; T[6] = sw * 1.0; T[7] = T[8] = -1.2; }
      break;
    case ST.Shoot: {
      const kick = flags & SFL.Firing ? Math.max(0, Math.sin(t * 28 + i)) * 0.16 : 0;
      T[0] = 0.08; T[1] = 0.35; T[2] = -0.3; T[3] = 0.4; T[4] = 0.3; T[5] = 1.35 - kick; T[6] = 1.5 - kick; T[7] = -0.45; T[8] = -0.05; T[9] = -0.45; T[11] = 0.06;
      break;
    }
    case ST.Heal: T[0] = 0.25; T[1] = 1.3; T[2] = -0.3; T[3] = 1.7; T[4] = 1.9; T[5] = 1.0; T[6] = 1.1; T[7] = -1.3; T[8] = -1.3; T[11] = 0.45; break;
    case ST.Loot: T[0] = 0.55; T[1] = 0.8; T[2] = 0.4; T[3] = 1.2; T[4] = 1.0; T[5] = 0.9 + Math.sin(t * 9) * 0.25; T[6] = 0.9 - Math.sin(t * 9) * 0.25; T[7] = T[8] = -0.4; T[11] = 0.3; break;
    case ST.Grapple: T[0] = -0.1; T[5] = -0.6; T[6] = -2.9; T[8] = 0; T[1] = 0.5; T[2] = 0.1; T[3] = 0.9; T[4] = 0.6; break;
    case ST.Glide: T[0] = 0.05; T[5] = -2.5; T[6] = -2.5; T[7] = T[8] = -0.3; T[9] = T[10] = 0.25; T[1] = 0.25 + Math.sin(t * 2 + i) * 0.1; T[2] = 0.15; T[3] = T[4] = 0.4; break;
    case ST.Fall: T[0] = -0.6 + Math.sin(t * 7) * 0.3; T[5] = -2 + Math.sin(t * 13) * 1.2; T[6] = -2 + Math.cos(t * 11) * 1.2; T[9] = T[10] = 1.1; T[1] = Math.sin(t * 9) * 0.8; T[2] = -T[1]; T[3] = T[4] = 0.8; break;
    case ST.Down: T[0] = 0.7; T[1] = 1.4; T[2] = 1.2; T[3] = 2.0; T[4] = 2.1; T[5] = 0.2 + Math.sin(t * 40 + i) * 0.1; T[6] = 0.1; T[9] = T[10] = 0.3; T[11] = 0.55; break;
    case ST.Victory: { const c = Math.max(0, Math.sin(t * 5.5 + i)); T[5] = -2.7 + c * 0.4; T[6] = -2.8 + c * 0.3; T[9] = T[10] = 0.4; T[3] = T[4] = c * 0.5; T[11] = c * 0.1; break; }
    case ST.Waiting: T[5] = 0.6; T[6] = 0.6; T[7] = -1.9; T[8] = -1.9; T[9] = -0.6; T[10] = -0.6; T[1] = 0.1; T[2] = -0.1; break;
    default:
      if (armed) { T[0] = 0.12; T[1] = 0.3; T[2] = -0.25; T[3] = 0.4; T[4] = 0.3; T[5] = 1.0; T[6] = 0.9; T[7] = -0.9; T[8] = -0.5; T[9] = -0.35; T[11] = 0.04; }
      else { T[5] = 0.1; T[6] = 0.1; T[7] = T[8] = -0.3; T[9] = T[10] = 0.12; }
      T[0] += Math.sin(t * 1.7 + i) * 0.02;
  }
  const rate = state === ST.Down ? 14 : state === ST.Run ? 22 : 12;
  const kb = Math.min(1, ddt * rate);
  const J = r.j;
  for (let k = 0; k < NJ; k++) J[k] += (T[k] - J[k]) * kb;
  const bob = run ? Math.abs(sw) * 0.1 : 0;
  r.root.position.set(x, y + bob - J[11] * 0.9, z);
  r.root.rotation.set(0, -yawDeg * DEG, 0);
  r.hips.rotation.set(0, 0, -J[0]);
  r.torso.rotation.set(0, run ? sw * 0.14 : 0, 0);
  r.head.rotation.set(0, 0, J[0] * 0.4);
  r.armL.rotation.set(-J[9], 0, J[5]); r.armR.rotation.set(J[10], 0, J[6]);
  r.foreL.rotation.set(0, 0, -J[7]); r.foreR.rotation.set(0, 0, -J[8]);
  r.legL.rotation.set(0, 0, J[1] + J[0] * 0.6); r.legR.rotation.set(0, 0, J[2] + J[0] * 0.6);
  r.shinL.rotation.set(0, 0, -J[3]); r.shinR.rotation.set(0, 0, -J[4]);
  r.grip.rotation.set(0, 0, -Math.PI / 2);
  // knocked down: a zap flicker, then the robot fizzles out from 1.6 s
  const fade = state === ST.Down ? Math.max(0.02, 1 - Math.max(0, downAge - 1.6) / 0.8) : 1;
  r.root.scale.set(BODY * fade, BODY * (state === ST.Down ? fade : 1), BODY * fade);
  r.root.updateMatrixWorld(true);
  M.torso.setMatrixAt(i, r.torso.matrixWorld); M.plate.setMatrixAt(i, r.torso.matrixWorld); M.pack.setMatrixAt(i, r.torso.matrixWorld);
  M.pelvis.setMatrixAt(i, r.hips.matrixWorld);
  M.head.setMatrixAt(i, r.head.matrixWorld); M.visor.setMatrixAt(i, r.head.matrixWorld); M.ant.setMatrixAt(i, r.head.matrixWorld);
  M.arm.setMatrixAt(i * 2, r.armL.matrixWorld); M.arm.setMatrixAt(i * 2 + 1, r.armR.matrixWorld);
  M.fore.setMatrixAt(i * 2, r.foreL.matrixWorld); M.fore.setMatrixAt(i * 2 + 1, r.foreR.matrixWorld);
  M.leg.setMatrixAt(i * 2, r.legL.matrixWorld); M.leg.setMatrixAt(i * 2 + 1, r.legR.matrixWorld);
  M.shin.setMatrixAt(i * 2, r.shinL.matrixWorld); M.shin.setMatrixAt(i * 2 + 1, r.shinR.matrixWorld);
  M.foot.setMatrixAt(i * 2, FOOT.copy(r.shinL.matrixWorld)); M.foot.setMatrixAt(i * 2 + 1, FOOT.copy(r.shinR.matrixWorld));
  if (LOD.lite) { M.plate.setMatrixAt(i, ZERO); M.ant.setMatrixAt(i, ZERO); M.foot.setMatrixAt(i * 2, ZERO); M.foot.setMatrixAt(i * 2 + 1, ZERO); M.visor.setMatrixAt(i, ZERO); }
  // weapon in the right hand, shaped by kind and tinted by tier
  const wk = weaponKind(wcode);
  if (wk > 0 && state !== ST.Glide && state !== ST.Fall && state !== ST.Victory && state !== ST.Waiting) {
    const sh = WSHAPE[wk];
    M4.compose(V.set(0, 0, 0), Q.identity(), S.set(sh[0], sh[1], sh[2]));
    M.weapon.setMatrixAt(i, FOOT.multiplyMatrices(r.grip.matrixWorld, M4));
    if (r.weapon !== wcode) { r.weapon = wcode; M.weapon.setColorAt(i, wk === 4 ? BLADE : C.copy(TIER[weaponTier(wcode)])); M.weapon.instanceColor!.needsUpdate = true; }
  } else M.weapon.setMatrixAt(i, ZERO);
  // parachute canopy while gliding
  if (state === ST.Glide) { M4.compose(V.set(x, y + 0.6, z), Q.setFromAxisAngle(V.set(0, 1, 0), -yawDeg * DEG), S.setScalar(1 + Math.sin(t * 3 + i) * 0.03)); M.chute.setMatrixAt(i, M4); }
  else M.chute.setMatrixAt(i, ZERO);
  // shield bubble: charging a shield cell, healing, or the zap field when knocked down
  const bubble = state === ST.Down ? (Math.sin(t * 45 + i) > 0 ? 1.2 : 0.9) * fade : flags & SFL.Shielding ? 1 + Math.sin(t * 8) * 0.05 : state === ST.Heal ? 0.95 : 0;
  if (bubble > 0) { M4.compose(V.set(x, y + 1.4, z), Q.identity(), S.setScalar(bubble * 1.25)); M.bubble.setMatrixAt(i, M4); }
  else M.bubble.setMatrixAt(i, ZERO);
  return true;
}
