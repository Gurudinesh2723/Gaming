import { mulberry32 } from '../../rng';
import { HEX, isObj } from '../common';
import type { Participant } from '../types';
import type { DotsGlyph, DotsLoadout, DotsPresetId, DotsStrategy } from './types';

export const DOTS_GLYPHS: DotsGlyph[] = ['core', 'hex', 'star', 'ring'];

export const DOTS_PRESETS: Record<DotsPresetId, { label: string; description: string }> = {
  greedy: { label: 'Greedy', description: 'Takes every box it can and plays fast; when forced it gives away whatever line comes up.' },
  cautious: { label: 'Cautious', description: 'Never hands over a box while a safe line exists, and when forced it gives the smallest chain.' },
  chainmaster: { label: 'Chain Master', description: 'Counts chains: declines the last two boxes of a chain (double dealing) to keep control of the endgame.' },
  parity: { label: 'Parity Planner', description: 'Steers the number of safe moves left so an opponent has to open the first long chain.' },
};
export const DOTS_PRESET_IDS = Object.keys(DOTS_PRESETS) as DotsPresetId[];

const ACCENTS = ['#2BD9FF', '#FF4FB8', '#7CFF6B', '#FFB020', '#9B7BFF', '#FF6A3D'];

export function defaultDotsLoadout(variant?: string): DotsLoadout {
  const glyph = (DOTS_GLYPHS.includes(variant as DotsGlyph) ? variant : 'core') as DotsGlyph;
  return { glyph, accent: ACCENTS[DOTS_GLYPHS.indexOf(glyph) % ACCENTS.length] };
}

export function validateDotsLoadout(x: unknown): { ok: boolean; errors: string[] } {
  if (!isObj(x)) return { ok: false, errors: ['loadout must be an object {glyph, accent}'] };
  const errors: string[] = [];
  if (!DOTS_GLYPHS.includes(x.glyph as DotsGlyph)) errors.push(`glyph must be one of ${DOTS_GLYPHS.join('|')}`);
  if (typeof x.accent !== 'string' || !HEX.test(x.accent)) errors.push('accent must be #RRGGBB');
  const extra = Object.keys(x).filter((k) => k !== 'glyph' && k !== 'accent');
  if (extra.length) errors.push(`unknown field(s): ${extra.join(', ')}`);
  return { ok: errors.length === 0, errors };
}

export function toDotsLoadout(x: unknown): DotsLoadout {
  return validateDotsLoadout(x).ok ? { ...(x as DotsLoadout) } : defaultDotsLoadout(isObj(x) ? String(x.glyph) : undefined);
}

export function toDotsStrategy(x: unknown): DotsStrategy {
  const id = typeof x === 'string' ? x : isObj(x) ? x.preset : undefined;
  return { preset: (DOTS_PRESET_IDS.includes(id as DotsPresetId) ? id : 'cautious') as DotsPresetId };
}

const NAMES = ['Vertex', 'Lattice', 'Gridlock', 'Chain', 'Node', 'Circuit', 'Pixel', 'Vector', 'Sector', 'Matrix', 'Quadrant', 'Tessel'];

export function dotsHouse(_modeId: string, team: number, seed: number): Participant[] {
  const rng = mulberry32(((seed >>> 0) * 1597334677 + team * 271 + 53) >>> 0);
  const preset = DOTS_PRESET_IDS[Math.floor(rng() * DOTS_PRESET_IDS.length)];
  const nm = `${NAMES[Math.floor(rng() * NAMES.length)]} ${String(1 + Math.floor(rng() * 99)).padStart(2, '0')}`;
  return [{
    id: `house-db-${seed >>> 0}-${team}`, name: `House ${nm}`, ownerName: 'Arena House', team, kind: 'house',
    loadout: { glyph: DOTS_GLYPHS[Math.floor(rng() * DOTS_GLYPHS.length)], accent: ACCENTS[team % ACCENTS.length] } satisfies DotsLoadout,
    strategy: { preset } satisfies DotsStrategy,
  }];
}
