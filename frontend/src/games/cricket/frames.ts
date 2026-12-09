/** Cricket frame readers + interpolation (no three.js). Layout mirrors packages/sim cricket/types.ts. */
import { CRICKET_FRAME_STRIDE as S, CRICKET_GLOBAL_OFFSET as GO, CricketField as F, CricketGlobal as CG } from '@vortrix/sim';
import type { FrameLerp } from '../common/source';
import { accentOf } from './android';

export const crField = (f: number[], slot: number, k: F) => f[slot * S + k] ?? 0;
export const crGlobal = (f: number[], k: CG) => f[GO + k] ?? 0;

/** Everything is discrete except the ball clock, which interpolates while both frames belong to the same ball. */
export const cricketLerp: FrameLerp = (a, b, u, out) => {
  const src = u < 0.5 ? a : b;
  const n = src.length;
  out.length = n;
  for (let i = 0; i < n; i++) out[i] = src[i];
  const ca = a[GO + CG.BallClock], cb = b[GO + CG.BallClock];
  if (cb >= ca && a[GO + CG.Innings] === b[GO + CG.Innings] && a[GO + CG.Ball] === b[GO + CG.Ball]) out[GO + CG.BallClock] = ca + (cb - ca) * u;
};

const DEFAULT = ['#2478FF', '#FF632D'];
export function crAccent(loadout: unknown, slot: number) {
  const l = (loadout ?? {}) as { colorPrimary?: string; colorSecondary?: string };
  return accentOf(l.colorPrimary, l.colorSecondary, DEFAULT[slot % 2]);
}

export const DELIVERY_LABEL: Record<string, string> = { yorker: 'Yorker', bouncer: 'Bouncer', slower: 'Slower ball', good_length: 'Good length', wide_line: 'Wide line' };
export const SHOT_LABEL: Record<string, string> = { defend: 'Defend', single: 'Single', drive: 'Drive', loft: 'Loft', slog: 'Slog' };
export const WICKET_LABEL: Record<string, string> = { bowled: 'Bowled', caught: 'Caught', lbw: 'LBW', caught_behind: 'Caught behind', run_out: 'Run out', stumped: 'Stumped' };
