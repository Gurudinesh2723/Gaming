/**
 * Reconciliation: proves credit_tx, house_ledger, the journal, pool snapshots and commission allocations agree.
 * A failed run raises the settlement hold (settings key `finance.settlement_hold`) which blocks revenue transfers
 * until a finance_config admin releases it. Match settlement and player balances are never blocked by the hold.
 */
import type { DB } from '../db.js';
import { audit } from '../db.js';
import { HttpError } from '../util.js';
import { COMMISSION_ACCOUNT, HOUSE_ACCOUNT } from './journal.js';

export interface Check { name: string; ok: boolean; detail: string; sample?: unknown[] }
const HOLD_KEY = 'finance.settlement_hold';
const n = (db: DB, sql: string, ...a: any[]) => Number((db.prepare(sql).get(...a) as any).s ?? 0);

export function reconcile(db: DB): { ok: boolean; checks: Check[] } {
  const checks: Check[] = [];
  const add = (name: string, bad: number, detail: string, sample: unknown[] = []) => checks.push({ name, ok: bad === 0, detail: bad === 0 ? 'ok' : detail, ...(bad ? { sample: sample.slice(0, 10) } : {}) });

  const unbalanced = db.prepare('SELECT journal_id AS journalId, SUM(amount) AS s FROM ledger_entries GROUP BY journal_id HAVING SUM(amount) != 0').all();
  add('journals_balanced', unbalanced.length, `${unbalanced.length} journals do not sum to zero`, unbalanced);

  const noEntries = n(db, 'SELECT COUNT(*) s FROM ledger_journals j WHERE NOT EXISTS (SELECT 1 FROM ledger_entries e WHERE e.journal_id = j.id)');
  add('journals_have_entries', noEntries, `${noEntries} journals have no entries`);

  const missU = n(db, `SELECT COUNT(*) s FROM credit_tx t WHERE NOT EXISTS (SELECT 1 FROM ledger_journals j WHERE j.idem_key = 'u:' || t.idem_key)`);
  const missH = n(db, `SELECT COUNT(*) s FROM house_ledger h WHERE NOT EXISTS (SELECT 1 FROM ledger_journals j WHERE j.idem_key = 'h:' || h.idem_key)`);
  add('every_ledger_row_journaled', missU + missH, `${missU} credit_tx rows and ${missH} house_ledger rows have no journal`);
  const orphanJ = n(db, `SELECT COUNT(*) s FROM ledger_journals j WHERE (j.idem_key LIKE 'u:%' AND NOT EXISTS (SELECT 1 FROM credit_tx t WHERE t.idem_key = substr(j.idem_key, 3))) OR (j.idem_key LIKE 'h:%' AND NOT EXISTS (SELECT 1 FROM house_ledger h WHERE h.idem_key = substr(j.idem_key, 3)))`);
  add('no_orphan_journals', orphanJ, `${orphanJ} journals have no ledger row`);

  const userBad = db.prepare(
    `SELECT * FROM (SELECT u.id AS userId, u.credits AS cache,
        (SELECT COALESCE(SUM(amount),0) FROM credit_tx WHERE user_id = u.id) AS creditTx,
        (SELECT COALESCE(SUM(amount),0) FROM ledger_entries WHERE account = 'user:' || u.id) AS journal
       FROM users u) x WHERE x.cache != x.creditTx OR x.cache != x.journal`,
  ).all();
  add('user_balances_agree', userBad.length, `${userBad.length} users where users.credits, credit_tx and the journal disagree`, userBad);

  const houseLedger = n(db, 'SELECT COALESCE(SUM(amount),0) s FROM house_ledger');
  const houseJournal = n(db, 'SELECT COALESCE(SUM(amount),0) s FROM ledger_entries WHERE account IN (?, ?)', HOUSE_ACCOUNT, COMMISSION_ACCOUNT);
  add('house_balance_agrees', houseLedger === houseJournal ? 0 : 1, `house_ledger ${houseLedger} vs journal ${houseJournal}`);

  const commLedger = n(db, "SELECT COALESCE(SUM(amount),0) s FROM house_ledger WHERE kind = 'house_commission'");
  const commJournal = n(db, 'SELECT COALESCE(SUM(amount),0) s FROM ledger_entries WHERE account = ?', COMMISSION_ACCOUNT);
  const commAlloc = n(db, 'SELECT COALESCE(SUM(amount),0) s FROM commission_allocations');
  add('commission_agrees', commLedger === commJournal && commJournal === commAlloc ? 0 : 1, `house_ledger ${commLedger}, journal ${commJournal}, allocations ${commAlloc}`);

  const poolBad = db.prepare(
    `SELECT e.account AS account, SUM(e.amount) AS s FROM ledger_entries e JOIN matches m ON e.account = 'pool:match:' || m.id
      WHERE m.finalized = 1 OR m.status = 'failed' GROUP BY e.account HAVING SUM(e.amount) != 0`,
  ).all();
  add('settled_pools_net_zero', poolBad.length, `${poolBad.length} finished pools still hold escrow`, poolBad);

  const tourBad = db.prepare(
    `SELECT e.account AS account, SUM(e.amount) AS s FROM ledger_entries e JOIN tournaments t ON e.account = 'pool:tournament:' || t.id
      WHERE t.status IN ('completed','cancelled') AND EXISTS (SELECT 1 FROM game_pool_financials g WHERE g.pool_ref = 'tournament:' || t.id) GROUP BY e.account HAVING SUM(e.amount) != 0`,
  ).all();
  add('settled_tournament_pools_net_zero', tourBad.length, `${tourBad.length} finished tournaments still hold escrow`, tourBad);

  const snapBad = db.prepare("SELECT match_id AS matchId FROM game_pool_financials WHERE status = 'settled' AND (gross_pot != commission_amount + prize_pool OR commission_amount != (gross_pot * commission_bps) / 10000)").all();
  add('pool_snapshots_conserve', snapBad.length, `${snapBad.length} settled pools where pot != prize + commission`, snapBad);

  const allocBad = db.prepare(
    "SELECT a.pool_ref AS poolRef FROM commission_allocations a LEFT JOIN game_pool_financials g ON g.pool_ref = a.pool_ref WHERE g.pool_ref IS NULL OR g.commission_amount != a.amount",
  ).all();
  add('allocations_match_pools', allocBad.length, `${allocBad.length} allocations without a matching settled pool`, allocBad);

  // MIDEARTH `platform_fee_missing`: a settled pool with a positive cut must have exactly one allocation.
  const feeMissing = db.prepare("SELECT g.match_id AS matchId FROM game_pool_financials g WHERE g.status = 'settled' AND g.commission_amount > 0 AND NOT EXISTS (SELECT 1 FROM commission_allocations a WHERE a.pool_ref = g.pool_ref)").all();
  add('commission_allocation_present', feeMissing.length, `${feeMissing.length} settled pools with commission but no allocation`, feeMissing);

  const settleBad = n(db, "SELECT COUNT(*) s FROM revenue_settlements r WHERE r.status != 'failed' AND r.amount != (SELECT COALESCE(SUM(amount),0) FROM commission_allocations a WHERE a.settlement_id = r.id)");
  add('revenue_settlements_match_allocations', settleBad, `${settleBad} revenue settlements whose amount differs from their allocations`);

  return { ok: checks.every((c) => c.ok), checks };
}

