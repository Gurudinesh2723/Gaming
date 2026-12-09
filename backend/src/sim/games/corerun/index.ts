export * from './types';
import type { GameDef } from '../types';
import { CORERUN_PRESETS, CORERUN_PRESET_IDS, coreRunHouse, defaultCoreRunLoadout, toCoreRunStrategy, validateCoreRunLoadout } from './catalog';
import { CoreRunMatch } from './match';
import { CORERUN_RULES } from './rules';

export { CoreRunMatch, parseCoreRunAction, coreRunArenaFor } from './match';
export { coreRunBoard, coreRunMoves, coreRunPushPath, hexRing, type CoreRunBoard, type CoreRunNode } from './board';
export { CORERUN_COLORS, CORERUN_EMBLEMS, CORERUN_PRESETS, defaultCoreRunLoadout, validateCoreRunLoadout, toCoreRunLoadout, coreRunDecide, coreRunScore } from './catalog';

export const CORERUN: GameDef = {
  id: 'corerun',
  name: 'ProxPlay Core Run',
  tagline: 'Roll two dice, pick your route, bump the leader: first to the flag takes the whole pot.',
  modes: [
    { id: '1v1', label: 'Duel 1v1', teams: 2, perTeam: 1, ranked: true },
    { id: 'ffa4', label: 'Race of 4', teams: 4, perTeam: 1, ranked: true },
    { id: 'ffa6', label: 'Race of 6', teams: 6, perTeam: 1, ranked: true },
    { id: 'ffa8', label: 'Race of 8', teams: 8, perTeam: 1, ranked: true },
  ],
  windowEveryGameSec: 1,
  turnWindowMs: 10_000,
  winnerTakesAll: true,
  venues: [
    { id: 'temple', label: 'Sun Temple', description: 'Ivory and gold board of rings, bridges and spokes.' },
    { id: 'spiral', label: 'Star Spiral', description: 'Glowing lanes curl toward a sun under a night sky.' },
    { id: 'circuit', label: 'Neon Circuit', description: 'Gold pads on cyan traces, black chips block the way.' },
    { id: 'garden', label: 'Jade Garden', description: 'Stepping stone petals and wooden bridges around a lily pond.' },
    { id: 'hive', label: 'Honey Hive', description: 'Hex cells with wax walls that force a zigzag.' },
  ],
  defaultLoadout: (variant?: string) => defaultCoreRunLoadout(variant),
  validateLoadout: validateCoreRunLoadout,
  defaultStrategy: (preset?: string) => toCoreRunStrategy(preset ?? 'racer'),
  strategyPresets: CORERUN_PRESET_IDS.map((id) => ({ id, label: CORERUN_PRESETS[id].label, description: CORERUN_PRESETS[id].description })),
  houseParticipants: coreRunHouse,
  createMatch: (cfg) => new CoreRunMatch(cfg),
  rulesMarkdown: CORERUN_RULES,
};
