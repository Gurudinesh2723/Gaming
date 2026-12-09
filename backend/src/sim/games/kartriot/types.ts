/**
 * KART RIOT: public types, constants and the replay frame layout.
 * Armed battle karts driven by robot agents inside a stadium arena. Karts pick up weapon crates, fire forward weapons,
 * drop mines and respawn after a wreck. One match is a list of stages:
 *   Riot (free for all)        most wrecks in the time limit wins
 *   Flag Raid (two teams)      take the enemy flag home, first to three captures
 *   Crown Rush (free for all)  hold the crown to score points every second
 *   Last Kart (free for all)   three lives each, the ring closes in, the last kart running wins
 * The Grand Prix modes chain all four stages in one match and cut the field after each one.
 * Coordinates: arena centred at (0, 0) on the ground plane x / z, y up. Yaw 0 faces +x, positive turns toward +z.
 */

export const KR_NAME = 'ProxPlay Kart Riot';
export const KR_SHORT = 'Kart Riot';
export const KR_RULES_VERSION = '1.0.0';

/** physics steps per game second */
export const KR_SIM_HZ = 30;
export const KR_REPLAY_HZ = 10;
/** decision tick (real time, the sim never pauses for agents) */
export const KR_TICK_SEC = 0.5;
/** a submitted plan stays in effect this long without a fresh one, then the built in driver takes over */
export const KR_PLAN_TTL = 6;

/* ---------------------------------------------------------------- kart physics */
export const KR_RADIUS = 1.05;
export const KR_MAX_SPEED = 18;
export const KR_ACCEL = 22;
export const KR_BRAKE = 30;
export const KR_TURN = 2.7;
export const KR_GRAVITY = 16;
export const KR_JUMP_VY = 8;
export const KR_BOOST_SEC = 2.2;
export const KR_BOOST_MUL = 1.5;
export const KR_PAD_BOOST_SEC = 0.9;
export const KR_HP = 100;
export const KR_RESPAWN_SEC = 3;
export const KR_SPAWN_GUARD_SEC = 2;
export const KR_REGEN_DELAY = 5;
export const KR_REGEN = 3;
export const KR_SIGHT = 60;
export const KR_PICK_R = 1.9;
export const KR_CRATE_RESPAWN = 6;

/* ---------------------------------------------------------------- items */
export type KrItem = 'rocket' | 'volley' | 'seeker' | 'gatling' | 'mine' | 'arc' | 'shield' | 'nitro';
export const KR_ITEMS: KrItem[] = ['rocket', 'volley', 'seeker', 'gatling', 'mine', 'arc', 'shield', 'nitro'];
/** item code in frames: 0 = none, 1.. = KR_ITEMS index + 1 */
export const KR_ITEM_LABEL: Record<KrItem, string> = {
  rocket: 'Pulse Rocket', volley: 'Triple Volley', seeker: 'Seeker', gatling: 'Gatling', mine: 'Sticky Mine', arc: 'Arc Shock', shield: 'Shield Bubble', nitro: 'Nitro',
};
export const KR_ITEM_WEIGHT: Record<KrItem, number> = { rocket: 20, volley: 12, seeker: 12, gatling: 14, mine: 12, arc: 10, shield: 10, nitro: 10 };

export const KR_ROCKET = { speed: 36, life: 1.4, dmg: 60, splashR: 2.6, splash: 25 } as const;
export const KR_VOLLEY = { speed: 36, life: 1.0, dmg: 34, splashR: 1.8, splash: 12, spread: 0.13 } as const;
export const KR_SEEKER = { speed: 26, life: 3.2, dmg: 55, splashR: 2.4, splash: 20, turn: 2.4 } as const;
export const KR_GATLING = { rounds: 24, interval: 0.1, dmg: 6, range: 28, spread: 0.05 } as const;
export const KR_MINE = { arm: 0.5, triggerR: 2.1, dmg: 70, splashR: 3, splash: 30, life: 30 } as const;
export const KR_ARC = { range: 12, dmg: 38, spin: 0.8 } as const;
export const KR_SHIELD_SEC = 4;
export const KR_RAM_DMG = 35;

