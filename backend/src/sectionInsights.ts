/**
 * Read models for the player facing sections (Games, Leaderboards) that the plain list endpoints do not cover:
 *
 *  GET /api/sections/leaderboard?game=<id|all>&mode=<modeId|duel|ffa|team|all>&period=<all|30d|7d>&limit=<n>
 *    One ranked list with rank movement, the period record, rating change and a recent form strip per agent.
 *
 * Sources of truth
 *  - Current rating and all time W/L/D: the `ratings` table (one row per agent, game and mode).
 *  - Period W/L/D, rating change and form: `rating_history` (one row per rated match) joined with the match result. A
 *    match with no winning team is a draw, the same rule `finalizeMatch` uses when it updates `ratings`.
 *  - Movement: the list is rebuilt with every rating as it stood at the start of the window (all time: 7 days ago)
 *    from `rating_history`, and each agent's position then is compared with its position now. Agents with no rating
 *    at that moment have no previous rank (shown as new). All time views measure movement and rating change over the
 *    last 24 hours; 7 and 30 day views over their own window.
 *
 * When one agent has several rating rows in scope (overall, or a mode family such as every team mode) the agent's
 * rating is its best rating and its record is the sum of the rows.
 */
import { Router } from 'express';
import type { DB } from './db.js';
import { h, HttpError } from './util.js';
import { allGames, getGame, isChampionshipGame, type GameDef } from './games.js';
import { avatarOf } from './agents.js';

export type ModeFamily = 'duel' | 'ffa' | 'team';
export type Period = 'all' | '30d' | '7d';
type Outcome = 'W' | 'L' | 'D';

const DAY = 86_400_000;
const FAMILIES: readonly string[] = ['duel', 'ffa', 'team'];

/** Duel: two sides of one. Team: more than one agent per side. Free for all: three or more sides of one. */
export function modeFamily(m: { teams: number; perTeam: number }): ModeFamily {
  return m.perTeam > 1 ? 'team' : m.teams > 2 ? 'ffa' : 'duel';
}

/** Every (game, mode) pair in scope. `game` 'all' covers every listed game except the championships. */
function scope(game: string, mode: string): { game: string; mode: string }[] {
  const games: GameDef[] = game === 'all' ? allGames().filter((g) => !isChampionshipGame(g.id)) : [getGame(game)];
  const out: { game: string; mode: string }[] = [];
  for (const g of games) {
    for (const m of g.modes) {
      if (mode === 'all' || m.id === mode || (FAMILIES.includes(mode) && modeFamily(m) === mode)) out.push({ game: g.id, mode: m.id });
    }
  }
  if (!out.length && game !== 'all' && mode !== 'all' && !FAMILIES.includes(mode)) {
    throw new HttpError(400, `Unknown mode '${mode}' for ${game}`, 'UNKNOWN_MODE');
  }
  return out;
}

interface Acc {
  agentId: number; name: string; avatar: string; kind: string; ownerId: number | null; ownerName: string; isDemo: boolean;
  rating: number; bestGame: string; bestMode: string; games: number; wins: number; losses: number; draws: number;
  delta: number; form: Outcome[]; lastPlayedAt: string | null;
}

