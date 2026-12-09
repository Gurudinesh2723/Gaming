/**
 * RELIC RUSH: public types, constants and replay frame layout. 8 to 16 robot runners each grab a relic and flee the
 * Relic Warden down a 3 lane causeway that keeps getting faster. Knockout stages on four venues (Jungle Ruins, Desert
 * Canyon, Ice Caverns, Sky Citadel final). Real time windows: the run never pauses for agents.
 *
 * Course coordinates: `s` = metres along the causeway centre line (start line 0, finish line `course.finish`), lane
 * -1 (left) / 0 (centre) / 1 (right) as seen by a runner facing the run direction. World x/z come from `pathPos`.
 */

/** Product name in ONE place (working title, easy to rename). */
export const RELICRUSH_NAME = 'ProxPlay Relic Rush';
export const RELICRUSH_SHORT = 'Relic Rush';
export const RELICRUSH_RULES_VERSION = '1.0.0';

/** physics steps per game second */
export const RR_SIM_HZ = 30;
/** replay frames per game second */
export const RELICRUSH_REPLAY_HZ = 10;
/** decision tick (plan applied) every this many game seconds; the run never pauses */
export const RR_TICK_SEC = 1;
/** an external plan stays in charge this long without a fresh submission, then the fallback preset takes over */
export const RR_PLAN_TTL = 8;

/* ---------------------------------------------------------------- geometry */
export const RR_LANE_W = 2.4;
export const RR_CELL = 18;
export const RR_FILLET = 6;
/** an obstacle comes into view (observation, answers accepted) this many metres ahead */
export const RR_HORIZON = 54;

/* ---------------------------------------------------------------- pace and moves */
export const RR_V0 = 7.5;
export const RR_ACCEL = 0.1;
export const RR_VMAX = 16;
/** later stages start this much faster per stage index */
export const RR_STAGE_SPEEDUP = 0.05;
export const RR_JUMP_SEC = 0.62;
export const RR_JUMP_H = 1.3;
export const RR_SLIDE_SEC = 0.75;
/** a jump or slide fires this long before the runner reaches the obstacle */
export const RR_LEAD_SEC = 0.3;
export const RR_LANE_SEC = 0.26;
export const RR_LANE_SEC_ICE = 0.5;
export const RR_STUMBLE_SEC = 1.0;
export const RR_STUMBLE_MUL = 0.5;
/** a second stumble within this many seconds of the last one is a catch */
export const RR_STUMBLE_WINDOW = 10;
export const RR_DASH_SEC = 1.6;
export const RR_DASH_MUL = 1.5;
export const RR_SHIELD_SEC = 9;
export const RR_MAGNET_SEC = 7;
export const RR_SAND_MUL = 1.22;
/** runners in the leader's lane up to this far behind it run in the relic glare */
export const RR_GLARE_LEN = 9;
export const RR_GLARE_MUL = 0.94;
/** you cannot run through a runner ahead in your lane: you hold this gap behind it */
export const RR_BLOCK_GAP = 1.2;
/** head start per coin carried into the next stage, and its cap */
export const RR_COIN_HEAD = 0.06;
export const RR_HEAD_MAX = 3;

/* ---------------------------------------------------------------- guardian */
export const RR_GUARD_DELAY = 2.2;
export const RR_GUARD_START = -16;
export const RR_GUARD_GAP0 = 8;
export const RR_GUARD_GAP1 = 2.6;
/** after a catch the Warden draws in the relic for this long (slower) */
export const RR_GUARD_FEED = 1.4;

/* ---------------------------------------------------------------- stage flow */
export const RR_INTRO_SEC = 7;
export const RR_COUNTDOWN_SEC = 3;
export const RR_RESULTS_SEC = 5;
export const RR_END_SEC = 5;
export const RR_STAGE_CAP = 120;
export const RR_FINAL_CAP = 130;

export type RrKind = 'jungle' | 'desert' | 'ice' | 'sky';
export const RR_KINDS: RrKind[] = ['jungle', 'desert', 'ice', 'sky'];
export const RR_KIND_LABEL: Record<RrKind, string> = {
  jungle: 'Jungle Ruins', desert: 'Desert Canyon', ice: 'Ice Caverns', sky: 'Sky Citadel',
};

export type RrCell = 'open' | 'low' | 'high' | 'block' | 'gap';
export type RrRowKind =
  | 'log' | 'vines' | 'blockade' | 'mixed' | 'bridge' | 'split' | 'corner'
  | 'pillar' | 'icicle' | 'crumble' | 'arch' | 'drift';
export type RrMove = 'run' | 'jump' | 'slide' | 'turn' | 'shortcut';
export const RR_MOVES: RrMove[] = ['run', 'jump', 'slide', 'turn', 'shortcut'];
export type RrItem = 'dash' | 'shield' | 'magnet';
export const RR_ITEMS: RrItem[] = ['dash', 'shield', 'magnet'];
export const RR_ITEM_CODE: Record<RrItem, number> = { dash: 1, shield: 2, magnet: 3 };

