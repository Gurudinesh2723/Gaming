/**
 * Chaos Run robot runners, fully instanced: every body part is one InstancedMesh shared by all runners (about a dozen
 * draw calls for 16 robots). A tiny per runner Object3D rig (never added to the scene) computes the procedural
 * run / jump / dash / stumble / fall / celebrate poses; its world matrices are copied into the instances.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { CST, FLAG } from './frames';

interface Rig {
  root: THREE.Object3D; hips: THREE.Object3D; torso: THREE.Object3D; head: THREE.Object3D; visor: THREE.Object3D; pack: THREE.Object3D;
  armL: THREE.Object3D; armR: THREE.Object3D; foreL: THREE.Object3D; foreR: THREE.Object3D;
  legL: THREE.Object3D; legR: THREE.Object3D; shinL: THREE.Object3D; shinR: THREE.Object3D;
  phase: number; spin: number; spinAx: number; lastState: number; flash: number; seen: boolean; lean: number; bob: number;
}

const HIP_Y = 0.78;
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

function node(parent: THREE.Object3D | null, x = 0, y = 0, z = 0) {
  const o = new THREE.Object3D();
  o.position.set(x, y, z);
  o.matrixAutoUpdate = true;
  parent?.add(o);
  return o;
}

export class RunnerKit {
  readonly group = new THREE.Group();
  private meshes: Record<string, THREE.InstancedMesh> = {};
  private rigs: Rig[] = [];
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];
  readonly n: number;
  constructor(n: number, colors: string[], secondary: string[]) {
    this.n = n;
    const g = (geo: THREE.BufferGeometry) => { this.geos.push(geo); return geo; };
    const body = new THREE.MeshStandardMaterial({ roughness: 0.32, metalness: 0.55, envMapIntensity: 0.9 });
    const trim = new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.7, envMapIntensity: 0.8 });
    const glow = new THREE.MeshBasicMaterial({ toneMapped: false });
    const shield = new THREE.MeshBasicMaterial({ color: '#7fe8ff', transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const shadow = new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.38, depthWrite: false });
    this.mats.push(body, trim, glow, shield, shadow);
    const limb = (r: number, len: number) => { const c = new THREE.CapsuleGeometry(r, len, 4, 8); c.translate(0, -len / 2 - r * 0.6, 0); return g(c); };
    const torsoGeo = g(new RoundedBoxGeometry(0.34, 0.5, 0.46, 3, 0.09)); torsoGeo.translate(0, 0.27, 0);
    const pelvisGeo = g(new RoundedBoxGeometry(0.26, 0.16, 0.34, 2, 0.05));
    const headGeo = g(new RoundedBoxGeometry(0.3, 0.27, 0.3, 3, 0.08)); headGeo.translate(0, 0.14, 0);
    const visorGeo = g(new RoundedBoxGeometry(0.06, 0.08, 0.24, 2, 0.025)); visorGeo.translate(0.15, 0.15, 0);
    const packGeo = g(new RoundedBoxGeometry(0.12, 0.3, 0.3, 2, 0.04)); packGeo.translate(-0.2, 0.3, 0);
    const finGeo = g(new THREE.BoxGeometry(0.16, 0.04, 0.02)); finGeo.translate(-0.06, 0.29, 0);
    const mk = (key: string, geo: THREE.BufferGeometry, mat: THREE.Material, count: number) => {
      const m = new THREE.InstancedMesh(geo, mat, count);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      this.meshes[key] = m;
      this.group.add(m);
      return m;
    };
    mk('torso', torsoGeo, body, n);
    mk('pelvis', pelvisGeo, trim, n);
    mk('head', headGeo, trim, n);
    mk('visor', visorGeo, glow, n);
    mk('pack', packGeo, body, n);
    mk('fin', finGeo, glow, n);
    mk('arm', limb(0.055, 0.2), trim, n * 2);
    mk('fore', limb(0.05, 0.2), body, n * 2);
    mk('leg', limb(0.07, 0.24), body, n * 2);
    mk('shin', limb(0.06, 0.26), trim, n * 2);
    mk('shield', g(new THREE.SphereGeometry(0.95, 20, 14)), shield, n).renderOrder = 8;
    const sh = g(new THREE.CircleGeometry(0.42, 20)); sh.rotateX(-Math.PI / 2);
    mk('shadow', sh, shadow, n).renderOrder = 2;
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const p = colors[i], s = secondary[i];
      this.meshes.torso.setColorAt(i, c.set(p));
      this.meshes.pack.setColorAt(i, c.set(p));
      this.meshes.pelvis.setColorAt(i, c.set(s).lerp(new THREE.Color('#1a1e26'), 0.3));
      this.meshes.head.setColorAt(i, c.set('#1d222c'));
      this.meshes.visor.setColorAt(i, c.set(p).multiplyScalar(2.2));
      this.meshes.fin.setColorAt(i, c.set(p).multiplyScalar(1.8));
      for (let k = 0; k < 2; k++) {
        this.meshes.arm.setColorAt(i * 2 + k, c.set(s).lerp(new THREE.Color('#c9ced8'), 0.35));
        this.meshes.fore.setColorAt(i * 2 + k, c.set(p));
        this.meshes.leg.setColorAt(i * 2 + k, c.set(p));
        this.meshes.shin.setColorAt(i * 2 + k, c.set(s).lerp(new THREE.Color('#c9ced8'), 0.35));
      }
      // rig
      const root = node(null);
      const hips = node(root, 0, HIP_Y, 0);
      const torso = node(hips, 0, 0.05, 0);
      const head = node(torso, 0.02, 0.56, 0);
      const visor = node(head);
      const pack = node(torso);
      const armL = node(torso, 0, 0.47, 0.29), armR = node(torso, 0, 0.47, -0.29);
      const foreL = node(armL, 0, -0.3, 0), foreR = node(armR, 0, -0.3, 0);
      const legL = node(hips, 0, -0.04, 0.11), legR = node(hips, 0, -0.04, -0.11);
      const shinL = node(legL, 0, -0.38, 0), shinR = node(legR, 0, -0.38, 0);
      this.rigs.push({ root, hips, torso, head, visor, pack, armL, armR, foreL, foreR, legL, legR, shinL, shinR, phase: i * 0.7, spin: 0, spinAx: 0, lastState: -1, flash: 0, seen: false, lean: 0, bob: 0 });
    }
    for (const m of Object.values(this.meshes)) if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }

  /** world position of a runner's head (for tags / cameras), written into out */
  headOf(i: number, out: THREE.Vector3) { return out.setFromMatrixPosition(this.rigs[i].head.matrixWorld); }

  /**
   * Pose runner i. x/y/z world position, yaw (sim yaw), state, speed, flags; time and dt drive the procedural motion.
   * Returns false when the runner is hidden.
   */
  pose(i: number, x: number, y: number, z: number, yaw: number, state: number, speed: number, flags: number, t: number, dt: number, visible: boolean): boolean {
    const r = this.rigs[i];
    const M = this.meshes;
    const hide = !visible || state === CST.Spectate || state === CST.Out || state === CST.Respawn || (flags & FLAG.Respawn) > 0 || y < -14;
    if (hide) {
      for (const k of ['torso', 'pelvis', 'head', 'visor', 'pack', 'fin', 'shield', 'shadow']) M[k].setMatrixAt(i, ZERO);
      for (const k of ['arm', 'fore', 'leg', 'shin']) { M[k].setMatrixAt(i * 2, ZERO); M[k].setMatrixAt(i * 2 + 1, ZERO); }
      r.seen = false;
      r.lastState = state;
      return false;
    }
    if (!r.seen || r.lastState === CST.Respawn) r.flash = 0.6;
    r.seen = true;
    if (state !== r.lastState) {
      if (state === CST.Fall) { r.spin = 0; r.spinAx = (i % 2 ? 1 : -1); }
      r.lastState = state;
    }
    r.flash = Math.max(0, r.flash - dt);
    // gait
    const run = state === CST.Run || state === CST.Dash;
    const sp = Math.min(9, speed);
    r.phase += dt * (run ? 2.2 + sp * 1.55 : state === CST.Wait || state === CST.Idle ? 1.2 : 3);
    const ph = r.phase;
    const sw = Math.sin(ph), cw = Math.cos(ph);
    let lean = 0, bob = 0, armA = 0, armB = 0, legA = 0, legB = 0, kneeA = 0, kneeB = 0, elbow = -0.4, roll = 0, headTilt = 0, armSpreadL = 0, armSpreadR = 0;
    switch (state) {
      case CST.Run: {
        const k = Math.min(1, sp / 5.5);
        lean = 0.12 + 0.2 * k; bob = Math.abs(sw) * 0.06 * k;
        legA = sw * (0.55 + 0.35 * k); legB = -legA;
        kneeA = Math.max(0, -cw) * (0.9 + 0.5 * k) + 0.1; kneeB = Math.max(0, cw) * (0.9 + 0.5 * k) + 0.1;
        armA = -sw * (0.5 + 0.4 * k); armB = -armA; elbow = -0.9 - 0.3 * k;
        break;
      }
      case CST.Dash: lean = 0.62; legA = 0.9; legB = -0.7; kneeA = 0.4; kneeB = 1.3; armA = 1.3; armB = 1.3; elbow = -0.2; bob = 0.02; break;
      case CST.Jump: lean = 0.15; legA = 0.7; legB = 0.25; kneeA = 1.3; kneeB = 1.0; armA = -1.9; armB = -1.6; elbow = -0.4; armSpreadL = 0.25; armSpreadR = 0.25; break;
      case CST.Stumble: {
        lean = 0.3 + Math.sin(t * 13 + i) * 0.15; roll = Math.sin(t * 9 + i) * 0.35; legA = Math.sin(t * 11) * 0.5; legB = -legA; kneeA = 0.5; kneeB = 0.6;
        armA = Math.sin(t * 14) * 1.4; armB = Math.cos(t * 12) * 1.4; armSpreadL = 0.9; armSpreadR = 0.9; elbow = -0.3; headTilt = 0.3;
        break;
      }
      case CST.Zapped: {
        const j = Math.sin(t * 61 + i * 3);
        lean = -0.2 + j * 0.06; roll = Math.sin(t * 47) * 0.12; armA = -0.5 + j * 0.3; armB = -0.5 - j * 0.3; armSpreadL = 0.8; armSpreadR = 0.8; legA = 0.1; legB = -0.1; kneeA = 0.3; kneeB = 0.3; headTilt = -0.3;
        break;
      }
      case CST.Fall: {
        r.spin += dt * 5.5;
        lean = r.spin; roll = r.spin * 0.6 * r.spinAx; armA = -2.6 + Math.sin(t * 15) * 0.5; armB = -2.4 + Math.cos(t * 13) * 0.5; armSpreadL = 1; armSpreadR = 1;
        legA = Math.sin(t * 12) * 0.8; legB = -legA; kneeA = 0.8; kneeB = 0.6; elbow = -0.2;
        break;
      }
      case CST.Qualified: {
        const c = Math.max(0, Math.sin(t * 5.5 + i));
        armA = -2.7 + c * 0.4; armB = -2.5 - c * 0.3; armSpreadL = 0.35; armSpreadR = 0.35; elbow = -0.3; bob = c * 0.18; legA = 0.1; legB = -0.1; kneeA = c * 0.5; kneeB = c * 0.5;
        break;
      }
      case CST.Wait: lean = 0.05; legA = 0.25; legB = -0.2; kneeA = 0.35; kneeB = 0.3; armA = 0.3; armB = -0.25; elbow = -1.1; bob = Math.sin(t * 2 + i) * 0.01; headTilt = Math.sin(t * 0.9 + i) * 0.15; break;
      default: lean = 0.02; legA = 0.05; legB = -0.05; kneeA = 0.1; kneeB = 0.1; armA = 0.1 * Math.sin(t * 1.3 + i); armB = -armA; elbow = -0.35; bob = Math.sin(t * 2.1 + i) * 0.012;
    }
    r.lean += (lean - r.lean) * Math.min(1, dt * (state === CST.Fall ? 30 : 10));
    r.bob += (bob - r.bob) * Math.min(1, dt * 14);
    // rig transforms (model faces +X; forward lean = rotation.z negative)
    r.root.position.set(x, y + r.bob, z);
    r.root.rotation.set(0, -yaw, 0);
    r.hips.rotation.set(state === CST.Fall ? roll : roll * 0.4, 0, -r.lean);
    r.torso.rotation.set(roll * 0.4, Math.sin(ph) * (run ? 0.12 : 0), -(state === CST.Run ? 0.05 : 0));
    r.head.rotation.set(0, 0, headTilt + r.lean * 0.45);
    r.armL.rotation.set(-armSpreadL, 0, armA);
    r.armR.rotation.set(armSpreadR, 0, armB);
    r.foreL.rotation.set(0, 0, -elbow);
    r.foreR.rotation.set(0, 0, -elbow);
    r.legL.rotation.set(0, 0, legA + r.lean * 0.6);
    r.legR.rotation.set(0, 0, legB + r.lean * 0.6);
    r.shinL.rotation.set(0, 0, -kneeA);
    r.shinR.rotation.set(0, 0, -kneeB);
    const fl = r.flash > 0 ? 1 + Math.sin(r.flash * 40) * 0.08 : 1;
    r.root.scale.setScalar(fl);
    r.root.updateMatrixWorld(true);
    M.torso.setMatrixAt(i, r.torso.matrixWorld);
    M.pack.setMatrixAt(i, r.torso.matrixWorld);
    M.fin.setMatrixAt(i, r.torso.matrixWorld);
    M.pelvis.setMatrixAt(i, r.hips.matrixWorld);
    M.head.setMatrixAt(i, r.head.matrixWorld);
    M.visor.setMatrixAt(i, r.head.matrixWorld);
    M.arm.setMatrixAt(i * 2, r.armL.matrixWorld); M.arm.setMatrixAt(i * 2 + 1, r.armR.matrixWorld);
    M.fore.setMatrixAt(i * 2, r.foreL.matrixWorld); M.fore.setMatrixAt(i * 2 + 1, r.foreR.matrixWorld);
    M.leg.setMatrixAt(i * 2, r.legL.matrixWorld); M.leg.setMatrixAt(i * 2 + 1, r.legR.matrixWorld);
    M.shin.setMatrixAt(i * 2, r.shinL.matrixWorld); M.shin.setMatrixAt(i * 2 + 1, r.shinR.matrixWorld);
    const tmp = TMP;
    if (flags & FLAG.Shield) { tmp.compose(V.set(x, y + 0.85, z), Q.identity(), S.setScalar(1 + Math.sin(t * 9) * 0.04)); M.shield.setMatrixAt(i, tmp); }
    else M.shield.setMatrixAt(i, ZERO);
    if (y > -0.6 && state !== CST.Fall) { const s = Math.max(0.35, 1 - Math.max(0, y) * 0.35); tmp.compose(V.set(x, Math.min(y, 0) + 0.025, z), Q.identity(), S.set(s, 1, s)); M.shadow.setMatrixAt(i, tmp); }
    else M.shadow.setMatrixAt(i, ZERO);
    return true;
  }

  commit() { for (const m of Object.values(this.meshes)) m.instanceMatrix.needsUpdate = true; }

  dispose() {
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    for (const m of Object.values(this.meshes)) m.dispose();
  }
}
const TMP = new THREE.Matrix4(), V = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3();
