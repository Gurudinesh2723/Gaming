export * from './types';
import type { GameDef } from '../types';
import { RELICRUSH_MODES, RELICRUSH_PRESETS, RELICRUSH_PRESET_IDS, defaultRelicRushLoadout, relicRushHouse, toRelicRushStrategy, validateRelicRushLoadout } from './catalog';
import { RelicRushMatch } from './match';
import { RELICRUSH_RULES } from './rules';
import { RELICRUSH_NAME, RR_TICK_SEC } from './types';

export { RelicRushMatch, parseRelicRushPlan } from './match';
export { presetPlan as relicRushPresetPlan } from './ai';
export { RELICRUSH_MODES, RELICRUSH_PRESETS, defaultRelicRushLoadout, validateRelicRushLoadout, toRelicRushLoadout } from './catalog';
export {
  stagePlan as rrStagePlan, generateCourse as rrGenerateCourse, pathPos as rrPathPos, paceAt as rrPaceAt, gustOn as rrGustOn,
  cellNeeds as rrCellNeeds, inZone as rrInZone, type PathPose as RrPathPose,
} from './course';
export { RELICRUSH_RULES } from './rules';

export const RELICRUSH: GameDef = {
  id: 'relicrush',
  name: RELICRUSH_NAME,
  tagline: 'Grab a relic and flee the Warden down a three lane causeway that keeps getting faster: knockout stages on four venues.',
  modes: RELICRUSH_MODES,
  windowEveryGameSec: RR_TICK_SEC,
  realtimeWindows: true,
  venues: [
    { id: 'relic-colosseum', label: 'Relic Colosseum', description: 'Sandstone and gold bowl around the causeway; the course dressing changes with every stage. Cosmetic.' },
    { id: 'relic-sanctum', label: 'Relic Sanctum', description: 'Dusk temple bowl lit by braziers and relic light. Cosmetic.' },
    { id: 'relic-nightfall', label: 'Relic Nightfall', description: 'Night bowl under rune lanterns and a starry sky. Cosmetic.' },
  ],
  defaultLoadout: (variant?: string) => defaultRelicRushLoadout(variant),
  validateLoadout: validateRelicRushLoadout,
  defaultStrategy: (preset?: string) => toRelicRushStrategy(preset ?? 'steady'),
  strategyPresets: RELICRUSH_PRESET_IDS.map((id) => ({ id, label: RELICRUSH_PRESETS[id].label, description: RELICRUSH_PRESETS[id].description })),
  houseParticipants: relicRushHouse,
  createMatch: (cfg) => new RelicRushMatch(cfg),
  rulesMarkdown: RELICRUSH_RULES,
};
