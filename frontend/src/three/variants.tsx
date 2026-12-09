/**
 * Cosmetic design variants selected from the decal id (no sim type changes) — purely visual.
 * The variant picks the style of the secondary-colour contact inserts, and trimFinishOf the finish of the
 * secondary-colour trims (blade edges, armour blocks, collar, bezel).
 */
import type { TopConfig } from '@vortrix/sim';
import type { FinishId } from '@vortrix/sim';

export type InsertStyle = 'swept' | 'bar' | 'wedge' | 'stud' | 'hex';

export type DecorVariant = 'tri' | 'quad' | 'twin' | 'ring' | 'hex';

const BY_DECAL: Record<string, DecorVariant> = {
  bolt: 'tri', talon: 'tri', wave: 'tri', vortex: 'tri',
  flake: 'hex', lotus: 'hex', seraph: 'hex',
  crest: 'quad', shield: 'quad', chevron: 'quad', strike: 'quad',
  fang: 'twin', wing: 'twin', scythe: 'twin',
  eclipse: 'ring', orbit: 'ring', sun: 'ring',
};
const ORDER: DecorVariant[] = ['tri', 'quad', 'twin', 'ring', 'hex'];

export function variantOf(cfg: Pick<TopConfig, 'decal'>): DecorVariant {
  const v = BY_DECAL[cfg.decal];
  if (v) return v;
  let h = 7;
  for (const ch of cfg.decal || 'vx') h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return ORDER[h % ORDER.length];
}

const STYLE: Record<DecorVariant, InsertStyle> = { tri: 'swept', quad: 'bar', twin: 'wedge', ring: 'stud', hex: 'hex' };
export function insertStyleOf(cfg: Pick<TopConfig, 'decal'>): InsertStyle {
  return STYLE[variantOf(cfg)];
}

/** Finish of the secondary-colour trims: metal leaf for metal liveries, polished pads for soft finishes. */
export function trimFinishOf(cfg: Pick<TopConfig, 'finish' | 'colorSecondary'>): FinishId {
  // near-white trims read as grey mirror in metal; make them ceramic-white (glacier / ivory liveries)
  const c = parseInt(cfg.colorSecondary.replace('#', '').slice(0, 6), 16);
  const lum = (0.2126 * ((c >> 16) & 255) + 0.7152 * ((c >> 8) & 255) + 0.0722 * (c & 255)) / 255;
  if (lum > 0.86) return 'matte';
  return cfg.finish === 'carbon' || cfg.finish === 'matte' ? 'polished' : cfg.finish === 'brushed' ? 'anodized' : cfg.finish;
}
