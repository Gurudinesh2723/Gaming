/**
 * PROXPLAY KNOCKOUT — public types & replay frame layout (1v1 robot boxing).
 * Ring: square, centred at origin, ring position x in [-KNOCKOUT_RING_HALF, KNOCKOUT_RING_HALF] (metres), z lateral.
 * Boxer 0 starts at negative x facing +x; boxer 1 at positive x facing -x.
 */
export const KNOCKOUT_RULES_VERSION = '1.0.0';
export const KNOCKOUT_REPLAY_HZ = 30;
export const KNOCKOUT_RING_HALF = 3;
export const KNOCKOUT_ROUNDS = 3;
export const KNOCKOUT_EXCHANGES_PER_ROUND = 12;
/** Replay seconds per exchange (wind-up 0..0.9, impact at ~0.9, recovery to 2.0). */
export const KNOCKOUT_EXCHANGE_SEC = 2;
export const KNOCKOUT_WINDUP_SEC = 0.9;
/** Numbers per boxer per frame. */
export const KNOCKOUT_FRAME_STRIDE = 11;
/** Global header appended AFTER the two boxers: frame.length = 2*KNOCKOUT_FRAME_STRIDE + KNOCKOUT_GLOBAL_FIELDS. */
export const KNOCKOUT_GLOBAL_FIELDS = 4;
export const KNOCKOUT_GLOBAL_OFFSET = 2 * KNOCKOUT_FRAME_STRIDE;

export enum KnockoutField {
  X = 0, Z = 1,
  Facing = 2,       // radians (0 = facing +x, PI = facing -x)
  Health = 3,       // 0..1
  Stamina = 4,      // 0..1
  Guard = 5,        // 0..1 guard integrity
  AnimState = 6,    // KnockoutAnim
  AnimProgress = 7, // 0..1 progress through the current anim
  KnockedDown = 8,  // 0/1
  Target = 9,       // 0 head, 1 body (for punches)
  HitReact = 10,    // 0..1 intensity of current hit reaction (decays)
}

/** Global fields at frame[KNOCKOUT_GLOBAL_OFFSET + k]. */
export enum KnockoutGlobal { Round = 0, Exchange = 1, Phase = 2, Count = 3 }
/** Phase: what is happening in the ring now. Count = referee count (0..10) while a boxer is down. */
export enum KnockoutPhase { Intro = 0, Windup = 1, Impact = 2, Recover = 3, Count = 4, RoundBreak = 5, Ended = 6 }

export enum KnockoutAnim {
  Idle = 0, Jab = 1, Cross = 2, Hook = 3, Uppercut = 4, Block = 5, Dodge = 6, Clinch = 7, Recover = 8,
  HitHead = 9, HitBody = 10, Down = 11, GetUp = 12, Victory = 13, KO = 14, Stagger = 15,
}

export type KnockoutMove = 'jab' | 'cross' | 'hook' | 'uppercut' | 'block' | 'dodge' | 'clinch' | 'recover';
export type KnockoutTarget = 'head' | 'body';
export type BoxerFrame = 'slugger' | 'outboxer' | 'swarmer' | 'counterpuncher';

export interface BoxerConfig {
  frame: BoxerFrame;
  colorPrimary: string;   // #RRGGBB
  colorSecondary: string; // #RRGGBB
  name: string;           // ring name, <= 24 chars
}

/** External action for one exchange window. */
export interface KnockoutAction { move: KnockoutMove; target?: KnockoutTarget }

export type KnockoutPresetId = 'slugger' | 'outboxer' | 'counterpuncher' | 'swarmer' | 'adaptive';
export interface KnockoutStrategy { preset: KnockoutPresetId }

/** Outcome tag for one boxer in an exchange. */
export type KnockoutOutcome =
  | 'landed' | 'blocked' | 'dodged' | 'countered' | 'traded' | 'clinched' | 'whiffed' | 'rested' | 'stuffed' | 'neutral';

export type KnockoutEvent =
  | { t: number; type: 'exchange'; round: number; idx: number; moves: [KnockoutAction, KnockoutAction];
      outcome: [KnockoutOutcome, KnockoutOutcome]; damage: [number, number]; impactT: number; counter: number | null }
  | { t: number; type: 'knockdown'; a: number; by: number; round: number; idx: number }
  | { t: number; type: 'count'; a: number; n: number }
  | { t: number; type: 'getup'; a: number; at: number }
  | { t: number; type: 'round_start'; round: number }
  | { t: number; type: 'round_end'; round: number; scores: [number, number]; totals: [number, number] }
  | { t: number; type: 'ko'; a: number; by: number; kind: 'KO' | 'TKO'; round: number }
  | { t: number; type: 'window'; index: number }
  | { t: number; type: 'end'; reason: 'KO' | 'TKO' | 'decision' | 'draw'; winner: number | null };
