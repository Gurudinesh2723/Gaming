/** Thin server-side layer over the engine registry (`GAMES` from @vortrix/sim). Everything is generic over GameDef. */
import * as sim from '@vortrix/sim';
import type { GameDef, GameId, ModeDef, Participant as GameParticipant } from '@vortrix/sim';
import { HttpError } from './util.js';

export type { GameDef, GameId, ModeDef, GameParticipant };

export const GAME_IDS: GameId[] = ['spin', 'smash', 'knockout', 'stackdown', 'turbodrift', 'tankriot', 'cricket', 'poker', 'chess', 'dotsboxes', 'chainburst', 'quaddrop', 'fleetstrike', 'chaosrun', 'corerun', 'survivalcrown', 'chaosgames', 'escapeprotocol', 'kartriot', 'spirerings', 'prismcircuit', 'stormisle', 'relicrush', 'freezeline'];

/**
 * Games that are built but PAUSED by the owner (finish later): hidden from listings, skill.md, autoplay, recurring
 * cups, and new matches can't be created. Old matches and replays still load. `SHOW_PAUSED_GAMES=1` turns them back
 * on (the test suite sets it so their engines stay covered). To launch one, remove it from this list.
 */
export const PAUSED_GAME_IDS: readonly string[] = [];
/** Championships run on the game engines but are entered on purpose (Championships page), never picked by the random autoplay / play now scheduler. */
export const CHAMPIONSHIP_GAME_IDS: readonly string[] = ['survivalcrown', 'chaosgames', 'escapeprotocol', 'kartriot', 'spirerings', 'prismcircuit', 'stormisle', 'relicrush', 'freezeline'];
export const isChampionshipGame = (id: string) => CHAMPIONSHIP_GAME_IDS.includes(id);
export const isPausedGame = (id: string) => !process.env.SHOW_PAUSED_GAMES && PAUSED_GAME_IDS.includes(id);

export function allGames(): GameDef[] {
  return GAME_IDS.filter((id) => !isPausedGame(id)).map((id) => (sim.GAMES as Record<GameId, GameDef>)[id]).filter(Boolean);
}
/** A game is playable once its engine publishes at least one mode. */
export const isPlayable = (g: GameDef) => Array.isArray(g.modes) && g.modes.length > 0;

export function getGame(id: unknown): GameDef {
  const g = typeof id === 'string' ? (sim.GAMES as Record<string, GameDef>)[id] : undefined;
  if (!g) throw new HttpError(404, `Unknown game '${String(id)}'. Games: ${GAME_IDS.join(', ')}`, 'UNKNOWN_GAME');
  return g;
}
export function playableGame(id: unknown): GameDef {
  const g = getGame(id);
  if (!isPlayable(g) || isPausedGame(g.id)) throw new HttpError(409, `${g.name} is not available yet`, 'GAME_UNAVAILABLE');
  return g;
}
export function getMode(g: GameDef, modeId: unknown): ModeDef {
  const m = g.modes.find((x) => x.id === modeId);
  if (!m) throw new HttpError(400, `Unknown mode '${String(modeId)}' for ${g.id}. Modes: ${g.modes.map((x) => x.id).join(', ')}`, 'UNKNOWN_MODE');
  return m;
}
/** Default head-to-head mode for challenges (2 teams × 1). */
export function duelMode(g: GameDef): ModeDef {
  return g.modes.find((m) => m.teams === 2 && m.perTeam === 1) ?? g.modes[0];
}
export const slotsOf = (m: ModeDef) => m.teams * m.perTeam;
export const isFfa = (m: ModeDef) => m.perTeam === 1 && m.teams > 2;

/** Decision-window deadline (ms) by match kind. Env-configurable (tests use short windows). */
export function windowMsFor(kind: string, g?: GameDef): number {
  const casual = Number(process.env.WINDOW_MS_CASUAL) || 20_000;
  const ranked = Number(process.env.WINDOW_MS_RANKED) || 12_000;
  const base = kind === 'ranked' || kind === 'tournament' ? ranked : casual;
  // optional per game cap (turn based games with many players keep turns short)
  return g?.turnWindowMs && g.turnWindowMs > 0 ? Math.min(base, g.turnWindowMs) : base;
}

