/**
 * CHAOS RUN: public types, constants and replay frame layout (obstacle elimination race, 8 to 16 robot runners,
 * knockout rounds, procedurally generated courses, real time plans instead of paused decision windows).
 *
 * Course coordinates: z = distance along the course (start line at 0, finish line at `course.length`), x = lateral
 * (right +, 0 = centre line), y = up. The final is a round arena centred at (0, 0).
 */

/** Product name in ONE place (working title, easy to rename). */
export const CHAOSRUN_NAME = 'ProxPlay Knockdown Dash';
export const CHAOSRUN_SHORT = 'Knockdown Dash';

export const CHAOSRUN_RULES_VERSION = '1.1.0';
/** physics steps per game second */
export const CR_SIM_HZ = 30;
/** replay frames per game second */
export const CHAOSRUN_REPLAY_HZ = 10;
/** a decision tick (plan applied) every this many game seconds; the sim never pauses for agents */
export const CR_TICK_SEC = 1.5;
/** an external plan stays in effect this long without a fresh submission, then the fallback preset takes over */
export const CR_PLAN_TTL = 12;

/* ---------------------------------------------------------------- runner physics */
export const CR_RADIUS = 0.42;
export const CR_GRAVITY = 20;
export const CR_GO_SPEED = 4.0;
export const CR_SPRINT_SPEED = 5.6;
export const CR_DASH_SPEED = 8.5;
export const CR_DASH_SEC = 0.45;
export const CR_JUMP_VY = 6.4;
export const CR_JUMP_COOLDOWN = 1.3;
export const CR_DASH_COOLDOWN = 2.5;
export const CR_DASH_CHARGES = 3;
export const CR_SHIELD_CHARGES = 2;
export const CR_SHIELD_SEC = 2.2;
export const CR_STUN_SEC = 0.8;
export const CR_STUMBLE_SEC = 0.7;
export const CR_RESPAWN_SEC = 2.2;
/** below this height a falling runner is gone (respawn in race rounds, out in the final) */
export const CR_FALL_Y = -3;
export const CR_TILE_CRACK_SEC = 0.75;
/** sprint drains stamina (per second), go and wait refill it */
export const CR_STAMINA_DRAIN = 0.1;
export const CR_STAMINA_REGEN = 0.06;
export const CR_STAMINA_REST = 0.2;

/* ---------------------------------------------------------------- rounds */
export type CrRoundType = 'hammer' | 'floor' | 'laser' | 'bridge' | 'conveyor' | 'wind' | 'tide' | 'final';
export const CR_RACE_TYPES: CrRoundType[] = ['hammer', 'floor', 'laser', 'bridge', 'conveyor', 'wind', 'tide'];
export const CR_ROUND_LABEL: Record<CrRoundType, string> = {
  hammer: 'Hammer Rush', floor: 'Falling Floor', laser: 'Laser Sweep', bridge: 'Rotating Bridge',
  conveyor: 'Conveyor Chaos', wind: 'Wind Tunnel', tide: 'Rising Tide', final: 'Final: Shrinking Core',
};
export const CR_INTRO_SEC = 6;
export const CR_COUNTDOWN_SEC = 3;
export const CR_RESULTS_SEC = 5;
export const CR_END_SEC = 4;
export const CR_RACE_CAP = 115;
export const CR_FINAL_CAP = 95;

export type CrSegKind = 'pad' | 'hammer' | 'floor' | 'laser' | 'bridge' | 'conveyor' | 'wind' | 'tide';
export interface CrSegment { id: number; kind: CrSegKind; z0: number; z1: number; hw: number; rail: boolean }
/** swinging hammer: head centre x(t) = amp·sin(omega·t + phase), head spans x ± hx and z ± hz, cannot be jumped */
export interface CrPendulum { id: number; z: number; amp: number; omega: number; phase: number; hx: number; hz: number }
/** spinning hammer: arm angle a(t) = omega·t + phase around (x, z), reach r, low bar (jumpable) up to y 0.55 */
export interface CrRotor { id: number; x: number; z: number; r: number; omega: number; phase: number }
/**
 * laser gate at z. `gap`: tall beam across the width except a moving gap centred at amp·sin(omega·t + phase), width gap.
 * `pulse`: tall beam, on while frac(t / period + phase) < duty. `low`: knee high beam, always on, jump it.
 */
export interface CrLaser { id: number; z: number; mode: 'gap' | 'pulse' | 'low'; amp: number; omega: number; phase: number; gap: number; period: number; duty: number }
/** falling floor grid: cols × rows tiles of `size` m, tile (c, r) spans x0 + c·size .. +size, z0 + r·size .. +size */
export interface CrTileGrid { id: number; x0: number; z0: number; cols: number; rows: number; size: number; base: number }
/** rolling bridge span between z0 and z1, half width hw, roll(t) = amp·sin(omega·t + phase) (radians, + tips right side down) */
export interface CrBridge { id: number; z0: number; z1: number; hw: number; amp: number; omega: number; phase: number }
/** final arena: rings (outer first) drop at goT + at; the sweeper bar (jumpable, y up to 0.55) turns faster over time */
export interface CrFinal {
  r0: number;
  rings: { rIn: number; rOut: number; at: number }[];
  sweeper: { omega0: number; accel: number; phase: number; startAt: number; dir: number };
  /** second sweeper (opposite direction) joins at this round time */
  sweeper2At: number;
  bumpers: { x: number; z: number; r: number }[];
}

