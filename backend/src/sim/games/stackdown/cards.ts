/** STACKDOWN deck: 108 cards in canonical order (index = position in STACKDOWN_DECK). */
import type { Rng } from '../../rng';
import { SD_COLORS, type SdCard, type SdColor, type SdValue } from './types';

function build(): SdCard[] {
  const out: SdCard[] = [];
  const push = (id: string, color: SdColor | null, value: SdValue, points: number) => out.push({ id, index: out.length, color, value, points });
  for (const c of SD_COLORS) {
    push(`${c}-0`, c, '0', 0);
    for (let n = 1; n <= 9; n++) for (const k of ['a', 'b']) push(`${c}-${n}-${k}`, c, String(n) as SdValue, n);
    for (const v of ['skip', 'reverse', 'draw2'] as const) for (const k of ['a', 'b']) push(`${c}-${v}-${k}`, c, v, 20);
  }
  for (let i = 1; i <= 4; i++) push(`wild-${i}`, null, 'wild', 50);
  for (let i = 1; i <= 4; i++) push(`wild4-${i}`, null, 'wild4', 50);
  return out;
}

export const STACKDOWN_DECK: readonly SdCard[] = build();
const BY_ID = new Map(STACKDOWN_DECK.map((c) => [c.id, c]));
export const sdCard = (index: number): SdCard | undefined => STACKDOWN_DECK[index];
export const sdCardById = (id: string): SdCard | undefined => BY_ID.get(id);
export const isWild = (c: SdCard) => c.value === 'wild' || c.value === 'wild4';
export const isAction = (c: SdCard) => c.value === 'skip' || c.value === 'reverse' || c.value === 'draw2';

/** Short human label, e.g. "Volt Blue 7", "Gold Skip", "Wild Draw Four". */
export function sdLabel(c: SdCard): string {
  const names: Record<string, string> = { skip: 'Skip', reverse: 'Reverse', draw2: 'Draw Two', wild: 'Wild', wild4: 'Wild Draw Four' };
  const cn: Record<SdColor, string> = { blue: 'Volt Blue', orange: 'Molten Orange', green: 'Emerald', gold: 'Gold' };
  if (!c.color) return names[c.value];
  return `${cn[c.color]} ${names[c.value] ?? c.value}`;
}

/** Fisher–Yates with the seeded rng (deterministic). */
export function shuffle<T>(a: T[], rng: Rng): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}
