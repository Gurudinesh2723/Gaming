/**
 * STACKDOWN — public types & replay frame layout (colour matching shedding card game, 2..6 players).
 * Card ids are strings (machine ids): `blue-7-a`, `orange-skip-b`, `green-draw2-a`, `gold-0`, `wild-1`, `wild4-3`.
 * Every card also has a numeric index 0..107 (canonical deck order, see `STACKDOWN_DECK`) used in frames.
 */
export const STACKDOWN_RULES_VERSION = '1.0.0';
export const STACKDOWN_REPLAY_HZ = 30;
export const STACKDOWN_MAX_TURNS = 300;
export const STACKDOWN_HAND = 7;

export type SdColor = 'blue' | 'orange' | 'green' | 'gold';
export const SD_COLORS: SdColor[] = ['blue', 'orange', 'green', 'gold'];
export const SD_COLOR_NAMES: Record<SdColor, string> = { blue: 'Volt Blue', orange: 'Molten Orange', green: 'Emerald', gold: 'Gold' };
export const SD_COLOR_HEX: Record<SdColor, string> = { blue: '#2478FF', orange: '#FF632D', green: '#19C37D', gold: '#E8B931' };

/** number cards use '0'..'9' */
export type SdValue = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | 'skip' | 'reverse' | 'draw2' | 'wild' | 'wild4';

export interface SdCard {
  id: string;
  index: number;
  /** null for wild / wild4 */
  color: SdColor | null;
  value: SdValue;
  /** scoring points when left in hand: number = face value, action 20, wild 50 */
  points: number;
}

/** Numbers per player per frame. */
export const STACKDOWN_FRAME_STRIDE = 4;
export enum StackdownField {
  HandCount = 0,
  CalledLast = 1, // 0/1: player has announced "last card" for their current single card
  Active = 2,     // 0/1: it is this player's turn
  Place = 3,      // 0 while playing; finishing place otherwise (only the winner gets 1 in a single hand)
}
/** Global header appended AFTER all players: frame.length = n*STACKDOWN_FRAME_STRIDE + STACKDOWN_GLOBAL_FIELDS. */
export const STACKDOWN_GLOBAL_FIELDS = 7;
export enum StackdownGlobal {
  Direction = 0,  // 1 clockwise, -1 counter clockwise
  Color = 1,      // current colour index into SD_COLORS (0..3), -1 before the first card
  TopCard = 2,    // numeric card index of the top discard, -1 if none
  DrawPile = 3,   // cards left in the draw pile
  DiscardSize = 4,
  Turn = 5,       // turn counter
  Phase = 6,      // StackdownPhase
}
export enum StackdownPhase { Deal = 0, Turn = 1, Ended = 2 }

export type StackdownAction =
  | { type: 'play'; card: string; color?: SdColor; call_last?: boolean; catch?: boolean }
  | { type: 'draw'; catch?: boolean }
  | { type: 'pass'; catch?: boolean }
  | { type: 'challenge'; catch?: boolean };

export type StackdownPresetId = 'aggressor' | 'hoarder' | 'controller' | 'defender' | 'balanced';
export interface StackdownStrategy { preset: StackdownPresetId }

export type CardBack = 'obsidian' | 'circuit' | 'chevron' | 'halo';
export interface StackdownLoadout {
  cardBack: CardBack;
  /** colour accent for the seat / name plate */
  accent: string; // #RRGGBB
}

/** Replay / live events. Hidden information (cards drawn) is NEVER in events; see replay.hands for the director view. */
export type StackdownEvent =
  | { t: number; type: 'deal'; players: number; hand: number; dealer: number }
  | { t: number; type: 'starter'; card: string; index: number; color: SdColor }
  | { t: number; type: 'turn'; player: number; turn: number }
  | { t: number; type: 'play'; player: number; card: string; index: number; color: SdColor; left: number }
  | { t: number; type: 'draw'; player: number; n: number; reason: 'no_play' | 'draw2' | 'wild4' | 'challenge' | 'caught' | 'penalty' }
  | { t: number; type: 'pass'; player: number }
  | { t: number; type: 'skip'; player: number }
  | { t: number; type: 'reverse'; direction: number }
  | { t: number; type: 'wild'; player: number; color: SdColor }
  | { t: number; type: 'challenge'; player: number; target: number; result: 'guilty' | 'innocent' }
  | { t: number; type: 'last_call'; player: number }
  | { t: number; type: 'caught'; player: number; by: number }
  | { t: number; type: 'reshuffle'; n: number }
  | { t: number; type: 'window'; index: number; player: number }
  | { t: number; type: 'win'; player: number; team: number; reason: string }
  | { t: number; type: 'end'; reason: string; winner: number | null };
