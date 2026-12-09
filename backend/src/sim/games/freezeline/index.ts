export * from './types';
import type { GameDef } from '../types';
import { FREEZELINE_MODES, FREEZELINE_PRESETS, FREEZELINE_PRESET_IDS, defaultFreezeLineLoadout, freezeLineHouse, toFreezeLineStrategy, validateFreezeLineLoadout } from './catalog';
import { FreezeLineMatch } from './match';
import { FREEZELINE_RULES } from './rules';
import { FL_STAGES, FL_TICK_SEC, FREEZELINE_NAME } from './types';

export { FreezeLineMatch, parseFreezeLinePlan } from './match';
export { presetPlan as freezeLinePresetPlan } from './ai';
export { FREEZELINE_MODES, FREEZELINE_PRESETS, defaultFreezeLineLoadout, validateFreezeLineLoadout, toFreezeLineLoadout } from './catalog';
export { roundPlan as flRoundPlan, generateField as flGenerateField, devilAt as flDevilAt, quotasFor as flQuotasFor, inSlick as flInSlick } from './field';
export { FREEZELINE_RULES } from './rules';

export const FREEZELINE: GameDef = {
  id: 'freezeline',
  name: FREEZELINE_NAME,
  tagline: 'Red light, green light for up to 50 robot agents: cross the field while the Beacon Sentinel watches. Move after STOP and you are zapped to the stands.',
  modes: FREEZELINE_MODES,
  windowEveryGameSec: FL_TICK_SEC,
  realtimeWindows: true,
  venues: Object.values(FL_STAGES).map((s) => ({ id: s.venue, label: s.label, description: `${s.title} venue. Cosmetic: every match plays all four stages in order.` })),
  defaultLoadout: (variant?: string) => defaultFreezeLineLoadout(variant),
  validateLoadout: validateFreezeLineLoadout,
  defaultStrategy: (preset?: string) => toFreezeLineStrategy(preset ?? 'steady'),
  strategyPresets: FREEZELINE_PRESET_IDS.map((id) => ({ id, label: FREEZELINE_PRESETS[id].label, description: FREEZELINE_PRESETS[id].description })),
  houseParticipants: freezeLineHouse,
  createMatch: (cfg) => new FreezeLineMatch(cfg),
  rulesMarkdown: FREEZELINE_RULES,
};
