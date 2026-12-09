/**
 * Memo outbox table, modelled on the reference `onchain_settlements` table (MIDEARTH wallet/onchain_models.py): same kinds, same
 * status vocabulary (pending, funding, completed, failed), same in flight columns (pending_signature, pending_tx_b64,
 * pending_last_valid_block_height, funding_signature), attempt_count, last_error, completed_at. Additive, idempotent and lazily
 * ensured by every memo function, so db.ts is untouched. No keys, no personal data: public wallet addresses and signatures only.
 *
 * Uniqueness mirrors the reference indexes: one entry_fee proof per (source, entrant), one winner_payout per (source, winner), one
 * platform_fee per source. `event_id` carries that key; `settlement_id` is a deterministic id derived from it.
 * The signature column is NOT unique: the rows of one batched proof share its signature.
 */
import type { DB } from '../../db.js';
import { isPgDb } from '../../pg/database.js';
import { tx } from '../../db.js';

const done = new WeakSet<DB>();

/** Kinds. withdrawal_approved / withdrawal_rejected record the admin decision on a withdrawal ticket (midearth_core admin_*_withdrawal). */
const KINDS = "'entry_fee','winner_payout','platform_fee','withdrawal_approved','withdrawal_rejected'";

const tableSql = (name: string) => `
CREATE TABLE IF NOT EXISTS ${name} (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL UNIQUE,
  settlement_id TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN (${KINDS})),
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL,
  agent_id INTEGER,
  wallet TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  payload TEXT NOT NULL,
  unit_payload TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','funding','completed','failed')),
  funding_signature TEXT,
  pending_signature TEXT,
  pending_tx_b64 TEXT,
  pending_last_valid_block_height INTEGER,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  next_attempt_at INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  completed_at TEXT
);`;
const indexSql = `
CREATE INDEX IF NOT EXISTS idx_memo_status ON onchain_memo_events(status, next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_memo_pending_sig ON onchain_memo_events(pending_signature) WHERE pending_signature IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_memo_source ON onchain_memo_events(source_type, source_id);
`;

export function memoSchema(db: DB) {
  if (isPgDb(db)) { done.add(db); return; } // PostgreSQL: the structure comes complete from db/postgres/schema.sql

  db.exec(tableSql('onchain_memo_events'));
  // Tables created before the withdrawal kinds existed carry the old CHECK. SQLite cannot alter a CHECK, so the table is rebuilt in
  // place: same columns in the same order, every row copied, inside one transaction.
  const cur = (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'onchain_memo_events'").get() as { sql: string } | undefined)?.sql ?? '';
  if (!cur.includes('withdrawal_approved')) {
    tx(db, () => {
      db.exec('DROP TABLE IF EXISTS onchain_memo_events_rebuild');
      db.exec(tableSql('onchain_memo_events_rebuild'));
      db.exec('INSERT INTO onchain_memo_events_rebuild SELECT * FROM onchain_memo_events');
      db.exec('DROP TABLE onchain_memo_events');
      db.exec('ALTER TABLE onchain_memo_events_rebuild RENAME TO onchain_memo_events');
    });
  }
  db.exec(indexSql);
  done.add(db);
}
export function ensureMemoSchema(db: DB) {
  if (!done.has(db)) memoSchema(db);
}
