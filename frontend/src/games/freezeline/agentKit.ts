/**
 * Freeze Line robot agents, fully instanced: every body part is one InstancedMesh shared by up to 50 robots (about
 * fifteen draw calls for the whole field). A tiny per agent Object3D rig (never added to the scene) computes the
 * procedural walk / jog / sprint gaits, the braking skid, eight statue freeze poses, the zap and the celebration; its
 * world matrices are copied into the instances. LOD: robots far from the camera re pose every other frame.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { FLAG, FST } from './frames';

interface Rig {
  root: THREE.Object3D; hips: THREE.Object3D; torso: THREE.Object3D; head: THREE.Object3D;
  armL: THREE.Object3D; armR: THREE.Object3D; foreL: THREE.Object3D; foreR: THREE.Object3D;
  legL: THREE.Object3D; legR: THREE.Object3D; shinL: THREE.Object3D; shinR: THREE.Object3D;
  phase: number; lastState: number; stateT: number; lean: number; bob: number; seen: boolean; skip: number;
  // smoothed joint targets (blend between gaits and the freeze pose)
  j: number[];
}

const HIP_Y = 0.86;
/** robots read big on screen even in a 50 agent field: 2.1x the base rig (render only, the sim is unchanged) */
export const BODY_SCALE = 2.1;
const AK = BODY_SCALE / 1.3;
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const NJ = 14;

function node(parent: THREE.Object3D | null, x = 0, y = 0, z = 0) {
  const o = new THREE.Object3D();
  o.position.set(x, y, z);
  parent?.add(o);
  return o;
}

/**
 * Freeze poses: [lean, legA, legB, kneeA, kneeB, armA, armB, elbowA, elbowB, spreadL, spreadR, headTilt, roll, crouch]
 * Each is a statue caught mid stride: never the same pose twice in a row of robots.
 */
const POSES: number[][] = [
  [0.18, 0.75, -0.55, 0.2, 1.1, -0.9, 0.9, -1.2, -0.6, 0.1, 0.1, 0.1, 0.0, 0.0],
  [0.05, 0.1, -0.1, 0.1, 0.1, -2.6, -0.3, -0.2, -0.3, 0.9, 0.25, -0.15, 0.08, 0.0],
  [0.3, 1.0, -0.2, 1.6, 0.35, 0.6, -0.6, -1.5, -1.5, 0.2, 0.2, 0.2, 0.0, 0.08],
  [-0.05, 0.05, -0.05, 0.05, 0.05, -0.3, -0.3, -0.2, -0.2, 1.35, 1.35, 0.0, -0.06, 0.0],
  [0.22, 0.45, -0.9, 0.1, 0.4, -1.6, 1.2, -0.4, -0.9, 0.15, 0.3, 0.25, 0.1, 0.05],
  [0.1, 0.9, 0.0, 1.9, 0.2, -1.2, -1.2, -1.9, -1.9, 0.5, 0.5, -0.1, 0.0, 0.12],
  [0.35, -0.25, 0.85, 0.9, 0.15, 1.1, -1.4, -0.7, -0.4, 0.2, 0.6, 0.3, -0.12, 0.04],
  [0.0, 0.3, -0.3, 0.2, 0.2, -2.9, -2.9, -0.15, -0.15, 0.3, 0.3, -0.25, 0.0, 0.0],
];

