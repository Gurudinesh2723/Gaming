/** Freeze Line camera list (no three.js: imported by the page / HUD chunk). */
import type { CameraDef } from '../common/stage';

export const FREEZE_CAMERAS: CameraDef[] = [
  { id: 'auto', label: 'Director', short: 'TV', key: '1' },
  { id: 'tower', label: 'Sentinel view', short: 'Tower', key: '2' },
  { id: 'overview', label: 'Overview', short: 'Wide', key: '3' },
  { id: 'leader', label: 'Leader', short: 'Lead', key: '4' },
  { id: 'follow', label: 'Follow agent', short: 'Agent', key: '5' },
  { id: 'free', label: 'Free', short: 'Free', key: '6' },
];
