/**
 * Pool financial snapshot. Written once at match creation (inside the creating transaction, before escrow) with the fee,
 * commission basis points, payout rule and rule version in force at that moment. Settlement reads ONLY this row, so later
 * configuration changes never affect an accepted entry. Matches created before this feature have no row and settle with
 * no commission (grandfathered).
 */
import type { DB } from '../db.js';
import { getGame } from '../games.js';
import { DEFAULT_PAYOUT_SPLIT_BPS, getCommissionBps, getEntryFeeOverride, getPayoutRuleOverride, getPayoutSplitBps, parseSplit, ruleVersion, type PayoutRule } from './config.js';

export interface PoolSnapshot {
  pool_ref: string; match_id: number; game: string; entry_fee: number; commission_bps: number; payout_rule: PayoutRule; payout_split: string | null;
  rule_version: number; status: 'open' | 'settled' | 'refunded'; gross_pot: number | null; commission_amount: number | null; prize_pool: number | null;
}

const gameRule = (game: string): PayoutRule => { try { return getGame(game).winnerTakesAll ? 'winner_takes_all' : 'default'; } catch { return 'default'; } };

/** Terms a NEW pool would get right now. */
export function currentTerms(db: DB, game: string, defaultFee: number) {
  return {
    entryFee: getEntryFeeOverride(db, game) ?? defaultFee,
    commissionBps: getCommissionBps(db, game),
    payoutRule: getPayoutRuleOverride(db, game) ?? gameRule(game),
    payoutSplitBps: getPayoutSplitBps(db),
    ruleVersion: ruleVersion(db),
  };
}

/** The prize split a pool was created with, as fractions of the prize pool (legacy pools: 50 / 30 / 20). */
export const splitOf = (snap: { payout_split?: string | null } | undefined | null): [number, number, number] =>
  (parseSplit(snap?.payout_split ?? null) ?? DEFAULT_PAYOUT_SPLIT_BPS).map((b) => b / 10_000) as [number, number, number];

export function snapshotPool(db: DB, matchId: number, game: string, terms: ReturnType<typeof currentTerms>) {
  db.prepare('INSERT OR IGNORE INTO game_pool_financials (pool_ref, match_id, game, entry_fee, commission_bps, payout_rule, payout_split, rule_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    `match:${matchId}`, matchId, game, terms.entryFee, terms.commissionBps, terms.payoutRule, terms.payoutSplitBps.join(','), terms.ruleVersion,
  );
}

export const getPoolSnapshot = (db: DB, matchId: number) => db.prepare('SELECT * FROM game_pool_financials WHERE match_id = ?').get(matchId) as PoolSnapshot | undefined;

export function closePool(db: DB, matchId: number, p: { status: 'settled' | 'refunded'; gross: number; commission: number; prize: number }) {
  db.prepare("UPDATE game_pool_financials SET status = ?, gross_pot = ?, commission_amount = ?, prize_pool = ?, settled_at = COALESCE(settled_at, strftime('%Y-%m-%dT%H:%M:%fZ','now')) WHERE match_id = ?").run(p.status, p.gross, p.commission, p.prize, matchId);
}

/** One allocation per pool (UNIQUE pool_ref): replaying settlement can never accrue commission twice. */
export function recordAllocation(db: DB, p: { matchId: number; game: string; amount: number; bps: number; gross: number }) {
  if (p.amount <= 0) return;
  db.prepare('INSERT OR IGNORE INTO commission_allocations (pool_ref, match_id, game, amount, commission_bps, gross_pot) VALUES (?, ?, ?, ?, ?, ?)').run(`match:${p.matchId}`, p.matchId, p.game, p.amount, p.bps, p.gross);
}

// ---------------------------------------------------------------- tournament pools
// A tournament pool shares game_pool_financials and commission_allocations with matches so reconciliation and revenue
// settlement cover it. pool_ref is `tournament:<id>` and match_id holds `-id` (negative, never collides with a match id).
export const tournamentPoolRef = (tournamentId: number) => `tournament:${tournamentId}`;

