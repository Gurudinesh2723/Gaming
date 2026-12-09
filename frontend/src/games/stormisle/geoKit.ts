/**
 * Small geometry helpers for the island builders: every part is made non indexed with a vertex colour, placed, then
 * merged into one geometry per island (one draw call per island for terrain and props, flat shaded).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const C = new THREE.Color();
const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), P = new THREE.Vector3(), S = new THREE.Vector3();

export class Parts {
  list: THREE.BufferGeometry[] = [];
  /** add geo painted `color` (optionally jittered in lightness), transformed */
  add(geo: THREE.BufferGeometry, color: string | THREE.Color, x = 0, y = 0, z = 0, ry = 0, sx = 1, sy = 1, sz = 1, rx = 0, rz = 0, jitter = 0, rnd?: () => number) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (geo.index) geo.dispose();
    g.deleteAttribute('uv');
    E.set(rx, ry, rz);
    M.compose(P.set(x, y, z), Q.setFromEuler(E), S.set(sx, sy, sz));
    g.applyMatrix4(M);
    const n = g.getAttribute('position').count;
    const col = new Float32Array(n * 3);
    C.set(color as THREE.ColorRepresentation);
    if (jitter && rnd) { const k = 1 + (rnd() - 0.5) * jitter; C.multiplyScalar(k); }
    for (let i = 0; i < n; i++) { col[i * 3] = C.r; col[i * 3 + 1] = C.g; col[i * 3 + 2] = C.b; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    this.list.push(g);
  }
  /** add an already coloured non indexed geometry as is */
  raw(g: THREE.BufferGeometry) { this.list.push(g); }
  merge(): THREE.BufferGeometry | null {
    if (!this.list.length) return null;
    const out = mergeGeometries(this.list, false);
    for (const g of this.list) g.dispose();
    this.list = [];
    return out;
  }
}

/** shared unit primitives (cloned by Parts.add) */
export const PRIM = {
  box: () => new THREE.BoxGeometry(1, 1, 1),
  cyl: (seg = 8) => new THREE.CylinderGeometry(0.5, 0.5, 1, seg, 1),
  cone: (seg = 7) => new THREE.ConeGeometry(0.5, 1, seg, 1),
  rock: (detail = 0) => new THREE.DodecahedronGeometry(0.5, detail),
  ico: () => new THREE.IcosahedronGeometry(0.5, 0),
  oct: () => new THREE.OctahedronGeometry(0.5, 0),
};

/** a little value noise on the circle (seeded, smooth, periodic) */
export function ringNoise(rnd: () => number, harmonics = 4) {
  const a: number[] = [], p: number[] = [];
  for (let k = 0; k < harmonics; k++) { a.push((rnd() - 0.5) / (k + 1)); p.push(rnd() * Math.PI * 2); }
  return (th: number) => { let v = 0; for (let k = 0; k < harmonics; k++) v += a[k] * Math.sin(th * (k + 2) + p[k]); return v; };
}

export function seeded(seed: number) {
  let s = seed >>> 0 || 1;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** a ring lofted solid: rings[k] = { r, y, color } from top to bottom, with radial noise per ring */
export function loft(rings: { r: number; y: number; color: THREE.Color; noise: number }[], seg: number, noise: (th: number) => number): THREE.BufferGeometry {
  const pos: number[] = [], col: number[] = [];
  const pt = (k: number, i: number) => {
    const R = rings[k], th = (i / seg) * Math.PI * 2;
    const rr = R.r * (1 + noise(th + k * 0.7) * R.noise);
    return [Math.cos(th) * rr, R.y, Math.sin(th) * rr];
  };
  for (let k = 0; k < rings.length - 1; k++) {
    for (let i = 0; i < seg; i++) {
      const a = pt(k, i), b = pt(k, i + 1), c = pt(k + 1, i), d = pt(k + 1, i + 1);
      const ca = rings[k].color, cb = rings[k + 1].color;
      pos.push(...a, ...b, ...c, ...b, ...d, ...c);
      col.push(ca.r, ca.g, ca.b, ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cb.r, cb.g, cb.b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/** a flat top disc (fan) with colour from centre to rim and a rim noise matching the loft's first ring */
export function topDisc(r: number, y: number, seg: number, noise: (th: number) => number, amp: number, centre: THREE.Color, rim: THREE.Color): THREE.BufferGeometry {
  const pos: number[] = [], col: number[] = [];
  const rings = 3;
  const at = (k: number, i: number) => {
    const th = (i / seg) * Math.PI * 2, f = k / rings;
    const rr = r * f * (1 + noise(th) * amp * f);
    return [Math.cos(th) * rr, y + (1 - f) * 0.15, Math.sin(th) * rr];
  };
  const cAt = (k: number) => C.copy(centre).lerp(rim, (k / rings) ** 2);
  for (let k = 0; k < rings; k++) for (let i = 0; i < seg; i++) {
    const a = at(k, i), b = at(k, i + 1), c = at(k + 1, i), d = at(k + 1, i + 1);
    const c0 = cAt(k).clone(), c1 = cAt(k + 1).clone();
    pos.push(...a, ...b, ...c, ...b, ...d, ...c);
    col.push(c0.r, c0.g, c0.b, c0.r, c0.g, c0.b, c1.r, c1.g, c1.b, c0.r, c0.g, c0.b, c1.r, c1.g, c1.b, c1.r, c1.g, c1.b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}
