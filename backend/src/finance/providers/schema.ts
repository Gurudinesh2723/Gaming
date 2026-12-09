/**
 * Provider tables, additive and lazily ensured (no db.ts change). Stores normalised event fields only: no card data, no PII.
 *  - payment_provider_events: every verified webhook, UNIQUE (provider, event_id) so a redelivery can never be processed twice.
 *  - provider_deposits: one row per checkout, the only place a fiat payment is tied to a user and an IDLE amount.
 */
import type { DB } from '../../db.js';

const done = new WeakSet<DB>();

export function providerSchema(db: DB) {
  db.exec(`
CREATE TABLE IF NOT EXISTS payment_provider_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL,
  event_id TEXT NOT NULL,
  provider_payment_id TEXT NOT NULL,
  type TEXT NOT NULL,
  status TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  result TEXT,
  received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (provider, event_id)
);
CREATE INDEX IF NOT EXISTS idx_ppe_payment ON payment_provider_events(provider, provider_payment_id);

CREATE TABLE IF NOT EXISTS provider_deposits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL,
  provider_payment_id TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  currency TEXT NOT NULL,
  ac_amount INTEGER NOT NULL CHECK (ac_amount > 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','authorized','credited','failed','reversed','review_required')),
  note TEXT,
  credit_tx_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (provider, provider_payment_id)
);
CREATE INDEX IF NOT EXISTS idx_provider_deposits_user ON provider_deposits(user_id, created_at);
`);
  done.add(db);
}
export function ensureProviderSchema(db: DB) {
  if (!done.has(db)) providerSchema(db);
}
