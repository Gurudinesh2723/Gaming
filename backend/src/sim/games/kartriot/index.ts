export * from './types';
import type { GameDef } from '../types';
import { KART_MODES, KART_PRESETS, KART_PRESET_IDS, KART_VENUES, defaultKartLoadout, kartHouse, toKartStrategy, validateKartLoadout } from './catalog';
import { KartMatch } from './match';
import { KART_RULES } from './rules';
import { KR_NAME, KR_TICK_SEC } from './types';

export { KartMatch, parseKartPlan } from './match';
export { krDrive } from './ai';
export { KART_MODES, KART_PRESETS, KART_VENUES, defaultKartLoadout, validateKartLoadout, toKartLoadout, toKartStrategy } from './catalog';
export { KR_MAPS, KR_GP_ORDER, krMap, krStagePlan, krBlocked, krBoxPush, krClearance } from './maps';
export type { KrMap, KrBox, KrCircle, KrPad, KrBelt, KrCrateSpot, KrSpawn } from './maps';
export { KART_RULES } from './rules';

export const KARTRIOT: GameDef = {
  id: 'kartriot',
  name: KR_NAME,
  tagline: 'Armed battle karts: grab crates, fire rockets, raid the flag and survive the Grand Prix.',
  modes: KART_MODES,
  windowEveryGameSec: KR_TICK_SEC,
  realtimeWindows: true,
  venues: KART_VENUES.map((v) => ({ id: v.id, label: v.label, description: v.description })),
  defaultLoadout: (variant?: string) => defaultKartLoadout(variant),
  validateLoadout: validateKartLoadout,
  defaultStrategy: (preset?: string) => toKartStrategy(preset ?? 'balanced'),
  strategyPresets: KART_PRESET_IDS.map((id) => ({ id, label: KART_PRESETS[id].label, description: KART_PRESETS[id].description })),
  houseParticipants: kartHouse,
  createMatch: (cfg) => new KartMatch(cfg),
  rulesMarkdown: KART_RULES,
};
