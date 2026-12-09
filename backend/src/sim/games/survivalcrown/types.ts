/**
 * SURVIVAL CROWN: public types, constants and replay frame layout.
 * A four round survival championship for 8 to 16 robot agents inside one match:
 *   Round 1 DROP ZONE      land from the sky, scramble for gear, dodge meteors
 *   Round 2 CONTRACT HUNT  every agent hunts an assigned target while uplinks score points
 *   Round 3 SHRINKING ARENA the storm wall closes in, supply drops land inside it
 *   Round 4 CROWN ROYALE   equal kit finale, hold the crown or be the last agent standing
 * Coordinates: arena centred at (0, 0) on the ground plane x / z, y up. Yaw 0 faces +x, positive turns toward +z.
 */

export const SC_NAME = 'ProxPlay Survival Crown';
export const SC_SHORT = 'Survival Crown';
export const SC_RULES_VERSION = '1.0.0';

/** firing unlocks this long after the pods land (the gear up window) */
export const SC_GEAR_UP_SEC = 5;
/** engine side aim spread (radians, seeded, identical for every agent) */
export const SC_SPREAD = 0.07;
/** physics steps per game second */
export const SC_SIM_HZ = 30;
export const SC_REPLAY_HZ = 10;
/** decision tick (real time, the sim never pauses for agents) */
export const SC_TICK_SEC = 0.5;
/** a submitted plan stays in effect this long without a fresh one, then the fallback driver takes over */
export const SC_PLAN_TTL = 6;

/* ---------------------------------------------------------------- agent physics and combat */
export const SC_RADIUS = 0.55;
export const SC_SPEED = 5.2;
export const SC_DASH_SPEED = 13;
export const SC_DASH_SEC = 0.28;
export const SC_DASH_COOLDOWN = 3.5;
export const SC_HP = 100;
export const SC_SHIELD_MAX = 50;
export const SC_BOLT_SPEED = 40;
export const SC_BOLT_RANGE = 28;
export const SC_SIGHT = 34;
export const SC_PICK_R = 1.3;
export const SC_HEAL = 35;
export const SC_HEAL_SEC = 1.4;
export const SC_MEDKIT_MAX = 2;
/** blaster by weapon level 1..3: damage per bolt and seconds between bolts */
export const SC_WEAPONS = [
  { level: 1, label: 'Ion Pistol', dmg: 6, interval: 0.5 },
  { level: 2, label: 'Pulse Rifle', dmg: 8, interval: 0.44 },
  { level: 3, label: 'Arc Cannon', dmg: 11, interval: 0.4 },
] as const;
/** armor level 0..2: each level blocks 15% of bolt damage */
export const SC_ARMOR_BLOCK = 0.15;

/* ---------------------------------------------------------------- rounds */
export type ScRoundType = 'drop' | 'hunt' | 'shrink' | 'crown';
export const SC_ROUND_TYPES: ScRoundType[] = ['drop', 'hunt', 'shrink', 'crown'];
export const SC_ROUND_LABEL: Record<ScRoundType, string> = { drop: 'Drop Zone', hunt: 'Contract Hunt', shrink: 'Shrinking Arena', crown: 'Crown Royale' };
export const SC_ROUND_GOAL: Record<ScRoundType, string> = {
  drop: 'Survive the landing and gear up.',
  hunt: 'Eliminate your contract target and secure the uplinks.',
  shrink: 'Survive as the arena closes in.',
  crown: 'Final showdown. Hold the crown or be the last agent standing.',
};
export const SC_INTRO_SEC = 5;
export const SC_COUNTDOWN_SEC = 3;
export const SC_RESULTS_SEC = 5;
export const SC_END_SEC = 5;
export const SC_CAP: Record<ScRoundType, number> = { drop: 55, hunt: 60, shrink: 75, crown: 90 };
/** drop pods: free fall from this height, landing takes this long */
export const SC_DROP_HEIGHT = 46;
export const SC_DROP_SEC = 3.2;
/** crown pad: meter rises while exactly one agent stands on it */
export const SC_CROWN_R = 2.6;
export const SC_CROWN_RATE = 1 / 12;

export interface ScRoundPlan { round: number; type: ScRoundType; entrants: number; keep: number }

/* ---------------------------------------------------------------- loadout and strategy */
export type ScFrame = 'vanguard' | 'striker' | 'warden' | 'phantom';
export const SC_FRAMES: ScFrame[] = ['vanguard', 'striker', 'warden', 'phantom'];
/** cosmetic only: every agent has identical stats */
export interface SurvivalLoadout { frame: ScFrame; colorPrimary: string; colorSecondary: string; number: number }
export type ScPresetId = 'balanced' | 'hunter' | 'survivor' | 'scavenger';
export interface ScStrategy { preset: ScPresetId; skill: number }

/* ---------------------------------------------------------------- the action (a plan) */
export type ScUse = 'none' | 'dash' | 'medkit';
export interface ScPlan {
  /** world direction to move in (normalised by the engine), or null */
  move: [number, number] | null;
  /** world point to walk to (the engine steers around cover), overrides move */
  goto: [number, number] | null;
  /** slot to aim at (must be visible), or null */
  aim: number | null;
  fire: boolean;
  use: ScUse;
  /** drop zone only: landing point chosen before the pods fall */
  land: [number, number] | null;
}

/* ---------------------------------------------------------------- frames */
export const SC_FRAME_STRIDE = 12;
export enum ScField { X = 0, Y = 1, Z = 2, Yaw = 3, State = 4, Hp = 5, Shield = 6, Weapon = 7, Armor = 8, Score = 9, Flags = 10, Target = 11 }
export enum ScState { Idle = 0, Run = 1, Shoot = 2, Dash = 3, Hit = 4, Heal = 5, Down = 6, Out = 7, Victory = 8, Drop = 9, Land = 10 }
export enum ScFlag { Firing = 1, Shielded = 2, OnCrown = 4, InStorm = 8, Eliminated = 16, Medkit = 32 }
export const SC_GLOBAL_FIELDS = 10;
export enum ScGlobal { Round = 0, Phase = 1, PhaseTime = 2, Alive = 3, Keep = 4, ZoneR = 5, ZoneDmg = 6, CrownSlot = 7, CrownMeter = 8, Leader = 9 }
export enum ScPhase { Intro = 0, Countdown = 1, Play = 2, Results = 3, Ended = 4 }
