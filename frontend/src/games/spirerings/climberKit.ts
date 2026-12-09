/**
 * Spire of Rings robot climbers, fully instanced (one InstancedMesh per body part for every agent of the match). A
 * compact temple runner frame: rounded torso with the agent's carved crest on the chest, a domed head with a visor
 * strip and an antenna tip in the agent colour, jointed arms and legs. Procedural poses driven by the board model:
 * idle, hop, ice slide, stumble (shoved), snake slide, fall (drop), ladder climb, rope climb, summit walk in and the
 * champion's jump; plus a glowing acting ring, a shield bubble and a dazed halo for skipped turns.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Act } from './frames';

export type Crest = 'sun' | 'serpent' | 'falcon' | 'lotus';
const CRESTS: Crest[] = ['sun', 'serpent', 'falcon', 'lotus'];
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const HIP = 0.46;

function crestTex(c: Crest): THREE.CanvasTexture {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const g = cv.getContext('2d')!;
  g.translate(64, 64);
  g.fillStyle = '#ffffff'; g.strokeStyle = '#ffffff'; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath(); g.arc(0, 0, 58, 0, Math.PI * 2); g.lineWidth = 8; g.stroke();
  if (c === 'sun') {
    g.beginPath(); g.arc(0, 0, 20, 0, Math.PI * 2); g.fill();
    g.lineWidth = 8;
    for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4; g.beginPath(); g.moveTo(Math.cos(a) * 29, Math.sin(a) * 29); g.lineTo(Math.cos(a) * 44, Math.sin(a) * 44); g.stroke(); }
  } else if (c === 'serpent') {
    g.lineWidth = 11; g.beginPath(); g.moveTo(-34, 30); g.bezierCurveTo(-40, -10, 10, 10, 6, -16); g.bezierCurveTo(2, -40, 34, -34, 32, -14); g.stroke();
    g.beginPath(); g.arc(32, -14, 9, 0, Math.PI * 2); g.fill();
  } else if (c === 'falcon') {
    g.beginPath(); g.moveTo(0, -36); g.lineTo(42, 4); g.lineTo(16, 0); g.lineTo(10, 36); g.lineTo(0, 22); g.lineTo(-10, 36); g.lineTo(-16, 0); g.lineTo(-42, 4); g.closePath(); g.fill();
  } else {
    for (const [a, l] of [[0, 40], [-0.7, 34], [0.7, 34], [-1.35, 26], [1.35, 26]] as const) {
      g.save(); g.rotate(a); g.beginPath(); g.ellipse(0, -l / 2 + 6, 9, l / 2, 0, 0, Math.PI * 2); g.fill(); g.restore();
    }
    g.fillRect(-26, 20, 52, 6);
  }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

interface Rig {
  root: THREE.Object3D; hips: THREE.Object3D; torso: THREE.Object3D; head: THREE.Object3D;
  armL: THREE.Object3D; armR: THREE.Object3D; foreL: THREE.Object3D; foreR: THREE.Object3D;
  legL: THREE.Object3D; legR: THREE.Object3D; shinL: THREE.Object3D; shinR: THREE.Object3D; crest: THREE.Object3D; antenna: THREE.Object3D;
}
function node(parent: THREE.Object3D | null, x = 0, y = 0, z = 0) { const o = new THREE.Object3D(); o.position.set(x, y, z); parent?.add(o); return o; }

export interface ClimberPose {
  visible: boolean;
  x: number; y: number; z: number;
  /** facing yaw (radians, 0 = +z) */
  yaw: number;
  act: Act | 'cheer' | 'dazed';
  u: number;
  scale: number;
  acting: boolean;
  shield: boolean;
  skip: boolean;
  /** ground height under the agent for the shadow (NaN = no shadow) */
  ground: number;
  glow: number;
}

