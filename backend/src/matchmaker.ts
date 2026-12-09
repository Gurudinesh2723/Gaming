/**
 * Matchmaking per (game, mode, ranked).
 *  - A ticket is 1..perTeam agents of one owner (API tickets: exactly the calling agent) that stay on one team.
 *  - Each tick, per bucket, the oldest ticket anchors; compatible tickets (|rating − anchor| ≤ 200 + 25/s waited, no
 *    agent twice, no agent already in a live match OF THAT GAME) are placed on the team with the fewest agents / lowest rating sum.
 *  - Full lineup → start. Otherwise: casual fills empty slots with house bots after 20 s; ranked only matches agents of
 *    humans, except that with `RANKED_ALLOW_HOUSE` (default on) it fills with house bots after 60 s.
 *  - Entry (ENTRY_FEE_AC, 50 IDLE per agent, casual and ranked alike) is NEVER debited at queue time: enqueue only checks
 *    the owner can cover it (402 INSUFFICIENT_CREDITS); the escrow happens when the match is created (insertMatch). Right
 *    before creating a match the matchmaker re-checks every owner's balance and expires tickets that can no longer pay.
 *  - Concurrency: an agent may hold one waiting ticket and one pending/live match PER GAME (up to one per game at once).
 *  - Play-now tickets fill with house bots after PLAY_NOW_HOUSE_AFTER_MS (1.5 s); a one-shot timer ticks right then.
 *  - Waiting tickets expire after 10 min.
 *  - Variable player count modes (ModeDef.minPlayers, e.g. chainburst `open`): every waiting ticket joins (no rating
 *    window); a full lobby starts at once, otherwise the match starts with whoever waits once the anchor waited
 *    `lobbyMs` (default 12 s); house bots only fill up to minPlayers. Fixed modes are unchanged.
 */
import crypto from 'node:crypto';
import type { DB } from './db.js';
import { j, pj, tx } from './db.js';
import { activeMatchOf, agentParticipant, assertCanPlay, loadAgentRow } from './agents.js';
import { balanceOf, ENTRY_FEE_AC, entryFeeFor, refund, requireEntryBalance } from './credits.js';
import { getMode, houseFor, playableGame, slotsOf } from './games.js';
import { asRosterBot, type HouseControl } from './houseAgents.js';
import type { SlotSpec } from './matches.js';
import type { Orchestrator } from './orchestrator.js';
import { HttpError, log } from './util.js';

export const CASUAL_HOUSE_AFTER_MS = () => Number(process.env.CASUAL_HOUSE_AFTER_MS) || 20_000;
export const RANKED_HOUSE_AFTER_MS = () => Number(process.env.RANKED_HOUSE_AFTER_MS) || 60_000;
export const RANKED_ALLOW_HOUSE = () => process.env.RANKED_ALLOW_HOUSE !== '0';
export const TICKET_TTL_MS = 10 * 60_000;

export interface EnqueueInput {
  game: string;
  mode: string;
  ranked: boolean;
  agentIds: number[];
  ownerId: number | null;
  source: 'api' | 'site';
  /** Casual only: fill with house bots after this wait instead of CASUAL_HOUSE_AFTER_MS (play-now / autoplay: 6 s). */
  houseAfterMs?: number;
  /** 'autoplay' | 'playnow' (NULL = manual queue). */
  origin?: 'autoplay' | 'playnow';
}

export function ticketDto(t: any) {
  return {
    ticket: t.id, status: t.status as string, game: t.game, mode: t.mode, ranked: !!t.ranked,
    agentIds: pj<number[]>(t.agent_ids, []), matchId: t.match_id ?? undefined, entryFee: t.entry_fee, origin: t.origin ?? null,
    waitedMs: (t.status === 'waiting' ? Date.now() : t.updated_at_ms) - t.created_at_ms, createdAt: new Date(t.created_at_ms).toISOString(),
  };
}

export class Matchmaker {
  private timer: NodeJS.Timeout | null = null;
  lastTickAt = 0;
  lastError: string | null = null;
  /** Maintenance mode (admin console): no new tickets are accepted and no matches are created. */
  paused = false;
  /** House agents (admin console): fill the empty seats of player matches. Unset (tests) = the games' own anonymous bots. */
  house: HouseControl | null = null;
  constructor(private db: DB, private orch: Orchestrator) {}

