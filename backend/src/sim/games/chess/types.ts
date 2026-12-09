/**
 * CHESS: public types & replay frame layout. One decision window per move of the side to move.
 * Board squares in frames are a1 = 0 ... h8 = 63 with signed piece codes (1 P, 2 N, 3 B, 4 R, 5 Q, 6 K; + white, - black).
 */
export const CHESS_RULES_VERSION = '1.0.0';
export const CHESS_REPLAY_HZ = 10;
/** half moves (plies) before adjudication: 60 moves each */
export const CHESS_MAX_PLIES = 120;
/** material lead (pawn units) needed to win on adjudication */
export const CHESS_ADJUDICATION_LEAD = 2;

/** Numbers per player per frame. */
export const CHESS_FRAME_STRIDE = 5;
export enum ChessField {
  Color = 0,    // 0 white, 1 black
  Active = 1,   // 1 when this player is to move
  Material = 2, // material in pawn units (P1 N3 B3 R5 Q9)
  InCheck = 3,  // 1 when this player's king is in check
  Result = 4,   // 0 playing, 1 won, 2 lost, 3 draw
}
/** Global header appended AFTER both players: frame.length = 2 * CHESS_FRAME_STRIDE + CHESS_GLOBAL_FIELDS. */
export const CHESS_GLOBAL_FIELDS = 70;
export enum ChessGlobal {
  Board = 0,      // 64 squares a1..h8
  Ply = 64,       // plies played
  LastFrom = 65,  // 0..63 or -1
  LastTo = 66,    // 0..63 or -1
  Phase = 67,     // ChessPhase
  CheckSq = 68,   // square of a king in check or -1
  HalfClock = 69, // half moves since the last capture or pawn move (50 move rule at 100)
}
export enum ChessPhase { Intro = 0, Play = 1, Ended = 2 }

export type ChessPresetId = 'aggressive' | 'positional' | 'solid' | 'tactical' | 'balanced';
export interface ChessStrategy { preset: ChessPresetId }

export type ChessSetStyle = 'nova' | 'monolith' | 'prism' | 'forge';
export interface ChessLoadout {
  /** cosmetic piece finish */
  style: ChessSetStyle;
  /** glow / accent colour */
  accent: string; // #RRGGBB
}

export interface ChessAction { move: string }

export type ChessEvent =
  | { t: number; type: 'start'; white: number; black: number }
  | { t: number; type: 'turn'; player: number; color: 'white' | 'black'; ply: number }
  | { t: number; type: 'window'; index: number; player: number }
  | {
      t: number; type: 'move'; player: number; color: 'white' | 'black'; ply: number; uci: string; san: string;
      from: number; to: number; piece: number; captured: number; capSq: number; promo: number; castle: '' | 'K' | 'Q';
      check: boolean; mate: boolean; fallback: boolean;
    }
  | { t: number; type: 'check'; player: number; square: number }
  | { t: number; type: 'capture'; player: number; piece: number; square: number; value: number }
  | { t: number; type: 'promotion'; player: number; piece: number; square: number }
  | { t: number; type: 'win'; player: number; team: number; reason: string }
  | { t: number; type: 'draw'; reason: string }
  | { t: number; type: 'end'; reason: string; winner: number | null };
