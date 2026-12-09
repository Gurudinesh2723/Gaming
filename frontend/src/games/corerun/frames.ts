/** Core Run frame readers, colours and timings (no three.js). Layout: packages/sim corerun/types.ts. */
import { CORERUN_ARENAS, CORERUN_COLORS, CORERUN_FRAME_STRIDE, CoreRunField, CoreRunGlobal, type CoreRunArena } from '@vortrix/sim';
import type { FrameLerp } from '../common/source';

export { CoreRunField as CRF, CoreRunGlobal as CRG, CoreRunPhase as CRP } from '@vortrix/sim';
export const CR_STRIDE = CORERUN_FRAME_STRIDE;
/** engine timings (match.ts): one hop, one push step, a portal or swap jump */
export const HOP_SEC = 0.22;
export const PUSH_SEC = 0.16;
export const JUMP_SEC = 0.7;

/** every field is discrete (tile ids, flags): pawn motion is animated from the move / pushed / portal / swap events */
export const coreRunLerp: FrameLerp = (a, b, u, out) => {
  const src = u < 0.999 ? a : b;
  const n = src.length;
  out.length = n;
  for (let i = 0; i < n; i++) out[i] = src[i];
};

export const crField = (f: number[], slot: number, k: CoreRunField) => f[slot * CR_STRIDE + k] ?? 0;
export const crHeader = (f: number[], n: number, k: CoreRunGlobal) => f[n * CR_STRIDE + k] ?? 0;
export const crReady = (f: number[], n: number) => f.length >= n * CR_STRIDE + 8;

export function arenaOf(venue: string | undefined, f?: number[], n?: number): CoreRunArena {
  if (CORERUN_ARENAS.includes(venue as CoreRunArena)) return venue as CoreRunArena;
  if (f && n && crReady(f, n)) return CORERUN_ARENAS[crHeader(f, n, CoreRunGlobal.Arena)] ?? 'temple';
  return 'temple';
}

export const ARENA_LOOK: Record<CoreRunArena, { name: string; acc: string; ink: string }> = {
  temple: { name: 'Sun Temple', acc: '#E9B949', ink: '#1d1408' },
  spiral: { name: 'Star Spiral', acc: '#8FB3FF', ink: '#0a0d26' },
  circuit: { name: 'Neon Circuit', acc: '#22D3EE', ink: '#02191c' },
  garden: { name: 'Jade Garden', acc: '#3CC391', ink: '#0b1a12' },
  hive: { name: 'Honey Hive', acc: '#F2B632', ink: '#2a1a04' },
};

const HEXC = /^#[0-9a-fA-F]{6}$/;
/** distinct pawn colours: loadout accent, later seats that clash fall back to the seat palette */
export function coreRunColors(parts: { loadout: unknown }[]): string[] {
  const out: string[] = [];
  const near = (a: string, b: string) => {
    const p = (h: string) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));
    const [x, y] = [p(a), p(b)];
    return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) < 60;
  };
  parts.forEach((p, i) => {
    const a = (p.loadout as { accent?: string } | null)?.accent;
    let c = typeof a === 'string' && HEXC.test(a) ? a.toUpperCase() : CORERUN_COLORS[i % CORERUN_COLORS.length];
    if (out.some((o) => near(o, c))) c = CORERUN_COLORS.find((k) => !out.some((o) => near(o, k))) ?? c;
    out.push(c);
  });
  return out;
}

export function emblemOf(loadout: unknown): 'bolt' | 'star' | 'crown' | 'leaf' {
  const e = (loadout as { emblem?: string } | null)?.emblem;
  return e === 'star' || e === 'crown' || e === 'leaf' ? e : 'bolt';
}

/** short display name: drops the "House " prefix of arena house bots */
export const shortName = (n: string) => n.replace(/\s*\(demo\)/gi, '').replace(/^House\s+/i, '').trim() || n;
export const initialOf = (n: string) => (shortName(n).match(/[A-Za-z0-9]/)?.[0] ?? '?').toUpperCase();
