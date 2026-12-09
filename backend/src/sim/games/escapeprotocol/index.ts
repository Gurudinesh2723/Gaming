export * from './types';
import type { GameDef } from '../types';
import { ESCAPE_MODES, ESCAPE_PRESETS, ESCAPE_PRESET_IDS, defaultEscapeLoadout, escapeHouse, toEscapeStrategy, validateEscapeLoadout } from './catalog';
import { EscapeMatch } from './match';
import { ESCAPE_RULES } from './rules';
import { EP_NAME, EP_TICK_SEC } from './types';

export { EscapeMatch, parseEscapePlan, knownMap as epKnownMap } from './match';
export { epDrive, solveClues as epSolveClues } from './ai';
export { ESCAPE_MODES, ESCAPE_PRESETS, defaultEscapeLoadout, validateEscapeLoadout, toEscapeLoadout, toEscapeStrategy } from './catalog';
export { epLayout, epLayoutFor, EP_LAYOUT_VERSION, epStagePlan, epSolvable, laserOn as epLaserOn, moverClosed as epMoverClosed, cellCenter as epCellCenter, Tile as EpTile, bfs as epBfs, idx as epIdx, doorAt as epDoorAt } from './layout';
export type { EpLayout, EpObj, EpTimed, EpDoor } from './layout';
export { ESCAPE_RULES } from './rules';

export const ESCAPEPROTOCOL: GameDef = {
  id: 'escapeprotocol',
  name: EP_NAME,
  tagline: 'Four stage escape championship: break out of lockdown, beat the shifting maze, override the security grid, reach the helipad.',
  modes: ESCAPE_MODES,
  windowEveryGameSec: EP_TICK_SEC,
  realtimeWindows: true,
  venues: [
    { id: 'blacksite', label: 'Blacksite', description: 'Deep underground facility in midnight blue and teal. Cosmetic.' },
    { id: 'neon-vault', label: 'Neon Vault', description: 'High security vault lit in electric green. Cosmetic.' },
    { id: 'skyline-dusk', label: 'Skyline at Dusk', description: 'Tower top facility under a burning dusk sky. Cosmetic.' },
  ],
  defaultLoadout: (variant?: string) => defaultEscapeLoadout(variant),
  validateLoadout: validateEscapeLoadout,
  defaultStrategy: (preset?: string) => toEscapeStrategy(preset ?? 'methodical'),
  strategyPresets: ESCAPE_PRESET_IDS.map((id) => ({ id, label: ESCAPE_PRESETS[id].label, description: ESCAPE_PRESETS[id].description })),
  houseParticipants: escapeHouse,
  createMatch: (cfg) => new EscapeMatch(cfg),
  rulesMarkdown: ESCAPE_RULES,
};
