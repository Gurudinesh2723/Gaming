/**
 * DOTS AND BOXES: public types & replay frame layout. One decision window per line; completing a box earns another turn.
 * Line ids: `h-r-c` = horizontal line on dot row r (0..rows) from dot column c to c+1 (c in 0..cols-1);
 *           `v-r-c` = vertical line on dot column c (0..cols) from dot row r to r+1 (r in 0..rows-1).
 * Line indices (frames, events): horizontal lines first (h-r-c → r*cols + c), then vertical (v-r-c → H + r*(cols+1) + c).
 * Box (r, c) index = r*cols + c; its sides are h-r-c (top), h-(r+1)-c (bottom), v-r-c (left), v-r-(c+1) (right).
 */
export const DOTS_RULES_VERSION = '1.0.0';
export const DOTS_REPLAY_HZ = 10;

/** board size (boxes) per mode */
export const DOTS_SIZES: Record<string, { rows: number; cols: number }> = {
  '1v1': { rows: 5, cols: 5 },
  ffa3: { rows: 6, cols: 6 },
  ffa4: { rows: 6, cols: 6 },
};

/** Numbers per player per frame. */
export const DOTS_FRAME_STRIDE = 4;
export enum DotsField {
  Score = 0,  // boxes owned
  Active = 1, // 1 when this player draws next
  Place = 2,  // 0 while playing, final place after the end
  Streak = 3, // boxes taken in the current turn (for the chain counter)
}
/**
 * Global header appended AFTER all players: [Rows, Cols, Turn, LastLine, Phase, Moves], then one value per line
 * (-1 open, else the slot that drew it), then one value per box (-1 open, else owner slot).
 * frame.length = n * DOTS_FRAME_STRIDE + DOTS_HEADER + lines + boxes.
 */
export const DOTS_HEADER = 6;
export enum DotsGlobal { Rows = 0, Cols = 1, Turn = 2, LastLine = 3, Phase = 4, Moves = 5 }
export enum DotsPhase { Intro = 0, Play = 1, Ended = 2 }

export const dotsLineCount = (rows: number, cols: number) => (rows + 1) * cols + rows * (cols + 1);
export const dotsFrameLength = (n: number, rows: number, cols: number) => n * DOTS_FRAME_STRIDE + DOTS_HEADER + dotsLineCount(rows, cols) + rows * cols;

export type DotsPresetId = 'greedy' | 'cautious' | 'chainmaster' | 'parity';
export interface DotsStrategy { preset: DotsPresetId }

export type DotsGlyph = 'core' | 'hex' | 'star' | 'ring';
export interface DotsLoadout {
  /** emblem drawn inside captured boxes */
  glyph: DotsGlyph;
  /** team colour of lines and boxes */
  accent: string; // #RRGGBB
}

export interface DotsAction { line: string }

export type DotsEvent =
  | { t: number; type: 'start'; rows: number; cols: number; players: number }
  | { t: number; type: 'turn'; player: number; turn: number }
  | { t: number; type: 'window'; index: number; player: number }
  | { t: number; type: 'line'; player: number; line: string; index: number; boxes: number; fallback: boolean; gives: number }
  | { t: number; type: 'box'; player: number; box: number; r: number; c: number; streak: number }
  | { t: number; type: 'double'; player: number; line: string }
  | { t: number; type: 'chain'; player: number; length: number }
  | { t: number; type: 'win'; player: number; team: number; reason: string; score: number }
  | { t: number; type: 'draw'; reason: string }
  | { t: number; type: 'end'; reason: string; winner: number | null };
