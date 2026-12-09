/**
 * PROXPLAY TURBO DRIFT track geometry (pure, deterministic, shared by the sim and the web renderer).
 *
 * A circuit is a closed centripetal Catmull-Rom spline through hand placed control points, resampled at 1 m of arc
 * length. Each sample carries position (x, y, z), heading h (0 = +x, increasing toward +z; forward = (cos h, sin h)),
 * signed curvature k = dh/ds (k > 0 = right hand turn) and a visual bank angle.
 *
 * Track coordinates: `dist` = metres along the centre line (cumulative over laps, 0 = start/finish line) and
 * `d` = lateral offset in metres, positive to the RIGHT of the direction of travel (right = (-sin h, cos h)).
 */
import type { TurboVenueId } from './types';

export interface TrackDef {
  id: TurboVenueId;
  label: string;
  description: string;
  /** [x, z, y] control points in metres, in driving order (closed loop; the first point sits on the start line) */
  points: [number, number, number][];
  laps: number;
  /** venue physics */
  grip: number; draftMul: number; boostMul: number;
}

export interface Track {
  id: TurboVenueId;
  label: string;
  length: number;
  laps: number;
  grip: number; draftMul: number; boostMul: number;
  /** per metre samples (length + 1 entries, last = first) */
  x: Float64Array; y: Float64Array; z: Float64Array; h: Float64Array; k: Float64Array; bank: Float64Array;
  /** corners: contiguous stretches with |k| above 1/140 m */
  corners: { start: number; end: number; apex: number; dir: 1 | -1; minRadius: number; angle: number }[];
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

export const LANE_W = 3.2;
export const HALF_WIDTH = 6.2;
export const LANES = [-1, 0, 1] as const;

/* -------------------------------------------------------------------------------------------- definitions */
export const TRACK_DEFS: Record<TurboVenueId, TrackDef> = {
  'neon-city': {
    id: 'neon-city', label: 'Neon City Loop',
    description: 'Night street circuit: two long boulevards, a tight hairpin and a fast chicane between glowing towers.',
    laps: 4, grip: 1.0, draftMul: 1.0, boostMul: 1.0,
    points: [
      [0, 0, 0], [70, 0, 0], [140, 2, 0], [178, 22, 0], [186, 62, 0], [164, 92, 0], [124, 100, 0], [92, 116, 0],
      [62, 136, 0], [16, 140, 0], [-40, 138, 0], [-96, 136, 0], [-138, 128, 0], [-160, 100, 0], [-150, 72, 0],
      [-118, 62, 0], [-112, 40, 0], [-136, 22, 0], [-128, 2, 0], [-70, 0, 0],
    ],
  },
  canyon: {
    id: 'canyon', label: 'Canyon Run',
    description: 'Sunset desert canyon: flowing sweepers, a long climb and a plunging esses section. Grip is a little lower on the dust.',
    laps: 4, grip: 0.94, draftMul: 0.9, boostMul: 1.05,
    points: [
      [0, 0, 0], [80, -6, 0], [150, -10, 2], [205, 10, 5], [228, 58, 9], [212, 108, 12], [170, 130, 13],
      [118, 122, 12], [80, 142, 10], [40, 178, 7], [-20, 186, 5], [-78, 164, 4], [-104, 128, 4], [-92, 92, 5],
      [-120, 60, 4], [-166, 48, 2], [-190, 14, 1], [-166, -16, 0], [-100, 2, 0], [-50, 4, 0],
    ],
  },
  orbital: {
    id: 'orbital', label: 'Orbital Ring',
    description: 'High speed ring circuit in low orbit: long banked sweepers where slipstream and boost decide everything, plus one sharp chicane.',
    laps: 4, grip: 1.04, draftMul: 1.25, boostMul: 1.0,
    points: [
      [0, 0, 0], [90, 0, 0], [170, 10, 1], [228, 50, 3], [244, 112, 5], [214, 168, 6], [150, 196, 6], [80, 200, 5],
      [40, 186, 4], [20, 206, 4], [-20, 210, 4], [-90, 204, 4], [-160, 178, 4], [-212, 128, 3], [-222, 66, 2],
      [-190, 18, 1], [-120, 0, 0], [-60, 0, 0],
    ],
  },
};
export const TRACK_IDS = Object.keys(TRACK_DEFS) as TurboVenueId[];

/* -------------------------------------------------------------------------------------------- build */
const wrap = (a: number) => { a = (a + Math.PI) % (Math.PI * 2); if (a < 0) a += Math.PI * 2; return a - Math.PI; };

function catmull(p0: number[], p1: number[], p2: number[], p3: number[], t: number, out: number[]) {
  // centripetal parameterisation (alpha 0.5): no cusps or self loops on uneven spacing
  const d = (a: number[], b: number[]) => Math.pow(Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-6, 0.5);
  const t0 = 0, t1 = t0 + d(p0, p1), t2 = t1 + d(p1, p2), t3 = t2 + d(p2, p3);
  const u = t1 + (t2 - t1) * t;
  for (let i = 0; i < 3; i++) {
    const a1 = ((t1 - u) * p0[i] + (u - t0) * p1[i]) / (t1 - t0);
    const a2 = ((t2 - u) * p1[i] + (u - t1) * p2[i]) / (t2 - t1);
    const a3 = ((t3 - u) * p2[i] + (u - t2) * p3[i]) / (t3 - t2);
    const b1 = ((t2 - u) * a1 + (u - t0) * a2) / (t2 - t0);
    const b2 = ((t3 - u) * a2 + (u - t1) * a3) / (t3 - t1);
    out[i] = ((t2 - u) * b1 + (u - t1) * b2) / (t2 - t1);
  }
}

const cache = new Map<string, Track>();

export function getTrack(id: TurboVenueId | string | undefined): Track {
  const key = (id && id in TRACK_DEFS ? id : 'neon-city') as TurboVenueId;
  const hit = cache.get(key);
  if (hit) return hit;
  const def = TRACK_DEFS[key];
  const P = def.points;
  const n = P.length;
  // dense polyline
  const SUB = 48;
  const dx: number[] = [], dz: number[] = [], dy: number[] = [];
  const o = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const p0 = P[(i - 1 + n) % n], p1 = P[i], p2 = P[(i + 1) % n], p3 = P[(i + 2) % n];
    for (let s = 0; s < SUB; s++) { catmull(p0, p1, p2, p3, s / SUB, o); dx.push(o[0]); dz.push(o[1]); dy.push(o[2]); }
  }
  const m = dx.length;
  const cum = new Float64Array(m + 1);
  for (let i = 0; i < m; i++) { const j = (i + 1) % m; cum[i + 1] = cum[i] + Math.hypot(dx[j] - dx[i], dz[j] - dz[i]); }
  const length = Math.round(cum[m]);
  const L = length;
  const x = new Float64Array(L + 1), y = new Float64Array(L + 1), z = new Float64Array(L + 1);
  let seg = 0;
  for (let s = 0; s <= L; s++) {
    const target = (s / L) * cum[m];
    while (seg < m - 1 && cum[seg + 1] < target) seg++;
    const j = (seg + 1) % m;
    const u = (target - cum[seg]) / Math.max(1e-9, cum[seg + 1] - cum[seg]);
    x[s] = dx[seg] + (dx[j] - dx[seg]) * u; z[s] = dz[seg] + (dz[j] - dz[seg]) * u; y[s] = dy[seg] + (dy[j] - dy[seg]) * u;
  }
  x[L] = x[0]; z[L] = z[0]; y[L] = y[0];
  const h = new Float64Array(L + 1), kr = new Float64Array(L + 1), k = new Float64Array(L + 1), bank = new Float64Array(L + 1);
  for (let s = 0; s < L; s++) {
    const a = (s - 1 + L) % L, b = (s + 1) % L;
    h[s] = Math.atan2(z[b] - z[a], x[b] - x[a]);
  }
  h[L] = h[0];
  for (let s = 0; s < L; s++) { const a = (s - 2 + L) % L, b = (s + 2) % L; kr[s] = wrap(h[b] - h[a]) / 4; }
  // smooth curvature (±5 m box, two passes) so corner speeds are stable
  const tmp = new Float64Array(L);
  const box = (src: Float64Array, dst: Float64Array, r: number) => {
    for (let s = 0; s < L; s++) { let acc = 0; for (let q = -r; q <= r; q++) acc += src[(s + q + L) % L]; dst[s] = acc / (2 * r + 1); }
  };
  box(kr, tmp, 5); box(tmp, k, 5);
  k[L] = k[0];
  for (let s = 0; s <= L; s++) bank[s] = Math.max(-0.16, Math.min(0.16, k[s] * 4.5));
  // corners
  const corners: Track['corners'] = [];
  const TH = 1 / 140;
  let s0 = -1;
  // start scanning at a straight point so a corner never straddles the scan origin
  let origin = 0;
  for (let s = 0; s < L; s++) if (Math.abs(k[s]) < TH) { origin = s; break; }
  for (let q = 0; q <= L; q++) {
    const s = (origin + q) % L;
    const on = q < L && Math.abs(k[s]) >= TH;
    if (on && s0 < 0) s0 = origin + q;
    if (!on && s0 >= 0) {
      const e = origin + q;
      let apex = s0, kmax = 0, ang = 0;
      for (let r = s0; r < e; r++) { const kk = k[r % L]; ang += kk; if (Math.abs(kk) > kmax) { kmax = Math.abs(kk); apex = r; } }
      if (Math.abs(ang) > 0.25) corners.push({ start: s0 % L, end: e % L, apex: apex % L, dir: ang > 0 ? 1 : -1, minRadius: Math.round(1 / Math.max(kmax, 1e-6)), angle: Math.round(Math.abs(ang) * 100) / 100 });
      s0 = -1;
    }
  }
  corners.sort((a, b) => a.start - b.start);
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let s = 0; s < L; s++) { minX = Math.min(minX, x[s]); maxX = Math.max(maxX, x[s]); minZ = Math.min(minZ, z[s]); maxZ = Math.max(maxZ, z[s]); }
  const t: Track = { id: key, label: def.label, length: L, laps: def.laps, grip: def.grip, draftMul: def.draftMul, boostMul: def.boostMul, x, y, z, h, k, bank, corners, bounds: { minX, maxX, minZ, maxZ } };
  cache.set(key, t);
  return t;
}

