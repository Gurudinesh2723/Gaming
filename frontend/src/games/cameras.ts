/** Camera lists per game (no three.js: imported by the page / HUD chunk). */
import type { CameraDef } from './common/stage';

export const SPIN_CAMERAS: CameraDef[] = [
  { id: 'broadcast', label: 'Broadcast', short: 'TV', key: '1' },
  { id: 'overview', label: 'Overview', short: 'Top', key: '2' },
  { id: 'follow', label: 'Follow', short: 'Follow', key: '3' },
  { id: 'combat', label: 'Combat', short: 'Fight', key: '4' },
  { id: 'cinematic', label: 'Cinematic', short: 'Cine', key: '5' },
  { id: 'free', label: 'Free', short: 'Free', key: '6' },
];

export const SMASH_CAMERAS: CameraDef[] = [
  { id: 'auto', label: 'Director', short: 'TV', key: '1' },
  { id: 'broadcast', label: 'Broadcast', short: 'Wide', key: '2' },
  { id: 'follow', label: 'Follow car', short: 'Chase', key: '3' },
  { id: 'impact', label: 'Impact cam', short: 'Hits', key: '4' },
  { id: 'cinematic', label: 'Cinematic', short: 'Cine', key: '5' },
  { id: 'overview', label: 'Overview', short: 'Top', key: '6' },
  { id: 'free', label: 'Free', short: 'Free', key: '7' },
];

export const KNOCKOUT_CAMERAS: CameraDef[] = [
  { id: 'auto', label: 'Director', short: 'TV', key: '1' },
  { id: 'broadcast', label: 'Broadcast', short: 'Side', key: '2' },
  { id: 'ringside', label: 'Ringside', short: 'Low', key: '3' },
  { id: 'shoulder', label: 'Over shoulder', short: 'POV', key: '4' },
  { id: 'overhead', label: 'Overhead', short: 'Top', key: '5' },
  { id: 'free', label: 'Free', short: 'Free', key: '6' },
];

export const STACKDOWN_CAMERAS: CameraDef[] = [
  { id: 'table', label: 'Director', short: 'TV', key: '1' },
  { id: 'top', label: 'Overhead', short: 'Top', key: '2' },
  { id: 'seat', label: 'Follow seat', short: 'Seat', key: '3' },
  { id: 'free', label: 'Free', short: 'Free', key: '4' },
];

export const CHESS_CAMERAS: CameraDef[] = [
  { id: 'auto', label: 'Director', short: 'TV', key: '1' },
  { id: 'broadcast', label: 'Broadcast', short: 'Wide', key: '2' },
  { id: 'top', label: 'Overhead', short: 'Top', key: '3' },
  { id: 'player', label: 'Player view', short: 'POV', key: '4' },
  { id: 'free', label: 'Free', short: 'Free', key: '5' },
];

export const DOTS_CAMERAS: CameraDef[] = [
  { id: 'auto', label: 'Director', short: 'TV', key: '1' },
  { id: 'top', label: 'Overhead', short: 'Top', key: '2' },
  { id: 'low', label: 'Low angle', short: 'Low', key: '3' },
  { id: 'free', label: 'Free', short: 'Free', key: '4' },
];

export const TURBO_CAMERAS: CameraDef[] = [
  { id: 'auto', label: 'Director', short: 'TV', key: '1' },
  { id: 'broadcast', label: 'Trackside', short: 'Side', key: '2' },
  { id: 'chase', label: 'Chase', short: 'Chase', key: '3' },
  { id: 'onboard', label: 'Onboard', short: 'POV', key: '4' },
  { id: 'overhead', label: 'Overhead', short: 'Top', key: '5' },
  { id: 'free', label: 'Free', short: 'Free', key: '6' },
];

export const TANKRIOT_CAMERAS: CameraDef[] = [
  { id: 'auto', label: 'Director', short: 'TV', key: '1' },
  { id: 'wide', label: 'Battlefield', short: 'Wide', key: '2' },
  { id: 'shell', label: 'Shell cam', short: 'Shell', key: '3' },
  { id: 'follow', label: 'Follow tank', short: 'Tank', key: '4' },
  { id: 'free', label: 'Free', short: 'Free', key: '5' },
];

export const CRICKET_CAMERAS: CameraDef[] = [
  { id: 'auto', label: 'Director', short: 'TV', key: '1' },
  { id: 'end', label: 'End on', short: 'End', key: '2' },
  { id: 'side', label: 'Square on', short: 'Side', key: '3' },
  { id: 'ball', label: 'Ball cam', short: 'Ball', key: '4' },
  { id: 'aerial', label: 'Aerial', short: 'Air', key: '5' },
  { id: 'free', label: 'Free', short: 'Free', key: '6' },
];

export const POKER_CAMERAS: CameraDef[] = [
  { id: 'table', label: 'Director', short: 'TV', key: '1' },
  { id: 'top', label: 'Overhead', short: 'Top', key: '2' },
  { id: 'seat', label: 'Follow seat', short: 'Seat', key: '3' },
  { id: 'free', label: 'Free', short: 'Free', key: '4' },
];

export const ESCAPE_CAMERAS: CameraDef[] = [
  { id: 'auto', label: 'Director', short: 'TV', key: '1' },
  { id: 'leader', label: 'Race leader', short: 'Lead', key: '2' },
  { id: 'overview', label: 'Overview', short: 'Top', key: '3' },
  { id: 'follow', label: 'Follow operative', short: 'Agent', key: '4' },
  { id: 'free', label: 'Free', short: 'Free', key: '5' },
];

export const CHAOSGAMES_CAMERAS: CameraDef[] = [
  { id: 'auto', label: 'Director', short: 'TV', key: '1' },
  { id: 'overview', label: 'Overview', short: 'Top', key: '2' },
  { id: 'follow', label: 'Follow runner', short: 'Runner', key: '3' },
  { id: 'free', label: 'Free', short: 'Free', key: '4' },
];

export const SURVIVAL_CAMERAS: CameraDef[] = [
  { id: 'auto', label: 'Director', short: 'TV', key: '1' },
  { id: 'overview', label: 'Overview', short: 'Top', key: '2' },
  { id: 'follow', label: 'Follow agent', short: 'Agent', key: '3' },
  { id: 'free', label: 'Free', short: 'Free', key: '4' },
];

export const KART_CAMERAS: CameraDef[] = [
  { id: 'auto', label: 'Director', short: 'TV', key: '1' },
  { id: 'leader', label: 'Chase the leader', short: 'Lead', key: '2' },
  { id: 'overview', label: 'Overview', short: 'Top', key: '3' },
  { id: 'follow', label: 'Follow kart', short: 'Kart', key: '4' },
  { id: 'free', label: 'Free', short: 'Free', key: '5' },
];

export const CHAOSRUN_CAMERAS: CameraDef[] = [
  { id: 'auto', label: 'Director', short: 'TV', key: '1' },
  { id: 'leader', label: 'Race leader', short: 'Lead', key: '2' },
  { id: 'overview', label: 'Overview', short: 'Top', key: '3' },
  { id: 'follow', label: 'Follow runner', short: 'Runner', key: '4' },
  { id: 'free', label: 'Free', short: 'Free', key: '5' },
];
