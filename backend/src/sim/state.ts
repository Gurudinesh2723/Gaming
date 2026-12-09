/** Internal mutable simulation state shared by physics (sim.ts) and policies (policy.ts). Not part of the public contract. */
import type { AgentAction, AgentSpec, KOKind, TopStats } from './types';
import type { ArenaPhysics } from './catalog';
import type { Rng } from './rng';

export interface Body {
  idx: number;
  slot: number;          // index within team (formation slot)
  team: number;
  spec: AgentSpec;
  stats: TopStats;
  radius: number;
  x: number; z: number; vx: number; vz: number;
  spin: number;          // 0..1 rotational energy
  angle: number;         // spin angle (rad, wrapped)
  prec: number;          // precession angle of the wobble
  hitWobble: number;     // transient wobble from impacts
  alive: boolean;
  guard: boolean;
  dashCd: number;        // seconds until dash ready
  dashT: number;         // seconds of active dash remaining
  lastDashAt: number;    // time of last dash (-inf if none)
  action: AgentAction;
  targetIdx: number;     // current chosen target (-1 none)
  signal: number; signalT: number;
  lastHitBy: number; lastHitT: number;
  // stats
  energySpent: number; damageDealt: number; damageTaken: number;
  collisions: number; dashes: number; elims: number;
  koKind: KOKind | null; koTime: number | null;
}

export interface World {
  t: number;
  timeLimit: number;
  teams: number;
  bodies: Body[];
  scores: number[];
  rng: Rng;
  phys: ArenaPhysics;
  /** Per-team shared focus target, written by the first alive ally each decision tick. */
  teamTarget: number[];
}

export const NO_ACTION: AgentAction = { moveX: 0, moveZ: 0, thrust: 0, dash: false, guard: false, signal: 0 };
