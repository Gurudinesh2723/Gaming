/**
 * Joining bonus reversal: when the admin lowers the joining bonus, owners who joined under a higher bonus can be brought down
 * to the new amount. Only the UNSPENT part of the extra bonus is removed. Deposits, winnings and every other grant stay untouched.
 *
 * Per owner (role 'user'):
 *   granted   = joining bonus received (credit_tx kind 'signup')
 *   reversed  = joining bonus already removed by earlier reversals (kind 'signup_adjust', negative)
 *   extra     = granted - reversed - target                   (nothing to do when <= 0)
 *   unspent   = max(0, granted - reversed - net wagered)       (the platform's rule: bonus is wagered first, as in withdrawals)
 *   remove    = min(extra, unspent, balance)                   (never below zero, never deposits or winnings)
 * Owners with a match in progress or an open withdrawal are skipped this time and can be reversed in a later run.
 *
 * Applying writes one `signup_adjust` ledger row per owner (journal counter account promo_issuance, so the promo issued total
 * goes down by the same amount) and one audit row per owner plus a summary audit row. The idempotency key carries the amount
 * already reversed, so a replay or a double click never removes twice.
 */
import type { DB } from '../db.js';
import { tx } from '../db.js';
import { applyCredit, balanceOf } from '../credits.js';

const WAGER_KINDS = ['match_entry', 'tournament_entry', 'challenge_stake', 'ranked_entry', 'match_refund', 'tournament_refund', 'challenge_refund', 'ranked_refund'];
const qs = (n: number) => Array(n).fill('?').join(',');

export type ReversalStatus = 'remove' | 'nothing_left' | 'skip_live_match' | 'skip_open_withdrawal';
export interface ReversalRow {
  userId: number; name: string; agents: string[]; balance: number; granted: number; alreadyRemoved: number; extra: number; unspent: number;
  remove: number; newBalance: number; status: ReversalStatus;
}
export interface ReversalPlan {
  target: number; rows: ReversalRow[];
  totals: { owners: number; toRemove: number; removeCount: number; skipped: number; nothingLeft: number };
}

export function planBonusReversal(db: DB, target: number): ReversalPlan {
  if (!Number.isInteger(target) || target < 0) throw new Error('target must be a whole number of at least 0');
  const owners = db.prepare(
    `SELECT u.id, u.display_name name,
            COALESCE(SUM(CASE WHEN t.kind = 'signup' THEN t.amount END), 0) granted,
            -COALESCE(SUM(CASE WHEN t.kind = 'signup_adjust' THEN t.amount END), 0) reversed
       FROM users u JOIN credit_tx t ON t.user_id = u.id
      WHERE u.role = 'user' AND t.kind IN ('signup','signup_adjust')
      GROUP BY u.id ORDER BY u.id`,
  ).all() as any[];
  const wageredQ = db.prepare(`SELECT COALESCE(SUM(amount),0) s FROM credit_tx WHERE user_id = ? AND kind IN (${qs(WAGER_KINDS.length)})`);
  const liveQ = db.prepare(
    `SELECT 1 FROM credit_tx t JOIN matches m ON 'match:' || m.id = t.ref
      WHERE t.user_id = ? AND t.kind = 'match_entry' AND m.finalized = 0 AND m.status IN ('pending','live')
        AND NOT EXISTS (SELECT 1 FROM credit_tx r WHERE r.user_id = t.user_id AND r.ref = t.ref AND r.kind IN ('match_payout','match_refund')) LIMIT 1`,
  );
  const wdQ = db.prepare("SELECT 1 FROM withdrawals WHERE user_id = ? AND status IN ('pending','processing','manual_review','reconciliation_required') LIMIT 1");
  const agentsQ = db.prepare('SELECT name FROM agents WHERE owner_id = ? ORDER BY id');

  const rows: ReversalRow[] = [];
  for (const o of owners) {
    const granted = Number(o.granted), alreadyRemoved = Number(o.reversed);
    const extra = granted - alreadyRemoved - target;
    if (extra <= 0) continue;
    const balance = balanceOf(db, o.id);
    const wagered = Math.max(0, -Number((wageredQ.get(o.id, ...WAGER_KINDS) as any).s));
    const unspent = Math.max(0, granted - alreadyRemoved - wagered);
    const can = Math.max(0, Math.min(extra, unspent, balance));
    let status: ReversalStatus = can > 0 ? 'remove' : 'nothing_left';
    if (status === 'remove' && liveQ.get(o.id)) status = 'skip_live_match';
    else if (status === 'remove' && wdQ.get(o.id)) status = 'skip_open_withdrawal';
    const remove = status === 'remove' ? can : 0;
    const agents = (agentsQ.all(o.id) as any[]).map((a) => a.name as string);
    rows.push({ userId: o.id, name: o.name ?? `#${o.id}`, agents, balance, granted, alreadyRemoved, extra, unspent, remove, newBalance: balance - remove, status });
  }
  const removing = rows.filter((r) => r.status === 'remove');
  return {
    target, rows,
    totals: {
      owners: rows.length, toRemove: removing.reduce((s, r) => s + r.remove, 0), removeCount: removing.length,
      skipped: rows.filter((r) => r.status.startsWith('skip')).length, nothingLeft: rows.filter((r) => r.status === 'nothing_left').length,
    },
  };
}

/**
 * Applies the plan in ONE transaction, recomputed inside it (so it always matches the ledger at that instant). `expectedTotal`
 * is what the admin saw in the preview: if the ledger moved since, nothing is written and the caller gets a fresh preview.
 */
export function applyBonusReversal(db: DB, target: number, expectedTotal: number, audit: (userId: number, data: any) => void) {
  return tx(db, () => {
    const plan = planBonusReversal(db, target);
    if (plan.totals.toRemove !== expectedTotal) return { applied: false as const, reason: 'changed' as const, plan };
    const done: ReversalRow[] = [];
    for (const r of plan.rows) {
      if (r.status !== 'remove' || r.remove <= 0) continue;
      const out = applyCredit(db, r.userId, -r.remove, 'signup_adjust', `signup_adjust:${r.userId}:${r.alreadyRemoved}`,
        `Joining bonus lowered to ${target} IDLE: ${r.remove} unspent bonus IDLE removed`);
      if (!out.applied) continue;
      audit(r.userId, { target, removed: r.remove, balanceBefore: r.balance, balanceAfter: out.balance, granted: r.granted, unspent: r.unspent });
      done.push({ ...r, newBalance: out.balance });
    }
    return { applied: true as const, target, owners: done.length, removed: done.reduce((s, r) => s + r.remove, 0), rows: done, skipped: plan.rows.filter((r) => r.status.startsWith('skip')) };
  });
}
