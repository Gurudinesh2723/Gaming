/** STORM ISLE catalog: modes and their board plans, cosmetic loadouts, strategy presets, validation, house agents. */
import { mulberry32 } from '../../rng';
import { HEX, isObj } from '../common';
import type { ModeDef, Participant } from '../types';
import { SI_FRAMES, SI_MAP_KINDS, type SiFrameKind, type SiMapKind, type SiPresetId, type SiStrategy, type StormLoadout } from './types';

export const STORM_MODES: ModeDef[] = [
  { id: 'ffa50', label: 'Storm 50', teams: 50, perTeam: 1, ranked: true },
  { id: 'ffa100', label: 'Storm 100', teams: 100, perTeam: 1, ranked: true },
  { id: 'cup100', label: 'Storm Championship 100', teams: 100, perTeam: 1, ranked: true },
  { id: 'ffa20', label: 'Storm Skirmish 20', teams: 20, perTeam: 1, ranked: false },
];

/** A board of a mode: map kind (null = the match venue), share of the field, map size, storm timing scale, survivors. */
export interface SiBoardPlan { kind: SiMapKind | null; stage: number; mapN: number; scale: number; title: string }
export const STORM_PLANS: Record<string, SiBoardPlan[]> = {
  ffa20: [{ kind: 'frozen-citadel', stage: 0, mapN: 20, scale: 0.7, title: 'Storm Skirmish' }],
  ffa50: [{ kind: null, stage: 0, mapN: 50, scale: 1.1, title: 'Storm 50' }],
  ffa100: [{ kind: null, stage: 0, mapN: 100, scale: 1.3, title: 'Storm 100' }],
  cup100: [
    { kind: 'sky-archipelago', stage: 0, mapN: 50, scale: 2.6, title: 'Qualifier Lobby A' },
    { kind: 'desert-mesa', stage: 0, mapN: 50, scale: 2.6, title: 'Qualifier Lobby B' },
    { kind: 'frozen-citadel', stage: 1, mapN: 24, scale: 1.5, title: 'Final Storm' },
  ],
};
/** survivors of a qualifier lobby of `size` agents (50 -> 10) */
export const siLobbyKeep = (size: number) => Math.max(1, Math.round(size / 5));

export const STORM_PRESETS: Record<SiPresetId, { label: string; description: string }> = {
  balanced: { label: 'Island Hopper', description: 'Lands on a quiet chest, gears up, rotates with the storm and takes the fights it sees.' },
  hotdrop: { label: 'Hot Dropper', description: 'Jumps onto the core, towers and gold chests, fights early and grabs supply drops.' },
  edge: { label: 'Edge Runner', description: 'Lands on the quiet rim islands, loots in peace and rotates early, fighting only when it must.' },
  hunter: { label: 'Bounty Hunter', description: 'Chases every agent it sees, hunts the marked kill leader and pushes supply drops.' },
  highground: { label: 'High Ground', description: 'Lands on towers, loves the long rail and holds height over the circle.' },
};
export const STORM_PRESET_IDS = Object.keys(STORM_PRESETS) as SiPresetId[];

/** 16 seat hues (seats repeat them in big fields; the number tells agents apart) */
export const STORM_COLORS = ['#3FA9FF', '#FFB23F', '#FF4D6D', '#5CF2A0', '#B07CFF', '#21E6FF', '#FF7A3D', '#E8ECF2', '#FF3AD8', '#9BE15D', '#F5C542', '#6A7CFF', '#3FE0C8', '#D9AD59', '#FF7A9A', '#7FD4FF'];
const SECONDARY = ['#10151F', '#26303D', '#E8ECF2', '#3A2A12'];

export function defaultStormLoadout(variant?: string): StormLoadout {
  const frame = (SI_FRAMES.includes(variant as SiFrameKind) ? variant : 'stormer') as SiFrameKind;
  const k = SI_FRAMES.indexOf(frame);
  return { frame, colorPrimary: STORM_COLORS[k], colorSecondary: SECONDARY[k % SECONDARY.length], number: 7 + k * 11 };
}

