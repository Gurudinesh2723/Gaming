import { mulberry32 } from '../../rng';
import { HEX, isObj } from '../common';
import type { Participant } from '../types';
import type { QdDiscStyle, QuadDropLoadout, QuadDropPresetId, QuadDropStrategy } from './types';

export const QD_DISC_STYLES: QdDiscStyle[] = ['prism', 'core', 'ring', 'nova'];

export const QUADDROP_PRESETS: Record<QuadDropPresetId, { label: string; description: string }> = {
  center: { label: 'Centre Control', description: 'Builds through the middle columns, takes wins, blocks the next player and rarely pops.' },
  aggressor: { label: 'Threat Maker', description: 'Stacks open threes and hunts double threats; pops freely to open new lines.' },
  guardian: { label: 'Blocker', description: 'Reads every rival line first: closes threats early and pops to break opposing stacks.' },
  minimax: { label: 'Deep Search', description: 'Looks three to four moves ahead (alpha beta search over drops and pops).' },
};
export const QUADDROP_PRESET_IDS = Object.keys(QUADDROP_PRESETS) as QuadDropPresetId[];

export const QD_COLORS = ['#22D3EE', '#FF4FA3', '#FFC53D', '#7CFF6B', '#A78BFA', '#FF7A45'];

export function defaultQuadDropLoadout(variant?: string): QuadDropLoadout {
  const style = (QD_DISC_STYLES.includes(variant as QdDiscStyle) ? variant : 'prism') as QdDiscStyle;
  return { color: QD_COLORS[QD_DISC_STYLES.indexOf(style) % QD_COLORS.length], style };
}

export function validateQuadDropLoadout(x: unknown): { ok: boolean; errors: string[] } {
  if (!isObj(x)) return { ok: false, errors: ['loadout must be an object {color, style}'] };
  const errors: string[] = [];
  if (typeof x.color !== 'string' || !HEX.test(x.color)) errors.push('color must be #RRGGBB');
  if (!QD_DISC_STYLES.includes(x.style as QdDiscStyle)) errors.push(`style must be one of ${QD_DISC_STYLES.join('|')}`);
  const extra = Object.keys(x).filter((k) => k !== 'color' && k !== 'style');
  if (extra.length) errors.push(`unknown field(s): ${extra.join(', ')}`);
  return { ok: errors.length === 0, errors };
}

export function toQuadDropLoadout(x: unknown): QuadDropLoadout {
  return validateQuadDropLoadout(x).ok ? { ...(x as QuadDropLoadout) } : defaultQuadDropLoadout(isObj(x) ? String(x.style) : undefined);
}

export function toQuadDropStrategy(x: unknown): QuadDropStrategy {
  const id = typeof x === 'string' ? x : isObj(x) ? x.preset : undefined;
  return { preset: (QUADDROP_PRESET_IDS.includes(id as QuadDropPresetId) ? id : 'center') as QuadDropPresetId };
}

const NAMES = ['Prism', 'Shard', 'Quartz', 'Lumen', 'Facet', 'Drop', 'Spire', 'Glint', 'Beacon', 'Halo', 'Vertex', 'Crest'];

export function quadDropHouse(modeId: string, team: number, seed: number): Participant[] {
  const out: Participant[] = [];
  for (let k = 0; k < (modeId === '2v2' ? 2 : 1); k++) {
    const rng = mulberry32(((seed >>> 0) * 2654435761 + team * 313 + k * 1597 + 29) >>> 0);
    const preset = QUADDROP_PRESET_IDS[Math.floor(rng() * QUADDROP_PRESET_IDS.length)];
    const nm = `${NAMES[Math.floor(rng() * NAMES.length)]} ${String(1 + Math.floor(rng() * 99)).padStart(2, '0')}`;
    out.push({
      id: `house-qd-${seed >>> 0}-${team}-${k}`, name: `House ${nm}`, ownerName: 'Arena House', team, kind: 'house',
      loadout: { color: QD_COLORS[(team * 2 + k) % QD_COLORS.length], style: QD_DISC_STYLES[Math.floor(rng() * QD_DISC_STYLES.length)] } satisfies QuadDropLoadout,
      strategy: { preset } satisfies QuadDropStrategy,
    });
  }
  return out;
}
