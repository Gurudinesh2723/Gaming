/**
 * Player dashboard insights: one reconciled read model for the signed in player and every agent they own.
 *
 * Sources of truth
 *  - Money: the credit_tx ledger. Net P/L is the sum of the player's play ledger rows (match, ranked, challenge and
 *    tournament entries, payouts, prizes and refunds). Deposits, withdrawals and bonuses are not P/L.
 *  - Results: finished (status 'done', non benchmark) match_participants rows of the player's agents. A match with no
 *    winning team is a draw, the same rule as the agent aggregates on /agents/mine.
 *  - Ratings: the ratings table (best current) and rating_history (trend).
 *
 * Days are bucketed in the viewer's local time (`tz` = minutes east of UTC, what `-new Date().getTimezoneOffset()` gives).
 */
import { Router } from 'express';
import type { DB } from './db.js';
import { requireAuth, userOf } from './auth.js';
import { h } from './util.js';
import { ENTRY_FEE_AC } from './credits.js';

export const PLAY_KINDS = [
  'match_entry', 'match_payout', 'match_refund',
  'ranked_entry', 'ranked_win', 'ranked_refund',
  'challenge_stake', 'challenge_win', 'challenge_refund',
  'tournament_entry', 'tournament_prize', 'tournament_refund',
];
const PLAY_IN = PLAY_KINDS.map(() => '?').join(',');

type Outcome = 'W' | 'L' | 'D';
interface Tally { matches: number; wins: number; losses: number; draws: number }
const tally = (): Tally => ({ matches: 0, wins: 0, losses: 0, draws: 0 });
const rate = (t: Tally) => (t.matches ? Math.round((t.wins / t.matches) * 1000) / 1000 : null);

// The agent a ledger row belongs to is credit_tx.agent_ref (db.ts, same rule as the activity feed and the agent directory):
// match rows end in the agent id, tournament rows carry it after :entry: / :prize:.

const clampTz = (v: unknown) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && Math.abs(n) <= 14 * 60 ? n : 0;
};
const dayKey = (iso: string, tz: number) => new Date(new Date(iso).getTime() + tz * 60_000).toISOString().slice(0, 10);

function streakOf(list: Outcome[]) {
  if (!list.length) return null;
  let n = 0;
  for (const o of list) { if (o === list[0]) n++; else break; }
  return { kind: list[0] === 'W' ? 'win' : list[0] === 'L' ? 'loss' : 'draw', n } as const;
}
function bestWinStreak(newestFirst: Outcome[]) {
  let best = 0, cur = 0;
  for (const o of newestFirst) { cur = o === 'W' ? cur + 1 : 0; if (cur > best) best = cur; }
  return best;
}

