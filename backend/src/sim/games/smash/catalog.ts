/** PROXPLAY SMASH catalog: chassis classes, venues (physics + features), strategy presets, validation, house bots. */
import { mulberry32 } from '../../rng';
import { HEX, isObj } from '../common';
import type { ModeDef, Participant } from '../types';
import { SMASH_ARENA_RADIUS } from './types';
import type { CarConfig, ChassisId, Livery, SmashObstacle, SmashPresetId, SmashStrategy, SmashTargeting, SmashVenueId } from './types';

export interface ChassisStats {
  mass: number;       // kg
  length: number; width: number; // m
  accel: number;      // m/s² engine
  vmax: number;       // m/s top speed (no boost)
  turn: number;       // rad/s max yaw rate
  grip: number;       // tyre grip multiplier
  armor: number;      // damage divisor
  ram: number;        // damage multiplier when hitting with the front bumper
  boostRegen: number; // tank/s
  boostPower: number; // accel multiplier while boosting
}

export const CHASSIS: Record<ChassisId, { label: string; description: string; stats: ChassisStats }> = {
  brute: { label: 'Brute', description: 'Heavy muscle wagon with a reinforced ram bumper. Hits hard, turns wide.', stats: { mass: 1700, length: 4.8, width: 2.2, accel: 17, vmax: 22, turn: 2.4, grip: 1.0, armor: 1.1, ram: 1.3, boostRegen: 0.13, boostPower: 2.3 } },
  interceptor: { label: 'Interceptor', description: 'Balanced pursuit coupe: quick, grippy, decent armour.', stats: { mass: 1300, length: 4.5, width: 2.0, accel: 20, vmax: 26, turn: 2.9, grip: 1.08, armor: 0.95, ram: 1.05, boostRegen: 0.14, boostPower: 2.3 } },
  tank: { label: 'Tank', description: 'Armoured hauler. Shrugs off hits and bulldozes lighter cars, but slow and thirsty on boost.', stats: { mass: 2300, length: 5.3, width: 2.4, accel: 14, vmax: 19, turn: 2.0, grip: 0.98, armor: 1.3, ram: 1.1, boostRegen: 0.1, boostPower: 2.5 } },
  scout: { label: 'Scout', description: 'Featherweight buggy: fastest, nimblest, best boost regen, and fragile.', stats: { mass: 1000, length: 4.0, width: 1.85, accel: 21, vmax: 25, turn: 3.3, grip: 1.1, armor: 0.92, ram: 1.05, boostRegen: 0.18, boostPower: 2.2 } },
};
export const CHASSIS_IDS = Object.keys(CHASSIS) as ChassisId[];

export interface SurfacePhys { grip: number; traction: number; drag: number; roll: number; speedCap: number }
export interface VenuePatch { x: number; z: number; r: number; kind: 'deep-mud' | 'soft-sand' | 'black-ice'; mod: Partial<SurfacePhys> }
/** boostMul scales boost power; dmgMul scales all collision damage (slow venues hit harder per km/h so fights still end). */
export interface VenuePhys extends SurfacePhys { boostMul: number; dmgMul: number }

export const VENUES: Record<SmashVenueId, { label: string; description: string; phys: VenuePhys }> = {
  asphalt: { label: 'Asphalt Bowl', description: 'Fast, grippy tarmac. Pure speed and clean T bones.', phys: { grip: 1.0, traction: 1.0, drag: 0.05, roll: 0.25, speedCap: 1.0, boostMul: 1.0, dmgMul: 1.0 } },
  mudpit: { label: 'Mud Pit', description: 'Low grip and heavy going; deep pools bog cars down. Slow, sloppy brawls.', phys: { grip: 0.7, traction: 0.8, drag: 0.1, roll: 0.6, speedCap: 0.82, boostMul: 1.15, dmgMul: 1.35 } },
  dunes: { label: 'Dune Basin', description: 'Soft sand saps speed, boost is king. Plumes everywhere.', phys: { grip: 0.82, traction: 0.8, drag: 0.1, roll: 0.55, speedCap: 0.85, boostMul: 1.5, dmgMul: 1.15 } },
  ice: { label: 'Frozen Lake', description: 'Almost no grip: cars slide, spin and carom off each other.', phys: { grip: 0.2, traction: 0.55, drag: 0.03, roll: 0.1, speedCap: 0.95, boostMul: 1.0, dmgMul: 2.1 } },
  scrapyard: { label: 'Scrapyard', description: 'Wreck piles, tyre stacks and containers to dodge, hide behind and slam rivals into.', phys: { grip: 0.94, traction: 0.95, drag: 0.07, roll: 0.35, speedCap: 0.95, boostMul: 1.0, dmgMul: 1.05 } },
};
export const VENUE_IDS = Object.keys(VENUES) as SmashVenueId[];

