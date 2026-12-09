/**
 * Wallet tables. Additive and idempotent (called from db.ts on every boot). None of these tables ever holds a private
 * key, seed or secret: only public addresses, derivation metadata and transaction signatures, plus the signed bytes of an
 * in flight transaction (they contain signatures, not key material). Raw token amounts are TEXT (bigint safe).
 */
import type { DB } from '../db.js';
import { isPgDb } from '../pg/database.js';
import { tx as dbtx } from '../db.js';

export function walletSchema(db: DB) {
  if (isPgDb(db)) return; // PostgreSQL: the structure comes complete from db/postgres/schema.sql

  const cols = (t: string) => new Set((db.prepare(`PRAGMA table_info(${t})`).all() as any[]).map((c) => c.name as string));
  // Earlier builds keyed deposit wallets by user. Wallets are now per agent: keep the old table for history and allowlisting.
  const w = cols('wallets');
  if (w.size && !w.has('agent_id')) db.exec('ALTER TABLE wallets RENAME TO wallets_user_legacy');
  db.exec(`
-- One permanent deposit wallet per agent. user_id is the agent's owner when the wallet was provisioned.
CREATE TABLE IF NOT EXISTS wallets (
  agent_id INTEGER PRIMARY KEY REFERENCES agents(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  address TEXT NOT NULL UNIQUE,
  key_version INTEGER NOT NULL DEFAULT 1,
  last_scanned_block_time INTEGER,
  last_scanned_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- One row per (transaction, receiving agent wallet, asset). The unique index is the hard replay guard: a transaction can never be
-- credited twice, however many times it is submitted.
CREATE TABLE IF NOT EXISTS chain_deposits (
  id TEXT PRIMARY KEY,
  agent_id INTEGER,
  user_id INTEGER NOT NULL REFERENCES users(id),
  address TEXT NOT NULL,
  tx_signature TEXT NOT NULL,
  detected_via TEXT NOT NULL,
  asset TEXT NOT NULL CHECK (asset IN ('IDLE','USDC','USDT','SOL')),
  mint TEXT,
  decimals INTEGER NOT NULL,
  raw_amount TEXT NOT NULL,
  source_address TEXT,
  token_account TEXT,
  token_account_count INTEGER NOT NULL DEFAULT 1,
  block_time INTEGER,
  slot INTEGER,
  status TEXT NOT NULL CHECK (status IN ('detected','verified','sweeping','swept','credited','rejected','failed')),
  rejection_reason TEXT,
  asset_usd_price TEXT,
  idle_usd_price TEXT,
  usd_value TEXT,
  price_source TEXT,
  priced_at TEXT,
  ac_amount INTEGER,
  sweep_signature TEXT,
  sweep_tx_b64 TEXT,
  sweep_lvbh INTEGER,
  swept_raw TEXT,
  sweep_attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  credit_tx_id INTEGER,
  verified_at TEXT,
  swept_at TEXT,
  credited_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_chain_deposits_user ON chain_deposits(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_wallets_user ON wallets(user_id);
CREATE INDEX IF NOT EXISTS idx_chain_deposits_status ON chain_deposits(status);

-- A user's external payout address. A change stays 'pending' for the cooldown before it takes effect.
CREATE TABLE IF NOT EXISTS payout_addresses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  address TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active','pending','superseded','cancelled')),
  effective_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_payout_active ON payout_addresses(user_id) WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS uq_payout_pending ON payout_addresses(user_id) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS withdrawals (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  amount_ac INTEGER NOT NULL CHECK (amount_ac > 0),
  amount_raw TEXT NOT NULL,
  destination TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','processing','completed','failed','manual_review','reconciliation_required','rejected')),
  tx_signature TEXT,
  payout_lvbh INTEGER,
  payout_tx_b64 TEXT,
  payout_source TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  completed_at TEXT,
  method TEXT NOT NULL DEFAULT 'transfer',
  attestation_expiry INTEGER,
  review_reason TEXT,
  reconcile_attempts INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_withdrawals_user ON withdrawals(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_withdrawals_status ON withdrawals(status, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS uq_withdrawals_sig ON withdrawals(tx_signature) WHERE tx_signature IS NOT NULL;

-- Platform money movement out of the TREASURY: revenue to the ADMIN (revenue) wallet. Same durable
-- sign, commit, broadcast, reconcile lifecycle as withdrawals, so a transfer can never be sent twice.
CREATE TABLE IF NOT EXISTS platform_transfers (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('revenue','treasury')),
  destination TEXT NOT NULL,
  amount_ac INTEGER NOT NULL CHECK (amount_ac > 0),
  amount_raw TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','processing','completed','failed')),
  tx_signature TEXT,
  lvbh INTEGER,
  tx_b64 TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'admin',
  note TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_platform_transfers_status ON platform_transfers(status, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS uq_platform_transfers_sig ON platform_transfers(tx_signature) WHERE tx_signature IS NOT NULL;

-- Things a human must look at (money that moved without a matching record, parked deposits, ...).
CREATE TABLE IF NOT EXISTS wallet_issues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  severity TEXT NOT NULL,
  ref_type TEXT NOT NULL,
  ref_key TEXT NOT NULL,
  details TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  resolved_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_wallet_issues ON wallet_issues(kind, ref_key);

CREATE TABLE IF NOT EXISTS price_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mint TEXT NOT NULL,
  usd_price TEXT NOT NULL,
  source TEXT NOT NULL,
  sampled_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_price_samples ON price_samples(mint, sampled_at);

-- Simulated chain (WALLET_MODE=sim only; empty otherwise).
CREATE TABLE IF NOT EXISTS sim_txs (signature TEXT PRIMARY KEY, body TEXT NOT NULL, block_time INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sim_balances (owner TEXT NOT NULL, asset TEXT NOT NULL, raw TEXT NOT NULL, PRIMARY KEY (owner, asset));
CREATE TABLE IF NOT EXISTS sim_withdrawal_nonces (config TEXT NOT NULL, request_id TEXT NOT NULL, amount TEXT NOT NULL, recipient TEXT NOT NULL, signature TEXT NOT NULL, PRIMARY KEY (config, request_id));
CREATE TABLE IF NOT EXISTS sim_token_accounts (address TEXT PRIMARY KEY, owner TEXT NOT NULL, asset TEXT NOT NULL);
`);

  migrateWithdrawalsTable(db);
  if (!cols('chain_deposits').has('agent_id')) db.exec('ALTER TABLE chain_deposits ADD COLUMN agent_id INTEGER');
  // The replay guard: one row per (transaction, receiving wallet, asset).
  db.exec('DROP INDEX IF EXISTS uq_chain_deposits_leg');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS uq_chain_deposits_addr_leg ON chain_deposits(tx_signature, address, asset)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_chain_deposits_agent ON chain_deposits(agent_id, created_at)');
}

