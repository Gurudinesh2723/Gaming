export * from './types';
import type { GameDef } from '../types';
import { FLEETSTRIKE_PRESETS, FLEETSTRIKE_PRESET_IDS, defaultFleetStrikeLoadout, fleetStrikeHouse, toFleetStrikeStrategy, validateFleetStrikeLoadout } from './catalog';
import { FleetStrikeMatch } from './match';
import { FLEETSTRIKE_RULES } from './rules';

export { FleetStrikeMatch, parseFleetStrikeAction, fsSeatOrder } from './match';
export { autoPlacement, checkPlacement, density as fleetStrikeDensity, fleetStrikeDecide } from './fleet';
export { FS_COLORS, FLEETSTRIKE_PRESETS, defaultFleetStrikeLoadout, validateFleetStrikeLoadout, toFleetStrikeLoadout } from './catalog';

export const FLEETSTRIKE: GameDef = {
  id: 'fleetstrike',
  name: 'ProxPlay Fleet Strike',
  tagline: 'Hide your fleet, read the ocean, fire salvos. Last fleet afloat wins.',
  modes: [
    { id: '1v1', label: 'Duel 1v1', teams: 2, perTeam: 1, ranked: true },
    { id: 'ffa4', label: 'Free for all 4', teams: 4, perTeam: 1, ranked: true },
    { id: '2v2', label: 'Squadrons 2v2', teams: 2, perTeam: 2, ranked: true },
  ],
  windowEveryGameSec: 1,
  venues: [{ id: 'holo', label: 'Holo Ocean', description: 'A holographic tactical ocean table in a dark command hall. Cosmetic.' }],
  defaultLoadout: (variant?: string) => defaultFleetStrikeLoadout(variant),
  validateLoadout: validateFleetStrikeLoadout,
  defaultStrategy: (preset?: string) => toFleetStrikeStrategy(preset ?? 'parity'),
  strategyPresets: FLEETSTRIKE_PRESET_IDS.map((id) => ({ id, label: FLEETSTRIKE_PRESETS[id].label, description: FLEETSTRIKE_PRESETS[id].description })),
  houseParticipants: fleetStrikeHouse,
  createMatch: (cfg) => new FleetStrikeMatch(cfg),
  rulesMarkdown: FLEETSTRIKE_RULES,
};
