/** Quad Drop camera list (no three.js: imported by the page / HUD chunk). */
import type { CameraDef } from '../common/stage';

export const QUADDROP_CAMERAS: CameraDef[] = [
  { id: 'auto', label: 'Director', short: 'TV', key: '1' },
  { id: 'front', label: 'Front', short: 'Front', key: '2' },
  { id: 'close', label: 'Last move', short: 'Close', key: '3' },
  { id: 'orbit', label: 'Orbit', short: 'Orbit', key: '4' },
  { id: 'free', label: 'Free', short: 'Free', key: '5' },
];
