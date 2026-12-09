/**
 * CHAOS GAMES: public types, constants and replay frame layout.
 * A four stage chaos championship for 8 to 16 robot agents inside one match, played on bright inflatable courses:
 *   Stage 1 OBSTACLE DASH  race a course of spinning bars, hammers, sliding walls and jump gaps
 *   Stage 2 TOWER CLIMB    race up a tower of orbiting platforms and sweeper traps
 *   Stage 3 CHAOS ARENA    a seeded set of mini games on a hex field: Floor Is Lava, Falling Tiles, Push Clash
 *   Stage 4 GRAND CHAOS    multi round gauntlet on a spinning platform, last agent standing wins
 * Coordinates: x right, y up, z forward (Obstacle Dash runs toward +z; arenas are centred at the origin).
 */
export const CG_NAME = 'ProxPlay Chaos Games';
export const CG_SHORT = 'Chaos Games';
export const CG_RULES_VERSION = '1.0.0';

export const CG_SIM_HZ = 30;
export const CG_REPLAY_HZ = 10;
export const CG_TICK_SEC = 0.5;
export const CG_PLAN_TTL = 6;

/* ---------------------------------------------------------------- runner physics */
export const CG_RADIUS = 0.42;
export const CG_SPEED = 6.0;
export const CG_ACCEL = 34;
export const CG_AIR_CONTROL = 0.45;
export const CG_GRAVITY = 22;
export const CG_JUMP_VY = 8.2;
export const CG_DIVE_SPEED = 10.5;
export const CG_DIVE_SEC = 0.45;
export const CG_DIVE_COOLDOWN = 2.8;
export const CG_PUSH_RANGE = 1.6;
export const CG_PUSH_IMPULSE = 8.5;
export const CG_PUSH_COOLDOWN = 2.4;
export const CG_STUN_SEC = 0.6;
export const CG_RESPAWN_SEC = 1.8;

/* ---------------------------------------------------------------- stages */
export type CgRoundType = 'dash' | 'tower' | 'arena' | 'grand';
export const CG_ROUND_TYPES: CgRoundType[] = ['dash', 'tower', 'arena', 'grand'];
export const CG_ROUND_LABEL: Record<CgRoundType, string> = { dash: 'Obstacle Dash', tower: 'Tower Climb', arena: 'Chaos Arena', grand: 'Grand Chaos' };
export const CG_ROUND_GOAL: Record<CgRoundType, string> = {
  dash: 'Beat a chaotic obstacle course.',
  tower: 'Race upwards through rotating platforms and traps.',
  arena: 'Survive a set of random mini games.',
  grand: 'Outlast the chaos gauntlet and be the last finalist.',
};
export type CgMiniGame = 'lava' | 'tiles' | 'clash';
export const CG_MINI_LABEL: Record<CgMiniGame, string> = { lava: 'Floor Is Lava', tiles: 'Falling Tiles', clash: 'Push Clash' };
export const CG_MINI_SEC = 22;
/** a cracked tile drops this long after it was first stepped on */
export const CG_TILE_DROP = 1.4;
export const CG_INTRO_SEC = 5;
export const CG_COUNTDOWN_SEC = 3;
export const CG_RESULTS_SEC = 5;
export const CG_END_SEC = 5;
export const CG_CAP: Record<CgRoundType, number> = { dash: 80, tower: 95, arena: 3 * CG_MINI_SEC + 30, grand: 95 };

export interface CgRoundPlan { round: number; type: CgRoundType; entrants: number; keep: number }

/* ---------------------------------------------------------------- loadout and strategy */
export type CgSuit = 'bouncer' | 'sprinter' | 'tumbler' | 'jester';
export const CG_SUITS: CgSuit[] = ['bouncer', 'sprinter', 'tumbler', 'jester'];
/** cosmetic only */
export interface ChaosGamesLoadout { suit: CgSuit; colorPrimary: string; colorSecondary: string; number: number }
export type CgPresetId = 'balanced' | 'daredevil' | 'careful' | 'brawler';
export interface CgStrategy { preset: CgPresetId; skill: number }

/* ---------------------------------------------------------------- action */
export interface CgPlan {
  move: [number, number] | null;
  goto: [number, number] | null;
  /** jump once at the next moment the runner stands on something */
  jump: boolean;
  /** armed jump: the engine jumps for you at the edge of your platform (moving off it) and over low bars about to hit */
  autoJump: boolean;
  /** dive forward (low and fast, slides under high bars) */
  dive: boolean;
  /** shove the closest runner in front (Chaos Arena and Grand Chaos) */
  push: boolean;
  /** plan id: a jump / dive / push fires once per plan */
  seq: number;
}

/* ---------------------------------------------------------------- frames */
export const CG_FRAME_STRIDE = 10;
export enum CgField { X = 0, Y = 1, Z = 2, Yaw = 3, State = 4, Flags = 5, Progress = 6, Speed = 7, Order = 8, Aux = 9 }
export enum CgState { Idle = 0, Run = 1, Jump = 2, Fall = 3, Dive = 4, Stun = 5, Out = 6, Qualified = 7, Victory = 8, Respawn = 9, Push = 10 }
export enum CgFlag { Eliminated = 1, Grounded = 2, Pushed = 4, OnLava = 8 }
export const CG_GLOBAL_FIELDS = 10;
export enum CgGlobal { Round = 0, Phase = 1, PhaseTime = 2, Alive = 3, Keep = 4, Qualified = 5, Mini = 6, MiniTime = 7, Leader = 8, Rings = 9 }
export enum CgPhase { Intro = 0, Countdown = 1, Play = 2, Results = 3, Ended = 4 }
