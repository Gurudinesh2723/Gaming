/**
 * Smoke clouds (instanced soft puffs that billow out, hang and thin away, driven by the tracker so seeks agree) and
 * the bounty marker: a spinning amber target hologram with a light spike above the marked kill leader of each board.
 */
import * as THREE from 'three';
import type { Smoke } from './track';

const PUFFS = 7, MAXS = 24;
const O = new THREE.Object3D();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

export class SmokeClouds {
  readonly mesh: THREE.InstancedMesh;
  private geo = new THREE.IcosahedronGeometry(1, 1);
  private mat = new THREE.MeshStandardMaterial({ color: '#dfe6ee', roughness: 1, transparent: true, opacity: 0.78, depthWrite: false, flatShading: true });
  constructor() {
    this.mesh = new THREE.InstancedMesh(this.geo, this.mat, PUFFS * MAXS);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    for (let i = 0; i < PUFFS * MAXS; i++) this.mesh.setMatrixAt(i, ZERO);
  }
  /** smokes: tracker list; offset(board) gives the board's scene x */
  update(smokes: Smoke[], t: number, wall: number, offset: (b: number) => number, visible: (b: number) => boolean) {
    let k = 0;
    for (let s = smokes.length - 1; s >= 0 && k < MAXS; s--) {
      const m = smokes[s];
      if (t < m.t || t > m.until + 1.5 || !visible(m.board)) continue;
      const age = t - m.t, grow = Math.min(1, age / 1.2), fade = Math.max(0, Math.min(1, (m.until + 1.5 - t) / 1.5));
      for (let p = 0; p < PUFFS; p++) {
        const a = p * 0.9 + m.x * 0.1, d = p === 0 ? 0 : m.r * 0.55;
        const sz = m.r * (p === 0 ? 0.75 : 0.5) * grow * (0.6 + 0.4 * fade) * (1 + Math.sin(wall * 0.8 + p) * 0.05);
        O.position.set(offset(m.board) + m.x + Math.cos(a) * d * grow, m.y + 1.5 + (p % 3) * 1.6 * grow, m.z + Math.sin(a) * d * grow);
        O.rotation.set(p, wall * 0.1 + p, 0);
        O.scale.set(sz, sz * 0.8, sz);
        O.updateMatrix();
        this.mesh.setMatrixAt(k * PUFFS + p, O.matrix);
      }
      k++;
    }
    for (let j = k * PUFFS; j < MAXS * PUFFS; j++) this.mesh.setMatrixAt(j, ZERO);
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  dispose() { this.geo.dispose(); this.mat.dispose(); this.mesh.dispose(); }
}

export class BountyMarker {
  readonly group = new THREE.Group();
  setColor(c: string) { for (const m of this.mats) (m as THREE.MeshBasicMaterial).color.set(c); }
  private ring: THREE.Mesh;
  private spike: THREE.Mesh;
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];
  constructor() {
    const mat = new THREE.MeshBasicMaterial({ color: '#FFB23F', transparent: true, opacity: 0.95, side: THREE.DoubleSide, toneMapped: false, depthWrite: false });
    const spikeM = new THREE.MeshBasicMaterial({ color: '#FFB23F', transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const rg = new THREE.TorusGeometry(1.4, 0.12, 6, 36);
    const cross = new THREE.BoxGeometry(3.6, 0.14, 0.14);
    const sg = new THREE.CylinderGeometry(0.15, 0.6, 30, 8, 1, true); sg.translate(0, 15, 0);
    this.geos.push(rg, cross, sg); this.mats.push(mat, spikeM);
    this.ring = new THREE.Mesh(rg, mat);
    const c1 = new THREE.Mesh(cross, mat), c2 = new THREE.Mesh(cross, mat); c2.rotation.z = Math.PI / 2;
    this.ring.add(c1, c2);
    this.spike = new THREE.Mesh(sg, spikeM);
    this.group.add(this.ring, this.spike);
    this.group.visible = false;
  }
  update(on: boolean, x: number, y: number, z: number, wall: number, scale: number) {
    this.group.visible = on;
    if (!on) return;
    this.group.position.set(x, y + 4.6, z);
    this.ring.rotation.set(0, wall * 2, 0);
    this.ring.scale.setScalar(scale * (1 + Math.sin(wall * 6) * 0.06));
    this.spike.scale.set(scale, 1, scale);
  }
  dispose() { for (const g of this.geos) g.dispose(); for (const m of this.mats) m.dispose(); }
}
