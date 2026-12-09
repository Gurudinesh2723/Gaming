/** Chess frame readers + interpolation (all fields discrete). No three.js. Mirrors packages/sim chess/types.ts. */
import type { FrameLerp, GameSource } from '../common/source';

export const CH_STRIDE = 5;
export const CHF = { Color: 0, Active: 1, Material: 2, InCheck: 3, Result: 4 } as const;
export const CHG = { Board: 0, Ply: 64, LastFrom: 65, LastTo: 66, Phase: 67, CheckSq: 68, HalfClock: 69 } as const;
export const CH_GLOBALS = 70;
export const CH_FRAME_LEN = 2 * CH_STRIDE + CH_GLOBALS;

export const chessLerp: FrameLerp = (a, b, u, out) => {
  const src = u < 0.999 ? a : b;
  const n = src.length;
  out.length = n;
  for (let i = 0; i < n; i++) out[i] = src[i];
};

export const chField = (f: number[], slot: number, k: number) => f[slot * CH_STRIDE + k] ?? 0;
export const chGlobal = (f: number[], k: number) => f[2 * CH_STRIDE + k] ?? 0;
export const chSquare = (f: number[], sq: number) => f[2 * CH_STRIDE + sq] ?? 0;
export const chOk = (f: number[]) => f.length >= CH_FRAME_LEN;

const ACCENTS = ['#2478FF', '#FF632D'];
export function chessAccent(loadout: unknown, slot: number): string {
  const a = (loadout as { accent?: string } | null)?.accent;
  return typeof a === 'string' && /^#[0-9a-fA-F]{6}$/.test(a) ? a : ACCENTS[slot % 2];
}
export function chessStyleOf(loadout: unknown): string {
  const s = (loadout as { style?: string } | null)?.style;
  return typeof s === 'string' ? s : 'nova';
}

/** slot playing white: replays carry extra.white / extra.seats, live init carries seats ([white, black]); frames also know. */
export function whiteSlot(source: GameSource, frame?: number[]): number {
  if (frame && chOk(frame)) return chField(frame, 0, CHF.Color) === 0 ? 0 : 1;
  const w = source.extra?.white;
  if (w === 0 || w === 1) return w;
  const s = source.extra?.seats;
  if (Array.isArray(s) && (s[0] === 0 || s[0] === 1)) return s[0] as number;
  return 0;
}

export const FILES = 'abcdefgh';
export const sqName = (i: number) => (i >= 0 && i < 64 ? FILES[i % 8] + String(Math.floor(i / 8) + 1) : '');
export const PIECE_GLYPH: Record<number, string> = { 1: '♙', 2: '♘', 3: '♗', 4: '♖', 5: '♕', 6: '♔', [-1]: '♟', [-2]: '♞', [-3]: '♝', [-4]: '♜', [-5]: '♛', [-6]: '♚' };
export const PIECE_NAME = ['', 'pawn', 'knight', 'bishop', 'rook', 'queen', 'king'];
export const PIECE_VALUE = [0, 1, 3, 3, 5, 9, 0];
