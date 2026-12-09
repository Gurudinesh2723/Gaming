/** Defensive field pickers for leaderboard / profile rows (backend shapes may vary slightly). */
export function pickId(r: any): string | null {
  if (!r) return null;
  // leaderboard/standings rows from the API nest the person as `player: {id, displayName, city}`
  const v = r.playerId ?? r.player?.id ?? r.agentId ?? r.userId ?? r.id;
  return v === undefined || v === null ? null : String(v);
}
export function pickName(r: any): string {
  if (!r) return 'N/A';
  return r.displayName ?? r.player?.displayName ?? r.name ?? r.playerName ?? r.agentName ?? 'Unnamed';
}
export function pickCity(r: any): string | null {
  if (!r) return null;
  return r.cityName ?? r.player?.city ?? r.city ?? null;
}
export function num(v: any, d = 0): number {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : d;
}