/** one obstacle row across the three lanes (index 0 = lane -1 left, 1 = centre, 2 = right) */
export interface RrRow {
  id: number; s: number; kind: RrRowKind; lanes: [RrCell, RrCell, RrCell];
  /** corner: +1 turns right, -1 turns left */
  turn?: 1 | -1;
  /** corner shortcut plank on the inner lane: holds this many runners, saves `gain` metres */
  plank?: { holds: number; gain: number };
  /** toppling pillar / falling icicle: when the first runner passes s - `dist`, lane `lane` becomes `becomes` after `delay` s */
  topple?: { lane: -1 | 0 | 1; dist: number; delay: number; becomes: RrCell };
  /** crumbling tiles: lane `lane` drops away after `holds` runners crossed it */
  crumble?: { lane: -1 | 0 | 1; holds: number };
}
export interface RrCoinRun { id: number; s0: number; lane: -1 | 0 | 1; n: number; gap: number }
export interface RrPickup { id: number; s: number; lane: -1 | 0 | 1; item: RrItem }
/** wind gust zone (sky): at each gust onset runners inside s0..s1 are pushed one lane toward `dir` */
export interface RrGust { id: number; s0: number; s1: number; dir: 1 | -1; period: number; duty: number; phase: number }
export interface RrZone { s0: number; s1: number }

/** causeway centre line pieces (straight lines and 90 degree fillet arcs) */
export type RrSeg =
  | { k: 'line'; s0: number; s1: number; x: number; z: number; dx: number; dz: number }
  | { k: 'arc'; s0: number; s1: number; cx: number; cz: number; r: number; a0: number; turn: 1 | -1 };

export interface RrCourse {
  stage: number; kind: RrKind; label: string; final: boolean;
  /** grid the route was walked on */
  gridCols: number; gridRows: number; cell: number;
  /** route corner points (x, z), start extension first, finish extension last */
  pts: [number, number][];
  segs: RrSeg[];
  /** first and last s of the causeway (start plaza begins at sMin, run out ends at sMax) */
  sMin: number; sMax: number;
  finish: number;
  rows: RrRow[];
  coins: RrCoinRun[];
  items: RrPickup[];
  gusts: RrGust[];
  /** desert sand chutes: faster, lane locked */
  sand: RrZone[];
  /** ice: slick stretches (slow lane changes) */
  slick: RrZone[];
  /** world extents of the causeway */
  bounds: { x0: number; x1: number; z0: number; z1: number };
}

export interface RrStagePlan { stage: number; kind: RrKind; entrants: number; quota: number; final: boolean; title: string }

/* ---------------------------------------------------------------- loadout / strategy */
export type RrFrame = 'sprinter' | 'vaulter' | 'tracker' | 'bulwark';
export const RR_FRAMES: RrFrame[] = ['sprinter', 'vaulter', 'tracker', 'bulwark'];
export interface RrFrameDef { id: RrFrame; label: string; description: string }
/** frames are cosmetic body styles (fairness: every runner has the same physics) */
export const RR_FRAME_DEFS: Record<RrFrame, RrFrameDef> = {
  sprinter: { id: 'sprinter', label: 'Sprinter', description: 'Lean racing chassis with a swept crest.' },
  vaulter: { id: 'vaulter', label: 'Vaulter', description: 'Long limbed acrobat frame with a twin fin crest.' },
  tracker: { id: 'tracker', label: 'Tracker', description: 'Scout frame with a wide visor and shoulder lamps.' },
  bulwark: { id: 'bulwark', label: 'Bulwark', description: 'Broad armoured frame with a plated crest.' },
};
export interface RelicRushLoadout { frame: RrFrame; colorPrimary: string; colorSecondary: string; number: number }

export type RelicRushPresetId = 'steady' | 'collector' | 'dasher' | 'gambler';
export interface RelicRushStrategy { preset: RelicRushPresetId }

/* ---------------------------------------------------------------- plan (the action) */
export interface RrAnswer { lane: -1 | 0 | 1 | null; move: RrMove }
export interface RelicRushPlan {
  /** lane to hold between obstacles (null: keep the current lane) */
  lane: -1 | 0 | 1 | null;
  /** answers per obstacle row id */
  answers: Record<number, RrAnswer>;
  /** fire the held item at the next tick */
  use: RrItem | 'none';
}

/* ---------------------------------------------------------------- frames */
export const RELICRUSH_FRAME_STRIDE = 9;
export enum RrField {
  S = 0,      // metres along the causeway
  Lane = 1,   // lateral lane position -1..1 (float while changing lanes)
  Y = 2,      // jump height (m)
  State = 3,  // RrState
  Flags = 4,  // RFL bits
  Speed = 5,  // m/s
  Order = 6,  // qualify / finish order this stage (1..), 0 = not yet
  Coins = 7,  // coins this stage
  Item = 8,   // held item 0 none, 1 dash, 2 shield, 3 magnet
}
export enum RrState { Idle = 0, Run = 1, Jump = 2, Slide = 3, Stumble = 4, Dash = 5, Caught = 6, Out = 7, Qualified = 8, Fall = 9, Spectate = 10, Won = 11 }
export const RFL = { Shield: 1, Magnet: 2, Dash: 4, Leader: 8, Glare: 16, Sand: 32, Risk: 64, Blocked: 128 } as const;
export const RELICRUSH_GLOBAL_FIELDS = 10;
export enum RrGlobal {
  Stage = 0,     // 0 based stage index
  Phase = 1,     // RrPhase
  PhaseTime = 2, // seconds since the phase began
  GuardS = 3,    // Warden position (m along the causeway)
  GuardState = 4,// 0 waiting, 1 chasing, 2 drawing in a relic
  Qualified = 5, // qualified so far this stage
  Quota = 6,     // qualifying places this stage
  Active = 7,    // runners still running
  Leader = 8,    // slot of the leader (-1 none)
  Pace = 9,      // pace now (m/s)
}
export enum RrPhase { Intro = 0, Countdown = 1, Race = 2, Results = 3, Ended = 4 }
