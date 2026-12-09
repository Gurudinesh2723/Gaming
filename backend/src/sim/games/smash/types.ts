/**
 * PROXPLAY SMASH — public types & replay frame layout (car demolition derby).
 * Units: metres, seconds, radians. Top-down plane (x,z); heading 0 = +x, increases toward +z
 * (forward vector = (cos h, sin h)).
 */
export const SMASH_RULES_VERSION = '1.0.0';
export const SMASH_SIM_HZ = 60;
export const SMASH_REPLAY_HZ = 30;
/** Numbers per car per replay frame. frame.length === cars * SMASH_FRAME_STRIDE (no global header). */
export const SMASH_FRAME_STRIDE = 13;

/** Index of each field inside a car's slot of a Smash replay frame. */
export enum SmashField {
  X = 0, Z = 1,
  Heading = 2,     // radians, wrapped to (-PI, PI]
  VX = 3, VZ = 4,  // m/s
  Energy = 5,      // 0..1 (0 = wrecked)
  Boost = 6,       // boost tank 0..1
  Flags = 7,       // bitmask of SmashFlag
  DentFront = 8, DentRear = 9, DentLeft = 10, DentRight = 11, // 0..1 accumulated deformation
  Steer = 12,      // -1..1 current steering input (wheel animation; + = turning toward +heading)
}

export enum SmashFlag { Braced = 1, Boosting = 2, Wrecked = 4, Skidding = 8 }

/** Arena: circular wall of radius SMASH_ARENA_RADIUS centred on origin. */
export const SMASH_ARENA_RADIUS = 26;

export type SmashVenueId = 'asphalt' | 'mudpit' | 'dunes' | 'ice' | 'scrapyard';
export type ChassisId = 'brute' | 'interceptor' | 'tank' | 'scout';
export type Livery = 'solid' | 'stripes' | 'flames' | 'checker' | 'camo' | 'number';

export interface CarConfig {
  chassis: ChassisId;
  colorPrimary: string;   // #RRGGBB
  colorSecondary: string; // #RRGGBB
  livery: Livery;
  plate: string;          // up to 8 chars [A-Z0-9 -]
}

/** Static obstacle (scrapyard): circle. Listed in replay.obstacles and observation.obstacles. */
export interface SmashObstacle { x: number; z: number; r: number; kind: 'wreck-pile' | 'tyre-stack' | 'container' | 'ramp-block' }

export type SmashManeuver = 'ram' | 'circle' | 'evade' | 'defend' | 'hold';
export type SmashTargeting = 'nearest' | 'weakest' | 'threat' | 'biggest' | 'random';

/** External action, valid for one 2 s decision window. */
export interface SmashAction {
  target?: number | null;  // slot of an enemy car, null/omitted = auto (strategy targeting)
  maneuver: SmashManeuver;
  throttle: number;        // 0..1
  boost: boolean;
  brace: boolean;
}

export type SmashPresetId = 'bulldozer' | 'hunter-killer' | 'survivor' | 'opportunist' | 'tactician';

/** Built-in strategy (house bots, builtin agents, and fallback for externals). */
export interface SmashStrategy {
  preset: SmashPresetId;
  targeting: SmashTargeting;
  aggression: number;   // 0..1 how readily it rams
  caution: number;      // 0..1 energy threshold-driven evasion & bracing
  boostUse: number;     // 0..1 how freely it spends boost
  teamwork: number;     // 0..1 focus the team's target
}

export type SmashHitZone = 'front' | 'rear' | 'left' | 'right';

export type SmashEvent =
  | { t: number; type: 'collision'; a: number; b: number; intensity: number; x: number; z: number; zone: SmashHitZone; zoneB: SmashHitZone; dmgA: number; dmgB: number }
  | { t: number; type: 'wall'; a: number; intensity: number; x: number; z: number }
  | { t: number; type: 'obstacle'; a: number; intensity: number; x: number; z: number; obstacle: number }
  | { t: number; type: 'wreck'; a: number; by: number | null; x: number; z: number }
  | { t: number; type: 'boost'; a: number }
  | { t: number; type: 'hazard'; kind: 'mud-splash' | 'sand-plume' | 'ice-spin' | 'scrap-hit'; a: number; x: number; z: number; intensity: number }
  | { t: number; type: 'window'; index: number }
  | { t: number; type: 'arena'; phase: 'shrink-start' | 'overtime'; radius: number; finalRadius: number; until: number }
  | { t: number; type: 'end'; reason: 'last-standing' | 'team-wipe' | 'time' };
// 'collision': `zone` = where car a was hit, `zoneB` = where b was hit.
