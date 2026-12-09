export * from './types';
import type { GameDef } from '../types';
import { PRISM_MODES, PRISM_PRESETS, PRISM_PRESET_IDS, defaultPrismLoadout, prismHouse, toPrismStrategy, validatePrismLoadout } from './catalog';
import { PrismMatch } from './match';
import { PRISM_RULES } from './rules';

export { PrismMatch, parsePrismAction, prismKindFor } from './match';
export {
  prismTrack, recolourTrack, boardRanking as prismBoardRanking, legalChoices as prismLegalChoices, resolveTurn as prismResolveTurn,
  PC_T, type PrismLayout, type PcBoard, type PcAgent,
} from './track';
export { prismDecide } from './ai';
export {
  PRISM_MODES, PRISM_PLANS, PRISM_KIND_DEFS, PRISM_PRESETS, PRISM_PRESET_IDS, PRISM_CHASSIS, PRISM_SEAT_COLORS,
  defaultPrismLoadout, validatePrismLoadout, toPrismLoadout, toPrismStrategy, prismHouse,
} from './catalog';
export { PRISM_RULES } from './rules';

export const PRISMCIRCUIT: GameDef = {
  id: 'prismcircuit',
  name: 'ProxPlay Prism Circuit',
  tagline: 'Roll two dice, pick your lane, fill your neon colour tray, then race the finish line.',
  modes: PRISM_MODES,
  windowEveryGameSec: 1,
  turnWindowMs: 10_000,
  venues: [
    { id: 'neon-oval', label: 'Classic Neon Oval', description: 'A neon oval floating over a reflective floor in a night city arena with light towers. Heats: basic rules.' },
    { id: 'neon-interchange', label: 'Figure Eight Interchange', description: 'A rooftop neon interchange in the rain. Semi finals: a centre crossover with collisions and speed pads.' },
    { id: 'holo-megadome', label: 'Triple Ring Megadome', description: 'Three stacked holo rings in a skyline megadome. Final: ramps between levels, two of each colour, colours shift every 3 rounds.' },
  ],
  defaultLoadout: (variant?: string) => defaultPrismLoadout(variant),
  validateLoadout: validatePrismLoadout,
  defaultStrategy: (preset?: string) => toPrismStrategy(preset ?? 'collector'),
  strategyPresets: PRISM_PRESET_IDS.map((id) => ({ id, label: PRISM_PRESETS[id].label, description: PRISM_PRESETS[id].description })),
  houseParticipants: prismHouse,
  createMatch: (cfg) => new PrismMatch(cfg),
  rulesMarkdown: PRISM_RULES,
};
