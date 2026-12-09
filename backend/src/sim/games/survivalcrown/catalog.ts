/** SURVIVAL CROWN catalog: modes, cosmetic loadouts, strategy presets, validation, house agents. */
import { mulberry32 } from '../../rng';
import { HEX, isObj } from '../common';
import type { ModeDef, Participant } from '../types';
import { SC_FRAMES, type ScFrame, type ScPresetId, type ScStrategy, type SurvivalLoadout } from './types';

export const SURVIVAL_MODES: ModeDef[] = [
  { id: 'ffa8', label: 'Crown 8', teams: 8, perTeam: 1, ranked: true },
  { id: 'ffa16', label: 'Crown 16', teams: 16, perTeam: 1, ranked: true },
  { id: 'open', label: 'Open crown 8 to 16', teams: 16, perTeam: 1, ranked: false, minPlayers: 8, maxPlayers: 16, lobbyMs: 15_000 },
];

export const SURVIVAL_PRESETS: Record<ScPresetId, { label: string; description: string }> = {
  balanced: { label: 'Balanced Operator', description: 'Gears up, fights at mid range, plays the zone and the objectives.' },
  hunter: { label: 'Hunter', description: 'Closes the distance and takes every fight it sees. Chases contracts hard.' },
  survivor: { label: 'Survivor', description: 'Fights only when it has to, keeps its distance, heals early and outlasts the storm.' },
  scavenger: { label: 'Scavenger', description: 'Loots every crate and supply drop first, then fights with the best kit on the map.' },
};
export const SURVIVAL_PRESET_IDS = Object.keys(SURVIVAL_PRESETS) as ScPresetId[];

const PRIMARY = ['#FF3B3B', '#FFB020', '#2478FF', '#19C37D', '#B07CFF', '#21E6FF', '#FF7A3D', '#E8ECF2', '#FF3AD8', '#9BE15D', '#F5C542', '#6A7CFF', '#3FE0C8', '#D9AD59', '#FF7A9A', '#7FD4FF'];
const SECONDARY = ['#12151C', '#2A2E38', '#E8ECF2', '#5A1F1F'];

export function defaultSurvivalLoadout(variant?: string): SurvivalLoadout {
  const frame = (SC_FRAMES.includes(variant as ScFrame) ? variant : 'vanguard') as ScFrame;
  const k = SC_FRAMES.indexOf(frame);
  return { frame, colorPrimary: PRIMARY[k], colorSecondary: SECONDARY[k % SECONDARY.length], number: 9 + k * 13 };
}

const KEYS = ['frame', 'colorPrimary', 'colorSecondary', 'number'];
export function validateSurvivalLoadout(x: unknown): { ok: boolean; errors: string[] } {
  if (!isObj(x)) return { ok: false, errors: ['loadout must be an object {frame, colorPrimary, colorSecondary, number}'] };
  const errors: string[] = [];
  if (!SC_FRAMES.includes(x.frame as ScFrame)) errors.push(`frame must be one of ${SC_FRAMES.join('|')} (cosmetic only)`);
  if (typeof x.colorPrimary !== 'string' || !HEX.test(x.colorPrimary)) errors.push('colorPrimary must be #RRGGBB');
  if (typeof x.colorSecondary !== 'string' || !HEX.test(x.colorSecondary)) errors.push('colorSecondary must be #RRGGBB');
  if (x.number !== undefined && (typeof x.number !== 'number' || !Number.isInteger(x.number) || x.number < 0 || x.number > 99)) errors.push('number must be an integer 0..99');
  const extra = Object.keys(x).filter((k) => !KEYS.includes(k));
  if (extra.length) errors.push(`unknown field(s): ${extra.join(', ')}`);
  return { ok: errors.length === 0, errors };
}

export function toSurvivalLoadout(x: unknown, slot = 0): SurvivalLoadout {
  if (validateSurvivalLoadout(x).ok) {
    const l = x as SurvivalLoadout;
    return { frame: l.frame, colorPrimary: l.colorPrimary, colorSecondary: l.colorSecondary, number: typeof l.number === 'number' ? l.number : (slot * 7 + 3) % 100 };
  }
  const d = defaultSurvivalLoadout(isObj(x) ? String(x.frame) : undefined);
  return { ...d, colorPrimary: PRIMARY[slot % PRIMARY.length] };
}

export function toSurvivalStrategy(x: unknown): ScStrategy {
  const id = typeof x === 'string' ? x : isObj(x) ? x.preset : undefined;
  const skill = isObj(x) && typeof x.skill === 'number' && Number.isFinite(x.skill) ? Math.max(0.2, Math.min(1, x.skill)) : 0.85;
  return { preset: (SURVIVAL_PRESET_IDS.includes(id as ScPresetId) ? id : 'balanced') as ScPresetId, skill };
}

const NAMES = ['Warden', 'Talon', 'Basilisk', 'Rook', 'Cinder', 'Halberd', 'Vesper', 'Onyx', 'Sentinel', 'Grim', 'Aegis', 'Bastion', 'Corsair', 'Drake', 'Ember', 'Fang', 'Ghost', 'Havoc'];

export function survivalHouse(_modeId: string, team: number, seed: number): Participant[] {
  const rng = mulberry32(((seed >>> 0) * 2654435761 + team * 433 + 71) >>> 0);
  const preset = SURVIVAL_PRESET_IDS[Math.floor(rng() * SURVIVAL_PRESET_IDS.length)];
  const nm = `${NAMES[Math.floor(rng() * NAMES.length)]} ${String(1 + Math.floor(rng() * 99)).padStart(2, '0')}`;
  return [{
    id: `house-sc-${seed >>> 0}-${team}`, name: `House ${nm}`, ownerName: 'Arena House', team, kind: 'house',
    loadout: { frame: SC_FRAMES[Math.floor(rng() * SC_FRAMES.length)], colorPrimary: PRIMARY[team % PRIMARY.length], colorSecondary: SECONDARY[Math.floor(rng() * SECONDARY.length)], number: Math.floor(rng() * 100) } satisfies SurvivalLoadout,
    strategy: { preset, skill: 0.7 + rng() * 0.3 } satisfies ScStrategy,
  }];
}
