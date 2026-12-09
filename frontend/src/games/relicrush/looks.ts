/** Relic Rush venue looks per stage: sky, fog, light rig and the course palette (no React). */
import type { RrKind } from '@vortrix/sim';

export interface Look {
  sky: { top: string; hor: string; glow: string; stars: number };
  fog: string; fogNear: number; fogFar: number; bg: string;
  amb: number; ambColor: string; key: number; keyColor: string; rim: string; rimI: number; hemiTop: string; hemiBottom: string; env: number;
  /** course palette */
  deck: string; deckDark: string; grout: string; side: string; inlay: string; curb: string;
  low: string; high: string; block: string; accent: string; ground: [string, string, string];
  /** ground shader mode: 0 jungle floor, 1 dunes, 2 frozen lake, 3 cloud sea */
  groundMode: number;
  /** how far below the deck the ground lies */
  drop: number;
}

export const LOOKS: Record<RrKind, Look> = {
  jungle: {
    sky: { top: '#2f5c5a', hor: '#f0c27a', glow: '#ffd890', stars: 0 }, fog: '#4f6a52', fogNear: 120, fogFar: 520, bg: '#3d5848',
    amb: 0.55, ambColor: '#e8e2c0', key: 2.6, keyColor: '#ffdca0', rim: '#7fe0a8', rimI: 1.0, hemiTop: '#cfe6c0', hemiBottom: '#2a3020', env: 0.75,
    deck: '#9a9070', deckDark: '#6c6650', grout: '#3e4a32', side: '#575a42', inlay: '#5dffb0', curb: '#7c7a5c',
    low: '#6b4a2c', high: '#3f7a3a', block: '#857c62', accent: '#4FE08A', ground: ['#1d3326', '#2f4a2c', '#123a3c'], groundMode: 0, drop: 2.4,
  },
  desert: {
    sky: { top: '#2f6fd0', hor: '#f6d29a', glow: '#fff0c0', stars: 0 }, fog: '#e8c99a', fogNear: 150, fogFar: 620, bg: '#d9b68a',
    amb: 0.6, ambColor: '#fff0d8', key: 3.0, keyColor: '#fff0cc', rim: '#ff9a50', rimI: 1.0, hemiTop: '#ffe8c8', hemiBottom: '#7a4a28', env: 0.8,
    deck: '#c27a48', deckDark: '#93563a', grout: '#6e3e28', side: '#8a4c30', inlay: '#ffcf5a', curb: '#a86440',
    low: '#e0b070', high: '#b0663e', block: '#9a5a38', accent: '#FFB04A', ground: ['#d8a468', '#e8c088', '#b07a4a'], groundMode: 1, drop: 2.4,
  },
  ice: {
    sky: { top: '#06132a', hor: '#1f4a6a', glow: '#5ff0d8', stars: 0.8 }, fog: '#1a3550', fogNear: 110, fogFar: 480, bg: '#0e2238',
    amb: 0.5, ambColor: '#bfe0ff', key: 2.1, keyColor: '#d8f0ff', rim: '#5ff0d8', rimI: 1.4, hemiTop: '#a8d8ff', hemiBottom: '#14283c', env: 1.0,
    deck: '#a8d6f0', deckDark: '#6aa6cc', grout: '#3a6a8c', side: '#4a7a9a', inlay: '#7ff8ff', curb: '#8ec4e0',
    low: '#c8ecff', high: '#9ad8ff', block: '#7cc0ea', accent: '#7FE8FF', ground: ['#16324a', '#24506e', '#0c2236'], groundMode: 2, drop: 2.4,
  },
  sky: {
    sky: { top: '#231a52', hor: '#ff9a62', glow: '#ffd27a', stars: 0.35 }, fog: '#b07a8a', fogNear: 150, fogFar: 640, bg: '#6a4a78',
    amb: 0.5, ambColor: '#ffe6d8', key: 2.2, keyColor: '#ffd2a0', rim: '#a890ff', rimI: 1.2, hemiTop: '#ffd8c8', hemiBottom: '#4a3060', env: 0.9,
    deck: '#d4c9b6', deckDark: '#a8987e', grout: '#c8a860', side: '#9c90a8', inlay: '#ffd66a', curb: '#d8cfbc',
    low: '#f0e8d8', high: '#e8c060', block: '#b8a0ff', accent: '#FFD66A', ground: ['#ffe4ee', '#fff6f0', '#a888c4'], groundMode: 3, drop: 6,
  },
};
