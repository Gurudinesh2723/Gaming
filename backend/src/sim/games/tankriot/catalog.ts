import { mulberry32 } from '../../rng';
import { HEX, isObj } from '../common';
import type { Participant } from '../types';
import { TR_CHASSIS, TR_LIVERIES, type TankRiotLoadout, type TankRiotPresetId, type TankRiotStrategy, type TrChassis, type TrLivery } from './types';

export const TANKRIOT_PRESETS: Record<TankRiotPresetId, { label: string; description: string }> = {
  sniper: { label: 'Sniper', description: 'Holds position, computes arcs carefully (tight aim), rockets in strong wind, retreats when rushed.' },
  bruiser: { label: 'Bruiser', description: 'Drives straight at the nearest enemy, flat fast arcs, heavy shells and lasers up close.' },
  turtle: { label: 'Turtle', description: 'Climbs to the highest ground in reach, raises shields when hurt, lobs high arcs and mines the approach.' },
  opportunist: { label: 'Opportunist', description: 'Always targets the weakest tank, grabs crates, finishes with lasers and clusters.' },
  tactician: { label: 'Tactician', description: 'Balanced: keeps a 40 to 70 m range, picks the weapon that fits the shot, shields at low health.' },
};
export const TANKRIOT_PRESET_IDS = Object.keys(TANKRIOT_PRESETS) as TankRiotPresetId[];

const PRIMARY = ['#2478FF', '#FF632D', '#19C37D', '#E8B931', '#B07CFF', '#E04F5F', '#3FB6A8', '#C8D0DC'];
const SECONDARY = ['#0E1420', '#F5F7FA', '#1B2230', '#D9AD59'];

export function defaultTankRiotLoadout(variant?: string): TankRiotLoadout {
  const chassis = (TR_CHASSIS.includes(variant as TrChassis) ? variant : 'vanguard') as TrChassis;
  const k = TR_CHASSIS.indexOf(chassis);
  return { chassis, colorPrimary: PRIMARY[k], colorSecondary: SECONDARY[k % SECONDARY.length], livery: TR_LIVERIES[k % TR_LIVERIES.length] };
}

const KEYS = ['chassis', 'colorPrimary', 'colorSecondary', 'livery'];
export function validateTankRiotLoadout(x: unknown): { ok: boolean; errors: string[] } {
  if (!isObj(x)) return { ok: false, errors: ['loadout must be an object {chassis, colorPrimary, colorSecondary, livery}'] };
  const errors: string[] = [];
  if (!TR_CHASSIS.includes(x.chassis as TrChassis)) errors.push(`chassis must be one of ${TR_CHASSIS.join('|')}`);
  if (typeof x.colorPrimary !== 'string' || !HEX.test(x.colorPrimary)) errors.push('colorPrimary must be #RRGGBB');
  if (typeof x.colorSecondary !== 'string' || !HEX.test(x.colorSecondary)) errors.push('colorSecondary must be #RRGGBB');
  if (!TR_LIVERIES.includes(x.livery as TrLivery)) errors.push(`livery must be one of ${TR_LIVERIES.join('|')}`);
  const extra = Object.keys(x).filter((k) => !KEYS.includes(k));
  if (extra.length) errors.push(`unknown field(s): ${extra.join(', ')}`);
  return { ok: errors.length === 0, errors };
}

export function toTankRiotLoadout(x: unknown): TankRiotLoadout {
  return validateTankRiotLoadout(x).ok ? { ...(x as TankRiotLoadout) } : defaultTankRiotLoadout(isObj(x) ? String(x.chassis) : undefined);
}

export function toTankRiotStrategy(x: unknown): TankRiotStrategy {
  const id = typeof x === 'string' ? x : isObj(x) ? x.preset : undefined;
  return { preset: (TANKRIOT_PRESET_IDS.includes(id as TankRiotPresetId) ? id : 'tactician') as TankRiotPresetId };
}

const NAMES = ['Howitzer', 'Mortar', 'Bulwark', 'Rampart', 'Ironclad', 'Salvo', 'Flak', 'Breacher', 'Tremor', 'Rubble', 'Outrider', 'Longshot'];

export function tankRiotHouse(modeId: string, team: number, seed: number): Participant[] {
  const out: Participant[] = [];
  for (let k = 0; k < (modeId === '2v2' ? 2 : 1); k++) {
    const rng = mulberry32(((seed >>> 0) * 2654435761 + team * 313 + k * 1301 + 17) >>> 0);
    const preset = TANKRIOT_PRESET_IDS[Math.floor(rng() * TANKRIOT_PRESET_IDS.length)];
    const nm = `${NAMES[Math.floor(rng() * NAMES.length)]} ${String(1 + Math.floor(rng() * 99)).padStart(2, '0')}`;
    out.push({
      id: `house-tr-${seed >>> 0}-${team}-${k}`, name: `House ${nm}`, ownerName: 'Arena House', team, kind: 'house',
      loadout: {
        chassis: TR_CHASSIS[Math.floor(rng() * TR_CHASSIS.length)], colorPrimary: PRIMARY[(team * 2 + k) % PRIMARY.length],
        colorSecondary: SECONDARY[Math.floor(rng() * SECONDARY.length)], livery: TR_LIVERIES[Math.floor(rng() * TR_LIVERIES.length)],
      } satisfies TankRiotLoadout,
      strategy: { preset } satisfies TankRiotStrategy,
    });
  }
  return out;
}
