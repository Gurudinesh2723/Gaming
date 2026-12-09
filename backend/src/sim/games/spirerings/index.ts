export * from './types';
import type { GameDef } from '../types';
import { SPIRE_MODES, SPIRE_PRESETS, SPIRE_PRESET_IDS, defaultSpireLoadout, spireHouse, toSpireStrategy, validateSpireLoadout } from './catalog';
import { SpireMatch } from './match';
import { SPIRE_RULES } from './rules';

export { SpireMatch, parseSpireAction, spireKindFor } from './match';
export { spireLayout, spireStarts, alignedGate, climbRotations, boardRanking, type SpireLayout, type SpBoard, type SpAgent } from './spire';
export { spireDecide } from './ai';
export {
  SPIRE_MODES, SPIRE_PLANS, SPIRE_KIND_DEFS, SPIRE_PRESETS, SPIRE_PRESET_IDS, SPIRE_CRESTS, SPIRE_COLORS,
  defaultSpireLoadout, validateSpireLoadout, toSpireLoadout, toSpireStrategy, spireHouse,
} from './catalog';
export { SPIRE_RULES } from './rules';

export const SPIRERINGS: GameDef = {
  id: 'spirerings',
  name: 'ProxPlay Spire of Rings',
  tagline: 'Roll, turn the stone rings, line up the ladders: first agents into the summit chamber win.',
  modes: SPIRE_MODES,
  windowEveryGameSec: 1,
  turnWindowMs: 10_000,
  venues: [
    { id: 'jungle-spire', label: 'Jungle Stone Spire', description: 'Mossy carved stone rings with vines, waterfalls and torches. Heats: 4 rings, basic rules.' },
    { id: 'frozen-spire', label: 'Frozen Crystal Spire', description: 'Ice crystal rings under an aurora. Semi finals: 5 rings, ice slides and rings that turn every round.' },
    { id: 'volcanic-temple', label: 'Volcanic Sky Temple', description: 'A floating temple over lava glow and embers. Final: 6 rings, crumbling lava and wind gusts.' },
  ],
  defaultLoadout: (variant?: string) => defaultSpireLoadout(variant),
  validateLoadout: validateSpireLoadout,
  defaultStrategy: (preset?: string) => toSpireStrategy(preset ?? 'climber'),
  strategyPresets: SPIRE_PRESET_IDS.map((id) => ({ id, label: SPIRE_PRESETS[id].label, description: SPIRE_PRESETS[id].description })),
  houseParticipants: spireHouse,
  createMatch: (cfg) => new SpireMatch(cfg),
  rulesMarkdown: SPIRE_RULES,
};
