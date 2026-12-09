export * from './types';
export {
  FORMATS, ARENAS, ARENA_PHYSICS, PRESETS, TEAM_TACTICS, PARTS, CLASS_BASE,
  computeStats, validateTop, validateStrategy, defaultTop, presetStrategy,
} from './catalog';
export type { PartDef, ArenaPhysics } from './catalog';
export { MatchSim, runMatch, sampleReplayFrame } from './sim';
export { baselineAgents } from './baseline';
export { OBS_SIZE, ACT_SIZE, MLP_LAYERS, observe, mlpForward, sanitizeAction } from './policy';
export { trainPolicy, evaluate, TRAIN_MATCH_SEC } from './train';
export { mulberry32, fnv1a } from './rng';
export { COLLECTION, COLLECTION_BY_ID } from './collection';
export type { SignatureTop, RarityTier } from './collection';
// ---- ProxPlay v2 multi-game engine (docs/ARENA_V2.md §1)
export * from './games';
