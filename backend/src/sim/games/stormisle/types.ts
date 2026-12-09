/**
 * STORM ISLE: public types, constants and the replay frame layout (the renderer contract).
 * A 20 to 100 agent battle royale over floating archipelagos: airship drop, loot, a six phase storm, supply drops,
 * a vault, bounties, grapples between islands and outer islands that collapse into the void.
 * Coordinates: each map is centred at (0, 0) on the ground plane x / z, y up (metres). Yaw 0 faces +x, positive turns
 * toward +z. In the championship (cup100) the two qualifier lobbies and the final are three separate maps ("boards").
 *
 * FRAME = [ n x SI_FRAME_STRIDE participant fields, SI_GLOBAL_FIELDS header ]  (length n * 11 + 46)
 * Per participant (SiField):
 *   0 X, 1 Z, 2 Y (r1 metres; y includes airship altitude, glide, tower tops and grapple arcs),
 *   3 Yaw (integer degrees 0..359), 4 State (SiState), 5 Hp (int 0..100), 6 Shield (int 0..50),
 *   7 Weapon (code = kind * 4 + tier; 0 unarmed; kind 1 pulse rifle, 2 scatter cannon, 3 long rail, 4 shock blade;
 *     tier 1 common, 2 rare, 3 gold), 8 Flags (SiFlag bits), 9 Board (map index the agent is on, -1 none),
 *   10 Kills.
 *   An agent that has been out for more than SI_DOWN_SEC is written as all zeros except state Out (9) and its kills
 *   (keeps big replays small; state Out alone means eliminated). Use the `down` event for where and how it fell.
 * Header (from n * 11, SiGlobal): 0 Stage (0 single royale or the two qualifier lobbies, 1 the cup final),
 *   1 Phase (SiPhase), 2 Alive (agents still standing in the match, waiting qualifiers included), 3 Boards (count of
 *   boards in this mode: 1 or 3), then SI_BOARD_FIELDS (14) per board for boards 0, 1, 2 (unused blocks are zeros):
 *   +0 Active (1 while the board is being played, 2 finished, 0 not started), +1 StormPhase (0 before phase 1,
 *   1..6 storm phases, 7 final collapse), +2 Closing (0 waiting, 1 the wall is closing), +3 Timer (seconds left in the
 *   current wait or close, r1), +4 ZoneX, +5 ZoneZ, +6 ZoneR (current safe circle), +7 NextX, +8 NextZ, +9 NextR (where
 *   the current phase ends), +10 Dps (storm damage per second outside the circle now), +11 Alive (on this board),
 *   +12 Bounty slot (-1 none), +13 Airship progress 0..1 along its line (-1 before take off or after it left).
 */

export const SI_NAME = 'ProxPlay Storm Isle';
export const SI_SHORT = 'Storm Isle';
export const SI_RULES_VERSION = '1.0.0';

/** physics steps per game second */
export const SI_SIM_HZ = 10;
/** decision tick (real time, never pauses) */
export const SI_TICK_SEC = 1;
/** a submitted plan stays in effect this long without a fresh one, then the fallback driver takes over */
export const SI_PLAN_TTL = 8;
/** replay frames per second: 5 for small fields (20 agents and fewer), 2 for 50 and 100 agent fields */
export const siReplayHz = (n: number) => (n <= 24 ? 5 : 2);

/* ---------------------------------------------------------------- timing */
export const SI_INTRO_SEC = 5;
/** the airship crosses the map in this many seconds (agents jump on their way) */
export const SI_FLIGHT_SEC = 20;
/** parachute glide from the jump to the landing */
export const SI_GLIDE_SEC = 6;
export const SI_AIRSHIP_Y = 80;
/** seconds between the end of the qualifier lobbies and the final intro */
export const SI_INTERLUDE_SEC = 6;
export const SI_END_SEC = 6;
/** an eliminated agent plays its down animation this long before it is written as zeros */
export const SI_DOWN_SEC = 2.5;
/** warning before an island outside the storm crumbles into the void */
export const SI_COLLAPSE_WARN = 12;
/** a supply drop falls this long after its announcement */
export const SI_SUPPLY_FALL = 15;

/* ---------------------------------------------------------------- agent */
export const SI_HP = 100;
export const SI_SHIELD_MAX = 50;
export const SI_RADIUS = 0.6;
export const SI_SPEED = 5.4;
export const SI_SIGHT = 70;
export const SI_SIGHT_MAX = 100;
export const SI_SMOKE_SIGHT = 8;
export const SI_PICK_R = 2.4;
export const SI_GRAPPLE_RANGE = 35;
export const SI_SCAN_RANGE = 60;
export const SI_SMOKE_R = 8;
export const SI_SMOKE_SEC = 8;
export const SI_MEDKIT_HP = 40;
export const SI_MEDKIT_SEC = 3;
export const SI_CELL_SHIELD = 25;
export const SI_CELL_SEC = 2;
/** land anywhere within this fraction of the map radius from the airship line */
export const SI_DROP_REACH = 0.55;
export const SI_TOWER_R = 3;
export const SI_BRIDGE_W = 4.4;

