/**
 * One Storm Isle board in 3D: every island is a group with one merged terrain + props mesh and one glow mesh, plus the
 * bridges, chests, supply drops, vault, storm and the airship. Islands shake with a red warning ring before they
 * crumble, then fall into the void (pure function of time since the collapse, so seeking agrees).
 */
import * as THREE from 'three';
import type { BoardInfo } from './boards';
import { Airship } from './airship';
import { BoardDecor } from './boardDecor';
import { Bridges } from './bridges';
import { Drops } from './drops';
import { Parts, seeded } from './geoKit';
import { islandTerrain, plaza } from './islandGeo';
import { LOOKS, type IsleLook } from './looks';
import { Chests } from './loot';
import { avoidList, coverProps, decor, tower } from './props';
import { StormView } from './storm';
import { tintMaterial, zoneUniforms, type ZoneUniforms } from './stormTint';
import type { BoardTrack } from './track';

interface IsleNode { id: number; group: THREE.Group; x: number; y: number; z: number; r: number; warn: THREE.Mesh | null; state: number }

export class BoardView {
  readonly group = new THREE.Group();
  readonly look: IsleLook;
  readonly storm: StormView;
  readonly airship = new Airship();
  readonly isles: IsleNode[] = [];
  private bridges: Bridges;
  private chests: Chests;
  private drops: Drops;
  private decor: BoardDecor;
  private solidMat: THREE.MeshStandardMaterial;
  private glowMat: THREE.MeshBasicMaterial;
  private warnMat: THREE.MeshBasicMaterial;
  private warnGeo: THREE.RingGeometry;
  private geos: THREE.BufferGeometry[] = [];
  private bridgeAt = new Map<number, number>();
  private islandGone = new Set<number>();
  private lastVer = -1;
  readonly zoneU: ZoneUniforms;

