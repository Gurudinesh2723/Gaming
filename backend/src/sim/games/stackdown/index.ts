export * from './types';
export * from './cards';
import type { GameDef } from '../types';
import { STACKDOWN_PRESETS, STACKDOWN_PRESET_IDS, defaultStackdownLoadout, stackdownHouse, toStackdownStrategy, validateStackdownLoadout } from './catalog';
import { StackdownMatch } from './match';
import { STACKDOWN_RULES } from './rules';

export { StackdownMatch, parseStackdownAction, stackdownDecide, seatOrder as stackdownSeatOrder } from './match';
export { CARD_BACKS, STACKDOWN_PRESETS, defaultStackdownLoadout, validateStackdownLoadout, toStackdownLoadout } from './catalog';

export const STACKDOWN: GameDef = {
  id: 'stackdown',
  name: 'ProxPlay Stackdown',
  tagline: 'Colour matching card duels: match, stack the action cards, empty your hand first.',
  modes: [
    { id: '1v1', label: 'Duel 1v1', teams: 2, perTeam: 1, ranked: true },
    { id: 'ffa3', label: 'Table of 3', teams: 3, perTeam: 1, ranked: true },
    { id: 'ffa4', label: 'Table of 4', teams: 4, perTeam: 1, ranked: true },
    { id: 'ffa6', label: 'Full table 6', teams: 6, perTeam: 1, ranked: false },
    { id: '2v2', label: 'Partners 2v2', teams: 2, perTeam: 2, ranked: true },
  ],
  windowEveryGameSec: 1,
  venues: [{ id: 'obsidian', label: 'Obsidian Table', description: 'Dark obsidian round table under a spotlight. Cosmetic.' }],
  defaultLoadout: (variant?: string) => defaultStackdownLoadout(variant),
  validateLoadout: validateStackdownLoadout,
  defaultStrategy: (preset?: string) => toStackdownStrategy(preset ?? 'balanced'),
  strategyPresets: STACKDOWN_PRESET_IDS.map((id) => ({ id, label: STACKDOWN_PRESETS[id].label, description: STACKDOWN_PRESETS[id].description })),
  houseParticipants: stackdownHouse,
  createMatch: (cfg) => new StackdownMatch(cfg),
  rulesMarkdown: STACKDOWN_RULES,
};
