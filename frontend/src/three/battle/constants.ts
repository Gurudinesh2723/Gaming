/** Battle constants shared by HUD/pages and the 3D stage. No three.js imports (keeps HUD chunks light). */
export const TEAM_COLORS = ['#2478FF', '#FF632D', '#D9AD59', '#3FC7B4', '#C8D0DC'];
export function teamColor(team: number) { return TEAM_COLORS[team % TEAM_COLORS.length]; }

export type CameraMode = 'broadcast' | 'overview' | 'follow' | 'combat' | 'cinematic' | 'free';
export const CAMERA_MODES: { id: CameraMode; label: string; key: string }[] = [
  { id: 'broadcast', label: 'Broadcast', key: '1' },
  { id: 'overview', label: 'Overview', key: '2' },
  { id: 'follow', label: 'Follow', key: '3' },
  { id: 'combat', label: 'Combat', key: '4' },
  { id: 'cinematic', label: 'Cinematic', key: '5' },
  { id: 'free', label: 'Free', key: '6' },
];
