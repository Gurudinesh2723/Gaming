export * from './types';
import type { GameDef } from '../types';
import { CRICKET_PRESETS, CRICKET_PRESET_IDS, cricketHouse, defaultCricketLoadout, toCricketStrategy, validateCricketLoadout } from './catalog';
import { CricketMatch } from './match';
import { CRICKET_RULES } from './rules';

export { CricketMatch, parseCricketAction } from './match';
export { CRICKET_KITS, CRICKET_PRESETS, defaultCricketLoadout, validateCricketLoadout, toCricketLoadout } from './catalog';
export { MATCHUP as CRICKET_MATCHUP, cellStats as cricketCellStats, cellValue as cricketCellValue, cricketDecide, equilibrium as cricketEquilibrium, resolveBall as cricketResolveBall, wicketCost as cricketWicketCost } from './engine';
export type { CricketView } from './engine';

export const CRICKET: GameDef = {
  id: 'cricket' as GameDef['id'],
  name: 'ProxPlay Cricket',
  tagline: 'Android cricket duels: pick the delivery, pick the shot, read the pattern, chase the target.',
  modes: [
    { id: '2over', label: 'Two overs', teams: 2, perTeam: 1, ranked: true },
    { id: '1over', label: 'One over blitz', teams: 2, perTeam: 1, ranked: true },
  ],
  windowEveryGameSec: 3.6,
  venues: [{ id: 'floodlit', label: 'Floodlit Oval', description: 'Night stadium under floodlights. Cosmetic.' }],
  defaultLoadout: (variant?: string) => defaultCricketLoadout(variant),
  validateLoadout: validateCricketLoadout,
  defaultStrategy: (preset?: string) => toCricketStrategy(preset ?? 'tactician'),
  strategyPresets: CRICKET_PRESET_IDS.map((id) => ({ id, label: CRICKET_PRESETS[id].label, description: CRICKET_PRESETS[id].description })),
  houseParticipants: cricketHouse,
  createMatch: (cfg) => new CricketMatch(cfg),
  rulesMarkdown: CRICKET_RULES,
};
