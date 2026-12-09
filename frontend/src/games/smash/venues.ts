/** Venue art direction for ProxPlay Smash. Pure data (no three.js) so the HUD can import labels. */
import type { SmashVenueId } from '@vortrix/sim';
import type { Former } from '../common/env';

export interface VenueStyle {
  id: SmashVenueId;
  label: string;
  tex: 'mud' | 'sand' | 'ice' | 'scrap' | 'asphalt';
  repeat: number;
  groundTint: string;
  roughness: number;
  metalness: number;
  normalScale: number;
  envIntensity: number;
  sky: { top: string; mid: string; horizon: string; sun: string; clouds: string; cloudAlpha: number; sunDir: [number, number, number]; sunSize: number };
  fog: { color: string; near: number; far: number };
  sun: { color: string; intensity: number; pos: [number, number, number] };
  hemi: { sky: string; ground: string; intensity: number };
  flood: number; // floodlight glow strength
  formers: Former[];
  envBg: string;
  dirt: { color: string; amount: number };
  /** wheel spray / splash particle look */
  spray: { color: string; alpha: number; size: number; life: number; gravity: number; kind: 'mud' | 'dust' | 'snow' | 'water' };
  crowd: string[];
  neon?: boolean;
  exposure: number;
  bloom: number;
}

const F = (o: Former) => o;

