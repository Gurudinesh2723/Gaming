import { mulberry32 } from '../../rng';
import { HEX, isObj } from '../common';
import type { ModeDef, Participant } from '../types';
import type { SpireCard, SpireCrest, SpireKind, SpireLoadout, SpirePresetId, SpireStrategy } from './types';

export const SPIRE_MODES: ModeDef[] = [
  { id: '1v1', label: 'Duel 1v1', teams: 2, perTeam: 1, ranked: true },
  { id: 'ffa6', label: 'Spire Race 6', teams: 6, perTeam: 1, ranked: true },
  { id: 'cup12', label: 'Spire Cup 12', teams: 12, perTeam: 1, ranked: true },
  { id: 'cup36', label: 'Spire Championship 36', teams: 36, perTeam: 1, ranked: true },
];

/** Per spire rules. */
export interface SpireKindDef {
  rings: number; roundCap: number;
  /** ladder feet per ring below the top (index = ring) */
  feet: number[];
  /** specials on the odd base tiles next to the feet (exactly 3) */
  baseSpecials: number[];
  /** specials on the middle rings and on the top ring */
  midSpecials: number[]; topSpecials: number[];
  deck: Record<SpireCard, number>;
  autorotate: boolean; wind: boolean;
}
// tile codes: 3 skull, 4 snake, 5 pit, 6 relic, 7 ice, 8 lava (see SpireTile)
export const SPIRE_KIND_DEFS: Record<SpireKind, SpireKindDef> = {
  jungle: {
    rings: 4, roundCap: 16, feet: [3, 3, 2],
    baseSpecials: [6, 4, 5], midSpecials: [3, 4, 5, 6, 6], topSpecials: [3, 4, 6],
    deck: { rope: 40, shield: 35, key: 25 }, autorotate: false, wind: false,
  },
  frozen: {
    rings: 5, roundCap: 18, feet: [3, 3, 3, 2],
    baseSpecials: [7, 6, 4], midSpecials: [3, 4, 6, 7, 7], topSpecials: [3, 4, 6, 7],
    deck: { rope: 40, shield: 35, key: 25 }, autorotate: true, wind: false,
  },
  volcanic: {
    rings: 6, roundCap: 20, feet: [3, 3, 3, 2, 2],
    baseSpecials: [8, 6, 5], midSpecials: [3, 4, 6, 8, 8], topSpecials: [3, 4, 6, 8],
    deck: { rope: 30, shield: 40, key: 30 }, autorotate: false, wind: true,
  },
};

/** A stage of a mode: spire kind (null = seeded among the three), boards × size, qualifiers per board. */
export interface SpireStagePlan { kind: SpireKind | null; boards: number; size: number; qualifiers: number; title: string }
export const SPIRE_PLANS: Record<string, SpireStagePlan[]> = {
  '1v1': [{ kind: null, boards: 1, size: 2, qualifiers: 1, title: 'Duel' }],
  ffa6: [{ kind: null, boards: 1, size: 6, qualifiers: 3, title: 'Spire Race' }],
  cup12: [
    { kind: 'frozen', boards: 2, size: 6, qualifiers: 3, title: 'Semi finals' },
    { kind: 'volcanic', boards: 1, size: 6, qualifiers: 3, title: 'Grand Final' },
  ],
  cup36: [
    { kind: 'jungle', boards: 6, size: 6, qualifiers: 2, title: 'Heats' },
    { kind: 'frozen', boards: 2, size: 6, qualifiers: 3, title: 'Semi finals' },
    { kind: 'volcanic', boards: 1, size: 6, qualifiers: 3, title: 'Grand Final' },
  ],
};

export const SPIRE_PRESETS: Record<SpirePresetId, { label: string; description: string }> = {
  climber: { label: 'Climber', description: 'Maximises its own climb: lands on ladders, turns rings to line them up and ropes up at once.' },
  saboteur: { label: 'Saboteur', description: 'Turns the leader’s ladders away, shoves rivals and uses Keys to hold its own rings in place.' },
  collector: { label: 'Collector', description: 'Hunts relics first, keeps a full hand and saves Ropes for the upper rings.' },
  steady: { label: 'Steady', description: 'Avoids skulls, snakes, pits and holes and keeps a Shield ready before taking risks.' },
};
export const SPIRE_PRESET_IDS = Object.keys(SPIRE_PRESETS) as SpirePresetId[];