/** conveyor belt panel x0..x1 by z0..z1: belt speed along +z is v(t) = speed * clamp(2.5 * sin(omega*t + phase), -1, 1) */
export interface CrBelt { id: number; z0: number; z1: number; x0: number; x1: number; speed: number; omega: number; phase: number }
/** gust zone z0..z1 (full width, no rails): while frac(t/period + phase) < duty the wind pushes along dir (+1 = toward +x) */
export interface CrFan { id: number; z0: number; z1: number; dir: 1 | -1; force: number; period: number; duty: number; phase: number }
/** flood basin z0..z1 (full width): the floor is under water (void) while frac(t/period + phase) < duty */
export interface CrTide { id: number; z0: number; z1: number; hw: number; period: number; duty: number; phase: number }

export interface CrCourse {
  round: number;
  type: CrRoundType;
  label: string;
  /** finish line (race rounds) */
  length: number;
  /** pads: start pad begins at z = -10, finish pad ends at length + 12 */
  segments: CrSegment[];
  pendulums: CrPendulum[];
  rotors: CrRotor[];
  lasers: CrLaser[];
  grids: CrTileGrid[];
  bridges: CrBridge[];
  /** conveyor belt panels (rules 1.1; absent in older replays) */
  belts?: CrBelt[];
  /** wind gust zones (rules 1.1) */
  fans?: CrFan[];
  /** flood basins (rules 1.1) */
  tides?: CrTide[];
  /** difficulty level of the round (1 = first round; later rounds run hazards faster) */
  level?: number;
  final: CrFinal | null;
  /** respawn points (segment starts) */
  checkpoints: number[];
}

export interface CrRoundPlan { round: number; type: CrRoundType; entrants: number; quota: number; level?: number }

/* ---------------------------------------------------------------- loadout / strategy */
export type CrFrame = 'strider' | 'bolt' | 'anvil' | 'spring';
export const CR_FRAMES: CrFrame[] = ['strider', 'bolt', 'anvil', 'spring'];
export interface CrFrameDef { id: CrFrame; label: string; description: string; speed: number; mass: number; jump: number }
export const CR_FRAME_DEFS: Record<CrFrame, CrFrameDef> = {
  strider: { id: 'strider', label: 'Strider', description: 'Balanced runner frame.', speed: 1, mass: 1, jump: 1 },
  bolt: { id: 'bolt', label: 'Bolt', description: 'Light and quick: 4% faster, knocked back 15% further.', speed: 1.04, mass: 0.85, jump: 1 },
  anvil: { id: 'anvil', label: 'Anvil', description: 'Heavy chassis: 4% slower, knocked back 25% less, wins shoves.', speed: 0.96, mass: 1.25, jump: 0.97 },
  spring: { id: 'spring', label: 'Spring', description: 'Long legs: jumps 12% higher and further, 2% slower.', speed: 0.98, mass: 0.95, jump: 1.12 },
};
export interface ChaosRunLoadout { frame: CrFrame; colorPrimary: string; colorSecondary: string; number: number }

export type ChaosRunPresetId = 'steady' | 'sprinter' | 'saver' | 'reader';
export interface ChaosRunStrategy { preset: ChaosRunPresetId }

/* ---------------------------------------------------------------- plan (the action) */
export type CrPace = 'go' | 'sprint' | 'wait' | 'careful';
export type CrAbility = 'none' | 'jump' | 'dash' | 'shield';
export const CR_PACES: CrPace[] = ['go', 'sprint', 'wait', 'careful'];
export const CR_ABILITIES: CrAbility[] = ['none', 'jump', 'dash', 'shield'];
export interface ChaosRunPlan {
  /** target lateral position, -1 (left edge) .. 1 (right edge) of the walkway ahead; final: target x across the arena */
  lane: number;
  pace: CrPace;
  /** armed ability: the autopilot fires it at the next useful moment while this plan is in effect */
  ability: CrAbility;
  /** optional hold point (course metres): run there and hold until a new plan arrives */
  waitAt: number | null;
  /** final only: target z across the arena, -1..1 */
  depth: number;
}

/* ---------------------------------------------------------------- frames */
export const CHAOSRUN_FRAME_STRIDE = 8;
export enum ChaosRunField {
  X = 0,
  Y = 1,
  Z = 2,
  Yaw = 3,    // facing (radians, 0 = +z, + turns toward +x)
  State = 4,  // CrState
  Speed = 5,  // horizontal speed m/s
  Flags = 6,  // bit 1 shield, 2 sprint, 4 airborne, 8 eliminated this match, 16 respawning
  Order = 7,  // qualify order in the current round (1..), 0 = not yet
}
export enum CrState { Idle = 0, Run = 1, Jump = 2, Dash = 3, Stumble = 4, Fall = 5, Out = 6, Qualified = 7, Zapped = 8, Wait = 9, Respawn = 10, Spectate = 11 }
export const CHAOSRUN_GLOBAL_FIELDS = 8;
export enum ChaosRunGlobal {
  Round = 0,     // 0-based round index
  Phase = 1,     // CrPhase
  PhaseTime = 2, // seconds since the phase started
  Qualified = 3, // qualified so far this round (final: survivors)
  Quota = 4,     // qualifying places this round (final: 1)
  Active = 5,    // runners still racing / standing
  ArenaR = 6,    // final: current safe radius (0 otherwise)
  Leader = 7,    // slot of the race leader (-1 none)
}
export enum CrPhase { Intro = 0, Countdown = 1, Race = 2, Results = 3, Final = 4, Ended = 5 }
