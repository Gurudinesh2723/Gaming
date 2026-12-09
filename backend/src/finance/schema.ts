/** Finance tables (additive, idempotent, safe on every boot). Sim and test safe: nothing here touches chain or keys. */
import type { DB } from '../db.js';
import { isPgDb } from '../pg/database.js';
import { backfillJournal } from './journal.js';

const NOW = `(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`;

export function financeSchema(db: DB) {
  if (isPgDb(db)) return; // PostgreSQL: the structure comes complete from db/postgres/schema.sql

  db.exec(`
CREATE TABLE IF NOT EXISTS ledger_journals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  idem_key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  ref TEXT,
  memo TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT ${NOW}
);
CREATE TABLE IF NOT EXISTS ledger_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  journal_id INTEGER NOT NULL REFERENCES ledger_journals(id),
  account TEXT NOT NULL,
  owner_id INTEGER,
  agent_id INTEGER,
  amount INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ledger_entries_journal ON ledger_entries(journal_id);
CREATE INDEX IF NOT EXISTS idx_ledger_entries_account ON ledger_entries(account);
CREATE INDEX IF NOT EXISTS idx_ledger_entries_owner ON ledger_entries(owner_id);
CREATE INDEX IF NOT EXISTS idx_ledger_journals_ref ON ledger_journals(ref);

CREATE TABLE IF NOT EXISTS financial_configurations (
  scope TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_by INTEGER,
  updated_at TEXT NOT NULL DEFAULT ${NOW},
  PRIMARY KEY (scope, key)
);
CREATE TABLE IF NOT EXISTS financial_configuration_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL,
  key TEXT NOT NULL,
  old_value TEXT,
  new_value TEXT,
  version INTEGER NOT NULL,
  actor_id INTEGER,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT ${NOW}
);
CREATE TABLE IF NOT EXISTS game_pool_financials (
  pool_ref TEXT PRIMARY KEY,
  match_id INTEGER NOT NULL UNIQUE,
  game TEXT NOT NULL,
  entry_fee INTEGER NOT NULL,
  commission_bps INTEGER NOT NULL,
  payout_rule TEXT NOT NULL DEFAULT 'default',
  payout_split TEXT,
  rule_version INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','settled','refunded')),
  gross_pot INTEGER,
  commission_amount INTEGER,
  prize_pool INTEGER,
  created_at TEXT NOT NULL DEFAULT ${NOW},
  settled_at TEXT
);
CREATE TABLE IF NOT EXISTS revenue_settlements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  idem_key TEXT NOT NULL UNIQUE,
  amount INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','completed','failed')),
  transfer_id TEXT,
  created_by INTEGER,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT ${NOW},
  updated_at TEXT NOT NULL DEFAULT ${NOW}
);
CREATE TABLE IF NOT EXISTS commission_allocations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pool_ref TEXT NOT NULL UNIQUE,
  match_id INTEGER NOT NULL,
  game TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  commission_bps INTEGER NOT NULL,
  gross_pot INTEGER NOT NULL,
  settlement_id INTEGER REFERENCES revenue_settlements(id),
  created_at TEXT NOT NULL DEFAULT ${NOW}
);
CREATE INDEX IF NOT EXISTS idx_commission_alloc_open ON commission_allocations(settlement_id);
CREATE TABLE IF NOT EXISTS reconciliation_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  status TEXT NOT NULL CHECK (status IN ('ok','failed')),
  checks TEXT NOT NULL,
  hold_set INTEGER NOT NULL DEFAULT 0,
  actor_id INTEGER,
  created_at TEXT NOT NULL DEFAULT ${NOW}
);
CREATE TABLE IF NOT EXISTS finance_roles (
  user_id INTEGER NOT NULL REFERENCES users(id),
  role TEXT NOT NULL CHECK (role IN ('finance_view','finance_config','treasury_exec','pause')),
  granted_by INTEGER,
  created_at TEXT NOT NULL DEFAULT ${NOW},
  PRIMARY KEY (user_id, role)
);
CREATE TABLE IF NOT EXISTS financial_approvals (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  payload TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  requester_id INTEGER NOT NULL,
  approver_id INTEGER,
  status TEXT NOT NULL CHECK (status IN ('pending','executing','executed','rejected','expired','failed')),
  decision_note TEXT,
  result TEXT,
  created_at TEXT NOT NULL DEFAULT ${NOW},
  expires_at TEXT NOT NULL,
  decided_at TEXT,
  executed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_financial_approvals_status ON financial_approvals(status, created_at);
`);
  // Pools created before the admin prize split carry no split (NULL = the 50 / 30 / 20 default).
  if (!(db.prepare('PRAGMA table_info(game_pool_financials)').all() as any[]).some((c) => c.name === 'payout_split')) db.exec('ALTER TABLE game_pool_financials ADD COLUMN payout_split TEXT');
  // Databases created before treasury_exec and pause existed carry the narrower CHECK: rebuild the table in place.
  const old = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'finance_roles'").get() as { sql: string } | undefined;
  if (old && !old.sql.includes('treasury_exec')) {
    db.exec(`
ALTER TABLE finance_roles RENAME TO finance_roles_old;
CREATE TABLE finance_roles (
  user_id INTEGER NOT NULL REFERENCES users(id),
  role TEXT NOT NULL CHECK (role IN ('finance_view','finance_config','treasury_exec','pause')),
  granted_by INTEGER,
  created_at TEXT NOT NULL DEFAULT ${NOW},
  PRIMARY KEY (user_id, role)
);
INSERT INTO finance_roles (user_id, role, granted_by, created_at) SELECT user_id, role, granted_by, created_at FROM finance_roles_old;
DROP TABLE finance_roles_old;`);
  }
  backfillJournal(db);
}
