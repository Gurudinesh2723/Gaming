/** Poker frame readers + interpolation (all discrete) + seat geometry (no three.js). Mirrors packages/sim poker/types.ts. */
import { POKER_FRAME_STRIDE as S, PokerField as F, PokerGlobal as PG } from '@vortrix/sim';
import type { FrameLerp } from '../common/source';

export const pkField = (f: number[], slot: number, k: F) => f[slot * S + k] ?? 0;
export const pkGlobal = (f: number[], n: number, k: PG) => f[n * S + k] ?? 0;

export const pokerLerp: FrameLerp = (a, b, u, out) => {
  const src = u < 0.999 ? a : b;
  const n = src.length;
  out.length = n;
  for (let i = 0; i < n; i++) out[i] = src[i];
};

const SEAT_ACCENTS = ['#2478FF', '#FF632D', '#19C37D', '#D9AD59', '#B07CFF', '#E04F5F'];
export function pkAccent(loadout: unknown, slot: number) {
  const a = (loadout as { accent?: string } | null)?.accent;
  return typeof a === 'string' && /^#[0-9a-fA-F]{6}$/.test(a) ? a : SEAT_ACCENTS[slot % SEAT_ACCENTS.length];
}

/** table ellipse semi axes (world units) and seat angle (seat 0 nearest the default camera at +z) */
export const TABLE_A = 2.7, TABLE_B = 1.55;
export function seatAngle(i: number, n: number) {
  if (n === 2) return i === 0 ? Math.PI : 0;
  return Math.PI / 2 + ((i + 0.5) * Math.PI * 2) / n;
}
export function seatPos(i: number, n: number, k = 1) {
  const a = seatAngle(i, n);
  return { x: Math.cos(a) * TABLE_A * k, z: Math.sin(a) * TABLE_B * k, a };
}
export const LAST_LABEL = ['', 'FOLD', 'CHECK', 'CALL', 'RAISE', 'ALL IN', 'BLIND', 'WIN'];
export const STREET_LABEL = ['Preflop', 'Flop', 'Turn', 'River', 'Showdown'];
export const fmtChips = (n: number) => (n >= 10000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n)));