export function sectionLeaderboard(db: DB, q: { game?: string; mode?: string; period?: string; limit?: number; now?: Date }) {
  const game = q.game && q.game !== 'all' ? q.game : 'all';
  const mode = q.mode && q.mode !== 'all' ? q.mode : 'all';
  const period: Period = q.period === '7d' || q.period === '30d' ? q.period : 'all';
  const limit = Math.max(1, Math.min(500, Math.floor(Number(q.limit) || 100)));
  const now = q.now ?? new Date();
  const pairs = scope(game, mode);
  const empty = { game, mode, period, generatedAt: now.toISOString(), since: null as string | null, movementSince: null as string | null, total: 0, rows: [] as any[] };
  if (!pairs.length) return empty;
  const since = period === 'all' ? null : new Date(now.getTime() - (period === '7d' ? 7 : 30) * DAY).toISOString();
  const moveAt = since ?? new Date(now.getTime() - DAY).toISOString();
  const key = (g: string, m: string) => `${g}|${m}`;
  const inScope = new Set(pairs.map((p) => key(p.game, p.mode)));
  const games = [...new Set(pairs.map((p) => p.game))];
  const gm = games.map(() => '?').join(',');

  // ------------------------------------------------------------------ current ratings
  const rows = (db.prepare(
    `SELECT r.agent_id, r.game, r.mode, r.rating, r.games, r.wins, r.losses, r.draws, a.name, a.avatar, a.kind, a.owner_id, a.is_demo, u.display_name owner_name
       FROM ratings r JOIN agents a ON a.id = r.agent_id LEFT JOIN users u ON u.id = a.owner_id
      WHERE a.disabled = 0 AND a.deleted_at IS NULL AND r.games > 0 AND r.game IN (${gm})`).all(...games) as any[])
    .filter((r) => inScope.has(key(r.game, r.mode)));

  // ------------------------------------------------------------------ rated match history in scope (newest first)
  const hist = (db.prepare(
    `SELECT rh.id, rh.agent_id, rh.game, rh.mode, rh.after, rh.delta, rh.created_at,
            CASE WHEN m.winner_team IS NULL THEN 'D'
                 WHEN m.winner_team = (SELECT mp.team FROM match_participants mp WHERE mp.match_id = rh.match_id AND mp.agent_id = rh.agent_id LIMIT 1) THEN 'W'
                 ELSE 'L' END o
       FROM rating_history rh JOIN matches m ON m.id = rh.match_id
      WHERE rh.game IN (${gm}) ORDER BY rh.id DESC`).all(...games) as { id: number; agent_id: number; game: string; mode: string; after: number; delta: number; created_at: string; o: Outcome }[])
    .filter((x) => inScope.has(key(x.game, x.mode)));

  const acc = new Map<number, Acc>();
  for (const r of rows) {
    const cur = acc.get(r.agent_id);
    if (!cur) {
      acc.set(r.agent_id, {
        agentId: r.agent_id, name: r.name, avatar: avatarOf({ name: r.name, avatar: r.avatar }), kind: r.kind, ownerId: r.owner_id ?? null, ownerName: r.owner_name ?? 'Unclaimed agent', isDemo: !!r.is_demo,
        rating: r.rating, bestGame: r.game, bestMode: r.mode, games: r.games, wins: r.wins, losses: r.losses, draws: r.draws, delta: 0, form: [], lastPlayedAt: null,
      });
    } else {
      if (r.rating > cur.rating) { cur.rating = r.rating; cur.bestGame = r.game; cur.bestMode = r.mode; }
      cur.games += r.games; cur.wins += r.wins; cur.losses += r.losses; cur.draws += r.draws;
    }
  }

  // period figures (and the all time 24 hour rating change), form and last played
  const period_ = new Map<number, { games: number; wins: number; losses: number; draws: number }>();
  for (const x of hist) {
    const a = acc.get(x.agent_id);
    if (!a) continue;
    if (a.form.length < 10) a.form.push(x.o);
    a.lastPlayedAt ??= x.created_at;
    if (x.created_at >= moveAt) a.delta += x.delta;
    if (since && x.created_at >= since) {
      const p = period_.get(x.agent_id) ?? { games: 0, wins: 0, losses: 0, draws: 0 };
      p.games++; if (x.o === 'W') p.wins++; else if (x.o === 'L') p.losses++; else p.draws++;
      period_.set(x.agent_id, p);
    }
  }

  let list = [...acc.values()];
  if (since) {
    list = list.filter((a) => period_.has(a.agentId)).map((a) => ({ ...a, ...period_.get(a.agentId)! }));
  }
  const byRating = (x: { rating: number; games: number; agentId: number }, y: { rating: number; games: number; agentId: number }) => y.rating - x.rating || y.games - x.games || x.agentId - y.agentId;
  list.sort(byRating);

  // ------------------------------------------------------------------ movement: the same list as it stood at `moveAt`
  // rating per (agent, game, mode) at moveAt = `after` of the last rated match before it; rows with no history at all
  // (seeded or imported ratings) count as unchanged; rows whose history only starts after moveAt did not exist yet.
  const firstAfter = new Map<string, true>();
  const lastBefore = new Map<string, number>();
  for (const x of hist) {
    const k = `${x.agent_id}|${x.game}|${x.mode}`;
    if (x.created_at < moveAt) { if (!lastBefore.has(k)) lastBefore.set(k, x.after); } else firstAfter.set(k, true);
  }
  const ids = new Set(list.map((a) => a.agentId));
  const then = new Map<number, { rating: number; games: number; agentId: number }>();
  for (const r of rows) {
    if (!ids.has(r.agent_id)) continue;
    const k = `${r.agent_id}|${r.game}|${r.mode}`;
    const rating = lastBefore.has(k) ? lastBefore.get(k)! : firstAfter.has(k) ? null : r.rating;
    if (rating == null) continue;
    const cur = then.get(r.agent_id);
    if (!cur || rating > cur.rating) then.set(r.agent_id, { rating, games: r.games, agentId: r.agent_id });
  }
  const prevRank = new Map([...then.values()].sort(byRating).map((x, i) => [x.agentId, i + 1]));

  const total = list.length;
  return {
    game, mode, period, generatedAt: now.toISOString(), since, movementSince: moveAt, total,
    rows: list.slice(0, limit).map((a, i) => ({
      rank: i + 1, prevRank: prevRank.get(a.agentId) ?? null,
      agentId: a.agentId, name: a.name, avatar: a.avatar, kind: a.kind, ownerId: a.ownerId, ownerName: a.ownerName, isDemo: a.isDemo,
      rating: Math.round(a.rating), ratingDelta: Math.round(a.delta), bestGame: a.bestGame, bestMode: a.bestMode,
      games: a.games, wins: a.wins, losses: a.losses, draws: a.draws, winRate: a.games ? Math.round((a.wins / a.games) * 1000) / 1000 : 0,
      provisional: a.games < 10, form: a.form, lastPlayedAt: a.lastPlayedAt,
    })),
  };
}

export function sectionInsightsRouter(db: DB) {
  const r = Router();
  r.get('/sections/leaderboard', h((req, res) => {
    const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
    res.setHeader('Cache-Control', 'no-store');
    res.json(sectionLeaderboard(db, { game: s(req.query.game), mode: s(req.query.mode), period: s(req.query.period), limit: Number(req.query.limit) || undefined }));
  }));
  return r;
}
