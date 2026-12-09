/**
 * Storm Isle robot agents, fully instanced for up to 100: every body part is one InstancedMesh (about fourteen draw
 * calls for the whole field), weapons are one instanced mesh shaped per kind and tinted by tier, parachute canopies,
 * shield bubbles and overview pips (constant screen size diamonds so a 100 agent field reads from the wide shot) are
 * instanced too. A tiny Object3D rig per agent (never in the scene) computes the pose; its matrices are copied in.
 * LOD: far robots re pose every third frame, very far ones show only their pip.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export interface Rig {
  root: THREE.Object3D; hips: THREE.Object3D; torso: THREE.Object3D; head: THREE.Object3D;
  armL: THREE.Object3D; armR: THREE.Object3D; foreL: THREE.Object3D; foreR: THREE.Object3D;
  legL: THREE.Object3D; legR: THREE.Object3D; shinL: THREE.Object3D; shinR: THREE.Object3D; grip: THREE.Object3D;
  phase: number; last: number; stateT: number; seen: boolean; j: number[]; weapon: number;
}

export const BODY = 1.75;
export const NJ = 12;
export const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

function node(parent: THREE.Object3D | null, x = 0, y = 0, z = 0) {
  const o = new THREE.Object3D();
  o.position.set(x, y, z);
  parent?.add(o);
  return o;
}

export class AgentMeshes {
  readonly group = new THREE.Group();
  readonly m: Record<string, THREE.InstancedMesh> = {};
  readonly rigs: Rig[] = [];
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];

  constructor(readonly n: number, colors: string[], secondary: string[], low: boolean) {
    const g = <T extends THREE.BufferGeometry>(x: T) => { this.geos.push(x); return x; };
    const body = new THREE.MeshStandardMaterial({ roughness: 0.32, metalness: 0.55 });
    const trim = new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.7, color: '#ffffff' });
    const glow = new THREE.MeshBasicMaterial({ toneMapped: false });
    const chute = new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0, side: THREE.DoubleSide });
    const bubble = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const pip = new THREE.MeshBasicMaterial({ toneMapped: false, depthTest: false, transparent: true });
    this.mats.push(body, trim, glow, chute, bubble, pip);
    const seg = low ? 5 : 8;
    const limb = (r: number, len: number) => { const c = new THREE.CapsuleGeometry(r, len, 2, seg); c.translate(0, -len / 2 - r * 0.6, 0); return g(c); };
    const torsoGeo = g(new RoundedBoxGeometry(0.36, 0.5, 0.48, 2, 0.1)); torsoGeo.translate(0, 0.27, 0);
    const plateGeo = g(new RoundedBoxGeometry(0.08, 0.2, 0.34, 1, 0.03)); plateGeo.translate(0.18, 0.34, 0);
    const packGeo = g(new RoundedBoxGeometry(0.2, 0.38, 0.36, 1, 0.06)); packGeo.translate(-0.26, 0.3, 0);
    const headGeo = g(new RoundedBoxGeometry(0.3, 0.26, 0.28, 2, 0.09)); headGeo.translate(0.01, 0.14, 0);
    const visorGeo = g(new RoundedBoxGeometry(0.06, 0.08, 0.24, 1, 0.025)); visorGeo.translate(0.16, 0.16, 0);
    const antGeo = g(new THREE.CylinderGeometry(0.012, 0.012, 0.22, 4)); antGeo.translate(-0.06, 0.38, 0.1);
    const pelvisGeo = g(new RoundedBoxGeometry(0.26, 0.14, 0.34, 1, 0.05));
    const footGeo = g(new RoundedBoxGeometry(0.22, 0.07, 0.12, 1, 0.025)); footGeo.translate(0.05, -0.39, 0);
    const weaponGeo = g(new THREE.BoxGeometry(1, 1, 1)); weaponGeo.translate(0.5, 0, 0);
    const canopy = g(new THREE.SphereGeometry(2.6, low ? 8 : 12, 4, 0, Math.PI * 2, 0, Math.PI / 2.4)); canopy.scale(1, 0.45, 1.25); canopy.translate(0, 3.6, 0);
    const bub = g(new THREE.IcosahedronGeometry(1.15, low ? 1 : 2));
    const pipGeo = g(new THREE.OctahedronGeometry(1, 0)); pipGeo.scale(0.7, 1.1, 0.7);
    const mk = (key: string, geo: THREE.BufferGeometry, mat: THREE.Material, count: number, order = 0) => {
      const mm = new THREE.InstancedMesh(geo, mat, count);
      mm.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mm.frustumCulled = false;
      mm.renderOrder = order;
      for (let i = 0; i < count; i++) mm.setMatrixAt(i, ZERO);
      this.m[key] = mm;
      this.group.add(mm);
      return mm;
    };
    mk('torso', torsoGeo, body, n); mk('plate', plateGeo, glow, n); mk('pack', packGeo, trim, n);
    mk('head', headGeo, trim, n); mk('visor', visorGeo, glow, n); mk('ant', antGeo, glow, n); mk('pelvis', pelvisGeo, trim, n);
    mk('arm', limb(0.055, 0.22), body, n * 2); mk('fore', limb(0.05, 0.22), trim, n * 2);
    mk('leg', limb(0.07, 0.28), body, n * 2); mk('shin', limb(0.06, 0.3), trim, n * 2); mk('foot', footGeo, trim, n * 2);
    mk('weapon', weaponGeo, trim, n);
    mk('chute', canopy, chute, n);
    mk('bubble', bub, bubble, n, 8);
    mk('pip', pipGeo, pip, n, 20);
    const c = new THREE.Color(), dark = new THREE.Color('#141a26'), steel = new THREE.Color('#c9d2de'), white = new THREE.Color('#f2f4f8');
    for (let i = 0; i < n; i++) {
      const p = c.set(colors[i]).clone(), s = new THREE.Color(secondary[i]);
      this.m.torso.setColorAt(i, p);
      this.m.plate.setColorAt(i, p.clone().multiplyScalar(1.8));
      this.m.pack.setColorAt(i, s.clone().lerp(dark, 0.2));
      this.m.head.setColorAt(i, p.clone().lerp(white, 0.5));
      this.m.visor.setColorAt(i, new THREE.Color('#bff4ff').multiplyScalar(1.6));
      this.m.ant.setColorAt(i, p.clone().multiplyScalar(2));
      this.m.pelvis.setColorAt(i, s.clone().lerp(dark, 0.3));
      this.m.weapon.setColorAt(i, steel);
      this.m.chute.setColorAt(i, p.clone().lerp(white, 0.25));
      this.m.bubble.setColorAt(i, new THREE.Color('#3FA9FF'));
      this.m.pip.setColorAt(i, p.clone().multiplyScalar(1.3));
      for (let k = 0; k < 2; k++) {
        this.m.arm.setColorAt(i * 2 + k, p);
        this.m.fore.setColorAt(i * 2 + k, s.clone().lerp(steel, 0.45));
        this.m.leg.setColorAt(i * 2 + k, p);
        this.m.shin.setColorAt(i * 2 + k, s.clone().lerp(steel, 0.45));
        this.m.foot.setColorAt(i * 2 + k, s.clone().lerp(dark, 0.5));
      }
      const root = node(null);
      const hips = node(root, 0, 0.88, 0);
      const torso = node(hips, 0, 0.04, 0);
      const head = node(torso, 0.02, 0.56, 0);
      const armL = node(torso, 0, 0.48, 0.29), armR = node(torso, 0, 0.48, -0.29);
      const foreL = node(armL, 0, -0.32, 0), foreR = node(armR, 0, -0.32, 0);
      const grip = node(foreR, 0.02, -0.3, 0);
      const legL = node(hips, 0, -0.04, 0.11), legR = node(hips, 0, -0.04, -0.11);
      const shinL = node(legL, 0, -0.42, 0), shinR = node(legR, 0, -0.42, 0);
      this.rigs.push({ root, hips, torso, head, armL, armR, foreL, foreR, legL, legR, shinL, shinR, grip, phase: i * 0.77, last: -1, stateT: 0, seen: false, j: new Array(NJ).fill(0), weapon: -1 });
    }
    for (const mm of Object.values(this.m)) if (mm.instanceColor) mm.instanceColor.needsUpdate = true;
  }

  hide(i: number, keepPip = false) {
    const M = this.m;
    for (const k of ['torso', 'plate', 'pack', 'head', 'visor', 'ant', 'pelvis', 'weapon', 'chute', 'bubble']) M[k].setMatrixAt(i, ZERO);
    if (!keepPip) M.pip.setMatrixAt(i, ZERO);
    for (const k of ['arm', 'fore', 'leg', 'shin', 'foot']) { M[k].setMatrixAt(i * 2, ZERO); M[k].setMatrixAt(i * 2 + 1, ZERO); }
  }

  commit() { for (const mm of Object.values(this.m)) mm.instanceMatrix.needsUpdate = true; }

  dispose() { for (const x of this.geos) x.dispose(); for (const x of this.mats) x.dispose(); for (const mm of Object.values(this.m)) mm.dispose(); }
}
