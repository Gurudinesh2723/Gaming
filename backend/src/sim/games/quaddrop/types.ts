/**
 * QUAD DROP: public types and replay frame layout (gravity line game in a vertical crystal tower, 2..4 players).
 * Line up four of your discs (team discs in 2v2) horizontally, vertically or diagonally. Twists that keep the game
 * unsolved: seeded neutral blocker shards on the floor, and a limited number of "pop" moves that pull one of your
 * own bottom discs out of a column so everything above drops one row.
 */
export const QUADDROP_RULES_VERSION = '1.0.0';
export const QUADDROP_REPLAY_HZ = 10;
export const QUADDROP_CONNECT = 4;

export interface QdBoardSpec { cols: number; rows: number; blockers: number; pops: number; maxTurns: number }
/** Board per mode (documented in the rules). */
export const QD_BOARDS: Record<string, QdBoardSpec> = {
  '1v1': { cols: 7, rows: 6, blockers: 2, pops: 3, maxTurns: 64 },
  '2v2': { cols: 8, rows: 7, blockers: 3, pops: 2, maxTurns: 84 },
  ffa4: { cols: 10, rows: 8, blockers: 4, pops: 2, maxTurns: 110 },
};
export const qdBoardFor = (modeId: string): QdBoardSpec => QD_BOARDS[modeId] ?? QD_BOARDS['1v1'];

/** cell values in frames / observations */
export const QD_EMPTY = -1;
export const QD_BLOCKER = -2;

/** Numbers per player per frame. */
export const QUADDROP_FRAME_STRIDE = 5;
export enum QuadDropField {
  Active = 0,   // 0/1: this player's turn
  PopsLeft = 1,
  Place = 2,    // 0 while playing, finishing place after the end
  Threes = 3,   // open three in a row lines (3 discs + 1 empty cell) of this player's side
  Discs = 4,    // discs of this player on the board
}
/** Global header appended AFTER all players, followed by the board cells (cols*rows, row 0 = floor, index r*cols+c). */
export const QUADDROP_GLOBAL_FIELDS = 6;
export enum QuadDropGlobal {
  Phase = 0,    // QuadDropPhase
  Turn = 1,
  Cols = 2,
  Rows = 3,
  LastCol = 4,  // column of the last move, -1 none
  LastKind = 5, // 0 none, 1 drop, 2 pop
}
export enum QuadDropPhase { Setup = 0, Turn = 1, Ended = 2 }

export type QuadDropAction = { type: 'drop'; column: number } | { type: 'pop'; column: number };

export type QuadDropPresetId = 'center' | 'aggressor' | 'guardian' | 'minimax';
export interface QuadDropStrategy { preset: QuadDropPresetId }

export type QdDiscStyle = 'prism' | 'core' | 'ring' | 'nova';
export interface QuadDropLoadout {
  /** disc energy colour (#RRGGBB) */
  color: string;
  style: QdDiscStyle;
}

export type QuadDropEvent =
  | { t: number; type: 'setup'; cols: number; rows: number; connect: number; blockers: [number, number][]; order: number[]; pops: number }
  | { t: number; type: 'turn'; player: number; turn: number }
  | { t: number; type: 'window'; index: number; player: number }
  | { t: number; type: 'drop'; player: number; column: number; row: number }
  | { t: number; type: 'pop'; player: number; column: number; popsLeft: number }
  | { t: number; type: 'pass'; player: number }
  | { t: number; type: 'threat'; player: number; team: number; columns: number[]; double: boolean }
  | { t: number; type: 'block'; player: number; column: number; against: number }
  | { t: number; type: 'win'; player: number; team: number; line: [number, number][]; reason: string }
  | { t: number; type: 'end'; reason: string; winner: number | null };
