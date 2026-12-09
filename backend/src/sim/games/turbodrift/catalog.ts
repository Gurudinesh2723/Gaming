/** PROXPLAY TURBO DRIFT catalog: kart chassis, tracks (venues), modes, strategy presets, validation, house bots. */
import { mulberry32 } from '../../rng';
import { HEX, isObj } from '../common';
import type { ModeDef, Participant } from '../types';
import { TRACK_DEFS, TRACK_IDS } from './track';
import type { KartChassisId, KartConfig, KartLivery, TurboPresetId, TurboStrategy, TurboVenueId } from './types';

export interface KartStats {
  vmax: number;        // m/s top speed (no boost, no draft)
  accel: number;       // m/s² peak engine acceleration
  grip: number;        // lateral friction coefficient (corner speed = sqrt(grip × g × radius))
  tank: number;        // boost tank capacity multiplier (1 = 3.3 s of boost when full)
  boostPower: number;  // top speed multiplier while boosting
  mass: number;        // kg, decides who gets shoved in contact
  driftCharge: number; // boost gained per second of drifting (multiplier)
}

export const KART_CHASSIS: Record<KartChassisId, { label: string; description: string; stats: KartStats }> = {
  volt: { label: 'Volt', description: 'Balanced all rounder: good everywhere, best nowhere.', stats: { vmax: 38, accel: 11, grip: 1.3, tank: 1.0, boostPower: 1.22, mass: 180, driftCharge: 1.0 } },
  razor: { label: 'Razor', description: 'Highest top speed and the slipperiest tyres. Lives on the straights, suffers in hairpins.', stats: { vmax: 40.6, accel: 9.8, grip: 1.25, tank: 0.85, boostPower: 1.22, mass: 168, driftCharge: 0.95 } },
  flux: { label: 'Flux', description: 'Sticky tyres and a punchy launch. Brakes late and carries speed through corners.', stats: { vmax: 36.4, accel: 12, grip: 1.37, tank: 0.95, boostPower: 1.2, mass: 176, driftCharge: 1.05 } },
  surge: { label: 'Surge', description: 'Big boost tank that charges fastest when drifting. Heavier, a touch slower flat out.', stats: { vmax: 37.8, accel: 10.6, grip: 1.29, tank: 1.35, boostPower: 1.26, mass: 192, driftCharge: 1.18 } },
};
export const KART_CHASSIS_IDS = Object.keys(KART_CHASSIS) as KartChassisId[];
export const KART_LIVERIES: KartLivery[] = ['solid', 'split', 'chevron', 'pulse', 'circuit'];

export const TURBO_VENUES: Record<TurboVenueId, { label: string; description: string }> = Object.fromEntries(
  TRACK_IDS.map((id) => [id, { label: TRACK_DEFS[id].label, description: TRACK_DEFS[id].description }]),
) as Record<TurboVenueId, { label: string; description: string }>;
export const TURBO_VENUE_IDS = TRACK_IDS;

export const TURBO_MODES: ModeDef[] = [
  { id: '1v1', label: '1v1 Duel', teams: 2, perTeam: 1, ranked: true },
  { id: 'ffa4', label: 'Free for all 4', teams: 4, perTeam: 1, ranked: true },
  { id: 'ffa6', label: 'Free for all 6', teams: 6, perTeam: 1, ranked: true },
  { id: '3v3', label: '3 v 3 Team points', teams: 2, perTeam: 3, ranked: false },
];

export const TURBO_WINDOW_SEC = 2.5;
/** lights out (grid → racing) */
export const TURBO_START_T = 2.5;
/** after the winner finishes, the rest have this long (or 12% of the winner's time, whichever is longer) */
export const TURBO_GRACE = 15;
/** hard cap on match length (game seconds) */
export const TURBO_TIME_LIMIT = 240;
export const TURBO_HAZARD_CHARGES = 2;
export const TURBO_HAZARD_LIFE = 25;

export const TURBO_PRESETS: Record<TurboPresetId, { label: string; description: string; chassis: KartChassisId; strategy: TurboStrategy }> = {
  overtaker: { label: 'Aggressive Overtaker', description: 'Attacks the kart ahead on every straight, dives down the inside into corners and burns boost to complete passes.', chassis: 'razor', strategy: { preset: 'overtaker', aggression: 0.95, boostUse: 0.85, draft: 0.35, defend: 0.15, drift: 0.65, hazardUse: 0.35 } },
  'boost-saver': { label: 'Boost Saver', description: 'Drifts every corner to fill the tank, spends only the overflow, then dumps everything on the final lap.', chassis: 'surge', strategy: { preset: 'boost-saver', aggression: 0.45, boostUse: 0.1, draft: 0.45, defend: 0.3, drift: 1, hazardUse: 0.5 } },
  drafter: { label: 'Slipstream Drafter', description: 'Tucks in behind the kart ahead to charge in its wake, then slingshots past on the long straights.', chassis: 'volt', strategy: { preset: 'drafter', aggression: 0.6, boostUse: 0.5, draft: 1, defend: 0.25, drift: 0.6, hazardUse: 0.3 } },
  'line-holder': { label: 'Defensive Line Holder', description: 'Holds the inside line, mirrors the kart behind to shut the door and drops mines on anyone who gets close.', chassis: 'flux', strategy: { preset: 'line-holder', aggression: 0.3, boostUse: 0.45, draft: 0.3, defend: 1, drift: 0.35, hazardUse: 0.9 } },
  balanced: { label: 'Balanced Racer', description: 'Clean racing line, drifts the long corners, passes when it is easy and defends when it matters.', chassis: 'volt', strategy: { preset: 'balanced', aggression: 0.6, boostUse: 0.55, draft: 0.55, defend: 0.5, drift: 0.7, hazardUse: 0.5 } },
};
export const TURBO_PRESET_IDS = Object.keys(TURBO_PRESETS) as TurboPresetId[];
const STRAT_KEYS = ['aggression', 'boostUse', 'draft', 'defend', 'drift', 'hazardUse'] as const;

