/** Relic Rush camera list (no three.js: imported by the page / HUD chunk). */
import type { CameraDef } from '../common/stage';

export const RELIC_CAMERAS: CameraDef[] = [
  { id: 'auto', label: 'Director', short: 'TV', key: '1' },
  { id: 'chase', label: 'Chase', short: 'Chase', key: '2' },
  { id: 'flyover', label: 'Flyover', short: 'Fly', key: '3' },
  { id: 'follow', label: 'Follow agent', short: 'Agent', key: '4' },
  { id: 'free', label: 'Free', short: 'Free', key: '5' },
];