/** Static features per venue (rotationally symmetric so spawn sides are equal). */
export function venueFeatures(venue: SmashVenueId): { obstacles: SmashObstacle[]; patches: VenuePatch[] } {
  const obstacles: SmashObstacle[] = [];
  const patches: VenuePatch[] = [];
  const ring = (n: number, r: number, off: number, f: (x: number, z: number, k: number) => void) => {
    for (let k = 0; k < n; k++) { const a = off + (k * 2 * Math.PI) / n; f(Math.round(Math.cos(a) * r * 1000) / 1000 || 0, Math.round(Math.sin(a) * r * 1000) / 1000 || 0, k); }
  };
  if (venue === 'mudpit') {
    patches.push({ x: 0, z: 0, r: 7, kind: 'deep-mud', mod: { grip: 0.48, traction: 0.55, drag: 0.4, speedCap: 0.65 } });
    ring(4, 17, Math.PI / 4, (x, z) => patches.push({ x, z, r: 4.5, kind: 'deep-mud', mod: { grip: 0.48, traction: 0.55, drag: 0.4, speedCap: 0.65 } }));
  } else if (venue === 'dunes') {
    patches.push({ x: 0, z: 0, r: 6, kind: 'soft-sand', mod: { traction: 0.6, drag: 0.38, speedCap: 0.7 } });
    ring(6, 18, 0, (x, z) => patches.push({ x, z, r: 4, kind: 'soft-sand', mod: { traction: 0.6, drag: 0.38, speedCap: 0.7 } }));
  } else if (venue === 'ice') {
    patches.push({ x: 0, z: 0, r: 9, kind: 'black-ice', mod: { grip: 0.08, traction: 0.28 } });
  } else if (venue === 'scrapyard') {
    obstacles.push({ x: 0, z: 0, r: 3.2, kind: 'wreck-pile' });
    ring(6, 13, Math.PI / 6, (x, z, k) => obstacles.push({ x, z, r: k % 2 ? 1.9 : 2.2, kind: k % 2 ? 'container' : 'ramp-block' }));
    ring(6, 24.5, 0, (x, z) => obstacles.push({ x, z, r: 1.2, kind: 'tyre-stack' }));
  }
  return { obstacles, patches };
}

export const SMASH_MODES: ModeDef[] = [
  { id: '1v1', label: '1v1 Duel', teams: 2, perTeam: 1, ranked: true },
  { id: 'ffa4', label: 'Free for all 4', teams: 4, perTeam: 1, ranked: true },
  { id: 'ffa6', label: 'Free for all 6', teams: 6, perTeam: 1, ranked: true },
  { id: '2v2', label: '2 v 2', teams: 2, perTeam: 2, ranked: true },
  { id: '3v3', label: '3 v 3', teams: 2, perTeam: 3, ranked: false },
];