  constructor(readonly info: BoardInfo, readonly offsetX: number, low: boolean, seaR = 2600) {
    const map = info.map, kind = info.kind;
    this.look = LOOKS[kind];
    const look = this.look;
    this.group.position.x = offsetX;
    this.solidMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0.02, flatShading: true });
    this.zoneU = zoneUniforms(look.storm);
    tintMaterial(this.solidMat, this.zoneU);
    this.glowMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    this.glowMat.color.setScalar(1.7);
    this.warnMat = new THREE.MeshBasicMaterial({ color: '#ff3b4a', transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false, toneMapped: false });
    this.warnGeo = new THREE.RingGeometry(0.97, 1.04, 64); this.warnGeo.rotateX(-Math.PI / 2);
    const rnd = seeded((map.seed ^ (info.board * 7919)) >>> 0);
    for (const isl of map.islands) {
      const solid = new Parts(), glow = new Parts();
      islandTerrain(solid, isl, kind, look, rnd, look.seaY);
      plaza(solid, isl, look);
      coverProps(solid, glow, isl, map.cover.filter((c) => c.island === isl.id), kind, look, rnd);
      for (const t of map.towers) if (t.island === isl.id) tower(solid, glow, isl, t, kind, look);
      const avoid = avoidList(isl, map.cover, map.chests, map.towers);
      if (map.vault.island === isl.id) avoid.push({ x: map.vault.x, z: map.vault.z, r: 11 });
      if (isl.role === 'core') avoid.push({ x: isl.x, z: isl.z, r: isl.r * 0.45 });
      decor(solid, glow, isl, kind, look, rnd, avoid, low);
      const g = new THREE.Group();
      g.position.set(isl.x, isl.y, isl.z);
      const sg = solid.merge();
      if (sg) { this.geos.push(sg); g.add(new THREE.Mesh(sg, this.solidMat)); }
      const gg = glow.merge();
      if (gg) { this.geos.push(gg); g.add(new THREE.Mesh(gg, this.glowMat)); }
      this.group.add(g);
      this.isles.push({ id: isl.id, group: g, x: isl.x, y: isl.y, z: isl.z, r: isl.r, warn: null, state: 0 });
    }
    this.bridges = new Bridges(map.bridges, kind, look, this.zoneU);
    const chestIsland = map.chests.map((c) => c.island);
    this.chests = new Chests(map.chests, (i) => chestIsland[i]);
    this.drops = new Drops(info);
    const vi = this.isles.find((n) => n.id === map.vault.island);
    if (vi && this.drops.vault) vi.group.attach(this.drops.vault);
    this.decor = new BoardDecor(kind, look, map.R, map.islands, map.seed, low, this.zoneU, seaR);
    this.storm = new StormView(look, map.R, low);
    this.group.add(this.bridges.group, this.chests.group, this.drops.group, this.decor.group, this.storm.group, this.airship.group);
  }

  /** safe circle in scene coordinates for the storm tint (on = 0 before the storm forms) */
  setZone(x: number, z: number, r: number, on: number, wall: number) { this.zoneU.uZone.value.set(x, z, r, on); this.zoneU.uStormT.value = wall; }

  /** island and bridge collapse state, chests, drops (t = presentation time) */
  update(T: BoardTrack, t: number, wall: number, dt: number) {
    if (this.lastVer !== T.collapsed.size) {
      this.lastVer = T.collapsed.size;
      this.bridgeAt.clear();
      for (const [island, ct] of T.collapsed) {
        for (const b of this.info.map.bridges) if (b.a === island || b.b === island) { const o = this.bridgeAt.get(b.id); if (o === undefined || ct < o) this.bridgeAt.set(b.id, ct); }
      }
    }
    this.islandGone.clear();
    for (const n of this.isles) {
      const ct = T.collapsed.get(n.id);
      const age = ct === undefined ? -1 : t - ct;
      const wt = T.warned.get(n.id);
      const warning = ct === undefined || age < 0 ? wt !== undefined && t < wt + 0.5 : false;
      if (age >= 0) this.islandGone.add(n.id);
      if (age < 0 && !warning) {
        if (n.state !== 0) { n.state = 0; n.group.visible = true; n.group.position.set(n.x, n.y, n.z); n.group.rotation.set(0, 0, 0); }
        if (n.warn) n.warn.visible = false;
        continue;
      }
      if (warning) {
        n.state = 1;
        const left = Math.max(0, (wt ?? t) - t), amp = 0.06 + (1 - Math.min(1, left / 12)) * 0.3;
        n.group.position.set(n.x + Math.sin(wall * 37 + n.id) * amp, n.y + Math.sin(wall * 23) * amp * 0.5, n.z + Math.cos(wall * 31 + n.id) * amp);
        if (!n.warn) { n.warn = new THREE.Mesh(this.warnGeo, this.warnMat); n.warn.scale.setScalar(n.r * 1.05); n.warn.position.y = 0.4; n.group.add(n.warn); }
        n.warn.visible = Math.sin(wall * (6 + (1 - left / 12) * 10)) > -0.2;
        continue;
      }
      n.state = 2;
      if (n.warn) n.warn.visible = false;
      n.group.visible = age < 11;
      const dir = n.id % 2 ? 1 : -1;
      n.group.position.set(n.x, n.y - 3 * age * age, n.z);
      n.group.rotation.set(age * 0.05 * dir, 0, age * 0.035 * -dir);
    }
    this.bridges.update(this.bridgeAt, t);
    this.chests.update(T, t, wall, (i) => this.islandGone.has(i));
    this.drops.update(T, t, wall);
    this.decor.update(wall);
    this.warnMat.opacity = 0.55 + Math.sin(wall * 8) * 0.3;
    void dt;
  }

  dispose() {
    for (const g of this.geos) g.dispose();
    this.solidMat.dispose(); this.glowMat.dispose(); this.warnMat.dispose(); this.warnGeo.dispose();
    this.bridges.dispose(); this.chests.dispose(); this.drops.dispose(); this.decor.dispose(); this.storm.dispose(); this.airship.dispose();
  }
}
