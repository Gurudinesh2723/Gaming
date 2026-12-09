/**
 * Balance bucket projections per owner, derived from the journal (not a second balance):
 *   total              what the owner holds (journal account user:<id>, equals users.credits)
 *   promoLocked        promotional IDLE not yet wagered. Promo IDLE is never withdrawable (owner decision D4)
 *   availableToPlay    total (promo and earned IDLE both play)
 *   pendingWithdrawal  IDLE already debited into an open withdrawal (informational, no longer in total)
 *   inPools            stakes escrowed in matches that are not finalized (already out of total)
 *   withdrawable       total minus promoLocked
 */
import type { DB } from '../db.js';
import { PROMO_KINDS, userAccount } from './journal.js';

const WAGER_KINDS = ['match_entry', 'tournament_entry', 'challenge_stake', 'ranked_entry', 'match_refund', 'tournament_refund', 'challenge_refund', 'ranked_refund'];
const qs = (n: number) => Array(n).fill('?').join(',');

export function balanceBuckets(db: DB, userId: number) {
  const one = (sql: string, ...a: any[]) => Number((db.prepare(sql).get(...a) as any).s ?? 0);
  const total = one('SELECT COALESCE(SUM(amount),0) s FROM ledger_entries WHERE account = ?', userAccount(userId));
  const kinds = [...PROMO_KINDS, 'admin_adjust'];
  // grants, net of joining bonus reversals (signup_adjust rows are negative and remove unspent bonus)
  const promoGranted = Math.max(0, one(
    `SELECT COALESCE(SUM(e.amount),0) s FROM ledger_entries e JOIN ledger_journals j ON j.id = e.journal_id WHERE e.account = ? AND ((e.amount > 0 AND j.kind IN (${qs(kinds.length)})) OR j.kind = 'signup_adjust')`,
    userAccount(userId), ...kinds,
  ));
  const wagered = Math.max(0, -one(`SELECT COALESCE(SUM(e.amount),0) s FROM ledger_entries e JOIN ledger_journals j ON j.id = e.journal_id WHERE e.account = ? AND j.kind IN (${qs(WAGER_KINDS.length)})`, userAccount(userId), ...WAGER_KINDS));
  const promoLocked = Math.max(0, promoGranted - wagered);
  const pendingWithdrawal = one("SELECT COALESCE(SUM(amount_ac),0) s FROM withdrawals WHERE user_id = ? AND status IN ('pending','processing','manual_review','reconciliation_required')", userId);
  const inPools = one(
    `SELECT COALESCE(SUM(-t.amount),0) s FROM credit_tx t WHERE t.user_id = ? AND t.kind = 'match_entry'
       AND EXISTS (SELECT 1 FROM matches m WHERE 'match:' || m.id = t.ref AND m.finalized = 0 AND m.status IN ('pending','live'))`,
    userId,
  );
  return { total, availableToPlay: total, promoLocked, pendingWithdrawal, inPools, withdrawable: Math.max(0, total - promoLocked) };
}

/** Per agent attribution of one owner's journal entries (entries, payouts, refunds, net). */
export function agentAttribution(db: DB, ownerId: number) {
  return db.prepare(
    `SELECT e.agent_id AS agentId, COALESCE(SUM(CASE WHEN e.amount < 0 THEN e.amount ELSE 0 END),0) AS spent, COALESCE(SUM(CASE WHEN e.amount > 0 THEN e.amount ELSE 0 END),0) AS received, SUM(e.amount) AS net
       FROM ledger_entries e WHERE e.account = ? AND e.agent_id IS NOT NULL GROUP BY e.agent_id ORDER BY e.agent_id`,
  ).all(userAccount(ownerId));
}
