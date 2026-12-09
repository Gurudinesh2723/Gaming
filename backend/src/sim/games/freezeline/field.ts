/**
 * FREEZE LINE field generation (pure, deterministic from the match seed): round plan with knockout quotas, one field
 * layout per stage (low barrier rows with gaps, safe pads, petal slick zones, dust devils) and their timing functions.
 * The renderer imports the same code so a replay rebuilds every field exactly.
 */
import { mulberry32 } from '../../rng';
import { FL_STAGE_KINDS, FL_STAGES, type FlDevil, type FlField, type FlRoundPlan } from './types';

const r2 = (v: number) => Math.round(v * 100) / 100 || 0;

/** knockout quotas: 50 → 30 → 16 → 8 (final), 32 → 20 → 12 → 6, 16 → 10 → 6 → 4; small fields keep at least two */
export function quotasFor(n: number): number[] {
  if (n >= 40) return [30, 16, 8];
  if (n >= 24) return [20, 12, 6];
  if (n >= 12) return [10, 6, 4];
  const q1 = Math.max(2, Math.min(n, Math.ceil(n * 0.75)));
  const q2 = Math.max(2, Math.min(q1, Math.ceil(q1 * 0.75)));
  const q3 = Math.max(2, Math.min(q2, Math.ceil(q2 * 0.75)));
  return [q1, q2, q3];
}

export function roundPlan(n: number): FlRoundPlan[] {
  const q = quotasFor(n);
  const ent = [n, q[0], q[1], q[2]];
  return FL_STAGE_KINDS.map((kind, k) => ({ round: k, kind, entrants: ent[k], quota: k < 3 ? q[k] : Math.min(3, ent[k]), final: k === 3 }));
}

export function generateField(seed: number, p: FlRoundPlan): FlField {
  const st = FL_STAGES[p.kind];
  const rng = mulberry32(((seed >>> 0) * 2246822519 + (p.round + 1) * 3266489917 + 0x5f1e) >>> 0);
  const L = st.length, W = st.width, hw = W / 2;
  const barriers: FlField['barriers'] = [];
  for (let k = 0; k < st.barrierRows; k++) {
    const span = 0.55 / Math.max(1, st.barrierRows);
    const z = r2(L * (0.24 + span * (k + 0.5) + (rng() - 0.5) * span * 0.5));
    // 3 to 4 gaps spread over the width (one in each band), each 3 to 5 m wide: several routes, never one herd line
    const nGap = 3 + Math.floor(rng() * 2);
    const gaps: [number, number][] = [];
    for (let g = 0; g < nGap; g++) {
      const band0 = -hw + (W * g) / nGap, band1 = -hw + (W * (g + 1)) / nGap;
      const w = 3 + rng() * 2;
      const c = band0 + w / 2 + 0.4 + rng() * Math.max(0.1, band1 - band0 - w - 0.8);
      gaps.push([r2(Math.max(-hw, c - w / 2)), r2(Math.min(hw, c + w / 2))]);
    }
    barriers.push({ id: k, z, depth: 0.7, gaps });
  }
  const pads: FlField['pads'] = [];
  let guard = 0;
  while (pads.length < st.pads && guard++ < 400) {
    const x = r2(-hw + 2 + rng() * (W - 4)), z = r2(L * (0.18 + rng() * 0.68));
    if (barriers.some((b) => Math.abs(b.z - z) < 2.2)) continue;
    if (pads.some((q) => Math.hypot(q.x - x, q.z - z) < 3.4)) continue;
    pads.push({ id: pads.length, x, z, r: 0.85 });
  }
  const slicks: FlField['slicks'] = [];
  if (st.slick) {
    for (let k = 0; k < 4; k++) {
      const w = 4 + rng() * 4, d = 6 + rng() * 5;
      const x0 = -hw + 1 + rng() * (W - w - 2), z0 = L * (0.12 + k * 0.2) + rng() * 3;
      slicks.push({ id: k, x0: r2(x0), x1: r2(x0 + w), z0: r2(z0), z1: r2(Math.min(L - 2, z0 + d)) });
    }
  }
  const devils: FlDevil[] = [];
  if (st.devils) {
    for (let k = 0; k < 3; k++) {
      devils.push({
        id: k, x0: r2(-hw * 0.6 + (k * hw * 0.6) + (rng() - 0.5) * 4), z0: r2(L * (0.3 + k * 0.2) + (rng() - 0.5) * 4),
        ax: r2(5 + rng() * 5), az: r2(2.5 + rng() * 3.5), wx: r2(0.22 + rng() * 0.2), wz: r2(0.3 + rng() * 0.25), px: r2(rng() * 6.28), pz: r2(rng() * 6.28), r: 1.5,
      });
    }
  }
  return { round: p.round, kind: p.kind, label: st.label, length: L, width: W, barriers, pads, slicks, devils, tower: { x: 0, z: L + 9 } };
}

/** dust devil centre at round time t (seconds since the round's GO) */
export function devilAt(d: FlDevil, t: number, hw: number): { x: number; z: number; vx: number; vz: number } {
  const x = d.x0 + d.ax * Math.sin(d.wx * t + d.px), z = d.z0 + d.az * Math.sin(d.wz * t + d.pz);
  const lim = hw - 1;
  return { x: x < -lim ? -lim : x > lim ? lim : x, z, vx: d.ax * d.wx * Math.cos(d.wx * t + d.px), vz: d.az * d.wz * Math.cos(d.wz * t + d.pz) };
}

export function inSlick(f: FlField, x: number, z: number): boolean {
  for (const s of f.slicks) if (x >= s.x0 && x <= s.x1 && z >= s.z0 && z <= s.z1) return true;
  return false;
}

/** true when (x) at barrier row b is inside an open gap (with the runner radius) */
export function inGap(b: FlField['barriers'][number], x: number, rad: number): boolean {
  for (const [a, c] of b.gaps) if (x >= a + rad && x <= c - rad) return true;
  return false;
}

/** nearest gap centre to x at barrier b */
export function nearestGap(b: FlField['barriers'][number], x: number): number {
  let best = 0, bd = Infinity;
  for (const [a, c] of b.gaps) { const m = (a + c) / 2; const d = Math.abs(m - x); if (d < bd) { bd = d; best = m; } }
  return best;
}
