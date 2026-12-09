/**
 * ProxPlay SIM CONTRACT — shared by server (authoritative runner), web (replay/live viewer) and trainer.
 * Changing these types is a breaking change: bump RULES_VERSION.
 * Units: metres, seconds, radians. Arena is a horizontal plane (x,z), y is up.
 */
export const RULES_VERSION = '1.0.0';
export const SIM_HZ = 60;            // fixed physics timestep 1/60
export const REPLAY_HZ = 30;         // replay frames sampled every 2 sim steps
export const FRAME_STRIDE = 9;       // numbers per agent per replay frame (see FrameField)

/** Index of each field inside an agent's slot in a replay frame. */
export enum FrameField { X = 0, Z = 1, SpinAngle = 2, Spin = 3, TiltX = 4, TiltZ = 5, VX = 6, VZ = 7, Alive = 8 }

export type TopClass = 'attack' | 'defense' | 'stamina' | 'balance';
export type BladeId = 'razor' | 'bastion' | 'halo' | 'tempest' | 'crown' | 'fang';
export type CoreId = 'titan' | 'flux' | 'aegis' | 'nova';
export type WeightId = 'rim' | 'centered' | 'balanced';
export type TipId = 'flat' | 'sharp' | 'ball' | 'rubber' | 'hybrid';
export type FinishId = 'polished' | 'brushed' | 'matte' | 'anodized' | 'carbon';
export type TrailId = 'none' | 'streak' | 'ember' | 'arc';
export type ArenaId = 'titanium' | 'obsidian' | 'storm' | 'solar' | 'grand-finals';

export interface TopConfig {
  topClass: TopClass;
  blade: BladeId;
  core: CoreId;
  weight: WeightId;
  tip: TipId;
  finish: FinishId;
  colorPrimary: string;   // hex
  colorSecondary: string; // hex
  trail: TrailId;
  decal: string;          // short emblem id, cosmetic only
}

/** Derived physical stats (computed by sim from TopConfig; cosmetics never affect these). All 0..1 normalised except mass. */
export interface TopStats {
  mass: number;          // game units, ~0.9..1.3
  attack: number;
  defense: number;
  stamina: number;
  speed: number;
  stability: number;
  burstResist: number;
}

export type PresetId =
  | 'aggressive-hunter' | 'defensive-guardian' | 'stamina-master' | 'counter-attacker' | 'ring-controller'
  | 'opportunistic-finisher' | 'adaptive-fighter' | 'evasive-survivor' | 'precision-striker' | 'balanced-tactician';

export type TargetSelection = 'nearest' | 'weakest' | 'strongest' | 'isolated' | 'threat' | 'edge-closest';
export type Positioning = 'center' | 'mid-ring' | 'perimeter';
export type EndgameMode = 'aggressive' | 'conservative' | 'adaptive';
export type TeamTactic =
  | 'focus-fire' | 'defensive-formation' | 'support-strongest' | 'protect-weakest'
  | 'target-isolation' | 'distributed-attack' | 'arena-control';

/** Every field MUST change behaviour in the sim decision logic. Numbers are 0..1. */
export interface StrategyParams {
  aggression: number;
  defense: number;
  conservation: number;
  risk: number;
  escape: number;
  knockoutPreference: number;
  teamCoordination: number;
  targetSelection: TargetSelection;
  positioning: Positioning;
  endgame: EndgameMode;
}

export interface StrategyConfig {
  preset: PresetId;
  params: StrategyParams;
  teamTactic: TeamTactic;
}

/** Policy: rule-based (driven by StrategyConfig) or a trained MLP policy (weights over Observation vector). */
export type PolicySpec =
  | { kind: 'rule' }
  | { kind: 'mlp'; version: string; layers: number[]; weights: number[] }; // flat weights, tanh hidden, see sim/policy.ts

export interface AgentSpec {
  id: string;
  name: string;
  ownerId: string;
  ownerName: string;
  team: number;           // 0 or 1 for team formats; index for FFA
  top: TopConfig;
  strategy: StrategyConfig;
  policy: PolicySpec;
}

export type FormatId = '1v1' | '2v2' | '4v4' | '5v5' | 'ffa2' | 'ffa4' | 'ffa5';

export interface FormatDef {
  id: FormatId;
  label: string;
  teams: number;          // 2 for team formats, N for FFA
  perTeam: number;
  timeLimitSec: number;
}

