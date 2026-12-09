/** Dots and Boxes frame readers + interpolation (all fields discrete). No three.js. Mirrors packages/sim dotsboxes/types.ts. */
import type { FrameLerp } from '../common/source';

export const DB_STRIDE = 4;
export const DBF = { Score: 0, Active: 1, Place: 2, Streak: 3 } as const;
export const DB_HEADER = 6;
export const DBG = { Rows: 0, Cols: 1, Turn: 2, LastLine: 3, Phase: 4, Moves: 5 } as const;

export const dotsLerp: FrameLerp = (a, b, u, out) => {
  const src = u < 0.999 ? a : b;
  const n = src.length;
  out.length = n;
  for (let i = 0; i < n; i++) out[i] = src[i];
};

export const dbField = (f: number[], slot: number, k: number) => f[slot * DB_STRIDE + k] ?? 0;
export const dbHeader = (f: number[], n: number, k: number) => f[n * DB_STRIDE + k] ?? 0;
export interface DotsLayout { rows: number; cols: number; H: number; L: number; B: number; lineAt: number; boxAt: number }
/** grid geometry from a frame (null until a full frame arrived) */
export function dotsLayout(f: number[], n: number): DotsLayout | null {
  const rows = dbHeader(f, n, DBG.Rows), cols = dbHeader(f, n, DBG.Cols);
  if (!(rows > 0 && cols > 0)) return null;
  const H = (rows + 1) * cols, L = H + rows * (cols + 1), B = rows * cols;
  const lineAt = n * DB_STRIDE + DB_HEADER, boxAt = lineAt + L;
  if (f.length < boxAt + B) return null;
  return { rows, cols, H, L, B, lineAt, boxAt };
}
export const lineOwner = (f: number[], lay: DotsLayout, i: number) => f[lay.lineAt + i] ?? -1;
export const boxOwner = (f: number[], lay: DotsLayout, b: number) => f[lay.boxAt + b] ?? -1;
export function lineName(lay: { rows: number; cols: number; H: number }, i: number): string {
  if (i < lay.H) return `h-${Math.floor(i / lay.cols)}-${i % lay.cols}`;
  const j = i - lay.H;
  return `v-${Math.floor(j / (lay.cols + 1))}-${j % (lay.cols + 1)}`;
}

const ACCENTS = ['#2BD9FF', '#FF4FB8', '#7CFF6B', '#FFB020'];
export function dotsAccent(loadout: unknown, slot: number): string {
  const a = (loadout as { accent?: string } | null)?.accent;
  return typeof a === 'string' && /^#[0-9a-fA-F]{6}$/.test(a) ? a : ACCENTS[slot % ACCENTS.length];
}
/** distinct colours per seat: when two players share an accent, later seats fall back to the house palette */
export function dotsColors(parts: { loadout: unknown }[]): string[] {
  const out: string[] = [];
  parts.forEach((p, i) => {
    let c = dotsAccent(p.loadout, i);
    if (out.some((o) => o.toLowerCase() === c.toLowerCase())) c = ACCENTS.find((a) => !out.some((o) => o.toLowerCase() === a.toLowerCase())) ?? c;
    out.push(c);
  });
  return out;
}
export function glyphOf(loadout: unknown): string {
  const g = (loadout as { glyph?: string } | null)?.glyph;
  return typeof g === 'string' ? g : 'core';
}
