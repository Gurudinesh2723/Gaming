export * from './types';
import type { GameDef } from '../types';
import {
  KART_CHASSIS, KART_CHASSIS_IDS, KART_LIVERIES, TURBO_HAZARD_CHARGES, TURBO_MODES, TURBO_PRESETS, TURBO_PRESET_IDS, TURBO_START_T,
  TURBO_TIME_LIMIT, TURBO_VENUES, TURBO_VENUE_IDS, TURBO_WINDOW_SEC, defaultKart, toTurboStrategy, turboHouse, validateKart, validateTurboStrategy,
} from './catalog';
import { TurboMatch, TURBO_LANES, validateTurboAction } from './match';
import { TURBO_RULES } from './rules';

export {
  TurboMatch, TURBO_LANES, validateTurboAction, KART_CHASSIS, KART_CHASSIS_IDS, KART_LIVERIES, TURBO_PRESETS, TURBO_VENUES,
  TURBO_HAZARD_CHARGES, TURBO_START_T, TURBO_TIME_LIMIT, defaultKart, validateKart, validateTurboStrategy,
};
export { getTrack as getTurboTrack, trackPose as turboTrackPose, cornersAhead as turboCornersAhead, LANE_W as TURBO_LANE_W, HALF_WIDTH as TURBO_HALF_WIDTH, TRACK_IDS as TURBO_TRACK_IDS } from './track';
export type { Track as TurboTrack, Pose as TurboPose } from './track';

export const TURBODRIFT: GameDef = {
  id: 'turbodrift',
  name: 'ProxPlay Turbo Drift',
  tagline: 'Neon kart racing: pick your line, drift to charge boost, slipstream and strike on the final lap.',
  modes: TURBO_MODES,
  windowEveryGameSec: TURBO_WINDOW_SEC,
  venues: TURBO_VENUE_IDS.map((id) => ({ id, label: TURBO_VENUES[id].label, description: TURBO_VENUES[id].description })),
  defaultLoadout: (variant?: string) => defaultKart(variant),
  validateLoadout: validateKart,
  defaultStrategy: (preset?: string) => toTurboStrategy(preset ?? 'balanced'),
  strategyPresets: TURBO_PRESET_IDS.map((id) => ({ id, label: TURBO_PRESETS[id].label, description: TURBO_PRESETS[id].description })),
  houseParticipants: turboHouse,
  createMatch: (cfg) => new TurboMatch(cfg),
  rulesMarkdown: TURBO_RULES,
};