/** Linear sample of a per metre track array at lap position s (any real, wrapped). */
export function sampleAt(t: Track, arr: Float64Array, s: number): number {
  const L = t.length;
  let u = s % L; if (u < 0) u += L;
  const i = Math.floor(u), f = u - i;
  return arr[i] + (arr[i + 1] - arr[i]) * f;
}
export function headingAt(t: Track, s: number): number {
  const L = t.length;
  let u = s % L; if (u < 0) u += L;
  const i = Math.floor(u), f = u - i;
  return t.h[i] + wrap(t.h[i + 1] - t.h[i]) * f;
}
export function curvatureAt(t: Track, s: number): number { return sampleAt(t, t.k, s); }

export interface Pose { x: number; y: number; z: number; h: number; bank: number }
/** World pose of a point at track position (dist, d). Writes into `out` (allocation free for the renderer). */
export function trackPose(t: Track, dist: number, d: number, out: Pose = { x: 0, y: 0, z: 0, h: 0, bank: 0 }): Pose {
  const h = headingAt(t, dist);
  const ch = Math.cos(h), sh = Math.sin(h);
  const bank = sampleAt(t, t.bank, dist);
  out.x = sampleAt(t, t.x, dist) - sh * d;
  out.z = sampleAt(t, t.z, dist) + ch * d;
  out.y = sampleAt(t, t.y, dist) - Math.sin(bank) * d * 0.5;
  out.h = h; out.bank = bank;
  return out;
}

/** Next corner(s) ahead of lap position s within `range` metres: distance to its start, direction and severity. */
export function cornersAhead(t: Track, s: number, range: number, max = 3) {
  const L = t.length;
  let u = s % L; if (u < 0) u += L;
  const out: { in: number; corner: Track['corners'][number] }[] = [];
  for (let lap = 0; lap < 2 && out.length < max; lap++) {
    for (const c of t.corners) {
      let endAbs = c.end < c.start ? c.end + L : c.end;
      const startAbs = c.start + lap * L; endAbs += lap * L;
      if (endAbs <= u) continue;
      const dIn = startAbs - u;
      if (dIn > range) continue;
      if (out.some((o) => o.corner === c)) continue;
      out.push({ in: Math.max(0, dIn), corner: c });
      if (out.length >= max) break;
    }
  }
  return out;
}