export const getHold = (db: DB): { reason: string; runId: number | null; at: string } | null => {
  const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(HOLD_KEY) as any;
  if (!r) return null;
  try { return JSON.parse(r.value); } catch { return { reason: 'unreadable hold', runId: null, at: '' }; }
};

export function assertNoSettlementHold(db: DB) {
  const h = getHold(db);
  if (h) throw new HttpError(423, `Settlement is on hold: ${h.reason}`, 'SETTLEMENT_HOLD');
}

export function runReconciliation(db: DB, opts: { actorId?: number | null; setHold?: boolean } = {}) {
  const r = reconcile(db);
  const failed = r.checks.filter((c) => !c.ok).map((c) => c.name);
  const holdSet = !r.ok && opts.setHold !== false;
  const runId = Number(
    db.prepare('INSERT INTO reconciliation_runs (status, checks, hold_set, actor_id) VALUES (?, ?, ?, ?)').run(r.ok ? 'ok' : 'failed', JSON.stringify(r.checks), holdSet ? 1 : 0, opts.actorId ?? null).lastInsertRowid,
  );
  if (holdSet) {
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(HOLD_KEY, JSON.stringify({ reason: `reconciliation run ${runId} failed: ${failed.join(', ')}`, runId, at: new Date().toISOString() }));
    audit(db, opts.actorId ?? null, 'finance.hold_set', 'reconciliation_run', runId, { failed });
  }
  return { runId, ...r, holdSet };
}

export function releaseHold(db: DB, actorId: number | null, reason: string) {
  const h = getHold(db);
  if (!h) return false;
  db.prepare('DELETE FROM settings WHERE key = ?').run(HOLD_KEY);
  audit(db, actorId, 'finance.hold_release', 'settings', HOLD_KEY, { was: h, reason });
  return true;
}
