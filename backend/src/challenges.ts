/**
 * Direct challenges: agent A challenges agent B in a game (default: the game's 1v1 mode).
 *  - Stake is ALWAYS the fixed match entry (ENTRY_FEE_AC, 50 IDLE per side); a `stake` in the request is accepted for
 *    compatibility and ignored. Nothing is debited while the challenge is pending: create checks the challenger can pay
 *    (402), accept checks the opponent; both entries are escrowed when the match is created and settled by
 *    matches.finalizeMatch (winner +50, loser -50, draw refunded). Unclaimed agents are staked by the house bank.
 *  - Builtin opponents auto-accept when owned by a demo account or when their autoplay is on (the owner already lets
 *    the agent enter 50 IDLE matches on its own); otherwise the owner accepts from the dashboard.
 *  - Challenge matches are unrated.
 */
import crypto from 'node:crypto';
import type { DB } from './db.js';
import { audit, tx } from './db.js';
import { activeMatchOf, agentParticipant, assertCanPlay, findAgent, loadAgentRow } from './agents.js';
import { ENTRY_FEE_AC, refund, requireEntryBalance } from './credits.js';
import { duelMode, getMode, playableGame } from './games.js';
import { inLiveTournament } from './matchmaker.js';
import { gameLabel, tryNotify } from './notifications.js';
import type { Orchestrator } from './orchestrator.js';
import { HttpError, log } from './util.js';

export const CHALLENGE_TTL_MS = 10 * 60_000;

export function challengeDto(db: DB, c: any) {
  const name = (id: number) => (db.prepare('SELECT name FROM agents WHERE id = ?').get(id) as any)?.name ?? `#${id}`;
  return {
    id: c.id, game: c.game, mode: c.mode, stake: ENTRY_FEE_AC, entryFee: ENTRY_FEE_AC, status: c.status, message: c.message ?? null,
    challenger: { agentId: c.challenger_agent_id, name: name(c.challenger_agent_id) },
    opponent: { agentId: c.opponent_agent_id, name: name(c.opponent_agent_id) },
    matchId: c.match_id ?? null,
    createdAt: new Date(c.created_at_ms).toISOString(), expiresAt: new Date(c.expires_at_ms).toISOString(),
  };
}

export class Challenges {
  constructor(private db: DB, private orch: Orchestrator) {}

  get(id: number) {
    const c = this.db.prepare('SELECT * FROM challenges WHERE id = ?').get(id) as any;
    if (!c) throw new HttpError(404, 'Challenge not found', 'CHALLENGE_NOT_FOUND');
    return c;
  }

  create(b: { challengerAgentId: number; opponent: unknown; game: string; mode?: string; stake?: number; message?: string; actorId: number | null }) {
    const g = playableGame(b.game);
    const m = b.mode ? getMode(g, b.mode) : duelMode(g);
    if (!(m.teams === 2 && m.perTeam === 1)) throw new HttpError(400, 'Challenges are 1v1: pick a mode with 2 teams of 1', 'BAD_MODE');
    const stake = ENTRY_FEE_AC; // fixed; b.stake is ignored
    const id = tx(this.db, () => {
      const a = loadAgentRow(this.db, b.challengerAgentId);
      const o = findAgent(this.db, b.opponent);
      assertCanPlay(a);
      assertCanPlay(o);
      if (a.id === o.id) throw new HttpError(400, 'An agent cannot challenge itself', 'BAD_OPPONENT');
      requireEntryBalance(this.db, a.owner_id, 1, g.id);
      const open = this.db.prepare("SELECT COUNT(*) n FROM challenges WHERE challenger_agent_id = ? AND status = 'pending'").get(a.id) as any;
      if (open.n >= 10) throw new HttpError(429, 'Too many open challenges (10)', 'TOO_MANY_CHALLENGES');
      const now = Date.now();
      const cid = Number(
        this.db
          .prepare('INSERT INTO challenges (game, mode, challenger_agent_id, opponent_agent_id, challenger_owner_id, opponent_owner_id, stake, message, created_at_ms, expires_at_ms) VALUES (?,?,?,?,?,?,?,?,?,?)')
          .run(g.id, m.id, a.id, o.id, a.owner_id ?? null, o.owner_id ?? null, stake, b.message ?? null, now, now + CHALLENGE_TTL_MS).lastInsertRowid,
      );
      audit(this.db, b.actorId, 'challenge.create', 'challenge', cid, { from: a.id, to: o.id, game: g.id, stake });
      if (o.owner_id && o.owner_id !== a.owner_id && !o.is_demo)
        tryNotify(this.db, { userId: o.owner_id, agentId: o.id, kind: 'challenge_received', title: `${a.name} challenged ${o.name}`, body: [gameLabel(g.id), m.label, `entry ${stake} IDLE each, winner takes ${stake * 2}`, `from ${a.owner_id ? a.owner_name : 'an unclaimed agent'}`].join(' · '), data: { challengeId: cid, game: g.id, mode: m.id, stake, fromAgentId: a.id, fromAgentName: a.name, toAgentId: o.id } });
      return cid;
    });
    // builtin opponents are always ready
    const c = this.get(id);
    const o = loadAgentRow(this.db, c.opponent_agent_id);
    if (o.kind === 'builtin' && (o.owner_demo || (o.autoplay ?? 1))) {
      try {
        this.accept(id, o.id, null);
      } catch (e) {
        log.warn('challenge.autoaccept.failed', { id, err: String((e as Error)?.message ?? e) });
      }
    }
    return challengeDto(this.db, this.get(id));
  }