export const SMASH_PRESETS: Record<SmashPresetId, { label: string; description: string; chassis: ChassisId; strategy: SmashStrategy }> = {
  bulldozer: { label: 'Bulldozer', description: 'Full throttle into the nearest car, boosting on every run up. Never brakes, never braces.', chassis: 'brute', strategy: { preset: 'bulldozer', targeting: 'nearest', aggression: 1, caution: 0.05, boostUse: 1, teamwork: 0.3 } },
  'hunter-killer': { label: 'Hunter Killer', description: 'Stalks the weakest car, circles for an exposed flank, then T bones it.', chassis: 'interceptor', strategy: { preset: 'hunter-killer', targeting: 'weakest', aggression: 0.75, caution: 0.35, boostUse: 0.7, teamwork: 0.6 } },
  survivor: { label: 'Survivor', description: 'Evades and braces, lets others wreck each other, strikes only crippled cars or when behind late.', chassis: 'tank', strategy: { preset: 'survivor', targeting: 'weakest', aggression: 0.25, caution: 0.9, boostUse: 0.5, teamwork: 0.4 } },
  opportunist: { label: 'Opportunist', description: 'Shadows the biggest threat and pounces the moment it is busy or damaged.', chassis: 'scout', strategy: { preset: 'opportunist', targeting: 'threat', aggression: 0.6, caution: 0.55, boostUse: 0.8, teamwork: 0.5 } },
  tactician: { label: 'Tactician', description: 'Team player: focus fires the team target, defends when hurt.', chassis: 'interceptor', strategy: { preset: 'tactician', targeting: 'biggest', aggression: 0.7, caution: 0.5, boostUse: 0.6, teamwork: 1 } },
};
export const SMASH_PRESET_IDS = Object.keys(SMASH_PRESETS) as SmashPresetId[];
const TARGETINGS: SmashTargeting[] = ['nearest', 'weakest', 'threat', 'biggest', 'random'];
const LIVERIES: Livery[] = ['solid', 'stripes', 'flames', 'checker', 'camo', 'number'];

export function defaultCar(variant?: string): CarConfig {
  const chassis = (CHASSIS_IDS.includes(variant as ChassisId) ? variant : 'brute') as ChassisId;
  const cols: Record<ChassisId, [string, string]> = { brute: ['#FF632D', '#252B36'], interceptor: ['#2478FF', '#C8D0DC'], tank: ['#5B6B3A', '#D9AD59'], scout: ['#F5F7FA', '#FF632D'] };
  return { chassis, colorPrimary: cols[chassis][0], colorSecondary: cols[chassis][1], livery: 'stripes', plate: 'PX-' + chassis.slice(0, 3).toUpperCase() };
}

export function validateCar(x: unknown): { ok: boolean; errors: string[] } {
  if (!isObj(x)) return { ok: false, errors: ['loadout must be an object {chassis, colorPrimary, colorSecondary, livery, plate}'] };
  const errors: string[] = [];
  if (!CHASSIS_IDS.includes(x.chassis as ChassisId)) errors.push(`chassis must be one of ${CHASSIS_IDS.join('|')}`);
  if (typeof x.colorPrimary !== 'string' || !HEX.test(x.colorPrimary)) errors.push('colorPrimary must be #RRGGBB');
  if (typeof x.colorSecondary !== 'string' || !HEX.test(x.colorSecondary)) errors.push('colorSecondary must be #RRGGBB');
  if (!LIVERIES.includes(x.livery as Livery)) errors.push(`livery must be one of ${LIVERIES.join('|')}`);
  if (typeof x.plate !== 'string' || !/^[A-Z0-9 -]{1,8}$/.test(x.plate)) errors.push('plate must be 1..8 chars of A-Z 0-9 space or -');
  return { ok: errors.length === 0, errors };
}

export function toCar(x: unknown): CarConfig {
  return validateCar(x).ok ? { ...(x as CarConfig) } : defaultCar(isObj(x) ? String(x.chassis) : undefined);
}

export function toSmashStrategy(x: unknown): SmashStrategy {
  const id = typeof x === 'string' ? x : isObj(x) ? x.preset : undefined;
  const base = SMASH_PRESETS[(SMASH_PRESET_IDS.includes(id as SmashPresetId) ? id : 'hunter-killer') as SmashPresetId].strategy;
  const out: SmashStrategy = { ...base };
  if (isObj(x)) {
    if (TARGETINGS.includes(x.targeting as SmashTargeting)) out.targeting = x.targeting as SmashTargeting;
    for (const k of ['aggression', 'caution', 'boostUse', 'teamwork'] as const) {
      const v = x[k];
      if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.max(0, Math.min(1, v));
    }
  }
  return out;
}

