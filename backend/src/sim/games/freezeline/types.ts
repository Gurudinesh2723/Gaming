/**
 * FREEZE LINE: public types, constants and replay frame layout. Up to 50 robot agents cross a field toward the finish
 * line while the Beacon Sentinel (a tall signal tower with a light eye) switches between GO and STOP. Anyone still
 * moving after the reaction grace of a STOP is zapped out to the stands. Four knockout stages, each a new venue.
 *
 * Field coordinates: z = distance from the start line (0) toward the finish line (`stage.length`), x = lateral
 * (right +, 0 = centre line). The tower stands beyond the finish line, looking back down the field.
 */

/** Product name in ONE place. */
export const FREEZELINE_NAME = 'ProxPlay Freeze Line';
export const FREEZELINE_SHORT = 'Freeze Line';
export const FREEZELINE_RULES_VERSION = '1.0.0';

/** physics steps per game second */
export const FL_SIM_HZ = 30;
/** replay frames per game second */
export const FL_REPLAY_HZ = 10;
/** a decision tick (plan applied) every this many game seconds; the sim never pauses for agents */
export const FL_TICK_SEC = 1.5;
/** an external plan stays in effect this long without a fresh submission, then the fallback preset takes over */
export const FL_PLAN_TTL = 12;

/* ---------------------------------------------------------------- core rule numbers */
/** reaction grace after a STOP lights: moving later than this gets you zapped */
export const FL_GRACE = 0.3;
/** "moving" means faster than this (m/s) */
export const FL_ZAP_SPEED = 0.15;
/** the eye charges amber this long before the warning beat sounds (not visible in fog) */
export const FL_CHARGE_SEC = 0.25;
export const FL_RADIUS = 0.36;

export type FlPace = 'walk' | 'jog' | 'sprint';
export const FL_PACES: FlPace[] = ['walk', 'jog', 'sprint'];
/** top speed (m/s), acceleration and braking (m/s²) per pace, before frame and stage factors */
export const FL_PACE_DEF: Record<FlPace, { speed: number; accel: number; brake: number }> = {
  walk: { speed: 1.7, accel: 5.5, brake: 15 },
  jog: { speed: 3.3, accel: 5.5, brake: 7.5 },
  sprint: { speed: 5.2, accel: 5, brake: 5.2 },
};
export const FL_STAMINA_DRAIN = 0.11;
export const FL_STAMINA_REGEN = 0.07;
export const FL_STAMINA_REST = 0.2;

export type FlBrake = 'early' | 'cue' | 'late';
export const FL_BRAKES: FlBrake[] = ['early', 'cue', 'late'];
export type FlRestart = 'chime' | 'light';
export const FL_RESTARTS: FlRestart[] = ['chime', 'light'];

/* ---------------------------------------------------------------- stages */
export type FlStageKind = 'neon' | 'cherry' | 'salt' | 'orbital';
export const FL_STAGE_KINDS: FlStageKind[] = ['neon', 'cherry', 'salt', 'orbital'];
export interface FlStageDef {
  kind: FlStageKind; label: string; venue: string; title: string;
  length: number; width: number; cap: number;
  /** warning beat length (s) */
  warn: number;
  /** green length range (s), red length range (s) */
  green: [number, number]; red: [number, number];
  shortGreen: number; flicker: number; doubleRed: number;
  /** braking and acceleration multipliers (orbital: low gravity) */
  brakeK: number; accelK: number;
  fog: boolean; mirage: boolean; slick: boolean; devils: boolean; lowGravity: boolean;
  barrierRows: number; pads: number;
}
export const FL_STAGES: Record<FlStageKind, FlStageDef> = {
  neon: {
    kind: 'neon', label: 'Neon City Boulevard', venue: 'neon-boulevard', title: 'Stage 1',
    length: 46, width: 30, cap: 75, warn: 0.85, green: [2.4, 5.2], red: [1.8, 3.4], shortGreen: 0.12, flicker: 0.14, doubleRed: 0.08,
    brakeK: 1, accelK: 1, fog: false, mirage: false, slick: false, devils: false, lowGravity: false, barrierRows: 2, pads: 8,
  },
  cherry: {
    kind: 'cherry', label: 'Cherry Garden Courtyard', venue: 'cherry-courtyard', title: 'Stage 2',
    length: 50, width: 30, cap: 80, warn: 0.85, green: [2.2, 4.8], red: [1.8, 3.6], shortGreen: 0.16, flicker: 0.1, doubleRed: 0.16,
    brakeK: 1, accelK: 1, fog: true, mirage: false, slick: true, devils: false, lowGravity: false, barrierRows: 3, pads: 6,
  },
  salt: {
    kind: 'salt', label: 'Salt Flat Mirage', venue: 'salt-mirage', title: 'Stage 3',
    length: 56, width: 32, cap: 85, warn: 0.8, green: [2.0, 4.6], red: [1.8, 3.6], shortGreen: 0.18, flicker: 0.4, doubleRed: 0.18,
    brakeK: 1, accelK: 1, fog: false, mirage: true, slick: false, devils: true, lowGravity: false, barrierRows: 1, pads: 5,
  },
  orbital: {
    kind: 'orbital', label: 'Orbital Deck', venue: 'orbital-deck', title: 'Final',
    length: 44, width: 24, cap: 90, warn: 1.05, green: [1.9, 4.4], red: [1.8, 3.6], shortGreen: 0.2, flicker: 0.16, doubleRed: 0.26,
    brakeK: 0.7, accelK: 0.8, fog: false, mirage: false, slick: false, devils: false, lowGravity: true, barrierRows: 2, pads: 3,
  },
};

