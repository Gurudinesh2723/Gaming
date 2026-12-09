/** Storm Isle camera list (no three.js: imported by the page / HUD chunk). */
import type { CameraDef } from '../common/stage';

export const STORM_CAMERAS: CameraDef[] = [
  { id: 'auto', label: 'Director', short: 'TV', key: '1' },
  { id: 'overview', label: 'Overview', short: 'Wide', key: '2' },
  { id: 'circle', label: 'Storm circle', short: 'Zone', key: '3' },
  { id: 'leader', label: 'Kill leader', short: 'Lead', key: '4' },
  { id: 'follow', label: 'Follow agent', short: 'Agent', key: '5' },
  { id: 'free', label: 'Free', short: 'Free', key: '6' },
];
