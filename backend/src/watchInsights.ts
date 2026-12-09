/**
 * Read models for the two spectator hubs that the plain list endpoints do not cover:
 *
 *  GET /api/watch/board?recent=<n>
 *    The live board: every running match (from the orchestrator) with its tournament name, a typical length for its game
 *    and mode (median of recent finished matches) and whether the signed in player's agents are in it; board totals
 *    (matches, agents, spectators, games); figures for the last 24 hours; and the most recent finished matches.
 *
 *  GET /api/championships/hub
 *    One summary per championship format (Survival Crown, Chaos Games, Escape Protocol: recurring tournaments of four
 *    stage matches) with its live event and standings, the next event open for entry, live matches, past champions and
 *    the agents with most titles; and the signed in player's entries in all of them.
 *
 * Sources of truth: `matches` / `match_participants` (results, owners), the orchestrator's live list (viewers, clock),
 * `tournaments` / `tournament_entries` (events, places, prizes). Nothing is estimated
 * except `expectedSec`, which is labelled as a typical length and is null when there is no history.
 */
import { Router } from 'express';
import type { DB } from './db.js';
import { h } from './util.js';
import { maybeUser } from './auth.js';
import { CHAMPIONSHIP_GAME_IDS, getGame } from './games.js';
import { listMatches } from './matches.js';
import type { Orchestrator } from './orchestrator.js';
import type { Tournaments } from './tournaments.js';

const DAY = 86_400_000;
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const nameOfGame = (g: string) => { try { return getGame(g).name; } catch { return g; } };

/** Match ids (of the given set) where one of the user's agents plays. */
function mineAmong(db: DB, userId: number | null, ids: number[]): Set<number> {
  if (!userId || !ids.length) return new Set();
  const rows = db.prepare(`SELECT DISTINCT mp.match_id id FROM match_participants mp
      WHERE mp.match_id IN (${ids.map(() => '?').join(',')}) AND (mp.owner_id = ? OR mp.agent_id IN (SELECT id FROM agents WHERE owner_id = ?))`).all(...ids, userId, userId) as { id: number }[];
  return new Set(rows.map((r) => r.id));
}

