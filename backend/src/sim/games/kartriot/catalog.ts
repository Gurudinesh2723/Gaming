/** KART RIOT catalog: modes, venues, cosmetic loadouts, strategy presets, validation, house karts. */
import { mulberry32 } from '../../rng';
import { HEX, isObj } from '../common';
import type { ModeDef, Participant } from '../types';
import { KR_BODIES, type KartLoadout, type KrBody, type KrMapId, type KrPresetId, type KrStrategy } from './types';

export const KART_MODES: ModeDef[] = [
  { id: 'ffa8', label: 'Riot 8', teams: 8, perTeam: 1, ranked: true },
  { id: 'ffa4', label: 'Riot 4', teams: 4, perTeam: 1, ranked: true },
  { id: 'ctf4v4', label: 'Flag Raid 4v4', teams: 2, perTeam: 4, ranked: true },
  { id: 'ctf2v2', label: 'Flag Raid 2v2', teams: 2, perTeam: 2, ranked: true },
  { id: 'gp8', label: 'Grand Prix 8', teams: 8, perTeam: 1, ranked: true },
  { id: 'gp16', label: 'Grand Prix 16', teams: 16, perTeam: 1, ranked: true },
];

/** venue id to arena map (single stage modes play on the venue's own map; the Grand Prix visits all four) */
export const KART_VENUES: { id: string; map: KrMapId; label: string; description: string }[] = [
  { id: 'neon-docks', map: 'docks', label: 'Neon Docks', description: 'Night container port under cranes and neon. Shipping containers, jump ramps and a boost lane.' },
  { id: 'dune-quarry', map: 'quarry', label: 'Dune Quarry', description: 'Sandstone quarry at golden hour. Mesas, boulders and a sand jump.' },
  { id: 'frost-rink', map: 'rink', label: 'Frost Rink', description: 'Frozen rink under cold floodlights. Low grip: karts slide wide in every turn.' },
  { id: 'sky-foundry', map: 'foundry', label: 'Sky Foundry', description: 'Rooftop steel foundry at dusk. Presses, molten vats and conveyor belts that carry karts.' },
];

export const KART_PRESETS: Record<KrPresetId, { label: string; description: string }> = {
  balanced: { label: 'Balanced Driver', description: 'Grabs a crate, then hunts the best target in reach. Plays the objective when it matters.' },
  hunter: { label: 'Hunter', description: 'Chases wrecks hard and only detours for very close crates.' },
  collector: { label: 'Collector', description: 'Never drives empty handed: sweeps crates first, then strikes.' },
  guardian: { label: 'Guardian', description: 'Flag Raid defender. Holds the base, returns the flag and punishes raiders.' },
};
export const KART_PRESET_IDS = Object.keys(KART_PRESETS) as KrPresetId[];

const PRIMARY = ['#FF3B3B', '#FFB020', '#2478FF', '#19C37D', '#B07CFF', '#21E6FF', '#FF7A3D', '#E8ECF2', '#FF3AD8', '#9BE15D', '#F5C542', '#6A7CFF', '#3FE0C8', '#D9AD59', '#FF7A9A', '#7FD4FF'];
const SECONDARY = ['#12151C', '#2A2E38', '#E8ECF2', '#5A1F1F'];
/** Flag Raid house karts wear their team's colours: red side warm, blue side cool */
const TEAM_COLORS = [['#FF3B3B', '#FF7A3D', '#FFB020', '#FF3AD8'], ['#2478FF', '#21E6FF', '#6A7CFF', '#3FE0C8']];

export function defaultKartLoadout(variant?: string): KartLoadout {
  const body = (KR_BODIES.includes(variant as KrBody) ? variant : 'striker') as KrBody;
  const k = KR_BODIES.indexOf(body);
  return { body, colorPrimary: PRIMARY[k], colorSecondary: SECONDARY[k % SECONDARY.length], number: 7 + k * 11 };
}