  start(intervalMs = 500) {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), intervalMs);
    this.timer.unref?.();
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  enqueue(b: EnqueueInput) {
    const g = playableGame(b.game);
    const m = getMode(g, b.mode);
    if (this.paused) throw new HttpError(503, 'The arena is in maintenance. Matches resume shortly.', 'MAINTENANCE');
    if (b.ranked && !m.ranked) throw new HttpError(400, `Mode ${m.id} is not ranked`, 'MODE_NOT_RANKED');
    if (b.agentIds.length < 1 || b.agentIds.length > m.perTeam) throw new HttpError(400, `Mode ${m.id} takes 1..${m.perTeam} agents per ticket`, 'BAD_LINEUP');
    if (new Set(b.agentIds).size !== b.agentIds.length) throw new HttpError(400, 'Duplicate agent in lineup', 'BAD_LINEUP');
    const now = Date.now();
    const out = tx(this.db, () => {
      const waiting = this.db.prepare("SELECT agent_ids FROM queue_tickets WHERE status = 'waiting' AND game = ?").all(g.id) as any[];
      const queued = new Set(waiting.flatMap((w) => pj<number[]>(w.agent_ids, [])));
      const agents = b.agentIds.map((id) => loadAgentRow(this.db, id));
      for (const a of agents) {
        assertCanPlay(a);
        if (queued.has(a.id)) throw new HttpError(409, `${a.name} is already in the ${g.name} queue`, 'ALREADY_QUEUED', { game: g.id });
        const busy = activeMatchOf(this.db, a.id, g.id);
        if (busy) throw new HttpError(409, `${a.name} is already playing ${g.name} match ${busy}`, 'AGENT_BUSY', { matchId: busy, game: g.id });
        if (inLiveTournament(this.db, a.id, g.id)) throw new HttpError(409, `${a.name} is playing in a live ${g.name} tournament`, 'IN_TOURNAMENT', { game: g.id });
        if (b.ranked && !a.owner_id) throw new HttpError(403, 'Unclaimed agents can only play casual. Ask your human to claim you with your claim code.', 'CLAIM_REQUIRED');
      }
      // entry check (no debit yet): each owner must cover ENTRY_FEE_AC per agent of theirs in this ticket
      const perOwner = new Map<number, number>();
      for (const a of agents) if (a.owner_id) perOwner.set(a.owner_id, (perOwner.get(a.owner_id) ?? 0) + 1);
      for (const [owner, n] of perOwner) requireEntryBalance(this.db, owner, n, g.id);
      const ratings = agents.map((a) => (this.db.prepare('SELECT rating FROM ratings WHERE agent_id = ? AND game = ? AND mode = ?').get(a.id, g.id, m.id) as any)?.rating ?? 1500);
      const rating = ratings.reduce((s, r) => s + r, 0) / ratings.length;
      const id = 'tkt_' + crypto.randomBytes(9).toString('base64url');
      const fee = entryFeeFor(this.db, g.id); // informational: charged at match creation
      this.db
        .prepare('INSERT INTO queue_tickets (id, game, mode, ranked, agent_ids, owner_id, source, rating, entry_fee, created_at_ms, updated_at_ms, house_after_ms, origin) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, g.id, m.id, b.ranked ? 1 : 0, j(b.agentIds), b.ownerId, b.source, rating, fee, now, now, !b.ranked && b.houseAfterMs != null ? b.houseAfterMs : null, b.origin ?? null);
      return ticketDto(this.db.prepare('SELECT * FROM queue_tickets WHERE id = ?').get(id));
    });
    if (out.matchId == null && b.houseAfterMs != null && !b.ranked) this.tickAfter(b.houseAfterMs + 25);
    return out;
  }

  /** One-shot tick (only while the periodic loop runs, so tests stay deterministic). */
  private tickAfter(ms: number) {
    if (!this.timer) return;
    const t = setTimeout(() => this.tick(), Math.max(0, ms));
    t.unref?.();
  }

  get(ticketId: string) {
    const t = this.db.prepare('SELECT * FROM queue_tickets WHERE id = ?').get(ticketId) as any;
    if (!t) throw new HttpError(404, 'Ticket not found', 'TICKET_NOT_FOUND');
    return t;
  }

  cancel(ticketId: string, status: 'cancelled' | 'expired' = 'cancelled') {
    return tx(this.db, () => {
      const t = this.get(ticketId);
      if (t.status !== 'waiting') return ticketDto(t);
      this.db.prepare('UPDATE queue_tickets SET status = ?, updated_at_ms = ? WHERE id = ?').run(status, Date.now(), t.id);
      // legacy: tickets queued before the fixed entry economy paid a ranked entry at enqueue
      for (const id of pj<number[]>(t.agent_ids, [])) refund(this.db, `ranked_entry:${t.id}:${id}`, 'ranked_refund', `Ranked queue ${status}, entry returned`);
      return ticketDto(this.get(ticketId));
    });
  }

  /** Cancel every waiting ticket containing an agent (agent deleted/disabled/entering a tournament). */
  cancelForAgent(agentId: number) {
    const rows = this.db.prepare("SELECT id FROM queue_tickets WHERE status = 'waiting' AND EXISTS (SELECT 1 FROM json_each(agent_ids) WHERE value = ?)").all(agentId) as any[];
    for (const r of rows) this.cancel(r.id);
  }

  depth() {
    return (this.db.prepare("SELECT COUNT(*) n FROM queue_tickets WHERE status = 'waiting'").get() as any).n as number;
  }

  waitingFor(agentId: number) {
    const r = this.db.prepare("SELECT * FROM queue_tickets WHERE status = 'waiting' AND EXISTS (SELECT 1 FROM json_each(agent_ids) WHERE value = ?) ORDER BY created_at_ms DESC LIMIT 1").get(agentId) as any;
    return r ? ticketDto(r) : null;
  }

  /** One pass. `now` injectable for tests. Returns created match ids. */
  tick(now = Date.now()): number[] {
    this.lastTickAt = now;
    const created: number[] = [];
    if (this.paused) return created;
    try {
      for (const t of this.db.prepare("SELECT id FROM queue_tickets WHERE status = 'waiting' AND created_at_ms < ?").all(now - TICKET_TTL_MS) as any[]) this.cancel(t.id, 'expired');
      for (let guard = 0; guard < 50; guard++) {
        const tickets = this.db.prepare("SELECT * FROM queue_tickets WHERE status = 'waiting' ORDER BY created_at_ms, id").all() as any[];
        if (!tickets.length) break;
        const buckets = new Map<string, any[]>();
        for (const t of tickets) {
          const k = `${t.game}|${t.mode}|${t.ranked}`;
          (buckets.get(k) ?? buckets.set(k, []).get(k)!).push(t);
        }
        let progressed = false;
        for (const list of buckets.values()) {
          try {
            const id = this.tryMatch(list, now);
            if (id) (created.push(id), (progressed = true));
          } catch (e) {
            this.lastError = String((e as Error)?.message ?? e);
            log.error('matchmaker.bucket.failed', { err: this.lastError });
          }
        }
        if (!progressed) break;
      }
    } catch (e) {
      this.lastError = String((e as Error)?.message ?? e);
      log.error('matchmaker.error', { err: this.lastError });
    }
    return created;
  }

  private tryMatch(tickets: any[], now: number): number | null {
    const g = playableGame(tickets[0].game);
    const m = getMode(g, tickets[0].mode);
    const ranked = !!tickets[0].ranked;
    // skip tickets whose agents are (still) busy
    const free = tickets.filter((t) => pj<number[]>(t.agent_ids, []).every((id) => !activeMatchOf(this.db, id, g.id)));
    if (!free.length) return null;
    const anchor = free[0];
    const teams = Array.from({ length: m.teams }, () => ({ tickets: [] as any[], agents: [] as number[], sum: 0 }));
    const used = new Set<number>();
    const place = (t: any) => {
      const ids = pj<number[]>(t.agent_ids, []);
      if (ids.some((i) => used.has(i))) return false;
      const fits = teams.filter((tm) => tm.agents.length + ids.length <= m.perTeam).sort((a, b) => a.agents.length - b.agents.length || a.sum - b.sum);
      if (!fits.length) return false;
      fits[0].tickets.push(t);
      fits[0].agents.push(...ids);
      fits[0].sum += t.rating * ids.length;
      ids.forEach((i) => used.add(i));
      return true;
    };
    place(anchor);
    const waited = now - anchor.created_at_ms;
    const window = 200 + 25 * (waited / 1000);
    // variable player count (open lobby, ModeDef.minPlayers): whoever is waiting plays, no rating window
    const variable = m.minPlayers != null && m.perTeam === 1;
    for (const t of free.slice(1)) if (variable || Math.abs(t.rating - anchor.rating) <= window) place(t);
    const filled = teams.reduce((s, t) => s + t.agents.length, 0);
    const full = filled === slotsOf(m);
    let lineup = teams;
    if (!full && variable) {
      // enough agents: start once the lobby timer ran out; too few: house bots fill up to minPlayers only
      const lobby = m.lobbyMs ?? 12_000;
      if (filled >= m.minPlayers!) {
        if (waited < lobby) return null;
      } else if (ranked ? !(RANKED_ALLOW_HOUSE() && waited >= RANKED_HOUSE_AFTER_MS()) : waited < (anchor.house_after_ms ?? lobby)) return null;
      lineup = teams.filter((t) => t.agents.length > 0);
      while (lineup.length < m.minPlayers!) lineup.push({ tickets: [], agents: [], sum: 0 });
    } else if (!full) {
      const houseOk = ranked ? RANKED_ALLOW_HOUSE() && waited >= RANKED_HOUSE_AFTER_MS() : waited >= (anchor.house_after_ms ?? CASUAL_HOUSE_AFTER_MS());
      if (!houseOk) return null;
      // 2-team modes need at least one real ticket per... no: a lone ticket vs house is fine once the fill timer passed.
    }
    // re-check balances right before the match: expire tickets whose owner can no longer cover their entries, retry without them
    const chosen = teams.flatMap((t) => t.tickets);
    const need = new Map<number, number>();
    for (const t of chosen) for (const id of pj<number[]>(t.agent_ids, [])) {
      const o = loadAgentRow(this.db, id).owner_id;
      if (o) need.set(o, (need.get(o) ?? 0) + entryFeeFor(this.db, g.id));
    }
    const broke = new Set([...need].filter(([o, n]) => balanceOf(this.db, o) < n).map(([o]) => o));
    if (broke.size) {
      const drop = chosen.filter((t) => pj<number[]>(t.agent_ids, []).some((id) => broke.has(loadAgentRow(this.db, id).owner_id)));
      for (const t of drop) this.cancel(t.id, 'expired');
      log.info('matchmaker.insufficient_credits', { tickets: drop.map((t) => t.id), owners: [...broke] });
      const rest = tickets.filter((t) => !drop.includes(t));
      return rest.length ? this.tryMatch(rest, now) : null;
    }
    // empty seats go to free house agents (switched on in the admin console, one match at a time each); none free, or the
    // house is off or at a limit: the ticket keeps waiting for a real opponent
    const houseSeats = lineup.reduce((sum, tm) => sum + (m.perTeam - tm.agents.length), 0);
    const crew = this.house && houseSeats > 0 ? this.house.pick(houseSeats) : null;
    if (this.house && houseSeats > 0 && !crew) return null;
    const seed = crypto.randomBytes(4).readUInt32LE(0);
    const slots: SlotSpec[] = [];
    lineup.forEach((tm, ti) => {
      for (const id of tm.agents) {
        const a = loadAgentRow(this.db, id);
        slots.push({ p: agentParticipant(this.db, a, g, ti), agentId: id, ownerId: a.owner_id ?? null });
      }
      const missing = m.perTeam - tm.agents.length;
      for (const p of houseFor(g, m.id, ti, seed, missing)) slots.push({ p: crew ? asRosterBot(p, crew.shift()!) : p, agentId: null, ownerId: null });
    });
    const all = teams.flatMap((t) => t.tickets);
    const matchId = tx(this.db, () => {
      const claim = this.db.prepare("UPDATE queue_tickets SET status = 'matched', updated_at_ms = ? WHERE id = ? AND status = 'waiting'");
      for (const t of all) if (claim.run(now, t.id).changes !== 1) throw new Error('ticket already claimed');
      // legacy ranked tickets paid 25 IDLE at enqueue: return it, the match escrow below is the only charge now
      for (const t of all) for (const aid of pj<number[]>(t.agent_ids, [])) refund(this.db, `ranked_entry:${t.id}:${aid}`, 'ranked_refund', 'Ranked entry returned (fixed entry economy)');
      const id = this.orch.start({ game: g.id, mode: m.id, kind: ranked ? 'ranked' : 'casual', seed, slots }, {});
      const upd = this.db.prepare('UPDATE queue_tickets SET match_id = ? WHERE id = ?');
      for (const t of all) upd.run(id, t.id);
      return id;
    });
    log.info('matchmaker.match', { matchId, game: g.id, mode: m.id, ranked, tickets: all.map((t) => t.id), houseSlots: lineup.length * m.perTeam - filled });
    return matchId;
  }
}

/** Is the agent in a live tournament? With `game`, only a cup of THAT game counts (agents may play other games meanwhile). */
export function inLiveTournament(db: DB, agentId: number, game?: string) {
  if (game) return !!db.prepare("SELECT 1 FROM tournament_entries e JOIN tournaments t ON t.id = e.tournament_id WHERE e.agent_id = ? AND t.game = ? AND t.status = 'live' AND e.status = 'active'").get(agentId, game);
  return !!db.prepare("SELECT 1 FROM tournament_entries e JOIN tournaments t ON t.id = e.tournament_id WHERE e.agent_id = ? AND t.status = 'live' AND e.status = 'active'").get(agentId);
}
/** Games whose live tournament the agent is currently playing in. */
export function liveTournamentGames(db: DB, agentId: number): string[] {
  return (db.prepare("SELECT DISTINCT t.game FROM tournament_entries e JOIN tournaments t ON t.id = e.tournament_id WHERE e.agent_id = ? AND t.status = 'live' AND e.status = 'active'").all(agentId) as { game: string }[]).map((r) => r.game);
}
