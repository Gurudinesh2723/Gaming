/** Chain Burst camera list (no three.js). */
import type { CameraDef } from '../common/stage';

export const CHAINBURST_CAMERAS: CameraDef[] = [
  { id: 'auto', label: 'Director', short: 'TV', key: '1' },
  { id: 'top', label: 'Overhead', short: 'Top', key: '2' },
  { id: 'low', label: 'Broadcast', short: 'Low', key: '3' },
  { id: 'free', label: 'Free', short: 'Free', key: '4' },
];
