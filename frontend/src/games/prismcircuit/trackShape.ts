/**
 * Prism Circuit track shapes: maps (lane, s) to a local position. Renderer only: every variant keeps the engine's tile
 * count, lanes and topology (crossing tiles, ring levels, ramps) and only changes how the ribbon is laid out.
 * - oval: 0 Classic stadium oval, 1 Long speedway (long straights, tight caps), 2 Tri oval (three flat sides)
 * - eight: 0 Classic lemniscate, 1 Long interchange (stretched lobes, high bridge), 2 Wide lobes
 * - triple: 0 Stepped rings, 1 Tall stack (wider gaps, higher levels), 2 Elliptic rings
 * Curved shapes run on an arc length table so tiles keep an even length along the ribbon.
 */
import * as THREE from 'three';
import type { PrismKind } from '@vortrix/sim';

export const LANE_W = 1.0;
export const DECK_Y = 1.0;
const TAU = Math.PI * 2;

/** seeded shape variant per stage kind (renderer only) */
export function variantOf(kind: PrismKind, seed: number, stage: number): number {
  let h = (seed ^ (stage * 0x9e3779b1) ^ (kind.length * 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0; h = (h ^ (h >>> 12)) >>> 0;
  return h % 3;
}
export const VARIANT_NAME: Record<PrismKind, string[]> = {
  oval: ['Classic Oval', 'Long Speedway', 'Tri Oval'],
  eight: ['Classic Eight', 'Long Interchange', 'Wide Lobes'],
  triple: ['Stepped Rings', 'Tall Stack', 'Elliptic Rings'],
};

interface C { x: number; y: number; z: number; nx: number; nz: number }

export class TrackShape {
  readonly kind: PrismKind;
  readonly lap: number;
  readonly variant: number;
  /** half extents (local x, z) and the top height of the track */
  readonly hx: number; readonly hz: number; readonly top: number;
  private S = 7.2; private R = 6.6; private P = 0;
  /** curve mode (tri oval, eight): arc table over theta and the s offset of theta 0 */
  private arc: Float32Array | null = null; private c0 = 0; private curveK = 0;
  private A = 13.5; private B = 13; private bridge = 2.5;
  /** triple: ring radii, heights and the x stretch of the ellipse */
  readonly ringR: number[] = [12.6, 9.2, 5.8];
  readonly ringY: number[] = [DECK_Y, DECK_Y + 2.7, DECK_Y + 5.4];
  private ex = 1;
  private tmp = new THREE.Vector3();
  private c: C = { x: 0, y: 0, z: 0, nx: 0, nz: 0 };
  private cc: C = { x: 0, y: 0, z: 0, nx: 0, nz: 0 };
  constructor(kind: PrismKind, lap: number, cross: number[] = [], variant = 0) {
    this.kind = kind; this.lap = lap; this.variant = variant;
    if (kind === 'oval') {
      if (variant === 1) { this.S = 12; this.R = 5.6; }
      if (variant === 2) { this.curveK = 1; this.buildArc(); this.hx = 12.3 + 3.4; this.hz = 12.4 + 3.4; }
      else { this.P = 2 * this.S + TAU * this.R; this.hx = this.S / 2 + this.R + 3.4; this.hz = this.R + 3.4; }
      this.top = DECK_Y + 4.6;
    } else if (kind === 'eight') {
      if (variant === 1) { this.A = 15.5; this.B = 11.5; this.bridge = 3.0; }
      if (variant === 2) { this.A = 12.8; this.B = 15; this.bridge = 2.6; }
      this.curveK = 2; this.buildArc();
      const half = cross.length / 2;
      this.c0 = cross.length ? (cross[0] + cross[Math.max(0, half - 1)]) / 2 : lap / 4;
      this.hx = this.A + 3.6; this.hz = this.B / 2 + 3.6; this.top = DECK_Y + this.bridge + 4.4;
    } else {
      if (variant === 1) { this.ringR = [12.8, 9.0, 5.6]; this.ringY = [DECK_Y, DECK_Y + 3.4, DECK_Y + 6.8]; }
      if (variant === 2) { this.ex = 1.16; this.ringR = [12.0, 8.8, 5.6]; this.ringY = [DECK_Y, DECK_Y + 2.9, DECK_Y + 5.8]; }
      this.hx = this.ringR[0] * this.ex + 2.2; this.hz = this.ringR[0] + 2.2; this.top = this.ringY[2] + 4.4;
    }
  }
  get radius() { return Math.hypot(this.hx, this.hz); }

  /** raw curve point at theta (curve modes) */
  private curve(th: number, o: C) {
    if (this.curveK === 1) {
      const r = 12.2 * (1 - 0.1 * Math.cos(3 * th));
      o.x = r * Math.sin(th); o.z = r * Math.cos(th) * 0.92; o.y = DECK_Y;
    } else {
      o.x = this.A * Math.sin(th); o.z = (this.B / 2) * Math.sin(2 * th);
      const lift = Math.max(0, -Math.cos(th));
      o.y = DECK_Y + this.bridge * lift * lift * (3 - 2 * lift);
    }
  }
  private buildArc() {
    const N = 2048, arc = new Float32Array(N + 1), o = this.cc;
    let px = 0, pz = 0;
    for (let i = 0; i <= N; i++) {
      this.curve((i / N) * TAU, o);
      arc[i] = i === 0 ? 0 : arc[i - 1] + Math.hypot(o.x - px, o.z - pz);
      px = o.x; pz = o.z;
    }
    this.arc = arc; this.P = arc[N];
  }
  private theta(s: number) {
    const arc = this.arc!, N = arc.length - 1;
    const d = (((s - this.c0) / this.lap) % 1 + 1) % 1 * this.P;
    let lo = 0, hi = N;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (arc[m] < d) lo = m; else hi = m; }
    const f = (d - arc[lo]) / Math.max(1e-6, arc[hi] - arc[lo]);
    return ((lo + f) / N) * TAU;
  }
  /** centreline point and outward lateral unit vector at s (oval / eight) */
  private centre(s: number, out: C) {
    if (this.arc) {
      const th = this.theta(s), b = this.cc;
      this.curve(th + 1e-3, b); const bx = b.x, bz = b.z;
      this.curve(th - 1e-3, b);
      const tx = bx - b.x, tz = bz - b.z, l = Math.hypot(tx, tz) || 1;
      this.curve(th, out);
      const sg = this.curveK === 1 ? -1 : 1;
      out.nx = (sg * tz) / l; out.nz = (-sg * tx) / l;
      return;
    }
    const { S, R, P } = this;
    const d = ((S / 2 + (s / this.lap) * P) % P + P) % P;
    if (d < S) { out.x = -S / 2 + d; out.z = R; out.nx = 0; out.nz = 1; }
    else if (d < S + Math.PI * R) { const p = (d - S) / R; out.x = S / 2 + R * Math.sin(p); out.z = R * Math.cos(p); out.nx = Math.sin(p); out.nz = Math.cos(p); }
    else if (d < 2 * S + Math.PI * R) { out.x = S / 2 - (d - S - Math.PI * R); out.z = -R; out.nx = 0; out.nz = -1; }
    else { const p = (d - 2 * S - Math.PI * R) / R; out.x = -S / 2 - R * Math.sin(p); out.z = -R * Math.cos(p); out.nx = -Math.sin(p); out.nz = -Math.cos(p); }
    out.y = DECK_Y;
  }
  /** level of a lane (triple) */
  levelOf(lane: number) { return this.kind === 'triple' ? Math.max(0, Math.min(2, Math.floor(lane / 2))) : 0; }
  /** local position of lane (float inside one band) at s (float tiles) */
  pos(lane: number, s: number, out: THREE.Vector3, level = -1): THREE.Vector3 {
    if (this.kind === 'triple') {
      const lv = level >= 0 ? level : Math.max(0, Math.min(2, Math.floor((Math.round(lane * 4) / 4 + 0.25) / 2)));
      const r = this.ringR[lv] + (lane - 2 * lv - 0.5) * 1.25 * LANE_W;
      const a = (s / this.lap) * TAU;
      return out.set(r * Math.sin(a) * this.ex, this.ringY[lv], r * Math.cos(a));
    }
    const c = this.c;
    this.centre(s, c);
    const off = (lane - 2.5) * LANE_W;
    return out.set(c.x + c.nx * off, c.y, c.z + c.nz * off);
  }
  /** forward heading yaw (0 = +z) at lane, s */
  heading(lane: number, s: number): number {
    const a = this.pos(lane, s - 0.06, this.tmp), ax = a.x, az = a.z;
    const b = this.pos(lane, s + 0.06, this.tmp);
    return Math.atan2(b.x - ax, b.z - az);
  }
  /** lateral outward unit (local x, z) at s (for the gate and the finish bay) */
  lateral(s: number): [number, number] {
    if (this.kind === 'triple') { const a = (s / this.lap) * TAU; const x = Math.sin(a) / this.ex, z = Math.cos(a), l = Math.hypot(x, z); return [x / l, z / l]; }
    this.centre(s, this.c);
    return [this.c.nx, this.c.nz];
  }
  /** bands of lanes drawn as one deck ribbon: [first lane, last lane] */
  bands(): [number, number][] { return this.kind === 'triple' ? [[0, 1], [2, 3], [4, 5]] : [[0, 5]]; }
}
