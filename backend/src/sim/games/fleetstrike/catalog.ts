import { mulberry32 } from '../../rng';
import { HEX, isObj } from '../common';
import type { Participant } from '../types';
import { FS_FORMATIONS, FS_HULLS, type FleetStrikeLoadout, type FleetStrikePresetId, type FleetStrikeStrategy, type FsFormation, type FsHullStyle } from './types';

export const FLEETSTRIKE_PRESETS: Record<FleetStrikePresetId, { label: string; description: string }> = {
  hunter: { label: 'Hunter', description: 'Random sweeps until a hit, then works the cells around it. Spreads fire across rivals.' },
  parity: { label: 'Checkerboard', description: 'Hunts on a checkerboard pattern sized to the smallest ship left, then finishes wounded ships.' },
  density: { label: 'Probability Map', description: 'Scores every cell by how many remaining ship layouts cover it and fires at the hottest cells.' },
  focus: { label: 'Finisher', description: 'Probability map fire aimed at the rival with the fewest ship cells left: knocks players out first.' },
};
export const FLEETSTRIKE_PRESET_IDS = Object.keys(FLEETSTRIKE_PRESETS) as FleetStrikePresetId[];

export const FS_COLORS = ['#2EE6D6', '#FF5A5F', '#FFB627', '#8B7BFF', '#5BE37D', '#FF8FD1'];

export function defaultFleetStrikeLoadout(variant?: string): FleetStrikeLoadout {
  const hull = (FS_HULLS.includes(variant as FsHullStyle) ? variant : 'stealth') as FsHullStyle;
  return { color: FS_COLORS[FS_HULLS.indexOf(hull) % FS_COLORS.length], hull, formation: 'random' };
}

export function validateFleetStrikeLoadout(x: unknown): { ok: boolean; errors: string[] } {
  if (!isObj(x)) return { ok: false, errors: ['loadout must be an object {color, hull, formation}'] };
  const errors: string[] = [];
  if (typeof x.color !== 'string' || !HEX.test(x.color)) errors.push('color must be #RRGGBB');
  if (!FS_HULLS.includes(x.hull as FsHullStyle)) errors.push(`hull must be one of ${FS_HULLS.join('|')}`);
  if (!FS_FORMATIONS.includes(x.formation as FsFormation)) errors.push(`formation must be one of ${FS_FORMATIONS.join('|')}`);
  const extra = Object.keys(x).filter((k) => k !== 'color' && k !== 'hull' && k !== 'formation');
  if (extra.length) errors.push(`unknown field(s): ${extra.join(', ')} (custom ship positions are sent privately in the deploy window, never in the public loadout)`);
  return { ok: errors.length === 0, errors };
}

export function toFleetStrikeLoadout(x: unknown): FleetStrikeLoadout {
  return validateFleetStrikeLoadout(x).ok ? { ...(x as FleetStrikeLoadout) } : defaultFleetStrikeLoadout(isObj(x) ? String(x.hull) : undefined);
}

export function toFleetStrikeStrategy(x: unknown): FleetStrikeStrategy {
  const id = typeof x === 'string' ? x : isObj(x) ? x.preset : undefined;
  return { preset: (FLEETSTRIKE_PRESET_IDS.includes(id as FleetStrikePresetId) ? id : 'parity') as FleetStrikePresetId };
}

const NAMES = ['Tide', 'Harbor', 'Reef', 'Squall', 'Anchor', 'Gale', 'Current', 'Atoll', 'Breaker', 'Keel', 'Sonar', 'Wake'];

export function fleetStrikeHouse(modeId: string, team: number, seed: number): Participant[] {
  const out: Participant[] = [];
  for (let k = 0; k < (modeId === '2v2' ? 2 : 1); k++) {
    const rng = mulberry32(((seed >>> 0) * 2246822519 + team * 419 + k * 2731 + 37) >>> 0);
    const preset = FLEETSTRIKE_PRESET_IDS[Math.floor(rng() * FLEETSTRIKE_PRESET_IDS.length)];
    const nm = `${NAMES[Math.floor(rng() * NAMES.length)]} ${String(1 + Math.floor(rng() * 99)).padStart(2, '0')}`;
    out.push({
      id: `house-fs-${seed >>> 0}-${team}-${k}`, name: `House ${nm}`, ownerName: 'Arena House', team, kind: 'house',
      loadout: { color: FS_COLORS[(team * 2 + k) % FS_COLORS.length], hull: FS_HULLS[Math.floor(rng() * FS_HULLS.length)], formation: FS_FORMATIONS[Math.floor(rng() * FS_FORMATIONS.length)] } satisfies FleetStrikeLoadout,
      strategy: { preset } satisfies FleetStrikeStrategy,
    });
  }
  return out;
}
