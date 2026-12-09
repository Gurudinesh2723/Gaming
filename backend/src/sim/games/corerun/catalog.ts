import { mulberry32 } from '../../rng';
import { HEX, isObj } from '../common';
import type { Participant } from '../types';
import type { CoreRunBoard } from './board';
import { CORERUN_ROUNDS, type CoreRunEmblem, type CoreRunLoadout, type CoreRunPresetId, type CoreRunStrategy } from './types';

export const CORERUN_EMBLEMS: CoreRunEmblem[] = ['bolt', 'star', 'crown', 'leaf'];

export const CORERUN_PRESETS: Record<CoreRunPresetId, { label: string; description: string }> = {
  racer: { label: 'Racer', description: 'Always takes the tile closest to the flag and ignores everyone else.' },
  hunter: { label: 'Hunter', description: 'Lands on rivals who are ahead to push them back, especially the leader.' },
  careful: { label: 'Careful', description: 'Steers around traps and stays out of reach of rivals who can still bump it.' },
  gambler: { label: 'Gambler', description: 'Loves boosts, portals and swaps and takes the long shot for a big jump.' },
};
export const CORERUN_PRESET_IDS = Object.keys(CORERUN_PRESETS) as CoreRunPresetId[];

/** Seat colours (also the default pawn colours); 8 clearly different hues. */
export const CORERUN_COLORS = ['#E5484D', '#3E7BFA', '#2FBF71', '#F5A524', '#A855F7', '#EC4899', '#14B8C4', '#94A3B8'];

export function defaultCoreRunLoadout(variant?: string): CoreRunLoadout {
  const emblem = (CORERUN_EMBLEMS.includes(variant as CoreRunEmblem) ? variant : 'bolt') as CoreRunEmblem;
  return { emblem, accent: CORERUN_COLORS[CORERUN_EMBLEMS.indexOf(emblem) % CORERUN_COLORS.length] };
}

export function validateCoreRunLoadout(x: unknown): { ok: boolean; errors: string[] } {
  if (!isObj(x)) return { ok: false, errors: ['loadout must be an object {emblem, accent}'] };
  const errors: string[] = [];
  if (!CORERUN_EMBLEMS.includes(x.emblem as CoreRunEmblem)) errors.push(`emblem must be one of ${CORERUN_EMBLEMS.join('|')}`);
  if (typeof x.accent !== 'string' || !HEX.test(x.accent)) errors.push('accent must be #RRGGBB');
  const extra = Object.keys(x).filter((k) => k !== 'emblem' && k !== 'accent');
  if (extra.length) errors.push(`unknown field(s): ${extra.join(', ')}`);
  return { ok: errors.length === 0, errors };
}

export function toCoreRunLoadout(x: unknown): CoreRunLoadout {
  return validateCoreRunLoadout(x).ok ? { ...(x as CoreRunLoadout) } : defaultCoreRunLoadout(isObj(x) ? String(x.emblem) : undefined);
}

export function toCoreRunStrategy(x: unknown): CoreRunStrategy {
  const id = typeof x === 'string' ? x : isObj(x) ? x.preset : undefined;
  return { preset: (CORERUN_PRESET_IDS.includes(id as CoreRunPresetId) ? id : 'racer') as CoreRunPresetId };
}

const NAMES = ['Dash', 'Comet', 'Sprint', 'Rocket', 'Arrow', 'Blitz', 'Flash', 'Volt', 'Rally', 'Pace', 'Streak', 'Nitro'];

export function coreRunHouse(_modeId: string, team: number, seed: number): Participant[] {
  const rng = mulberry32(((seed >>> 0) * 2654435761 + team * 389 + 71) >>> 0);
  const preset = CORERUN_PRESET_IDS[Math.floor(rng() * CORERUN_PRESET_IDS.length)];
  const nm = `${NAMES[Math.floor(rng() * NAMES.length)]} ${String(1 + Math.floor(rng() * 99)).padStart(2, '0')}`;
  return [{
    id: `house-cr-${seed >>> 0}-${team}`, name: `House ${nm}`, ownerName: 'Arena House', team, kind: 'house',
    loadout: { emblem: CORERUN_EMBLEMS[Math.floor(rng() * CORERUN_EMBLEMS.length)], accent: CORERUN_COLORS[team % CORERUN_COLORS.length] } satisfies CoreRunLoadout,
    strategy: { preset } satisfies CoreRunStrategy,
  }];
}

// ---------------------------------------------------------------- built in decision making
export interface CoreRunOptionView { to: number; path: number[] }
export interface CoreRunDecideCtx {
  board: CoreRunBoard; me: number; pos: number[]; round: number;
  /** slots that still get a turn after this one (bump threats) */
  pending: number[];
}

/** Where an agent really ends up after landing on `to` (portal jump, swap with the leader). */
export function coreRunLanding(c: CoreRunDecideCtx, to: number): number {
  const b = c.board, nd = b.nodes[to];
  if (nd.special === 'portal' && nd.pair !== undefined) return nd.pair;
  if (nd.special === 'swap') {
    const lead = leaderOther(c);
    if (lead >= 0 && b.dist[c.pos[lead]][b.core] < b.dist[to][b.core]) return c.pos[lead];
  }
  return to;
}
function leaderOther(c: CoreRunDecideCtx): number {
  let best = -1;
  c.pos.forEach((p, i) => { if (i !== c.me && (best < 0 || c.board.dist[p][c.board.core] < c.board.dist[c.pos[best]][c.board.core])) best = i; });
  return best;
}

export function coreRunScore(preset: CoreRunPresetId, c: CoreRunDecideCtx, to: number): number {
  const b = c.board;
  if (to === b.core) return 1e6;
  const nd = b.nodes[to], land = coreRunLanding(c, to), d = b.dist[land][b.core];
  let s = -d * 10;
  const lastRound = c.round >= CORERUN_ROUNDS;
  c.pos.forEach((p, i) => {
    if (i === c.me || p !== to || nd.type === 'house') return;
    const v = Math.max(0, 15 - b.dist[p][b.core]) * 4;
    s += preset === 'hunter' ? v * 2.2 : preset === 'careful' ? v * 0.6 : v;
  });
  if (nd.special === 'boost') s += preset === 'gambler' ? 34 : 20;
  if (nd.special === 'trap' && !lastRound) s -= preset === 'careful' ? 90 : preset === 'gambler' ? 25 : 45;
  if ((nd.special === 'portal' || nd.special === 'swap') && preset === 'gambler') s += 8;
  const risk = preset === 'careful' ? 9 : preset === 'racer' ? 1 : preset === 'gambler' ? 1.5 : 3;
  for (const q of c.pending) { const dd = b.dist[c.pos[q]][land]; if (dd >= 2 && dd <= 12) s -= risk * (6 - Math.abs(7 - dd)) / 3; }
  return s;
}

export function coreRunDecide(preset: CoreRunPresetId, c: CoreRunDecideCtx, options: CoreRunOptionView[], rng: () => number): number {
  let best = options[0].to, bs = -Infinity;
  for (const o of options) {
    const s = coreRunScore(preset, c, o.to) + rng() * 3;
    if (s > bs) { bs = s; best = o.to; }
  }
  return best;
}
