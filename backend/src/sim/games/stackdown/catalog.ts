import { mulberry32 } from '../../rng';
import { HEX, isObj } from '../common';
import type { Participant } from '../types';
import type { CardBack, StackdownLoadout, StackdownPresetId, StackdownStrategy } from './types';

export const CARD_BACKS: CardBack[] = ['obsidian', 'circuit', 'chevron', 'halo'];

export const STACKDOWN_PRESETS: Record<StackdownPresetId, { label: string; description: string }> = {
  aggressor: { label: 'Aggressor', description: 'Dumps skips, reverses and draw cards early to keep opponents off balance.' },
  hoarder: { label: 'Hoarder', description: 'Sheds high numbers first and saves wild cards for the final cards.' },
  controller: { label: 'Colour Controller', description: 'Steers play toward the colour it holds most and keeps it there.' },
  defender: { label: 'Defender', description: 'Holds draw cards and skips to punish the next player when they run low.' },
  balanced: { label: 'Balanced', description: 'Mixes colour control with timely action cards; plays wilds late.' },
};
export const STACKDOWN_PRESET_IDS = Object.keys(STACKDOWN_PRESETS) as StackdownPresetId[];

const ACCENTS = ['#2478FF', '#FF632D', '#19C37D', '#E8B931', '#C8D0DC', '#7A3CFF'];

export function defaultStackdownLoadout(variant?: string): StackdownLoadout {
  const back = (CARD_BACKS.includes(variant as CardBack) ? variant : 'obsidian') as CardBack;
  return { cardBack: back, accent: ACCENTS[CARD_BACKS.indexOf(back) % ACCENTS.length] };
}

export function validateStackdownLoadout(x: unknown): { ok: boolean; errors: string[] } {
  if (!isObj(x)) return { ok: false, errors: ['loadout must be an object {cardBack, accent}'] };
  const errors: string[] = [];
  if (!CARD_BACKS.includes(x.cardBack as CardBack)) errors.push(`cardBack must be one of ${CARD_BACKS.join('|')}`);
  if (typeof x.accent !== 'string' || !HEX.test(x.accent)) errors.push('accent must be #RRGGBB');
  const extra = Object.keys(x).filter((k) => k !== 'cardBack' && k !== 'accent');
  if (extra.length) errors.push(`unknown field(s): ${extra.join(', ')}`);
  return { ok: errors.length === 0, errors };
}

export function toStackdownLoadout(x: unknown): StackdownLoadout {
  return validateStackdownLoadout(x).ok ? { ...(x as StackdownLoadout) } : defaultStackdownLoadout(isObj(x) ? String(x.cardBack) : undefined);
}

export function toStackdownStrategy(x: unknown): StackdownStrategy {
  const id = typeof x === 'string' ? x : isObj(x) ? x.preset : undefined;
  return { preset: (STACKDOWN_PRESET_IDS.includes(id as StackdownPresetId) ? id : 'balanced') as StackdownPresetId };
}

const NAMES = ['Shuffle', 'Deckhand', 'Trickster', 'Wildcard', 'Stacker', 'Flipper', 'Dealer', 'Joker', 'Pip', 'Cutter', 'Riffle', 'Ace'];

export function stackdownHouse(modeId: string, team: number, seed: number): Participant[] {
  const out: Participant[] = [];
  for (let k = 0; k < (modeId === '2v2' ? 2 : 1); k++) {
    const rng = mulberry32(((seed >>> 0) * 2246822519 + team * 131 + k * 977 + 11) >>> 0);
    const preset = STACKDOWN_PRESET_IDS[Math.floor(rng() * STACKDOWN_PRESET_IDS.length)];
    const nm = `${NAMES[Math.floor(rng() * NAMES.length)]} ${String(1 + Math.floor(rng() * 99)).padStart(2, '0')}`;
    out.push({
      id: `house-sd-${seed >>> 0}-${team}-${k}`, name: `House ${nm}`, ownerName: 'Arena House', team, kind: 'house',
      loadout: { cardBack: CARD_BACKS[Math.floor(rng() * CARD_BACKS.length)], accent: ACCENTS[(team + k) % ACCENTS.length] } satisfies StackdownLoadout,
      strategy: { preset } satisfies StackdownStrategy,
    });
  }
  return out;
}
