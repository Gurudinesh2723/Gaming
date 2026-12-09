/** CHAOS RUN catalog: runner frames, liveries, strategy presets, validation, house bots. */
import { mulberry32 } from '../../rng';
import { HEX, isObj } from '../common';
import type { ModeDef, Participant } from '../types';
import { CR_FRAMES, type ChaosRunLoadout, type ChaosRunPresetId, type ChaosRunStrategy, type CrFrame } from './types';

export const CHAOSRUN_MODES: ModeDef[] = [
  { id: 'ffa8', label: 'Gauntlet 8', teams: 8, perTeam: 1, ranked: true },
  { id: 'ffa16', label: 'Gauntlet 16', teams: 16, perTeam: 1, ranked: true },
  { id: 'open', label: 'Open run 8 to 16', teams: 16, perTeam: 1, ranked: false, minPlayers: 8, maxPlayers: 16, lobbyMs: 15_000 },
];

export const CHAOSRUN_PRESETS: Record<ChaosRunPresetId, { label: string; description: string }> = {
  steady: { label: 'Safe and Steady', description: 'Centre line, times every obstacle with the careful pace, shields before big hits. Rarely falls, rarely wins a sprint.' },
  sprinter: { label: 'Aggressive Sprinter', description: 'Sprints whenever stamina allows, dashes every charge, takes the emptiest lane and never waits. Fast, but eats hammers.' },
  saver: { label: 'Ability Saver', description: 'Runs at go pace with jump armed and banks dash and shield charges for the last stretch or the final.' },
  reader: { label: 'Pattern Reader', description: 'Predicts hammer swings, laser gaps and bridge roll from their phases, picks the lane that will be clear on arrival and sprints through.' },
};
export const CHAOSRUN_PRESET_IDS = Object.keys(CHAOSRUN_PRESETS) as ChaosRunPresetId[];

const PRIMARY = ['#2478FF', '#FF632D', '#19C37D', '#E8B931', '#B07CFF', '#E04F5F', '#3FB6A8', '#C8D0DC', '#FF3AD8', '#7FD4FF', '#F28C28', '#9BE15D', '#5B8DEF', '#D9AD59', '#21E6FF', '#FF7A9A'];
const SECONDARY = ['#0E1420', '#F5F7FA', '#1B2230', '#D9AD59'];

export function defaultChaosRunLoadout(variant?: string): ChaosRunLoadout {
  const frame = (CR_FRAMES.includes(variant as CrFrame) ? variant : 'strider') as CrFrame;
  const k = CR_FRAMES.indexOf(frame);
  return { frame, colorPrimary: PRIMARY[k], colorSecondary: SECONDARY[k % SECONDARY.length], number: 7 + k * 11 };
}

const KEYS = ['frame', 'colorPrimary', 'colorSecondary', 'number'];
export function validateChaosRunLoadout(x: unknown): { ok: boolean; errors: string[] } {
  if (!isObj(x)) return { ok: false, errors: ['loadout must be an object {frame, colorPrimary, colorSecondary, number}'] };
  const errors: string[] = [];
  if (!CR_FRAMES.includes(x.frame as CrFrame)) errors.push(`frame must be one of ${CR_FRAMES.join('|')}`);
  if (typeof x.colorPrimary !== 'string' || !HEX.test(x.colorPrimary)) errors.push('colorPrimary must be #RRGGBB');
  if (typeof x.colorSecondary !== 'string' || !HEX.test(x.colorSecondary)) errors.push('colorSecondary must be #RRGGBB');
  if (x.number !== undefined && (typeof x.number !== 'number' || !Number.isInteger(x.number) || x.number < 0 || x.number > 99)) errors.push('number must be an integer 0..99');
  const extra = Object.keys(x).filter((k) => !KEYS.includes(k));
  if (extra.length) errors.push(`unknown field(s): ${extra.join(', ')}`);
  return { ok: errors.length === 0, errors };
}

export function toChaosRunLoadout(x: unknown, slot = 0): ChaosRunLoadout {
  if (validateChaosRunLoadout(x).ok) {
    const l = x as ChaosRunLoadout;
    return { frame: l.frame, colorPrimary: l.colorPrimary, colorSecondary: l.colorSecondary, number: typeof l.number === 'number' ? l.number : (slot * 7 + 3) % 100 };
  }
  return defaultChaosRunLoadout(isObj(x) ? String(x.frame) : undefined);
}

export function toChaosRunStrategy(x: unknown): ChaosRunStrategy {
  const id = typeof x === 'string' ? x : isObj(x) ? x.preset : undefined;
  return { preset: (CHAOSRUN_PRESET_IDS.includes(id as ChaosRunPresetId) ? id : 'steady') as ChaosRunPresetId };
}

const NAMES = ['Vector', 'Sprocket', 'Rivet', 'Quill', 'Ion', 'Torque', 'Servo', 'Glint', 'Axle', 'Pulse', 'Nimbus', 'Cobalt', 'Flint', 'Helix', 'Tracer', 'Kestrel', 'Onyx', 'Strobe'];

export function chaosRunHouse(_modeId: string, team: number, seed: number): Participant[] {
  const rng = mulberry32(((seed >>> 0) * 2654435761 + team * 313 + 29) >>> 0);
  const preset = CHAOSRUN_PRESET_IDS[Math.floor(rng() * CHAOSRUN_PRESET_IDS.length)];
  const nm = `${NAMES[Math.floor(rng() * NAMES.length)]} ${String(1 + Math.floor(rng() * 99)).padStart(2, '0')}`;
  return [{
    id: `house-cr-${seed >>> 0}-${team}`, name: `House ${nm}`, ownerName: 'Arena House', team, kind: 'house',
    loadout: {
      frame: CR_FRAMES[Math.floor(rng() * CR_FRAMES.length)], colorPrimary: PRIMARY[team % PRIMARY.length],
      colorSecondary: SECONDARY[Math.floor(rng() * SECONDARY.length)], number: Math.floor(rng() * 100),
    } satisfies ChaosRunLoadout,
    strategy: { preset } satisfies ChaosRunStrategy,
  }];
}