/** weapon kinds 0..4: shove (unarmed), pulse rifle, scatter cannon, long rail, shock blade */
export type SiWeaponKind = 'none' | 'pulse' | 'scatter' | 'rail' | 'blade';
export const SI_WEAPON_KINDS: SiWeaponKind[] = ['none', 'pulse', 'scatter', 'rail', 'blade'];
export interface SiWeaponDef { kind: SiWeaponKind; label: string; range: number; dmg: number; interval: number; acc: number; falloff: number; score: number }
export const SI_WEAPONS: SiWeaponDef[] = [
  { kind: 'none', label: 'Shove', range: 2.2, dmg: 2, interval: 0.8, acc: 0.85, falloff: 0, score: 0 },
  { kind: 'pulse', label: 'Pulse Rifle', range: 48, dmg: 3, interval: 0.35, acc: 0.6, falloff: 0.6, score: 3 },
  { kind: 'scatter', label: 'Scatter Cannon', range: 16, dmg: 13, interval: 1.2, acc: 0.8, falloff: 0.55, score: 2.7 },
  { kind: 'rail', label: 'Long Rail', range: 95, dmg: 21, interval: 2.8, acc: 0.62, falloff: 0.55, score: 2.8 },
  { kind: 'blade', label: 'Shock Blade', range: 2.8, dmg: 6, interval: 0.55, acc: 0.85, falloff: 0, score: 2 },
];
/** damage multiplier by tier 1..3 */
export const SI_TIER_MULT = [1, 1, 1.15, 1.3];
export const SI_TIER_LABEL = ['', 'common', 'rare', 'gold'];
export const siWeaponCode = (kind: number, tier: number) => (kind <= 0 ? 0 : kind * 4 + tier);

/** item kinds 1..5 (0 = empty slot); max stack per slot */
export type SiItemKind = 'medkit' | 'shield' | 'smoke' | 'grapple' | 'scanner';
export const SI_ITEM_KINDS: (SiItemKind | 'empty')[] = ['empty', 'medkit', 'shield', 'smoke', 'grapple', 'scanner'];
export const SI_ITEM_STACK = [0, 3, 3, 2, 2, 2];
export const SI_ITEM_LABEL = ['', 'Med Kit', 'Shield Cell', 'Smoke', 'Grapple', 'Scanner'];
export const SI_ITEM_SLOTS = 3;
/** storm damage per second outside the circle in phases 1..6, then the final collapse, then after it */
export const SI_STORM_DPS = [0, 1, 2, 4, 6, 9, 14, 20, 40];
/** safe radius per phase as a fraction of the map radius */
export const SI_ZONE_FRAC = [1.12, 0.74, 0.52, 0.34, 0.21, 0.12, 0.06];
/** base wait and close seconds per phase 1..6 (scaled per mode), then the final collapse wait and close */
export const SI_WAIT = [0, 50, 40, 35, 30, 25, 20, 15];
export const SI_CLOSE = [0, 40, 35, 30, 25, 20, 18, 40];

/* ---------------------------------------------------------------- loadout and strategy */
export type SiFrameKind = 'stormer' | 'ranger' | 'bulwark' | 'wisp';
export const SI_FRAMES: SiFrameKind[] = ['stormer', 'ranger', 'bulwark', 'wisp'];
/** cosmetic only: every agent has identical stats */
export interface StormLoadout { frame: SiFrameKind; colorPrimary: string; colorSecondary: string; number: number }
export type SiPresetId = 'balanced' | 'hotdrop' | 'edge' | 'hunter' | 'highground';
export interface SiStrategy { preset: SiPresetId; skill: number }

/* ---------------------------------------------------------------- maps */
export type SiMapKind = 'sky-archipelago' | 'desert-mesa' | 'frozen-citadel';
export const SI_MAP_KINDS: SiMapKind[] = ['sky-archipelago', 'desert-mesa', 'frozen-citadel'];
export const SI_MAP_LABEL: Record<SiMapKind, string> = { 'sky-archipelago': 'Sky Archipelago', 'desert-mesa': 'Desert Ruins Mesa', 'frozen-citadel': 'Frozen Peaks Citadel' };

/* ---------------------------------------------------------------- the action (a plan) */
export type SiStance = 'fight' | 'hide' | 'flee' | 'loot';
export type SiUse = 'none' | 'medkit' | 'shield' | 'smoke' | 'grapple' | 'scanner';
export const SI_STANCES: SiStance[] = ['fight', 'hide', 'flee', 'loot'];
export const SI_USES: SiUse[] = ['none', 'medkit', 'shield', 'smoke', 'grapple', 'scanner'];
export interface SiPlan {
  goto: [number, number] | null;
  stance: SiStance;
  target: number | null;
  use: SiUse;
  use_at: [number, number] | null;
  /** item slot 0..2 holding a spare weapon to swap into your hands */
  weapon: number | null;
  /** drop phase only: landing point */
  land: [number, number] | null;
}

/* ---------------------------------------------------------------- frames */
export const SI_FRAME_STRIDE = 11;
export enum SiField { X = 0, Z = 1, Y = 2, Yaw = 3, State = 4, Hp = 5, Shield = 6, Weapon = 7, Flags = 8, Board = 9, Kills = 10 }
export enum SiState { Airship = 0, Glide = 1, Idle = 2, Run = 3, Shoot = 4, Heal = 5, Grapple = 6, Loot = 7, Down = 8, Out = 9, Victory = 10, Waiting = 11, Fall = 12 }
export enum SiFlag { Firing = 1, Hit = 2, InStorm = 4, InSmoke = 8, OnTower = 16, Bounty = 32, Scanning = 64, Eliminated = 128, Qualified = 256, Shielding = 512, Hiding = 1024 }
export const SI_BOARD_FIELDS = 14;
export const SI_GLOBAL_FIELDS = 4 + 3 * SI_BOARD_FIELDS;
export enum SiGlobal { Stage = 0, Phase = 1, Alive = 2, Boards = 3 }
export enum SiBoardField { Active = 0, StormPhase = 1, Closing = 2, Timer = 3, ZoneX = 4, ZoneZ = 5, ZoneR = 6, NextX = 7, NextZ = 8, NextR = 9, Dps = 10, Alive = 11, Bounty = 12, Airship = 13 }
export enum SiPhase { Intro = 0, Flight = 1, Play = 2, Interlude = 3, Ended = 4 }
