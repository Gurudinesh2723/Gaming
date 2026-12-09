import { mulberry32 } from '../../rng';
import { HEX, isObj } from '../common';
import type { Participant } from '../types';
import type { ChessLoadout, ChessPresetId, ChessSetStyle, ChessStrategy } from './types';

export const CHESS_SET_STYLES: ChessSetStyle[] = ['nova', 'monolith', 'prism', 'forge'];

export const CHESS_PRESETS: Record<ChessPresetId, { label: string; description: string }> = {
  aggressive: { label: 'Aggressive', description: 'Throws pieces at the enemy king, loves checks and captures, accepts a loose king of its own.' },
  positional: { label: 'Positional', description: 'Plays for space, healthy pawns and well placed pieces; slow squeezes over quick raids.' },
  solid: { label: 'Solid', description: 'King safety first, trades pieces when ahead and rarely leaves weaknesses behind.' },
  tactical: { label: 'Tactical', description: 'Calculates deeper than the others and grabs material whenever the numbers allow.' },
  balanced: { label: 'Balanced', description: 'An even mix of attack, structure and safety with a little opening variety.' },
};
export const CHESS_PRESET_IDS = Object.keys(CHESS_PRESETS) as ChessPresetId[];

const ACCENTS = ['#2478FF', '#FF632D', '#19C37D', '#E8B931', '#B07CFF', '#7FD3FF'];

export function defaultChessLoadout(variant?: string): ChessLoadout {
  const style = (CHESS_SET_STYLES.includes(variant as ChessSetStyle) ? variant : 'nova') as ChessSetStyle;
  return { style, accent: ACCENTS[CHESS_SET_STYLES.indexOf(style) % ACCENTS.length] };
}

export function validateChessLoadout(x: unknown): { ok: boolean; errors: string[] } {
  if (!isObj(x)) return { ok: false, errors: ['loadout must be an object {style, accent}'] };
  const errors: string[] = [];
  if (!CHESS_SET_STYLES.includes(x.style as ChessSetStyle)) errors.push(`style must be one of ${CHESS_SET_STYLES.join('|')}`);
  if (typeof x.accent !== 'string' || !HEX.test(x.accent)) errors.push('accent must be #RRGGBB');
  const extra = Object.keys(x).filter((k) => k !== 'style' && k !== 'accent');
  if (extra.length) errors.push(`unknown field(s): ${extra.join(', ')}`);
  return { ok: errors.length === 0, errors };
}

export function toChessLoadout(x: unknown): ChessLoadout {
  return validateChessLoadout(x).ok ? { ...(x as ChessLoadout) } : defaultChessLoadout(isObj(x) ? String(x.style) : undefined);
}

export function toChessStrategy(x: unknown): ChessStrategy {
  const id = typeof x === 'string' ? x : isObj(x) ? x.preset : undefined;
  return { preset: (CHESS_PRESET_IDS.includes(id as ChessPresetId) ? id : 'balanced') as ChessPresetId };
}

const NAMES = ['Gambit', 'Fianchetto', 'Zugzwang', 'Outpost', 'Tempo', 'Rookline', 'Fork', 'Pin', 'Skewer', 'Endgame', 'Sicilia', 'Castle'];

export function chessHouse(_modeId: string, team: number, seed: number): Participant[] {
  const rng = mulberry32(((seed >>> 0) * 2654435761 + team * 313 + 29) >>> 0);
  const preset = CHESS_PRESET_IDS[Math.floor(rng() * CHESS_PRESET_IDS.length)];
  const nm = `${NAMES[Math.floor(rng() * NAMES.length)]} ${String(1 + Math.floor(rng() * 99)).padStart(2, '0')}`;
  return [{
    id: `house-ch-${seed >>> 0}-${team}`, name: `House ${nm}`, ownerName: 'Arena House', team, kind: 'house',
    loadout: { style: CHESS_SET_STYLES[Math.floor(rng() * CHESS_SET_STYLES.length)], accent: ACCENTS[(team * 3 + Math.floor(rng() * 2)) % ACCENTS.length] } satisfies ChessLoadout,
    strategy: { preset } satisfies ChessStrategy,
  }];
}