export class ClimberKit {
  readonly group = new THREE.Group();
  private meshes: Record<string, THREE.InstancedMesh> = {};
  private crestMesh: THREE.InstancedMesh[] = [];
  private rigs: Rig[] = [];
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];
  private crestOf: number[];
  private tmp = new THREE.Matrix4(); private v = new THREE.Vector3(); private q = new THREE.Quaternion(); private s = new THREE.Vector3(); private e = new THREE.Euler();
  private bodyCol: THREE.Color[] = [];
  constructor(readonly n: number, colors: string[], secondary: string[], crests: Crest[], low: boolean) {
    const g = (geo: THREE.BufferGeometry) => { this.geos.push(geo); return geo; };
    const body = new THREE.MeshStandardMaterial({ roughness: 0.32, metalness: 0.55, envMapIntensity: 1.1 });
    const dark = new THREE.MeshStandardMaterial({ color: '#1a1d24', roughness: 0.45, metalness: 0.7 });
    const glow = new THREE.MeshBasicMaterial({ toneMapped: false });
    const shadow = new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.42, depthWrite: false });
    const ring = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending });
    const bubble = new THREE.MeshBasicMaterial({ color: '#7ff0ff', transparent: true, opacity: 0.22, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const halo = new THREE.MeshBasicMaterial({ color: '#ffd36a', transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false });
    this.mats.push(body, dark, glow, shadow, ring, bubble, halo);
    const seg = low ? 6 : 10;
    const limb = (r: number, len: number) => { const c = new THREE.CapsuleGeometry(r, len, 3, seg); c.translate(0, -len / 2 - r * 0.5, 0); return g(c); };
    const torsoGeo = g(new RoundedBoxGeometry(0.4, 0.42, 0.3, 3, 0.11)); torsoGeo.translate(0, 0.24, 0);
    const pelvisGeo = g(new RoundedBoxGeometry(0.3, 0.13, 0.24, 2, 0.05));
    const headGeo = g(new THREE.SphereGeometry(0.19, seg + 6, seg + 2)); headGeo.scale(1.05, 0.92, 1); headGeo.translate(0, 0.16, 0);
    const visorGeo = g(new RoundedBoxGeometry(0.28, 0.07, 0.08, 2, 0.03)); visorGeo.translate(0, 0.18, 0.165);
    const antGeo = g(new THREE.CylinderGeometry(0.012, 0.012, 0.18, 5)); antGeo.translate(0, 0.42, -0.02);
    const tipGeo = g(new THREE.SphereGeometry(0.04, 8, 6)); tipGeo.translate(0, 0.52, -0.02);
    const crestGeo = g(new THREE.CircleGeometry(0.12, 20)); crestGeo.translate(0, 0.27, 0.152);
    const mk = (key: string, geo: THREE.BufferGeometry, mat: THREE.Material, count: number) => {
      const m = new THREE.InstancedMesh(geo, mat, count);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false;
      this.meshes[key] = m; this.group.add(m); return m;
    };
    mk('torso', torsoGeo, body, n); mk('pelvis', pelvisGeo, dark, n);
    mk('head', headGeo, body, n); mk('visor', visorGeo, glow, n); mk('ant', antGeo, dark, n); mk('tip', tipGeo, glow, n);
    mk('arm', limb(0.055, 0.17), dark, n * 2); mk('fore', limb(0.05, 0.17), body, n * 2);
    mk('leg', limb(0.065, 0.16), body, n * 2); mk('shin', limb(0.058, 0.16), dark, n * 2);
    const sh = g(new THREE.CircleGeometry(0.3, 18)); sh.rotateX(-Math.PI / 2); mk('shadow', sh, shadow, n).renderOrder = 2;
    const rg = g(new THREE.RingGeometry(0.33, 0.42, 36)); rg.rotateX(-Math.PI / 2); mk('ring', rg, ring, n).renderOrder = 3;
    const bb = g(new THREE.SphereGeometry(0.55, 18, 12)); bb.translate(0, 0.5, 0); mk('bubble', bb, bubble, n).renderOrder = 9;
    const hl = g(new THREE.TorusGeometry(0.16, 0.025, 5, 16)); hl.rotateX(Math.PI / 2); hl.translate(0, 1.18, 0); mk('halo', hl, halo, n).renderOrder = 8;
    this.crestOf = crests.map((c) => Math.max(0, CRESTS.indexOf(c)));
    CRESTS.forEach((c) => {
      const tex = crestTex(c);
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.3, toneMapped: false });
      this.mats.push(mat); tex.anisotropy = 4;
      const m = new THREE.InstancedMesh(crestGeo, mat, n);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false;
      this.crestMesh.push(m); this.group.add(m);
      this.disposeTex.push(tex);
    });
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const p = colors[i], s = secondary[i];
      this.bodyCol.push(new THREE.Color(p));
      this.meshes.torso.setColorAt(i, c.set(p));
      this.meshes.head.setColorAt(i, c.set(p).lerp(new THREE.Color('#e8ecf2'), 0.35));
      this.meshes.visor.setColorAt(i, c.set(p).lerp(new THREE.Color('#ffffff'), 0.45).multiplyScalar(2.2));
      this.meshes.tip.setColorAt(i, c.set(p).multiplyScalar(2.6));
      this.meshes.ring.setColorAt(i, c.set(p).multiplyScalar(1.7));
      for (const m of this.crestMesh) m.setColorAt(i, c.set(s).lerp(new THREE.Color('#ffffff'), 0.25).multiplyScalar(1.4));
      for (let k = 0; k < 2; k++) { this.meshes.fore.setColorAt(i * 2 + k, c.set(p)); this.meshes.leg.setColorAt(i * 2 + k, c.set(s).lerp(new THREE.Color(p), 0.4)); }
      const root = node(null), hips = node(root, 0, HIP, 0), torso = node(hips, 0, 0.04, 0), head = node(torso, 0, 0.46, 0);
      const armL = node(torso, 0.25, 0.4, 0), armR = node(torso, -0.25, 0.4, 0);
      const foreL = node(armL, 0, -0.26, 0), foreR = node(armR, 0, -0.26, 0);
      const legL = node(hips, 0.1, -0.04, 0), legR = node(hips, -0.1, -0.04, 0);
      const shinL = node(legL, 0, -0.24, 0), shinR = node(legR, 0, -0.24, 0);
      const crest = node(torso), antenna = node(head);
      this.rigs.push({ root, hips, torso, head, armL, armR, foreL, foreR, legL, legR, shinL, shinR, crest, antenna });
    }
    for (const m of [...Object.values(this.meshes), ...this.crestMesh]) if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }
  private disposeTex: THREE.Texture[] = [];

  /** repaint (stage colours: a free colour when two rivals on one spire clash) */
  setColors(colors: string[], secondary: string[]) {
    const c = new THREE.Color(), w = new THREE.Color('#ffffff'), g = new THREE.Color('#e8ecf2');
    for (let i = 0; i < this.n; i++) {
      const p = colors[i], s = secondary[i];
      this.meshes.torso.setColorAt(i, c.set(p));
      this.meshes.head.setColorAt(i, c.set(p).lerp(g, 0.35));
      this.meshes.visor.setColorAt(i, c.set(p).lerp(w, 0.45).multiplyScalar(2.2));
      this.meshes.tip.setColorAt(i, c.set(p).multiplyScalar(2.6));
      this.meshes.ring.setColorAt(i, c.set(p).multiplyScalar(1.7));
      for (let k = 0; k < 2; k++) { this.meshes.fore.setColorAt(i * 2 + k, c.set(p)); this.meshes.leg.setColorAt(i * 2 + k, c.set(s).lerp(new THREE.Color(p), 0.4)); }
    }
    for (const m of Object.values(this.meshes)) if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }

  /** world position of the head of agent i (after the last commit) */
  headOf(i: number, out: THREE.Vector3) { return out.setFromMatrixPosition(this.rigs[i].head.matrixWorld); }

  private hide(i: number) {
    const M = this.meshes;
    for (const k of ['torso', 'pelvis', 'head', 'visor', 'ant', 'tip', 'shadow', 'ring', 'bubble', 'halo']) M[k].setMatrixAt(i, ZERO);
    for (const k of ['arm', 'fore', 'leg', 'shin']) { M[k].setMatrixAt(i * 2, ZERO); M[k].setMatrixAt(i * 2 + 1, ZERO); }
    for (const m of this.crestMesh) m.setMatrixAt(i, ZERO);
  }

  pose(i: number, P: ClimberPose, wall: number) {
    if (!P.visible) { this.hide(i); return; }
    const R = this.rigs[i];
    const ph = wall * 2.2 + i * 1.7;
    // neutral
    R.root.position.set(P.x, P.y, P.z);
    R.root.rotation.set(0, P.yaw, 0);
    R.root.scale.setScalar(P.scale);
    R.hips.position.set(0, HIP, 0); R.hips.rotation.set(0, 0, 0);
    R.torso.rotation.set(0, 0, 0); R.head.rotation.set(0, Math.sin(ph * 0.4) * 0.25, 0);
    R.armL.rotation.set(0, 0, 0.18); R.armR.rotation.set(0, 0, -0.18); R.foreL.rotation.set(-0.3, 0, 0); R.foreR.rotation.set(-0.3, 0, 0);
    R.legL.rotation.set(0, 0, 0.04); R.legR.rotation.set(0, 0, -0.04); R.shinL.rotation.set(0, 0, 0); R.shinR.rotation.set(0, 0, 0);
    const u = P.u;
    switch (P.act) {
      case 'idle': {
        R.hips.position.y = HIP + Math.sin(ph) * 0.012;
        R.armL.rotation.x = Math.sin(ph) * 0.08; R.armR.rotation.x = -Math.sin(ph) * 0.08;
        if (P.acting) { R.torso.rotation.x = -0.08; R.armR.rotation.set(-1.2 - Math.sin(wall * 7) * 0.25, 0, -0.3); R.foreR.rotation.x = -0.6; }
        break;
      }
      case 'hop': {
        const tuck = Math.sin(u * Math.PI);
        R.legL.rotation.x = -0.9 * tuck; R.legR.rotation.x = -0.6 * tuck; R.shinL.rotation.x = 1.3 * tuck; R.shinR.rotation.x = 1.0 * tuck;
        R.armL.rotation.set(-0.6 * tuck, 0, 0.5 * tuck); R.armR.rotation.set(-0.6 * tuck, 0, -0.5 * tuck);
        R.torso.rotation.x = 0.15 * tuck;
        break;
      }
      case 'slide': {
        R.armL.rotation.set(0, 0, 1.3); R.armR.rotation.set(0, 0, -1.3); R.legL.rotation.x = 0.35; R.legR.rotation.x = -0.35;
        R.torso.rotation.z = Math.sin(u * 9) * 0.15;
        break;
      }
      case 'shoved': {
        const k = Math.sin(u * Math.PI);
        R.torso.rotation.x = -0.45 * k; R.armL.rotation.set(-1.2 * k, 0, 0.9 * k); R.armR.rotation.set(-1.4 * k, 0, -0.9 * k);
        R.legL.rotation.x = 0.5 * k;
        break;
      }
      case 'snake': {
        R.hips.position.y = HIP * 0.55; R.hips.rotation.x = -1.0; R.armL.rotation.set(-2.6, 0, 0.4); R.armR.rotation.set(-2.6, 0, -0.4);
        R.legL.rotation.x = 1.2; R.legR.rotation.x = 1.0; R.root.rotation.y = P.yaw + Math.sin(u * 14) * 0.4;
        break;
      }
      case 'drop': {
        const k = Math.min(1, u * 1.4);
        R.armL.rotation.set(-2.6 + Math.sin(wall * 22) * 0.6, 0, 0.6); R.armR.rotation.set(-2.6 - Math.sin(wall * 22) * 0.6, 0, -0.6);
        R.legL.rotation.x = Math.sin(wall * 18) * 0.7 * k; R.legR.rotation.x = -Math.sin(wall * 18) * 0.7 * k;
        if (u > 0.82) { const l = (u - 0.82) / 0.18; R.hips.position.y = HIP - 0.18 * Math.sin(l * Math.PI); R.shinL.rotation.x = R.shinR.rotation.x = 1.2 * Math.sin(l * Math.PI); R.legL.rotation.x = R.legR.rotation.x = -0.8 * Math.sin(l * Math.PI); }
        break;
      }
      case 'climb': case 'rope': {
        const c = Math.sin(u * Math.PI * 7);
        R.armL.rotation.set(-2.7 + c * 0.45, 0, 0.1); R.armR.rotation.set(-2.7 - c * 0.45, 0, -0.1);
        R.foreL.rotation.x = -0.4 - c * 0.3; R.foreR.rotation.x = -0.4 + c * 0.3;
        R.legL.rotation.x = -0.6 - c * 0.5; R.legR.rotation.x = -0.6 + c * 0.5; R.shinL.rotation.x = 0.9 + c * 0.4; R.shinR.rotation.x = 0.9 - c * 0.4;
        break;
      }
      case 'summit': {
        const w = Math.sin(u * Math.PI * 6);
        R.legL.rotation.x = 0.5 * w; R.legR.rotation.x = -0.5 * w; R.armL.rotation.x = -0.4 * w; R.armR.rotation.x = 0.4 * w;
        break;
      }
      case 'cheer': {
        const j = Math.abs(Math.sin(wall * 5 + i));
        R.hips.position.y = HIP + j * 0.16;
        R.armL.rotation.set(0, 0, 2.6 + j * 0.3); R.armR.rotation.set(0, 0, -2.6 - j * 0.3); R.foreL.rotation.x = 0; R.foreR.rotation.x = 0;
        R.legL.rotation.x = -0.3 * j; R.shinL.rotation.x = 0.6 * j;
        break;
      }
      case 'dazed': {
        R.torso.rotation.z = Math.sin(wall * 3) * 0.12; R.head.rotation.z = Math.sin(wall * 3 + 1) * 0.25;
        R.armL.rotation.z = 0.05; R.armR.rotation.z = -0.05;
        break;
      }
    }
    R.root.updateMatrixWorld(true);
    const M = this.meshes;
    const put = (key: string, o: THREE.Object3D, idx = i) => M[key].setMatrixAt(idx, o.matrixWorld);
    put('torso', R.torso); put('pelvis', R.hips); put('head', R.head); put('visor', R.head); put('ant', R.head); put('tip', R.head);
    put('arm', R.armL, i * 2); put('arm', R.armR, i * 2 + 1); put('fore', R.foreL, i * 2); put('fore', R.foreR, i * 2 + 1);
    put('leg', R.legL, i * 2); put('leg', R.legR, i * 2 + 1); put('shin', R.shinL, i * 2); put('shin', R.shinR, i * 2 + 1);
    const ci = this.crestOf[i];
    this.crestMesh.forEach((m, k) => m.setMatrixAt(i, k === ci ? R.torso.matrixWorld : ZERO));
    // shadow on the ground under the agent
    if (Number.isFinite(P.ground)) {
      const lift = Math.max(0, P.y - P.ground);
      const sc = P.scale * Math.max(0.35, 1 - lift * 0.5);
      this.tmp.compose(this.v.set(P.x, P.ground + 0.012, P.z), this.q.identity(), this.s.set(sc, 1, sc));
      M.shadow.setMatrixAt(i, this.tmp);
    } else M.shadow.setMatrixAt(i, ZERO);
    if (P.acting && Number.isFinite(P.ground)) {
      const pul = 1 + 0.12 * Math.sin(wall * 6);
      this.tmp.compose(this.v.set(P.x, P.ground + 0.02, P.z), this.q.identity(), this.s.set(P.scale * pul, 1, P.scale * pul));
      M.ring.setMatrixAt(i, this.tmp);
    } else M.ring.setMatrixAt(i, ZERO);
    if (P.shield) { this.tmp.compose(this.v.set(P.x, P.y, P.z), this.q.identity(), this.s.setScalar(P.scale * (1 + 0.03 * Math.sin(wall * 4 + i)))); M.bubble.setMatrixAt(i, this.tmp); }
    else M.bubble.setMatrixAt(i, ZERO);
    if (P.skip) { this.e.set(0, wall * 3, 0); this.q.setFromEuler(this.e); this.tmp.compose(this.v.set(P.x, P.y, P.z), this.q, this.s.setScalar(P.scale)); M.halo.setMatrixAt(i, this.tmp); }
    else M.halo.setMatrixAt(i, ZERO);
  }

  commit() {
    for (const m of Object.values(this.meshes)) m.instanceMatrix.needsUpdate = true;
    for (const m of this.crestMesh) m.instanceMatrix.needsUpdate = true;
  }
  dispose() {
    this.geos.forEach((g) => g.dispose()); this.mats.forEach((m) => m.dispose()); this.disposeTex.forEach((t) => t.dispose());
    for (const m of [...Object.values(this.meshes), ...this.crestMesh]) m.dispose();
  }
}
