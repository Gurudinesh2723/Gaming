/**
 * Procedural venue geometry helpers shared by the dedicated game venues (vertex coloured merge builder, ring
 * sweeps around a circular bowl, oriented boxes and beams). Same technique as the cricket venue; pure three.js.
 */
import * as THREE from 'three';

export type V3 = [number, number, number];
export const TAU = Math.PI * 2;

/** geometry builder: position, normal, vertex colour, optional extra float attribute of `ex` components */
export class GeoBuilder {
  p: number[] = []; n: number[] = []; c: number[] = []; i: number[] = []; e: number[] = [];
  constructor(public ex = 0) {}
  private v(x: number, y: number, z: number, n: V3, col: THREE.Color, k: number, e?: number[]) {
    this.p.push(x, y, z); this.n.push(n[0], n[1], n[2]); this.c.push(col.r * k, col.g * k, col.b * k);
    for (let j = 0; j < this.ex; j++) this.e.push(e?.[j] ?? 0);
  }
  quad(a: V3, b: V3, c: V3, d: V3, n: V3, col: THREE.Color, k: [number, number, number, number] = [1, 1, 1, 1], e?: number[][]) {
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const pts = [a, b, c, d];
    const order = cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2] >= 0 ? [0, 1, 2, 3] : [0, 3, 2, 1];
    const base = this.p.length / 3;
    for (const o of order) this.v(pts[o][0], pts[o][1], pts[o][2], n, col, k[o], e?.[o]);
    this.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  /** append any three geometry (consumed) with a flat colour */
  push(g: THREE.BufferGeometry, col: THREE.Color, k = 1, e?: number[]) {
    const ni = g.index ? g.toNonIndexed() : g;
    if (!ni.getAttribute('normal')) ni.computeVertexNormals();
    const pa = ni.getAttribute('position').array as ArrayLike<number>, na = ni.getAttribute('normal').array as ArrayLike<number>;
    const base = this.p.length / 3, cnt = pa.length / 3;
    for (let j = 0; j < cnt; j++) { this.v(pa[j * 3], pa[j * 3 + 1], pa[j * 3 + 2], [na[j * 3], na[j * 3 + 1], na[j * 3 + 2]], col, k, e); this.i.push(base + j); }
    if (ni !== g) ni.dispose();
    g.dispose();
  }
  get empty() { return this.p.length === 0; }
  geometry(exName?: string) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    if (this.ex && exName) g.setAttribute(exName, new THREE.Float32BufferAttribute(this.e, this.ex));
    g.setIndex(this.p.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1) : new THREE.Uint16BufferAttribute(this.i, 1));
    g.computeBoundingSphere();
    return g;
  }
}

export const polar = (r: number, y: number, th: number): V3 => [r * Math.cos(th), y, r * Math.sin(th)];

/**
 * Sweep a (radius, height) profile around a full ring of N segments (optionally only where `col` returns a colour);
 * per profile edge colour + ambient occlusion at both ends; optional extra attribute per quad corner.
 */
export function sweepRing(
  b: GeoBuilder, prof: [number, number][], N: number,
  col: (edge: number, seg: number, th: number) => THREE.Color | null,
  ao: (edge: number) => [number, number] = () => [1, 1],
  extra?: (edge: number, seg: number, th0: number, th1: number) => number[][] | undefined,
) {
  for (let e = 0; e < prof.length - 1; e++) {
    const [ra, ya] = prof[e], [rb, yb] = prof[e + 1];
    const dr = rb - ra, dy = yb - ya, l = Math.hypot(dr, dy);
    if (l < 1e-5) continue;
    const [ka, kb] = ao(e);
    for (let i = 0; i < N; i++) {
      const t0 = ((i - 0.5) / N) * TAU, t1 = ((i + 0.5) / N) * TAU, tm = (i / N) * TAU;
      const c = col(e, i, tm);
      if (!c) continue;
      const n: V3 = [(-dy / l) * Math.cos(tm), dr / l, (-dy / l) * Math.sin(tm)];
      b.quad(polar(ra, ya, t0), polar(ra, ya, t1), polar(rb, yb, t1), polar(rb, yb, t0), n, c, [ka, ka, kb, kb], extra?.(e, i, t0, t1));
    }
  }
}

export function boxAt(b: GeoBuilder, w: number, h: number, d: number, pos: THREE.Vector3, q: THREE.Quaternion | null, col: THREE.Color, k = 1) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (q) g.applyQuaternion(q);
  g.translate(pos.x, pos.y, pos.z);
  b.push(g, col, k);
}

const UP = new THREE.Vector3(0, 1, 0);
export function beamAt(b: GeoBuilder, p: THREE.Vector3, q: THREE.Vector3, w: number, col: THREE.Color, k = 1) {
  const d = new THREE.Vector3().subVectors(q, p);
  const len = d.length();
  if (len < 1e-4) return;
  const g = new THREE.BoxGeometry(w, len, w);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, d.normalize()));
  g.translate((p.x + q.x) / 2, (p.y + q.y) / 2, (p.z + q.z) / 2);
  b.push(g, col, k);
}

/** square lattice mast (4 legs, rings + diagonals), tapering from `half0` to `half1` */
export function latticeMast(b: GeoBuilder, base: THREE.Vector3, H: number, half0: number, half1: number, levels: number, col: THREE.Color, leg = 0.4, brace = 0.14, rotY = 0) {
  const ax = new THREE.Vector3(Math.cos(rotY), 0, -Math.sin(rotY)), az = new THREE.Vector3(Math.sin(rotY), 0, Math.cos(rotY));
  const corner = (h: number, cx: number, cz: number) => {
    const half = half0 + (half1 - half0) * (h / H);
    return base.clone().addScaledVector(ax, cx * half).addScaledVector(az, cz * half).setY(base.y + h);
  };
  const cs: [number, number][] = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
  for (const [cx, cz] of cs) beamAt(b, corner(0, cx, cz), corner(H, cx, cz), leg, col);
  for (let l = 0; l < levels; l++) {
    const h0 = (l / levels) * H, h1 = ((l + 1) / levels) * H;
    for (let k = 0; k < 4; k++) {
      const [ax0, az0] = cs[k], [bx0, bz0] = cs[(k + 1) % 4];
      beamAt(b, corner(h1, ax0, az0), corner(h1, bx0, bz0), brace * 1.3, col, 0.85);
      beamAt(b, corner(h0, (l % 2 ? ax0 : bx0), (l % 2 ? az0 : bz0)), corner(h1, (l % 2 ? bx0 : ax0), (l % 2 ? bz0 : az0)), brace, col, 0.75);
    }
  }
}
