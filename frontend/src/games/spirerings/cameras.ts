/** Spire of Rings camera list (no three.js: imported by the page / HUD chunk). */
import type { CameraDef } from '../common/stage';

export const SPIRE_CAMERAS: CameraDef[] = [
  { id: 'auto', label: 'Director', short: 'TV', key: '1' },
  { id: 'overview', label: 'Overview', short: 'Wide', key: '2' },
  { id: 'spire', label: 'Featured spire', short: 'Spire', key: '3' },
  { id: 'follow', label: 'Follow agent', short: 'Agent', key: '4' },
  { id: 'free', label: 'Free', short: 'Free', key: '5' },
];
