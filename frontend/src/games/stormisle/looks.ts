/** Storm Isle map looks: island materials, sky, fog, light and the stadium venue for each archipelago. */
import type { SiMapKind } from '@vortrix/sim';

export interface IsleLook {
  venue: string;
  /** island top (centre, rim), cliff bands top to bottom, under rock tip */
  top: string; topRim: string; cliff: string[]; tip: string;
  /** path / plaza stone, ruin stone, wood, roof / banner accents */
  stone: string; ruin: string; wood: string; accent: string; accent2: string;
  crystal: string;
  sky: { top: string; horizon: string; bottom: string; sun: string };
  fog: string; fogNear: number; fogFar: number;
  /** the void below: cloud sea / canyon floor / ice sea */
  sea: string; seaGlow: string; seaY: number;
  amb: number; ambColor: string; key: number; keyColor: string; keyPos: [number, number, number];
  hemiTop: string; hemiBottom: string; hemi: number;
  storm: string; storm2: string;
  grass: boolean; snow: boolean; sand: boolean;
}

export const LOOKS: Record<SiMapKind, IsleLook> = {
  'sky-archipelago': {
    venue: 'sky-archipelago',
    top: '#3f8f3a', topRim: '#62a844', cliff: ['#8a7356', '#6e5a46', '#55483e', '#3e3734'], tip: '#2c2a2e',
    stone: '#c8c2b2', ruin: '#d9d1bd', wood: '#7a5636', accent: '#3FA9FF', accent2: '#FFB23F', crystal: '#7fe0ff',
    sky: { top: '#2f7fd8', horizon: '#bfe4ff', bottom: '#f4fbff', sun: '#fff4d8' },
    fog: '#cfe8fb', fogNear: 520, fogFar: 2600,
    sea: '#f4f8ff', seaGlow: '#ffffff', seaY: -70,
    amb: 0.55, ambColor: '#dfefff', key: 2.3, keyColor: '#fff2dc', keyPos: [380, 520, 220],
    hemiTop: '#bfe0ff', hemiBottom: '#6a8a5a', hemi: 0.75,
    storm: '#7a4dff', storm2: '#3FA9FF',
    grass: true, snow: false, sand: false,
  },
  'desert-mesa': {
    venue: 'desert-mesa',
    top: '#d9a35e', topRim: '#e6b876', cliff: ['#c97a44', '#b0603a', '#9a5236', '#7c4430'], tip: '#5a3426',
    stone: '#e2c9a0', ruin: '#e8cf9e', wood: '#6a4630', accent: '#FFB23F', accent2: '#3FA9FF', crystal: '#ffcf6a',
    sky: { top: '#3a6fb8', horizon: '#f2c48c', bottom: '#f7dcb0', sun: '#ffe2a8' },
    fog: '#e9c597', fogNear: 420, fogFar: 2300,
    sea: '#b0683c', seaGlow: '#f0a860', seaY: -90,
    amb: 0.5, ambColor: '#ffe6c8', key: 2.6, keyColor: '#ffdcae', keyPos: [-420, 380, 260],
    hemiTop: '#ffe0b8', hemiBottom: '#8a5030', hemi: 0.7,
    storm: '#ff4d6d', storm2: '#FFB23F',
    grass: false, snow: false, sand: true,
  },
  'frozen-citadel': {
    venue: 'frozen-citadel',
    top: '#b2c1d3', topRim: '#c4d1e0', cliff: ['#8a9cb4', '#5e6f88', '#3e4c64', '#2a3448'], tip: '#1e2638',
    stone: '#c6d4e4', ruin: '#b8d6ee', wood: '#4a5466', accent: '#9FE8FF', accent2: '#B07CFF', crystal: '#8fe8ff',
    sky: { top: '#060c24', horizon: '#284a78', bottom: '#5a7aa8', sun: '#cfe6ff' },
    fog: '#20345a', fogNear: 380, fogFar: 2000,
    sea: '#a8c8e8', seaGlow: '#d8f0ff', seaY: -80,
    amb: 0.42, ambColor: '#bcd6ff', key: 1.2, keyColor: '#d8e8ff', keyPos: [300, 420, -260],
    hemiTop: '#a8c8ff', hemiBottom: '#3a4868', hemi: 0.55,
    storm: '#b07cff', storm2: '#5cf2a0',
    grass: false, snow: true, sand: false,
  },
};