const KEYS = ['frame', 'colorPrimary', 'colorSecondary', 'number'];
export function validateStormLoadout(x: unknown): { ok: boolean; errors: string[] } {
  if (!isObj(x)) return { ok: false, errors: ['loadout must be an object {frame, colorPrimary, colorSecondary, number}'] };
  const errors: string[] = [];
  if (!SI_FRAMES.includes(x.frame as SiFrameKind)) errors.push(`frame must be one of ${SI_FRAMES.join('|')} (cosmetic only)`);
  if (typeof x.colorPrimary !== 'string' || !HEX.test(x.colorPrimary)) errors.push('colorPrimary must be #RRGGBB');
  if (typeof x.colorSecondary !== 'string' || !HEX.test(x.colorSecondary)) errors.push('colorSecondary must be #RRGGBB');
  if (x.number !== undefined && (typeof x.number !== 'number' || !Number.isInteger(x.number) || x.number < 0 || x.number > 99)) errors.push('number must be an integer 0..99');
  const extra = Object.keys(x).filter((k) => !KEYS.includes(k));
  if (extra.length) errors.push(`unknown field(s): ${extra.join(', ')}`);
  return { ok: errors.length === 0, errors };
}

export function toStormLoadout(x: unknown, slot = 0): StormLoadout {
  if (validateStormLoadout(x).ok) {
    const l = x as StormLoadout;
    return { frame: l.frame, colorPrimary: l.colorPrimary, colorSecondary: l.colorSecondary, number: typeof l.number === 'number' ? l.number : (slot * 7 + 3) % 100 };
  }
  const d = defaultStormLoadout(isObj(x) ? String(x.frame) : undefined);
  return { ...d, colorPrimary: STORM_COLORS[slot % STORM_COLORS.length], number: slot % 100 };
}

export function toStormStrategy(x: unknown): SiStrategy {
  const id = typeof x === 'string' ? x : isObj(x) ? x.preset : undefined;
  const skill = isObj(x) && typeof x.skill === 'number' && Number.isFinite(x.skill) ? Math.max(0.2, Math.min(1, x.skill)) : 0.85;
  return { preset: (STORM_PRESET_IDS.includes(id as SiPresetId) ? id : 'balanced') as SiPresetId, skill };
}

const NAMES = ['Gale', 'Squall', 'Nimbus', 'Cirrus', 'Tempest', 'Monsoon', 'Zephyr', 'Thunder', 'Halo', 'Drift', 'Cyclone', 'Sleet', 'Bolt', 'Mistral', 'Typhoon', 'Aurora', 'Vortex', 'Rime', 'Sirocco', 'Flurry'];

export function stormHouse(_modeId: string, team: number, seed: number): Participant[] {
  const rng = mulberry32(((seed >>> 0) * 2654435761 + team * 523 + 97) >>> 0);
  const preset = STORM_PRESET_IDS[Math.floor(rng() * STORM_PRESET_IDS.length)];
  const nm = `${NAMES[Math.floor(rng() * NAMES.length)]} ${String(1 + Math.floor(rng() * 99)).padStart(2, '0')}`;
  return [{
    id: `house-si-${seed >>> 0}-${team}`, name: `House ${nm}`, ownerName: 'Arena House', team, kind: 'house',
    loadout: { frame: SI_FRAMES[Math.floor(rng() * SI_FRAMES.length)], colorPrimary: STORM_COLORS[team % STORM_COLORS.length], colorSecondary: SECONDARY[Math.floor(rng() * SECONDARY.length)], number: team % 100 } satisfies StormLoadout,
    strategy: { preset, skill: 0.7 + rng() * 0.3 } satisfies SiStrategy,
  }];
}

/** map kind of a single board mode from the match venue (any of the three), else seeded */
export function stormKindFor(venue: string | undefined, seed: number): SiMapKind {
  return SI_MAP_KINDS.includes(venue as SiMapKind) ? (venue as SiMapKind) : SI_MAP_KINDS[(seed >>> 0) % SI_MAP_KINDS.length];
}
