/**
 * Cricket venue looks: one broadcast grade per stadium variant (sky, sun/floodlight balance, grass, haze, post).
 * Pure data. The crowd palette still comes from the shared stadium venue themes.
 */
export interface CricketLook {
  id: 'floodlit-night' | 'golden-dusk' | 'monsoon-day';
  /** 0 = day (lamps off) .. 1 = full night (lamps, beams, flares) */
  night: number;
  sky: { top: string; mid: string; hor: string; glow: string; city: string; stars: number; clouds: number; cloudCol: string };
  /** sun direction (towards the sun) + colour; dusk and day only */
  sun?: { dir: [number, number, number]; color: string; size: number };
  fog: { color: string; near: number; far: number };
  key: { color: string; intensity: number; dir: [number, number, number] };
  fill: { color: string; intensity: number; dir: [number, number, number] };
  hemi: { sky: string; ground: string; intensity: number };
  /** outfield stripe tones (dark, light) and pitch soil */
  grass: [string, string];
  soil: string;
  /** wet sheen 0..1 (lower roughness on the grass) */
  wet: number;
  lamp: number;
  beam: number;
  bloom: { intensity: number; threshold: number };
  /** floodlight shadow decals strength */
  multiShadow: number;
  /** concrete self light (fakes bounce light inside a lit bowl) */
  standGlow: number;
  bg: string;
}

export const CRICKET_LOOKS: Record<CricketLook['id'], CricketLook> = {
  'floodlit-night': {
    id: 'floodlit-night', night: 1,
    sky: { top: '#000108', mid: '#030a1e', hor: '#141c34', glow: '#ffb070', city: '#ff9a4a', stars: 1, clouds: 0.12, cloudCol: '#141a2c' },
    fog: { color: '#0b1222', near: 140, far: 900 },
    key: { color: '#f2f5ff', intensity: 2.6, dir: [-0.62, 0.62, 0.24] },
    fill: { color: '#dfe8ff', intensity: 1.0, dir: [0.55, 0.58, -0.45] },
    hemi: { sky: '#8ea4f0', ground: '#0e2414', intensity: 0.3 },
    grass: ['#123a1c', '#2a6a32'], soil: '#a8956c', wet: 0.32,
    lamp: 1, beam: 0.045, bloom: { intensity: 0.85, threshold: 0.82 }, multiShadow: 0.32, standGlow: 0.16, bg: '#03060d',
  },
  'golden-dusk': {
    id: 'golden-dusk', night: 0.55,
    sky: { top: '#16204a', mid: '#4a4a7a', hor: '#ff9a52', glow: '#ffcf8a', city: '#ffb070', stars: 0.15, clouds: 0.55, cloudCol: '#c87a6a' },
    sun: { dir: [0.82, 0.1, -0.56], color: '#ffc27a', size: 1 },
    fog: { color: '#6a5068', near: 120, far: 800 },
    key: { color: '#ffd09a', intensity: 3.0, dir: [0.82, 0.24, -0.52] },
    fill: { color: '#b8c8ff', intensity: 0.8, dir: [-0.5, 0.7, 0.4] },
    hemi: { sky: '#ffcfa0', ground: '#2a3a1c', intensity: 0.55 },
    grass: ['#2a5a24', '#4d8a3a'], soil: '#c4a978', wet: 0,
    lamp: 0.75, beam: 0.018, bloom: { intensity: 0.7, threshold: 0.86 }, multiShadow: 0.18, standGlow: 0.1, bg: '#2a2440',
  },
  'monsoon-day': {
    id: 'monsoon-day', night: 0,
    sky: { top: '#6c7c94', mid: '#9aa6b6', hor: '#d4dae2', glow: '#ffffff', city: '#8a929e', stars: 0, clouds: 1, cloudCol: '#eef2f6' },
    sun: { dir: [-0.3, 0.85, 0.42], color: '#fff6e8', size: 0 },
    fog: { color: '#aab4c0', near: 110, far: 700 },
    key: { color: '#fff8ee', intensity: 2.4, dir: [-0.3, 0.85, 0.42] },
    fill: { color: '#d8e4f0', intensity: 1.1, dir: [0.4, 0.6, -0.5] },
    hemi: { sky: '#dfe8f2', ground: '#3a5a32', intensity: 1.05 },
    grass: ['#2e6a2e', '#4f9a44'], soil: '#a99a76', wet: 0.6,
    lamp: 0, beam: 0, bloom: { intensity: 0.45, threshold: 0.92 }, multiShadow: 0, standGlow: 0.02, bg: '#9aa6b6',
  },
};

export function cricketLook(venue?: string): CricketLook {
  if (venue && venue in CRICKET_LOOKS) return CRICKET_LOOKS[venue as CricketLook['id']];
  return CRICKET_LOOKS['floodlit-night'];
}
