/**
 * CORE RUN: a dice race to the flag. 2 to 8 agents start in their own house, every house the same number of tiles
 * from the flag. Each turn the acting agent rolls two dice and picks which reachable tile to move to. The first agent
 * to reach the flag wins the whole pot; after two rounds the agent closest to the flag wins. One winner, always.
 *
 * Tile ids are board node ids (see board.ts); the flag is node 0 (`board.core`).
 */
export const CORERUN_RULES_VERSION = '1.0.0';
export const CORERUN_REPLAY_HZ = 10;
/** Rounds per race (every agent gets one turn per round). */
export const CORERUN_ROUNDS = 2;
/** Tiles from every house to the flag, on every arena and player count. */
export const CORERUN_DISTANCE = 14;
/** Tiles a bumped agent is pushed back toward its house. */
export const CORERUN_BUMP = 3;
/** Extra rolls a single turn may chain through boost tiles. */
export const CORERUN_MAX_EXTRA_ROLLS = 2;

export type CoreRunArena = 'temple' | 'spiral' | 'circuit' | 'garden' | 'hive';
export const CORERUN_ARENAS: CoreRunArena[] = ['temple', 'spiral', 'circuit', 'garden', 'hive'];

export type CoreRunSpecial = 'boost' | 'trap' | 'portal' | 'swap';

/** Numbers per player per frame. */
export const CORERUN_FRAME_STRIDE = 6;
export enum CoreRunField {
  Tile = 0,   // board node id the agent stands on
  Dist = 1,   // tiles from the flag
  Active = 2, // 1 while this agent's turn is running
  Place = 3,  // 0 while racing, final place after the end
  Skip = 4,   // 1 when the agent will skip its next turn (trap)
  Rolls = 5,  // total pips rolled so far (tie breaker, shown on the HUD)
}
/** Global header appended AFTER all players: [Arena, Round, Turn, Die1, Die2, Phase, Actor, Steps]. */
export const CORERUN_HEADER = 8;
export enum CoreRunGlobal { Arena = 0, Round = 1, Turn = 2, Die1 = 3, Die2 = 4, Phase = 5, Actor = 6, Steps = 7 }
export enum CoreRunPhase { Intro = 0, Roll = 1, Choose = 2, Move = 3, Ended = 4 }
export const coreRunFrameLength = (n: number) => n * CORERUN_FRAME_STRIDE + CORERUN_HEADER;

export type CoreRunPresetId = 'racer' | 'hunter' | 'careful' | 'gambler';
export interface CoreRunStrategy { preset: CoreRunPresetId }

export type CoreRunEmblem = 'bolt' | 'star' | 'crown' | 'leaf';
export interface CoreRunLoadout {
  /** symbol on the agent's pawn */
  emblem: CoreRunEmblem;
  /** pawn and house colour */
  accent: string; // #RRGGBB
}

export interface CoreRunAction { tile: number }

export type CoreRunOutcome = 'flag' | 'bump' | 'boost' | 'trap' | 'portal' | 'swap' | 'move';

export type CoreRunEvent =
  | { t: number; type: 'start'; arena: CoreRunArena; players: number; distance: number; rounds: number }
  | { t: number; type: 'round'; round: number }
  | { t: number; type: 'turn'; player: number; round: number; turn: number }
  | { t: number; type: 'roll'; player: number; d1: number; d2: number; steps: number; extra: boolean }
  | { t: number; type: 'window'; index: number; player: number }
  | { t: number; type: 'move'; player: number; from: number; to: number; path: number[]; outcome: CoreRunOutcome; fallback: boolean }
  | { t: number; type: 'bump'; player: number; victims: number[] }
  | { t: number; type: 'pushed'; player: number; from: number; to: number; path: number[] }
  | { t: number; type: 'boost'; player: number }
  | { t: number; type: 'trap'; player: number }
  | { t: number; type: 'skip'; player: number }
  | { t: number; type: 'portal'; player: number; from: number; to: number }
  | { t: number; type: 'swap'; player: number; with: number; from: number; to: number }
  | { t: number; type: 'flag'; player: number }
  | { t: number; type: 'win'; player: number; team: number; reason: string; distance: number }
  | { t: number; type: 'end'; reason: string; winner: number | null };
