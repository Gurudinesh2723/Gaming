/**
 * Survival Crown robot soldiers, fully instanced (one InstancedMesh per body part for all agents). A tiny per agent rig
 * (never added to the scene) computes procedural poses: ready stance, run with the blaster at low ready, aim and recoil,
 * dash, flinch, heal, collapse, victory, plus drop pods for the Drop Zone landing. Armor plates follow the armor level.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { SFL, SST } from './frames';

interface Rig {
  root: THREE.Object3D; hips: THREE.Object3D; torso: THREE.Object3D; head: THREE.Object3D;
  armL: THREE.Object3D; armR: THREE.Object3D; foreL: THREE.Object3D; foreR: THREE.Object3D;
  legL: THREE.Object3D; legR: THREE.Object3D; shinL: THREE.Object3D; shinR: THREE.Object3D;
  phase: number; lastState: number; stateT: number; lean: number; bob: number; recoil: number; flash: number; seen: boolean;
}
const HIP_Y = 0.8;
/** robots are drawn 30% larger than the sim radius implies, so a 16 agent arena reads on a phone */
export const SCALE = 1.3;
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const TMP = new THREE.Matrix4(), V = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), E = new THREE.Euler();

function node(parent: THREE.Object3D | null, x = 0, y = 0, z = 0) {
  const o = new THREE.Object3D();
  o.position.set(x, y, z);
  parent?.add(o);
  return o;
}

