export * from './types';
import type { GameDef } from '../types';
import { QUADDROP_PRESETS, QUADDROP_PRESET_IDS, defaultQuadDropLoadout, quadDropHouse, toQuadDropStrategy, validateQuadDropLoadout } from './catalog';
import { QuadDropMatch } from './match';
import { QUADDROP_RULES } from './rules';

export { QuadDropMatch, parseQuadDropAction, qdSeatOrder, QD_PIECES } from './match';
export { QdBoard, quadDropDecide, qdMoves } from './board';
export { QD_DISC_STYLES, QD_COLORS, QUADDROP_PRESETS, defaultQuadDropLoadout, validateQuadDropLoadout, toQuadDropLoadout } from './catalog';

export const QUADDROP: GameDef = {
  id: 'quaddrop',
  name: 'ProxPlay Quad Drop',
  tagline: 'Drop energy discs into a crystal tower and line up four. Blocker shards and pops keep every match fresh.',
  modes: [
    { id: '1v1', label: 'Duel 1v1', teams: 2, perTeam: 1, ranked: true },
    { id: 'ffa4', label: 'Tower of 4', teams: 4, perTeam: 1, ranked: true },
    { id: '2v2', label: 'Partners 2v2', teams: 2, perTeam: 2, ranked: true },
  ],
  windowEveryGameSec: 1,
  venues: [{ id: 'crystal', label: 'Crystal Spire', description: 'A glowing crystal tower in a dark hall. Cosmetic.' }],
  defaultLoadout: (variant?: string) => defaultQuadDropLoadout(variant),
  validateLoadout: validateQuadDropLoadout,
  defaultStrategy: (preset?: string) => toQuadDropStrategy(preset ?? 'center'),
  strategyPresets: QUADDROP_PRESET_IDS.map((id) => ({ id, label: QUADDROP_PRESETS[id].label, description: QUADDROP_PRESETS[id].description })),
  houseParticipants: quadDropHouse,
  createMatch: (cfg) => new QuadDropMatch(cfg),
  rulesMarkdown: QUADDROP_RULES,
};
