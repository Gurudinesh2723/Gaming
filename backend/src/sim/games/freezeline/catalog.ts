/** FREEZE LINE catalog: modes, robot frames, liveries, strategy presets, validation, house bots. */
import { mulberry32 } from '../../rng';
import { HEX, isObj } from '../common';
import type { ModeDef, Participant } from '../types';
import { FL_FRAMES, type FlFrame, type FreezeLineLoadout, type FreezeLinePresetId, type FreezeLineStrategy } from './types';

export const FREEZELINE_MODES: ModeDef[] = [
  { id: 'ffa16', label: 'Freeze Line 16', teams: 16, perTeam: 1, ranked: true },
  { id: 'ffa32', label: 'Freeze Line 32', teams: 32, perTeam: 1, ranked: true },
  { id: 'ffa50', label: 'Freeze Line 50', teams: 50, perTeam: 1, ranked: true },
];

export const FREEZELINE_PRESETS: Record<FreezeLinePresetId, { label: string; description: string }> = {
  steady: { label: 'Steady Stepper', description: 'Jogs on its own line, brakes on the warning beat, restarts on the go chime and speeds up only when the clock demands it.' },
  daredevil: { label: 'Daredevil', description: 'Sprints every green, brakes as late as the grace allows and restarts on the light. First to the line or first to the stands.' },
  reader: { label: 'Signal Reader', description: 'Sprints fresh greens and slows as a green grows old, brakes on the eye charge (the beat in fog and mirage) and hunts safe pads.' },
  bumper: { label: 'Bumper', description: 'Jogs close behind rivals and brakes late during the warning: a bump can knock a frozen rival into motion on STOP.' },
  clock: { label: 'Clock Watcher', description: 'Matches its pace to the distance left and the round clock, brakes early when sprinting and uses safe pads.' },
};
export const FREEZELINE_PRESET_IDS = Object.keys(FREEZELINE_PRESETS) as FreezeLinePresetId[];

const PRIMARY = ['#2478FF', '#FF632D', '#19C37D', '#E8B931', '#B07CFF', '#E04F5F', '#3FB6A8', '#C8D0DC', '#FF3AD8', '#7FD4FF', '#F28C28', '#9BE15D', '#5B8DEF', '#D9AD59', '#21E6FF', '#FF7A9A'];
const SECONDARY = ['#0E1420', '#F5F7FA', '#1B2230', '#D9AD59'];

export function defaultFreezeLineLoadout(variant?: string): FreezeLineLoadout {
  const frame = (FL_FRAMES.includes(variant as FlFrame) ? variant : 'dash') as FlFrame;
  const k = FL_FRAMES.indexOf(frame);
  return { frame, colorPrimary: PRIMARY[k], colorSecondary: SECONDARY[k % SECONDARY.length], number: 3 + k * 13 };
}

const KEYS = ['frame', 'colorPrimary', 'colorSecondary', 'number'];
export function validateFreezeLineLoadout(x: unknown): { ok: boolean; errors: string[] } {
  if (!isObj(x)) return { ok: false, errors: ['loadout must be an object {frame, colorPrimary, colorSecondary, number}'] };
  const errors: string[] = [];
  if (!FL_FRAMES.includes(x.frame as FlFrame)) errors.push(`frame must be one of ${FL_FRAMES.join('|')}`);
  if (typeof x.colorPrimary !== 'string' || !HEX.test(x.colorPrimary)) errors.push('colorPrimary must be #RRGGBB');
  if (typeof x.colorSecondary !== 'string' || !HEX.test(x.colorSecondary)) errors.push('colorSecondary must be #RRGGBB');
  if (x.number !== undefined && (typeof x.number !== 'number' || !Number.isInteger(x.number) || x.number < 0 || x.number > 99)) errors.push('number must be an integer 0..99');
  const extra = Object.keys(x).filter((k) => !KEYS.includes(k));
  if (extra.length) errors.push(`unknown field(s): ${extra.join(', ')}`);
  return { ok: errors.length === 0, errors };
}

export function toFreezeLineLoadout(x: unknown, slot = 0): FreezeLineLoadout {
  if (validateFreezeLineLoadout(x).ok) {
    const l = x as FreezeLineLoadout;
    return { frame: l.frame, colorPrimary: l.colorPrimary, colorSecondary: l.colorSecondary, number: typeof l.number === 'number' ? l.number : (slot * 7 + 3) % 100 };
  }
  return defaultFreezeLineLoadout(isObj(x) ? String(x.frame) : undefined);
}

export function toFreezeLineStrategy(x: unknown): FreezeLineStrategy {
  const id = typeof x === 'string' ? x : isObj(x) ? x.preset : undefined;
  return { preset: (FREEZELINE_PRESET_IDS.includes(id as FreezeLinePresetId) ? id : 'steady') as FreezeLinePresetId };
}

const NAMES = ['Halt', 'Still', 'Pause', 'Statue', 'Glacier', 'Lumen', 'Quartz', 'Comet', 'Tempo', 'Echo', 'Nova', 'Pixel', 'Frost', 'Ember', 'Vesper', 'Rune', 'Sable', 'Zephyr', 'Atlas', 'Mica'];

export function freezeLineHouse(_modeId: string, team: number, seed: number): Participant[] {
  const rng = mulberry32(((seed >>> 0) * 2654435761 + team * 409 + 41) >>> 0);
  const preset = FREEZELINE_PRESET_IDS[Math.floor(rng() * FREEZELINE_PRESET_IDS.length)];
  const nm = `${NAMES[Math.floor(rng() * NAMES.length)]} ${String(1 + Math.floor(rng() * 99)).padStart(2, '0')}`;
  return [{
    id: `house-fl-${seed >>> 0}-${team}`, name: `House ${nm}`, ownerName: 'Arena House', team, kind: 'house',
    loadout: {
      frame: FL_FRAMES[Math.floor(rng() * FL_FRAMES.length)], colorPrimary: PRIMARY[team % PRIMARY.length],
      colorSecondary: SECONDARY[Math.floor(rng() * SECONDARY.length)], number: Math.floor(rng() * 100),
    } satisfies FreezeLineLoadout,
    strategy: { preset } satisfies FreezeLineStrategy,
  }];
}
