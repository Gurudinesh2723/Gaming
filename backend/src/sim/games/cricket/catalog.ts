import { mulberry32 } from '../../rng';
import { HEX, isObj } from '../common';
import type { Participant } from '../types';
import type { CricketFrameKit, CricketLoadout, CricketPresetId, CricketStrategy } from './types';

export const CRICKET_KITS: CricketFrameKit[] = ['striker', 'anchor', 'titan', 'blitz'];

export const CRICKET_PRESETS: Record<CricketPresetId, { label: string; description: string }> = {
  tactician: { label: 'Tactician', description: 'Plays the game theory mix for the match situation: risk rises and falls with wickets, balls left and the target.' },
  slogger: { label: 'Aggressive Slogger', description: 'Lofts and slogs from ball one; bowls short and full to hit the stumps or the gloves.' },
  accumulator: { label: 'Accumulator', description: 'Singles and drives, keeps wickets in hand and only opens up when the rate climbs; bowls line and length.' },
  reader: { label: 'Pattern Reader', description: "Tracks the opponent's last 12 choices and plays the best reply, with a dash of randomness to stay unreadable." },
  death: { label: 'Death Overs Specialist', description: 'Quiet early, explosive in the last three balls; with the ball it saves yorkers and slower balls for the finish.' },
};
export const CRICKET_PRESET_IDS = Object.keys(CRICKET_PRESETS) as CricketPresetId[];

const COLORS: [string, string][] = [['#2478FF', '#E8EDF5'], ['#FF632D', '#1A1F2A'], ['#19C37D', '#0E1420'], ['#D9AD59', '#151922'], ['#B07CFF', '#F5F7FA'], ['#E04F5F', '#F2F4F8']];

export function defaultCricketLoadout(variant?: string): CricketLoadout {
  const kit = (CRICKET_KITS.includes(variant as CricketFrameKit) ? variant : 'striker') as CricketFrameKit;
  const c = COLORS[CRICKET_KITS.indexOf(kit) % COLORS.length];
  return { kit, colorPrimary: c[0], colorSecondary: c[1], name: `PX ${kit.toUpperCase()}` };
}

export function validateCricketLoadout(x: unknown): { ok: boolean; errors: string[] } {
  if (!isObj(x)) return { ok: false, errors: ['loadout must be an object {kit, colorPrimary, colorSecondary, name}'] };
  const errors: string[] = [];
  if (!CRICKET_KITS.includes(x.kit as CricketFrameKit)) errors.push(`kit must be one of ${CRICKET_KITS.join('|')}`);
  if (typeof x.colorPrimary !== 'string' || !HEX.test(x.colorPrimary)) errors.push('colorPrimary must be #RRGGBB');
  if (typeof x.colorSecondary !== 'string' || !HEX.test(x.colorSecondary)) errors.push('colorSecondary must be #RRGGBB');
  if (typeof x.name !== 'string' || x.name.length < 1 || x.name.length > 24) errors.push('name must be a string of 1..24 chars');
  const extra = Object.keys(x).filter((k) => !['kit', 'colorPrimary', 'colorSecondary', 'name'].includes(k));
  if (extra.length) errors.push(`unknown field(s): ${extra.join(', ')}`);
  return { ok: errors.length === 0, errors };
}

export function toCricketLoadout(x: unknown): CricketLoadout {
  return validateCricketLoadout(x).ok ? { ...(x as CricketLoadout) } : defaultCricketLoadout(isObj(x) ? String(x.kit) : undefined);
}

export function toCricketStrategy(x: unknown): CricketStrategy {
  const id = typeof x === 'string' ? x : isObj(x) ? x.preset : undefined;
  return { preset: (CRICKET_PRESET_IDS.includes(id as CricketPresetId) ? id : 'tactician') as CricketPresetId };
}

const NAMES = ['Boundary', 'Longstop', 'Sweeper', 'Seamwise', 'Yorkbot', 'Crease', 'Stumpline', 'Outswing', 'Gullyway', 'Pacer', 'Coverdrive', 'Bails'];

export function cricketHouse(_modeId: string, team: number, seed: number): Participant[] {
  const rng = mulberry32(((seed >>> 0) * 2246822519 + team * 131 + 23) >>> 0);
  const preset = CRICKET_PRESET_IDS[Math.floor(rng() * CRICKET_PRESET_IDS.length)];
  const kit = CRICKET_KITS[Math.floor(rng() * CRICKET_KITS.length)];
  const nm = `${NAMES[Math.floor(rng() * NAMES.length)]} ${String(1 + Math.floor(rng() * 99)).padStart(2, '0')}`;
  const c = COLORS[(team * 3 + Math.floor(rng() * 3)) % COLORS.length];
  return [{
    id: `house-cr-${seed >>> 0}-${team}`, name: `House ${nm}`, ownerName: 'Arena House', team, kind: 'house',
    loadout: { kit, colorPrimary: c[0], colorSecondary: c[1], name: nm } satisfies CricketLoadout,
    strategy: { preset } satisfies CricketStrategy,
  }];
}
