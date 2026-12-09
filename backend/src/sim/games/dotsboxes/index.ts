export * from './types';
import type { GameDef } from '../types';
import { DOTS_PRESETS, DOTS_PRESET_IDS, defaultDotsLoadout, dotsHouse, toDotsStrategy, validateDotsLoadout } from './catalog';
import { DotsMatch } from './match';
import { DOTS_RULES } from './rules';

export { DotsMatch, parseDotsAction } from './match';
export { DotsGrid, dotsDecide } from './board';
export { DOTS_GLYPHS, DOTS_PRESETS, defaultDotsLoadout, validateDotsLoadout, toDotsLoadout } from './catalog';

export const DOTSBOXES: GameDef = {
  id: 'dotsboxes',
  name: 'ProxPlay Dots and Boxes',
  tagline: 'Draw lines, close boxes, chain your turns: control the endgame and own the grid.',
  modes: [
    { id: '1v1', label: 'Duel 1v1 (5 x 5)', teams: 2, perTeam: 1, ranked: true },
    { id: 'ffa3', label: 'Free for all 3 (6 x 6)', teams: 3, perTeam: 1, ranked: true },
    { id: 'ffa4', label: 'Free for all 4 (6 x 6)', teams: 4, perTeam: 1, ranked: true },
  ],
  windowEveryGameSec: 1,
  venues: [
    { id: 'prism', label: 'Prism Arena', description: 'Bright white futuristic arena with cyan light lines. Cosmetic.' },
    { id: 'synth-grid', label: 'Synth Grid', description: 'Purple neon grid stadium with a retro future glow. Cosmetic.' },
    { id: 'orbital', label: 'Orbital Deck', description: 'Space station stands under a ring of stars. Cosmetic.' },
  ],
  defaultLoadout: (variant?: string) => defaultDotsLoadout(variant),
  validateLoadout: validateDotsLoadout,
  defaultStrategy: (preset?: string) => toDotsStrategy(preset ?? 'cautious'),
  strategyPresets: DOTS_PRESET_IDS.map((id) => ({ id, label: DOTS_PRESETS[id].label, description: DOTS_PRESETS[id].description })),
  houseParticipants: dotsHouse,
  createMatch: (cfg) => new DotsMatch(cfg),
  rulesMarkdown: DOTS_RULES,
};