/** Written once in the creating transaction: fee, commission bps, payout rule and rule version in force right now. */
export function snapshotTournamentPool(db: DB, tournamentId: number, game: string, terms: ReturnType<typeof currentTerms>) {
  db.prepare('INSERT OR IGNORE INTO game_pool_financials (pool_ref, match_id, game, entry_fee, commission_bps, payout_rule, payout_split, rule_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    tournamentPoolRef(tournamentId), -tournamentId, game, terms.entryFee, terms.commissionBps, terms.payoutRule, terms.payoutSplitBps.join(','), terms.ruleVersion,
  );
}
/** undefined = tournament created before this feature (grandfathered: no commission, no funded subsidy). */
export const getTournamentSnapshot = (db: DB, tournamentId: number) =>
  db.prepare('SELECT * FROM game_pool_financials WHERE pool_ref = ?').get(tournamentPoolRef(tournamentId)) as PoolSnapshot | undefined;

export function closeTournamentPool(db: DB, tournamentId: number, p: { status: 'settled' | 'refunded'; gross: number; commission: number; prize: number }) {
  db.prepare("UPDATE game_pool_financials SET status = ?, gross_pot = ?, commission_amount = ?, prize_pool = ?, settled_at = COALESCE(settled_at, strftime('%Y-%m-%dT%H:%M:%fZ','now')) WHERE pool_ref = ?").run(p.status, p.gross, p.commission, p.prize, tournamentPoolRef(tournamentId));
}

export function recordTournamentAllocation(db: DB, p: { tournamentId: number; game: string; amount: number; bps: number; gross: number }) {
  if (p.amount <= 0) return;
  db.prepare('INSERT OR IGNORE INTO commission_allocations (pool_ref, match_id, game, amount, commission_bps, gross_pot) VALUES (?, ?, ?, ?, ?, ?)').run(tournamentPoolRef(p.tournamentId), -p.tournamentId, p.game, p.amount, p.bps, p.gross);
}

// ---------------------------------------------------------------- commission at start (any pool)
/** Revenue allocation for a pool's commission (one per pool_ref, idempotent). `poolMatchId` is the pool row's match_id. */
export function insertAllocation(db: DB, p: { poolRef: string; poolMatchId: number; game: string; amount: number; bps: number; gross: number }) {
  if (p.amount <= 0) return;
  db.prepare('INSERT OR IGNORE INTO commission_allocations (pool_ref, match_id, game, amount, commission_bps, gross_pot) VALUES (?, ?, ?, ?, ?, ?)').run(p.poolRef, p.poolMatchId, p.game, p.amount, p.bps, p.gross);
}
/**
 * A refunded pool gives its commission back. Not yet sent to the revenue wallet: the allocation is withdrawn ('released'), and a
 * queued per match fee transfer then finds nothing to send. Already in a revenue settlement, or its fee transfer is in flight:
 * it stays revenue and the house bank pays the refund ('in_revenue').
 */
export function releaseAllocation(db: DB, poolRef: string): 'released' | 'in_revenue' | 'none' {
  const a = db.prepare('SELECT id, settlement_id FROM commission_allocations WHERE pool_ref = ?').get(poolRef) as any;
  if (!a) return 'none';
  if (a.settlement_id != null) return 'in_revenue';
  // its per match platform fee transfer is already signed and broadcast: it may land, so it counts as revenue
  const memo = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'onchain_memo_events'").get();
  const sending = memo && db.prepare(`SELECT 1 FROM onchain_memo_events WHERE kind = 'platform_fee' AND status = 'funding'
    AND (CASE WHEN source_type = 'tournament' THEN 'tournament:' ELSE 'match:' END) || source_id = ?`).get(poolRef);
  if (sending) return 'in_revenue';
  db.prepare('DELETE FROM commission_allocations WHERE id = ?').run(a.id);
  return 'released';
}
