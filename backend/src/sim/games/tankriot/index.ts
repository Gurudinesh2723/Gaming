export * from './types';
import type { GameDef } from '../types';
import { TANKRIOT_PRESETS, TANKRIOT_PRESET_IDS, defaultTankRiotLoadout, tankRiotHouse, toTankRiotStrategy, validateTankRiotLoadout } from './catalog';
import { TankRiotMatch } from './match';
import { TANKRIOT_RULES } from './rules';
import { TANKRIOT_NAME } from './types';

export { TankRiotMatch, parseTankRiotAction, tankRiotTurnOrder } from './match';
export { tankRiotDecide } from './ai';
export { TANKRIOT_PRESETS, defaultTankRiotLoadout, validateTankRiotLoadout, toTankRiotLoadout } from './catalog';
export {
  applyCrater as trApplyCrater, generateArena as trGenerateArena, surfaceAt as trSurfaceAt, terrainAt as trTerrainAt, tiltAt as trTiltAt,
  traceShot as trTraceShot, traceLaser as trTraceLaser, simulateDrive as trSimulateDrive, muzzle as trMuzzle, type TrWorld,
} from './world';

export const TANKRIOT: GameDef = {
  id: 'tankriot',
  name: TANKRIOT_NAME,
  tagline: 'Turn based artillery on destructible terrain: read the wind, pick the weapon, land the shot.',
  modes: [
    { id: '1v1', label: 'Duel 1v1', teams: 2, perTeam: 1, ranked: true },
    { id: 'ffa4', label: 'Free for all 4', teams: 4, perTeam: 1, ranked: true },
    { id: '2v2', label: 'Squads 2v2', teams: 2, perTeam: 2, ranked: true },
  ],
  windowEveryGameSec: 6,
  venues: [{ id: 'proving', label: 'Proving Grounds', description: 'Night time artillery range inside the arena bowl. Cosmetic.' }],
  defaultLoadout: (variant?: string) => defaultTankRiotLoadout(variant),
  validateLoadout: validateTankRiotLoadout,
  defaultStrategy: (preset?: string) => toTankRiotStrategy(preset ?? 'tactician'),
  strategyPresets: TANKRIOT_PRESET_IDS.map((id) => ({ id, label: TANKRIOT_PRESETS[id].label, description: TANKRIOT_PRESETS[id].description })),
  houseParticipants: tankRiotHouse,
  createMatch: (cfg) => new TankRiotMatch(cfg),
  rulesMarkdown: TANKRIOT_RULES,
};
