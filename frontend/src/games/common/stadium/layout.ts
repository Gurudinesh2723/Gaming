/**
 * Stadium layout maths: offset paths around the play area (rounded rectangles for bowls, halls, tables and fields,
 * two straight runs for track grandstands), tier profiles, seat placement. No React; pure three.js geometry data.
 */
import type { StadiumLayout } from './venues';

export interface Bounds { w: number; d: number }

/** One segment of a closed rounded rectangle or an open straight run. */
interface Seg { kind: 'line' | 'arc'; ax: number; az: number; bx: number; bz: number; nx: number; nz: number; cx: number; cz: number; a0: number; a1: number; len0: number }

export interface Run {
  closed: boolean;
  /** point + outward normal at param u (0..1) for offset o beyond the base path */
  at(u: number, o: number, out: PathPt): PathPt;
  /** approximate length at offset o */
  length(o: number): number;
}
export interface PathPt { x: number; z: number; nx: number; nz: number }

function roundedRect(a: number, b: number, c: number): Run {
  c = Math.max(0.001, Math.min(c, a, b));
  const ia = a - c, ib = b - c;
  // segments in CCW order (x right, z down the screen does not matter: normals point outward)
  const segs: Omit<Seg, 'len0'>[] = [
    { kind: 'line', ax: a, az: -ib, bx: a, bz: ib, nx: 1, nz: 0, cx: 0, cz: 0, a0: 0, a1: 0 },
    { kind: 'arc', ax: 0, az: 0, bx: 0, bz: 0, nx: 0, nz: 0, cx: ia, cz: ib, a0: 0, a1: Math.PI / 2 },
    { kind: 'line', ax: ia, az: b, bx: -ia, bz: b, nx: 0, nz: 1, cx: 0, cz: 0, a0: 0, a1: 0 },
    { kind: 'arc', ax: 0, az: 0, bx: 0, bz: 0, nx: 0, nz: 0, cx: -ia, cz: ib, a0: Math.PI / 2, a1: Math.PI },
    { kind: 'line', ax: -a, az: ib, bx: -a, bz: -ib, nx: -1, nz: 0, cx: 0, cz: 0, a0: 0, a1: 0 },
    { kind: 'arc', ax: 0, az: 0, bx: 0, bz: 0, nx: 0, nz: 0, cx: -ia, cz: -ib, a0: Math.PI, a1: Math.PI * 1.5 },
    { kind: 'line', ax: -ia, az: -b, bx: ia, bz: -b, nx: 0, nz: -1, cx: 0, cz: 0, a0: 0, a1: 0 },
    { kind: 'arc', ax: 0, az: 0, bx: 0, bz: 0, nx: 0, nz: 0, cx: ia, cz: -ib, a0: Math.PI * 1.5, a1: Math.PI * 2 },
  ];
  // parametrise by length at a representative offset so seats spread evenly
  const segLen = (s: Omit<Seg, 'len0'>, o: number) => (s.kind === 'line' ? Math.hypot(s.bx - s.ax, s.bz - s.az) : (c + o) * (s.a1 - s.a0));
  const weights = segs.map((s) => segLen(s, c * 0.5 + 2));
  const total = weights.reduce((x, y) => x + y, 0) || 1;
  const cum: number[] = [];
  let acc = 0;
  for (const w of weights) { cum.push(acc / total); acc += w; }
  return {
    closed: true,
    at(u, o, out) {
      u = ((u % 1) + 1) % 1;
      let i = segs.length - 1;
      while (i > 0 && cum[i] > u) i--;
      const f = (u - cum[i]) / (weights[i] / total);
      const s = segs[i];
      if (s.kind === 'line') {
        out.x = s.ax + (s.bx - s.ax) * f + s.nx * o; out.z = s.az + (s.bz - s.az) * f + s.nz * o; out.nx = s.nx; out.nz = s.nz;
      } else {
        const t = s.a0 + (s.a1 - s.a0) * f, r = c + o;
        out.nx = Math.cos(t); out.nz = Math.sin(t); out.x = s.cx + out.nx * r; out.z = s.cz + out.nz * r;
      }
      return out;
    },
    length(o) { return segs.reduce((x, s) => x + segLen(s, o), 0); },
  };
}

function straight(x0: number, x1: number, z: number, side: 1 | -1): Run {
  return {
    closed: false,
    at(u, o, out) { out.x = x0 + (x1 - x0) * u; out.z = side * (z + o); out.nx = 0; out.nz = side; return out; },
    length() { return Math.abs(x1 - x0); },
  };
}

export interface TierSpec { rows: number; o0: number; y0: number; depth: number; rise: number }
export interface LayoutSpec {
  runs: Run[];
  tiers: TierSpec[];
  /** total stand depth from the inner edge and the top height (for roof/towers/back wall) */
  back: number;
  top: number;
  /** robot scale */
  s: number;
  /** base inner offset of the stands */
  inner: number;
}