export function validateSmashStrategy(x: unknown): { ok: boolean; errors: string[] } {
  if (!isObj(x)) return { ok: false, errors: ['strategy must be an object'] };
  const errors: string[] = [];
  if (!SMASH_PRESET_IDS.includes(x.preset as SmashPresetId)) errors.push(`preset must be one of ${SMASH_PRESET_IDS.join('|')}`);
  if (x.targeting !== undefined && !TARGETINGS.includes(x.targeting as SmashTargeting)) errors.push(`targeting must be one of ${TARGETINGS.join('|')}`);
  for (const k of ['aggression', 'caution', 'boostUse', 'teamwork']) {
    const v = x[k];
    if (v !== undefined && (typeof v !== 'number' || !(v >= 0 && v <= 1))) errors.push(`${k} must be a number in 0..1`);
  }
  return { ok: errors.length === 0, errors };
}

const NAMES = ['Rustbucket', 'Crusher', 'Junkyard Dog', 'Sidewinder', 'Hellcat', 'Ironside', 'Rampage', 'Scrapper', 'Mauler', 'Nitro', 'Grinder', 'Wrecker'];
const TEAM_COLORS: [string, string][] = [['#FF632D', '#252B36'], ['#2478FF', '#C8D0DC'], ['#D9AD59', '#151922'], ['#5BD16A', '#151922'], ['#C33CFF', '#F5F7FA'], ['#F5F7FA', '#2478FF']];

export function smashHouse(modeId: string, team: number, seed: number): Participant[] {
  const mode = SMASH_MODES.find((m) => m.id === modeId) ?? SMASH_MODES[0];
  const rng = mulberry32(((seed >>> 0) * 2654435761 + team * 7919 + 17) >>> 0);
  const out: Participant[] = [];
  const used = new Set<string>();
  for (let i = 0; i < mode.perTeam; i++) {
    const preset = SMASH_PRESET_IDS[Math.floor(rng() * SMASH_PRESET_IDS.length)];
    const chassis = rng() < 0.7 ? SMASH_PRESETS[preset].chassis : CHASSIS_IDS[Math.floor(rng() * CHASSIS_IDS.length)];
    let name = '';
    do name = `House ${NAMES[Math.floor(rng() * NAMES.length)]} ${String(1 + Math.floor(rng() * 99)).padStart(2, '0')}`; while (used.has(name));
    used.add(name);
    const c = TEAM_COLORS[team % TEAM_COLORS.length];
    out.push({
      id: `house-sm-${seed >>> 0}-${team}-${i}`, name, ownerName: 'Arena House', team, kind: 'house',
      loadout: { chassis, colorPrimary: c[0], colorSecondary: c[1], livery: LIVERIES[Math.floor(rng() * LIVERIES.length)], plate: `H${team}${i}-${Math.floor(rng() * 900 + 100)}` } satisfies CarConfig,
      strategy: { ...SMASH_PRESETS[preset].strategy },
    });
  }
  return out;
}

export const SMASH_TIME_LIMIT = 100;
export const SMASH_WINDOW_SEC = 2;
/** Wall closes in late to prevent stalling. */
export const SMASH_SHRINK = { start: 45, end: 75, finalRadius: 12 };
export const SMASH_OVERTIME = { start: 65, damageMul: 1.5 };
export function arenaRadiusAt(t: number): number {
  const { start, end, finalRadius } = SMASH_SHRINK;
  if (t <= start) return SMASH_ARENA_RADIUS;
  const k = Math.min(1, (t - start) / (end - start));
  return SMASH_ARENA_RADIUS + (finalRadius - SMASH_ARENA_RADIUS) * k;
}
