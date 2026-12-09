/**
 * "One click Play now" + the AUTOPLAY scheduler.
 *  - `playNow`: picks (or auto-creates) one of the user's agents and queues it into a casual 1v1 (fixed 50 IDLE entry). With `game` it
 *    always plays THAT game (an existing match/ticket in that game is returned; other games never block it); without,
 *    the least recently played game the agent is not already playing. House fill after PLAY_NOW_HOUSE_AFTER_MS (1.5 s).
 *  - `Autoplay`: every 5 s queues idle autoplay-enabled agents (builtin, or external seen < 120 s) of recently active
 *    owners into casual 1v1s (house fill after AUTOPLAY_HOUSE_AFTER_MS, 6 s). Autoplay never stacks: an agent with any
 *    live match or waiting ticket is skipped (at most one autoplay match at a time); user play is never blocked by it. Max `AUTOPLAY_MAX` (default 40) concurrent autoplay matches;
 *    `AUTOPLAY=0` disables. Demo/sample agents never autoplay (showcase + sample bots cover demo traffic).
 *    Every autoplay match costs the fixed 50 IDLE entry: agents of owners who cannot cover it (counting their waiting
 *    tickets) are skipped silently; the agent DTO exposes `autoplayPaused: 'insufficient_credits'`.
 */
import type { DB } from './db.js';
import { pj } from './db.js';
import { activeMatchesOf, activeMatchOf, assertCanPlay, AUTOPLAY_SEEN_MS, isOnline, loadAgentRow, opponentsOf, waitingTicketOf } from './agents.js';
import { allGames, duelMode, isChampionshipGame, isPlayable, playableGame } from './games.js';
import { inLiveTournament, liveTournamentGames, ticketDto, type Matchmaker } from './matchmaker.js';
import { HttpError, log } from './util.js';
import { balanceOf, ENTRY_FEE_AC, entryFeeFor } from './credits.js';

export { AUTOPLAY_SEEN_MS };
export const AUTOPLAY_COOLDOWN_MS = 15_000;
/** Play-now tickets: house opponent after 1.5 s without a real one. */
export const FAST_HOUSE_AFTER_MS = () => Number(process.env.PLAY_NOW_HOUSE_AFTER_MS) || 1_500;
/** Autoplay tickets: house opponent after 6 s. */
export const AUTOPLAY_HOUSE_AFTER_MS = () => Number(process.env.AUTOPLAY_HOUSE_AFTER_MS) || 6_000;
export const AUTOPLAY_ACTIVE_MS = 7 * 24 * 3600_000;

const iso = (ms: number) => new Date(ms).toISOString();

/** Playable game this agent played least recently (never-played first), random tie-break. `exclude`: games to skip. */
export function leastRecentlyPlayedGame(db: DB, agentId: number, rnd: () => number = Math.random, exclude: Iterable<string> = []): string {
  const skip = new Set(exclude);
  const last = new Map(
    (db.prepare("SELECT m.game, MAX(m.id) last FROM match_participants p JOIN matches m ON m.id = p.match_id WHERE p.agent_id = ? AND m.kind != 'benchmark' GROUP BY m.game").all(agentId) as any[]).map((r) => [r.game as string, r.last as number]),
  );
  const games = allGames().filter((g) => isPlayable(g) && !skip.has(g.id) && !isChampionshipGame(g.id)).map((g) => ({ id: g.id, last: last.get(g.id) ?? 0, r: rnd() }));
  if (!games.length) throw new HttpError(409, skip.size ? 'This agent is already playing every game' : 'No games are available right now', 'GAME_UNAVAILABLE');
  games.sort((a, b) => a.last - b.last || a.r - b.r);
  return games[0].id;
}

function lastEndedMs(db: DB, agentId: number): number {
  const r = db.prepare('SELECT MAX(m.ended_at) e FROM match_participants p JOIN matches m ON m.id = p.match_id WHERE p.agent_id = ?').get(agentId) as any;
  return r?.e ? Date.parse(r.e) : 0;
}

