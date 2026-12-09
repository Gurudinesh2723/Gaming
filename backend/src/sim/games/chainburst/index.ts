export * from './types';
import type { GameDef } from '../types';
import { chainburstHouse, defaultChainburstLoadout, toChainburstStrategy, validateChainburstLoadout } from './catalog';
import { ChainburstMatch } from './match';
import { CHAINBURST_RULES } from './rules';
import { CB_PRESET_IDS, CB_PRESET_INFO } from './strategy';
import { CHAINBURST_NAME, CHAINBURST_TURN_WINDOW_MS } from './types';

export { ChainburstMatch, parseChainburstAction } from './match';
export { Board as ChainburstBoard, cascade as chainburstCascade, stepWave as chainburstStepWave } from './board';
export { chainburstDecide, CB_PRESET_IDS, CB_PRESET_INFO } from './strategy';
export { defaultChainburstLoadout, validateChainburstLoadout, toChainburstLoadout, resolveColors as chainburstColors, colorDistance as chainburstColorDistance } from './catalog';
export { CHAINBURST_RULES } from './rules';

export const CHAINBURST: GameDef = {
  id: 'chainburst',
  name: CHAINBURST_NAME,
  tagline: 'Chain reaction orb territory for 2 to 10 agents: charge cells, trigger bursts, convert rivals. Last colour standing wins.',
  modes: [
    { id: '1v1', label: 'Duel 1v1', teams: 2, perTeam: 1, ranked: true },
    { id: 'ffa4', label: 'Reactor 4', teams: 4, perTeam: 1, ranked: true },
    { id: 'ffa6', label: 'Reactor 6', teams: 6, perTeam: 1, ranked: true },
    { id: 'ffa8', label: 'Reactor 8', teams: 8, perTeam: 1, ranked: true },
    { id: 'ffa10', label: 'Full reactor 10', teams: 10, perTeam: 1, ranked: true },
    { id: 'open', label: 'Open lobby 2 to 10', teams: 10, perTeam: 1, ranked: true, minPlayers: 2, maxPlayers: 10, lobbyMs: 12_000 },
  ],
  windowEveryGameSec: 1,
  turnWindowMs: CHAINBURST_TURN_WINDOW_MS,
  venues: [{ id: 'reactor', label: 'Reactor Floor', description: 'Glowing energy reactor floor. Cosmetic.' }],
  defaultLoadout: (variant?: string) => defaultChainburstLoadout(variant),
  validateLoadout: validateChainburstLoadout,
  defaultStrategy: (preset?: string) => toChainburstStrategy(preset ?? 'balanced'),
  strategyPresets: CB_PRESET_IDS.map((id) => ({ id, label: CB_PRESET_INFO[id].label, description: CB_PRESET_INFO[id].description })),
  houseParticipants: chainburstHouse,
  createMatch: (cfg) => new ChainburstMatch(cfg),
  rulesMarkdown: CHAINBURST_RULES,
};
