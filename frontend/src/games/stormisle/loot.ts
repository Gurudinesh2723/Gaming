/**
 * Loot chests of one board, fully instanced: chest bodies, lids (they swing open when looted) and a light column
 * tinted by tier (common silver, rare storm blue, gold amber) that goes out once the chest is empty. Caches dropped
 * by fallen agents are a pooled instanced set. Chests on a collapsed island fall with it (they are hidden).
 */
import * as THREE from 'three';
import type { ChestInfo } from './boards';
import type { BoardTrack } from './track';

const TIER = ['#c9d2de', '#c9d2de', '#3FA9FF', '#FFB23F'].map((h) => new THREE.Color(h));
const O = new THREE.Object3D();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const MAX_CACHE = 140;

export class Chests {
  readonly group = new THREE.Group();
  private body: THREE.InstancedMesh;
  private lid: THREE.InstancedMesh;
  private beam: THREE.InstancedMesh;
  private cache: THREE.InstancedMesh;
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];
  private ver = -1;
  private open: number[];

  constructor(private chests: ChestInfo[], private islandOf: (id: number) => number) {
    const n = Math.max(1, chests.length);
    const bg = new THREE.BoxGeometry(1.4, 0.75, 0.9); bg.translate(0, 0.375, 0);
    const lg = new THREE.BoxGeometry(1.46, 0.22, 0.96); lg.translate(0, 0.11, 0.48);
    const beamG = new THREE.CylinderGeometry(0.25, 0.9, 9, 10, 1, true); beamG.translate(0, 4.5, 0);
    const cg = new THREE.IcosahedronGeometry(0.55, 0);
    this.geos.push(bg, lg, beamG, cg);
    const bm = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.4, metalness: 0.6, emissive: '#ffffff', emissiveIntensity: 0.15 });
    const lm = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.3, metalness: 0.7 });
    const beamM = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    const cm = new THREE.MeshStandardMaterial({ color: '#ffd27a', emissive: '#ff9a2a', emissiveIntensity: 0.9, roughness: 0.4, flatShading: true });
    this.mats.push(bm, lm, beamM, cm);
    this.body = new THREE.InstancedMesh(bg, bm, n);
    this.lid = new THREE.InstancedMesh(lg, lm, n);
    this.beam = new THREE.InstancedMesh(beamG, beamM, n);
    this.beam.renderOrder = 7;
    this.cache = new THREE.InstancedMesh(cg, cm, MAX_CACHE);
    this.open = chests.map(() => 0);
    chests.forEach((c, i) => {
      const col = TIER[c.tier] ?? TIER[1];
      this.body.setColorAt(i, new THREE.Color('#2a3140').lerp(col, 0.62));
      this.lid.setColorAt(i, col);
      this.beam.setColorAt(i, col.clone().multiplyScalar(c.tier === 3 ? 1.4 : 1));
    });
    for (let i = 0; i < MAX_CACHE; i++) this.cache.setMatrixAt(i, ZERO);
    this.group.add(this.body, this.lid, this.beam, this.cache);
    for (const m of [this.body, this.lid, this.beam, this.cache]) m.frustumCulled = false;
  }

  /** re pose chests whose state changed (seek safe: driven from the tracker) */
  update(T: BoardTrack, t: number, wall: number, islandGone: (island: number) => boolean) {
    const live = T.opened.size + T.collapsed.size * 1000 + T.caches.length * 7;
    let anim = false;
    for (let i = 0; i < this.chests.length; i++) {
      const c = this.chests[i];
      const ot = T.opened.get(c.id);
      const age = ot === undefined ? -1 : t - ot;
      if (age >= 0 && age < 0.8) anim = true;
    }
    if (live !== this.ver || anim) {
      this.ver = live;
      for (let i = 0; i < this.chests.length; i++) {
        const c = this.chests[i];
        if (islandGone(this.islandOf(i))) { this.body.setMatrixAt(i, ZERO); this.lid.setMatrixAt(i, ZERO); this.beam.setMatrixAt(i, ZERO); continue; }
        const ot = T.opened.get(c.id);
        const age = ot === undefined ? -1 : t - ot;
        const u = age < 0 ? 0 : Math.min(1, age / 0.6);
        this.open[i] = u;
        const yaw = (c.id * 1.7) % (Math.PI * 2);
        O.position.set(c.x, c.y, c.z); O.rotation.set(0, yaw, 0); O.scale.setScalar(1); O.updateMatrix();
        this.body.setMatrixAt(i, O.matrix);
        O.position.set(c.x, c.y + 0.75, c.z); O.translateZ(-0.48); O.rotateX(-u * 1.05); O.updateMatrix();
        this.lid.setMatrixAt(i, O.matrix);
        if (u >= 1) this.beam.setMatrixAt(i, ZERO);
        else { O.position.set(c.x, c.y, c.z); O.rotation.set(0, 0, 0); O.scale.set(1 - u, 1, 1 - u); O.updateMatrix(); this.beam.setMatrixAt(i, O.matrix); }
      }
      let k = 0;
      for (const cc of T.caches) {
        if (k >= MAX_CACHE) break;
        if (T.opened.has(cc.id)) continue;
        O.position.set(cc.x, cc.y + 0.6, cc.z); O.rotation.set(0.4, cc.id, 0.3); O.scale.setScalar(1); O.updateMatrix();
        this.cache.setMatrixAt(k++, O.matrix);
      }
      for (; k < MAX_CACHE; k++) this.cache.setMatrixAt(k, ZERO);
      for (const m of [this.body, this.lid, this.beam, this.cache]) m.instanceMatrix.needsUpdate = true;
    }
    (this.beam.material as THREE.MeshBasicMaterial).opacity = 0.32 + Math.sin(wall * 3) * 0.08;
  }

  dispose() { for (const g of this.geos) g.dispose(); for (const m of this.mats) m.dispose(); for (const m of [this.body, this.lid, this.beam, this.cache]) m.dispose(); }
}