export function playerInsights(db: DB, userId: number, opts: { tz?: unknown; now?: Date } = {}) {
  const tz = clampTz(opts.tz);
  const now = opts.now ?? new Date();
  const user = db.prepare('SELECT credits FROM users WHERE id = ?').get(userId) as { credits: number } | undefined;
  const balance = user?.credits ?? 0;
  const agents = db.prepare('SELECT id, name FROM agents WHERE owner_id = ? AND deleted_at IS NULL ORDER BY id').all(userId) as { id: number; name: string }[];
  const ids = agents.map((a) => a.id);
  const marks = ids.map(() => '?').join(',') || 'NULL';

  // ------------------------------------------------------------------ results (newest first)
  const results = db.prepare(
    `SELECT mp.agent_id agent, m.id match_id, m.game, m.kind, COALESCE(m.ended_at, m.started_at, m.created_at) at,
            CASE WHEN m.winner_team IS NULL THEN 'D' WHEN m.winner_team = mp.team THEN 'W' ELSE 'L' END o
       FROM match_participants mp JOIN matches m ON m.id = mp.match_id
      WHERE m.status = 'done' AND m.kind != 'benchmark' AND mp.agent_id IN (${marks})
      ORDER BY at DESC, m.id DESC`).all(...ids) as { agent: number; match_id: number; game: string; kind: string; at: string; o: Outcome }[];

  const totals = tally();
  const byGame = new Map<string, Tally & { net: number; lastAt: string | null }>();
  const byAgent = new Map<number, Tally & { net: number; form: Outcome[]; outcomes: Outcome[]; lastMatchAt: string | null; byGame: Record<string, Tally> }>();
  for (const a of agents) byAgent.set(a.id, { ...tally(), net: 0, form: [], outcomes: [], lastMatchAt: null, byGame: {} });
  const add = (t: Tally, o: Outcome) => { t.matches++; if (o === 'W') t.wins++; else if (o === 'L') t.losses++; else t.draws++; };
  const dayRes = new Map<string, Tally>();
  for (const r of results) {
    add(totals, r.o);
    const g = byGame.get(r.game) ?? { ...tally(), net: 0, lastAt: null };
    add(g, r.o); g.lastAt ??= r.at; byGame.set(r.game, g);
    const a = byAgent.get(r.agent)!;
    add(a, r.o); a.outcomes.push(r.o); if (a.form.length < 10) a.form.push(r.o); a.lastMatchAt ??= r.at;
    add((a.byGame[r.game] ??= tally()), r.o);
    const dk = dayKey(r.at, tz);
    add(dayRes.get(dk) ?? (dayRes.set(dk, tally()), dayRes.get(dk)!), r.o);
  }
  const outcomes = results.map((r) => r.o);

  // ------------------------------------------------------------------ ledger
  const play = db.prepare(
    `SELECT t.amount, t.kind, t.created_at at, t.ref, t.agent_ref agent,
            CASE WHEN t.ref LIKE 'match:%' THEN (SELECT game FROM matches WHERE id = CAST(substr(t.ref, 7) AS INTEGER))
                 WHEN t.ref LIKE 'tournament:%' THEN (SELECT game FROM tournaments WHERE id = CAST(substr(t.ref, 12) AS INTEGER)) END game
       FROM credit_tx t WHERE t.user_id = ? AND t.kind IN (${PLAY_IN}) ORDER BY t.id`).all(userId, ...PLAY_KINDS) as { amount: number; kind: string; at: string; ref: string | null; agent: number | null; game: string | null }[];
  let net = 0, earned = 0, spent = 0, tournamentsEntered = 0;
  const dayNet = new Map<string, number>();
  for (const t of play) {
    net += t.amount;
    if (t.amount > 0) earned += t.amount; else spent -= t.amount;
    if (t.kind === 'tournament_entry') tournamentsEntered++;
    const dk = dayKey(t.at, tz);
    dayNet.set(dk, (dayNet.get(dk) ?? 0) + t.amount);
    if (t.game) { const g = byGame.get(t.game) ?? { ...tally(), net: 0, lastAt: null }; g.net += t.amount; byGame.set(t.game, g); }
    if (t.agent && byAgent.has(t.agent)) byAgent.get(t.agent)!.net += t.amount;
  }

  // every ledger row (any kind): balance history and balance change windows
  const all = db.prepare('SELECT amount, balance_after, created_at at FROM credit_tx WHERE user_id = ? ORDER BY id').all(userId) as { amount: number; balance_after: number; at: string }[];
  const dayBal = new Map<string, number>();
  for (const r of all) dayBal.set(dayKey(r.at, tz), r.balance_after);
  const since = (ms: number) => { const cut = now.getTime() - ms; let s = 0; for (let i = all.length - 1; i >= 0 && new Date(all[i].at).getTime() > cut; i--) s += all[i].amount; return s; };
  const lastBalBefore = (ms: number) => { const cut = now.getTime() - ms; let b = 0; for (const r of all) { if (new Date(r.at).getTime() > cut) break; b = r.balance_after; } return b; };

  // ------------------------------------------------------------------ daily series (first activity day to today, gaps filled)
  const today = dayKey(now.toISOString(), tz);
  const firstSeen = [all[0]?.at, results[results.length - 1]?.at].filter(Boolean).map((x) => dayKey(x!, tz)).sort()[0] ?? today;
  const firstDay = firstSeen > today ? today : firstSeen; // the series always ends on (and includes) today
  const daily: { day: string; net: number; matches: number; wins: number; losses: number; draws: number; balance: number }[] = [];
  let bal = 0;
  for (let d = new Date(`${firstDay}T00:00:00Z`); ; d.setUTCDate(d.getUTCDate() + 1)) {
    const k = d.toISOString().slice(0, 10);
    if (k > today) break;
    if (dayBal.has(k)) bal = dayBal.get(k)!;
    const r = dayRes.get(k) ?? tally();
    daily.push({ day: k, net: dayNet.get(k) ?? 0, matches: r.matches, wins: r.wins, losses: r.losses, draws: r.draws, balance: bal });
    if (daily.length > 3660) break;
  }
  const window = (from: number, to: number) => {
    const slice = daily.slice(Math.max(0, daily.length - to), Math.max(0, daily.length - from));
    const t = slice.reduce((s, d) => ({ net: s.net + d.net, matches: s.matches + d.matches, wins: s.wins + d.wins, losses: s.losses + d.losses, draws: s.draws + d.draws }), { net: 0, matches: 0, wins: 0, losses: 0, draws: 0 });
    return { ...t, winRate: rate(t), days: slice.length };
  };

  // ------------------------------------------------------------------ ratings
  const ratingRows = db.prepare(`SELECT r.agent_id, r.game, r.mode, r.rating, r.games FROM ratings r WHERE r.agent_id IN (${marks}) ORDER BY r.rating DESC`).all(...ids) as { agent_id: number; game: string; mode: string; rating: number; games: number }[];
  const nameOf = new Map(agents.map((a) => [a.id, a.name]));
  const best = ratingRows[0] ? { rating: Math.round(ratingRows[0].rating), game: ratingRows[0].game, mode: ratingRows[0].mode, agentId: ratingRows[0].agent_id, agentName: nameOf.get(ratingRows[0].agent_id) ?? null } : null;
  const gameRating = new Map<string, number>();
  for (const r of ratingRows) if (!gameRating.has(r.game)) gameRating.set(r.game, Math.round(r.rating));
  const ratingTrend = (db.prepare(`SELECT agent_id, game, mode, after, delta, match_id, created_at FROM rating_history WHERE agent_id IN (${marks}) ORDER BY id DESC LIMIT 200`).all(...ids) as any[])
    .reverse().map((r) => ({ at: r.created_at as string, agentId: r.agent_id as number, game: r.game as string, mode: r.mode as string, rating: Math.round(r.after), delta: Math.round(r.delta * 10) / 10, matchId: r.match_id as number }));

  return {
    generatedAt: now.toISOString(), tz, entryFee: ENTRY_FEE_AC,
    balance, runway: ENTRY_FEE_AC > 0 ? Math.floor(balance / ENTRY_FEE_AC) : null,
    balanceChange: { h24: since(86_400_000), d7: since(7 * 86_400_000), balance24hAgo: lastBalBefore(86_400_000), balance7dAgo: lastBalBefore(7 * 86_400_000) },
    totals: { ...totals, winRate: rate(totals), net, earned, spent, tournamentsEntered, firstMatchAt: results[results.length - 1]?.at ?? null, lastMatchAt: results[0]?.at ?? null },
    streak: streakOf(outcomes), bestWinStreak: bestWinStreak(outcomes), form: outcomes.slice(0, 10),
    bestRating: best,
    windows: { last7: window(0, 7), prev7: window(7, 14), last30: window(0, 30) },
    daily,
    byGame: [...byGame.entries()].filter(([, g]) => g.matches || g.net).map(([game, g]) => ({ game, matches: g.matches, wins: g.wins, losses: g.losses, draws: g.draws, winRate: rate(g), net: g.net, lastAt: g.lastAt, rating: gameRating.get(game) ?? null }))
      .sort((a, b) => b.matches - a.matches || b.net - a.net),
    ratingTrend,
    agents: agents.map((a) => {
      const s = byAgent.get(a.id)!;
      return { id: a.id, name: a.name, matches: s.matches, wins: s.wins, losses: s.losses, draws: s.draws, winRate: rate(s), net: s.net, form: s.form, streak: streakOf(s.outcomes), bestWinStreak: bestWinStreak(s.outcomes), lastMatchAt: s.lastMatchAt, byGame: s.byGame };
    }),
  };
}

export type PlayerInsights = ReturnType<typeof playerInsights>;

export function playerInsightsRouter(db: DB) {
  const r = Router();
  r.get('/me/insights', requireAuth, h((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(playerInsights(db, userOf(req).id, { tz: req.query.tz }));
  }));
  return r;
}
