/**
 * Relic Rush robot runners, fully instanced: every body part is one InstancedMesh shared by all runners. A tiny per
 * runner Object3D rig (never added to the scene) computes the procedural run / jump / slide / stumble / dash / caught
 * (lifted in a light column) / fall / celebrate poses; its world matrices are copied into the instances. Each runner
 * carries its glowing relic in the right hand. Four cosmetic frames (crest pieces). Model faces +Z.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RFLAG, RST } from './frames';

interface Rig {
  root: THREE.Object3D; hips: THREE.Object3D; torso: THREE.Object3D; head: THREE.Object3D;
  armL: THREE.Object3D; armR: THREE.Object3D; foreL: THREE.Object3D; foreR: THREE.Object3D; hand: THREE.Object3D;
  legL: THREE.Object3D; legR: THREE.Object3D; shinL: THREE.Object3D; shinR: THREE.Object3D;
  phase: number; lastState: number; seen: boolean; lean: number; bob: number; slide: number; caughtT: number; spin: number; flash: number;
}

export const RUNNER_SCALE = 1.32;
const HIP_Y = 0.8;
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const FRAMES = ['sprinter', 'vaulter', 'tracker', 'bulwark'];

function node(parent: THREE.Object3D | null, x = 0, y = 0, z = 0) {
  const o = new THREE.Object3D();
  o.position.set(x, y, z);
  parent?.add(o);
  return o;
}

export class RunnerKit {
  readonly group = new THREE.Group();
  private meshes: Record<string, THREE.InstancedMesh> = {};
  private rigs: Rig[] = [];
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];
  private frameOf: number[];
  readonly n: number;
  constructor(n: number, colors: string[], secondary: string[], frames: string[]) {
    this.n = n;
    this.frameOf = frames.map((f) => Math.max(0, FRAMES.indexOf(f)));
    const g = (geo: THREE.BufferGeometry) => { this.geos.push(geo); return geo; };
    const body = new THREE.MeshStandardMaterial({ roughness: 0.3, metalness: 0.55, envMapIntensity: 1.0 });
    const trim = new THREE.MeshStandardMaterial({ roughness: 0.42, metalness: 0.75, envMapIntensity: 0.9 });
    const glow = new THREE.MeshBasicMaterial({ toneMapped: false });
    const relic = new THREE.MeshBasicMaterial({ color: new THREE.Color('#FFD36A').multiplyScalar(2.8), toneMapped: false });
    const halo = new THREE.MeshBasicMaterial({ color: '#ffcf6a', transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const shield = new THREE.MeshBasicMaterial({ color: '#5fe8ff', transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const beam = new THREE.MeshBasicMaterial({ color: '#ffe8a8', transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
    const shadow = new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.36, depthWrite: false });
    this.mats.push(body, trim, glow, relic, halo, shield, beam, shadow);
    const limb = (r: number, len: number) => { const c = new THREE.CapsuleGeometry(r, len, 4, 8); c.translate(0, -len / 2 - r * 0.6, 0); return g(c); };
    const torsoGeo = g(new RoundedBoxGeometry(0.46, 0.5, 0.32, 3, 0.09)); torsoGeo.translate(0, 0.27, 0);
    const chestGeo = g(new RoundedBoxGeometry(0.34, 0.16, 0.06, 2, 0.02)); chestGeo.translate(0, 0.36, 0.165);
    const pelvisGeo = g(new RoundedBoxGeometry(0.34, 0.16, 0.26, 2, 0.05));
    const headGeo = g(new RoundedBoxGeometry(0.3, 0.27, 0.3, 3, 0.08)); headGeo.translate(0, 0.14, 0);
    const visorGeo = g(new RoundedBoxGeometry(0.24, 0.08, 0.06, 2, 0.025)); visorGeo.translate(0, 0.15, 0.15);
    // crests per frame (positioned on the head / shoulders)
    const crestGeos = [
      g(new THREE.BoxGeometry(0.03, 0.12, 0.3).translate(0, 0.32, -0.04).rotateX(-0.35)),                          // sprinter: swept fin
      g(mergeTwo(new THREE.BoxGeometry(0.025, 0.16, 0.2).translate(-0.08, 0.34, 0), new THREE.BoxGeometry(0.025, 0.16, 0.2).translate(0.08, 0.34, 0))), // vaulter: twin fins
      g(new RoundedBoxGeometry(0.4, 0.06, 0.12, 2, 0.02).translate(0, 0.2, 0.12)),                                // tracker: wide visor brow
      g(new RoundedBoxGeometry(0.3, 0.1, 0.32, 2, 0.03).translate(0, 0.3, 0)),                                    // bulwark: plated crest
    ];
    const shoulderGeo = g(new RoundedBoxGeometry(0.16, 0.12, 0.2, 2, 0.03)); shoulderGeo.translate(0, 0.04, 0);
    const mk = (key: string, geo: THREE.BufferGeometry, mat: THREE.Material, count: number, order = 0) => {
      const m = new THREE.InstancedMesh(geo, mat, count);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.renderOrder = order;
      this.meshes[key] = m;
      this.group.add(m);
      return m;
    };
    mk('torso', torsoGeo, body, n);
    mk('chest', chestGeo, glow, n);
    mk('pelvis', pelvisGeo, trim, n);
    mk('head', headGeo, trim, n);
    mk('visor', visorGeo, glow, n);
    crestGeos.forEach((cg, k) => mk(`crest${k}`, cg, k === 2 ? glow : body, n));
    mk('shoulder', shoulderGeo, trim, n * 2);
    mk('arm', limb(0.06, 0.2), trim, n * 2);
    mk('fore', limb(0.055, 0.2), body, n * 2);
    mk('leg', limb(0.075, 0.25), body, n * 2);
    mk('shin', limb(0.065, 0.27), trim, n * 2);
    mk('relic', g(new THREE.OctahedronGeometry(0.13, 0)), relic, n, 5);
    mk('halo', g(new THREE.SphereGeometry(0.32, 12, 8)), halo, n, 7);
    mk('shield', g(new THREE.SphereGeometry(1.0, 20, 14)), shield, n, 8);
    const bg = g(new THREE.CylinderGeometry(0.9, 0.9, 1, 18, 1, true)); bg.translate(0, 0.5, 0);
    mk('beam', bg, beam, n, 9);
    const sh = g(new THREE.CircleGeometry(0.5, 20)); sh.rotateX(-Math.PI / 2);
    mk('shadow', sh, shadow, n, 2);
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const p = colors[i], s = secondary[i];
      this.meshes.torso.setColorAt(i, c.set(p));
      this.meshes.chest.setColorAt(i, c.set(p).multiplyScalar(2.0));
      this.meshes.pelvis.setColorAt(i, c.set(s).lerp(new THREE.Color('#1a1e26'), 0.3));
      this.meshes.head.setColorAt(i, c.set('#1b2029'));
      this.meshes.visor.setColorAt(i, c.set(p).multiplyScalar(2.4));
      for (let k = 0; k < 4; k++) this.meshes[`crest${k}`].setColorAt(i, k === 2 ? c.set(p).multiplyScalar(2) : c.set(p));
      for (let k = 0; k < 2; k++) {
        this.meshes.shoulder.setColorAt(i * 2 + k, c.set(s).lerp(new THREE.Color('#d9dde6'), 0.25));
        this.meshes.arm.setColorAt(i * 2 + k, c.set(s).lerp(new THREE.Color('#c9ced8'), 0.35));
        this.meshes.fore.setColorAt(i * 2 + k, c.set(p));
        this.meshes.leg.setColorAt(i * 2 + k, c.set(p));
        this.meshes.shin.setColorAt(i * 2 + k, c.set(s).lerp(new THREE.Color('#c9ced8'), 0.35));
      }
      const root = node(null);
      const hips = node(root, 0, HIP_Y, 0);
      const torso = node(hips, 0, 0.05, 0);
      const head = node(torso, 0, 0.56, 0.02);
      const armL = node(torso, 0.3, 0.47, 0), armR = node(torso, -0.3, 0.47, 0);
      const foreL = node(armL, 0, -0.31, 0), foreR = node(armR, 0, -0.31, 0);
      const hand = node(foreR, 0, -0.34, 0.04);
      const legL = node(hips, 0.12, -0.04, 0), legR = node(hips, -0.12, -0.04, 0);
      const shinL = node(legL, 0, -0.4, 0), shinR = node(legR, 0, -0.4, 0);
      this.rigs.push({ root, hips, torso, head, armL, armR, foreL, foreR, hand, legL, legR, shinL, shinR, phase: i * 0.7, lastState: -1, seen: false, lean: 0, bob: 0, slide: 0, caughtT: 0, spin: 0, flash: 0 });
    }
    for (const m of Object.values(this.meshes)) if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }

  /** world position of a runner's relic (for trails), written into out */
  relicOf(i: number, out: THREE.Vector3) { return out.setFromMatrixPosition(this.rigs[i].hand.matrixWorld); }
  headOf(i: number, out: THREE.Vector3) { return out.setFromMatrixPosition(this.rigs[i].head.matrixWorld); }

  private hideAll(i: number) {
    const M = this.meshes;
    for (const k of ['torso', 'chest', 'pelvis', 'head', 'visor', 'crest0', 'crest1', 'crest2', 'crest3', 'relic', 'halo', 'shield', 'beam', 'shadow']) M[k].setMatrixAt(i, ZERO);
    for (const k of ['shoulder', 'arm', 'fore', 'leg', 'shin']) { M[k].setMatrixAt(i * 2, ZERO); M[k].setMatrixAt(i * 2 + 1, ZERO); }
  }

  /**
   * Pose runner i at world (x, y, z) facing yaw. Returns false when hidden. `glow` (0..1) brightens the relic (leader).
   */
  pose(i: number, x: number, y: number, z: number, yaw: number, state: number, speed: number, flags: number, t: number, dt: number, glow: number): boolean {
    const r = this.rigs[i];
    const M = this.meshes;
    if (state === RST.Spectate || state === RST.Out) { this.hideAll(i); r.seen = false; r.lastState = state; return false; }
    if (!r.seen) r.flash = 0.5;
    r.seen = true;
    if (state !== r.lastState) {
      if (state === RST.Caught || state === RST.Fall) { r.caughtT = 0; r.spin = 0; }
      r.lastState = state;
    }
    r.flash = Math.max(0, r.flash - dt);
    const run = state === RST.Run || state === RST.Dash;
    const sp = Math.min(16, speed);
    r.phase += dt * (run ? 3 + sp * 0.95 : state === RST.Idle ? 1.2 : 3);
    const ph = r.phase, sw = Math.sin(ph), cw = Math.cos(ph);
    let lean = 0, bob = 0, armA = 0, armB = 0, legA = 0, legB = 0, kneeA = 0, kneeB = 0, elbow = -0.4, roll = 0, headTilt = 0, spreadL = 0, spreadR = 0, slide = 0, lift = 0, yawSpin = 0;
    switch (state) {
      case RST.Run: {
        const k = Math.min(1, sp / 11);
        lean = 0.14 + 0.22 * k; bob = Math.abs(sw) * 0.08 * (0.5 + k);
        legA = -sw * (0.6 + 0.4 * k); legB = -legA;
        kneeA = Math.max(0, cw) * (1.0 + 0.6 * k) + 0.12; kneeB = Math.max(0, -cw) * (1.0 + 0.6 * k) + 0.12;
        armA = sw * (0.55 + 0.45 * k); armB = -armA; elbow = -1.0 - 0.3 * k;
        break;
      }
      case RST.Dash: lean = 0.7; legA = -1.0; legB = 0.75; kneeA = 0.5; kneeB = 1.4; armA = 1.3; armB = 1.3; elbow = -0.2; bob = 0.02; spreadL = -0.2; spreadR = -0.2; break;
      case RST.Jump: lean = 0.2; legA = -0.85; legB = -0.3; kneeA = 1.45; kneeB = 1.1; armA = -2.0; armB = -1.7; elbow = -0.4; spreadL = 0.3; spreadR = 0.3; break;
      case RST.Slide: slide = 1; lean = -1.15; legA = -1.45; legB = -1.25; kneeA = 0.2; kneeB = 0.5; armA = -0.6; armB = 0.9; elbow = -0.5; spreadL = 0.5; spreadR = 0.4; headTilt = 0.5; break;
      case RST.Stumble: {
        lean = 0.45 + Math.sin(t * 13 + i) * 0.2; roll = Math.sin(t * 9 + i) * 0.4; legA = Math.sin(t * 11) * 0.6; legB = -legA; kneeA = 0.6; kneeB = 0.7;
        armA = Math.sin(t * 14) * 1.5; armB = Math.cos(t * 12) * 1.5; spreadL = 1.0; spreadR = 1.0; elbow = -0.3; headTilt = 0.35;
        break;
      }
      case RST.Caught: {
        // wrapped in the Warden's light: arms out, lifted off the deck, slow spin
        r.caughtT += dt;
        const u = Math.min(1, r.caughtT / 2);
        lift = u * u * 5.5; yawSpin = r.caughtT * 2.4;
        lean = -0.15; armA = -0.4 + Math.sin(t * 7) * 0.1; armB = -0.4; spreadL = 1.2; spreadR = 1.2; legA = 0.15; legB = -0.15; kneeA = 0.3; kneeB = 0.3; headTilt = -0.4;
        break;
      }
      case RST.Fall: {
        r.caughtT += dt;
        r.spin += dt * 5;
        lift = -4.5 * r.caughtT * r.caughtT; lean = r.spin; roll = r.spin * 0.5;
        armA = -2.6 + Math.sin(t * 15) * 0.5; armB = -2.4; spreadL = 1; spreadR = 1; legA = Math.sin(t * 12) * 0.8; legB = -legA; kneeA = 0.8; kneeB = 0.6;
        break;
      }
      case RST.Qualified: case RST.Won: {
        const cc = Math.max(0, Math.sin(t * (state === RST.Won ? 7 : 5.5) + i));
        armA = -2.8 + cc * 0.4; armB = -2.6 - cc * 0.3; spreadL = 0.35; spreadR = 0.35; elbow = -0.3; bob = cc * (state === RST.Won ? 0.3 : 0.16); legA = -0.1; legB = 0.1; kneeA = cc * 0.5; kneeB = cc * 0.5;
        if (speed > 1) { lean = 0.12; legA = -sw * 0.5; legB = -legA; kneeA = Math.max(0, cw) * 0.9; kneeB = Math.max(0, -cw) * 0.9; armB = sw * 0.4; }
        break;
      }
      default: lean = 0.05; legA = -0.1; legB = 0.15; kneeA = 0.25; kneeB = 0.2; armA = 0.15 * Math.sin(t * 1.3 + i); armB = -0.3; elbow = -0.9; bob = Math.sin(t * 2.1 + i) * 0.015; headTilt = Math.sin(t * 0.8 + i) * 0.1;
    }
    r.lean += (lean - r.lean) * Math.min(1, dt * (state === RST.Fall ? 30 : 11));
    r.bob += (bob - r.bob) * Math.min(1, dt * 14);
    r.slide += (slide - r.slide) * Math.min(1, dt * 16);
    const S = RUNNER_SCALE;
    r.root.position.set(x, y + r.bob + lift - r.slide * 0.5 * S, z);
    r.root.rotation.set(0, yaw + yawSpin, 0);
    r.hips.rotation.set(r.lean, 0, roll * 0.5);
    r.torso.rotation.set(state === RST.Slide ? -0.2 : 0.04, run ? sw * 0.14 : 0, roll * 0.4);
    r.head.rotation.set(-headTilt * 0.6 - r.lean * 0.5, 0, 0);
    r.armL.rotation.set(-armA, 0, spreadL);
    r.armR.rotation.set(-armB, 0, -spreadR);
    r.foreL.rotation.set(elbow, 0, 0);
    r.foreR.rotation.set(elbow, 0, 0);
    r.legL.rotation.set(legA - r.lean * 0.65, 0, 0);
    r.legR.rotation.set(legB - r.lean * 0.65, 0, 0);
    r.shinL.rotation.set(kneeA, 0, 0);
    r.shinR.rotation.set(kneeB, 0, 0);
    const fl = r.flash > 0 ? 1 + Math.sin(r.flash * 40) * 0.08 : 1;
    const shrink = state === RST.Caught ? Math.max(0.05, 1 - Math.max(0, r.caughtT - 1.3) * 1.3) : 1;
    r.root.scale.setScalar(S * fl * shrink);
    r.root.updateMatrixWorld(true);
    M.torso.setMatrixAt(i, r.torso.matrixWorld);
    M.chest.setMatrixAt(i, r.torso.matrixWorld);
    M.pelvis.setMatrixAt(i, r.hips.matrixWorld);
    M.head.setMatrixAt(i, r.head.matrixWorld);
    M.visor.setMatrixAt(i, r.head.matrixWorld);
    for (let k = 0; k < 4; k++) M[`crest${k}`].setMatrixAt(i, this.frameOf[i] === k ? r.head.matrixWorld : ZERO);
    if (this.frameOf[i] === 3 || this.frameOf[i] === 2) { M.shoulder.setMatrixAt(i * 2, r.armL.matrixWorld); M.shoulder.setMatrixAt(i * 2 + 1, r.armR.matrixWorld); }
    else { M.shoulder.setMatrixAt(i * 2, ZERO); M.shoulder.setMatrixAt(i * 2 + 1, ZERO); }
    M.arm.setMatrixAt(i * 2, r.armL.matrixWorld); M.arm.setMatrixAt(i * 2 + 1, r.armR.matrixWorld);
    M.fore.setMatrixAt(i * 2, r.foreL.matrixWorld); M.fore.setMatrixAt(i * 2 + 1, r.foreR.matrixWorld);
    M.leg.setMatrixAt(i * 2, r.legL.matrixWorld); M.leg.setMatrixAt(i * 2 + 1, r.legR.matrixWorld);
    M.shin.setMatrixAt(i * 2, r.shinL.matrixWorld); M.shin.setMatrixAt(i * 2 + 1, r.shinR.matrixWorld);
    // the relic: in hand while running; gone once caught (it returns to the Warden)
    const hasRelic = state !== RST.Caught && state !== RST.Fall;
    if (hasRelic) {
      V.setFromMatrixPosition(r.hand.matrixWorld);
      Q.setFromEuler(E.set(t * 2, t * 3 + i, 0));
      TMP.compose(V, Q, SC.setScalar(S * (1 + glow * 0.35)));
      M.relic.setMatrixAt(i, TMP);
      TMP.compose(V, Q.identity(), SC.setScalar(S * (0.38 + glow * 0.4 + Math.sin(t * 8 + i) * 0.04)));
      M.halo.setMatrixAt(i, TMP);
    } else { M.relic.setMatrixAt(i, ZERO); M.halo.setMatrixAt(i, ZERO); }
    if (flags & RFLAG.Shield) { TMP.compose(V.set(x, y + 0.95 * S - r.slide * 0.4, z), Q.identity(), SC.setScalar(S * (1 + Math.sin(t * 9) * 0.04))); M.shield.setMatrixAt(i, TMP); }
    else M.shield.setMatrixAt(i, ZERO);
    if (state === RST.Caught) { const h = 12, a = Math.max(0, 1 - Math.max(0, r.caughtT - 1.6)); TMP.compose(V.set(x, y, z), Q.identity(), SC.set(a * 1.1, h, a * 1.1)); M.beam.setMatrixAt(i, TMP); }
    else M.beam.setMatrixAt(i, ZERO);
    if (state !== RST.Fall && lift < 1) { const s = Math.max(0.35, 1 - Math.max(0, y) * 0.35) * S; TMP.compose(V.set(x, 0.03, z), Q.identity(), SC.set(s, 1, s * (1 + r.slide * 0.8))); M.shadow.setMatrixAt(i, TMP); }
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
const TMP = new THREE.Matrix4(), V = new THREE.Vector3(), Q = new THREE.Quaternion(), SC = new THREE.Vector3(), E = new THREE.Euler();

function mergeTwo(a: THREE.BufferGeometry, b: THREE.BufferGeometry) {
  const A = a.index ? a.toNonIndexed() : a, B = b.index ? b.toNonIndexed() : b;
  const out = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'uv']) {
    const x = A.getAttribute(k) as THREE.BufferAttribute, y = B.getAttribute(k) as THREE.BufferAttribute;
    const arr = new Float32Array(x.array.length + y.array.length); arr.set(x.array as Float32Array, 0); arr.set(y.array as Float32Array, x.array.length);
    out.setAttribute(k, new THREE.BufferAttribute(arr, x.itemSize));
  }
  a.dispose(); b.dispose(); A.dispose(); B.dispose();
  return out;
}
