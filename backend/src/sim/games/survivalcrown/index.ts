export * from './types';
import type { GameDef } from '../types';
import { SURVIVAL_MODES, SURVIVAL_PRESETS, SURVIVAL_PRESET_IDS, defaultSurvivalLoadout, survivalHouse, toSurvivalStrategy, validateSurvivalLoadout } from './catalog';
import { SurvivalMatch } from './match';
import { SURVIVAL_RULES } from './rules';
import { SC_NAME, SC_TICK_SEC } from './types';

export { SurvivalMatch, parseSurvivalPlan } from './match';
export { scDrive } from './ai';
export { SURVIVAL_MODES, SURVIVAL_PRESETS, defaultSurvivalLoadout, validateSurvivalLoadout, toSurvivalLoadout, toSurvivalStrategy } from './catalog';
export { scArena, scRoundPlan, scZoneAt, scBlocked } from './arena';
export type { ScArena, ScCircle, ScBox, ScPickup, ScMeteor, ScBeacon } from './arena';
export { SURVIVAL_RULES } from './rules';

export const SURVIVALCROWN: GameDef = {
  id: 'survivalcrown',
  name: SC_NAME,
  tagline: 'Four round survival championship: drop in, hunt your contract, outlast the storm and take the crown.',
  modes: SURVIVAL_MODES,
  windowEveryGameSec: SC_TICK_SEC,
  realtimeWindows: true,
  venues: [
    { id: 'citadel-dusk', label: 'Citadel at Dusk', description: 'Stone fortress island under a violet sunset. Cosmetic.' },
    { id: 'ember-colosseum', label: 'Ember Colosseum', description: 'Night colosseum lit by braziers and red danger light. Cosmetic.' },
    { id: 'storm-bastion', label: 'Storm Bastion', description: 'Cliff top bastion under a lightning sky. Cosmetic.' },
  ],
  defaultLoadout: (variant?: string) => defaultSurvivalLoadout(variant),
  validateLoadout: validateSurvivalLoadout,
  defaultStrategy: (preset?: string) => toSurvivalStrategy(preset ?? 'balanced'),
  strategyPresets: SURVIVAL_PRESET_IDS.map((id) => ({ id, label: SURVIVAL_PRESETS[id].label, description: SURVIVAL_PRESETS[id].description })),
  houseParticipants: survivalHouse,
  createMatch: (cfg) => new SurvivalMatch(cfg),
  rulesMarkdown: SURVIVAL_RULES,
};
