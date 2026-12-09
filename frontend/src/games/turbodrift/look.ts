/** Turbo Drift visual identity per track (plain data, no three.js: safe for the HUD chunk). */
import type { KartConfig, KartChassisId } from '@vortrix/sim';
import { teamColor } from '../../three/battle/constants';

export interface VenueLook {
  id: 'neon-city' | 'canyon' | 'orbital';
  label: string;
  /** HUD accent */
  accent: string;
  /** shared stadium theme variant */
  stadium: string;
  bg: string; fog: { color: string; near: number; far: number };
  hemi: { sky: string; ground: string; intensity: number };
  sun: { color: string; intensity: number; pos: [number, number, number] };
  /** road surface base + neon edge colours */
  road: string; edgeA: string; edgeB: string; kerbA: string; kerbB: string;
  ground: string; groundGrid: string;
  exposure: number; bloom: number;
  /** environment lightformers tint */
  env: string[];
  night: boolean;
}

export const VENUE_LOOKS: Record<VenueLook['id'], VenueLook> = {
  'neon-city': {
    id: 'neon-city', label: 'Neon City Loop', accent: '#FF2ED1', stadium: 'neon-circuit',
    bg: '#05030c', fog: { color: '#0a0618', near: 120, far: 620 },
    hemi: { sky: '#4a3a9a', ground: '#140a1c', intensity: 0.9 },
    sun: { color: '#b8a8ff', intensity: 0.9, pos: [-120, 160, 80] },
    road: '#14121c', edgeA: '#21E6FF', edgeB: '#FF2ED1', kerbA: '#FF2ED1', kerbB: '#EDE8FF',
    ground: '#0b0912', groundGrid: '#3b1f6a', exposure: 1.15, bloom: 1.1, env: ['#ff2ed1', '#21e6ff', '#7a5cff'], night: true,
  },
  canyon: {
    id: 'canyon', label: 'Canyon Run', accent: '#FF8A1F', stadium: 'sunset-strip',
    bg: '#e48a5a', fog: { color: '#d88a62', near: 160, far: 820 },
    hemi: { sky: '#ffc59a', ground: '#6a3a26', intensity: 0.85 },
    sun: { color: '#ffb070', intensity: 2.6, pos: [-260, 120, -140] },
    road: '#2a2226', edgeA: '#FFB02D', edgeB: '#21E6FF', kerbA: '#FF5A2D', kerbB: '#FFF2E0',
    ground: '#b8693e', groundGrid: '#a05a34', exposure: 1.0, bloom: 0.7, env: ['#ffb070', '#ff7a3a', '#7a9cff'], night: false,
  },
  orbital: {
    id: 'orbital', label: 'Orbital Ring', accent: '#5FE8FF', stadium: 'midnight-rain',
    bg: '#01030a', fog: { color: '#020615', near: 260, far: 1200 },
    hemi: { sky: '#3a5aa0', ground: '#04060c', intensity: 0.5 },
    sun: { color: '#e8f0ff', intensity: 2.2, pos: [220, 140, -180] },
    road: '#101622', edgeA: '#5FE8FF', edgeB: '#B45CFF', kerbA: '#5FE8FF', kerbB: '#EAF6FF',
    ground: '#03050b', groundGrid: '#163a6a', exposure: 1.05, bloom: 1.15, env: ['#5fe8ff', '#b45cff', '#ffffff'], night: true,
  },
};

export function venueLook(id?: string): VenueLook {
  return VENUE_LOOKS[(id ?? 'neon-city') as VenueLook['id']] ?? VENUE_LOOKS['neon-city'];
}

export function kartConfigOf(p: { loadout: unknown }, i: number): KartConfig {
  const l = (p.loadout ?? {}) as Partial<KartConfig>;
  return {
    chassis: (l.chassis ?? 'volt') as KartChassisId, colorPrimary: l.colorPrimary ?? teamColor(i), colorSecondary: l.colorSecondary ?? '#F5F7FA',
    livery: l.livery ?? 'chevron', number: typeof l.number === 'number' ? l.number : i + 1,
  };
}