export function layoutSpec(layout: StadiumLayout, b: Bounds, s: number, rowsMul: number, balcony: boolean, lite: boolean): LayoutSpec {
  const a = Math.max(0.5, b.w / 2), d = Math.max(0.5, b.d / 2);
  const m = Math.min(a, d);
  const R = (n: number) => Math.max(2, Math.round(n * rowsMul * (lite ? 0.62 : 1)));
  let runs: Run[];
  let tiers: TierSpec[];
  const inner = 0.35 * s;
  switch (layout) {
    case 'hall': {
      runs = [roundedRect(a, d, m * 0.12)];
      const lower = R(9);
      tiers = [{ rows: lower, o0: inner, y0: 0.35 * s, depth: 0.95 * s, rise: 0.56 * s }];
      if (balcony) tiers.push({ rows: R(5), o0: inner + (lower + 1.6) * 0.95 * s, y0: 0.35 * s + (lower + 3.5) * 0.56 * s, depth: 0.95 * s, rise: 0.62 * s });
      break;
    }
    case 'table': {
      runs = [roundedRect(a, d, m)];
      const lower = R(4);
      tiers = [{ rows: lower, o0: inner, y0: 0.25 * s, depth: 0.95 * s, rise: 0.45 * s }];
      tiers.push({ rows: R(3), o0: inner + (lower + 1.4) * 0.95 * s, y0: 0.25 * s + (lower + 4.5) * 0.45 * s, depth: 0.95 * s, rise: 0.55 * s });
      if (balcony && !lite) {
        const t1 = tiers[1];
        tiers.push({ rows: R(3), o0: t1.o0 + (t1.rows + 1.4) * 0.95 * s, y0: t1.y0 + (t1.rows + 4) * t1.rise, depth: 0.95 * s, rise: 0.6 * s });
      }
      break;
    }
    case 'track': {
      runs = [straight(-a * 0.92, a * 0.92, d, 1), straight(a * 0.92, -a * 0.92, d, -1)];
      tiers = [{ rows: R(12), o0: inner, y0: 0.6 * s, depth: 0.95 * s, rise: 0.5 * s }];
      break;
    }
    case 'field': {
      runs = [roundedRect(a, d, m * 0.85)];
      const lower = R(10);
      tiers = [{ rows: lower, o0: inner, y0: 0.5 * s, depth: 0.95 * s, rise: 0.45 * s }];
      tiers.push({ rows: R(8), o0: inner + (lower + 1.5) * 0.95 * s, y0: 0.5 * s + (lower + 3) * 0.45 * s, depth: 0.95 * s, rise: 0.55 * s });
      break;
    }
    case 'oval': {
      // cricket bowl: a shallow lower tier behind the boundary wall, a hospitality level, then a steeper upper tier
      // whose front overhangs the back rows of the lower one (the venue builds its own architecture for this)
      runs = [roundedRect(a, d, m)];
      const lower = R(20), upper = R(16);
      const t0: TierSpec = { rows: lower, o0: inner + 1.4 * s, y0: 1.5 * s, depth: 0.64 * s, rise: 0.3 * s };
      const lowBack = t0.o0 + lower * t0.depth, lowTop = t0.y0 + (lower - 1) * t0.rise;
      tiers = [t0, { rows: upper, o0: lowBack - 3.2 * s, y0: lowTop + 4.6 * s, depth: 0.66 * s, rise: 0.46 * s }];
      break;
    }
    default: {
      runs = [roundedRect(a, d, m * 0.95)];
      const lower = R(10);
      tiers = [{ rows: lower, o0: inner, y0: 0.45 * s, depth: 0.95 * s, rise: 0.5 * s }];
      if (balcony || !lite) tiers.push({ rows: R(balcony ? 7 : 5), o0: inner + (lower + 1.3) * 0.95 * s, y0: 0.45 * s + (lower + 2.6) * 0.5 * s, depth: 0.95 * s, rise: 0.56 * s });
    }
  }
  const last = tiers[tiers.length - 1];
  const back = last.o0 + last.rows * last.depth;
  const top = last.y0 + (last.rows - 1) * last.rise;
  return { runs, tiers, back, top, s, inner };
}

export interface Seat { x: number; y: number; z: number; ry: number; row: number; u: number; run: number; far: boolean }

/** deterministic PRNG (mulberry32) */
export function rng(seed: number) {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/** seats on every row of every tier; aisles every ~14 seats, random empty seats from density */
export function placeSeats(spec: LayoutSpec, density: number, rand: () => number, spacingMul = 1): Seat[] {
  const out: Seat[] = [];
  const p: PathPt = { x: 0, z: 0, nx: 0, nz: 0 };
  const sp = 0.72 * spec.s * spacingMul;
  let gRow = 0;
  const totalRows = spec.tiers.reduce((x, t) => x + t.rows, 0);
  spec.tiers.forEach((t) => {
    for (let r = 0; r < t.rows; r++, gRow++) {
      const o = t.o0 + r * t.depth + t.depth * 0.5;
      const y = t.y0 + r * t.rise;
      spec.runs.forEach((run, ri) => {
        const L = run.length(o);
        const n = Math.floor(L / sp);
        const aisles = Math.max(run.closed ? 8 : 3, Math.round(L / (sp * 15)));
        for (let i = 0; i < n; i++) {
          const u = (i + 0.5 + (r % 2) * 0.35) / n;
          const au = (u * aisles) % 1;
          if (au < 0.04 || au > 0.96) continue; // aisle stairs
          if (!run.closed && (u < 0.02 || u > 0.98)) continue;
          if (rand() > density) continue;
          run.at(u, o, p);
          const jx = (rand() - 0.5) * 0.08 * spec.s;
          out.push({ x: p.x - p.nz * jx, y, z: p.z + p.nx * jx, ry: Math.atan2(-p.nx, -p.nz), row: gRow, u, run: ri, far: gRow >= Math.ceil(totalRows * 0.45) });
        }
      });
    }
  });
  return out;
}
