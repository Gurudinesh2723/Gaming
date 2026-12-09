/** Fleet Strike camera list (no three.js: imported by the page / HUD chunk). */
import type { CameraDef } from '../common/stage';

export const FLEETSTRIKE_CAMERAS: CameraDef[] = [
  { id: 'auto', label: 'Director', short: 'TV', key: '1' },
  { id: 'table', label: 'Command table', short: 'Wide', key: '2' },
  { id: 'target', label: 'Target grid', short: 'Target', key: '3' },
  { id: 'top', label: 'Overhead', short: 'Top', key: '4' },
  { id: 'free', label: 'Free', short: 'Free', key: '5' },
];
