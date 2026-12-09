/**
 * Prism Circuit pooled effect layer: three instanced meshes (flat shockwave rings, camera facing glow orbs and speed
 * streaks) refilled every frame from the events around presentation time, so live, replay, pause and seek always show
 * the same burst. Alpha is folded into the additive colour; nothing allocates per frame.
 */
import * as THREE from 'three';
import { glowTex } from '../../three/materials';

const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

export class FxLayer {
  readonly group = new THREE.Group();
  private rings: THREE.InstancedMesh;
  private glows: THREE.InstancedMesh;
  private streaks: THREE.InstancedMesh;
  private nr = 0; private ng = 0; private ns = 0;
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private qc = new THREE.Quaternion(); private v = new THREE.Vector3(); private s = new THREE.Vector3(); private c = new THREE.Color();
  private up = new THREE.Vector3(0, 1, 0);
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];
  private streakTex: THREE.CanvasTexture;
  constructor(maxRings = 24, maxGlows = 160, maxStreaks = 96) {
    const add = (o: { blending: THREE.Blending; map?: THREE.Texture }) => {
      const mat = new THREE.MeshBasicMaterial({ ...o, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
      this.mats.push(mat); return mat;
    };
    const rg = new THREE.RingGeometry(0.86, 1, 48); rg.rotateX(-Math.PI / 2); this.geos.push(rg);
    this.rings = new THREE.InstancedMesh(rg, add({ blending: THREE.AdditiveBlending }), maxRings);
    const gg = new THREE.PlaneGeometry(1, 1); this.geos.push(gg);
    this.glows = new THREE.InstancedMesh(gg, add({ blending: THREE.AdditiveBlending, map: glowTex() }), maxGlows);
    const c = document.createElement('canvas'); c.width = 64; c.height = 8;
    const g = c.getContext('2d')!;
    const gr = g.createLinearGradient(0, 0, 64, 0); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.75, 'rgba(255,255,255,0.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 8);
    this.streakTex = new THREE.CanvasTexture(c);
    const sg = new THREE.PlaneGeometry(1, 1); sg.rotateX(-Math.PI / 2); sg.rotateY(-Math.PI / 2); this.geos.push(sg);
    this.streaks = new THREE.InstancedMesh(sg, add({ blending: THREE.AdditiveBlending, map: this.streakTex }), maxStreaks);
    for (const im of [this.rings, this.glows, this.streaks]) {
      im.frustumCulled = false;
      for (let i = 0; i < im.count; i++) { im.setMatrixAt(i, ZERO); im.setColorAt(i, this.c.set('#ffffff')); }
      this.group.add(im);
    }
    this.rings.renderOrder = 9; this.streaks.renderOrder = 9; this.glows.renderOrder = 12;
  }
  begin(cam: THREE.Camera | null) { this.nr = this.ng = this.ns = 0; if (cam) this.qc.copy(cam.quaternion); }
  /** flat ring on the deck: radius r, line thickness scales with r */
  ring(x: number, y: number, z: number, r: number, col: THREE.Color | string, a: number) {
    if (this.nr >= this.rings.count || a <= 0.01) return;
    this.m.compose(this.v.set(x, y, z), this.q.identity(), this.s.set(r, 1, r));
    this.rings.setMatrixAt(this.nr, this.m); this.rings.setColorAt(this.nr, this.c.set(col as THREE.Color).multiplyScalar(a)); this.nr++;
  }
  /** camera facing glow orb */
  glow(x: number, y: number, z: number, size: number, col: THREE.Color | string, a: number) {
    if (this.ng >= this.glows.count || a <= 0.01) return;
    this.m.compose(this.v.set(x, y, z), this.qc, this.s.set(size, size, 1));
    this.glows.setMatrixAt(this.ng, this.m); this.glows.setColorAt(this.ng, this.c.set(col as THREE.Color).multiplyScalar(a)); this.ng++;
  }
  /** horizontal speed streak along yaw, its bright head at (x, y, z) */
  streak(x: number, y: number, z: number, yaw: number, len: number, w: number, col: THREE.Color | string, a: number) {
    if (this.ns >= this.streaks.count || a <= 0.01) return;
    this.q.setFromAxisAngle(this.up, yaw);
    this.v.set(x - Math.sin(yaw) * len * 0.5, y, z - Math.cos(yaw) * len * 0.5);
    this.m.compose(this.v, this.q, this.s.set(w, 1, len));
    this.streaks.setMatrixAt(this.ns, this.m); this.streaks.setColorAt(this.ns, this.c.set(col as THREE.Color).multiplyScalar(a)); this.ns++;
  }
  private last = [0, 0, 0];
  private flush(im: THREE.InstancedMesh, n: number, k: number) {
    for (let i = n; i < this.last[k]; i++) im.setMatrixAt(i, ZERO);
    this.last[k] = n;
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
  }
  end() { this.flush(this.rings, this.nr, 0); this.flush(this.glows, this.ng, 1); this.flush(this.streaks, this.ns, 2); }
  dispose() { this.geos.forEach((g) => g.dispose()); this.mats.forEach((m) => m.dispose()); this.streakTex.dispose(); for (const im of [this.rings, this.glows, this.streaks]) im.dispose(); }
}