const KEYS = ['body', 'colorPrimary', 'colorSecondary', 'number'];
export function validateKartLoadout(x: unknown): { ok: boolean; errors: string[] } {
  if (!isObj(x)) return { ok: false, errors: ['loadout must be an object {body, colorPrimary, colorSecondary, number}'] };
  const errors: string[] = [];
  if (!KR_BODIES.includes(x.body as KrBody)) errors.push(`body must be one of ${KR_BODIES.join('|')} (cosmetic only)`);
  if (typeof x.colorPrimary !== 'string' || !HEX.test(x.colorPrimary)) errors.push('colorPrimary must be #RRGGBB');
  if (typeof x.colorSecondary !== 'string' || !HEX.test(x.colorSecondary)) errors.push('colorSecondary must be #RRGGBB');
  if (x.number !== undefined && (typeof x.number !== 'number' || !Number.isInteger(x.number) || x.number < 0 || x.number > 99)) errors.push('number must be an integer 0..99');
  const extra = Object.keys(x).filter((k) => !KEYS.includes(k));
  if (extra.length) errors.push(`unknown field(s): ${extra.join(', ')}`);
  return { ok: errors.length === 0, errors };
}

export function toKartLoadout(x: unknown, slot = 0): KartLoadout {
  if (validateKartLoadout(x).ok) {
    const l = x as KartLoadout;
    return { body: l.body, colorPrimary: l.colorPrimary, colorSecondary: l.colorSecondary, number: typeof l.number === 'number' ? l.number : (slot * 7 + 3) % 100 };
  }
  const d = defaultKartLoadout(isObj(x) ? String(x.body) : undefined);
  return { ...d, colorPrimary: PRIMARY[slot % PRIMARY.length] };
}

export function toKartStrategy(x: unknown): KrStrategy {
  const id = typeof x === 'string' ? x : isObj(x) ? x.preset : undefined;
  const skill = isObj(x) && typeof x.skill === 'number' && Number.isFinite(x.skill) ? Math.max(0.2, Math.min(1, x.skill)) : 0.85;
  return { preset: (KART_PRESET_IDS.includes(id as KrPresetId) ? id : 'balanced') as KrPresetId, skill };
}

const NAMES = ['Torque', 'Rivet', 'Blitz', 'Piston', 'Ratchet', 'Diesel', 'Sprocket', 'Volt', 'Gasket', 'Turbo', 'Clutch', 'Nitro', 'Axle', 'Camber', 'Drift', 'Spark', 'Ignition', 'Rally'];

export function kartHouse(_modeId: string, team: number, seed: number): Participant[] {
  const out: Participant[] = [];
  const per = _modeId === 'ctf4v4' ? 4 : _modeId === 'ctf2v2' ? 2 : 1;
  for (let m = 0; m < per; m++) {
    const rng = mulberry32(((seed >>> 0) * 2654435761 + team * 433 + m * 97 + 71) >>> 0);
    const preset = KART_PRESET_IDS[Math.floor(rng() * KART_PRESET_IDS.length)];
    const nm = `${NAMES[Math.floor(rng() * NAMES.length)]} ${String(1 + Math.floor(rng() * 99)).padStart(2, '0')}`;
    const color = per > 1 ? TEAM_COLORS[team & 1][m % 4] : PRIMARY[team % PRIMARY.length];
    out.push({
      id: `house-kr-${seed >>> 0}-${team}-${m}`, name: `House ${nm}`, ownerName: 'Arena House', team, kind: 'house',
      loadout: { body: KR_BODIES[Math.floor(rng() * KR_BODIES.length)], colorPrimary: color, colorSecondary: SECONDARY[Math.floor(rng() * SECONDARY.length)], number: Math.floor(rng() * 100) } satisfies KartLoadout,
      strategy: { preset, skill: 0.7 + rng() * 0.3 } satisfies KrStrategy,
    });
  }
  return out;
}
