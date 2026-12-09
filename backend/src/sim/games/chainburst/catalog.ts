import { mulberry32 } from '../../rng';
import { HEX, isObj } from '../common';
import type { Participant } from '../types';
import { CB_PRESET_IDS } from './strategy';
import { CB_CORES, CB_PALETTE, type CbCore, type ChainburstLoadout, type ChainburstPresetId, type ChainburstStrategy } from './types';

export function defaultChainburstLoadout(variant?: string): ChainburstLoadout {
  const core = (CB_CORES.includes(variant as CbCore) ? variant : 'plasma') as CbCore;
  return { color: CB_PALETTE[CB_CORES.indexOf(core) % CB_PALETTE.length], core };
}

export function validateChainburstLoadout(x: unknown): { ok: boolean; errors: string[] } {
  if (!isObj(x)) return { ok: false, errors: ['loadout must be an object {color, core}'] };
  const errors: string[] = [];
  if (typeof x.color !== 'string' || !HEX.test(x.color)) errors.push('color must be #RRGGBB');
  if (!CB_CORES.includes(x.core as CbCore)) errors.push(`core must be one of ${CB_CORES.join('|')}`);
  const extra = Object.keys(x).filter((k) => k !== 'color' && k !== 'core');
  if (extra.length) errors.push(`unknown field(s): ${extra.join(', ')}`);
  return { ok: errors.length === 0, errors };
}

export function toChainburstLoadout(x: unknown): ChainburstLoadout {
  if (validateChainburstLoadout(x).ok) return { ...(x as ChainburstLoadout) };
  const d = defaultChainburstLoadout(isObj(x) ? String(x.core) : undefined);
  if (isObj(x) && typeof x.color === 'string' && HEX.test(x.color)) d.color = x.color;
  return d;
}

export function toChainburstStrategy(x: unknown): ChainburstStrategy {
  const id = typeof x === 'string' ? x : isObj(x) ? x.preset : undefined;
  return { preset: (CB_PRESET_IDS.includes(id as ChainburstPresetId) ? id : 'balanced') as ChainburstPresetId };
}

/* ---------------------------------------------------------------- distinct colours per match */
const rgb = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const lab = (h: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92));
  const x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047, y = r * 0.2126 + g * 0.7152 + b * 0.0722, z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
};
/** perceptual colour distance (CIE76 delta E in Lab; ~2 just noticeable, palette pairs >= 33) */
export function colorDistance(a: string, b: string): number {
  const p = lab(a), q = lab(b);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}
const luma = (h: string) => { const [r, g, b] = rgb(h); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; };
const MIN_DIST = 32;

/**
 * Resolves each participant's preferred colour into a set of distinct, readable colours (deterministic, slot order).
 * A preferred colour is kept when it is bright enough for the dark board and far from every colour already taken;
 * otherwise the closest free palette colour that is far from all taken colours is used.
 */
export function resolveColors(preferred: string[]): string[] {
  const out: string[] = [];
  for (const want of preferred) {
    const okHex = typeof want === 'string' && HEX.test(want);
    const far = (c: string) => out.every((o) => colorDistance(o, c) >= MIN_DIST);
    if (okHex && luma(want) >= 0.22 && far(want)) { out.push(want.toUpperCase()); continue; }
    const free = CB_PALETTE.filter((c) => !out.includes(c));
    const good = free.filter(far);
    const pool = good.length ? good : free.length ? free : CB_PALETTE;
    const ref = okHex ? want : CB_PALETTE[out.length % CB_PALETTE.length];
    let best = pool[0], bd = Infinity;
    if (!good.length) {
      // nothing is far enough: take the free colour that maximises the minimum distance to the taken ones
      let bm = -1;
      for (const c of pool) { const m = Math.min(...out.map((o) => colorDistance(o, c))); if (m > bm) { bm = m; best = c; } }
    } else for (const c of pool) { const d = colorDistance(ref, c); if (d < bd) { bd = d; best = c; } }
    out.push(best);
  }
  return out;
}

/* ---------------------------------------------------------------- house bots */
const NAMES = ['Fuse', 'Spark', 'Ion', 'Pulse', 'Flux', 'Nova', 'Arc', 'Quark', 'Volt', 'Ember', 'Photon', 'Surge'];

export function chainburstHouse(_modeId: string, team: number, seed: number): Participant[] {
  const rng = mulberry32(((seed >>> 0) * 2246822519 + team * 131 + 29) >>> 0);
  const preset = CB_PRESET_IDS[Math.floor(rng() * CB_PRESET_IDS.length)];
  const nm = `${NAMES[Math.floor(rng() * NAMES.length)]} ${String(1 + Math.floor(rng() * 99)).padStart(2, '0')}`;
  return [{
    id: `house-cb-${seed >>> 0}-${team}`, name: `House ${nm}`, ownerName: 'Arena House', team, kind: 'house',
    loadout: { color: CB_PALETTE[team % CB_PALETTE.length], core: CB_CORES[Math.floor(rng() * CB_CORES.length)] } satisfies ChainburstLoadout,
    strategy: { preset } satisfies ChainburstStrategy,
  }];
}
