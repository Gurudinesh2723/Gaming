/** Chain Burst frame readers + colours (no three.js; mirrors packages/sim chainburst/types.ts). */
import type { FrameLerp, GameSource } from '../common/source';

export const CB_NAME = 'ProxPlay Chain Burst';
export const CB_SHORT = 'CHAIN BURST';
export const CB_STRIDE = 5;
export const CBF = { Orbs: 0, Cells: 1, Alive: 2, Active: 3, Place: 4 } as const;
export const CB_GLOBAL = 8;
export const CBG = { Round: 0, Phase: 1, Rows: 2, Cols: 3, Turn: 4, Overcharge: 5, LastCell: 6, Wave: 7 } as const;
export const CB_PHASE = { Intro: 0, Turn: 1, Cascade: 2, Ended: 3 } as const;
export const CB_PALETTE = ['#3B82FF', '#FF3B4E', '#22E08A', '#FFD23F', '#A86BFF', '#FF8A1F', '#3FE0FF', '#FF5FC8', '#B6F03A', '#EEF2F8'];

/** all fields are discrete: show frame a until the next one arrives */
export const chainburstLerp: FrameLerp = (a, b, u, out) => {
  const src = u < 0.999 ? a : b;
  const n = src.length;
  out.length = n;
  for (let i = 0; i < n; i++) out[i] = src[i];
};

export const cbField = (f: number[], slot: number, k: number) => f[slot * CB_STRIDE + k] ?? 0;
export const cbGlobal = (f: number[], n: number, k: number) => f[n * CB_STRIDE + k] ?? 0;
export const cellBase = (n: number) => n * CB_STRIDE + CB_GLOBAL;
export const cellOwner = (v: number) => (v > 0 ? Math.floor(v / 16) - 1 : -1);
export const cellOrbs = (v: number) => (v > 0 ? v % 16 : 0);

/** grid for n players (same table as the engine) */
const GRID: Record<number, [number, number]> = { 2: [6, 9], 3: [8, 10], 4: [8, 10], 5: [10, 12], 6: [10, 12], 7: [12, 14], 8: [12, 14], 9: [12, 16], 10: [12, 16] };
export function gridOf(source: GameSource): { rows: number; cols: number; overchargeFrom: number; roundCap: number } {
  const g = source.extra?.grid as { rows?: number; cols?: number; overchargeFrom?: number; roundCap?: number } | undefined;
  const n = Math.max(2, Math.min(10, source.participants.length));
  const [r, c] = GRID[n];
  return { rows: g?.rows ?? r, cols: g?.cols ?? c, overchargeFrom: g?.overchargeFrom ?? 0, roundCap: g?.roundCap ?? 0 };
}

const rgb = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const lab = (h: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92));
  const x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047, y = r * 0.2126 + g * 0.7152 + b * 0.0722, z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
};
function dist(a: string, b: string) { const p = lab(a), q = lab(b); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); }
const luma = (h: string) => { const [r, g, b] = rgb(h); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; };
const HEX = /^#[0-9a-fA-F]{6}$/;
/** client mirror of the engine's resolveColors (used only when the server did not send the resolved colours) */
function resolve(preferred: string[]): string[] {
  const out: string[] = [];
  for (const want of preferred) {
    const ok = HEX.test(want);
    const far = (c: string) => out.every((o) => dist(o, c) >= 32);
    if (ok && luma(want) >= 0.22 && far(want)) { out.push(want.toUpperCase()); continue; }
    const free = CB_PALETTE.filter((c) => !out.includes(c));
    const good = free.filter(far);
    const pool = good.length ? good : free.length ? free : CB_PALETTE;
    const ref = ok ? want : CB_PALETTE[out.length % CB_PALETTE.length];
    let best = pool[0], bd = Infinity;
    if (!good.length) { let bm = -1; for (const c of pool) { const m = Math.min(...out.map((o) => dist(o, c))); if (m > bm) { bm = m; best = c; } } }
    else for (const c of pool) { const d = dist(ref, c); if (d < bd) { bd = d; best = c; } }
    out.push(best);
  }
  return out;
}
const cache = new WeakMap<GameSource, string[]>();
export function colorsOf(source: GameSource): string[] {
  const hit = cache.get(source);
  if (hit && hit.length === source.participants.length) return hit;
  const ex = source.extra?.colors;
  const cols = Array.isArray(ex) && ex.length === source.participants.length && ex.every((c) => typeof c === 'string' && HEX.test(c))
    ? (ex as string[])
    : resolve(source.participants.map((p) => String((p.loadout as { color?: string } | null)?.color ?? '')));
  cache.set(source, cols);
  return cols;
}