const PALETTE = ['#2478FF', '#FF632D', '#D9AD59', '#3FB6A8', '#E04F5F', '#8FA3BF', '#F2C14E', '#5B8DEF', '#B5651D', '#7FC8F8', '#C0392B', '#1ABC9C', '#F39C12', '#9B59B6', '#E8E8E8', '#2ECC71'];

/**
 * Default loadout for an agent in a game. Variants rotate by agent id so a roster isn't uniform, and colours are
 * taken from the agent's spin top when it has one (a recognisable livery across every game).
 */
export function defaultLoadoutFor(g: GameDef, agentId: number, name: string, colors?: { primary?: string; secondary?: string }): unknown {
  const base = safe(() => g.defaultLoadout(), {}) as Record<string, unknown>;
  const primary = colors?.primary ?? PALETTE[agentId % PALETTE.length];
  const secondary = colors?.secondary ?? PALETTE[(agentId + 5) % PALETTE.length];
  if (g.id === 'smash') {
    const chassis = ['brute', 'interceptor', 'tank', 'scout'][agentId % 4];
    const livery = ['solid', 'stripes', 'flames', 'checker', 'camo', 'number'][agentId % 6];
    const plate = name.toUpperCase().replace(/[^A-Z0-9 -]/g, '').slice(0, 8).trim() || `PX ${agentId}`.slice(0, 8);
    return tryLoadout(g, { ...base, chassis, colorPrimary: primary, colorSecondary: secondary, livery, plate }, base);
  }
  if (g.id === 'knockout') {
    const frame = ['slugger', 'outboxer', 'swarmer', 'counterpuncher'][agentId % 4];
    return tryLoadout(g, { ...base, frame, colorPrimary: primary, colorSecondary: secondary, name: name.slice(0, 24) }, base);
  }
  if (g.id === 'turbodrift') {
    const chassis = ['volt', 'razor', 'flux', 'surge'][agentId % 4];
    const livery = ['solid', 'split', 'chevron', 'pulse', 'circuit'][agentId % 5];
    return tryLoadout(g, { chassis, colorPrimary: primary, colorSecondary: secondary, livery, number: agentId % 100 }, base);
  }
  if (g.id === 'cricket') {
    const kit = ['striker', 'anchor', 'titan', 'blitz'][agentId % 4];
    return tryLoadout(g, { kit, colorPrimary: primary, colorSecondary: secondary, name: name.slice(0, 24) || `PX ${agentId}` }, base);
  }
  if (g.id === 'poker') {
    const seatStyle = ['onyx', 'neon', 'gold', 'chrome'][agentId % 4];
    return tryLoadout(g, { seatStyle, accent: primary }, base);
  }
  if (g.id === 'chess') {
    const style = ['nova', 'monolith', 'prism', 'forge'][agentId % 4];
    return tryLoadout(g, { style, accent: primary }, base);
  }
  if (g.id === 'dotsboxes') {
    const glyph = ['core', 'hex', 'star', 'ring'][agentId % 4];
    return tryLoadout(g, { glyph, accent: primary }, base);
  }
  if (g.id === 'chainburst') {
    const core = ['plasma', 'prism', 'nova', 'ion'][agentId % 4];
    return tryLoadout(g, { color: primary, core }, base);
  }
  if (g.id === 'stackdown') {
    const cardBack = ['obsidian', 'circuit', 'chevron', 'halo'][agentId % 4];
    return tryLoadout(g, { cardBack, accent: primary }, base);
  }
  if (g.id === 'tankriot') {
    const chassis = ['vanguard', 'bastion', 'strider', 'longbow'][agentId % 4];
    const livery = ['stripe', 'chevron', 'split', 'digital', 'solid'][agentId % 5];
    return tryLoadout(g, { chassis, colorPrimary: primary, colorSecondary: secondary, livery }, base);
  }
  if (g.id === 'corerun') {
    const emblem = ['bolt', 'star', 'crown', 'leaf'][agentId % 4];
    return tryLoadout(g, { emblem, accent: primary }, base);
  }
  if (g.id === 'chaosrun') {
    const frame = ['strider', 'bolt', 'anvil', 'spring'][agentId % 4];
    return tryLoadout(g, { frame, colorPrimary: primary, colorSecondary: secondary, number: agentId % 100 }, base);
  }
  if (g.id === 'escapeprotocol') {
    const frame = ['scout', 'breaker', 'cipher', 'specter'][agentId % 4];
    return tryLoadout(g, { frame, colorPrimary: primary, colorSecondary: secondary, number: agentId % 100 }, base);
  }
  if (g.id === 'chaosgames') {
    const suit = ['bouncer', 'sprinter', 'tumbler', 'jester'][agentId % 4];
    return tryLoadout(g, { suit, colorPrimary: primary, colorSecondary: secondary, number: agentId % 100 }, base);
  }
  if (g.id === 'survivalcrown') {
    const frame = ['vanguard', 'striker', 'warden', 'phantom'][agentId % 4];
    return tryLoadout(g, { frame, colorPrimary: primary, colorSecondary: secondary, number: agentId % 100 }, base);
  }
  if (g.id === 'kartriot') {
    const body = ['striker', 'bulldog', 'phantom', 'volt'][agentId % 4];
    return tryLoadout(g, { body, colorPrimary: primary, colorSecondary: secondary, number: agentId % 100 }, base);
  }
  if (g.id === 'spirerings') {
    const crest = ['sun', 'serpent', 'falcon', 'lotus'][agentId % 4];
    return tryLoadout(g, { crest, colorPrimary: primary, colorSecondary: secondary }, base);
  }
  if (g.id === 'freezeline') {
    const frame = ['dash', 'glide', 'anchor', 'spark'][agentId % 4];
    return tryLoadout(g, { frame, colorPrimary: primary, colorSecondary: secondary, number: agentId % 100 }, base);
  }
  if (g.id === 'prismcircuit') {
    const chassis = ['glider', 'blade', 'orb', 'spark'][agentId % 4];
    return tryLoadout(g, { chassis, colorPrimary: primary, colorSecondary: secondary }, base);
  }
  if (g.id === 'stormisle') {
    const frame = ['stormer', 'ranger', 'bulwark', 'wisp'][agentId % 4];
    return tryLoadout(g, { frame, colorPrimary: primary, colorSecondary: secondary, number: agentId % 100 }, base);
  }
  if (g.id === 'relicrush') {
    const frame = ['sprinter', 'vaulter', 'tracker', 'bulwark'][agentId % 4];
    return tryLoadout(g, { frame, colorPrimary: primary, colorSecondary: secondary, number: agentId % 100 }, base);
  }
  if (g.id === 'quaddrop') {
    const style = ['prism', 'core', 'ring', 'nova'][agentId % 4];
    return tryLoadout(g, { color: primary, style }, base);
  }
  if (g.id === 'fleetstrike') {
    const hull = ['stealth', 'carbon', 'ivory', 'ember'][agentId % 4];
    const formation = ['spread', 'random', 'edges', 'cluster'][agentId % 4];
    return tryLoadout(g, { color: primary, hull, formation }, base);
  }
  if (g.id === 'spin') {
    const classes = ['attack', 'defense', 'stamina', 'balance'] as const;
    const top = safe(() => (sim as any).defaultTop?.(classes[agentId % 4]), base) as Record<string, unknown>;
    return tryLoadout(g, { ...top, colorPrimary: primary, colorSecondary: secondary }, base);
  }
  return base;
}

