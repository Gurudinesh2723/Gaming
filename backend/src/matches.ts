/** Match persistence, DTOs and idempotent finalization (ratings, 50 IDLE entry escrow + settlement, timeouts). */
import type { GameReplay } from '@vortrix/sim';
import type { DB } from './db.js';
import { j, pj, tx } from './db.js';
import { currentTerms, snapshotPool } from './finance/pool.js';
import { ENTRY_FEE_AC, ESCROW_KINDS, escrowMatch, refund, refundMatch, settleMatch } from './credits.js';
import { colorOf, getGame, type GameParticipant } from './games.js';
import { conflict, log, notFound } from './util.js';

/** Games whose winner takes the whole pot whatever the player count (GameDef.winnerTakesAll). */
const winnerTakesAllGame = (id: string) => { try { return !!getGame(id).winnerTakesAll; } catch { return false; } };
import { gameLabel, notifyMatchResult } from './notifications.js';

export type MatchKind = 'casual' | 'ranked' | 'challenge' | 'tournament' | 'broadcast' | 'benchmark';
export type LiveMode = 'instant' | 'windowed' | 'broadcast';
export const RATED_KINDS: MatchKind[] = ['ranked', 'tournament'];
export const HOUSE_RATING = 1500;

export interface SlotSpec {
  p: GameParticipant;
  agentId: number | null;
  ownerId: number | null;
  /** @deprecated ignored: the entry is always ENTRY_FEE_AC for escrowed kinds (see credits.ts). */
  entryFee?: number;
}

export interface MatchSpec {
  game: string;
  mode: string;
  kind: MatchKind;
  seed: number;
  venue?: string;
  slots: SlotSpec[];
  tournamentId?: number | null;
  challengeId?: number | null;
  isDemo?: boolean;
}