export function defaultKart(variant?: string): KartConfig {
  const chassis = (KART_CHASSIS_IDS.includes(variant as KartChassisId) ? variant : 'volt') as KartChassisId;
  const cols: Record<KartChassisId, [string, string]> = { volt: ['#2478FF', '#F5F7FA'], razor: ['#FF2E88', '#151922'], flux: ['#19E3B1', '#151922'], surge: ['#FF8A1F', '#2A1B4A'] };
  return { chassis, colorPrimary: cols[chassis][0], colorSecondary: cols[chassis][1], livery: 'chevron', number: KART_CHASSIS_IDS.indexOf(chassis) * 11 + 7 };
}

export function validateKart(x: unknown): { ok: boolean; errors: string[] } {
  if (!isObj(x)) return { ok: false, errors: ['loadout must be an object {chassis, colorPrimary, colorSecondary, livery, number}'] };
  const errors: string[] = [];
  const allowed = ['chassis', 'colorPrimary', 'colorSecondary', 'livery', 'number'];
  const extra = Object.keys(x).filter((k) => !allowed.includes(k));
  if (extra.length) errors.push(`unknown field(s): ${extra.join(', ')}`);
  if (!KART_CHASSIS_IDS.includes(x.chassis as KartChassisId)) errors.push(`chassis must be one of ${KART_CHASSIS_IDS.join('|')}`);
  if (typeof x.colorPrimary !== 'string' || !HEX.test(x.colorPrimary)) errors.push('colorPrimary must be #RRGGBB');
  if (typeof x.colorSecondary !== 'string' || !HEX.test(x.colorSecondary)) errors.push('colorSecondary must be #RRGGBB');
  if (!KART_LIVERIES.includes(x.livery as KartLivery)) errors.push(`livery must be one of ${KART_LIVERIES.join('|')}`);
  if (typeof x.number !== 'number' || !Number.isInteger(x.number) || x.number < 0 || x.number > 99) errors.push('number must be an integer 0..99');
  return { ok: errors.length === 0, errors };
}

export function toKart(x: unknown): KartConfig {
  return validateKart(x).ok ? { ...(x as KartConfig) } : defaultKart(isObj(x) ? String(x.chassis) : undefined);
}

export function toTurboStrategy(x: unknown): TurboStrategy {
  const id = typeof x === 'string' ? x : isObj(x) ? x.preset : undefined;
  const base = TURBO_PRESETS[(TURBO_PRESET_IDS.includes(id as TurboPresetId) ? id : 'balanced') as TurboPresetId].strategy;
  const out: TurboStrategy = { ...base };
  if (isObj(x)) {
    for (const k of STRAT_KEYS) {
      const v = x[k];
      if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.max(0, Math.min(1, v));
    }
  }
  return out;
}

export function validateTurboStrategy(x: unknown): { ok: boolean; errors: string[] } {
  if (!isObj(x)) return { ok: false, errors: ['strategy must be an object'] };
  const errors: string[] = [];
  if (!TURBO_PRESET_IDS.includes(x.preset as TurboPresetId)) errors.push(`preset must be one of ${TURBO_PRESET_IDS.join('|')}`);
  for (const k of STRAT_KEYS) {
    const v = x[k];
    if (v !== undefined && (typeof v !== 'number' || !(v >= 0 && v <= 1))) errors.push(`${k} must be a number in 0..1`);
  }
  return { ok: errors.length === 0, errors };
}

const NAMES = ['Neon Viper', 'Volt Runner', 'Night Comet', 'Pulse', 'Arc Light', 'Static', 'Halo', 'Afterglow', 'Lumen', 'Quasar', 'Ion', 'Photon', 'Glitch', 'Vector'];
const TEAM_COLORS: [string, string][] = [['#2478FF', '#F5F7FA'], ['#FF2E88', '#151922'], ['#19E3B1', '#151922'], ['#FF8A1F', '#2A1B4A'], ['#B45CFF', '#F5F7FA'], ['#F2D14E', '#151922']];

export function turboHouse(modeId: string, team: number, seed: number): Participant[] {
  const mode = TURBO_MODES.find((m) => m.id === modeId) ?? TURBO_MODES[0];
  const rng = mulberry32(((seed >>> 0) * 2654435761 + team * 7919 + 29) >>> 0);
  const out: Participant[] = [];
  const used = new Set<string>();
  for (let i = 0; i < mode.perTeam; i++) {
    const preset = TURBO_PRESET_IDS[Math.floor(rng() * TURBO_PRESET_IDS.length)];
    const chassis = rng() < 0.7 ? TURBO_PRESETS[preset].chassis : KART_CHASSIS_IDS[Math.floor(rng() * KART_CHASSIS_IDS.length)];
    let name = '';
    do name = `House ${NAMES[Math.floor(rng() * NAMES.length)]} ${String(1 + Math.floor(rng() * 99)).padStart(2, '0')}`; while (used.has(name));
    used.add(name);
    const c = TEAM_COLORS[team % TEAM_COLORS.length];
    out.push({
      id: `house-td-${seed >>> 0}-${team}-${i}`, name, ownerName: 'Arena House', team, kind: 'house',
      loadout: { chassis, colorPrimary: c[0], colorSecondary: c[1], livery: KART_LIVERIES[Math.floor(rng() * KART_LIVERIES.length)], number: Math.floor(rng() * 100) } satisfies KartConfig,
      strategy: { ...TURBO_PRESETS[preset].strategy },
    });
  }
  return out;
}
