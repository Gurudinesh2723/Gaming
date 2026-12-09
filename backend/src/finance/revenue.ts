/**
 * Commission to revenue. Commission accrues in the platform_commission house account at settlement (ledger only). It
 * becomes real revenue only by moving treasury surplus through the existing revenue transfer (wallet/transfers.ts), which
 * already refuses to touch player balances, withdrawals in flight, transfers in flight or the reserve. A revenue
 * Settlement states follow the MIDEARTH platform_fee machine: pending, sending (transfer signed and broadcast), completed or failed
 * (failed releases its allocations, which is the retry). A settlement groups whole commission allocations, never more than the surplus, and is blocked by the settlement hold.
 */
import { ensureMemoSchema } from './memo/schema.js';
import type { DB } from '../db.js';
import { audit, tx } from '../db.js';
import { HttpError } from '../util.js';
import type { Chain } from '../wallet/chain.js';
import { createRevenueTransfer, platformPosition } from '../wallet/transfers.js';
import { clearIssue, raiseIssue } from '../wallet/wallets.js';
import { assertNoSettlementHold } from './reconcile.js';
import { assertNotPaused } from './pause.js';

export function commissionSummary(db: DB) {
  const one = (sql: string) => Number((db.prepare(sql).get() as any).s ?? 0);
  return {
    accrued: one('SELECT COALESCE(SUM(amount),0) s FROM commission_allocations'),
    unsettled: one('SELECT COALESCE(SUM(amount),0) s FROM commission_allocations WHERE settlement_id IS NULL'),
    inSettlement: one("SELECT COALESCE(SUM(a.amount),0) s FROM commission_allocations a JOIN revenue_settlements r ON r.id = a.settlement_id WHERE r.status IN ('pending','sending')"),
    settled: one("SELECT COALESCE(SUM(a.amount),0) s FROM commission_allocations a JOIN revenue_settlements r ON r.id = a.settlement_id WHERE r.status = 'completed'"),
    byGame: db.prepare('SELECT game, COUNT(*) pools, SUM(amount) commission, SUM(gross_pot) grossPot FROM commission_allocations GROUP BY game ORDER BY game').all(),
  };
}

/** Sync revenue settlements with their transfer: completed transfers complete them, failed ones release their allocations. */
export function syncRevenueSettlements(db: DB) {
  for (const r of db.prepare("SELECT * FROM revenue_settlements WHERE status IN ('pending','sending') AND transfer_id IS NOT NULL").all() as any[]) {
    const t = db.prepare('SELECT status FROM platform_transfers WHERE id = ?').get(r.transfer_id) as any;
    if (!t) continue;
    if (t.status === 'processing' && r.status !== 'sending') db.prepare("UPDATE revenue_settlements SET status = 'sending', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(r.id);
    else if (t.status === 'completed') db.prepare("UPDATE revenue_settlements SET status = 'completed', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(r.id);
    else if (t.status === 'failed') failSettlement(db, r.id, 'transfer failed');
  }
}

function failSettlement(db: DB, id: number, note: string) {
  tx(db, () => {
    db.prepare('UPDATE commission_allocations SET settlement_id = NULL WHERE settlement_id = ?').run(id);
    db.prepare("UPDATE revenue_settlements SET status = 'failed', note = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(note.slice(0, 200), id);
  });
}

export async function settleRevenue(db: DB, chain: Chain, p: { adminId?: number } = {}) {
  assertNoSettlementHold(db);
  assertNotPaused(db);
  syncRevenueSettlements(db);
  if (db.prepare("SELECT 1 FROM revenue_settlements WHERE status IN ('pending','sending')").get()) throw new HttpError(409, 'A revenue settlement is still in flight', 'SETTLEMENT_IN_FLIGHT');
  // A pool whose platform fee is being paid by its own per match transfer (memo outbox, kind platform_fee) is left to that transfer.
  ensureMemoSchema(db);
  const open = db.prepare(`SELECT a.id, a.amount FROM commission_allocations a WHERE a.settlement_id IS NULL AND NOT EXISTS (
      SELECT 1 FROM onchain_memo_events m WHERE m.kind = 'platform_fee' AND m.status IN ('pending','funding')
        AND (CASE WHEN m.source_type = 'tournament' THEN 'tournament:' ELSE 'match:' END) || m.source_id = a.pool_ref)
    ORDER BY a.id`).all() as { id: number; amount: number }[];
  if (!open.length) return { settled: 0, reason: 'no unsettled commission' as const };
  const pos = await platformPosition(db, chain);
  let amount = 0;
  const ids: number[] = [];
  for (const a of open) {
    if (amount + a.amount > pos.surplus) break;
    amount += a.amount;
    ids.push(a.id);
  }
  if (!ids.length) return { settled: 0, reason: 'treasury surplus is below the next allocation' as const, surplus: pos.surplus };
  const sid = tx(db, () => {
    const id = Number(db.prepare('INSERT INTO revenue_settlements (idem_key, amount, created_by) VALUES (?, ?, ?)').run(`revenue:${ids[0]}-${ids[ids.length - 1]}`, amount, p.adminId ?? null).lastInsertRowid);
    db.prepare(`UPDATE commission_allocations SET settlement_id = ? WHERE id IN (${ids.map(() => '?').join(',')}) AND settlement_id IS NULL`).run(id, ...ids);
    return id;
  });
  try {
    const t = await createRevenueTransfer(db, chain, { amountAc: amount, adminId: p.adminId, source: p.adminId ? 'admin' : 'auto' });
    db.prepare('UPDATE revenue_settlements SET transfer_id = ? WHERE id = ?').run(t.id, sid);
    syncRevenueSettlements(db);
    if (p.adminId) audit(db, p.adminId, 'finance.revenue_settle', 'revenue_settlement', sid, { amount, allocations: ids.length, transferId: t.id });
    return { settled: amount, settlementId: sid, transferId: t.id as string, allocations: ids.length };
  } catch (e) {
    failSettlement(db, sid, String((e as Error).message));
    throw e;
  }
}

export const listSettlements = (db: DB, limit = 50) => db.prepare('SELECT id, amount, status, transfer_id AS transferId, note, created_at AS createdAt, updated_at AS updatedAt FROM revenue_settlements ORDER BY id DESC LIMIT ?').all(limit);

/**
 * Reserve checks ported from MIDEARTH reconciliation `_check_balances`: the treasury must be able to move everything already
 * queued (critical), and total player liability above the treasury is informational. Issues clear themselves.
 */
export async function checkRevenueReserves(db: DB, chain: Chain) {
  const pos = await platformPosition(db, chain);
  const queued = pos.withdrawalsOwed + pos.transfersOut;
  if (pos.treasuryAc < queued) raiseIssue(db, 'treasury_insufficient_idle', 'critical', 'wallet', 'TREASURY', { held: pos.treasuryAc, needed: queued });
  else clearIssue(db, 'treasury_insufficient_idle', 'TREASURY');
  if (pos.treasuryAc < pos.players) raiseIssue(db, 'vc_liability_exceeds_treasury', 'warning', 'wallet', 'TREASURY', { players: pos.players, treasury: pos.treasuryAc });
  else clearIssue(db, 'vc_liability_exceeds_treasury', 'TREASURY');
  return pos;
}
