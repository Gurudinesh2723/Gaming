/** RELIC RUSH catalog: modes, runner frames, liveries, strategy presets, validation, house bots. */
import { mulberry32 } from '../../rng';
import { HEX, isObj } from '../common';
import type { ModeDef, Participant } from '../types';
import { RR_FRAMES, type RelicRushLoadout, type RelicRushPresetId, type RelicRushStrategy, type RrFrame } from './types';

export const RELICRUSH_MODES: ModeDef[] = [
  { id: 'ffa8', label: 'Relic Rush 8', teams: 8, perTeam: 1, ranked: true },
  { id: 'ffa16', label: 'Relic Rush Championship 16', teams: 16, perTeam: 1, ranked: true },
  { id: 'open', label: 'Open rush 8 to 16', teams: 16, perTeam: 1, ranked: false, minPlayers: 8, maxPlayers: 16, lobbyMs: 15_000 },
];

export const RELICRUSH_PRESETS: Record<RelicRushPresetId, { label: string; description: string }> = {
  steady: { label: 'Steady Runner', description: 'Holds the centre, reads rows carefully, raises a shield the moment it has one and never trusts a cracked plank.' },
  collector: { label: 'Coin Collector', description: 'Chases coin lanes and pickups for the head start, magnets every coin it can and only takes the strongest planks.' },
  dasher: { label: 'Lane Dasher', description: 'Hunts the emptiest lane, fires dashes at once to break past blockers and takes planks that still hold two.' },
  gambler: { label: 'Shortcut Gambler', description: 'Takes every corner plank that might still hold, ignores falling pillar warnings and keeps its shield for emergencies.' },
};
export const RELICRUSH_PRESET_IDS = Object.keys(RELICRUSH_PRESETS) as RelicRushPresetId[];

const PRIMARY = ['#2478FF', '#FF632D', '#19C37D', '#E8B931', '#B07CFF', '#E04F5F', '#3FB6A8', '#C8D0DC', '#FF3AD8', '#7FD4FF', '#F28C28', '#9BE15D', '#5B8DEF', '#D9AD59', '#21E6FF', '#FF7A9A'];
const SECONDARY = ['#0E1420', '#F5F7FA', '#1B2230', '#D9AD59'];

export function defaultRelicRushLoadout(variant?: string): RelicRushLoadout {
  const frame = (RR_FRAMES.includes(variant as RrFrame) ? variant : 'sprinter') as RrFrame;
  const k = RR_FRAMES.indexOf(frame);
  return { frame, colorPrimary: PRIMARY[k], colorSecondary: SECONDARY[k % SECONDARY.length], number: 9 + k * 13 };
}

const KEYS = ['frame', 'colorPrimary', 'colorSecondary', 'number'];
export function validateRelicRushLoadout(x: unknown): { ok: boolean; errors: string[] } {
  if (!isObj(x)) return { ok: false, errors: ['loadout must be an object {frame, colorPrimary, colorSecondary, number}'] };
  const errors: string[] = [];
  if (!RR_FRAMES.includes(x.frame as RrFrame)) errors.push(`frame must be one of ${RR_FRAMES.join('|')}`);
  if (typeof x.colorPrimary !== 'string' || !HEX.test(x.colorPrimary)) errors.push('colorPrimary must be #RRGGBB');
  if (typeof x.colorSecondary !== 'string' || !HEX.test(x.colorSecondary)) errors.push('colorSecondary must be #RRGGBB');
  if (x.number !== undefined && (typeof x.number !== 'number' || !Number.isInteger(x.number) || x.number < 0 || x.number > 99)) errors.push('number must be an integer 0..99');
  const extra = Object.keys(x).filter((k) => !KEYS.includes(k));
  if (extra.length) errors.push(`unknown field(s): ${extra.join(', ')}`);
  return { ok: errors.length === 0, errors };
}

export function toRelicRushLoadout(x: unknown, slot = 0): RelicRushLoadout {
  if (validateRelicRushLoadout(x).ok) {
    const l = x as RelicRushLoadout;
    return { frame: l.frame, colorPrimary: l.colorPrimary, colorSecondary: l.colorSecondary, number: typeof l.number === 'number' ? l.number : (slot * 7 + 3) % 100 };
  }
  return defaultRelicRushLoadout(isObj(x) ? String(x.frame) : undefined);
}

export function toRelicRushStrategy(x: unknown): RelicRushStrategy {
  const id = typeof x === 'string' ? x : isObj(x) ? x.preset : undefined;
  return { preset: (RELICRUSH_PRESET_IDS.includes(id as RelicRushPresetId) ? id : 'steady') as RelicRushPresetId };
}

const NAMES = ['Dune', 'Glyph', 'Rune', 'Cinder', 'Tallow', 'Brisk', 'Quarry', 'Vellum', 'Shard', 'Amber', 'Basalt', 'Zephyr', 'Lumen', 'Sable', 'Talon', 'Wren', 'Ember', 'Frost'];

export function relicRushHouse(_modeId: string, team: number, seed: number): Participant[] {
  const rng = mulberry32(((seed >>> 0) * 2654435761 + team * 409 + 71) >>> 0);
  const preset = RELICRUSH_PRESET_IDS[Math.floor(rng() * RELICRUSH_PRESET_IDS.length)];
  const nm = `${NAMES[Math.floor(rng() * NAMES.length)]} ${String(1 + Math.floor(rng() * 99)).padStart(2, '0')}`;
  return [{
    id: `house-rr-${seed >>> 0}-${team}`, name: `House ${nm}`, ownerName: 'Arena House', team, kind: 'house',
    loadout: {
      frame: RR_FRAMES[Math.floor(rng() * RR_FRAMES.length)], colorPrimary: PRIMARY[team % PRIMARY.length],
      colorSecondary: SECONDARY[Math.floor(rng() * SECONDARY.length)], number: Math.floor(rng() * 100),
    } satisfies RelicRushLoadout,
    strategy: { preset } satisfies RelicRushStrategy,
  }];
}