/** low barrier row across the field at z with open gaps [x0, x1] (knee high, never blocks the view) */
export interface FlBarrier { id: number; z: number; depth: number; gaps: [number, number][] }
/** safe pad: standing still on it protects you from one STOP (single use per pad) */
export interface FlPad { id: number; x: number; z: number; r: number }
/** slick zone (petal stones): braking power x0.55 inside */
export interface FlSlick { id: number; x0: number; x1: number; z0: number; z1: number }
/** dust devil: centre x(t) = x0 + ax sin(wx t + px), z(t) = z0 + az sin(wz t + pz), radius r; it shoves what it touches */
export interface FlDevil { id: number; x0: number; z0: number; ax: number; az: number; wx: number; wz: number; px: number; pz: number; r: number }

export interface FlField {
  round: number; kind: FlStageKind; label: string; length: number; width: number;
  barriers: FlBarrier[]; pads: FlPad[]; slicks: FlSlick[]; devils: FlDevil[];
  /** start grid: x positions per row, row z offsets */
  tower: { x: number; z: number };
}

export interface FlRoundPlan { round: number; kind: FlStageKind; entrants: number; quota: number; final: boolean }

/* ---------------------------------------------------------------- loadout / strategy */
export type FlFrame = 'dash' | 'glide' | 'anchor' | 'spark';
export const FL_FRAMES: FlFrame[] = ['dash', 'glide', 'anchor', 'spark'];
export interface FlFrameDef { id: FlFrame; label: string; description: string; speed: number; brake: number; mass: number }
export const FL_FRAME_DEFS: Record<FlFrame, FlFrameDef> = {
  dash: { id: 'dash', label: 'Dash', description: 'Balanced frame.', speed: 1, brake: 1, mass: 1 },
  glide: { id: 'glide', label: 'Glide', description: 'Light and quick: 4% faster, brakes 6% weaker, easier to shove.', speed: 1.04, brake: 0.94, mass: 0.85 },
  anchor: { id: 'anchor', label: 'Anchor', description: 'Heavy: 4% slower, brakes 8% harder, hard to shove.', speed: 0.96, brake: 1.08, mass: 1.25 },
  spark: { id: 'spark', label: 'Spark', description: 'Quick off the line: 15% faster acceleration, 2% slower top speed.', speed: 0.98, brake: 1, mass: 0.95 },
};
export interface FreezeLineLoadout { frame: FlFrame; colorPrimary: string; colorSecondary: string; number: number }
export type FreezeLinePresetId = 'steady' | 'daredevil' | 'reader' | 'bumper' | 'clock';
export interface FreezeLineStrategy { preset: FreezeLinePresetId }

/* ---------------------------------------------------------------- plan (the action) */
export interface FreezeLinePlan {
  /** pace while the light is green */
  pace: FlPace;
  /** when to brake: early (eye charge, earliest, fooled by flickers, blind in fog), cue (warning beat), late (squeeze the grace) */
  brake: FlBrake;
  /** late braking safety margin (s) */
  margin: number;
  /** restart on the go chime (safe) or on the light (faster, falls for a double red) */
  restart: FlRestart;
  /** target lateral line -1 (left edge) .. 1 (right edge); null keeps your own line */
  lane: number | null;
  /** steer to the nearest free safe pad ahead and wait there through STOPs */
  pad: boolean;
  /** bump rivals ahead during the warning beat (they may be knocked into motion on red) */
  push: boolean;
}

/* ---------------------------------------------------------------- signal */
export enum FlLight { Green = 0, Charge = 1, Cue = 2, Red = 3, Fake = 4, Flicker = 5, Off = 6 }
export const FL_LIGHT_NAME = ['green', 'charge', 'warning', 'stop', 'fake_green', 'flicker', 'off'];

/* ---------------------------------------------------------------- frames */
export const FL_FRAME_STRIDE = 8;
export enum FreezeLineField {
  X = 0, Z = 1, Yaw = 2, State = 3, Speed = 4, Pace = 5, Flags = 6, Order = 7,
}
export enum FlState { Idle = 0, Move = 1, Brake = 2, Frozen = 3, Zapped = 4, Out = 5, Crossed = 6, Spectate = 7, Wobble = 8 }
export const FL_FLAG = { Pad: 1, PadUsed: 2, Out: 4, Pushed: 8, Sprint: 16, Slick: 32, Stamina: 64 } as const;
export const FL_GLOBAL_FIELDS = 10;
export enum FlGlobal { Round = 0, Phase = 1, PhaseTime = 2, Light = 3, LightTime = 4, Crossed = 5, Quota = 6, Active = 7, Leader = 8, TimeLeft = 9 }
export enum FlPhase { Intro = 0, Countdown = 1, Race = 2, Results = 3, Ended = 4 }
export const FL_INTRO_SEC = 6;
export const FL_COUNTDOWN_SEC = 3;
export const FL_RESULTS_SEC = 5;
export const FL_END_SEC = 5;
/** zap animation before the agent is beamed to the stands */
export const FL_ZAP_SEC = 1.1;