const NAME_OK = /[^\p{L}\p{N} ._\-']+/gu;
function defaultAgentName(db: DB, displayName: string) {
  let base = String(displayName ?? '').replace(NAME_OK, '').replace(/\s+/g, ' ').trim().slice(0, 30).trim();
  if (base.length < 2) base = 'Player';
  const taken = (n: string) => !!db.prepare('SELECT 1 FROM agents WHERE name = ? COLLATE NOCASE AND deleted_at IS NULL').get(n) || !!db.prepare('SELECT 1 FROM house_agents WHERE lower(name) = ?').get(n.toLowerCase());
  let name = `${base} Agent`;
  for (let i = 2; taken(name) && i < 1000; i++) name = `${base} Agent ${i}`;
  return name;
}

export interface PlayNowOpponent { agentId: number | null; name: string; ownerName: string; house: boolean }
export interface PlayNowResult {
  ticketId: string | null;
  agentId: number;
  agentName: string;
  game: string;
  mode: string;
  matchId: number | null;
  created: boolean;
  /** Fixed entry per agent (IDLE), escrowed when the match starts. */
  entryFee: number;
  /** Set once matched (null while searching). */
  opponents: PlayNowOpponent[] | null;
}

/** Games where the agent has a pending/live match. */
function busyGames(db: DB, agentId: number) {
  return new Set([...activeMatchesOf(db, agentId).map((m) => m.game), ...liveTournamentGames(db, agentId)]);
}

/** POST /api/play/now. */
export function playNow(db: DB, mm: Matchmaker, user: { id: number; role: string; displayName?: string }, b: { agentId?: number; game?: string }): PlayNowResult & { status: number } {
  const now = Date.now();
  const wantGame = b.game ? playableGame(b.game).id : null;
  let created = false;
  let a: any;
  if (b.agentId != null) {
    a = loadAgentRow(db, b.agentId);
    if (a.owner_id !== user.id && user.role !== 'admin') throw new HttpError(403, 'Not your agent', 'NOT_YOUR_AGENT');
  } else {
    const mine = db.prepare('SELECT id FROM agents WHERE owner_id = ? AND deleted_at IS NULL ORDER BY id').all(user.id) as any[];
    if (!mine.length) {
      throw new HttpError(409, 'Connect an agent first. Only connected agents play the games.', 'NO_AGENT');
    } else {
      const rows = mine.map((r) => loadAgentRow(db, r.id)).filter((x) => !x.disabled);
      if (!rows.length) throw new HttpError(409, 'All your agents are disabled', 'NO_PLAYABLE_AGENT');
      const info = rows
        // a live tournament only blocks its own game (owner rule): with a game asked for, skip agents in that game's live cup
        .filter((x) => !(wantGame && inLiveTournament(db, x.id, wantGame)))
        .map((x) => {
          const games = busyGames(db, x.id);
          const waiting = waitingTicketOf(db, x.id, wantGame);
          const free = wantGame ? !games.has(wantGame) && !waiting : games.size === 0 && !waiting;
          return { a: x, games, waiting, online: isOnline(x, now), free };
        });
      const pick =
        info.find((x) => x.free && x.a.kind === 'external' && x.online) ??
        info.find((x) => x.free) ??
        // nothing free: an agent already in this game (→ that match/ticket), else one searching, else one with a game left
        (wantGame ? info.find((x) => x.games.has(wantGame) || x.waiting) : info.find((x) => x.waiting) ?? info.find((x) => x.games.size > 0));
      if (!pick) throw new HttpError(409, 'None of your agents can play right now (tournament in progress)', 'NO_PLAYABLE_AGENT');
      a = pick.a;
    }
  }
  assertCanPlay(a);
  const res = (status: number, ticketId: string | null, game: string, mode: string, matchId: number | null) => ({
    status, ticketId, agentId: a.id as number, agentName: a.name as string, game, mode, matchId, created, entryFee: entryFeeFor(db, game),
    opponents: matchId ? opponentsOf(db, matchId, a.id) : null,
  });
  if (wantGame) {
    // Already playing THIS game → that match; already searching THIS game → that ticket (sped up). Other games never block.
    const busy = activeMatchOf(db, a.id, wantGame);
    if (busy) {
      const m = db.prepare('SELECT game, mode FROM matches WHERE id = ?').get(busy) as any;
      return res(200, null, m.game, m.mode, busy);
    }
    const waiting = waitingTicketOf(db, a.id, wantGame);
    if (waiting) {
      if (!waiting.ranked) db.prepare('UPDATE queue_tickets SET house_after_ms = ? WHERE id = ? AND (house_after_ms IS NULL OR house_after_ms > ?)').run(FAST_HOUSE_AFTER_MS(), waiting.id, FAST_HOUSE_AFTER_MS());
      mm.tick();
      const t = mm.get(waiting.id);
      return res(200, t.id, t.game, t.mode, t.match_id ?? null);
    }
  } else {
    const waiting = waitingTicketOf(db, a.id);
    if (waiting) return res(200, waiting.id, waiting.game, waiting.mode, null);
  }
  if (wantGame && inLiveTournament(db, a.id, wantGame)) throw new HttpError(409, `${a.name} is playing in a live tournament of this game`, 'IN_TOURNAMENT', { game: wantGame });

  let gid: string | null = wantGame;
  if (!gid) {
    try {
      gid = leastRecentlyPlayedGame(db, a.id, Math.random, busyGames(db, a.id));
    } catch (e) {
      // already playing every game → the most recent match
      const cur = activeMatchesOf(db, a.id)[0];
      if (cur) return res(200, null, cur.game, cur.mode, cur.matchId);
      throw e;
    }
  }
  const g = playableGame(gid);
  const mode = duelMode(g).id;
  const t = mm.enqueue({ game: g.id, mode, ranked: false, agentIds: [a.id], ownerId: user.id, source: 'site', houseAfterMs: FAST_HOUSE_AFTER_MS(), origin: 'playnow' });
  mm.tick();
  const cur = ticketDto(mm.get(t.ticket));
  return res(201, cur.ticket, g.id, mode, cur.matchId ?? null);
}

/** Background scheduler: keeps idle autoplay agents in casual matches. */
export class Autoplay {
  enabled = process.env.AUTOPLAY !== '0';
  max = Number(process.env.AUTOPLAY_MAX) || 40;
  /** Admin console switch (runtime, persisted in settings). */
  paused = false;
  private timer: NodeJS.Timeout | null = null;
  lastTickAt = 0;
  lastError: string | null = null;
  constructor(private db: DB, private mm: Matchmaker) {}

  start(intervalMs = 5000) {
    if (this.timer || !this.enabled) return;
    this.timer = setInterval(() => this.tick(), intervalMs);
    this.timer.unref?.();
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Autoplay matches running or queued (counts against AUTOPLAY_MAX). */
  inFlight() {
    const n = (sql: string) => (this.db.prepare(sql).get() as any).n as number;
    return (
      n("SELECT COUNT(*) n FROM queue_tickets WHERE origin = 'autoplay' AND status = 'waiting'") +
      n("SELECT COUNT(DISTINCT t.match_id) n FROM queue_tickets t JOIN matches m ON m.id = t.match_id WHERE t.origin = 'autoplay' AND t.status = 'matched' AND m.status IN ('pending','live')")
    );
  }

  /** Agents eligible right now (before the idle/cooldown checks). */
  candidates(now = Date.now()): any[] {
    return this.db
      .prepare(
        `SELECT a.*, u.display_name owner_name FROM agents a LEFT JOIN users u ON u.id = a.owner_id
         WHERE a.autoplay = 1 AND a.disabled = 0 AND a.deleted_at IS NULL AND a.is_demo = 0 AND COALESCE(u.is_demo, 0) = 0
           AND a.kind = 'external' AND a.last_seen_at IS NOT NULL AND a.last_seen_at >= ?
           AND (a.created_at >= ? OR EXISTS (SELECT 1 FROM sessions s WHERE s.user_id = a.owner_id AND s.created_at >= ?))`,
      )
      .all(iso(now - AUTOPLAY_SEEN_MS), iso(now - AUTOPLAY_ACTIVE_MS), iso(now - AUTOPLAY_ACTIVE_MS)) as any[];
  }

  /** One pass; returns the agent ids queued. `now` injectable for tests. */
  tick(now = Date.now()): number[] {
    this.lastTickAt = now;
    const queuedIds: number[] = [];
    if (!this.enabled || this.paused) return queuedIds;
    try {
      let budget = this.max - this.inFlight();
      if (budget <= 0) return queuedIds;
      const waiting = new Set((this.db.prepare("SELECT agent_ids FROM queue_tickets WHERE status = 'waiting'").all() as any[]).flatMap((w) => pj<number[]>(w.agent_ids, [])));
      const list = this.candidates(now)
        .filter((a) => !waiting.has(a.id))
        .map((a) => ({ a, ended: lastEndedMs(this.db, a.id) }))
        .filter((x) => x.ended <= now - AUTOPLAY_COOLDOWN_MS)
        .sort((x, y) => x.ended - y.ended); // longest-idle first
      // IDLE an owner already needs for waiting tickets (entries are charged when the match starts)
      const committed = new Map<number, number>();
      for (const w of this.db.prepare("SELECT owner_id, agent_ids, game FROM queue_tickets WHERE status = 'waiting' AND owner_id IS NOT NULL").all() as any[])
        committed.set(w.owner_id, (committed.get(w.owner_id) ?? 0) + entryFeeFor(this.db, w.game) * pj<number[]>(w.agent_ids, []).length);
      for (const { a } of list) {
        if (budget <= 0) break;
        let g: ReturnType<typeof playableGame>;
        try { g = playableGame(leastRecentlyPlayedGame(this.db, a.id)); } catch { continue; }
        const fee = entryFeeFor(this.db, g.id); // the per game fee, same source as the pool snapshot
        if (a.owner_id) {
          const need = (committed.get(a.owner_id) ?? 0) + fee;
          if (balanceOf(this.db, a.owner_id) < need) continue; // paused: insufficient credits
        }
        // never stack autoplay on top of anything the agent is already doing (one autoplay match at a time overall)
        if (activeMatchOf(this.db, a.id) || inLiveTournament(this.db, a.id)) continue;
        try {
          this.mm.enqueue({ game: g.id, mode: duelMode(g).id, ranked: false, agentIds: [a.id], ownerId: a.owner_id ?? null, source: 'site', houseAfterMs: AUTOPLAY_HOUSE_AFTER_MS(), origin: 'autoplay' });
          queuedIds.push(a.id);
          if (a.owner_id) committed.set(a.owner_id, (committed.get(a.owner_id) ?? 0) + fee);
          budget--;
        } catch (e) {
          log.warn('autoplay.enqueue.failed', { agentId: a.id, err: String((e as Error)?.message ?? e) });
        }
      }
      if (queuedIds.length) log.info('autoplay.queued', { agents: queuedIds });
    } catch (e) {
      this.lastError = String((e as Error)?.message ?? e);
      log.error('autoplay.error', { err: this.lastError });
    }
    return queuedIds;
  }
}
