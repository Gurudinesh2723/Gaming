/**
 * PROXPLAY CRICKET: public types and replay frame layout (1v1 limited overs duel between two android cricketers).
 * Every ball is a simultaneous hidden choice: the bowler picks a delivery, the batter picks a shot. A matchup table
 * (engine.ts) turns the pair into dot, 1, 2, 4, 6 or wicket with light seeded randomness.
 * Field coordinates (metres): pitch centre at the origin, the bowler runs in from -x, the batter stands at +x
 * (BATTER_X) facing -x. Ball flight direction `Dir` is an angle around the batter (0 = straight back past the bowler).
 */
export const CRICKET_RULES_VERSION = '1.0.0';
export const CRICKET_REPLAY_HZ = 30;

export const DELIVERIES = ['yorker', 'bouncer', 'slower', 'good_length', 'wide_line'] as const;
export const SHOTS = ['defend', 'single', 'drive', 'loft', 'slog'] as const;
export type Delivery = (typeof DELIVERIES)[number];
export type Shot = (typeof SHOTS)[number];
/** Ball outcomes. Index = outcome code used in frames. */
export const OUTCOMES = ['dot', '1', '2', '4', '6', 'wicket'] as const;
export type Outcome = (typeof OUTCOMES)[number];
export const OUTCOME_RUNS = [0, 1, 2, 4, 6, 0];
export type WicketKind = 'bowled' | 'caught' | 'lbw' | 'caught_behind' | 'run_out' | 'stumped';

/** Replay seconds per ball: run up, release, impact at the bat, ball flight, settle. */
export const BALL_SEC = 3.6;
export const RELEASE_SEC = 1.25;
export const IMPACT_SEC = 1.7;
export const LAND_SEC = 2.95;

export interface CricketModeSpec { overs: number; balls: number; wickets: number }
export const CRICKET_MODES: Record<string, CricketModeSpec> = {
  '2over': { overs: 2, balls: 12, wickets: 3 },
  '1over': { overs: 1, balls: 6, wickets: 2 },
};
/** Tied scores: super balls (one ball each, the side that batted second bats first), up to this many rounds, then a draw. */
export const SUPER_ROUNDS = 3;

/** Numbers per player per frame. */
export const CRICKET_FRAME_STRIDE = 6;
export enum CricketField {
  Runs = 0,        // runs scored as batter in the main innings
  Wickets = 1,     // wickets lost as batter in the main innings
  Balls = 2,       // legal balls faced in the main innings
  Role = 3,        // CricketRole
  SuperRuns = 4,   // runs in super balls (tie break)
  Boundaries = 5,  // fours + sixes hit
}
export enum CricketRole { None = 0, Batting = 1, Bowling = 2 }
/** Global header appended AFTER both players: frame.length = 2*CRICKET_FRAME_STRIDE + CRICKET_GLOBAL_FIELDS. */
export const CRICKET_GLOBAL_FIELDS = 12;
export const CRICKET_GLOBAL_OFFSET = 2 * CRICKET_FRAME_STRIDE;
export enum CricketGlobal {
  Innings = 0,   // 1 or 2; 3+ = super ball round (3 = round 1)
  Ball = 1,      // balls bowled in this innings including the current one
  Phase = 2,     // CricketPhase
  BallClock = 3, // seconds since the current ball started (0..BALL_SEC); interpolates
  Target = 4,    // runs needed to win in this innings (0 when batting first)
  Delivery = 5,  // index into DELIVERIES once released, else -1
  Shot = 6,      // index into SHOTS once played, else -1
  Outcome = 7,   // index into OUTCOMES once the ball is struck, else -1
  Dir = 8,       // ball flight direction (radians around the batter, 0 = straight back down the ground)
  Dist = 9,      // ball flight distance in metres
  Batter = 10,   // slot batting now
  Bowler = 11,   // slot bowling now
}
export enum CricketPhase { Intro = 0, Ball = 1, OverBreak = 2, InningsBreak = 3, Ended = 4 }

export type CricketFrameKit = 'striker' | 'anchor' | 'titan' | 'blitz';
export interface CricketLoadout {
  kit: CricketFrameKit;
  colorPrimary: string;   // #RRGGBB
  colorSecondary: string; // #RRGGBB
  name: string;           // 1..24 chars, printed on the back plate
}

/** External action for one ball (send the field for your current role). */
export type CricketAction = { shot: Shot } | { delivery: Delivery };

export type CricketPresetId = 'tactician' | 'slogger' | 'accumulator' | 'reader' | 'death';
export interface CricketStrategy { preset: CricketPresetId }

export type CricketEvent =
  | { t: number; type: 'toss'; winner: number; bats: number }
  | { t: number; type: 'innings_start'; innings: number; batter: number; bowler: number; target: number | null; balls: number; wickets: number }
  | { t: number; type: 'ball'; innings: number; ball: number; over: number; batter: number; bowler: number; delivery: Delivery; shot: Shot;
      outcome: Outcome; runs: number; wicket: WicketKind | null; dir: number; dist: number; releaseT: number; impactT: number; landT: number;
      score: number; wickets: number }
  | { t: number; type: 'over'; innings: number; over: number; runs: number; wickets: number }
  | { t: number; type: 'innings_end'; innings: number; batter: number; runs: number; wickets: number; balls: number; reason: 'balls' | 'all_out' | 'chased' }
  | { t: number; type: 'super_start'; round: number }
  | { t: number; type: 'window'; index: number }
  | { t: number; type: 'end'; winner: number | null; reason: string; margin: string };
