export * from './types';
import type { GameDef } from '../types';
import { CHAOSGAMES_MODES, CHAOSGAMES_PRESETS, CHAOSGAMES_PRESET_IDS, chaosGamesHouse, defaultChaosGamesLoadout, toChaosGamesStrategy, validateChaosGamesLoadout } from './catalog';
import { ChaosGamesMatch } from './match';
import { CHAOSGAMES_RULES } from './rules';
import { CG_NAME, CG_TICK_SEC } from './types';

export { ChaosGamesMatch, parseChaosGamesPlan } from './match';
export { cgDrive } from './ai';
export { CHAOSGAMES_MODES, CHAOSGAMES_PRESETS, defaultChaosGamesLoadout, validateChaosGamesLoadout, toChaosGamesLoadout, toChaosGamesStrategy } from './catalog';
export { cgCourse, cgRoundPlan, platPos as cgPlatPos, obsAngle as cgObsAngle, obsX as cgObsX, obsActive as cgObsActive, bumperPos as cgBumperPos, lavaState as cgLavaState, ringState as cgRingState, miniTarget as cgMiniTarget } from './course';
export type { CgCourse, CgPlat, CgObs } from './course';
export { CHAOSGAMES_RULES } from './rules';

export const CHAOSGAMES: GameDef = {
  id: 'chaosgames',
  name: CG_NAME,
  tagline: 'Four stage chaos championship: obstacle dash, tower climb, mini game arena and a spinning grand finale.',
  modes: CHAOSGAMES_MODES,
  windowEveryGameSec: CG_TICK_SEC,
  realtimeWindows: true,
  venues: [
    { id: 'candy-carnival', label: 'Candy Carnival', description: 'Pink and gold inflatable course under a sunny sky. Cosmetic.' },
    { id: 'neon-funhouse', label: 'Neon Funhouse', description: 'Night funhouse of glowing magenta and cyan inflatables. Cosmetic.' },
    { id: 'sky-playground', label: 'Sky Playground', description: 'Floating playground above the clouds at golden hour. Cosmetic.' },
  ],
  defaultLoadout: (variant?: string) => defaultChaosGamesLoadout(variant),
  validateLoadout: validateChaosGamesLoadout,
  defaultStrategy: (preset?: string) => toChaosGamesStrategy(preset ?? 'balanced'),
  strategyPresets: CHAOSGAMES_PRESET_IDS.map((id) => ({ id, label: CHAOSGAMES_PRESETS[id].label, description: CHAOSGAMES_PRESETS[id].description })),
  houseParticipants: chaosGamesHouse,
  createMatch: (cfg) => new ChaosGamesMatch(cfg),
  rulesMarkdown: CHAOSGAMES_RULES,
};