export const SPIRE_CRESTS: SpireCrest[] = ['sun', 'serpent', 'falcon', 'lotus'];
/** Seat colours: 12 clearly different hues (seats repeat them in the 36 agent championship, one per heat board). */
export const SPIRE_COLORS = ['#E8B04A', '#3FD0B4', '#E5484D', '#3E7BFA', '#A855F7', '#F97316', '#22C55E', '#EC4899', '#14B8C4', '#FACC15', '#94A3B8', '#8B5CF6'];

export function defaultSpireLoadout(variant?: string): SpireLoadout {
  const crest = (SPIRE_CRESTS.includes(variant as SpireCrest) ? variant : 'sun') as SpireCrest;
  const i = SPIRE_CRESTS.indexOf(crest);
  return { crest, colorPrimary: SPIRE_COLORS[i], colorSecondary: SPIRE_COLORS[(i + 6) % SPIRE_COLORS.length] };
}

export function validateSpireLoadout(x: unknown): { ok: boolean; errors: string[] } {
  if (!isObj(x)) return { ok: false, errors: ['loadout must be an object {crest, colorPrimary, colorSecondary}'] };
  const errors: string[] = [];
  if (!SPIRE_CRESTS.includes(x.crest as SpireCrest)) errors.push(`crest must be one of ${SPIRE_CRESTS.join('|')}`);
  if (typeof x.colorPrimary !== 'string' || !HEX.test(x.colorPrimary)) errors.push('colorPrimary must be #RRGGBB');
  if (typeof x.colorSecondary !== 'string' || !HEX.test(x.colorSecondary)) errors.push('colorSecondary must be #RRGGBB');
  const extra = Object.keys(x).filter((k) => k !== 'crest' && k !== 'colorPrimary' && k !== 'colorSecondary');
  if (extra.length) errors.push(`unknown field(s): ${extra.join(', ')}`);
  return { ok: errors.length === 0, errors };
}

export function toSpireLoadout(x: unknown): SpireLoadout {
  return validateSpireLoadout(x).ok ? { ...(x as SpireLoadout) } : defaultSpireLoadout(isObj(x) ? String(x.crest) : undefined);
}

export function toSpireStrategy(x: unknown): SpireStrategy {
  const id = typeof x === 'string' ? x : isObj(x) ? x.preset : undefined;
  return { preset: (SPIRE_PRESET_IDS.includes(id as SpirePresetId) ? id : 'climber') as SpirePresetId };
}

const NAMES = ['Glyph', 'Cairn', 'Obelisk', 'Lintel', 'Spindle', 'Zenith', 'Corbel', 'Plinth', 'Vault', 'Aspect', 'Keystone', 'Halo', 'Rune', 'Pillar', 'Tor', 'Crest'];

export function spireHouse(_modeId: string, team: number, seed: number): Participant[] {
  const rng = mulberry32(((seed >>> 0) * 2654435761 + team * 389 + 97) >>> 0);
  const preset = SPIRE_PRESET_IDS[Math.floor(rng() * SPIRE_PRESET_IDS.length)];
  const nm = `${NAMES[Math.floor(rng() * NAMES.length)]} ${String(1 + Math.floor(rng() * 99)).padStart(2, '0')}`;
  const c = team % SPIRE_COLORS.length;
  return [{
    id: `house-sr-${seed >>> 0}-${team}`, name: `House ${nm}`, ownerName: 'Arena House', team, kind: 'house',
    loadout: { crest: SPIRE_CRESTS[Math.floor(rng() * SPIRE_CRESTS.length)], colorPrimary: SPIRE_COLORS[c], colorSecondary: SPIRE_COLORS[(c + 5) % SPIRE_COLORS.length] } satisfies SpireLoadout,
    strategy: { preset } satisfies SpireStrategy,
  }];
}
