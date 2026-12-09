/**
 * Tank Riot venue looks: one cinematic grade per stadium variant (sky, sun or floodlights, battlefield soil and
 * strata, weather, haze, post). Pure data, no three.js. The crowd palette comes from the shared venue themes.
 */
export type TrLookId = 'proving-ground' | 'crater-colosseum' | 'tundra-range';

export interface TrLook {
  id: TrLookId;
  /** 0 = day (lamps off) .. 1 = full night */
  night: number;
  sky: { top: string; mid: string; hor: string; glow: string; land: string; landLit: string; stars: number; clouds: number; cloudCol: string; cloudLit: string };
  sun?: { dir: [number, number, number]; color: string; size: number };
  fog: { color: string; near: number; far: number };
  /** key (shadow caster), rim (back light), fill; directions point towards the light */
  key: { color: string; intensity: number; dir: [number, number, number] };
  rim: { color: string; intensity: number; dir: [number, number, number] };
  fill: { color: string; intensity: number; dir: [number, number, number] };
  hemi: { sky: string; ground: string; intensity: number };
  /** battlefield: topsoil (low, high), growth (moss / grass / snow), slope rock, strata bands top to bottom, glowing seam */
  soil: [string, string];
  growth: string;
  /** 0 grass tufts, 1 snow cover, 2 ash with ember veins */
  cover: 0 | 1 | 2;
  rock: string;
  strata: string[];
  seam: string;
  seamI: number;
  /** arena floor */
  floor: string;
  lamp: number;
  beam: number;
  bloom: { intensity: number; threshold: number };
  standGlow: number;
  /** weather particles: 0 dust motes, 1 snow, 2 rising embers */
  weather: 0 | 1 | 2;
  exposure: number;
  bg: string;
}

export const TR_LOOKS: Record<TrLookId, TrLook> = {
  'proving-ground': {
    id: 'proving-ground', night: 0.45,
    sky: { top: '#1b2550', mid: '#5a4a78', hor: '#ff9248', glow: '#ffc27a', land: '#3a2a30', landLit: '#c86a3a', stars: 0.1, clouds: 0.7, cloudCol: '#5a3a52', cloudLit: '#ffb27a' },
    sun: { dir: [0.42, 0.11, -0.9], color: '#ffb066', size: 1.2 },
    fog: { color: '#7a5260', near: 160, far: 720 },
    key: { color: '#ffc48a', intensity: 3.1, dir: [0.42, 0.42, -0.8] },
    rim: { color: '#ff9a52', intensity: 2.2, dir: [0.25, 0.25, -1] },
    fill: { color: '#8aa4ff', intensity: 0.85, dir: [-0.4, 0.55, 0.75] },
    hemi: { sky: '#ffcfa0', ground: '#3a2a22', intensity: 0.6 },
    soil: ['#4a3320', '#6e5232'], growth: '#6a7a2c', cover: 0, rock: '#6a5a4c',
    strata: ['#3a2618', '#7a4a2a', '#a8703e', '#6a3a22', '#c08a52', '#583222', '#8a5a36', '#40281c'],
    seam: '#ffb050', seamI: 0.0,
    floor: '#3a2c22', lamp: 0.7, beam: 0.02, bloom: { intensity: 0.8, threshold: 0.86 }, standGlow: 0.08, weather: 0, exposure: 1, bg: '#3a2a40',
  },
  'crater-colosseum': {
    id: 'crater-colosseum', night: 1,
    sky: { top: '#020104', mid: '#0a0408', hor: '#3a0e08', glow: '#ff4a1a', land: '#120606', landLit: '#ff4a1a', stars: 0.8, clouds: 0.35, cloudCol: '#1a0806', cloudLit: '#ff5a2a' },
    fog: { color: '#1a0806', near: 150, far: 650 },
    key: { color: '#eef2ff', intensity: 3.0, dir: [-0.45, 0.8, 0.4] },
    rim: { color: '#ff6a3a', intensity: 2.4, dir: [0.4, 0.35, -1] },
    fill: { color: '#5a7aff', intensity: 0.55, dir: [0.6, 0.4, 0.7] },
    hemi: { sky: '#8a6a8a', ground: '#3a140a', intensity: 0.6 },
    soil: ['#2e2826', '#46403a'], growth: '#4a4440', cover: 2, rock: '#3e3834',
    strata: ['#33292a', '#54403a', '#3c302c', '#664a3c', '#2e2422', '#4e3a30', '#6e5040', '#382a26'],
    seam: '#ff4a10', seamI: 2.6,
    floor: '#140c0a', lamp: 1, beam: 0.05, bloom: { intensity: 0.95, threshold: 0.8 }, standGlow: 0.14, weather: 2, exposure: 1, bg: '#040204',
  },
  'tundra-range': {
    id: 'tundra-range', night: 0.1,
    sky: { top: '#2f5590', mid: '#7a9cc8', hor: '#dce8f4', glow: '#ffffff', land: '#7a8ea8', landLit: '#e8eef6', stars: 0, clouds: 0.75, cloudCol: '#c4d0e0', cloudLit: '#ffffff' },
    sun: { dir: [-0.35, 0.5, -0.8], color: '#f4f0ff', size: 0 },
    fog: { color: '#b8c4d2', near: 120, far: 560 },
    key: { color: '#eef2ff', intensity: 2.2, dir: [-0.4, 0.75, 0.5] },
    rim: { color: '#bcd4ff', intensity: 1.2, dir: [0.3, 0.4, -1] },
    fill: { color: '#c8d8f0', intensity: 0.9, dir: [0.5, 0.5, 0.6] },
    hemi: { sky: '#e0e8f4', ground: '#56606e', intensity: 1.0 },
    soil: ['#4a4640', '#5e5a52'], growth: '#eef3f8', cover: 1, rock: '#5a6270',
    strata: ['#3e4652', '#5a6474', '#6e7888', '#4a5260', '#8a96a8', '#3a424e', '#62707e', '#46505c'],
    seam: '#9fdcff', seamI: 0.5,
    floor: '#6a7280', lamp: 0.35, beam: 0, bloom: { intensity: 0.5, threshold: 0.92 }, standGlow: 0.04, weather: 1, exposure: 1, bg: '#a8b4c4',
  },
};

export function trLook(id?: string): TrLook {
  if (id && id in TR_LOOKS) return TR_LOOKS[id as TrLookId];
  return TR_LOOKS['proving-ground'];
}