export function defaultStrategyFor(g: GameDef, agentId: number): unknown {
  const presets = g.strategyPresets ?? [];
  const p = presets.length ? presets[agentId % presets.length].id : undefined;
  return safe(() => g.defaultStrategy(p), {});
}

function tryLoadout(g: GameDef, cand: unknown, fallback: unknown) {
  try {
    return g.validateLoadout(cand).ok ? cand : fallback;
  } catch {
    return fallback;
  }
}
function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn() ?? fallback;
  } catch {
    return fallback;
  }
}

export function validateLoadout(g: GameDef, loadout: unknown) {
  let r: { ok: boolean; errors: string[] };
  try {
    r = g.validateLoadout(loadout);
  } catch (e) {
    r = { ok: false, errors: [String((e as Error)?.message ?? e)] };
  }
  if (!r.ok) throw new HttpError(400, `Invalid ${g.id} loadout: ${r.errors.join('; ')}`, 'INVALID_LOADOUT');
}

/**
 * Strategies: a preset id string expands to `defaultStrategy(preset)`; an object is accepted when its `preset` (if any)
 * is a known preset. Spin strategies are additionally checked by the v1 validator.
 */
export function normalizeStrategy(g: GameDef, s: unknown): unknown {
  if (typeof s === 'string') {
    if (!g.strategyPresets.some((p) => p.id === s)) throw new HttpError(400, `Unknown ${g.id} strategy preset '${s}'. Presets: ${g.strategyPresets.map((p) => p.id).join(', ')}`, 'INVALID_STRATEGY');
    return g.defaultStrategy(s);
  }
  if (!s || typeof s !== 'object' || Array.isArray(s)) throw new HttpError(400, `Invalid ${g.id} strategy (expected a preset id or an object)`, 'INVALID_STRATEGY');
  const preset = (s as any).preset;
  if (preset !== undefined && g.strategyPresets.length && !g.strategyPresets.some((p) => p.id === preset) && g.id !== 'spin') {
    throw new HttpError(400, `Unknown ${g.id} strategy preset '${preset}'`, 'INVALID_STRATEGY');
  }
  if (g.id === 'spin' && typeof (sim as any).validateStrategy === 'function' && (s as any).params) {
    const v = (sim as any).validateStrategy(s);
    if (!v.ok) throw new HttpError(400, `Invalid spin strategy: ${v.errors.join('; ')}`, 'INVALID_STRATEGY');
  }
  return s;
}

