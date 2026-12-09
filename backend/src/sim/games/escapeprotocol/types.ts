/**
 * ESCAPE PROTOCOL: public types, constants and replay frame layout.
 * A four stage escape championship for 8 to 16 robot operatives inside one match:
 *   Stage 1 LOCKDOWN         find the switch and the keycard, open the blast door, reach the exit gate
 *   Stage 2 THE MAZE         a maze whose walls shift on a visible schedule, laser traps on the corridors
 *   Stage 3 SYSTEM OVERRIDE  hack three terminals in the order the clues give, timed lasers, a plate opened door
 *   Stage 4 FINAL ESCAPE     roof at dusk: two energy cells and the uplink terminal unlock the helipad, first out wins
 * Every operative runs its own isolated copy of the same seeded facility (parallel instances, no interference).
 * Grid: cells of SC_CELL metres, col along +x, row along +z, centred at (0, 0).
 */

export const EP_NAME = 'ProxPlay Escape Protocol';
export const EP_SHORT = 'Escape Protocol';
/** 1.1.0: several entry gates per stage, four switch keyed blast doors, twin exits, twin security nodes, any two of four cells */
export const EP_RULES_VERSION = '1.1.0';

export const EP_SIM_HZ = 30;
export const EP_REPLAY_HZ = 10;
export const EP_TICK_SEC = 0.5;
export const EP_PLAN_TTL = 6;

export const EP_CELL = 2.5;
export const EP_GRID = 17;
export const EP_RADIUS = 0.42;
export const EP_SPEED = 5.2;
/** cells an operative can see (line of sight through open cells) */
export const EP_SIGHT = 7;
/** metres from a switch / terminal centre to interact with it */
export const EP_REACH = 1.6;
export const EP_HACK_SEC = 1.4;
export const EP_LOCKOUT_SEC = 4;
export const EP_STUN_SEC = 1.6;
/** lasers: on for EP_LASER_ON of every EP_LASER_PERIOD seconds */
export const EP_LASER_PERIOD = 4.2;
export const EP_LASER_ON = 1.7;
/** moving walls: closed for EP_SHIFT_CLOSED of every EP_SHIFT_PERIOD seconds */
export const EP_SHIFT_PERIOD = 7;
export const EP_SHIFT_CLOSED = 3.5;
/** a pressure plate holds its door open this long */
export const EP_PLATE_SEC = 9;

export type EpStageType = 'lockdown' | 'maze' | 'override' | 'final';
export const EP_STAGE_TYPES: EpStageType[] = ['lockdown', 'maze', 'override', 'final'];
export const EP_STAGE_LABEL: Record<EpStageType, string> = { lockdown: 'Lockdown', maze: 'The Maze', override: 'System Override', final: 'Final Escape' };
export const EP_STAGE_GOAL: Record<EpStageType, string> = {
  lockdown: 'Solve the puzzles and find the exit from a secured facility.',
  maze: 'Navigate a dynamic maze with moving walls and traps.',
  override: 'Solve the multi step logic puzzle to disable the security system.',
  final: 'Reach the extraction point before time runs out.',
};
export const EP_INTRO_SEC = 5;
export const EP_COUNTDOWN_SEC = 3;
export const EP_RESULTS_SEC = 5;
export const EP_END_SEC = 6;
export const EP_CAP: Record<EpStageType, number> = { lockdown: 85, maze: 70, override: 90, final: 110 };

export interface EpStagePlan { round: number; type: EpStageType; entrants: number; keep: number }

export type EpFrame = 'scout' | 'breaker' | 'cipher' | 'specter';
export const EP_FRAMES: EpFrame[] = ['scout', 'breaker', 'cipher', 'specter'];
export interface EscapeLoadout { frame: EpFrame; colorPrimary: string; colorSecondary: string; number: number }
export type EpPresetId = 'methodical' | 'sprinter' | 'explorer' | 'cautious';
export interface EpStrategy { preset: EpPresetId; skill: number }

export interface EpPlan {
  move: [number, number] | null;
  goto: [number, number] | null;
  /** press the switch / hack the terminal in reach (hold over several ticks to finish a hack) */
  interact: boolean;
}

/* ---------------------------------------------------------------- frames */
export const EP_FRAME_STRIDE = 12;
export enum EpField { X = 0, Y = 1, Z = 2, Yaw = 3, State = 4, Done = 5, Flags = 6, Order = 7, Progress = 8, Items = 9, Override = 10, Hack = 11 }
export enum EpState { Idle = 0, Run = 1, Hack = 2, Stunned = 3, Lockout = 4, Escaped = 5, Out = 6 }
export enum EpFlag { Keycard = 1, Zapped = 2, Escaped = 4, Eliminated = 8, Switch = 16, Plate = 32 }
export const EP_GLOBAL_FIELDS = 8;
export enum EpGlobal { Round = 0, Phase = 1, PhaseTime = 2, Escaped = 3, Keep = 4, Active = 5, Leader = 6, Entrants = 7 }
export enum EpPhase { Intro = 0, Countdown = 1, Play = 2, Results = 3, Ended = 4 }
