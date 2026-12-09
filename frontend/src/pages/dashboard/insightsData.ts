/** Player insights read model (GET /api/me/insights): reconciled totals, daily series, per game and per agent figures. */
import { usePoll } from '../../lib/arena';

export type Outcome = 'W' | 'L' | 'D';
export interface Tally { matches: number; wins: number; losses: number; draws: number }
export interface Window extends Tally { net: number; winRate: number | null; days: number }
export interface Day extends Tally { day: string; net: number; balance: number }
export interface Streak { kind: 'win' | 'loss' | 'draw'; n: number }
export interface GameRow extends Tally { game: string; winRate: number | null; net: number; lastAt: string | null; rating: number | null }
export interface RatingPoint { at: string; agentId: number; game: string; mode: string; rating: number; delta: number; matchId: number }
export interface AgentInsight extends Tally { id: number; name: string; winRate: number | null; net: number; form: Outcome[]; streak: Streak | null; bestWinStreak: number; lastMatchAt: string | null; byGame: Record<string, Tally> }
export interface Insights {
  generatedAt: string; tz: number; entryFee: number; balance: number; runway: number | null;
  balanceChange: { h24: number; d7: number; balance24hAgo: number; balance7dAgo: number };
  totals: Tally & { winRate: number | null; net: number; earned: number; spent: number; tournamentsEntered: number; firstMatchAt: string | null; lastMatchAt: string | null };
  streak: Streak | null; bestWinStreak: number; form: Outcome[];
  bestRating: { rating: number; game: string; mode: string; agentId: number; agentName: string | null } | null;
  windows: { last7: Window; prev7: Window; last30: Window };
  daily: Day[]; byGame: GameRow[]; ratingTrend: RatingPoint[]; agents: AgentInsight[];
}

export function useInsights(enabled = true) {
  const tz = -new Date().getTimezoneOffset();
  return usePoll<Insights>(enabled ? `/me/insights?tz=${tz}` : null, 30000);
}

/** Percent from a 0..1 rate, one decimal below 10 %, whole numbers above. */
export const pct = (r: number | null | undefined) => (r == null ? null : r * 100 < 10 && r > 0 ? Math.round(r * 1000) / 10 : Math.round(r * 100));

/** Last `n` days of the series, padded at the front with empty days so a short history still spans the period. */
export function lastDays(daily: Day[], n: number): (Day & { empty?: boolean })[] {
  const out: (Day & { empty?: boolean })[] = daily.slice(-n);
  if (out.length >= n) return out;
  const first = out[0]?.day ?? new Date().toISOString().slice(0, 10);
  const pad: (Day & { empty?: boolean })[] = [];
  for (let i = n - out.length; i > 0; i--) {
    const d = new Date(`${first}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - i);
    pad.push({ day: d.toISOString().slice(0, 10), net: 0, matches: 0, wins: 0, losses: 0, draws: 0, balance: 0, empty: true });
  }
  return [...pad, ...out];
}

export const dayFmt = (day: string, opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { ...opts, timeZone: 'UTC' });
