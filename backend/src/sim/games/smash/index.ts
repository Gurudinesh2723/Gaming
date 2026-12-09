export * from './types';
import type { GameDef } from '../types';
import {
  CHASSIS, SMASH_MODES, SMASH_PRESETS, SMASH_PRESET_IDS, SMASH_WINDOW_SEC, VENUES, VENUE_IDS, defaultCar, smashHouse, toSmashStrategy,
  validateCar, validateSmashStrategy, venueFeatures, arenaRadiusAt, SMASH_SHRINK, SMASH_OVERTIME, SMASH_TIME_LIMIT,
} from './catalog';
import { SmashMatch, SMASH_MANEUVERS, validateSmashAction } from './match';
import { SMASH_RULES } from './rules';

export {
  SmashMatch, SMASH_MANEUVERS, validateSmashAction, CHASSIS, VENUES as SMASH_VENUES, SMASH_PRESETS, defaultCar, validateCar,
  validateSmashStrategy, venueFeatures, arenaRadiusAt, SMASH_SHRINK, SMASH_OVERTIME, SMASH_TIME_LIMIT,
};

export const SMASH: GameDef = {
  id: 'smash',
  name: 'ProxPlay Smash',
  tagline: 'Demolition derby: ram rivals side on, brace for impact, be the last car running.',
  modes: SMASH_MODES,
  windowEveryGameSec: SMASH_WINDOW_SEC,
  venues: VENUE_IDS.map((id) => ({ id, label: VENUES[id].label, description: VENUES[id].description })),
  defaultLoadout: (variant?: string) => defaultCar(variant),
  validateLoadout: validateCar,
  defaultStrategy: (preset?: string) => toSmashStrategy(preset ?? 'hunter-killer'),
  strategyPresets: SMASH_PRESET_IDS.map((id) => ({ id, label: SMASH_PRESETS[id].label, description: SMASH_PRESETS[id].description })),
  houseParticipants: smashHouse,
  createMatch: (cfg) => new SmashMatch(cfg),
  rulesMarkdown: SMASH_RULES,
};
