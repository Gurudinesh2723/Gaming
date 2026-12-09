/**
 * CHAIN BURST: public types, constants and replay frame layout (chain reaction orb territory game, 2..10 players).
 * The display name lives in ONE constant (CHAINBURST_NAME) so the game can be renamed in one place.
 */
export const CHAINBURST_NAME = 'ProxPlay Chain Burst';
export const CHAINBURST_SHORT = 'Chain Burst';
export const CHAINBURST_RULES_VERSION = '1.0.0';
/** replay frames per game second (one frame per cascade wave) */
export const CHAINBURST_REPLAY_HZ = 5;
export const CHAINBURST_MIN_PLAYERS = 2;
export const CHAINBURST_MAX_PLAYERS = 10;
/** safety cap on cascade waves in one move; overloaded cells are then clamped (see rules) */
export const CHAINBURST_WAVE_CAP = 300;
/** per turn decision window cap for agents (ms): turns are sequential, so this game uses a short window */
export const CHAINBURST_TURN_WINDOW_MS = 8000;

/** Grid, round cap and overcharge start by player count. */
export interface ChainburstGridSpec { rows: number; cols: number; overchargeFrom: number; roundCap: number }
export const CHAINBURST_GRID: Record<number, ChainburstGridSpec> = {
  2: { rows: 6, cols: 9, overchargeFrom: 31, roundCap: 40 },
  3: { rows: 8, cols: 10, overchargeFrom: 20, roundCap: 40 },
  4: { rows: 8, cols: 10, overchargeFrom: 18, roundCap: 36 },
  5: { rows: 10, cols: 12, overchargeFrom: 16, roundCap: 32 },
  6: { rows: 10, cols: 12, overchargeFrom: 15, roundCap: 30 },
  7: { rows: 12, cols: 14, overchargeFrom: 14, roundCap: 27 },
  8: { rows: 12, cols: 14, overchargeFrom: 13, roundCap: 26 },
  9: { rows: 12, cols: 16, overchargeFrom: 12, roundCap: 24 },
  10: { rows: 12, cols: 16, overchargeFrom: 12, roundCap: 24 },
};
export function chainburstGridFor(n: number): ChainburstGridSpec {
  const k = Math.max(CHAINBURST_MIN_PLAYERS, Math.min(CHAINBURST_MAX_PLAYERS, Math.floor(n)));
  return CHAINBURST_GRID[k];
}

/** Ten high contrast player colours (readable on the dark reactor floor and to each other). */
export const CB_PALETTE = ['#3B82FF', '#FF3B4E', '#22E08A', '#FFD23F', '#A86BFF', '#FF8A1F', '#3FE0FF', '#FF5FC8', '#B6F03A', '#EEF2F8'];
export const CB_PALETTE_NAMES = ['Volt Blue', 'Crimson', 'Mint', 'Solar', 'Violet', 'Ember', 'Cyan', 'Rose', 'Lime', 'Frost'];

export type CbCore = 'plasma' | 'prism' | 'nova' | 'ion';
export const CB_CORES: CbCore[] = ['plasma', 'prism', 'nova', 'ion'];
export interface ChainburstLoadout {
  /** preferred orb colour (#RRGGBB); the engine guarantees distinct readable colours per match */
  color: string;
  /** cosmetic orb core style */
  core: CbCore;
}

export type ChainburstPresetId = 'fortress' | 'hunter' | 'lookahead' | 'sentinel' | 'balanced';
export interface ChainburstStrategy { preset: ChainburstPresetId }

export interface ChainburstAction { cell: [number, number] }

/** Numbers per player per frame. */
export const CHAINBURST_FRAME_STRIDE = 5;
export enum ChainburstField {
  Orbs = 0,
  Cells = 1,
  Alive = 2,  // 1 alive, 0 eliminated
  Active = 3, // 1 while it is this player's turn
  Place = 4,  // 0 while playing; final place otherwise (eliminated players get their place at elimination)
}
/** Global header after all players, then rows*cols cell values: frame.length = n*STRIDE + GLOBAL_FIELDS + rows*cols. */
export const CHAINBURST_GLOBAL_FIELDS = 8;
export enum ChainburstGlobal {
  Round = 0,
  Phase = 1,      // ChainburstPhase
  Rows = 2,
  Cols = 3,
  Turn = 4,       // moves made so far
  Overcharge = 5, // 1 when placements add 2 orbs
  LastCell = 6,   // cell index of the latest placement, -1 none
  Wave = 7,       // wave number of the running cascade (0 = none)
}
export enum ChainburstPhase { Intro = 0, Turn = 1, Cascade = 2, Ended = 3 }
/** cell value encoding: 0 = empty, otherwise (owner + 1) * 16 + min(orbs, 15) */
export const cbEncodeCell = (owner: number, orbs: number) => (owner < 0 || orbs <= 0 ? 0 : (owner + 1) * 16 + Math.min(15, orbs));
export const cbCellOwner = (v: number) => (v > 0 ? Math.floor(v / 16) - 1 : -1);
export const cbCellOrbs = (v: number) => (v > 0 ? v % 16 : 0);
