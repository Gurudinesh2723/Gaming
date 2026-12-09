/**
 * ProxPlay v2 multi-game engine (docs/ARENA_V2.md §1).
 * GAMES = { spin, smash, knockout } — each a GameDef. Frame layouts: spin → FrameField/FRAME_STRIDE (../types),
 * smash → SmashField/SMASH_FRAME_STRIDE, knockout → KnockoutField/KNOCKOUT_FRAME_STRIDE (+ KnockoutGlobal header).
 */
export * from './types';
import type { GameDef, GameId } from './types';
import { SPIN } from './spin';
import { SMASH } from './smash';
import { KNOCKOUT } from './knockout';
import { STACKDOWN } from './stackdown';
import { TURBODRIFT } from './turbodrift';
import { CHESS } from './chess';
import { DOTSBOXES } from './dotsboxes';
export * from './spin';
export * from './smash';
export * from './knockout';
export * from './stackdown';
export * from './turbodrift';
export * from './chess';
export * from './dotsboxes';
import { CRICKET } from './cricket';
import { POKER } from './poker';
export * from './cricket';
export * from './poker';
import { TANKRIOT } from './tankriot';
export * from './tankriot';
import { QUADDROP } from './quaddrop';
import { FLEETSTRIKE } from './fleetstrike';
export * from './quaddrop';
export * from './fleetstrike';
import { CHAINBURST } from './chainburst';
export * from './chainburst';
import { CHAOSRUN } from './chaosrun';
export * from './chaosrun';
import { CORERUN } from './corerun';
export * from './corerun';
import { SURVIVALCROWN } from './survivalcrown';
import { CHAOSGAMES } from './chaosgames';
export * from './chaosgames';
export * from './survivalcrown';
import { ESCAPEPROTOCOL } from './escapeprotocol';
export * from './escapeprotocol';
import { KARTRIOT } from './kartriot';
export * from './kartriot';
import { SPIRERINGS } from './spirerings';
export * from './spirerings';
import { PRISMCIRCUIT } from './prismcircuit';
export * from './prismcircuit';
import { STORMISLE } from './stormisle';
export * from './stormisle';
import { RELICRUSH } from './relicrush';
export * from './relicrush';
import { FREEZELINE } from './freezeline';
export * from './freezeline';
export const GAMES: Record<GameId, GameDef> = { spin: SPIN, smash: SMASH, knockout: KNOCKOUT, stackdown: STACKDOWN, chess: CHESS, dotsboxes: DOTSBOXES, cricket: CRICKET, poker: POKER, turbodrift: TURBODRIFT, tankriot: TANKRIOT, quaddrop: QUADDROP, fleetstrike: FLEETSTRIKE, chainburst: CHAINBURST, chaosrun: CHAOSRUN, corerun: CORERUN, survivalcrown: SURVIVALCROWN, chaosgames: CHAOSGAMES, escapeprotocol: ESCAPEPROTOCOL, kartriot: KARTRIOT, spirerings: SPIRERINGS, prismcircuit: PRISMCIRCUIT, stormisle: STORMISLE, relicrush: RELICRUSH, freezeline: FREEZELINE };
export const GAME_IDS: GameId[] = ['spin', 'smash', 'knockout', 'stackdown', 'chess', 'dotsboxes', 'cricket', 'poker', 'turbodrift', 'tankriot', 'quaddrop', 'fleetstrike', 'chainburst', 'chaosrun', 'corerun', 'survivalcrown', 'chaosgames', 'escapeprotocol', 'kartriot', 'spirerings', 'prismcircuit', 'stormisle', 'relicrush', 'freezeline'];
export function isGameId(x: unknown): x is GameId { return x === 'spin' || x === 'smash' || x === 'knockout' || x === 'stackdown' || x === 'chess' || x === 'dotsboxes' || x === 'cricket' || x === 'poker' || x === 'turbodrift' || x === 'tankriot' || x === 'quaddrop' || x === 'fleetstrike' || x === 'chainburst' || x === 'chaosrun' || x === 'corerun' || x === 'survivalcrown' || x === 'chaosgames' || x === 'escapeprotocol' || x === 'kartriot' || x === 'spirerings' || x === 'prismcircuit' || x === 'stormisle' || x === 'relicrush' || x === 'freezeline'; }
