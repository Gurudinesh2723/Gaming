/** Freeze Line per stage look: sky, fog, lights and field palette for the four venues. Pure data. */
import type { FlStageKind } from '@vortrix/sim';

export interface Look {
  venue: string;
  sky: { top: string; hor: string; glow: string; stars: number };
  bg: string; fog: string; fogNear: number; fogFar: number;
  amb: number; ambColor: string; key: number; keyColor: string; keyPos: [number, number, number];
  fill: string; hemiTop: string; hemiBottom: string; hemi: number;
  /** field palette: base, line, accent A, accent B */
  floor: [string, string, string, string];
  /** barrier body, barrier glow, pad glow */
  barrier: string; barrierGlow: string; pad: string;
  towerMetal: string; towerAccent: string;
  night: boolean; bloom: number; exposure: number;
}

export const LOOKS: Record<FlStageKind, Look> = {
  neon: {
    venue: 'neon-boulevard',
    sky: { top: '#03020a', hor: '#2a0c3a', glow: '#ff3dcb', stars: 0.3 },
    bg: '#07051a', fog: '#120a26', fogNear: 120, fogFar: 520,
    amb: 0.5, ambColor: '#b8b0ff', key: 1.6, keyColor: '#f0e6ff', keyPos: [-40, 70, 30],
    fill: '#3df5c8', hemiTop: '#7a5cff', hemiBottom: '#2a0c3a', hemi: 0.5,
    floor: ['#0a0b14', '#3df5c8', '#ff3dcb', '#ffd25a'],
    barrier: '#1c1f2e', barrierGlow: '#ff3dcb', pad: '#3df5c8',
    towerMetal: '#9aa2b8', towerAccent: '#ff3dcb', night: true, bloom: 0.85, exposure: 1.0,
  },
  cherry: {
    venue: 'cherry-courtyard',
    sky: { top: '#7a7e9a', hor: '#f4dde2', glow: '#fff0f4', stars: 0 },
    bg: '#e6d6dc', fog: '#e8dbe0', fogNear: 70, fogFar: 380,
    amb: 0.85, ambColor: '#fff0f4', key: 2.0, keyColor: '#fff4ea', keyPos: [50, 60, -30],
    fill: '#ffb8cc', hemiTop: '#ffeef2', hemiBottom: '#6a5048', hemi: 0.9,
    floor: ['#a39a8e', '#e8e0d2', '#ff9ab8', '#5a6a48'],
    barrier: '#7a7268', barrierGlow: '#ffd8a0', pad: '#ff7aa8',
    towerMetal: '#6a5a52', towerAccent: '#ff9ab8', night: false, bloom: 0.45, exposure: 0.95,
  },
  salt: {
    venue: 'salt-mirage',
    sky: { top: '#2a6ac8', hor: '#f6efe0', glow: '#fff6d8', stars: 0 },
    bg: '#cfe0f2', fog: '#f2eadc', fogNear: 160, fogFar: 700,
    amb: 0.9, ambColor: '#fff8ea', key: 2.6, keyColor: '#fff6e0', keyPos: [60, 90, 40],
    fill: '#a8c8ff', hemiTop: '#bcd8ff', hemiBottom: '#e8dcc4', hemi: 1.0,
    floor: ['#ece6da', '#ffffff', '#f5c542', '#c8b89a'],
    barrier: '#e8e2d8', barrierGlow: '#f5c542', pad: '#2a8cff',
    towerMetal: '#c8c0b0', towerAccent: '#f5c542', night: false, bloom: 0.4, exposure: 0.88,
  },
  orbital: {
    venue: 'orbital-deck',
    sky: { top: '#010208', hor: '#0a1430', glow: '#7fc0ff', stars: 1 },
    bg: '#02040c', fog: '#04070f', fogNear: 200, fogFar: 900,
    amb: 0.45, ambColor: '#b0c8ff', key: 1.8, keyColor: '#ffe8d0', keyPos: [-80, 40, 60],
    fill: '#3df5c8', hemiTop: '#5a8aff', hemiBottom: '#0a1020', hemi: 0.45,
    floor: ['#2a303c', '#7fc0ff', '#3df5c8', '#ffb020'],
    barrier: '#3a4250', barrierGlow: '#ffb020', pad: '#3df5c8',
    towerMetal: '#c9ced8', towerAccent: '#3df5c8', night: true, bloom: 0.8, exposure: 1.0,
  },
};

export const STAGE_INDEX: FlStageKind[] = ['neon', 'cherry', 'salt', 'orbital'];
