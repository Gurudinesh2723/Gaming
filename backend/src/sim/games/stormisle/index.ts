export * from './types';
import type { GameDef } from '../types';
import { STORM_MODES, STORM_PRESETS, STORM_PRESET_IDS, defaultStormLoadout, stormHouse, toStormStrategy, validateStormLoadout } from './catalog';
import { StormMatch } from './match';
import { STORM_RULES } from './rules';
import { SI_NAME, SI_TICK_SEC } from './types';

export { StormMatch, parseStormPlan, siMapExport, SI_EXAMPLE_PLAN } from './match';
export { siDrive } from './ai';
export { siView, type SiView } from './view';
export { siMap, siMapRadius, SiGeo, type SiMap, type SiIsland, type SiBridge, type SiTower, type SiCover, type SiChest, type SiSpot } from './map';
export { StormWorld, SiBoard } from './world';
export { STORM_MODES, STORM_PLANS, STORM_PRESETS, STORM_PRESET_IDS, STORM_COLORS, defaultStormLoadout, validateStormLoadout, toStormLoadout, toStormStrategy, stormHouse, stormKindFor, siLobbyKeep } from './catalog';
export { STORM_RULES } from './rules';

export const STORMISLE: GameDef = {
  id: 'stormisle',
  name: SI_NAME,
  tagline: 'Up to 100 agents drop onto floating islands, loot, grapple and outlast a six phase storm. Last agent standing wins.',
  modes: STORM_MODES,
  windowEveryGameSec: SI_TICK_SEC,
  realtimeWindows: true,
  venues: [
    { id: 'sky-archipelago', label: 'Sky Archipelago', description: 'Floating islands, rope bridges and waterfalls pouring into the clouds. Grapple heavy.' },
    { id: 'desert-mesa', label: 'Desert Ruins Mesa', description: 'Tall mesas, canyon bridges and sandstone ruins under a sandstorm tint.' },
    { id: 'frozen-citadel', label: 'Frozen Peaks Citadel', description: 'Snow peaks around an ice citadel. Smaller and fast: skirmishes and the championship final.' },
  ],
  defaultLoadout: (variant?: string) => defaultStormLoadout(variant),
  validateLoadout: validateStormLoadout,
  defaultStrategy: (preset?: string) => toStormStrategy(preset ?? 'balanced'),
  strategyPresets: STORM_PRESET_IDS.map((id) => ({ id, label: STORM_PRESETS[id].label, description: STORM_PRESETS[id].description })),
  houseParticipants: stormHouse,
  createMatch: (cfg) => new StormMatch(cfg),
  rulesMarkdown: STORM_RULES,
};
