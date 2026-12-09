/**
 * Additive double entry journal. Every `credit_tx` row (user) and `house_ledger` row (platform bank) is mirrored by one journal
 * whose entries sum to zero, written in the SAME transaction (called from applyCredit / applyHouse). `credit_tx` stays the
 * reader facing source; `reconcile()` proves they agree. Accounts:
 *   user:<id>            player balance (liability)
 *   house:bank           platform bank (may go negative)
 *   platform_commission  commission accrued by the platform
 *   pool:<ref>           escrow of one pool, for example pool:match:12 (nets to zero once settled)
 *   system:<kind>        counter account of non pool flows (deposit, withdrawal, admin_adjust ...)
 *   promo_issuance       counter account of every promotional grant
 */
import type { DB } from '../db.js';
import { tx } from '../db.js';

/** Promotional grants, plus `signup_adjust` (a negative reversal of unspent joining bonus) so it nets against promo_issuance. */
export const PROMO_KINDS = ['signup', 'signup_adjust', 'agent_bonus', 'daily', 'migration_topup'];
export interface JournalLine { account: string; ownerId?: number | null; agentId?: number | null; amount: number }

export const userAccount = (userId: number) => `user:${userId}`;
export const HOUSE_ACCOUNT = 'house:bank';
export const COMMISSION_ACCOUNT = 'platform_commission';

function counterAccount(kind: string, ref: string | null): string {
  if (ref && /^(match|tournament):/.test(ref)) return `pool:${ref}`;
  if (PROMO_KINDS.includes(kind)) return 'promo_issuance';
  return `system:${kind}`;
}

/** Insert one balanced journal (idempotent on idemKey). Must run inside the caller's transaction. */
export function postJournal(db: DB, j: { idemKey: string; kind: string; ref: string | null; memo: string; lines: JournalLine[]; createdAt?: string }) {
  const sum = j.lines.reduce((s, l) => s + l.amount, 0);
  if (sum !== 0) throw new Error(`journal ${j.idemKey} is not balanced (${sum})`);
  for (const l of j.lines) if (!Number.isInteger(l.amount)) throw new Error('journal amounts must be integers');
  const ex = db.prepare('SELECT id FROM ledger_journals WHERE idem_key = ?').get(j.idemKey) as any;
  if (ex) return Number(ex.id);
  const id = Number(
    db.prepare(`INSERT INTO ledger_journals (idem_key, kind, ref, memo, created_at) VALUES (?, ?, ?, ?, COALESCE(?, strftime('%Y-%m-%dT%H:%M:%fZ','now')))`).run(j.idemKey, j.kind, j.ref, j.memo, j.createdAt ?? null).lastInsertRowid,
  );
  const ins = db.prepare('INSERT INTO ledger_entries (journal_id, account, owner_id, agent_id, amount) VALUES (?, ?, ?, ?, ?)');
  for (const l of j.lines) ins.run(id, l.account, l.ownerId ?? null, l.agentId ?? null, l.amount);
  return id;
}

export function journalUserTx(db: DB, p: { userId: number; amount: number; kind: string; idemKey: string; ref: string | null; memo: string; agentId?: number | null; createdAt?: string }) {
  postJournal(db, {
    idemKey: `u:${p.idemKey}`, kind: p.kind, ref: p.ref, memo: p.memo, createdAt: p.createdAt,
    lines: [
      { account: userAccount(p.userId), ownerId: p.userId, agentId: p.agentId ?? null, amount: p.amount },
      { account: counterAccount(p.kind, p.ref), ownerId: p.userId, agentId: p.agentId ?? null, amount: -p.amount },
    ],
  });
}

export function journalHouseTx(db: DB, p: { amount: number; kind: string; idemKey: string; ref: string | null; memo: string; createdAt?: string }) {
  postJournal(db, {
    idemKey: `h:${p.idemKey}`, kind: p.kind, ref: p.ref, memo: p.memo, createdAt: p.createdAt,
    lines: [
      { account: p.kind === 'house_commission' ? COMMISSION_ACCOUNT : HOUSE_ACCOUNT, amount: p.amount },
      { account: counterAccount(p.kind, p.ref), amount: -p.amount },
    ],
  });
}

/** Mirror ledger rows written before the journal existed (boot, idempotent). Agent attribution is recovered from the idem key. */
export function backfillJournal(db: DB) {
  const agentOf = (key: string) => {
    const m = /^(?:entry|payout|refund):\d+:(\d+)$/.exec(key);
    return m ? Number(m[1]) : null;
  };
  const missingU = db.prepare(`SELECT t.* FROM credit_tx t WHERE NOT EXISTS (SELECT 1 FROM ledger_journals j WHERE j.idem_key = 'u:' || t.idem_key) ORDER BY t.id`).all() as any[];
  const missingH = db.prepare(`SELECT h.* FROM house_ledger h WHERE NOT EXISTS (SELECT 1 FROM ledger_journals j WHERE j.idem_key = 'h:' || h.idem_key) ORDER BY h.id`).all() as any[];
  if (!missingU.length && !missingH.length) return 0;
  tx(db, () => {
    for (const t of missingU) journalUserTx(db, { userId: t.user_id, amount: t.amount, kind: t.kind, idemKey: t.idem_key, ref: t.ref, memo: t.memo, agentId: agentOf(t.idem_key), createdAt: t.created_at });
    for (const h of missingH) journalHouseTx(db, { amount: h.amount, kind: h.kind, idemKey: h.idem_key, ref: h.ref, memo: h.memo, createdAt: h.created_at });
  });
  return missingU.length + missingH.length;
}
