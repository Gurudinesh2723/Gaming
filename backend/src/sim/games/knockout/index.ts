export * from './types';
import type { GameDef } from '../types';
import { FRAMES } from './engine';
import { KNOCKOUT_PRESETS, KNOCKOUT_PRESET_IDS, defaultBoxer, knockoutHouse, toKnockoutStrategy, validateBoxer } from './catalog';
import { KnockoutMatch, validateKnockoutAction } from './match';
import { KNOCKOUT_RULES } from './rules';

export { KnockoutMatch, validateKnockoutAction, FRAMES as BOXER_FRAME_STATS, KNOCKOUT_PRESETS, defaultBoxer, validateBoxer };
export { MOVES as KNOCKOUT_MOVES, PUNCH as KNOCKOUT_PUNCHES, resolveExchange, builtinDecide as knockoutDecide } from './engine';

export const KNOCKOUT: GameDef = {
  id: 'knockout',
  name: 'ProxPlay Knockout',
  tagline: 'Robot boxing: read your opponent, time your counters, land the knockout.',
  modes: [{ id: '1v1', label: 'Title Fight 1v1', teams: 2, perTeam: 1, ranked: true }],
  windowEveryGameSec: 2,
  venues: [
    { id: 'garage', label: 'Garage Gym', description: 'Grimy underground gym ring. Cosmetic.' },
    { id: 'arena', label: 'Neon Arena', description: 'Packed arena under neon rigs. Cosmetic.' },
    { id: 'title', label: 'Title Night', description: 'Title fight ring, full pyro. Cosmetic.' },
  ],
  defaultLoadout: (variant?: string) => defaultBoxer(variant),
  validateLoadout: validateBoxer,
  defaultStrategy: (preset?: string) => toKnockoutStrategy(preset ?? 'adaptive'),
  strategyPresets: KNOCKOUT_PRESET_IDS.map((id) => ({ id, label: KNOCKOUT_PRESETS[id].label, description: KNOCKOUT_PRESETS[id].description })),
  houseParticipants: knockoutHouse,
  createMatch: (cfg) => new KnockoutMatch(cfg),
  rulesMarkdown: KNOCKOUT_RULES,
};
