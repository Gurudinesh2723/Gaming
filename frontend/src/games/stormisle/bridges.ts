/**
 * Bridges of one board: every plank of every bridge is one instance of a single InstancedMesh, posts another, the
 * rails one LineSegments buffer (three draw calls per board). When an island collapses its bridges shed their planks
 * into the void; the fall is a pure function of the time since the collapse, so seeking always agrees.
 */
import * as THREE from 'three';
import type { SiBridge, SiMapKind } from '@vortrix/sim';
import type { IsleLook } from './looks';
import { tintMaterial, type ZoneUniforms } from './stormTint';

const STEP = 1.05;
const O = new THREE.Object3D();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

interface Span { b: SiBridge; first: number; count: number; post0: number; rail0: number; rails: number; state: number }

export class Bridges {
  readonly group = new THREE.Group();
  private planks: THREE.InstancedMesh;
  private posts: THREE.InstancedMesh;
  private rails: THREE.LineSegments;
  private railPos: Float32Array;
  private railBase: Float32Array;
  private spans: Span[] = [];
  private mats: THREE.Material[] = [];
  private geos: THREE.BufferGeometry[] = [];

  constructor(bridges: SiBridge[], kind: SiMapKind, look: IsleLook, U: ZoneUniforms) {
    let nPlanks = 0;
    for (const b of bridges) nPlanks += Math.max(2, Math.ceil(Math.hypot(b.bx - b.ax, b.bz - b.az) / STEP));
    const plankGeo = new THREE.BoxGeometry(STEP * 0.86, 0.22, 1);
    const postGeo = new THREE.CylinderGeometry(0.16, 0.2, 1, 6);
    this.geos.push(plankGeo, postGeo);
    const wood = kind === 'frozen-citadel' ? '#a8c8e0' : kind === 'desert-mesa' ? '#8a6040' : look.wood;
    const pm = new THREE.MeshStandardMaterial({ color: wood, roughness: 0.85, metalness: 0.05, flatShading: true });
    const qm = new THREE.MeshStandardMaterial({ color: kind === 'frozen-citadel' ? '#5e6f88' : '#5a3e28', roughness: 0.8 });
    const lm = new THREE.LineBasicMaterial({ color: kind === 'frozen-citadel' ? '#cfe8ff' : '#d8c8a0', transparent: true, opacity: 0.85 });
    this.mats.push(pm, qm, lm);
    tintMaterial(pm, U); tintMaterial(qm, U);
    this.planks = new THREE.InstancedMesh(plankGeo, pm, Math.max(1, nPlanks));
    this.posts = new THREE.InstancedMesh(postGeo, qm, Math.max(1, bridges.length * 4));
    const railSegs = bridges.length * 2 * 8;
    this.railPos = new Float32Array(Math.max(1, railSegs) * 6);
    let pi = 0, qi = 0, ri = 0;
    for (const b of bridges) {
      const len = Math.hypot(b.bx - b.ax, b.bz - b.az);
      const count = Math.max(2, Math.ceil(len / STEP));
      const yaw = Math.atan2(b.bz - b.az, b.bx - b.ax);
      const pitch = Math.atan2(b.by - b.ay, len);
      const span: Span = { b, first: pi, count, post0: qi, rail0: ri, rails: 16, state: -1 };
      for (let k = 0; k < count; k++) {
        const u = (k + 0.5) / count;
        O.position.set(b.ax + (b.bx - b.ax) * u, b.ay + (b.by - b.ay) * u - 0.11, b.az + (b.bz - b.az) * u);
        O.rotation.set(0, -yaw, pitch, 'YXZ');
        O.scale.set(1, 1, b.w * (0.92 + ((k * 7) % 5) * 0.02));
        O.updateMatrix();
        this.planks.setMatrixAt(pi++, O.matrix);
      }
      const nx = -Math.sin(yaw), nz = Math.cos(yaw), hw = b.w / 2 + 0.1;
      for (const [u, s] of [[0, 1], [0, -1], [1, 1], [1, -1]] as const) {
        O.position.set(b.ax + (b.bx - b.ax) * u + nx * hw * s, b.ay + (b.by - b.ay) * u + 0.7, b.az + (b.bz - b.az) * u + nz * hw * s);
        O.rotation.set(0, 0, 0); O.scale.set(1, 1.6, 1); O.updateMatrix();
        this.posts.setMatrixAt(qi++, O.matrix);
      }
      // two rails, eight segments each, sagging a little between the posts
      for (const s of [1, -1]) for (let k = 0; k < 8; k++) {
        const u0 = k / 8, u1 = (k + 1) / 8;
        const sag = (u: number) => Math.sin(u * Math.PI) * Math.min(1.2, len * 0.03);
        const o = ri * 6;
        this.railPos.set([b.ax + (b.bx - b.ax) * u0 + nx * hw * s, b.ay + (b.by - b.ay) * u0 + 1.4 - sag(u0), b.az + (b.bz - b.az) * u0 + nz * hw * s,
          b.ax + (b.bx - b.ax) * u1 + nx * hw * s, b.ay + (b.by - b.ay) * u1 + 1.4 - sag(u1), b.az + (b.bz - b.az) * u1 + nz * hw * s], o);
        ri++;
      }
      this.spans.push(span);
    }
    this.railBase = this.railPos.slice();
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.BufferAttribute(this.railPos, 3));
    this.geos.push(rg);
    this.rails = new THREE.LineSegments(rg, lm);
    this.base = new Float32Array(this.planks.instanceMatrix.array);
    this.postBase = new Float32Array(this.posts.instanceMatrix.array);
    this.group.add(this.planks, this.posts, this.rails);
  }
  private base: Float32Array;
  private postBase: Float32Array;

  /** collapsed: bridge id to match time of its collapse; t: presentation time */
  update(collapsedAt: Map<number, number>, t: number) {
    let dirty = false, railDirty = false;
    for (const s of this.spans) {
      const ct = collapsedAt.get(s.b.id);
      const age = ct === undefined ? -1 : t - ct;
      const state = age < 0 ? 0 : age > 6 ? 2 : 1;
      if (state === s.state && state !== 1) continue;
      s.state = state;
      dirty = true;
      const arr = this.planks.instanceMatrix.array as Float32Array;
      for (let k = 0; k < s.count; k++) {
        const i = s.first + k;
        if (state === 0) { arr.set(this.base.subarray(i * 16, i * 16 + 16), i * 16); continue; }
        if (state === 2) { this.planks.setMatrixAt(i, ZERO); continue; }
        const delay = ((k * 37) % 11) / 11 * 0.8, a = Math.max(0, age - delay);
        O.matrix.fromArray(this.base, i * 16);
        O.matrix.decompose(O.position, O.quaternion, O.scale);
        O.position.y -= 4.9 * a * a;
        O.rotateX(a * (k % 2 ? 1.3 : -1.1)); O.rotateY(a * 0.7);
        O.updateMatrix();
        this.planks.setMatrixAt(i, O.matrix);
      }
      const parr = this.posts.instanceMatrix.array as Float32Array;
      for (let k = 0; k < 4; k++) { const i = s.post0 + k; if (state === 0) parr.set(this.postBase.subarray(i * 16, i * 16 + 16), i * 16); else this.posts.setMatrixAt(i, ZERO); }
      for (let k = 0; k < s.rails; k++) {
        const o = (s.rail0 + k) * 6;
        for (let j = 0; j < 6; j++) this.railPos[o + j] = state === 0 ? this.railBase[o + j] : 0;
      }
      railDirty = true;
    }
    if (dirty) { this.planks.instanceMatrix.needsUpdate = true; this.posts.instanceMatrix.needsUpdate = true; }
    if (railDirty) this.rails.geometry.getAttribute('position').needsUpdate = true;
  }

  dispose() { for (const g of this.geos) g.dispose(); for (const m of this.mats) m.dispose(); this.planks.dispose(); this.posts.dispose(); }
}
