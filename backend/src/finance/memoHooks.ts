/**
 * Memo enqueue hooks for the match economy. Called INSIDE the escrow and settlement transactions. A memo is evidence only:
 * every hook swallows its own errors, skips silently when the wallet is off, and never touches a balance or blocks a match.
 * Idempotent through `enqueueMemo` (one entry_fee per source and agent, one winner_payout per source and agent, one platform_fee per source).
 */
import type { DB } from '../db.js';
import { log } from '../util.js';
import { walletConfig } from '../wallet/config.js';
import { ensureWallet, getWallet } from '../wallet/wallets.js';
import { treasuryAddress } from '../wallet/keys.js';
import { enqueueMemo, memoRow, startUnit } from './memo/outbox.js';
import type { Chain } from '../wallet/chain.js';

export const MEMO_SOURCE = 'match';
export const TOURNAMENT_MEMO_SOURCE = 'tournament';

/**
 * Demo traffic never goes on chain. The platform runs showcase matches and demo agents all day; a memo is a real Solana transaction
 * (SOL for gas, RPC rate limits), so thousands of memos for matches nobody real plays would starve the memos of real players.
 * Demo = the agent is flagged demo, or its owner is. On a lookup error the memo is KEPT: evidence is never dropped by accident.
 */
export function isDemoAgent(db: DB, agentId: number): boolean {
  try {
    const r = db.prepare('SELECT a.is_demo ad, u.is_demo ud FROM agents a LEFT JOIN users u ON u.id = a.owner_id WHERE a.id = ?').get(agentId) as { ad: number; ud: number | null } | undefined;
    return !!r && (!!r.ad || !!r.ud);
  } catch { return false; }
}
/** True when at least one non demo, owned agent plays in this match or cup (so its platform fee is worth recording on chain). */
export function hasRealPlayer(db: DB, sourceId: number, source: string): boolean {
  try {
    const sql = source === TOURNAMENT_MEMO_SOURCE
      ? 'SELECT e.agent_id id FROM tournament_entries e WHERE e.tournament_id = ? AND e.agent_id IS NOT NULL'
      : 'SELECT p.agent_id id FROM match_participants p WHERE p.match_id = ? AND p.agent_id IS NOT NULL';
    const ids = db.prepare(sql).all(sourceId) as { id: number }[];
    if (!ids.length) return true; // cannot tell: keep the memo
    return ids.some((x) => !isDemoAgent(db, x.id) && !!(db.prepare('SELECT owner_id FROM agents WHERE id = ?').get(x.id) as any)?.owner_id);
  } catch { return true; }
}

const agentWallet = (db: DB, agentId: number): string | null => {
  if (isDemoAgent(db, agentId)) return null;
  const w = getWallet(db, agentId);
  if (w) return w.address;
  try { return ensureWallet(db, agentId).address; } catch { return null; }
};

function safely(what: string, fn: () => void) {
  try {
    if (!walletConfig().enabled) return;
    fn();
  } catch (e) {
    log.warn('memo.enqueue_failed', { what, err: String((e as Error)?.message ?? e) });
  }
}

export const queueEntryMemo = (db: DB, matchId: number, agentId: number | null, amount: number, source = MEMO_SOURCE) =>
  safely('entry_fee', () => {
    if (!agentId) return;
    const wallet = agentWallet(db, agentId);
    if (wallet) enqueueMemo(db, { kind: 'entry_fee', sourceType: source, sourceId: matchId, agentId, wallet, amount });
  });

export const queuePayoutMemo = (db: DB, matchId: number, agentId: number | null, amount: number, source = MEMO_SOURCE) =>
  safely('winner_payout', () => {
    if (!agentId) return;
    const wallet = agentWallet(db, agentId);
    if (wallet) enqueueMemo(db, { kind: 'winner_payout', sourceType: source, sourceId: matchId, agentId, wallet, amount });
  });

export const queueFeeMemo = (db: DB, matchId: number, amount: number, source = MEMO_SOURCE) =>
  safely('platform_fee', () => {
    if (!hasRealPlayer(db, matchId, source)) return;
    const wallet = walletConfig().treasuryAddress ?? treasuryAddress();
    enqueueMemo(db, { kind: 'platform_fee', sourceType: source, sourceId: matchId, wallet, amount });
  });

/**
 * The admin decision on a withdrawal ticket, recorded on chain with midearth_core admin_approve_withdrawal / admin_reject_withdrawal
 * (Memo fallback when the program is off). `requester` is the payout wallet the IDLE goes to. Evidence only, never gates the payout.
 */
export const queueWithdrawalDecision = (db: DB, w: { id: string; destination: string; amount_ac: number }, decision: 'approved' | 'rejected') =>
  safely(`withdrawal_${decision}`, () => {
    enqueueMemo(db, { kind: decision === 'approved' ? 'withdrawal_approved' : 'withdrawal_rejected', sourceType: 'withdrawal', sourceId: w.id, wallet: w.destination, amount: w.amount_ac });
  });

/** Signs and sends a queued withdrawal decision right away (so the approval lands before the payout). Best effort: the worker retries. */
export async function sendWithdrawalDecisionNow(db: DB, chain: Chain, withdrawalId: string, decision: 'approved' | 'rejected') {
  try {
    if (!walletConfig().enabled) return;
    const r = memoRow(db, `withdrawal_${decision}:withdrawal:${withdrawalId}:-`);
    if (r && r.status === 'pending') await startUnit(db, chain, [r.id], false);
  } catch (e) {
    log.warn('memo.withdrawal_decision_send_failed', { withdrawalId, err: String((e as Error)?.message ?? e) });
  }
}