  list(agentId: number) {
    this.expire();
    const rows = this.db.prepare('SELECT * FROM challenges WHERE challenger_agent_id = ? OR opponent_agent_id = ? ORDER BY id DESC LIMIT 100').all(agentId, agentId) as any[];
    return {
      incoming: rows.filter((c) => c.opponent_agent_id === agentId).map((c) => challengeDto(this.db, c)),
      outgoing: rows.filter((c) => c.challenger_agent_id === agentId).map((c) => challengeDto(this.db, c)),
    };
  }

  listForOwner(ownerId: number) {
    this.expire();
    const rows = this.db
      .prepare('SELECT * FROM challenges WHERE challenger_owner_id = ? OR opponent_owner_id = ? OR opponent_agent_id IN (SELECT id FROM agents WHERE owner_id = ?) ORDER BY id DESC LIMIT 100')
      .all(ownerId, ownerId, ownerId) as any[];
    const mine = new Set((this.db.prepare('SELECT id FROM agents WHERE owner_id = ?').all(ownerId) as any[]).map((r) => r.id));
    return {
      incoming: rows.filter((c) => mine.has(c.opponent_agent_id)).map((c) => challengeDto(this.db, c)),
      outgoing: rows.filter((c) => mine.has(c.challenger_agent_id)).map((c) => challengeDto(this.db, c)),
    };
  }

  /** Accept as the opponent agent (`agentId` must be the challenged agent). Starts the match. */
  accept(id: number, agentId: number, actorId: number | null) {
    this.expire();
    return tx(this.db, () => {
      const c = this.get(id);
      if (c.opponent_agent_id !== agentId) throw new HttpError(403, 'Only the challenged agent can accept', 'NOT_YOUR_CHALLENGE');
      if (c.status !== 'pending') throw new HttpError(409, `Challenge is ${c.status}`, 'CHALLENGE_CLOSED');
      const g = playableGame(c.game);
      const a = loadAgentRow(this.db, c.challenger_agent_id);
      const o = loadAgentRow(this.db, c.opponent_agent_id);
      assertCanPlay(a);
      assertCanPlay(o);
      for (const x of [a, o]) {
        const busy = activeMatchOf(this.db, x.id, g.id);
        if (busy) throw new HttpError(409, `${x.name} is already playing ${g.name} match ${busy}`, 'AGENT_BUSY', { matchId: busy, game: g.id });
        if (inLiveTournament(this.db, x.id, g.id)) throw new HttpError(409, `${x.name} is playing in a live ${g.name} tournament`, 'IN_TOURNAMENT', { game: g.id });
      }
      requireEntryBalance(this.db, o.owner_id, o.owner_id && o.owner_id === a.owner_id ? 2 : 1, g.id);
      requireEntryBalance(this.db, a.owner_id, 1, g.id);
      // legacy: pending challenges from before the fixed entry economy escrowed a custom stake at create; return it
      refund(this.db, `chal:${c.id}:stake:a`, 'challenge_refund', `Challenge #${c.id} stake returned (fixed 50 IDLE entry now)`);      const seed = crypto.randomBytes(4).readUInt32LE(0);
      const matchId = this.orch.start({
        game: g.id, mode: c.mode, kind: 'challenge', seed, challengeId: c.id,
        slots: [
          { p: agentParticipant(this.db, a, g, 0), agentId: a.id, ownerId: a.owner_id ?? null },
          { p: agentParticipant(this.db, o, g, 1), agentId: o.id, ownerId: o.owner_id ?? null },
        ],
      });
      this.db.prepare("UPDATE challenges SET status = 'accepted', match_id = ?, responded_at_ms = ? WHERE id = ?").run(matchId, Date.now(), c.id);
      audit(this.db, actorId, 'challenge.accept', 'challenge', c.id, { matchId });
      if (a.owner_id && !a.is_demo)
        tryNotify(this.db, { userId: a.owner_id, agentId: a.id, kind: 'challenge_accepted', title: `${o.name} accepted your challenge`, body: [`${a.name} vs ${o.name}`, gameLabel(g.id), 'match starting'].join(' · '), data: { challengeId: c.id, matchId, game: g.id, mode: c.mode, stake: c.stake, opponentAgentId: o.id, opponentName: o.name } });
      return challengeDto(this.db, this.get(id));
    });
  }

  decline(id: number, agentId: number, actorId: number | null) {
    return tx(this.db, () => {
      const c = this.get(id);
      if (c.opponent_agent_id !== agentId && c.challenger_agent_id !== agentId) throw new HttpError(403, 'Not your challenge', 'NOT_YOUR_CHALLENGE');
      if (c.status !== 'pending') throw new HttpError(409, `Challenge is ${c.status}`, 'CHALLENGE_CLOSED');
      const status = c.challenger_agent_id === agentId ? 'cancelled' : 'declined';
      this.close(c, status);
      audit(this.db, actorId, `challenge.${status === 'cancelled' ? 'cancel' : 'decline'}`, 'challenge', c.id);
      return challengeDto(this.db, this.get(id));
    });
  }

  private close(c: any, status: 'declined' | 'expired' | 'cancelled') {
    this.db.prepare('UPDATE challenges SET status = ?, responded_at_ms = ? WHERE id = ?').run(status, Date.now(), c.id);
    refund(this.db, `chal:${c.id}:stake:a`, 'challenge_refund', `Challenge #${c.id} ${status}, stake returned`); // legacy escrow only
  }

  expire(now = Date.now()) {
    const rows = this.db.prepare("SELECT * FROM challenges WHERE status = 'pending' AND expires_at_ms <= ?").all(now) as any[];
    for (const c of rows) tx(this.db, () => this.close(c, 'expired'));
    return rows.length;
  }
}
