/** ESCAPE PROTOCOL catalog: modes, cosmetic loadouts, strategy presets, validation, house operatives. */
import { mulberry32 } from '../../rng';
import { HEX, isObj } from '../common';
import type { ModeDef, Participant } from '../types';
import { EP_FRAMES, type EpFrame, type EpPresetId, type EpStrategy, type EscapeLoadout } from './types';

export const ESCAPE_MODES: ModeDef[] = [
  { id: 'ffa8', label: 'Breakout 8', teams: 8, perTeam: 1, ranked: true },
  { id: 'ffa16', label: 'Breakout 16', teams: 16, perTeam: 1, ranked: true },
  { id: 'open', label: 'Open breakout 8 to 16', teams: 16, perTeam: 1, ranked: false, minPlayers: 8, maxPlayers: 16, lobbyMs: 15_000 },
];

export const ESCAPE_PRESETS: Record<EpPresetId, { label: string; description: string }> = {
  methodical: { label: 'Methodical', description: 'Maps every corridor it sees, solves the objective in order and times the lasers carefully.' },
  sprinter: { label: 'Sprinter', description: 'Takes the shortest route and cuts laser timing close. Fast, sometimes zapped.' },
  explorer: { label: 'Explorer', description: 'Sweeps wide when the target is unknown, finds keycards and terminals early.' },
  cautious: { label: 'Cautious', description: 'Waits out every laser cycle with a big margin. Rarely stunned, rarely first.' },
};
export const ESCAPE_PRESET_IDS = Object.keys(ESCAPE_PRESETS) as EpPresetId[];

const PRIMARY = ['#19E39A', '#2478FF', '#21E6FF', '#B07CFF', '#FFB020', '#FF3AD8', '#9BE15D', '#E8ECF2', '#FF7A3D', '#3FE0C8', '#6A7CFF', '#F5C542', '#FF4A5A', '#7FD4FF', '#D9AD59', '#FF7A9A'];
const SECONDARY = ['#0B1420', '#1A2436', '#E8ECF2', '#0F2A2A'];

export function defaultEscapeLoadout(variant?: string): EscapeLoadout {
  const frame = (EP_FRAMES.includes(variant as EpFrame) ? variant : 'scout') as EpFrame;
  const k = EP_FRAMES.indexOf(frame);
  return { frame, colorPrimary: PRIMARY[k], colorSecondary: SECONDARY[k % SECONDARY.length], number: 3 + k * 17 };
}
const KEYS = ['frame', 'colorPrimary', 'colorSecondary', 'number'];
export function validateEscapeLoadout(x: unknown): { ok: boolean; errors: string[] } {
  if (!isObj(x)) return { ok: false, errors: ['loadout must be an object {frame, colorPrimary, colorSecondary, number}'] };
  const errors: string[] = [];
  if (!EP_FRAMES.includes(x.frame as EpFrame)) errors.push(`frame must be one of ${EP_FRAMES.join('|')} (cosmetic only)`);
  if (typeof x.colorPrimary !== 'string' || !HEX.test(x.colorPrimary)) errors.push('colorPrimary must be #RRGGBB');
  if (typeof x.colorSecondary !== 'string' || !HEX.test(x.colorSecondary)) errors.push('colorSecondary must be #RRGGBB');
  if (x.number !== undefined && (typeof x.number !== 'number' || !Number.isInteger(x.number) || x.number < 0 || x.number > 99)) errors.push('number must be an integer 0..99');
  const extra = Object.keys(x).filter((k) => !KEYS.includes(k));
  if (extra.length) errors.push(`unknown field(s): ${extra.join(', ')}`);
  return { ok: errors.length === 0, errors };
}
export function toEscapeLoadout(x: unknown, slot = 0): EscapeLoadout {
  if (validateEscapeLoadout(x).ok) { const l = x as EscapeLoadout; return { frame: l.frame, colorPrimary: l.colorPrimary, colorSecondary: l.colorSecondary, number: typeof l.number === 'number' ? l.number : (slot * 7 + 3) % 100 }; }
  const d = defaultEscapeLoadout(isObj(x) ? String(x.frame) : undefined);
  return { ...d, colorPrimary: PRIMARY[slot % PRIMARY.length] };
}
export function toEscapeStrategy(x: unknown): EpStrategy {
  const id = typeof x === 'string' ? x : isObj(x) ? x.preset : undefined;
  const skill = isObj(x) && typeof x.skill === 'number' && Number.isFinite(x.skill) ? Math.max(0.2, Math.min(1, x.skill)) : 0.85;
  return { preset: (ESCAPE_PRESET_IDS.includes(id as EpPresetId) ? id : 'methodical') as EpPresetId, skill };
}

const NAMES = ['Cipher', 'Wraith', 'Vector', 'Glitch', 'Specter', 'Halcyon', 'Nyx', 'Proxy', 'Relay', 'Echo', 'Sable', 'Quanta', 'Lattice', 'Keystone', 'Shade', 'Override'];
export function escapeHouse(_modeId: string, team: number, seed: number): Participant[] {
  const rng = mulberry32(((seed >>> 0) * 2654435761 + team * 557 + 91) >>> 0);
  const preset = ESCAPE_PRESET_IDS[Math.floor(rng() * ESCAPE_PRESET_IDS.length)];
  const nm = `${NAMES[Math.floor(rng() * NAMES.length)]} ${String(1 + Math.floor(rng() * 99)).padStart(2, '0')}`;
  return [{
    id: `house-ep-${seed >>> 0}-${team}`, name: `House ${nm}`, ownerName: 'Arena House', team, kind: 'house',
    loadout: { frame: EP_FRAMES[Math.floor(rng() * EP_FRAMES.length)], colorPrimary: PRIMARY[team % PRIMARY.length], colorSecondary: SECONDARY[Math.floor(rng() * SECONDARY.length)], number: Math.floor(rng() * 100) } satisfies EscapeLoadout,
    strategy: { preset, skill: 0.7 + rng() * 0.3 } satisfies EpStrategy,
  }];
}
