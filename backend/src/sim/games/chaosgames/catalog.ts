/** CHAOS GAMES catalog: modes, cosmetic loadouts, strategy presets, validation, house runners. */
import { mulberry32 } from '../../rng';
import { HEX, isObj } from '../common';
import type { ModeDef, Participant } from '../types';
import { CG_SUITS, type CgPresetId, type CgStrategy, type CgSuit, type ChaosGamesLoadout } from './types';

export const CHAOSGAMES_MODES: ModeDef[] = [
  { id: 'ffa8', label: 'Chaos 8', teams: 8, perTeam: 1, ranked: true },
  { id: 'ffa16', label: 'Chaos 16', teams: 16, perTeam: 1, ranked: true },
  { id: 'open', label: 'Open chaos 8 to 16', teams: 16, perTeam: 1, ranked: false, minPlayers: 8, maxPlayers: 16, lobbyMs: 15_000 },
];
export const CHAOSGAMES_PRESETS: Record<CgPresetId, { label: string; description: string }> = {
  balanced: { label: 'Balanced Runner', description: 'Times the obstacles, takes safe lines and shoves only when it is free.' },
  daredevil: { label: 'Daredevil', description: 'Never waits, jumps early and runs through gaps others hold for. Fast or flat on its face.' },
  careful: { label: 'Careful Climber', description: 'Waits for the clean timing at every hazard and keeps to the middle of the arena.' },
  brawler: { label: 'Brawler', description: 'Looks for shoves in every arena and stays close to rivals near the edge.' },
};
export const CHAOSGAMES_PRESET_IDS = Object.keys(CHAOSGAMES_PRESETS) as CgPresetId[];
const PRIMARY = ['#FF4FA8', '#FFD23F', '#21E6FF', '#B45CFF', '#FF7A3D', '#3DFFB0', '#FF3B6B', '#7FD4FF', '#F5C542', '#9BE15D', '#E8ECF2', '#6A7CFF', '#FF9AE0', '#3FE0C8', '#FFB020', '#C46BFF'];
const SECONDARY = ['#FFFFFF', '#2A1450', '#FFD23F', '#14102A'];

export function defaultChaosGamesLoadout(variant?: string): ChaosGamesLoadout {
  const suit = (CG_SUITS.includes(variant as CgSuit) ? variant : 'bouncer') as CgSuit;
  const k = CG_SUITS.indexOf(suit);
  return { suit, colorPrimary: PRIMARY[k], colorSecondary: SECONDARY[k], number: 3 + k * 17 };
}
const KEYS = ['suit', 'colorPrimary', 'colorSecondary', 'number'];
export function validateChaosGamesLoadout(x: unknown): { ok: boolean; errors: string[] } {
  if (!isObj(x)) return { ok: false, errors: ['loadout must be an object {suit, colorPrimary, colorSecondary, number}'] };
  const errors: string[] = [];
  if (!CG_SUITS.includes(x.suit as CgSuit)) errors.push(`suit must be one of ${CG_SUITS.join('|')} (cosmetic only)`);
  if (typeof x.colorPrimary !== 'string' || !HEX.test(x.colorPrimary)) errors.push('colorPrimary must be #RRGGBB');
  if (typeof x.colorSecondary !== 'string' || !HEX.test(x.colorSecondary)) errors.push('colorSecondary must be #RRGGBB');
  if (x.number !== undefined && (typeof x.number !== 'number' || !Number.isInteger(x.number) || x.number < 0 || x.number > 99)) errors.push('number must be an integer 0..99');
  const extra = Object.keys(x).filter((k) => !KEYS.includes(k));
  if (extra.length) errors.push(`unknown field(s): ${extra.join(', ')}`);
  return { ok: errors.length === 0, errors };
}
export function toChaosGamesLoadout(x: unknown, slot = 0): ChaosGamesLoadout {
  if (validateChaosGamesLoadout(x).ok) { const l = x as ChaosGamesLoadout; return { ...l, number: typeof l.number === 'number' ? l.number : slot }; }
  return { ...defaultChaosGamesLoadout(isObj(x) ? String(x.suit) : undefined), colorPrimary: PRIMARY[slot % PRIMARY.length] };
}
export function toChaosGamesStrategy(x: unknown): CgStrategy {
  const id = typeof x === 'string' ? x : isObj(x) ? x.preset : undefined;
  const skill = isObj(x) && typeof x.skill === 'number' && Number.isFinite(x.skill) ? Math.max(0.2, Math.min(1, x.skill)) : 0.85;
  return { preset: (CHAOSGAMES_PRESET_IDS.includes(id as CgPresetId) ? id : 'balanced') as CgPresetId, skill };
}
const NAMES = ['Wobble', 'Zippy', 'Pogo', 'Sprocket', 'Bounce', 'Fizz', 'Gizmo', 'Jolt', 'Noodle', 'Pixel', 'Rumble', 'Skitter', 'Turbo', 'Whirl', 'Yoyo', 'Zap'];
export function chaosGamesHouse(_modeId: string, team: number, seed: number): Participant[] {
  const rng = mulberry32(((seed >>> 0) * 2654435761 + team * 577 + 13) >>> 0);
  const preset = CHAOSGAMES_PRESET_IDS[Math.floor(rng() * CHAOSGAMES_PRESET_IDS.length)];
  return [{
    id: `house-cg-${seed >>> 0}-${team}`, name: `House ${NAMES[Math.floor(rng() * NAMES.length)]} ${String(1 + Math.floor(rng() * 99)).padStart(2, '0')}`, ownerName: 'Arena House', team, kind: 'house',
    loadout: { suit: CG_SUITS[Math.floor(rng() * CG_SUITS.length)], colorPrimary: PRIMARY[team % PRIMARY.length], colorSecondary: SECONDARY[Math.floor(rng() * SECONDARY.length)], number: Math.floor(rng() * 100) } satisfies ChaosGamesLoadout,
    strategy: { preset, skill: 0.7 + rng() * 0.3 } satisfies CgStrategy,
  }];
}
