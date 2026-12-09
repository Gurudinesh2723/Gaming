/** Core Run camera list (no three.js: imported by the page / HUD chunk). */
import type { CameraDef } from '../common/stage';

export const CORERUN_CAMERAS: CameraDef[] = [
  { id: 'auto', label: 'Director', short: 'TV', key: '1' },
  { id: 'top', label: 'Overhead', short: 'Top', key: '2' },
  { id: 'pawn', label: 'Follow pawn', short: 'Pawn', key: '3' },
  { id: 'low', label: 'Low angle', short: 'Low', key: '4' },
  { id: 'free', label: 'Free', short: 'Free', key: '5' },
];
