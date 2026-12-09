/**
 * Prism Circuit light trails: every racer drags a glowing ribbon of its colour that follows its real path over the
 * deck (lane switches, ramps, bumps, the dive through the finish gate) and fades within half a second. One mesh for the
 * whole field: a ring buffer of samples per racer, rebuilt into camera facing quads each frame without allocating.
 */
import * as THREE from 'three';

const M = 22;
const LIFE = 0.55;

export class Trails {
  readonly mesh: THREE.Mesh;
  private pos: Float32Array;
  private col: Float32Array;
  private pts: Float32Array;
  private ts: Float32Array;
  private head: Int32Array;
  private cnt: Int32Array;
  private width: Float32Array;
  private rgb: Float32Array;
  private geo: THREE.BufferGeometry;
  private mat: THREE.MeshBasicMaterial;
  private aPos: THREE.BufferAttribute;
  private aCol: THREE.BufferAttribute;
  constructor(readonly n: number) {
    this.pos = new Float32Array(n * M * 2 * 3);
    this.col = new Float32Array(n * M * 2 * 4);
    this.pts = new Float32Array(n * M * 3);
    this.ts = new Float32Array(n * M);
    this.head = new Int32Array(n);
    this.cnt = new Int32Array(n);
    this.width = new Float32Array(n);
    this.rgb = new Float32Array(n * 3).fill(1);
    const idx: number[] = [];
    for (let i = 0; i < n; i++) for (let k = 0; k < M - 1; k++) {
      const a = (i * M + k) * 2, b = a + 2;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
    this.geo = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3); this.aPos.setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.BufferAttribute(this.col, 4); this.aCol.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', this.aPos); this.geo.setAttribute('color', this.aCol); this.geo.setIndex(idx);
    this.mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 7;
  }
  setColor(i: number, c: THREE.Color) { this.rgb[i * 3] = c.r * 2.2; this.rgb[i * 3 + 1] = c.g * 2.2; this.rgb[i * 3 + 2] = c.b * 2.2; }
  /** racer i is at (x, y, z) now; w = ribbon half width (0 hides new samples), jump = teleport distance that resets */
  feed(i: number, x: number, y: number, z: number, w: number, now: number, spacing: number, jump: number) {
    const P = this.pts, T = this.ts, base = i * M;
    let h = this.head[i];
    if (this.cnt[i] === 0) { P[(base + h) * 3] = x; P[(base + h) * 3 + 1] = y; P[(base + h) * 3 + 2] = z; T[base + h] = now; this.cnt[i] = 1; this.width[i] = w; return; }
    const hx = P[(base + h) * 3], hy = P[(base + h) * 3 + 1], hz = P[(base + h) * 3 + 2];
    const pv = (h + M - 1) % M;
    const d = Math.hypot(x - hx, y - hy, z - hz);
    if (d > jump) { this.cnt[i] = 0; this.feed(i, x, y, z, w, now, spacing, jump); return; }
    const dp = this.cnt[i] > 1 ? Math.hypot(x - P[(base + pv) * 3], y - P[(base + pv) * 3 + 1], z - P[(base + pv) * 3 + 2]) : d;
    if (dp > spacing) { h = (h + 1) % M; this.head[i] = h; this.cnt[i] = Math.min(M, this.cnt[i] + 1); }
    if (d > 1e-4 || dp > spacing) { P[(base + h) * 3] = x; P[(base + h) * 3 + 1] = y; P[(base + h) * 3 + 2] = z; T[base + h] = now; }
    this.width[i] += (w - this.width[i]) * 0.25;
  }
  hide(i: number) { this.cnt[i] = 0; }
  /** rebuilds the ribbons facing the camera */
  commit(cam: THREE.Vector3, now: number) {
    const P = this.pts, T = this.ts, V = this.pos, C = this.col;
    for (let i = 0; i < this.n; i++) {
      const base = i * M, h = this.head[i], c = this.cnt[i], w0 = this.width[i];
      const r = this.rgb[i * 3], g = this.rgb[i * 3 + 1], b = this.rgb[i * 3 + 2];
      for (let k = 0; k < M; k++) {
        const kk = Math.min(k, Math.max(0, c - 1));
        const j = (h - kk + M) % M, jp = (h - Math.max(0, kk - 1) + M) % M, jn = (h - Math.min(c - 1, kk + 1) + M) % M;
        const px = P[(base + j) * 3], py = P[(base + j) * 3 + 1], pz = P[(base + j) * 3 + 2];
        let tx = P[(base + jp) * 3] - P[(base + jn) * 3], ty = P[(base + jp) * 3 + 1] - P[(base + jn) * 3 + 1], tz = P[(base + jp) * 3 + 2] - P[(base + jn) * 3 + 2];
        if (tx * tx + ty * ty + tz * tz < 1e-8) { tx = 1; ty = 0; tz = 0; }
        const vx = cam.x - px, vy = cam.y - py, vz = cam.z - pz;
        let sx = ty * vz - tz * vy, sy = tz * vx - tx * vz, sz = tx * vy - ty * vx;
        const sl = Math.hypot(sx, sy, sz) || 1;
        const age = c > 0 ? (now - T[base + j]) / LIFE : 9;
        const fade = k < c ? Math.max(0, 1 - age) * (1 - k / M) : 0;
        const w = w0 * (0.25 + 0.75 * (1 - k / M));
        sx = (sx / sl) * w; sy = (sy / sl) * w; sz = (sz / sl) * w;
        const o = (base + k) * 2;
        V[o * 3] = px + sx; V[o * 3 + 1] = py + sy; V[o * 3 + 2] = pz + sz;
        V[o * 3 + 3] = px - sx; V[o * 3 + 4] = py - sy; V[o * 3 + 5] = pz - sz;
        const a = fade * fade;
        C[o * 4] = r; C[o * 4 + 1] = g; C[o * 4 + 2] = b; C[o * 4 + 3] = a;
        C[o * 4 + 4] = r; C[o * 4 + 5] = g; C[o * 4 + 6] = b; C[o * 4 + 7] = a;
      }
    }
    this.aPos.needsUpdate = true; this.aCol.needsUpdate = true;
  }
  dispose() { this.geo.dispose(); this.mat.dispose(); }
}
