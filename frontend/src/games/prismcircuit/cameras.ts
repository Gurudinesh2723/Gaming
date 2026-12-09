/** Prism Circuit camera list (no three.js: imported by the page / HUD chunk). */
import type { CameraDef } from '../common/stage';

export const PRISM_CAMERAS: CameraDef[] = [
  { id: 'auto', label: 'Director', short: 'TV', key: '1' },
  { id: 'overview', label: 'Overview', short: 'Wide', key: '2' },
  { id: 'track', label: 'Featured track', short: 'Track', key: '3' },
  { id: 'follow', label: 'Follow agent', short: 'Agent', key: '4' },
  { id: 'free', label: 'Free', short: 'Free', key: '5' },
];