function tournamentNames(db: DB, ids: (number | null | undefined)[]): Map<number, string> {
  const u = [...new Set(ids.filter((x): x is number => typeof x === 'number'))];
  if (!u.length) return new Map();
  const rows = db.prepare(`SELECT id, name FROM tournaments WHERE id IN (${u.map(() => '?').join(',')})`).all(...u) as { id: number; name: string }[];
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** Median finished length (seconds) per game and mode, from the last 40 finished matches of each pair; game wide as a fallback. */
function typicalLengths(db: DB, pairs: { game: string; mode: string }[]) {
  const out = new Map<string, number | null>();
  const q = db.prepare(`SELECT json_extract(result, '$.duration') d FROM matches WHERE status = 'done' AND game = ? AND mode = ? AND result IS NOT NULL ORDER BY id DESC LIMIT 40`);
  const qg = db.prepare(`SELECT json_extract(result, '$.duration') d FROM matches WHERE status = 'done' AND game = ? AND result IS NOT NULL ORDER BY id DESC LIMIT 40`);
  for (const p of pairs) {
    const k = `${p.game}|${p.mode}`;
    if (out.has(k)) continue;
    let ds = (q.all(p.game, p.mode) as { d: number | null }[]).map((r) => Number(r.d)).filter((x) => Number.isFinite(x) && x > 0);
    if (ds.length < 3) ds = (qg.all(p.game) as { d: number | null }[]).map((r) => Number(r.d)).filter((x) => Number.isFinite(x) && x > 0);
    const m = median(ds);
    out.set(k, m == null ? null : Math.round(m));
  }
  return out;
}

export function watchBoard(db: DB, orch: Pick<Orchestrator, 'list'>, q: { userId?: number | null; recent?: number; now?: Date }) {
  const now = q.now ?? new Date();
  const userId = q.userId ?? null;
  const live = orch.list();
  const recentN = Math.max(0, Math.min(60, Math.floor(Number(q.recent ?? 24))));
  const recent = recentN ? listMatches(db, { limit: recentN }) : [];
  const names = tournamentNames(db, [...live.map((l) => l.tournamentId), ...recent.map((m) => m.tournamentId)]);
  const mine = mineAmong(db, userId, [...live.map((l) => l.id), ...recent.map((m) => m.id)]);
  const typical = typicalLengths(db, live.map((l) => ({ game: l.game, mode: l.mode })));

  const agents = new Set<string>();
  let house = 0, spectators = 0;
  const byGame: Record<string, number> = {};
  for (const l of live) {
    spectators += Number(l.viewers) || 0;
    byGame[l.game] = (byGame[l.game] ?? 0) + 1;
    for (const p of l.participants) { if (p.agentId != null) agents.add(String(p.agentId)); else house++; }
  }
  const since = new Date(now.getTime() - DAY).toISOString();
  const day = db.prepare(`SELECT COUNT(*) n FROM matches WHERE status = 'done' AND kind != 'benchmark' AND COALESCE(ended_at, created_at) >= ?`).get(since) as { n: number };
  const dayAgents = db.prepare(`SELECT COUNT(DISTINCT mp.agent_id) n FROM match_participants mp JOIN matches m ON m.id = mp.match_id
      WHERE m.status = 'done' AND m.kind != 'benchmark' AND mp.agent_id IS NOT NULL AND COALESCE(m.ended_at, m.created_at) >= ?`).get(since) as { n: number };

  return {
    generatedAt: now.toISOString(),
    live: live.map((l) => ({
      ...l,
      status: 'live',
      tournamentName: l.tournamentId != null ? names.get(l.tournamentId) ?? null : null,
      expectedSec: typical.get(`${l.game}|${l.mode}`) ?? null,
      mine: mine.has(l.id),
    })),
    totals: { matches: live.length, agents: agents.size, houseSeats: house, spectators, games: Object.keys(byGame).length, byGame },
    last24h: { finished: day.n, agents: dayAgents.n },
    recent: recent.map((m) => ({ ...m, tournamentName: m.tournamentId != null ? names.get(m.tournamentId) ?? null : null, mine: mine.has(m.id) })),
  };
}

/* ------------------------------------------------------------------ championships */
const STANDINGS_TOP = 8;

function ownerNames(db: DB, ids: (number | null)[]) {
  const u = [...new Set(ids.filter((x): x is number => typeof x === 'number'))];
  if (!u.length) return new Map<number, string>();
  const rows = db.prepare(`SELECT id, display_name n FROM users WHERE id IN (${u.map(() => '?').join(',')})`).all(...u) as { id: number; n: string }[];
  return new Map(rows.map((r) => [r.id, r.n]));
}

function standingsOf(db: DB, tid: number, limit = STANDINGS_TOP) {
  const rows = db.prepare(`SELECT e.id, e.agent_id, e.name, e.owner_id, e.points, e.wins, e.losses, e.draws, e.place, e.prize, e.status
      FROM tournament_entries e WHERE e.tournament_id = ? AND e.status != 'withdrawn'
      ORDER BY COALESCE(e.place, 999), e.points DESC, e.wins DESC, e.seed, e.id LIMIT ?`).all(tid, limit) as any[];
  const owners = ownerNames(db, rows.map((r) => r.owner_id ?? null));
  return rows.map((r, i) => ({
    rank: r.place ?? i + 1, entryId: r.id, agentId: r.agent_id ?? null, name: r.name, ownerId: r.owner_id ?? null, ownerName: r.owner_id ? owners.get(r.owner_id) ?? null : null,
    house: !r.agent_id, points: r.points, wins: r.wins, losses: r.losses, draws: r.draws, place: r.place ?? null, prize: r.prize ?? 0, status: r.status,
  }));
}

export function championshipHub(db: DB, tournaments: Pick<Tournaments, 'summary'>, orch: Pick<Orchestrator, 'list'>, q: { userId?: number | null; now?: Date }) {
  const now = q.now ?? new Date();
  const userId = q.userId ?? null;
  const live = orch.list();

  const formats = CHAMPIONSHIP_GAME_IDS.map((game) => {
    const liveRow = db.prepare("SELECT * FROM tournaments WHERE game = ? AND status = 'live' ORDER BY started_at DESC, id DESC LIMIT 1").get(game) as any;
    const nextRow = db.prepare("SELECT * FROM tournaments WHERE game = ? AND status = 'signup' ORDER BY starts_at ASC, id ASC LIMIT 1").get(game) as any;
    const counts = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(prize_pool), 0) pool FROM tournaments WHERE game = ? AND status = 'completed'`).get(game) as { n: number; pool: number };
    const paid = db.prepare(`SELECT COALESCE(SUM(e.prize), 0) s FROM tournament_entries e JOIN tournaments t ON t.id = e.tournament_id WHERE t.game = ? AND t.status = 'completed'`).get(game) as { s: number };
    const champRows = db.prepare(`SELECT t.id tid, t.name tname, t.completed_at, t.prize_pool, e.agent_id, e.name, e.owner_id, e.prize, e.points,
          (SELECT COUNT(*) FROM tournament_entries x WHERE x.tournament_id = t.id AND x.status != 'withdrawn') field,
          (SELECT x.name FROM tournament_entries x WHERE x.tournament_id = t.id AND x.place = 2 AND x.status != 'withdrawn' ORDER BY x.id LIMIT 1) runner_up
        FROM tournaments t JOIN tournament_entries e ON e.tournament_id = t.id AND e.place = 1 AND e.status != 'withdrawn'
        WHERE t.game = ? AND t.status = 'completed' ORDER BY t.completed_at DESC, t.id DESC LIMIT 10`).all(game) as any[];
    const titleRows = db.prepare(`SELECT e.agent_id, MAX(e.name) name, MAX(e.owner_id) owner_id, COUNT(*) titles, COALESCE(SUM(e.prize), 0) prize
        FROM tournament_entries e JOIN tournaments t ON t.id = e.tournament_id
        WHERE t.game = ? AND t.status = 'completed' AND e.place = 1 AND e.agent_id IS NOT NULL GROUP BY e.agent_id ORDER BY titles DESC, prize DESC, e.agent_id LIMIT 5`).all(game) as any[];
    const owners = ownerNames(db, [...champRows, ...titleRows].map((r) => r.owner_id ?? null));
    const matches = live.filter((l) => l.game === game);
    return {
      game, name: nameOfGame(game),
      live: liveRow ? { ...tournaments.summary(liveRow), standings: standingsOf(db, liveRow.id) } : null,
      next: nextRow ? tournaments.summary(nextRow) : null,
      liveMatches: matches.map((l) => ({ id: l.id, mode: l.mode, tournamentId: l.tournamentId, startedAt: l.startedAt, elapsed: l.elapsed, viewers: l.viewers, field: l.participants.length })),
      viewers: matches.reduce((s, l) => s + (Number(l.viewers) || 0), 0),
      completed: counts.n, poolsAwarded: counts.pool, prizePaid: paid.s,
      champions: champRows.map((r) => ({ tournamentId: r.tid, tournamentName: r.tname, completedAt: r.completed_at, prizePool: r.prize_pool, agentId: r.agent_id ?? null, name: r.name, house: !r.agent_id, ownerName: r.owner_id ? owners.get(r.owner_id) ?? null : null, prize: r.prize ?? 0, points: r.points ?? 0, field: r.field ?? 0, runnerUp: r.runner_up ?? null })),
      mostTitles: titleRows.map((r) => ({ agentId: r.agent_id, name: r.name, ownerName: r.owner_id ? owners.get(r.owner_id) ?? null : null, titles: r.titles, prize: r.prize })),
    };
  });

  let myEntries: any[] = [];
  if (userId) {
    const ids = CHAMPIONSHIP_GAME_IDS;
    myEntries = (db.prepare(`SELECT t.id tid, t.game, t.name tname, t.status tstatus, t.starts_at, t.completed_at, t.current_round, t.total_rounds,
          e.agent_id, e.name, e.points, e.wins, e.place, e.prize, e.status
        FROM tournament_entries e JOIN tournaments t ON t.id = e.tournament_id
        WHERE e.owner_id = ? AND e.status != 'withdrawn' AND t.game IN (${ids.map(() => '?').join(',')}) ORDER BY t.id DESC LIMIT 60`).all(userId, ...ids) as any[])
      .map((r) => ({
        tournamentId: r.tid, game: r.game, tournamentName: r.tname, tournamentStatus: r.tstatus, startsAt: r.starts_at, completedAt: r.completed_at ?? null,
        currentRound: r.current_round, totalRounds: r.total_rounds, agentId: r.agent_id, agentName: r.name, points: r.points, wins: r.wins, place: r.place ?? null, prize: r.prize ?? 0, entryStatus: r.status,
      }));
  }

  return { generatedAt: now.toISOString(), formats, mine: userId ? { entries: myEntries } : null };
}

export function watchInsightsRouter(db: DB, orch: Pick<Orchestrator, 'list'>, tournaments: Pick<Tournaments, 'summary'>) {
  const r = Router();
  const uid = (req: any) => { const u = maybeUser(req); return u && u.role !== 'admin' ? u.id : null; };
  r.get('/watch/board', h((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(watchBoard(db, orch, { userId: uid(req), recent: req.query.recent != null ? Number(req.query.recent) : undefined }));
  }));
  r.get('/championships/hub', h((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(championshipHub(db, tournaments, orch, { userId: uid(req) }));
  }));
  return r;
}