export interface MatchConfig {
  seed: number;           // uint32, the ONLY randomness source
  format: FormatId;
  arena: ArenaId;
  timeLimitSec?: number;  // override FormatDef
  rulesVersion: string;
}

/** Action produced by any policy each decision tick (10 Hz). Sim clamps/validates. */
export interface AgentAction {
  moveX: number;   // desired direction -1..1
  moveZ: number;   // desired direction -1..1
  thrust: number;  // 0..1, costs spin energy
  dash: boolean;   // burst attack, cooldown 1.5s, costs energy
  guard: boolean;  // brace: +knockback resist, slower movement
  signal: number;  // 0..3 team signal broadcast to allies (0 none, 1 focus my target, 2 help me, 3 regroup)
}

export type KOKind = 'ring-out' | 'spin-out' | 'burst';
export const KO_POINTS: Record<KOKind, number> = { 'spin-out': 1, 'ring-out': 2, burst: 3 };

export type SimEvent =
  | { t: number; type: 'collision'; a: number; b: number; intensity: number; x: number; z: number }      // intensity 0..1
  | { t: number; type: 'wall'; a: number; intensity: number; x: number; z: number }
  | { t: number; type: 'dash'; a: number }
  | { t: number; type: 'ko'; a: number; by: number | null; kind: KOKind; x: number; z: number }
  | { t: number; type: 'signal'; a: number; signal: number }
  | { t: number; type: 'end'; reason: 'team-wipe' | 'last-standing' | 'time' };
// a/b/by are agent indices into Replay.agents

export interface AgentMatchStats {
  agentId: string;
  team: number;
  survived: boolean;
  koKind: KOKind | null;
  koTime: number | null;
  eliminations: number;
  damageDealt: number;
  damageTaken: number;
  collisions: number;
  dashes: number;
  finalSpin: number;        // 0..1
  energyEfficiency: number; // damageDealt per energy spent, normalised 0..1
}

export interface MatchResult {
  winnerTeam: number | null;   // null = draw
  reason: 'team-wipe' | 'last-standing' | 'time' | 'draw';
  teamScores: number[];
  duration: number;
  agentStats: AgentMatchStats[];
  checksum: string;            // hash of final state, proves replay==result
}

export interface ReplayAgentMeta {
  id: string; name: string; ownerName: string; team: number;
  top: TopConfig; preset: PresetId; stats: TopStats;
}

export interface Replay {
  rulesVersion: string;
  config: MatchConfig;
  agents: ReplayAgentMeta[];
  hz: number;                 // REPLAY_HZ
  frames: number[][];         // frames[i] = flat array, agents.length * FRAME_STRIDE
  events: SimEvent[];
  highlights: { t: number; label: string; intensity: number }[];
  result: MatchResult;
}

export const ARENA_RADIUS = 5;   // bowl rim radius (metres, game units)
/** Gaps in the rim (angles in radians, half-width) where a top can be knocked out of the arena. */
export const RING_OUT_GAPS: { angle: number; halfWidth: number }[] = [
  { angle: Math.PI / 2, halfWidth: 0.32 },
  { angle: Math.PI / 2 + (2 * Math.PI) / 3, halfWidth: 0.32 },
  { angle: Math.PI / 2 + (4 * Math.PI) / 3, halfWidth: 0.32 },
];

// ---- Training / evaluation contract (added by sim) ----
export interface TrainProgress { episode: number; winRate: number; avgReward: number; energyEff: number; koRate: number }
export interface TrainOptions {
  agent: AgentSpec;
  episodes: number;               // number of simulated training matches (clamped 8..2000)
  seed?: number;                  // default 1
  mode?: string;                  // informational ('es' | 'hybrid'); training is always hybrid ES (MLP residual over rule policy)
  evalEpisodes?: number;          // matches per eval set (default 24, min 20)
  onProgress?: (p: TrainProgress) => void;
}
export interface EvalReport {
  episodes: number; wins: number; losses: number; draws: number;
  winRate: number; avgReward: number; koRate: number; energyEff: number;
}
export interface TrainResult {
  policy: PolicySpec;
  progress: TrainProgress[];
  eval: { baselineBefore: number; baselineAfter: number; heldOutBefore: number; heldOutAfter: number; improved: boolean };
  episodesRun: number;
}