export class SoldierKit {
  readonly group = new THREE.Group();
  private meshes: Record<string, THREE.InstancedMesh> = {};
  private rigs: Rig[] = [];
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];
  private muzzleWorld: THREE.Vector3[] = [];
  readonly n: number;

  constructor(n: number, colors: string[], secondary: string[]) {
    this.n = n;
    const g = (geo: THREE.BufferGeometry) => { this.geos.push(geo); return geo; };
    const body = new THREE.MeshStandardMaterial({ roughness: 0.36, metalness: 0.6, envMapIntensity: 1 });
    const trim = new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.75, envMapIntensity: 0.9 });
    const dark = new THREE.MeshStandardMaterial({ color: '#15181f', roughness: 0.55, metalness: 0.7 });
    const glow = new THREE.MeshBasicMaterial({ toneMapped: false });
    const shield = new THREE.MeshBasicMaterial({ color: '#4fd8ff', transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const shadow = new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.4, depthWrite: false });
    const pod = new THREE.MeshStandardMaterial({ color: '#c9ced8', roughness: 0.3, metalness: 0.85 });
    const flame = new THREE.MeshBasicMaterial({ color: '#ffb067', transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    this.mats.push(body, trim, dark, glow, shield, shadow, pod, flame);
    const limb = (r: number, len: number) => { const c = new THREE.CapsuleGeometry(r, len, 4, 8); c.translate(0, -len / 2 - r * 0.6, 0); return g(c); };
    const torsoGeo = g(new RoundedBoxGeometry(0.4, 0.52, 0.5, 3, 0.1)); torsoGeo.translate(0, 0.28, 0);
    const chestGeo = g(new RoundedBoxGeometry(0.16, 0.36, 0.44, 2, 0.05)); chestGeo.translate(0.16, 0.32, 0);
    const pelvisGeo = g(new RoundedBoxGeometry(0.3, 0.16, 0.38, 2, 0.05));
    const headGeo = g(new RoundedBoxGeometry(0.32, 0.28, 0.32, 3, 0.09)); headGeo.translate(0, 0.15, 0);
    const visorGeo = g(new RoundedBoxGeometry(0.07, 0.07, 0.27, 2, 0.025)); visorGeo.translate(0.16, 0.16, 0);
    const crestGeo = g(new RoundedBoxGeometry(0.26, 0.06, 0.05, 2, 0.02)); crestGeo.translate(-0.02, 0.32, 0);
    const padGeo = g(new RoundedBoxGeometry(0.2, 0.12, 0.2, 2, 0.04)); padGeo.translate(0, 0.02, 0);
    const packGeo = g(new RoundedBoxGeometry(0.14, 0.34, 0.34, 2, 0.04)); packGeo.translate(-0.24, 0.3, 0);
    // blaster lies along the forearm (-y local), barrel beyond the hand
    const gunGeo = g(new RoundedBoxGeometry(0.09, 0.5, 0.1, 2, 0.025)); gunGeo.translate(0.02, -0.46, 0);
    const gunCoilGeo = g(new THREE.CylinderGeometry(0.035, 0.035, 0.2, 10)); gunCoilGeo.translate(0.02, -0.6, 0);
    const muzzleGeo = g(new THREE.SphereGeometry(0.09, 10, 8)); muzzleGeo.translate(0.02, -0.74, 0);
    const podGeo = g(new THREE.CapsuleGeometry(0.55, 1.3, 6, 14));
    const finGeo = g(new THREE.BoxGeometry(0.06, 0.6, 1.4)); finGeo.translate(0, -0.6, 0);
    const flameGeo = g(new THREE.ConeGeometry(0.42, 2.4, 14, 1, true)); flameGeo.rotateX(Math.PI); flameGeo.translate(0, -2.1, 0);
    const mk = (key: string, geo: THREE.BufferGeometry, mat: THREE.Material, count: number) => {
      const m = new THREE.InstancedMesh(geo, mat, count);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      this.meshes[key] = m;
      this.group.add(m);
      return m;
    };
    mk('torso', torsoGeo, body, n);
    mk('chest', chestGeo, trim, n);
    mk('pelvis', pelvisGeo, dark, n);
    mk('head', headGeo, dark, n);
    mk('visor', visorGeo, glow, n);
    mk('crest', crestGeo, glow, n);
    mk('pack', packGeo, trim, n);
    mk('pad', padGeo, trim, n * 2);
    mk('arm', limb(0.06, 0.2), dark, n * 2);
    mk('fore', limb(0.055, 0.2), body, n * 2);
    mk('leg', limb(0.075, 0.25), body, n * 2);
    mk('shin', limb(0.065, 0.27), dark, n * 2);
    mk('gun', gunGeo, dark, n);
    mk('coil', gunCoilGeo, glow, n);
    mk('muzzle', muzzleGeo, glow, n);
    mk('shield', g(new THREE.SphereGeometry(1, 22, 16)), shield, n).renderOrder = 8;
    const sh = g(new THREE.CircleGeometry(0.48, 20)); sh.rotateX(-Math.PI / 2);
    mk('shadow', sh, shadow, n).renderOrder = 2;
    mk('pod', podGeo, pod, n);
    mk('fin', finGeo, glow, n * 3);
    mk('flame', flameGeo, flame, n).renderOrder = 9;
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const p = colors[i], s = secondary[i];
      this.meshes.torso.setColorAt(i, c.set(p));
      this.meshes.chest.setColorAt(i, c.set(s).lerp(new THREE.Color('#c9ced8'), 0.45));
      this.meshes.pack.setColorAt(i, c.set(s).lerp(new THREE.Color('#2a2e38'), 0.3));
      this.meshes.visor.setColorAt(i, c.set(p).multiplyScalar(2.4));
      this.meshes.crest.setColorAt(i, c.set(p).multiplyScalar(1.8));
      this.meshes.coil.setColorAt(i, c.set(p).multiplyScalar(2.2));
      this.meshes.muzzle.setColorAt(i, c.set(p).lerp(new THREE.Color('#ffffff'), 0.5).multiplyScalar(2.6));
      for (let k = 0; k < 2; k++) {
        this.meshes.pad.setColorAt(i * 2 + k, c.set(p).lerp(new THREE.Color('#e8ecf2'), 0.15));
        this.meshes.fore.setColorAt(i * 2 + k, c.set(p));
        this.meshes.leg.setColorAt(i * 2 + k, c.set(p));
      }
      for (let k = 0; k < 3; k++) this.meshes.fin.setColorAt(i * 3 + k, c.set(p).multiplyScalar(1.6));
      const root = node(null);
      const hips = node(root, 0, HIP_Y, 0);
      const torso = node(hips, 0, 0.05, 0);
      const head = node(torso, 0.02, 0.6, 0);
      const armL = node(torso, 0, 0.5, 0.31), armR = node(torso, 0, 0.5, -0.31);
      const foreL = node(armL, 0, -0.31, 0), foreR = node(armR, 0, -0.31, 0);
      const legL = node(hips, 0, -0.04, 0.12), legR = node(hips, 0, -0.04, -0.12);
      const shinL = node(legL, 0, -0.4, 0), shinR = node(legR, 0, -0.4, 0);
      this.rigs.push({ root, hips, torso, head, armL, armR, foreL, foreR, legL, legR, shinL, shinR, phase: i * 0.7, lastState: -1, stateT: 0, lean: 0, bob: 0, recoil: 0, flash: 0, seen: false });
      this.muzzleWorld.push(new THREE.Vector3());
    }
    for (const m of Object.values(this.meshes)) if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }

  headOf(i: number, out: THREE.Vector3) { return out.setFromMatrixPosition(this.rigs[i].head.matrixWorld); }
  muzzleOf(i: number) { return this.muzzleWorld[i]; }
  /** kick the blaster (called on every shot event) */
  fire(i: number) { const r = this.rigs[i]; if (r) { r.recoil = 1; r.flash = 0.09; } }

  private hide(i: number) {
    const M = this.meshes;
    for (const k of ['torso', 'chest', 'pelvis', 'head', 'visor', 'crest', 'pack', 'gun', 'coil', 'muzzle', 'shield', 'shadow', 'pod', 'flame']) M[k].setMatrixAt(i, ZERO);
    for (const k of ['pad', 'arm', 'fore', 'leg', 'shin']) { M[k].setMatrixAt(i * 2, ZERO); M[k].setMatrixAt(i * 2 + 1, ZERO); }
    for (let k = 0; k < 3; k++) M.fin.setMatrixAt(i * 3 + k, ZERO);
  }

  /** returns false when the agent is not drawn */
  pose(i: number, x: number, y: number, z: number, yaw: number, state: number, speed: number, flags: number, armor: number, t: number, dt: number, visible: boolean): boolean {
    const r = this.rigs[i];
    const M = this.meshes;
    if (!visible || state === SST.Out) { this.hide(i); r.seen = false; r.lastState = state; return false; }
    if (state !== r.lastState) { r.stateT = 0; r.lastState = state; }
    r.stateT += dt;
    r.seen = true;
    // ---- drop pod
    if (state === SST.Drop) {
      this.hide(i);
      const tilt = Math.sin(t * 7 + i) * 0.04;
      TMP.compose(V.set(x, y + 1.3, z), Q.setFromEuler(E.set(tilt, -yaw, tilt * 0.7)), S.set(1, 1, 1));
      M.pod.setMatrixAt(i, TMP);
      M.flame.setMatrixAt(i, TMP.clone().multiply(new THREE.Matrix4().makeScale(1, 0.8 + Math.sin(t * 40 + i) * 0.2, 1)));
      for (let k = 0; k < 3; k++) {
        const a = (k / 3) * Math.PI * 2;
        TMP.compose(V.set(x + Math.cos(a) * 0.5, y + 1.0, z + Math.sin(a) * 0.5), Q.setFromEuler(E.set(0, -a, 0)), S.set(1, 1, 1));
        M.fin.setMatrixAt(i * 3 + k, TMP);
      }
      return true;
    }
    M.pod.setMatrixAt(i, ZERO); M.flame.setMatrixAt(i, ZERO);
    for (let k = 0; k < 3; k++) M.fin.setMatrixAt(i * 3 + k, ZERO);
    // ---- body
    const run = state === SST.Run || state === SST.Dash;
    const sp = Math.min(8, speed);
    r.phase += dt * (run ? 2.4 + sp * 1.5 : 1.3);
    const sw = Math.sin(r.phase), cw = Math.cos(r.phase);
    r.recoil = Math.max(0, r.recoil - dt * 9);
    r.flash = Math.max(0, r.flash - dt);
    let lean = 0.04, bob = 0, armL = 0.9, armR = 1.25, elbowL = -0.9, elbowR = -0.35, legA = 0.05, legB = -0.05, kneeA = 0.15, kneeB = 0.15, roll = 0, headTilt = 0, spreadL = -0.35, spreadR = 0.1, drop = 0;
    const aiming = (flags & SFL.Firing) > 0 || state === SST.Shoot;
    switch (state) {
      case SST.Run: case SST.Dash: {
        const k = Math.min(1, sp / 5);
        lean = state === SST.Dash ? 0.55 : 0.1 + 0.16 * k; bob = Math.abs(sw) * 0.06 * k;
        legA = sw * (0.55 + 0.35 * k); legB = -legA;
        kneeA = Math.max(0, -cw) * (0.9 + 0.5 * k) + 0.12; kneeB = Math.max(0, cw) * (0.9 + 0.5 * k) + 0.12;
        armL = aiming ? 1.2 : -sw * 0.6 + 0.3; elbowL = aiming ? -0.7 : -1.1;
        armR = aiming ? 1.5 : 0.85 + sw * 0.08; elbowR = aiming ? -0.08 : -0.55;
        break;
      }
      case SST.Shoot: armR = 1.52; elbowR = -0.05; armL = 1.25; elbowL = -0.7; spreadL = -0.55; lean = 0.08; legA = 0.25; legB = -0.2; kneeA = 0.3; kneeB = 0.25; break;
      case SST.Hit: lean = -0.25; roll = Math.sin(t * 30 + i) * 0.12; armR = 0.6; armL = -0.4; headTilt = -0.25; break;
      case SST.Heal: { const k = Math.min(1, r.stateT * 4); drop = 0.25 * k; legA = 0.9 * k; legB = -0.3 * k; kneeA = 1.5 * k; kneeB = 1.8 * k; armL = 0.9; elbowL = -1.8; spreadL = -0.6; armR = 0.4; lean = 0.25 * k; headTilt = 0.35; break; }
      case SST.Down: {
        const k = Math.min(1, r.stateT * 2.2);
        lean = 1.45 * k; drop = 0.62 * k; armL = -2.4 * k; armR = -2.2 * k; spreadL = 0.8; spreadR = 0.8; legA = 0.3; legB = -0.2; kneeA = 0.4; kneeB = 0.3; headTilt = 0.4 * k;
        break;
      }
      case SST.Victory: { const c = Math.max(0, Math.sin(t * 5 + i)); armL = -2.75 + c * 0.3; armR = -2.6 - c * 0.3; spreadL = 0.25; spreadR = 0.25; elbowL = -0.3; elbowR = -0.2; bob = c * 0.16; kneeA = c * 0.4; kneeB = c * 0.4; break; }
      case SST.Land: { const k = Math.max(0, 1 - r.stateT * 2); drop = 0.3 * k; kneeA = 1.2 * k + 0.15; kneeB = 1.2 * k + 0.15; legA = 0.6 * k; legB = 0.6 * k; lean = 0.4 * k; break; }
      default: bob = Math.sin(t * 2 + i) * 0.012; armR = aiming ? 1.5 : 1.0; elbowR = aiming ? -0.05 : -0.5; armL = aiming ? 1.2 : 0.7; elbowL = -0.9; headTilt = Math.sin(t * 0.8 + i) * 0.08;
    }
    armR -= r.recoil * 0.25; elbowR -= r.recoil * 0.2;
    r.lean += (lean - r.lean) * Math.min(1, dt * (state === SST.Down ? 8 : 10));
    r.bob += (bob - r.bob) * Math.min(1, dt * 14);
    r.root.position.set(x, y + (r.bob - drop) * SCALE, z);
    r.root.rotation.set(0, -yaw, 0);
    r.root.scale.setScalar(SCALE);
    r.hips.rotation.set(roll * 0.5, 0, -r.lean);
    r.torso.rotation.set(roll * 0.4, run ? sw * 0.1 : 0, 0);
    r.head.rotation.set(0, 0, headTilt + r.lean * (state === SST.Down ? 0.2 : 0.45));
    r.armL.rotation.set(spreadL, 0, armL);
    r.armR.rotation.set(spreadR, 0, armR);
    r.foreL.rotation.set(0, 0, -elbowL);
    r.foreR.rotation.set(0, 0, -elbowR);
    r.legL.rotation.set(0, 0, legA + r.lean * (state === SST.Down ? 0.1 : 0.6));
    r.legR.rotation.set(0, 0, legB + r.lean * (state === SST.Down ? 0.1 : 0.6));
    r.shinL.rotation.set(0, 0, -kneeA);
    r.shinR.rotation.set(0, 0, -kneeB);
    r.root.updateMatrixWorld(true);
    M.torso.setMatrixAt(i, r.torso.matrixWorld);
    M.pack.setMatrixAt(i, r.torso.matrixWorld);
    M.chest.setMatrixAt(i, armor >= 1 ? r.torso.matrixWorld : ZERO);
    M.pelvis.setMatrixAt(i, r.hips.matrixWorld);
    M.head.setMatrixAt(i, r.head.matrixWorld);
    M.visor.setMatrixAt(i, r.head.matrixWorld);
    M.crest.setMatrixAt(i, r.head.matrixWorld);
    // shoulder pads: shown from armor 1, bigger at armor 2
    for (const [k, arm] of [[0, r.armL], [1, r.armR]] as const) {
      if (armor <= 0) { M.pad.setMatrixAt(i * 2 + k, ZERO); continue; }
      TMP.copy(arm.matrixWorld).multiply(new THREE.Matrix4().makeScale(armor >= 2 ? 1.35 : 1, armor >= 2 ? 1.3 : 1, armor >= 2 ? 1.35 : 1));
      M.pad.setMatrixAt(i * 2 + k, TMP);
    }
    M.arm.setMatrixAt(i * 2, r.armL.matrixWorld); M.arm.setMatrixAt(i * 2 + 1, r.armR.matrixWorld);
    M.fore.setMatrixAt(i * 2, r.foreL.matrixWorld); M.fore.setMatrixAt(i * 2 + 1, r.foreR.matrixWorld);
    M.leg.setMatrixAt(i * 2, r.legL.matrixWorld); M.leg.setMatrixAt(i * 2 + 1, r.legR.matrixWorld);
    M.shin.setMatrixAt(i * 2, r.shinL.matrixWorld); M.shin.setMatrixAt(i * 2 + 1, r.shinR.matrixWorld);
    M.gun.setMatrixAt(i, r.foreR.matrixWorld);
    M.coil.setMatrixAt(i, r.foreR.matrixWorld);
    if (r.flash > 0) { TMP.copy(r.foreR.matrixWorld).multiply(new THREE.Matrix4().makeScale(1.6, 1.6, 1.6)); M.muzzle.setMatrixAt(i, TMP); }
    else M.muzzle.setMatrixAt(i, ZERO);
    this.muzzleWorld[i].set(0.02, -0.74, 0).applyMatrix4(r.foreR.matrixWorld);
    if ((flags & SFL.Shielded) && state !== SST.Down) { TMP.compose(V.set(x, y + 0.9 * SCALE, z), Q.identity(), S.setScalar((1.05 + Math.sin(t * 8 + i) * 0.03) * SCALE)); M.shield.setMatrixAt(i, TMP); }
    else M.shield.setMatrixAt(i, ZERO);
    TMP.compose(V.set(x, 0.03, z), Q.identity(), S.set((state === SST.Down ? 1.6 : 1) * SCALE, 1, SCALE));
    M.shadow.setMatrixAt(i, TMP);
    return true;
  }

  commit() { for (const m of Object.values(this.meshes)) m.instanceMatrix.needsUpdate = true; }
  dispose() {
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    for (const m of Object.values(this.meshes)) m.dispose();
  }
}