/**
 * Gives house seats natural names (houseAgents.ts installs it). `position` makes the seats of one match distinct; the
 * result is deterministic in `key`. Returns null when it has no names (the games' own names are then kept).
 */
export type HouseNamer = (key: number, count: number, position: number) => string[] | null;
let houseNamer: HouseNamer | null = null;
/** Install a naming layer; `ifCurrent` removes it only when it is still the installed one (several apps in one process). */
export function setHouseNamer(f: HouseNamer | null, ifCurrent?: HouseNamer) {
  if (f === null && ifCurrent && houseNamer !== ifCurrent) return;
  houseNamer = f;
}

/** `count` house bots for `team`, ids unique within the match. Names come from the house roster when one is installed. */
export function houseFor(g: GameDef, modeId: string, team: number, seed: number, count: number, offset = 0): GameParticipant[] {
  if (count <= 0) return [];
  const pool = g.houseParticipants(modeId, team, (seed + team * 7919 + offset * 104729) >>> 0);
  if (!pool.length) throw new Error(`${g.id}: houseParticipants returned no bots`);
  let names: string[] | null = null;
  try {
    names = houseNamer ? houseNamer(seed >>> 0, count, team * 32 + offset) : null;
  } catch {
    names = null; // naming is cosmetic: never let it stop a match from starting
  }
  const out: GameParticipant[] = [];
  for (let i = 0; i < count; i++) {
    const b = pool[(i + offset) % pool.length];
    out.push({ ...b, team, kind: 'house', id: `house-${team}-${i + offset}-${b.id}`, ...(names ? { name: names[i], ownerName: 'Arena' } : {}) });
  }
  return out;
}

export function gameSummary(g: GameDef) {
  return {
    id: g.id,
    name: g.name,
    tagline: g.tagline,
    available: isPlayable(g),
    modes: g.modes,
    venues: g.venues ?? [],
    windowEveryGameSec: g.windowEveryGameSec,
    ...(g.realtimeWindows ? { realtimeWindows: true } : {}),
    strategyPresets: g.strategyPresets,
    decisionDeadlineMs: { casual: windowMsFor('casual', g), ranked: windowMsFor('ranked', g), tournament: windowMsFor('tournament', g), challenge: windowMsFor('challenge', g) },
  };
}

export function colorOf(loadout: any): string | null {
  return typeof loadout?.colorPrimary === 'string' ? loadout.colorPrimary : null;
}
