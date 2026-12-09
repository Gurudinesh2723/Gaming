import { mulberry32 } from '../../rng';
import { HEX, isObj } from '../common';
import type { Participant } from '../types';
import type { PokerLoadout, PokerPresetId, PokerSeatStyle, PokerStrategy } from './types';

export const POKER_SEAT_STYLES: PokerSeatStyle[] = ['onyx', 'neon', 'gold', 'chrome'];

export const POKER_PRESETS: Record<PokerPresetId, { label: string; description: string }> = {
  balanced: { label: 'Balanced', description: 'Weighs pot odds against simulated hand strength, value bets strong hands and mixes in a few semi bluffs.' },
  tight_aggressive: { label: 'Tight Aggressive', description: 'Plays few hands, but raises and bets hard when it does.' },
  loose_aggressive: { label: 'Loose Aggressive', description: 'Plays many hands, raises often and bluffs to keep the table under pressure.' },
  calling_station: { label: 'Calling Station', description: 'Calls almost every bet to see the next card; rarely raises, never bluffs.' },
  rock: { label: 'Rock', description: 'Waits for premium hands and folds everything else; very hard to bluff out of a big hand.' },
};
export const POKER_PRESET_IDS = Object.keys(POKER_PRESETS) as PokerPresetId[];

const ACCENTS = ['#2478FF', '#FF632D', '#19C37D', '#D9AD59', '#B07CFF', '#E04F5F'];

export function defaultPokerLoadout(variant?: string): PokerLoadout {
  const s = (POKER_SEAT_STYLES.includes(variant as PokerSeatStyle) ? variant : 'onyx') as PokerSeatStyle;
  return { seatStyle: s, accent: ACCENTS[POKER_SEAT_STYLES.indexOf(s) % ACCENTS.length] };
}

export function validatePokerLoadout(x: unknown): { ok: boolean; errors: string[] } {
  if (!isObj(x)) return { ok: false, errors: ['loadout must be an object {seatStyle, accent}'] };
  const errors: string[] = [];
  if (!POKER_SEAT_STYLES.includes(x.seatStyle as PokerSeatStyle)) errors.push(`seatStyle must be one of ${POKER_SEAT_STYLES.join('|')}`);
  if (typeof x.accent !== 'string' || !HEX.test(x.accent)) errors.push('accent must be #RRGGBB');
  const extra = Object.keys(x).filter((k) => k !== 'seatStyle' && k !== 'accent');
  if (extra.length) errors.push(`unknown field(s): ${extra.join(', ')}`);
  return { ok: errors.length === 0, errors };
}

export function toPokerLoadout(x: unknown): PokerLoadout {
  return validatePokerLoadout(x).ok ? { ...(x as PokerLoadout) } : defaultPokerLoadout(isObj(x) ? String(x.seatStyle) : undefined);
}

export function toPokerStrategy(x: unknown): PokerStrategy {
  const id = typeof x === 'string' ? x : isObj(x) ? x.preset : undefined;
  return { preset: (POKER_PRESET_IDS.includes(id as PokerPresetId) ? id : 'balanced') as PokerPresetId };
}

const NAMES = ['River', 'Kicker', 'Flopzilla', 'Nuts', 'Blinds', 'Straddle', 'Muck', 'Turnbot', 'Overpair', 'Gutshot', 'Button', 'Backdoor'];

export function pokerHouse(_modeId: string, team: number, seed: number): Participant[] {
  const rng = mulberry32(((seed >>> 0) * 2246822519 + team * 131 + 41) >>> 0);
  const preset = POKER_PRESET_IDS[Math.floor(rng() * POKER_PRESET_IDS.length)];
  const nm = `${NAMES[Math.floor(rng() * NAMES.length)]} ${String(1 + Math.floor(rng() * 99)).padStart(2, '0')}`;
  return [{
    id: `house-pk-${seed >>> 0}-${team}`, name: `House ${nm}`, ownerName: 'Arena House', team, kind: 'house',
    loadout: { seatStyle: POKER_SEAT_STYLES[Math.floor(rng() * POKER_SEAT_STYLES.length)], accent: ACCENTS[team % ACCENTS.length] } satisfies PokerLoadout,
    strategy: { preset } satisfies PokerStrategy,
  }];
}