/**
 * Older databases created `withdrawals` with a status CHECK that only knows pending, processing, completed and failed.
 * SQLite cannot alter a CHECK, so the table is rebuilt once: every existing row is copied unchanged (same ids, statuses,
 * signatures, amounts) and the new columns take their defaults. Runs inside one transaction; a failure leaves the old
 * table untouched. Nothing references `withdrawals` by foreign key.
 */
export function migrateWithdrawalsTable(db: DB) {
  if (isPgDb(db)) return false; // PostgreSQL: the structure comes complete from db/postgres/schema.sql

  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'withdrawals'").get() as any;
  if (!row || String(row.sql).includes('reconciliation_required')) return false;
  const old = new Set((db.prepare('PRAGMA table_info(withdrawals)').all() as any[]).map((c) => c.name as string));
  const keep = ['id', 'user_id', 'amount_ac', 'amount_raw', 'destination', 'status', 'tx_signature', 'payout_lvbh', 'payout_tx_b64', 'payout_source', 'attempts', 'note', 'created_at', 'updated_at', 'completed_at', 'method', 'attestation_expiry', 'review_reason', 'reconcile_attempts'].filter((c) => old.has(c));
  const list = keep.join(', ');
  dbtx(db, () => {
    db.exec('ALTER TABLE withdrawals RENAME TO withdrawals_old_v1');
    db.exec(`CREATE TABLE withdrawals (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  amount_ac INTEGER NOT NULL CHECK (amount_ac > 0),
  amount_raw TEXT NOT NULL,
  destination TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','processing','completed','failed','manual_review','reconciliation_required','rejected')),
  tx_signature TEXT,
  payout_lvbh INTEGER,
  payout_tx_b64 TEXT,
  payout_source TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  completed_at TEXT,
  method TEXT NOT NULL DEFAULT 'transfer',
  attestation_expiry INTEGER,
  review_reason TEXT,
  reconcile_attempts INTEGER NOT NULL DEFAULT 0
)`);
    db.exec(`INSERT INTO withdrawals (${list}) SELECT ${list} FROM withdrawals_old_v1`);
    db.exec('DROP TABLE withdrawals_old_v1');
    db.exec('CREATE INDEX IF NOT EXISTS idx_withdrawals_user ON withdrawals(user_id, created_at)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_withdrawals_status ON withdrawals(status, created_at)');
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS uq_withdrawals_sig ON withdrawals(tx_signature) WHERE tx_signature IS NOT NULL');
  });
  return true;
}
