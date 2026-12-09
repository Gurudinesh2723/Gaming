/**
 * Escape Protocol robot operatives, fully instanced (one InstancedMesh per body part for all agents). Sleek infiltration
 * frames: no weapons, a glowing wrist scanner, a helmet light strip. Procedural poses: ready, run, hack (scanner arm out,
 * pulsing), stunned (laser jitter), lockout (hands to head), extracted (victory), plus a subtle hologram shimmer since
 * every operative races its own copy of the facility.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { EST } from './frames';

interface Rig {
  root: THREE.Object3D; hips: THREE.Object3D; torso: THREE.Object3D; head: THREE.Object3D;
  armL: THREE.Object3D; armR: THREE.Object3D; foreL: THREE.Object3D; foreR: THREE.Object3D;
  legL: THREE.Object3D; legR: THREE.Object3D; shinL: THREE.Object3D; shinR: THREE.Object3D;
  phase: number; lastState: number; stateT: number; lean: number; bob: number;
}
const HIP_Y = 0.78;
export const OP_SCALE = 1.25;
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const TMP = new THREE.Matrix4(), V = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3();
function node(parent: THREE.Object3D | null, x = 0, y = 0, z = 0) { const o = new THREE.Object3D(); o.position.set(x, y, z); parent?.add(o); return o; }

export class AgentKit {
  readonly group = new THREE.Group();
  private meshes: Record<string, THREE.InstancedMesh> = {};
  private rigs: Rig[] = [];
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];
  constructor(readonly n: number, colors: string[], secondary: string[]) {
    const g = (geo: THREE.BufferGeometry) => { this.geos.push(geo); return geo; };
    const body = new THREE.MeshStandardMaterial({ roughness: 0.3, metalness: 0.7, envMapIntensity: 1.1 });
    const dark = new THREE.MeshStandardMaterial({ color: '#10141c', roughness: 0.45, metalness: 0.8 });
    const glow = new THREE.MeshBasicMaterial({ toneMapped: false });
    const shadow = new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.45, depthWrite: false });
    const ring = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.55, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending });
    this.mats.push(body, dark, glow, shadow, ring);
    const limb = (r: number, len: number) => { const c = new THREE.CapsuleGeometry(r, len, 4, 8); c.translate(0, -len / 2 - r * 0.6, 0); return g(c); };
    const torsoGeo = g(new RoundedBoxGeometry(0.34, 0.5, 0.44, 3, 0.12)); torsoGeo.translate(0, 0.27, 0);
    const spineGeo = g(new RoundedBoxGeometry(0.06, 0.4, 0.1, 2, 0.02)); spineGeo.translate(-0.18, 0.3, 0);
    const pelvisGeo = g(new RoundedBoxGeometry(0.26, 0.15, 0.34, 2, 0.05));
    const headGeo = g(new THREE.SphereGeometry(0.17, 18, 14)); headGeo.scale(1, 0.95, 0.9); headGeo.translate(0, 0.15, 0);
    const visorGeo = g(new RoundedBoxGeometry(0.06, 0.06, 0.26, 2, 0.025)); visorGeo.translate(0.14, 0.17, 0);
    const scanGeo = g(new RoundedBoxGeometry(0.12, 0.09, 0.12, 2, 0.03)); scanGeo.translate(0, -0.22, 0);
    const mk = (key: string, geo: THREE.BufferGeometry, mat: THREE.Material, count: number) => {
      const m = new THREE.InstancedMesh(geo, mat, count);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false;
      this.meshes[key] = m; this.group.add(m); return m;
    };
    mk('torso', torsoGeo, body, n); mk('spine', spineGeo, glow, n); mk('pelvis', pelvisGeo, dark, n);
    mk('head', headGeo, dark, n); mk('visor', visorGeo, glow, n);
    mk('arm', limb(0.055, 0.2), dark, n * 2); mk('fore', limb(0.05, 0.2), body, n * 2);
    mk('leg', limb(0.07, 0.25), body, n * 2); mk('shin', limb(0.06, 0.27), dark, n * 2);
    mk('scan', scanGeo, glow, n);
    const sh = g(new THREE.CircleGeometry(0.42, 20)); sh.rotateX(-Math.PI / 2); mk('shadow', sh, shadow, n).renderOrder = 2;
    const rg = g(new THREE.RingGeometry(0.42, 0.52, 32)); rg.rotateX(-Math.PI / 2); mk('ring', rg, ring, n).renderOrder = 3;
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const p = colors[i], s = secondary[i];
      this.meshes.torso.setColorAt(i, c.set(p));
      this.meshes.spine.setColorAt(i, c.set(p).multiplyScalar(2.2));
      this.meshes.visor.setColorAt(i, c.set(p).lerp(new THREE.Color('#ffffff'), 0.3).multiplyScalar(2.4));
      this.meshes.scan.setColorAt(i, c.set('#19e39a').multiplyScalar(2.2));
      this.meshes.ring.setColorAt(i, c.set(p).multiplyScalar(1.5));
      for (let k = 0; k < 2; k++) { this.meshes.fore.setColorAt(i * 2 + k, c.set(p)); this.meshes.leg.setColorAt(i * 2 + k, c.set(s).lerp(new THREE.Color(p), 0.45)); }
      const root = node(null), hips = node(root, 0, HIP_Y, 0), torso = node(hips, 0, 0.05, 0), head = node(torso, 0.02, 0.58, 0);
      const armL = node(torso, 0, 0.47, 0.28), armR = node(torso, 0, 0.47, -0.28);
      const foreL = node(armL, 0, -0.3, 0), foreR = node(armR, 0, -0.3, 0);
      const legL = node(hips, 0, -0.04, 0.11), legR = node(hips, 0, -0.04, -0.11);
      const shinL = node(legL, 0, -0.39, 0), shinR = node(legR, 0, -0.39, 0);
      this.rigs.push({ root, hips, torso, head, armL, armR, foreL, foreR, legL, legR, shinL, shinR, phase: i * 0.9, lastState: -1, stateT: 0, lean: 0, bob: 0 });
    }
    for (const m of Object.values(this.meshes)) if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }

  headOf(i: number, out: THREE.Vector3) { return out.setFromMatrixPosition(this.rigs[i].head.matrixWorld); }

  private hide(i: number) {
    const M = this.meshes;
    for (const k of ['torso', 'spine', 'pelvis', 'head', 'visor', 'scan', 'shadow', 'ring']) M[k].setMatrixAt(i, ZERO);
    for (const k of ['arm', 'fore', 'leg', 'shin']) { M[k].setMatrixAt(i * 2, ZERO); M[k].setMatrixAt(i * 2 + 1, ZERO); }
  }

  pose(i: number, x: number, z: number, yaw: number, state: number, moving: boolean, t: number, dt: number, visible: boolean, highlight: boolean): boolean {
    const r = this.rigs[i], M = this.meshes;
    if (!visible || state === EST.Out) { this.hide(i); r.lastState = state; return false; }
    if (state !== r.lastState) { r.stateT = 0; r.lastState = state; }
    r.stateT += dt;
    const run = state === EST.Run || (moving && state === EST.Idle);
    r.phase += dt * (run ? 11 : 1.3);
    const sw = Math.sin(r.phase), cw = Math.cos(r.phase);
    let lean = 0.03, bob = 0, armL = 0.15, armR = 0.15, elbowL = -0.4, elbowR = -0.4, legA = 0.04, legB = -0.04, kneeA = 0.12, kneeB = 0.12, roll = 0, headTilt = 0, spreadL = 0, spreadR = 0;
    switch (state) {
      case EST.Run: lean = 0.22; bob = Math.abs(sw) * 0.06; legA = sw * 0.85; legB = -legA; kneeA = Math.max(0, -cw) * 1.3 + 0.12; kneeB = Math.max(0, cw) * 1.3 + 0.12; armL = -sw * 0.9; armR = sw * 0.9; elbowL = -1.2; elbowR = -1.2; break;
      case EST.Hack: { const p = Math.sin(t * 9 + i) * 0.05; armL = 1.35 + p; elbowL = -0.25; spreadL = -0.25; armR = 0.9; elbowR = -1.6; spreadR = 0.35; lean = 0.12; headTilt = 0.25; legA = 0.2; legB = -0.15; kneeA = 0.3; kneeB = 0.25; break; }
      case EST.Stunned: { const j = Math.sin(t * 55 + i * 3); lean = -0.18 + j * 0.06; roll = Math.sin(t * 41) * 0.14; armL = -0.4 + j * 0.3; armR = -0.4 - j * 0.3; spreadL = 0.9; spreadR = 0.9; kneeA = 0.35; kneeB = 0.35; headTilt = -0.3; break; }
      case EST.Lockout: armL = -2.6; armR = -2.6; elbowL = -2.2; elbowR = -2.2; spreadL = 0.5; spreadR = 0.5; headTilt = 0.45; lean = 0.18; bob = Math.sin(t * 2) * 0.02; break;
      case EST.Escaped: { const c = Math.max(0, Math.sin(t * 5 + i)); armL = -2.75 + c * 0.3; armR = -2.6 - c * 0.3; spreadL = 0.25; spreadR = 0.25; elbowL = -0.3; elbowR = -0.3; bob = c * 0.15; kneeA = c * 0.4; kneeB = c * 0.4; break; }
      default: bob = Math.sin(t * 2 + i) * 0.012; armL = 0.12 * Math.sin(t * 1.3 + i); armR = -armL; headTilt = Math.sin(t * 0.8 + i) * 0.1;
    }
    r.lean += (lean - r.lean) * Math.min(1, dt * 10);
    r.bob += (bob - r.bob) * Math.min(1, dt * 14);
    r.root.position.set(x, r.bob * OP_SCALE, z);
    r.root.rotation.set(0, -yaw, 0);
    r.root.scale.setScalar(OP_SCALE);
    r.hips.rotation.set(roll * 0.5, 0, -r.lean);
    r.torso.rotation.set(roll * 0.4, run ? sw * 0.12 : 0, 0);
    r.head.rotation.set(0, 0, headTilt + r.lean * 0.4);
    r.armL.rotation.set(spreadL, 0, armL); r.armR.rotation.set(spreadR, 0, armR);
    r.foreL.rotation.set(0, 0, -elbowL); r.foreR.rotation.set(0, 0, -elbowR);
    r.legL.rotation.set(0, 0, legA + r.lean * 0.6); r.legR.rotation.set(0, 0, legB + r.lean * 0.6);
    r.shinL.rotation.set(0, 0, -kneeA); r.shinR.rotation.set(0, 0, -kneeB);
    r.root.updateMatrixWorld(true);
    M.torso.setMatrixAt(i, r.torso.matrixWorld); M.spine.setMatrixAt(i, r.torso.matrixWorld);
    M.pelvis.setMatrixAt(i, r.hips.matrixWorld);
    M.head.setMatrixAt(i, r.head.matrixWorld); M.visor.setMatrixAt(i, r.head.matrixWorld);
    M.arm.setMatrixAt(i * 2, r.armL.matrixWorld); M.arm.setMatrixAt(i * 2 + 1, r.armR.matrixWorld);
    M.fore.setMatrixAt(i * 2, r.foreL.matrixWorld); M.fore.setMatrixAt(i * 2 + 1, r.foreR.matrixWorld);
    M.leg.setMatrixAt(i * 2, r.legL.matrixWorld); M.leg.setMatrixAt(i * 2 + 1, r.legR.matrixWorld);
    M.shin.setMatrixAt(i * 2, r.shinL.matrixWorld); M.shin.setMatrixAt(i * 2 + 1, r.shinR.matrixWorld);
    // wrist scanner on the left forearm: pulses while hacking
    const pulse = state === EST.Hack ? 1.3 + Math.sin(t * 14) * 0.3 : 1;
    TMP.copy(r.foreL.matrixWorld).multiply(new THREE.Matrix4().makeScale(pulse, pulse, pulse)); M.scan.setMatrixAt(i, TMP);
    TMP.compose(V.set(x, 0.03, z), Q.identity(), S.set(OP_SCALE, 1, OP_SCALE)); M.shadow.setMatrixAt(i, TMP);
    if (highlight) { TMP.compose(V.set(x, 0.04, z), Q.identity(), S.setScalar(OP_SCALE * (1 + Math.sin(t * 4) * 0.06))); M.ring.setMatrixAt(i, TMP); } else M.ring.setMatrixAt(i, ZERO);
    return true;
  }
  commit() { for (const m of Object.values(this.meshes)) m.instanceMatrix.needsUpdate = true; }
  dispose() { for (const g of this.geos) g.dispose(); for (const m of this.mats) m.dispose(); for (const m of Object.values(this.meshes)) m.dispose(); }
}
