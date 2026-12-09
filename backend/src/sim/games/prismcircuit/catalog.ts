import { mulberry32 } from '../../rng';
import { HEX, isObj } from '../common';
import type { ModeDef, Participant } from '../types';
import type { PrismChassis, PrismKind, PrismLoadout, PrismPresetId, PrismStrategy } from './types';

export const PRISM_MODES: ModeDef[] = [
  { id: '1v1', label: 'Duel 1v1', teams: 2, perTeam: 1, ranked: true },
  { id: 'ffa6', label: 'Prism Race 6', teams: 6, perTeam: 1, ranked: true },
  { id: 'cup12', label: 'Prism Cup 12', teams: 12, perTeam: 1, ranked: true },
  { id: 'cup36', label: 'Prism Championship 36', teams: 36, perTeam: 1, ranked: true },
];

/** Per track rules. Every lane carries `copies` tiles of every colour, `prisms` prism tiles, `pads` speed pads and
 *  `ramps` ramp tiles; the rest of the lap (index 1..lap-1) is plain. */
export interface PrismKindDef {
  lap: number; roundCap: number; need: number; copies: number; prisms: number; pads: number; ramps: number;
  levels: number; recolourEvery: number;
  /** crossover zone length (tiles per pass of the centre crossing; 0 = no crossing) */
  cross: number;
}
export const PRISM_KIND_DEFS: Record<PrismKind, PrismKindDef> = {
  oval: { lap: 32, roundCap: 22, need: 1, copies: 3, prisms: 3, pads: 0, ramps: 0, levels: 1, recolourEvery: 0, cross: 0 },
  eight: { lap: 34, roundCap: 24, need: 1, copies: 3, prisms: 3, pads: 3, ramps: 0, levels: 1, recolourEvery: 0, cross: 2 },
  triple: { lap: 32, roundCap: 28, need: 2, copies: 4, prisms: 3, pads: 0, ramps: 4, levels: 3, recolourEvery: 3, cross: 0 },
};

/** A stage of a mode: track kind (null = seeded among the three), boards × size, qualifiers per board. */
export interface PrismStagePlan { kind: PrismKind | null; boards: number; size: number; qualifiers: number; title: string }
export const PRISM_PLANS: Record<string, PrismStagePlan[]> = {
  '1v1': [{ kind: null, boards: 1, size: 2, qualifiers: 1, title: 'Duel' }],
  ffa6: [{ kind: null, boards: 1, size: 6, qualifiers: 3, title: 'Prism Race' }],
  cup12: [
    { kind: 'eight', boards: 2, size: 6, qualifiers: 3, title: 'Semi finals' },
    { kind: 'triple', boards: 1, size: 6, qualifiers: 3, title: 'Grand Final' },
  ],
  cup36: [
    { kind: 'oval', boards: 6, size: 6, qualifiers: 2, title: 'Heats' },
    { kind: 'eight', boards: 2, size: 6, qualifiers: 3, title: 'Semi finals' },
    { kind: 'triple', boards: 1, size: 6, qualifiers: 3, title: 'Grand Final' },
  ],
};

export const PRISM_PRESETS: Record<PrismPresetId, { label: string; description: string }> = {
  collector: { label: 'Collector', description: 'Goes for the closest colour it still needs and lines up the next one.' },
  racer: { label: 'Racer', description: 'Covers distance, boosts whenever it can and races the finish once the tray is full.' },
  bumper: { label: 'Bumper', description: 'Hunts the leaders and knocks them back three tiles whenever a landing allows it.' },
  steady: { label: 'Steady', description: 'Plays safe: avoids tiles in bump range of rivals and waits for good boosts.' },
};
export const PRISM_PRESET_IDS = Object.keys(PRISM_PRESETS) as PrismPresetId[];

export const PRISM_CHASSIS: PrismChassis[] = ['glider', 'blade', 'orb', 'spark'];
/** Seat colours: 12 neon hues (seats repeat them in the 36 agent championship). */
export const PRISM_SEAT_COLORS = ['#FF3DCB', '#21E6FF', '#FFB020', '#9DFF3A', '#B44DFF', '#FF2D55', '#3D7BFF', '#FF7A1A', '#2DFFB3', '#FFE14D', '#C9D2FF', '#FF5CA8'];

export function defaultPrismLoadout(variant?: string): PrismLoadout {
  const chassis = (PRISM_CHASSIS.includes(variant as PrismChassis) ? variant : 'glider') as PrismChassis;
  const i = PRISM_CHASSIS.indexOf(chassis);
  return { chassis, colorPrimary: PRISM_SEAT_COLORS[i], colorSecondary: PRISM_SEAT_COLORS[(i + 6) % PRISM_SEAT_COLORS.length] };
}

export function validatePrismLoadout(x: unknown): { ok: boolean; errors: string[] } {
  if (!isObj(x)) return { ok: false, errors: ['loadout must be an object {chassis, colorPrimary, colorSecondary}'] };
  const errors: string[] = [];
  if (!PRISM_CHASSIS.includes(x.chassis as PrismChassis)) errors.push(`chassis must be one of ${PRISM_CHASSIS.join('|')}`);
  if (typeof x.colorPrimary !== 'string' || !HEX.test(x.colorPrimary)) errors.push('colorPrimary must be #RRGGBB');
  if (typeof x.colorSecondary !== 'string' || !HEX.test(x.colorSecondary)) errors.push('colorSecondary must be #RRGGBB');
  const extra = Object.keys(x).filter((k) => k !== 'chassis' && k !== 'colorPrimary' && k !== 'colorSecondary');
  if (extra.length) errors.push(`unknown field(s): ${extra.join(', ')}`);
  return { ok: errors.length === 0, errors };
}

export function toPrismLoadout(x: unknown): PrismLoadout {
  return validatePrismLoadout(x).ok ? { ...(x as PrismLoadout) } : defaultPrismLoadout(isObj(x) ? String(x.chassis) : undefined);
}

export function toPrismStrategy(x: unknown): PrismStrategy {
  const id = typeof x === 'string' ? x : isObj(x) ? x.preset : undefined;
  return { preset: (PRISM_PRESET_IDS.includes(id as PrismPresetId) ? id : 'collector') as PrismPresetId };
}

const NAMES = ['Flux', 'Lumen', 'Quasar', 'Strobe', 'Vector', 'Photon', 'Halcyon', 'Ion', 'Refract', 'Spectra', 'Glint', 'Neon', 'Pulse', 'Arc', 'Tracer', 'Beam'];

export function prismHouse(_modeId: string, team: number, seed: number): Participant[] {
  const rng = mulberry32(((seed >>> 0) * 2654435761 + team * 409 + 131) >>> 0);
  const preset = PRISM_PRESET_IDS[Math.floor(rng() * PRISM_PRESET_IDS.length)];
  const nm = `${NAMES[Math.floor(rng() * NAMES.length)]} ${String(1 + Math.floor(rng() * 99)).padStart(2, '0')}`;
  const c = team % PRISM_SEAT_COLORS.length;
  return [{
    id: `house-pc-${seed >>> 0}-${team}`, name: `House ${nm}`, ownerName: 'Arena House', team, kind: 'house',
    loadout: { chassis: PRISM_CHASSIS[Math.floor(rng() * PRISM_CHASSIS.length)], colorPrimary: PRISM_SEAT_COLORS[c], colorSecondary: PRISM_SEAT_COLORS[(c + 5) % PRISM_SEAT_COLORS.length] } satisfies PrismLoadout,
    strategy: { preset } satisfies PrismStrategy,
  }];
}