export function insertMatch(db: DB, spec: MatchSpec, liveMode: LiveMode, windowMs: number) {
  return tx(db, () => {
    const g = getGame(spec.game);
    const id = Number(
      db
        .prepare(
          `INSERT INTO matches (game, mode, kind, venue, seed, status, live_mode, window_ms, rules_version, tournament_id, challenge_id, is_demo, started_at)
           VALUES (?, ?, ?, ?, ?, 'live', ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
        )
        .run(spec.game, spec.mode, spec.kind, spec.venue ?? null, spec.seed, liveMode, windowMs, (g as any).rulesVersion ?? null, spec.tournamentId ?? null, spec.challengeId ?? null, spec.isDemo ? 1 : 0)
        .lastInsertRowid,
    );
    const ins = db.prepare(
      'INSERT INTO match_participants (match_id, slot, team, agent_id, house_id, kind, name, owner_name, owner_id, loadout, strategy, color_primary, entry_fee) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
    );
    // pool terms (fee, commission bps, payout rule) are read once here and frozen in game_pool_financials
    const terms = currentTerms(db, spec.game, ENTRY_FEE_AC);
    const fee = ESCROW_KINDS.includes(spec.kind) ? terms.entryFee : 0;
    spec.slots.forEach((s, slot) =>
      ins.run(id, slot, s.p.team, s.agentId, s.agentId ? null : s.p.id, s.p.kind, s.p.name, s.p.ownerName, s.ownerId, j(s.p.loadout), j(s.p.strategy), colorOf(s.p.loadout), fee),
    );
    if (fee) snapshotPool(db, id, spec.game, terms);
    // escrow the entry of every slot (owners' wallets; house bots / unclaimed agents: house bank). 402 rolls the match back.
    if (fee) escrowMatch(db, id, spec.slots.map((s, slot) => ({ slot, agentId: s.agentId, ownerId: s.ownerId })), matchLabel(spec.game, spec.mode), fee);
    return id;
  });
}

export function participantsOf(db: DB, matchId: number) {
  return db.prepare('SELECT * FROM match_participants WHERE match_id = ? ORDER BY slot').all(matchId) as any[];
}

/** Rebuild engine participants from the stored match (used by crash recovery). */
export function storedParticipants(db: DB, matchId: number): GameParticipant[] {
  return participantsOf(db, matchId).map((p) => ({
    id: p.agent_id ? String(p.agent_id) : p.house_id,
    name: p.name,
    ownerName: p.owner_name,
    team: p.team,
    kind: p.kind,
    loadout: pj(p.loadout, {}),
    strategy: pj(p.strategy, {}),
  }));
}

export function storeResult(db: DB, matchId: number, replay: GameReplay, perSlot: { timeouts: number; missed: number }[] = []) {
  tx(db, () => {
    db.prepare('INSERT OR REPLACE INTO replays (match_id, data) VALUES (?, ?)').run(matchId, JSON.stringify(replay));
    db.prepare("UPDATE matches SET status = 'done', result = ?, ended_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(j(replay.result), matchId);
    const up = db.prepare('UPDATE match_participants SET timeouts = ?, missed = ? WHERE match_id = ? AND slot = ?');
    perSlot.forEach((s, slot) => s && up.run(s.timeouts, s.missed, matchId, slot));
  });
}

/** Failed / aborted match: status failed + every entry refunded (idempotent). */
export function markFailed(db: DB, matchId: number, err: string) {
  tx(db, () => {
    db.prepare("UPDATE matches SET status = 'failed', error = ?, ended_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(err.slice(0, 1000), matchId);
    const m = db.prepare('SELECT finalized FROM matches WHERE id = ?').get(matchId) as any;
    if (m && !m.finalized) {
      refundMatch(db, matchId, participantsOf(db, matchId));
      legacyRefunds(db, matchId);
    }
  });
}

/**
 * Matches created before the fixed entry economy: their ranked entries (`ranked_entry:<ticket>:<agent>`) and challenge
 * stakes (`chal:<id>:stake:a|b`) are simply returned. Idempotent; no-op for new matches.
 */
function legacyRefunds(db: DB, matchId: number) {
  for (const t of db.prepare('SELECT id, agent_ids FROM queue_tickets WHERE match_id = ?').all(matchId) as any[])
    for (const a of pj<number[]>(t.agent_ids, [])) refund(db, `ranked_entry:${t.id}:${a}`, 'ranked_refund', `Ranked entry returned · match #${matchId}`);
  const m = db.prepare('SELECT challenge_id FROM matches WHERE id = ?').get(matchId) as any;
  if (m?.challenge_id) for (const side of ['a', 'b']) refund(db, `chal:${m.challenge_id}:stake:${side}`, 'challenge_refund', `Challenge #${m.challenge_id} stake returned`);
}

// ------------------------------------------------------------------ finalize
export interface FinalizeOutcome {
  applied: boolean;
  ratingChanges: { agentId: number; before: number; after: number; delta: number }[];
  /** Per participating agent slot with escrow: net IDLE change (computePayouts; 1v1 +50 / -50, draw 0). */
  credits: { userId: number | null; agentId: number | null; slot: number; amount: number; kind: string; place?: number | null; payout?: number }[];
}

/** Ledger label for a match: "Smash ffa6". */
export function matchLabel(game: string, mode: string) {
  return `${gameLabel(game)} ${mode}`;
}

/** Team finishing place: best (lowest) placement among its members; falls back to winnerTeam. */
function teamPlaces(result: any, parts: any[]): Map<number, number> {
  const teams = [...new Set(parts.map((p) => p.team as number))];
  const out = new Map<number, number>();
  for (const t of teams) {
    const pl = parts.filter((p) => p.team === t).map((p) => Number(result?.placements?.[p.slot])).filter((x) => Number.isFinite(x) && x > 0);
    if (pl.length) out.set(t, Math.min(...pl));
    else out.set(t, result?.winnerTeam == null ? 1 : result.winnerTeam === t ? 1 : 2);
  }
  return out;
}

/**
 * Idempotent finalization, one BEGIN IMMEDIATE transaction:
 *  - ratings (ranked + tournament only): team Elo per (agent, game, mode). Team rating = mean of members (house = 1500,
 *    never updated). Pairwise vs every other team using finishing places (S = 1 / 0.5 / 0), averaged; K = 40 for an
 *    agent's first 10 games in that game+mode, then 24.
 *  - entry settlement (casual, ranked, challenge): every slot staked ENTRY_FEE_AC at creation; paid out by
 *    `computePayouts` (2 to 4 players: 1st takes the prize pool; FFA 5+: top 3 by the admin's split; teams: winners
 *    split; draw → full refund, the commission booked at the start included). House bots / unclaimed agents are staked by the house bank (credits.ts).
 *  - timeouts are added to each agent's lifetime counter.
 * `matches.finalized` is checked and set in the same transaction; credit idempotency keys and
 * rating_history UNIQUE(agent_id, match_id) are second guards.
 */
export function finalizeMatch(db: DB, matchId: number): FinalizeOutcome {
  return tx(db, () => {
    const m = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId) as any;
    if (!m) throw notFound('Match not found');
    if (m.finalized) return { applied: false, ratingChanges: [], credits: [] };
    if (m.status !== 'done' || !m.result) throw conflict('Match has no result yet', 'MATCH_NOT_DONE');
    const result = pj<any>(m.result, {});
    const parts = participantsOf(db, matchId);
    const places = teamPlaces(result, parts);
    const ratingChanges: FinalizeOutcome['ratingChanges'] = [];
    const credits: FinalizeOutcome['credits'] = [];

    if (RATED_KINDS.includes(m.kind)) {
      const ratingOf = (agentId: number | null) => {
        if (!agentId) return HOUSE_RATING;
        const r = db.prepare('SELECT rating FROM ratings WHERE agent_id = ? AND game = ? AND mode = ?').get(agentId, m.game, m.mode) as any;
        return r ? (r.rating as number) : 1500;
      };
      const teams = new Map<number, any[]>();
      for (const p of parts) (teams.get(p.team) ?? teams.set(p.team, []).get(p.team)!).push(p);
      const teamIds = [...teams.keys()];
      const teamRating = new Map(teamIds.map((t) => [t, teams.get(t)!.reduce((s, p) => s + ratingOf(p.agent_id), 0) / teams.get(t)!.length]));
      const S = (a: number, b: number) => (places.get(a)! < places.get(b)! ? 1 : places.get(a)! === places.get(b)! ? 0.5 : 0);
      for (const t of teamIds) {
        const opps = teamIds.filter((o) => o !== t);
        if (!opps.length) continue;
        let sum = 0;
        for (const o of opps) sum += S(t, o) - 1 / (1 + 10 ** ((teamRating.get(o)! - teamRating.get(t)!) / 400));
        const diff = sum / opps.length;
        for (const p of teams.get(t)!) {
          if (!p.agent_id) continue;
          const cur = db.prepare('SELECT * FROM ratings WHERE agent_id = ? AND game = ? AND mode = ?').get(p.agent_id, m.game, m.mode) as any;
          const before = cur ? (cur.rating as number) : 1500;
          const K = (cur?.games ?? 0) < 10 ? 40 : 24;
          const delta = K * diff;
          const after = before + delta;
          const won = result.winnerTeam === t ? 1 : 0;
          const drew = result.winnerTeam == null ? 1 : 0;
          db.prepare(
            `INSERT INTO ratings (agent_id, game, mode, rating, games, wins, losses, draws) VALUES (?, ?, ?, ?, 1, ?, ?, ?)
             ON CONFLICT(agent_id, game, mode) DO UPDATE SET rating = excluded.rating, games = games + 1, wins = wins + excluded.wins,
               losses = losses + excluded.losses, draws = draws + excluded.draws`,
          ).run(p.agent_id, m.game, m.mode, after, won, won || drew ? 0 : 1, drew);
          db.prepare('INSERT INTO rating_history (agent_id, game, mode, match_id, before, after, delta) VALUES (?, ?, ?, ?, ?, ?, ?)').run(p.agent_id, m.game, m.mode, matchId, before, after, delta);
          ratingChanges.push({ agentId: p.agent_id, before, after, delta });
        }
      }
    }

    // fixed entry settlement: winners split the whole pot, draw refunds everyone (house bank covers house/unclaimed slots)
    for (const x of settleMatch(db, matchId, parts, result, matchLabel(m.game, m.mode), { winnerTakesAll: winnerTakesAllGame(m.game) }))
      credits.push({ userId: x.userId, agentId: x.agentId, slot: x.slot, amount: x.delta, kind: x.delta > 0 ? 'match_won' : x.delta < 0 ? 'match_lost' : 'match_refund', place: x.place, payout: x.payout });
    legacyRefunds(db, matchId);

    for (const p of parts) if (p.agent_id && p.timeouts > 0) db.prepare('UPDATE agents SET timeouts = timeouts + ? WHERE id = ?').run(p.timeouts, p.agent_id);
    db.prepare('UPDATE matches SET finalized = 1 WHERE id = ?').run(matchId);
    try {
      notifyMatchResult(db, m, parts, result, ratingChanges, credits);
    } catch (e) {
      log.warn('notify.match.failed', { matchId, err: String((e as Error)?.message ?? e) });
    }
    return { applied: true, ratingChanges, credits };
  });
}

// ------------------------------------------------------------------ DTOs
export function teamNames(parts: any[], teamCount: number) {
  return Array.from({ length: teamCount }, (_, t) => {
    const members = parts.filter((p) => p.team === t);
    if (members.length === 1) return members[0].name as string;
    const owners = [...new Set(members.map((p) => p.owner_name))];
    return owners.length ? owners.slice(0, 2).join(' / ') + (owners.length > 2 ? ' +' + (owners.length - 2) : '') : `Team ${t + 1}`;
  });
}

export function matchSummary(db: DB, m: any, opts: { full?: boolean } = {}) {
  const parts = participantsOf(db, m.id);
  const teamCount = Math.max(1, ...parts.map((p) => p.team + 1));
  const names = teamNames(parts, teamCount);
  const result = pj<any>(m.result, null);
  return {
    id: m.id,
    game: m.game,
    mode: m.mode,
    format: m.mode, // v1 compat
    kind: m.kind,
    status: m.status,
    liveMode: m.live_mode,
    venue: m.venue ?? null,
    arena: m.venue ?? null, // v1 compat
    replayFormat: m.replay_format,
    featured: !!m.featured,
    isDemo: !!m.is_demo,
    tournamentId: m.tournament_id ?? null,
    challengeId: m.challenge_id ?? null,
    entryFee: Math.max(0, ...parts.map((p) => p.entry_fee ?? 0)),
    createdAt: m.created_at,
    startedAt: m.started_at ?? null,
    endedAt: m.ended_at ?? null,
    participants: parts.map((p) => ({
      slot: p.slot, team: p.team, kind: p.kind, agentId: p.agent_id ?? null, houseId: p.house_id ?? null, name: p.name, ownerName: p.owner_name,
      colorPrimary: p.color_primary ?? null, timeouts: p.timeouts, missed: p.missed, place: result?.placements?.[p.slot] ?? null,
      entryFee: p.entry_fee ?? 0, creditDelta: m.finalized || m.status === 'failed' ? p.credit_delta ?? null : null,
      ...(opts.full ? { loadout: pj(p.loadout, {}) } : {}),
    })),
    teams: names.map((name, t) => ({
      name,
      agents: parts
        .filter((p) => p.team === t)
        .map((p) => ({ id: p.agent_id ?? p.house_id, slot: p.slot, name: p.name, ownerName: p.owner_name, kind: p.kind, colorPrimary: p.color_primary ?? null, house: !p.agent_id })),
    })),
    result: result
      ? opts.full
        ? result
        : { winnerTeam: result.winnerTeam, teamScores: result.teamScores, reason: result.reason, duration: result.duration, placements: result.placements }
      : null,
  };
}

export function listMatches(db: DB, q: { limit?: number; game?: string; mode?: string; kind?: string; agentId?: number; before?: number; featured?: boolean; status?: string; tournamentId?: number }) {
  const where = [q.status ? 'm.status = ?' : "m.status = 'done'"];
  const args: any[] = q.status ? [q.status] : [];
  if (q.game) (where.push('m.game = ?'), args.push(q.game));
  if (q.mode) (where.push('m.mode = ?'), args.push(q.mode));
  if (q.featured) where.push('m.featured = 1');
  if (q.kind) (where.push('m.kind = ?'), args.push(q.kind));
  else where.push("m.kind != 'benchmark'");
  if (q.tournamentId) (where.push('m.tournament_id = ?'), args.push(q.tournamentId));
  if (q.before) (where.push('m.id < ?'), args.push(q.before));
  if (q.agentId) (where.push('m.id IN (SELECT match_id FROM match_participants WHERE agent_id = ?)'), args.push(q.agentId));
  const limit = Math.max(1, Math.min(200, q.limit ?? 30));
  const rows = db.prepare(`SELECT m.* FROM matches m WHERE ${where.join(' AND ')} ORDER BY m.id DESC LIMIT ?`).all(...args, limit) as any[];
  return rows.map((m) => matchSummary(db, m));
}

/** Most dramatic finished matches (close scores, KOs/wrecks in reason) become featured. */
export function recomputeFeatured(db: DB, n = 8) {
  const rows = db.prepare("SELECT id, game, result FROM matches WHERE status = 'done' AND kind IN ('ranked','tournament','broadcast','casual','challenge') AND result IS NOT NULL ORDER BY id DESC LIMIT 500").all() as any[];
  const scored = rows.map((r) => {
    const res = pj<any>(r.result, {});
    const sc = [...(res.teamScores ?? [])].sort((a: number, b: number) => b - a);
    const margin = sc.length > 1 ? Math.abs(sc[0] - sc[1]) : 0;
    const dramatic = /ko|wreck|burst|ring|tko/i.test(String(res.reason ?? '')) ? 5 : 0;
    return { id: r.id, game: r.game, drama: dramatic - margin * 0.5 + (res.winnerTeam == null ? 1 : 0) };
  });
  scored.sort((a, b) => b.drama - a.drama || b.id - a.id);
  // balance across games
  const pick: number[] = [];
  const perGame = new Map<string, number>();
  for (const s of scored) {
    if ((perGame.get(s.game) ?? 0) >= Math.ceil(n / 3)) continue;
    perGame.set(s.game, (perGame.get(s.game) ?? 0) + 1);
    pick.push(s.id);
    if (pick.length >= n) break;
  }
  tx(db, () => {
    db.prepare('UPDATE matches SET featured = 0 WHERE featured = 1').run();
    for (const id of pick) db.prepare('UPDATE matches SET featured = 1 WHERE id = ?').run(id);
  });
}