/* ---------------------------------------------------------------- stages */
export type KrStageType = 'brawl' | 'flag' | 'crown' | 'final';
export const KR_STAGE_LABEL: Record<KrStageType, string> = { brawl: 'Riot', flag: 'Flag Raid', crown: 'Crown Rush', final: 'Last Kart' };
export const KR_STAGE_GOAL: Record<KrStageType, string> = {
  brawl: 'Wreck as many karts as you can before the clock runs out.',
  flag: 'Take the enemy flag back to your base. First team to three captures wins.',
  crown: 'Grab the crown and hold it. Every second you carry it scores a point.',
  final: 'Three lives each and the ring closes in. Be the last kart running.',
};
export const KR_INTRO_SEC = 4;
export const KR_COUNTDOWN_SEC = 3;
export const KR_RESULTS_SEC = 5;
export const KR_END_SEC = 5;
export const KR_FLAG_TARGET = 3;
export const KR_FLAG_RETURN_SEC = 12;
/** a flag that was just captured stays locked at its base this long */
export const KR_FLAG_LOCK_SEC = 8;
/** flag and crown carriers drive this much slower and cannot boost */
export const KR_CARRIER_SPEED = 0.82;
export const KR_CROWN_RETURN_SEC = 10;
export const KR_FINAL_LIVES = 3;
/** points inside a Flag Raid stage */
export const KR_FLAG_POINTS = { capture: 5, return: 2, kill: 1, carrierKill: 1 } as const;

export type KrMapId = 'docks' | 'quarry' | 'rink' | 'foundry';
export const KR_MAP_IDS: KrMapId[] = ['docks', 'quarry', 'rink', 'foundry'];

export interface KrStagePlan { index: number; type: KrStageType; map: KrMapId; cap: number; entrants: number; keep: number }

/* ---------------------------------------------------------------- loadout and strategy */
export type KrBody = 'striker' | 'bulldog' | 'phantom' | 'volt';
export const KR_BODIES: KrBody[] = ['striker', 'bulldog', 'phantom', 'volt'];
/** cosmetic only: every kart has identical stats */
export interface KartLoadout { body: KrBody; colorPrimary: string; colorSecondary: string; number: number }
export type KrPresetId = 'balanced' | 'hunter' | 'collector' | 'guardian';
export interface KrStrategy { preset: KrPresetId; skill: number }

/* ---------------------------------------------------------------- the action (a plan) */
export type KrFire = 'auto' | 'now' | 'hold';
export interface KrPlan {
  /** world point to drive to (the engine steers around cover) */
  goto: [number, number] | null;
  /** kart slot to chase (the engine steers to its live position each step), overrides goto */
  chase: number | null;
  /** 0..1 throttle (1 = full) */
  throttle: number;
  /** auto: the engine fires the held item when its fire rule is met; now: use it at once; hold: keep it */
  fire: KrFire;
}

/* ---------------------------------------------------------------- frames */
export const KR_FRAME_STRIDE = 14;
export enum KrField { X = 0, Y = 1, Z = 2, Yaw = 3, Speed = 4, Drift = 5, State = 6, Hp = 7, Item = 8, Score = 9, Kills = 10, Deaths = 11, Flags = 12, Team = 13 }
export enum KrState { Drive = 0, Air = 1, Spin = 2, Wrecked = 3, Out = 4, Victory = 5, Idle = 6 }
export enum KrFlag { Firing = 1, Shield = 2, Boost = 4, HasFlag = 8, HasCrown = 16, Eliminated = 32, Gatling = 64, Braking = 128, Guard = 256, InRing = 512 }
export const KR_GLOBAL_FIELDS = 22;
export enum KrGlobal {
  Stage = 0, Phase = 1, PhaseTime = 2, Alive = 3, Keep = 4,
  Flag0X = 5, Flag0Z = 6, Flag0State = 7, Flag1X = 8, Flag1Z = 9, Flag1State = 10,
  Score0 = 11, Score1 = 12, CrownX = 13, CrownZ = 14, CrownSlot = 15, RingR = 16, Leader = 17, TimeLeft = 18, Carrier0 = 19, Carrier1 = 20, Mode = 21,
}
/** flag state: 0 at its base, 1 carried, 2 dropped on the ground */
export enum KrFlagState { Home = 0, Carried = 1, Dropped = 2 }
export enum KrPhase { Intro = 0, Countdown = 1, Play = 2, Results = 3, Ended = 4 }
/** projectile slots after the globals: kind (0 none, 1 rocket, 2 volley, 3 seeker), x, z, yaw */
export const KR_PROJ_SLOTS = 12;
export const KR_PROJ_FIELDS = 4;
