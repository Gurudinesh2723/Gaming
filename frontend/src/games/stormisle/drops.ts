/**
 * Supply drops and the vault of one board. A supply drop is announced with a beacon column and a ground marker, falls
 * under a striped canopy for 15 s, lands with its beacon still burning until someone cracks it open. The vault is a
 * ring of storm pylons round an armoured dome whose four petals unfold when it opens in storm phase 4.
 * Everything is a pure function of presentation time and the tracker, so seeks agree.
 */
import * as THREE from 'three';
import type { BoardInfo } from './boards';
import type { BoardTrack } from './track';

const FALL_FROM = 140;

interface Drop { id: number; root: THREE.Group; crate: THREE.Group; chute: THREE.Group; beam: THREE.Mesh; marker: THREE.Mesh; lid: THREE.Mesh }

export class Drops {
  readonly group = new THREE.Group();
  private drops: Drop[] = [];
  vault: THREE.Group | null = null;
  private petals: THREE.Object3D[] = [];
  private vaultGlow: THREE.Mesh | null = null;
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];

  constructor(private info: BoardInfo) {
    const g = <T extends THREE.BufferGeometry>(x: T) => { this.geos.push(x); return x; };
    const m = <T extends THREE.Material>(x: T) => { this.mats.push(x); return x; };
    const crateM = m(new THREE.MeshStandardMaterial({ color: '#2a3140', roughness: 0.4, metalness: 0.7 }));
    const goldM = m(new THREE.MeshStandardMaterial({ color: '#FFB23F', roughness: 0.3, metalness: 0.8, emissive: '#ff8a1a', emissiveIntensity: 0.6 }));
    const chuteA = m(new THREE.MeshStandardMaterial({ color: '#FFB23F', roughness: 0.7, side: THREE.DoubleSide }));
    const chuteB = m(new THREE.MeshStandardMaterial({ color: '#3FA9FF', roughness: 0.7, side: THREE.DoubleSide }));
    const beamM = m(new THREE.MeshBasicMaterial({ color: '#FFB23F', transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
    const markM = m(new THREE.MeshBasicMaterial({ color: '#FFB23F', transparent: true, opacity: 0.7, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
    const lineM = m(new THREE.LineBasicMaterial({ color: '#e8ecf2' }));
    const crateG = g(new THREE.BoxGeometry(2.4, 1.8, 2.4)); crateG.translate(0, 0.9, 0);
    const bandG = g(new THREE.BoxGeometry(2.5, 0.35, 2.5));
    const lidG = g(new THREE.BoxGeometry(2.5, 0.3, 2.5)); lidG.translate(0, 0.15, 1.25);
    const beamG = g(new THREE.CylinderGeometry(1.2, 2.2, 220, 16, 1, true)); beamG.translate(0, 110, 0);
    const markG = g(new THREE.RingGeometry(5, 6.2, 48)); markG.rotateX(-Math.PI / 2);
    for (const s of info.supplies) {
      const root = new THREE.Group();
      root.position.set(s.x, s.y, s.z);
      const crate = new THREE.Group();
      crate.add(new THREE.Mesh(crateG, crateM));
      for (const y of [0.3, 1.5]) { const b = new THREE.Mesh(bandG, goldM); b.position.y = y; crate.add(b); }
      const lid = new THREE.Mesh(lidG, goldM); lid.position.set(0, 1.8, -1.25); crate.add(lid);
      const chute = new THREE.Group();
      for (let k = 0; k < 8; k++) {
        const panel = new THREE.Mesh(g(new THREE.SphereGeometry(7, 4, 6, (k * Math.PI) / 4, Math.PI / 4, 0, Math.PI / 2.6)), k % 2 ? chuteA : chuteB);
        panel.scale.y = 0.55; panel.position.y = 12; chute.add(panel);
      }
      const lines = new Float32Array(8 * 6);
      for (let k = 0; k < 8; k++) { const a = (k * Math.PI) / 4; lines.set([0, 1.8, 0, Math.cos(a) * 6.2, 12.8, Math.sin(a) * 6.2], k * 6); }
      const lg = g(new THREE.BufferGeometry()); lg.setAttribute('position', new THREE.BufferAttribute(lines, 3));
      chute.add(new THREE.LineSegments(lg, lineM));
      crate.add(chute);
      const beam = new THREE.Mesh(beamG, beamM); beam.renderOrder = 7;
      const marker = new THREE.Mesh(markG, markM); marker.position.y = 0.3;
      root.add(crate, beam, marker);
      root.visible = false;
      this.group.add(root);
      this.drops.push({ id: s.id, root, crate, chute, beam, marker, lid });
    }
    // the vault
    const v = info.map.vault;
    if (v) {
      const vg = new THREE.Group();
      vg.position.set(v.x, v.y, v.z);
      const steel = m(new THREE.MeshStandardMaterial({ color: '#3a4456', roughness: 0.35, metalness: 0.85 }));
      const base = new THREE.Mesh(g(new THREE.CylinderGeometry(6.5, 7.2, 0.8, 32)), steel); base.position.y = 0.4; vg.add(base);
      const ring = new THREE.Mesh(g(new THREE.TorusGeometry(6.6, 0.22, 6, 48)), goldM); ring.rotation.x = Math.PI / 2; ring.position.y = 0.85; vg.add(ring);
      for (let k = 0; k < 6; k++) {
        const a = (k * Math.PI) / 3;
        const p = new THREE.Mesh(g(new THREE.BoxGeometry(0.8, 6, 0.8)), steel); p.position.set(Math.cos(a) * 9, 3, Math.sin(a) * 9); vg.add(p);
        const cap = new THREE.Mesh(g(new THREE.OctahedronGeometry(0.7)), goldM); cap.position.set(Math.cos(a) * 9, 6.6, Math.sin(a) * 9); vg.add(cap);
      }
      for (let k = 0; k < 4; k++) {
        const hinge = new THREE.Object3D(); hinge.rotation.y = (k * Math.PI) / 2; hinge.position.y = 0.8;
        const arm = new THREE.Object3D(); arm.position.x = 4.6; hinge.add(arm);
        const petal = new THREE.Mesh(g(new THREE.SphereGeometry(4.8, 10, 8, Math.PI * 0.75, Math.PI / 2, 0, Math.PI / 2)), steel);
        petal.position.x = -4.6; arm.add(petal);
        vg.add(hinge); this.petals.push(arm);
      }
      this.vaultGlow = new THREE.Mesh(g(new THREE.CylinderGeometry(2.5, 3.5, 60, 20, 1, true)), m(beamM.clone()));
      this.vaultGlow.geometry.translate(0, 30, 0);
      this.vaultGlow.renderOrder = 7;
      vg.add(this.vaultGlow);
      this.vault = vg;
      this.group.add(vg);
    }
  }

  update(T: BoardTrack, t: number, wall: number) {
    for (const d of this.drops) {
      const a = T.supplyAnnounced.get(d.id);
      const opened = T.opened.get(d.id);
      const gone = opened !== undefined && t - opened > 1.2;
      d.root.visible = !!a && !gone;
      if (!a || gone) continue;
      const left = a.land - t;
      const falling = left > 0;
      d.crate.position.y = falling ? Math.min(FALL_FROM, left * (FALL_FROM / 15)) : 0;
      d.crate.rotation.y = falling ? Math.sin(wall * 0.7 + d.id) * 0.3 : 0;
      d.crate.rotation.z = falling ? Math.sin(wall * 1.3 + d.id) * 0.06 : 0;
      d.chute.visible = falling || -left < 1.5;
      d.chute.scale.setScalar(falling ? 1 : Math.max(0.01, 1 + left / 1.5));
      d.chute.position.y = falling ? 0 : left * 3;
      d.lid.rotation.x = opened !== undefined ? -Math.min(1, (t - opened) / 0.5) * 2 : 0;
      d.beam.visible = opened === undefined;
      (d.beam.material as THREE.MeshBasicMaterial).opacity = 0.22 + Math.sin(wall * 5) * 0.1;
      d.marker.visible = falling;
      d.marker.scale.setScalar(1 + ((wall * 0.6) % 1) * 0.4);
    }
    if (this.vault) {
      const vt = T.vault;
      const u = vt === null ? 0 : Math.min(1, Math.max(0, (t - vt) / 2.5));
      const e = u * u * (3 - 2 * u);
      for (const p of this.petals) p.rotation.z = -e * 1.9;
      const looted = T.opened.has(this.info.vault.id);
      if (this.vaultGlow) { this.vaultGlow.visible = u > 0 && !looted; this.vaultGlow.scale.set(0.6 + e * 0.6, e, 0.6 + e * 0.6); }
    }
  }

  dispose() { for (const g of this.geos) g.dispose(); for (const m of this.mats) m.dispose(); }
}
