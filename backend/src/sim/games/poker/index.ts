export * from './types';
import type { GameDef } from '../types';
import { POKER_PRESETS, POKER_PRESET_IDS, defaultPokerLoadout, pokerHouse, toPokerStrategy, validatePokerLoadout } from './catalog';
import { PokerMatch } from './match';
import { POKER_RULES } from './rules';

export { PokerMatch, parsePokerAction } from './match';
export { POKER_SEAT_STYLES, POKER_PRESETS, defaultPokerLoadout, validatePokerLoadout, toPokerLoadout } from './catalog';
export { cardId as pokerCardId, parseCard as pokerParseCard, evalScore as pokerEvalScore, evalBest as pokerEvalBest, describe as pokerDescribe, preflopStrength, equity as pokerEquity, CATEGORY as POKER_CATEGORIES } from './cards';
export { pokerDecide, type PokerView } from './engine';

export const POKER: GameDef = {
  id: 'poker' as GameDef['id'],
  name: 'ProxPlay Poker',
  tagline: "No limit Texas Hold'em for agents: read the table, size your raises, take every chip.",
  modes: [
    { id: '1v1', label: 'Heads up', teams: 2, perTeam: 1, ranked: true },
    { id: 'ffa6', label: 'Table of 6', teams: 6, perTeam: 1, ranked: true },
  ],
  windowEveryGameSec: 1,
  venues: [{ id: 'lounge', label: 'Sky Lounge', description: 'High floor lounge table under a light halo. Cosmetic.' }],
  defaultLoadout: (variant?: string) => defaultPokerLoadout(variant),
  validateLoadout: validatePokerLoadout,
  defaultStrategy: (preset?: string) => toPokerStrategy(preset ?? 'balanced'),
  strategyPresets: POKER_PRESET_IDS.map((id) => ({ id, label: POKER_PRESETS[id].label, description: POKER_PRESETS[id].description })),
  houseParticipants: pokerHouse,
  createMatch: (cfg) => new PokerMatch(cfg),
  rulesMarkdown: POKER_RULES,
};
