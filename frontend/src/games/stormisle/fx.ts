/**
 * Pooled Storm Isle effects (no allocations after construction): tracer bolts (instanced stretched boxes tinted per
 * weapon), expanding rings (scanner pulses, elimination shock rings, landing puffs, supply landings), elimination
 * light pillars and grapple lines. Everything ages on presentation time and is dropped on a seek.
 */
import * as THREE from 'three';

const MAXT = 220, MAXR = 24, MAXP = 16, MAXG = 24;
const O = new THREE.Object3D();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const CC = new THREE.Color();
export const WEAPON_FX = [new THREE.Color('#ffffff'), new THREE.Color('#5cf2ff'), new THREE.Color('#ff9a3d'), new THREE.Color('#c79bff'), new THREE.Color('#9ff6ff')];

interface Tracer { on: boolean; t0: number; life: number; a: THREE.Vector3; b: THREE.Vector3; w: number }
interface Ring { c: THREE.Color; on: boolean; t0: number; life: number; x: number; y: number; z: number; r: number }
interface Pillar { c: THREE.Color; on: boolean; t0: number; x: number; y: number; z: number }
interface Grap { on: boolean; t0: number; dur: number; slot: number; x: number; y: number; z: number }

export class Fx {
  readonly group = new THREE.Group();
  private tr: THREE.InstancedMesh;
  private ring: THREE.InstancedMesh;
  private pil: THREE.InstancedMesh;
  private lines: THREE.LineSegments;
  private T: Tracer[] = [];
  private R: Ring[] = [];
  private P: Pillar[] = [];
  private G: Grap[] = [];
  private ti = 0; private ri = 0; private pi = 0; private gi = 0;
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];
  private lp: Float32Array;

  constructor() {
    const tg = new THREE.BoxGeometry(1, 1, 1); tg.translate(0, 0, 0.5);
    const rg = new THREE.RingGeometry(0.9, 1, 48, 1); rg.rotateX(-Math.PI / 2);
    const pg = new THREE.CylinderGeometry(1, 1.4, 40, 16, 1, true); pg.translate(0, 20, 0);
    const add = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const ringM = add.clone(); ringM.side = THREE.DoubleSide;
    const pilM = add.clone(); pilM.side = THREE.DoubleSide; pilM.opacity = 0.6;
    const lm = new THREE.LineBasicMaterial({ color: '#FFB23F', transparent: true, opacity: 0.95, toneMapped: false });
    this.geos.push(tg, rg, pg); this.mats.push(add, ringM, pilM, lm);
    this.tr = new THREE.InstancedMesh(tg, add, MAXT);
    this.ring = new THREE.InstancedMesh(rg, ringM, MAXR);
    this.pil = new THREE.InstancedMesh(pg, pilM, MAXP);
    for (const m of [this.tr, this.ring, this.pil]) { m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.renderOrder = 9; }
    for (let i = 0; i < MAXT; i++) { this.tr.setMatrixAt(i, ZERO); this.tr.setColorAt(i, WEAPON_FX[1]); this.T.push({ on: false, t0: 0, life: 0, a: new THREE.Vector3(), b: new THREE.Vector3(), w: 0 }); }
    for (let i = 0; i < MAXR; i++) { this.ring.setMatrixAt(i, ZERO); this.ring.setColorAt(i, WEAPON_FX[0]); this.R.push({ c: new THREE.Color(), on: false, t0: 0, life: 0, x: 0, y: 0, z: 0, r: 0 }); }
    for (let i = 0; i < MAXP; i++) { this.pil.setMatrixAt(i, ZERO); this.pil.setColorAt(i, WEAPON_FX[0]); this.P.push({ c: new THREE.Color(), on: false, t0: 0, x: 0, y: 0, z: 0 }); }
    for (let i = 0; i < MAXG; i++) this.G.push({ on: false, t0: 0, dur: 0, slot: -1, x: 0, y: 0, z: 0 });
    this.lp = new Float32Array(MAXG * 6);
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.BufferAttribute(this.lp, 3)); this.geos.push(lg);
    this.lines = new THREE.LineSegments(lg, lm); this.lines.frustumCulled = false;
    this.group.add(this.tr, this.ring, this.pil, this.lines);
  }

  tracer(a: THREE.Vector3, b: THREE.Vector3, w: number, t: number) {
    const k = this.ti++ % MAXT, s = this.T[k];
    s.on = true; s.t0 = t; s.life = w === 3 ? 0.45 : w === 2 ? 0.16 : 0.12; s.a.copy(a); s.b.copy(b); s.w = w;
    this.tr.setColorAt(k, WEAPON_FX[w] ?? WEAPON_FX[1]); this.tr.instanceColor!.needsUpdate = true;
  }
  ringAt(x: number, y: number, z: number, r: number, life: number, color: THREE.Color, t: number) {
    const k = this.ri++ % MAXR, s = this.R[k];
    s.on = true; s.t0 = t; s.life = life; s.x = x; s.y = y; s.z = z; s.r = r; s.c.copy(color);
  }
  pillar(x: number, y: number, z: number, color: THREE.Color, t: number) {
    const k = this.pi++ % MAXP, s = this.P[k];
    s.on = true; s.t0 = t; s.x = x; s.y = y; s.z = z; s.c.copy(color);
  }
  grapple(slot: number, x: number, y: number, z: number, dur: number, t: number) {
    const s = this.G[this.gi++ % MAXG];
    s.on = true; s.t0 = t; s.dur = dur; s.slot = slot; s.x = x; s.y = y; s.z = z;
  }
  clear() { for (const s of this.T) s.on = false; for (const s of this.R) s.on = false; for (const s of this.P) s.on = false; for (const s of this.G) s.on = false; }

  update(t: number, pos: (slot: number, out: THREE.Vector3) => boolean) {
    for (let k = 0; k < MAXT; k++) {
      const s = this.T[k];
      if (!s.on) continue;
      const age = t - s.t0;
      if (age < 0 || age > s.life) { s.on = false; this.tr.setMatrixAt(k, ZERO); continue; }
      const u = age / s.life, len = s.a.distanceTo(s.b);
      // a short bolt travelling from the muzzle to the target (rails draw the whole beam and fade)
      const head = s.w === 3 ? 1 : Math.min(1, u * 1.6), tail = s.w === 3 ? 0 : Math.max(0, head - 0.35);
      O.position.lerpVectors(s.a, s.b, tail);
      O.lookAt(s.b);
      const th = s.w === 3 ? 0.22 * (1 - u) + 0.04 : s.w === 2 ? 0.16 : 0.09;
      O.scale.set(th, th, Math.max(0.01, len * (head - tail)));
      O.updateMatrix();
      this.tr.setMatrixAt(k, O.matrix);
    }
    for (let k = 0; k < MAXR; k++) {
      const s = this.R[k];
      if (!s.on) continue;
      const age = t - s.t0;
      if (age < 0 || age > s.life) { s.on = false; this.ring.setMatrixAt(k, ZERO); continue; }
      const u = age / s.life, e = 1 - (1 - u) * (1 - u);
      O.position.set(s.x, s.y, s.z); O.rotation.set(0, 0, 0); O.scale.set(s.r * e, 1, s.r * e); O.updateMatrix();
      this.ring.setMatrixAt(k, O.matrix);
      this.ring.setColorAt(k, CC.copy(s.c).multiplyScalar((1 - u) * 1.6));
    }
    for (let k = 0; k < MAXP; k++) {
      const s = this.P[k];
      if (!s.on) continue;
      const age = t - s.t0;
      if (age < 0 || age > 1.4) { s.on = false; this.pil.setMatrixAt(k, ZERO); continue; }
      const u = age / 1.4;
      O.position.set(s.x, s.y, s.z); O.rotation.set(0, 0, 0); O.scale.set(0.6 + u * 1.6, 1 - u * 0.3, 0.6 + u * 1.6); O.updateMatrix();
      this.pil.setMatrixAt(k, O.matrix);
      this.pil.setColorAt(k, CC.copy(s.c).multiplyScalar(1 - u));
    }
    const p = TMP;
    for (let k = 0; k < MAXG; k++) {
      const s = this.G[k], o = k * 6;
      const age = t - s.t0;
      if (!s.on || age < 0 || age > s.dur + 0.2 || !pos(s.slot, p)) { s.on = false; this.lp.fill(0, o, o + 6); continue; }
      this.lp[o] = p.x; this.lp[o + 1] = p.y + 1.6; this.lp[o + 2] = p.z; this.lp[o + 3] = s.x; this.lp[o + 4] = s.y; this.lp[o + 5] = s.z;
    }
    this.lines.geometry.getAttribute('position').needsUpdate = true;
    this.tr.instanceMatrix.needsUpdate = true; this.ring.instanceMatrix.needsUpdate = true; this.pil.instanceMatrix.needsUpdate = true;
    this.ring.instanceColor!.needsUpdate = true; this.pil.instanceColor!.needsUpdate = true;
  }

  dispose() { for (const g of this.geos) g.dispose(); for (const m of this.mats) m.dispose(); this.tr.dispose(); this.ring.dispose(); this.pil.dispose(); }
}
const TMP = new THREE.Vector3();