export const VENUES: Record<SmashVenueId, VenueStyle> = {
  mudpit: {
    id: 'mudpit', label: 'Mudpit', tex: 'mud', repeat: 9, groundTint: '#c9a98a', roughness: 1, metalness: 0, normalScale: 1.2, envIntensity: 0.9,
    sky: { top: '#2a2f52', mid: '#a5486b', horizon: '#ff8a4c', sun: '#ffb070', clouds: '#5c3550', cloudAlpha: 0.95, sunDir: [-0.55, 0.12, -0.83], sunSize: 0.05 },
    fog: { color: '#7a4a4c', near: 60, far: 190 },
    sun: { color: '#ffb27a', intensity: 2.4, pos: [-30, 26, -42] },
    hemi: { sky: '#ffb08a', ground: '#3a2418', intensity: 0.55 },
    flood: 1,
    envBg: '#2a1c22',
    formers: [
      F({ intensity: 2.2, color: '#ffae74', position: [-6, 1.2, -8], scale: [12, 2.5, 1] }),
      F({ intensity: 0.8, color: '#9a6aa8', position: [0, 6, 0], rotation: [Math.PI / 2, 0, 0], scale: [14, 14, 1] }),
      F({ intensity: 2.8, color: '#ffffff', position: [8, 4, 4], rotation: [0, -Math.PI / 2, 0], scale: [3, 1.2, 1] }),
      F({ intensity: 2.8, color: '#ffffff', position: [-8, 4, 6], rotation: [0, Math.PI / 2, 0], scale: [3, 1.2, 1] }),
      F({ intensity: 0.35, color: '#5a3a2a', position: [0, -3, 0], rotation: [-Math.PI / 2, 0, 0], scale: [14, 14, 1] }),
    ],
    dirt: { color: '#3b2716', amount: 0.85 },
    spray: { color: '#4a301c', alpha: 0.95, size: 0.32, life: 0.9, gravity: 9, kind: 'mud' },
    crowd: ['#3a3f52', '#5a3a3a', '#2a2a30', '#6b5a48', '#8a3a30', '#2f4a6b'],
    exposure: 1.0, bloom: 0.55,
  },
  dunes: {
    id: 'dunes', label: 'Dunes', tex: 'sand', repeat: 8, groundTint: '#ffffff', roughness: 1, metalness: 0, normalScale: 0.9, envIntensity: 1.0,
    sky: { top: '#3d6aa8', mid: '#e8a868', horizon: '#ffd08a', sun: '#fff0c0', clouds: '#f6c88c', cloudAlpha: 0.55, sunDir: [0.7, 0.16, -0.7], sunSize: 0.06 },
    fog: { color: '#e0b07a', near: 50, far: 170 },
    sun: { color: '#ffd29a', intensity: 3.0, pos: [40, 22, -40] },
    hemi: { sky: '#ffe2b0', ground: '#8a6038', intensity: 0.7 },
    flood: 0.35,
    envBg: '#5a4430',
    formers: [
      F({ intensity: 3.2, color: '#ffd9a0', position: [7, 1.5, -7], rotation: [0, -Math.PI / 4, 0], scale: [10, 3, 1] }),
      F({ intensity: 1.0, color: '#9ec2ff', position: [0, 6, 0], rotation: [Math.PI / 2, 0, 0], scale: [14, 14, 1] }),
      F({ intensity: 0.6, color: '#c08a50', position: [0, -3, 0], rotation: [-Math.PI / 2, 0, 0], scale: [14, 14, 1] }),
    ],
    dirt: { color: '#b88a52', amount: 0.55 },
    spray: { color: '#d9a868', alpha: 0.55, size: 0.9, life: 1.8, gravity: -0.3, kind: 'dust' },
    crowd: ['#f0e0c0', '#c84a30', '#3a5a8a', '#2a2a2a', '#e0a040', '#ffffff'],
    exposure: 1.0, bloom: 0.4,
  },
  ice: {
    id: 'ice', label: 'Ice rink', tex: 'ice', repeat: 6, groundTint: '#e8f2ff', roughness: 0.45, metalness: 0.1, normalScale: 0.4, envIntensity: 1.5,
    sky: { top: '#0b1a33', mid: '#2a4e7a', horizon: '#9cc4e8', sun: '#e8f4ff', clouds: '#6a88aa', cloudAlpha: 0.6, sunDir: [0.3, 0.25, -0.9], sunSize: 0.03 },
    fog: { color: '#5c7ea6', near: 55, far: 180 },
    sun: { color: '#cfe4ff', intensity: 2.2, pos: [16, 34, -36] },
    hemi: { sky: '#bcd8ff', ground: '#4a6a90', intensity: 0.8 },
    flood: 1.1,
    envBg: '#16263c',
    formers: [
      F({ intensity: 3.0, color: '#e6f2ff', position: [0, 5, 0], rotation: [Math.PI / 2, 0, 0], scale: [10, 4, 1] }),
      F({ intensity: 2.2, color: '#9fd0ff', position: [-8, 2, 0], rotation: [0, Math.PI / 2, 0], scale: [12, 1, 1] }),
      F({ intensity: 2.2, color: '#9fd0ff', position: [8, 2, 0], rotation: [0, -Math.PI / 2, 0], scale: [12, 1, 1] }),
      F({ intensity: 0.8, color: '#dfefff', position: [0, -3, 0], rotation: [-Math.PI / 2, 0, 0], scale: [14, 14, 1] }),
    ],
    dirt: { color: '#e8f4ff', amount: 0.35 },
    spray: { color: '#eef6ff', alpha: 0.75, size: 0.38, life: 0.9, gravity: 3, kind: 'snow' },
    crowd: ['#1a2a44', '#c8d8f0', '#3a5a8a', '#8a2a3a', '#2a2a30', '#e0e8f0'],
    exposure: 0.95, bloom: 0.5,
  },
  scrapyard: {
    id: 'scrapyard', label: 'Scrapyard', tex: 'scrap', repeat: 8, groundTint: '#d8ccb8', roughness: 1, metalness: 0.05, normalScale: 1.0, envIntensity: 0.9,
    sky: { top: '#2c3138', mid: '#6a6460', horizon: '#c08a5a', sun: '#ffcf9a', clouds: '#4a4a4c', cloudAlpha: 1.0, sunDir: [-0.7, 0.18, 0.69], sunSize: 0.04 },
    fog: { color: '#6a625a', near: 45, far: 160 },
    sun: { color: '#ffd2a8', intensity: 2.2, pos: [-34, 26, 30] },
    hemi: { sky: '#c8c0b0', ground: '#3a3228', intensity: 0.65 },
    flood: 0.9,
    envBg: '#262422',
    formers: [
      F({ intensity: 1.8, color: '#ffd0a0', position: [-7, 2, 6], rotation: [0, Math.PI / 3, 0], scale: [10, 3, 1] }),
      F({ intensity: 1.0, color: '#b8c0c8', position: [0, 6, 0], rotation: [Math.PI / 2, 0, 0], scale: [14, 14, 1] }),
      F({ intensity: 2.6, color: '#ffffff', position: [8, 4, -4], rotation: [0, -Math.PI / 2, 0], scale: [3, 1.2, 1] }),
      F({ intensity: 0.35, color: '#5a5048', position: [0, -3, 0], rotation: [-Math.PI / 2, 0, 0], scale: [14, 14, 1] }),
    ],
    dirt: { color: '#4a4036', amount: 0.6 },
    spray: { color: '#8a7a68', alpha: 0.5, size: 0.8, life: 1.4, gravity: -0.2, kind: 'dust' },
    crowd: ['#3a3a3a', '#6a4a2a', '#2a3a4a', '#8a6a3a', '#5a2a2a', '#c8c0b0'],
    exposure: 1.0, bloom: 0.5,
  },
  asphalt: {
    id: 'asphalt', label: 'Neon asphalt', tex: 'asphalt', repeat: 10, groundTint: '#ffffff', roughness: 1, metalness: 0.15, normalScale: 0.6, envIntensity: 1.8,
    sky: { top: '#03040a', mid: '#0c0a24', horizon: '#3a1450', sun: '#ff3cc8', clouds: '#1a1030', cloudAlpha: 0.7, sunDir: [0, 0.05, -1], sunSize: 0.0 },
    fog: { color: '#120a24', near: 40, far: 150 },
    sun: { color: '#9aa8ff', intensity: 1.0, pos: [10, 40, 20] },
    hemi: { sky: '#5a4aa8', ground: '#100818', intensity: 0.45 },
    flood: 1.2,
    envBg: '#05040c',
    neon: true,
    formers: [
      F({ intensity: 4.0, color: '#ff2ad4', position: [-8, 1.2, 0], rotation: [0, Math.PI / 2, 0], scale: [14, 0.35, 1] }),
      F({ intensity: 4.0, color: '#21e6ff', position: [8, 1.2, 0], rotation: [0, -Math.PI / 2, 0], scale: [14, 0.35, 1] }),
      F({ intensity: 3.0, color: '#7a5cff', position: [0, 1.6, -8], scale: [14, 0.3, 1] }),
      F({ intensity: 2.5, color: '#ff8a3a', position: [0, 1.6, 8], rotation: [0, Math.PI, 0], scale: [10, 0.3, 1] }),
      F({ intensity: 1.5, color: '#ffffff', position: [0, 6, 0], rotation: [Math.PI / 2, 0, 0], scale: [6, 3, 1] }),
    ],
    dirt: { color: '#101216', amount: 0.25 },
    spray: { color: '#9ab0d0', alpha: 0.35, size: 0.5, life: 0.7, gravity: 2, kind: 'water' },
    crowd: ['#1a1a2a', '#ff2ad4', '#21e6ff', '#2a2a40', '#7a5cff', '#3a3a50'],
    exposure: 1.05, bloom: 0.8,
  },
};

export function venueStyle(id: string | undefined): VenueStyle {
  return VENUES[(id as SmashVenueId) ?? 'mudpit'] ?? VENUES.mudpit;
}
