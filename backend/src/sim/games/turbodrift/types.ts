/**
 * PROXPLAY TURBO DRIFT · public types & replay frame layout (neon kart racing).
 * Units: metres, seconds, radians. Karts live in track coordinates (dist along the centre line, lateral offset d,
 * positive = right of travel); the renderer turns them into world poses with `trackPose` from ./track.
 */
export const TURBO_RULES_VERSION = '1.0.0';
export const TURBO_SIM_HZ = 60;
export const TURBO_REPLAY_HZ = 20;
/** Numbers per kart per replay frame. frame.length === karts * TURBO_FRAME_STRIDE (no global header). */
export const TURBO_FRAME_STRIDE = 10;

/** Index of each field inside a kart's slot of a Turbo Drift replay frame. */
export enum TurboField {
  Dist = 0,     // metres along the centre line, cumulative over laps (negative on the grid)
  D = 1,        // lateral offset, metres, + = right of travel
  Speed = 2,    // m/s
  Boost = 3,    // boost tank 0..1
  Flags = 4,    // bitmask of TurboFlag
  Pos = 5,      // current race position 1..N
  Slip = 6,     // visual yaw offset from the track heading (drift angle + lane change), radians
  Steer = 7,    // -1..1 steering input (wheel animation)
  Charges = 8,  // hazard charges left
  Gap = 9,      // seconds behind the race leader (0 for the leader)
}

export enum TurboFlag { Boosting = 1, Drifting = 2, Drafting = 4, Spun = 8, Finished = 16, Sliding = 32 }

export type TurboVenueId = 'neon-city' | 'canyon' | 'orbital';
export type KartChassisId = 'volt' | 'razor' | 'flux' | 'surge';
export type KartLivery = 'solid' | 'split' | 'chevron' | 'pulse' | 'circuit';

export interface KartConfig {
  chassis: KartChassisId;
  colorPrimary: string;   // #RRGGBB
  colorSecondary: string; // #RRGGBB
  livery: KartLivery;
  number: number;         // 0..99, painted on the nose
}

/** Lane request: absolute lane (-1 left, 0 centre, 1 right) or a tactical line the built in driver keeps resolving. */
export type TurboLane = -1 | 0 | 1 | 'inside' | 'outside' | 'draft' | 'block' | 'hold';

/** External action, valid for one 2.5 s decision window. */
export interface TurboAction {
  lane: TurboLane;
  throttle: number;  // 0..1
  boost: boolean;    // burn boost when there is room to use it (straights, corner exits)
  drift: boolean;    // drift through corners (charges boost, scrubs a little speed)
  hazard: boolean;   // drop one ion mine behind you at the start of the window (limited charges)
}

export type TurboPresetId = 'overtaker' | 'boost-saver' | 'drafter' | 'line-holder' | 'balanced';

/** Built in strategy (house bots, builtin agents, and fallback for externals). */
export interface TurboStrategy {
  preset: TurboPresetId;
  aggression: number; // 0..1 how readily it attacks the kart ahead
  boostUse: number;   // 0..1 how freely it spends boost before the final lap
  draft: number;      // 0..1 how much it seeks slipstream
  defend: number;     // 0..1 how hard it covers the line against the kart behind
  drift: number;      // 0..1 how often it drifts corners
  hazardUse: number;  // 0..1 how readily it drops mines
}

export interface TurboHazard { id: number; owner: number; dist: number; d: number; t: number }