export class AgentKit {
  readonly group = new THREE.Group();
  private meshes: Record<string, THREE.InstancedMesh> = {};
  private rigs: Rig[] = [];
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];
  private lightCol: THREE.Color[] = [];
  private frameNo = 0;
  readonly n: number;
  constructor(n: number, colors: string[], secondary: string[], private low: boolean) {
    this.n = n;
    const g = (geo: THREE.BufferGeometry) => { this.geos.push(geo); return geo; };
    const body = new THREE.MeshStandardMaterial({ roughness: 0.28, metalness: 0.6, envMapIntensity: 1.0 });
    const trim = new THREE.MeshStandardMaterial({ roughness: 0.42, metalness: 0.75, envMapIntensity: 0.9, color: '#ffffff' });
    const glow = new THREE.MeshBasicMaterial({ toneMapped: false });
    const aura = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const shadow = new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.42, depthWrite: false });
    this.mats.push(body, trim, glow, aura, shadow);
    const seg = low ? 6 : 10;
    const limb = (r: number, len: number) => { const c = new THREE.CapsuleGeometry(r, len, 3, seg); c.translate(0, -len / 2 - r * 0.6, 0); return g(c); };
    // sleek runner silhouette: tapered chest shell, rounded helmet with a wrap visor, slim long legs
    const torsoGeo = g(new RoundedBoxGeometry(0.32, 0.52, 0.44, 3, 0.11)); torsoGeo.translate(0, 0.28, 0);
    const chestGeo = g(new RoundedBoxGeometry(0.06, 0.07, 0.3, 2, 0.02)); chestGeo.translate(0.165, 0.38, 0);
    const pelvisGeo = g(new RoundedBoxGeometry(0.24, 0.15, 0.32, 2, 0.05));
    const headGeo = g(new THREE.SphereGeometry(0.17, low ? 12 : 20, low ? 10 : 14)); headGeo.scale(1.05, 0.95, 1); headGeo.translate(0, 0.15, 0);
    const visorGeo = g(new THREE.TorusGeometry(0.16, 0.035, 6, low ? 14 : 24, Math.PI * 0.9)); visorGeo.rotateX(Math.PI / 2); visorGeo.rotateY(Math.PI / 2 + Math.PI * 0.05); visorGeo.translate(0, 0.16, 0);
    const finGeo = g(new RoundedBoxGeometry(0.2, 0.05, 0.035, 1, 0.012)); finGeo.translate(-0.06, 0.32, 0);
    const shoulderGeo = g(new THREE.SphereGeometry(0.085, 10, 8));
    const footGeo = g(new RoundedBoxGeometry(0.2, 0.06, 0.1, 1, 0.025)); footGeo.translate(0.05, -0.05, 0);
    const mk = (key: string, geo: THREE.BufferGeometry, mat: THREE.Material, count: number) => {
      const m = new THREE.InstancedMesh(geo, mat, count);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      this.meshes[key] = m;
      this.group.add(m);
      return m;
    };
    mk('torso', torsoGeo, body, n);
    mk('chest', chestGeo, glow, n);
    mk('pelvis', pelvisGeo, trim, n);
    mk('head', headGeo, trim, n);
    mk('visor', visorGeo, glow, n);
    mk('fin', finGeo, glow, n);
    mk('shoulder', shoulderGeo, trim, n * 2);
    mk('arm', limb(0.05, 0.22), trim, n * 2);
    mk('fore', limb(0.045, 0.22), body, n * 2);
    mk('leg', limb(0.068, 0.28), body, n * 2);
    mk('shin', limb(0.056, 0.3), trim, n * 2);
    mk('foot', footGeo, trim, n * 2);
    mk('aura', g(new THREE.SphereGeometry(0.95, low ? 12 : 18, low ? 8 : 12)), aura, n).renderOrder = 8;
    const sh = g(new THREE.CircleGeometry(0.42, 20)); sh.rotateX(-Math.PI / 2);
    mk('shadow', sh, shadow, n).renderOrder = 2;
    const c = new THREE.Color();
    const dark = new THREE.Color('#1a1e26'), steel = new THREE.Color('#c9ced8');
    for (let i = 0; i < n; i++) {
      const p = colors[i], s = secondary[i];
      this.meshes.torso.setColorAt(i, c.set(p));
      this.meshes.pelvis.setColorAt(i, c.set(s).lerp(dark, 0.3));
      this.meshes.head.setColorAt(i, c.set(p).lerp(new THREE.Color('#f2f4f8'), 0.55));
      this.meshes.visor.setColorAt(i, c.set('#9ff6ff').multiplyScalar(1.6));
      this.meshes.fin.setColorAt(i, c.set(p).multiplyScalar(1.8));
      this.meshes.chest.setColorAt(i, c.set('#3df58a').multiplyScalar(2));
      this.meshes.aura.setColorAt(i, c.set('#7fe8ff'));
      for (let k = 0; k < 2; k++) {
        this.meshes.shoulder.setColorAt(i * 2 + k, c.set(p));
        this.meshes.arm.setColorAt(i * 2 + k, c.set(s).lerp(steel, 0.45));
        this.meshes.fore.setColorAt(i * 2 + k, c.set(p));
        this.meshes.leg.setColorAt(i * 2 + k, c.set(p));
        this.meshes.shin.setColorAt(i * 2 + k, c.set(s).lerp(steel, 0.45));
        this.meshes.foot.setColorAt(i * 2 + k, c.set(s).lerp(dark, 0.5));
      }
      this.lightCol.push(new THREE.Color('#3df58a'));
      const root = node(null);
      const hips = node(root, 0, HIP_Y, 0);
      const torso = node(hips, 0, 0.04, 0);
      const head = node(torso, 0.02, 0.58, 0);
      const armL = node(torso, 0, 0.5, 0.27), armR = node(torso, 0, 0.5, -0.27);
      const foreL = node(armL, 0, -0.32, 0), foreR = node(armR, 0, -0.32, 0);
      const legL = node(hips, 0, -0.04, 0.1), legR = node(hips, 0, -0.04, -0.1);
      const shinL = node(legL, 0, -0.42, 0), shinR = node(legR, 0, -0.42, 0);
      this.rigs.push({ root, hips, torso, head, armL, armR, foreL, foreR, legL, legR, shinL, shinR, phase: i * 0.7, lastState: -1, stateT: 0, lean: 0, bob: 0, seen: false, skip: 0, j: new Array(NJ).fill(0) });
    }
    for (const m of Object.values(this.meshes)) if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }

  headOf(i: number, out: THREE.Vector3) { return out.setFromMatrixPosition(this.rigs[i].head.matrixWorld); }

  private hide(i: number) {
    const M = this.meshes;
    for (const k of ['torso', 'chest', 'pelvis', 'head', 'visor', 'fin', 'aura', 'shadow']) M[k].setMatrixAt(i, ZERO);
    for (const k of ['shoulder', 'arm', 'fore', 'leg', 'shin', 'foot']) { M[k].setMatrixAt(i * 2, ZERO); M[k].setMatrixAt(i * 2 + 1, ZERO); }
  }

  /**
   * Pose agent i at world (x, y, z) facing yaw (sim yaw: 0 = +field z). state, speed, pace (0 walk 1 jog 2 sprint),
   * flags; t/dt drive the motion; camDist drives the LOD; poseSeed picks the freeze pose; zapAge seconds into a zap.
   * Returns false when hidden.
   */
  pose(i: number, x: number, y: number, z: number, yaw: number, state: number, speed: number, pace: number, flags: number, t: number, dt: number, visible: boolean, camDist: number, poseSeed: number, zapAge: number): boolean {
    const r = this.rigs[i];
    const M = this.meshes;
    if (!visible || state === FST.Out || state === FST.Spectate) {
      if (r.seen) this.hide(i);
      r.seen = false; r.lastState = state;
      return false;
    }
    if (state !== r.lastState) { r.stateT = 0; r.lastState = state; }
    r.stateT += dt;
    // LOD: far robots re pose every other frame (their matrices stay valid in between)
    const far = camDist > 42 && state !== FST.Zapped;
    if (far && r.seen && ((this.frameNo + i) & 1)) return true;
    const ddt = far ? dt * 2 : dt;
    r.seen = true;
    const sp = Math.min(7, speed);
    const moving = state === FST.Move || state === FST.Wobble;
    const cadence = pace === 2 ? 2.6 + sp * 1.45 : pace === 1 ? 2.4 + sp * 1.5 : 2.2 + sp * 1.9;
    r.phase += ddt * (moving ? cadence : state === FST.Brake ? cadence * 0.5 : 0);
    const ph = r.phase;
    const sw = Math.sin(ph), cw = Math.cos(ph);
    // target joints
    const T = TMPJ;
    T.fill(0);
    // [lean, legA, legB, kneeA, kneeB, armA, armB, elbowA, elbowB, spreadL, spreadR, headTilt, roll, crouch]
    switch (state) {
      case FST.Move: {
        const k = Math.min(1, sp / 5.2);
        if (pace === 0) { T[0] = 0.04; T[1] = sw * 0.38; T[2] = -T[1]; T[3] = Math.max(0, -cw) * 0.5 + 0.05; T[4] = Math.max(0, cw) * 0.5 + 0.05; T[5] = -sw * 0.35; T[6] = -T[5]; T[7] = T[8] = -0.3; }
        else {
          T[0] = 0.1 + 0.32 * k; T[1] = sw * (0.55 + 0.45 * k); T[2] = -T[1];
          T[3] = Math.max(0, -cw) * (1.0 + 0.7 * k) + 0.1; T[4] = Math.max(0, cw) * (1.0 + 0.7 * k) + 0.1;
          T[5] = -sw * (0.6 + 0.6 * k); T[6] = -T[5]; T[7] = T[8] = -1.0 - 0.45 * k; T[13] = 0.02 * k;
        }
        break;
      }
      case FST.Brake: {
        // skid: weight back, front leg braced, arms thrown forward for balance
        const u = Math.min(1, r.stateT / 0.25);
        T[0] = -0.28 * u; T[1] = 0.65; T[2] = -0.35; T[3] = 0.15; T[4] = 0.9; T[5] = 1.1 * u; T[6] = 0.8 * u; T[7] = T[8] = -0.5; T[9] = T[10] = 0.35; T[11] = -0.2; T[13] = 0.12;
        break;
      }
      case FST.Frozen: {
        const P = POSES[poseSeed % POSES.length];
        for (let k = 0; k < NJ; k++) T[k] = P[k];
        // the first instant after stopping: a tiny tremble as the servos lock
        const tr = Math.max(0, 0.35 - r.stateT) * 0.12;
        if (tr > 0) { T[0] += Math.sin(t * 50 + i) * tr; T[12] += Math.cos(t * 43 + i) * tr; }
        break;
      }
      case FST.Wobble: {
        T[0] = 0.25 + Math.sin(t * 13 + i) * 0.2; T[12] = Math.sin(t * 9 + i) * 0.4; T[1] = Math.sin(t * 11) * 0.5; T[2] = -T[1]; T[3] = 0.5; T[4] = 0.6;
        T[5] = Math.sin(t * 14) * 1.5; T[6] = Math.cos(t * 12) * 1.5; T[9] = T[10] = 1.0; T[7] = T[8] = -0.3; T[11] = 0.3;
        break;
      }
      case FST.Zapped: {
        const j = Math.sin(t * 61 + i * 3);
        T[0] = -0.15 + j * 0.08; T[12] = Math.sin(t * 47) * 0.14; T[5] = -0.4 + j * 0.3; T[6] = -0.4 - j * 0.3; T[9] = T[10] = 1.2; T[1] = 0.1; T[2] = -0.1; T[3] = T[4] = 0.25; T[11] = -0.45;
        break;
      }
      case FST.Crossed: {
        const c = Math.max(0, Math.sin(t * 5.5 + i));
        T[5] = -2.8 + c * 0.35; T[6] = -2.6 - c * 0.3; T[9] = T[10] = 0.4; T[7] = T[8] = -0.3; T[3] = T[4] = c * 0.5; T[11] = -0.2;
        break;
      }
      default: {
        // ready stance on the line: a slight crouch, weight forward, arms cocked
        T[0] = 0.16; T[1] = 0.35; T[2] = -0.3; T[3] = 0.55; T[4] = 0.4; T[5] = 0.5; T[6] = -0.4; T[7] = T[8] = -1.2; T[13] = 0.07 + Math.sin(t * 2 + i) * 0.01;
      }
    }
    // blend: gaits follow quickly, the freeze snaps (robots lock their servos), the zap is instant
    const rate = state === FST.Frozen ? 22 : state === FST.Zapped ? 40 : state === FST.Move ? 30 : 12;
    const kb = Math.min(1, ddt * rate);
    for (let k = 0; k < NJ; k++) r.j[k] += (T[k] - r.j[k]) * kb;
    const J = r.j;
    const bob = state === FST.Move ? Math.abs(sw) * (pace === 2 ? 0.08 : pace === 1 ? 0.06 : 0.025) : state === FST.Crossed ? Math.max(0, Math.sin(t * 5.5 + i)) * 0.22 : 0;
    r.bob += (bob - r.bob) * Math.min(1, ddt * 16);
    // rig (model faces +X; forward lean = rotation.z negative)
    r.root.position.set(x, y + r.bob - J[13], z);
    r.root.rotation.set(0, -yaw, 0);
    r.hips.rotation.set(J[12] * 0.5, 0, -J[0]);
    r.torso.rotation.set(J[12] * 0.4, state === FST.Move ? Math.sin(ph) * (pace === 2 ? 0.16 : 0.1) : 0, 0);
    r.head.rotation.set(0, 0, J[11] + J[0] * 0.5);
    r.armL.rotation.set(-J[9], 0, J[5]);
    r.armR.rotation.set(J[10], 0, J[6]);
    r.foreL.rotation.set(0, 0, -J[7]);
    r.foreR.rotation.set(0, 0, -J[8]);
    r.legL.rotation.set(0, 0, J[1] + J[0] * 0.6);
    r.legR.rotation.set(0, 0, J[2] + J[0] * 0.6);
    r.shinL.rotation.set(0, 0, -J[3]);
    r.shinR.rotation.set(0, 0, -J[4]);
    const zs = BODY_SCALE * (state === FST.Zapped ? 1 + Math.sin(zapAge * 30) * 0.03 : 1);
    r.root.scale.setScalar(zs);
    r.root.updateMatrixWorld(true);
    M.torso.setMatrixAt(i, r.torso.matrixWorld);
    M.chest.setMatrixAt(i, r.torso.matrixWorld);
    M.fin.setMatrixAt(i, r.torso.matrixWorld);
    M.pelvis.setMatrixAt(i, r.hips.matrixWorld);
    M.head.setMatrixAt(i, r.head.matrixWorld);
    M.visor.setMatrixAt(i, r.head.matrixWorld);
    M.shoulder.setMatrixAt(i * 2, r.armL.matrixWorld); M.shoulder.setMatrixAt(i * 2 + 1, r.armR.matrixWorld);
    M.arm.setMatrixAt(i * 2, r.armL.matrixWorld); M.arm.setMatrixAt(i * 2 + 1, r.armR.matrixWorld);
    M.fore.setMatrixAt(i * 2, r.foreL.matrixWorld); M.fore.setMatrixAt(i * 2 + 1, r.foreR.matrixWorld);
    M.leg.setMatrixAt(i * 2, r.legL.matrixWorld); M.leg.setMatrixAt(i * 2 + 1, r.legR.matrixWorld);
    M.shin.setMatrixAt(i * 2, r.shinL.matrixWorld); M.shin.setMatrixAt(i * 2 + 1, r.shinR.matrixWorld);
    M.foot.setMatrixAt(i * 2, TMPF.multiplyMatrices(r.shinL.matrixWorld, FOOT_OFF)); M.foot.setMatrixAt(i * 2 + 1, TMPF.multiplyMatrices(r.shinR.matrixWorld, FOOT_OFF));
    // chest status light: green moving, amber braking, white frozen, cyan on a safe pad, red flash when zapped
    const lc = this.lightCol[i];
    const want = state === FST.Zapped ? (Math.sin(t * 40) > 0 ? C_RED : C_WHITE) : flags & FLAG.Pad ? C_CYAN : state === FST.Frozen ? C_WHITE : state === FST.Brake ? C_AMBER : state === FST.Crossed ? C_GOLD : C_GREEN;
    if (!lc.equals(want)) { lc.copy(want); M.chest.setColorAt(i, TMPC.copy(want).multiplyScalar(2.2)); M.chest.instanceColor!.needsUpdate = true; }
    // aura: the zap field and the safe pad shield
    if (state === FST.Zapped) {
      TMP.compose(V.set(x, y + 1.1 * AK, z), Q.identity(), S.setScalar((1.05 + Math.sin(t * 25) * 0.08 + zapAge * 0.25) * AK));
      M.aura.setMatrixAt(i, TMP);
      M.aura.setColorAt(i, TMPC.set(Math.sin(t * 31 + i) > 0 ? '#7fe8ff' : '#ffffff'));
      M.aura.instanceColor!.needsUpdate = true;
    } else if (flags & FLAG.PadUsed) {
      TMP.compose(V.set(x, 1.1 * AK, z), Q.identity(), S.setScalar((1.3 + Math.sin(t * 9) * 0.05) * AK));
      M.aura.setMatrixAt(i, TMP);
      M.aura.setColorAt(i, TMPC.set('#3df5c8'));
      M.aura.instanceColor!.needsUpdate = true;
    } else M.aura.setMatrixAt(i, ZERO);
    if (y < 1.5) { const s = 1.3 * AK * Math.max(0.3, 1 - Math.max(0, y) * 0.4); TMP.compose(V.set(x, 0.02, z), Q.identity(), S.set(s, 1, s)); M.shadow.setMatrixAt(i, TMP); }
    else M.shadow.setMatrixAt(i, ZERO);
    return true;
  }

  commit() { this.frameNo++; for (const m of Object.values(this.meshes)) m.instanceMatrix.needsUpdate = true; }

  dispose() {
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    for (const m of Object.values(this.meshes)) m.dispose();
  }
}
const TMPF = new THREE.Matrix4(), TMP = new THREE.Matrix4(), V = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), TMPC = new THREE.Color();
const TMPJ = new Array(NJ).fill(0);
const FOOT_OFF = new THREE.Matrix4().makeTranslation(0, -0.36, 0);
const C_GREEN = new THREE.Color('#3df58a'), C_AMBER = new THREE.Color('#ffb020'), C_WHITE = new THREE.Color('#e8f4ff'), C_CYAN = new THREE.Color('#3df5c8'), C_RED = new THREE.Color('#ff3b4a'), C_GOLD = new THREE.Color('#ffd25a');
