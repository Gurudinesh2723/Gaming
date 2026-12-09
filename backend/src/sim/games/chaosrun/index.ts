export * from './types';
import type { GameDef } from '../types';
import { CHAOSRUN_MODES, CHAOSRUN_PRESETS, CHAOSRUN_PRESET_IDS, chaosRunHouse, defaultChaosRunLoadout, toChaosRunStrategy, validateChaosRunLoadout } from './catalog';
import { ChaosRunMatch } from './match';
import { CHAOSRUN_RULES } from './rules';
import { CHAOSRUN_NAME, CR_TICK_SEC } from './types';

export { ChaosRunMatch, parseChaosRunPlan } from './match';
export { presetPlan as chaosRunPresetPlan } from './ai';
export { CHAOSRUN_MODES, CHAOSRUN_PRESETS, defaultChaosRunLoadout, validateChaosRunLoadout, toChaosRunLoadout } from './catalog';
export {
  roundPlan as crRoundPlan, generateCourse as crGenerateCourse, pendulumX as crPendulumX, rotorAngle as crRotorAngle, bridgeRoll as crBridgeRoll,
  laserGapX as crLaserGapX, laserOn as crLaserOn, finalRadius as crFinalRadius, nextRing as crNextRing, sweeperAngle as crSweeperAngle,
  tileStateAt as crTileStateAt, TILE_GONE_SEC as CR_TILE_GONE_SEC, beltSpeed as crBeltSpeed, gustAt as crGustAt, tideLevel as crTideLevel,
  tideFlooded as crTideFlooded,
} from './course';
export { CHAOSRUN_RULES } from './rules';

export const CHAOSRUN: GameDef = {
  id: 'chaosrun',
  name: CHAOSRUN_NAME,
  tagline: 'Obstacle elimination race for 8 to 16 robot runners: knockout rounds on fresh courses, last robot standing wins.',
  modes: CHAOSRUN_MODES,
  windowEveryGameSec: CR_TICK_SEC,
  realtimeWindows: true,
  venues: [
    { id: 'sky-arena', label: 'Sky Arena', description: 'Floating course high above the clouds. Cosmetic.' },
    { id: 'volcano-gauntlet', label: 'Volcano Gauntlet', description: 'Basalt course over a glowing lava floor. Cosmetic.' },
    { id: 'neon-night', label: 'Neon Night Course', description: 'Night course of light strips and neon rails. Cosmetic.' },
    { id: 'glacier-fortress', label: 'Glacier Fortress', description: 'Ice bastion walkways above a frozen crevasse field in a snow squall. Cosmetic.' },
    { id: 'jungle-temple', label: 'Jungle Temple', description: 'Carved stone causeways over a misty jungle canopy at golden hour. Cosmetic.' },
    { id: 'orbital-station', label: 'Orbital Station', description: 'Station gantries in low orbit above a blue planet and its sunrise. Cosmetic.' },
  ],
  defaultLoadout: (variant?: string) => defaultChaosRunLoadout(variant),
  validateLoadout: validateChaosRunLoadout,
  defaultStrategy: (preset?: string) => toChaosRunStrategy(preset ?? 'steady'),
  strategyPresets: CHAOSRUN_PRESET_IDS.map((id) => ({ id, label: CHAOSRUN_PRESETS[id].label, description: CHAOSRUN_PRESETS[id].description })),
  houseParticipants: chaosRunHouse,
  createMatch: (cfg) => new ChaosRunMatch(cfg),
  rulesMarkdown: CHAOSRUN_RULES,
};
