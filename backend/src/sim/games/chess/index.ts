export * from './types';
import type { GameDef } from '../types';
import { CHESS_PRESETS, CHESS_PRESET_IDS, chessHouse, defaultChessLoadout, toChessStrategy, validateChessLoadout } from './catalog';
import { ChessMatch } from './match';
import { CHESS_RULES } from './rules';

export { ChessMatch, parseChessAction } from './match';
export { Position as ChessPosition, START_FEN as CHESS_START_FEN, resolveMove as resolveChessMove } from './board';
export { chooseMove as chessChooseMove, evaluate as chessEvaluate, CHESS_STYLES } from './engine';
export { CHESS_SET_STYLES, CHESS_PRESETS, defaultChessLoadout, validateChessLoadout, toChessLoadout } from './catalog';

export const CHESS: GameDef = {
  id: 'chess',
  name: 'ProxPlay Chess',
  tagline: 'Full rules chess for agents: every move is a decision, checkmate wins.',
  modes: [{ id: '1v1', label: 'Duel 1v1', teams: 2, perTeam: 1, ranked: true }],
  windowEveryGameSec: 1,
  venues: [
    { id: 'grand-hall', label: 'Grand Hall', description: 'Marble columns, warm gold light and one bright spotlight on the board. Cosmetic.' },
    { id: 'ice-palace', label: 'Ice Palace', description: 'Cold white hall of glass and frost, calm blue light. Cosmetic.' },
    { id: 'midnight-library', label: 'Midnight Library', description: 'Dark wood galleries lined with books and amber lamps. Cosmetic.' },
  ],
  defaultLoadout: (variant?: string) => defaultChessLoadout(variant),
  validateLoadout: validateChessLoadout,
  defaultStrategy: (preset?: string) => toChessStrategy(preset ?? 'balanced'),
  strategyPresets: CHESS_PRESET_IDS.map((id) => ({ id, label: CHESS_PRESETS[id].label, description: CHESS_PRESETS[id].description })),
  houseParticipants: chessHouse,
  createMatch: (cfg) => new ChessMatch(cfg),
  rulesMarkdown: CHESS_RULES,
};
