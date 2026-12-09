import { createRequire } from 'node:module';
import { DOMAIN_RENAMES } from './accountDomains.js';
import { LEGACY_DEMO_DOMAIN, LEGACY_DOMAIN } from './legacyBrand.js';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync as DatabaseSyncT } from 'node:sqlite';
import { walletSchema } from './wallet/schema.js';
import { financeSchema } from './finance/schema.js';
import { log } from './util.js';
import { BACKEND_ROOT } from './config.js';
import { isPgDb, isPgUrl, openTestPg, PgDatabase, SCHEMA_FILE_REL } from './pg/database.js';

// Loaded via createRequire so bundlers/test runners that don't know `node:sqlite` as a builtin still work.
const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

export type DB = DatabaseSyncT;

/**
 * ProxPlay v2 schema (online-only arena). Fresh installs run SCHEMA_V2 directly and are stamped at SCHEMA_VERSION;
 * they never create any of the removed offline tables. Databases created by v1 (schema_migrations max = 2) are
 * upgraded in place by `upgradeLegacy` (migration 3), which drops the offline/pool/training tables and converts
 * agents, matches and ratings to the multi-game model.
 */
export const SCHEMA_VERSION = 3;

const NOW = `(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`;

export const SCHEMA_V2 = `
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
  city TEXT,
  avatar TEXT,
  credits INTEGER NOT NULL DEFAULT 0 CHECK (credits >= 0),
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT ${NOW}
);
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT ${NOW}
);
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  data TEXT,
  created_at TEXT NOT NULL DEFAULT ${NOW}
);
CREATE TABLE agents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER REFERENCES users(id),          -- NULL = self-registered, not yet claimed
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'external' CHECK (kind IN ('external','builtin')),
  description TEXT NOT NULL DEFAULT '',
  model TEXT,
  api_key_hash TEXT UNIQUE,                       -- sha256 hex of the full key; the key itself is never stored
  api_key_prefix TEXT,                            -- first chars, for display ("sax_sk_AbC1…")
  key_created_at TEXT,
  claim_code TEXT UNIQUE,
  claimed_at TEXT,
  last_seen_at TEXT,
  disabled INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT,
  timeouts INTEGER NOT NULL DEFAULT 0,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT ${NOW}
);
CREATE INDEX agents_owner ON agents(owner_id);
CREATE TABLE agent_games (
  agent_id INTEGER NOT NULL REFERENCES agents(id),
  game TEXT NOT NULL,
  loadout TEXT NOT NULL,
  strategy TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT ${NOW},
  PRIMARY KEY (agent_id, game)
);
CREATE TABLE matches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game TEXT NOT NULL,
  mode TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('casual','ranked','challenge','tournament','broadcast','benchmark')),
  venue TEXT,
  seed INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','live','done','failed')),
  live_mode TEXT NOT NULL DEFAULT 'instant' CHECK (live_mode IN ('instant','windowed','broadcast')),
  window_ms INTEGER NOT NULL DEFAULT 0,
  rules_version TEXT,
  replay_format TEXT NOT NULL DEFAULT 'game-v2',
  result TEXT,
  featured INTEGER NOT NULL DEFAULT 0,
  finalized INTEGER NOT NULL DEFAULT 0,
  tournament_id INTEGER,
  challenge_id INTEGER,
  is_demo INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT ${NOW},
  started_at TEXT,
  ended_at TEXT
);
CREATE INDEX matches_created ON matches(created_at);
CREATE INDEX matches_status ON matches(status);
CREATE INDEX matches_game ON matches(game, mode);
CREATE TABLE replays (
  match_id INTEGER PRIMARY KEY REFERENCES matches(id),
  data TEXT NOT NULL
);
CREATE TABLE match_participants (
  match_id INTEGER NOT NULL REFERENCES matches(id),
  slot INTEGER NOT NULL,
  team INTEGER NOT NULL,
  agent_id INTEGER,                 -- NULL for house bots
  house_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('external','builtin','house')),
  name TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  owner_id INTEGER,
  loadout TEXT NOT NULL DEFAULT '{}',
  strategy TEXT NOT NULL DEFAULT '{}',
  color_primary TEXT,
  entry_fee INTEGER NOT NULL DEFAULT 0,  -- ranked entry paid into this match's pot
  timeouts INTEGER NOT NULL DEFAULT 0,
  missed INTEGER NOT NULL DEFAULT 0,     -- windows that used the fallback strategy (externals only)
  PRIMARY KEY (match_id, slot)
);
CREATE INDEX mp_agent ON match_participants(agent_id);
CREATE TABLE match_windows (
  match_id INTEGER NOT NULL REFERENCES matches(id),
  idx INTEGER NOT NULL,
  t REAL NOT NULL,
  opened_at INTEGER NOT NULL,
  closed_at INTEGER NOT NULL,
  actions TEXT NOT NULL,           -- {slot: action} accepted from externals
  fallback TEXT NOT NULL,          -- [slot] externals that missed the window
  PRIMARY KEY (match_id, idx)
);
CREATE TABLE window_actions (
  match_id INTEGER NOT NULL REFERENCES matches(id),
  idx INTEGER NOT NULL,
  slot INTEGER NOT NULL,
  action TEXT NOT NULL,
  submitted_at INTEGER NOT NULL,
  PRIMARY KEY (match_id, idx, slot)
);
CREATE TABLE ratings (
  agent_id INTEGER NOT NULL REFERENCES agents(id),
  game TEXT NOT NULL,
  mode TEXT NOT NULL,
  rating REAL NOT NULL DEFAULT 1500,
  games INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  draws INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (agent_id, game, mode)
);
CREATE TABLE rating_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_id INTEGER NOT NULL,
  game TEXT NOT NULL,
  mode TEXT NOT NULL,
  match_id INTEGER NOT NULL,
  before REAL NOT NULL,
  after REAL NOT NULL,
  delta REAL NOT NULL,
  created_at TEXT NOT NULL DEFAULT ${NOW},
  UNIQUE (agent_id, match_id)
);
CREATE TABLE queue_tickets (
  id TEXT PRIMARY KEY,
  game TEXT NOT NULL,
  mode TEXT NOT NULL,
  ranked INTEGER NOT NULL DEFAULT 0,
  agent_ids TEXT NOT NULL,          -- JSON [agentId] (one team; same owner)
  owner_id INTEGER,
  source TEXT NOT NULL DEFAULT 'api' CHECK (source IN ('api','site')),
  rating REAL NOT NULL DEFAULT 1500,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','matched','cancelled','expired')),
  match_id INTEGER,
  entry_fee INTEGER NOT NULL DEFAULT 0,
  created_at_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL
);
CREATE INDEX queue_waiting ON queue_tickets(status, game, mode, ranked);
CREATE TABLE challenges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game TEXT NOT NULL,
  mode TEXT NOT NULL,
  challenger_agent_id INTEGER NOT NULL REFERENCES agents(id),
  opponent_agent_id INTEGER NOT NULL REFERENCES agents(id),
  challenger_owner_id INTEGER,
  opponent_owner_id INTEGER,
  stake INTEGER NOT NULL DEFAULT 0,
  message TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined','expired','cancelled')),
  match_id INTEGER,
  created_at_ms INTEGER NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  responded_at_ms INTEGER
);
CREATE INDEX challenges_open ON challenges(status, expires_at_ms);
CREATE TABLE tournaments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game TEXT NOT NULL,
  mode TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  format TEXT NOT NULL CHECK (format IN ('single-elim','round-robin')),
  status TEXT NOT NULL DEFAULT 'signup' CHECK (status IN ('signup','live','completed','cancelled')),
  entry_fee INTEGER NOT NULL DEFAULT 50,
  house_subsidy INTEGER NOT NULL DEFAULT 100,
  max_entrants INTEGER NOT NULL DEFAULT 8,
  min_entrants INTEGER NOT NULL DEFAULT 4,
  payouts TEXT NOT NULL DEFAULT '[0.5,0.3,0.2]',
  signup_opens_at TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  started_at TEXT,
  completed_at TEXT,
  current_round INTEGER NOT NULL DEFAULT 0,
  total_rounds INTEGER NOT NULL DEFAULT 0,
  prize_pool INTEGER NOT NULL DEFAULT 0,
  winner_agent_id INTEGER,
  recurring_key TEXT,
  seed INTEGER NOT NULL DEFAULT 1,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT ${NOW}
);
CREATE INDEX tournaments_status ON tournaments(status, starts_at);
CREATE TABLE tournament_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tournament_id INTEGER NOT NULL REFERENCES tournaments(id),
  agent_id INTEGER REFERENCES agents(id),   -- NULL = house filler
  house_id TEXT,
  name TEXT NOT NULL,
  owner_id INTEGER,
  seed INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','eliminated','withdrawn')),
  points INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  draws INTEGER NOT NULL DEFAULT 0,
  place INTEGER,
  prize INTEGER NOT NULL DEFAULT 0,
  entry_paid INTEGER NOT NULL DEFAULT 0,
  joined_at TEXT NOT NULL DEFAULT ${NOW},
  UNIQUE (tournament_id, agent_id)
);
CREATE TABLE tournament_matches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tournament_id INTEGER NOT NULL REFERENCES tournaments(id),
  round INTEGER NOT NULL,
  slot INTEGER NOT NULL,
  entry_ids TEXT NOT NULL,                  -- JSON [entryId|null] in team order
  match_id INTEGER,
  winner_entry_id INTEGER,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','live','done','bye')),
  UNIQUE (tournament_id, round, slot)
);
CREATE TABLE credit_tx (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  amount INTEGER NOT NULL,
  balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
  kind TEXT NOT NULL,
  ref TEXT,
  idem_key TEXT NOT NULL UNIQUE,
  memo TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT ${NOW}
);
CREATE INDEX credit_tx_user ON credit_tx(user_id, id);
CREATE TABLE collection_benchmarks (
  key TEXT PRIMARY KEY,
  rules_version TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT ${NOW}
);
`;

/** Tables that only exist in v1 databases (offline championships, pools, training) — dropped by migration 3. */
export const LEGACY_TABLES = ['disputes', 'offline_matches', 'registrations', 'offline_players', 'tournaments', 'cities', 'pool_entries', 'pools', 'training_jobs', 'queue_tickets'];

export interface OpenDbOptions {
  /** Allow converting a v1 database in place. Refused by default for the legacy production file (vortrix.db). */
  allowLegacyUpgrade?: boolean;
  /** PostgreSQL only: hold this advisory lock (one writing server at a time), waiting up to pgLockWaitMs for it. */
  pgLockKey?: number;
  pgLockWaitMs?: number;
}

/** True when the database is PostgreSQL (SQLite only DDL and PRAGMAs must not run). */
export const isPg = (db: DB) => isPgDb(db);

export function openDb(dbPath: string, opts: OpenDbOptions = {}): DB {
  // PostgreSQL: a postgres:// URL (production), or a fresh test database per ':memory:' when SAX_TEST_PG is set.
  // The structure comes from db/postgres/schema.sql; the SQLite migrations below never run there.
  const schemaFile = path.join(BACKEND_ROOT, SCHEMA_FILE_REL);
  if (isPgUrl(dbPath)) {
    const pg = new PgDatabase(dbPath, { schemaFile, lockKey: opts.pgLockKey, lockWaitMs: opts.pgLockWaitMs, appName: 'stringarenax' }) as unknown as DB;
    renameLegacyEmails(pg); // the brand email rename (idempotent) is the one data step that also runs on PostgreSQL
    return pg;
  }
  if (dbPath === ':memory:' && process.env.SAX_TEST_PG) return openTestPg(process.env.SAX_TEST_PG, schemaFile) as unknown as DB;
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  // WAL + synchronous=NORMAL: durable across process crashes (a power loss can lose only the last commits, never corrupt).
  if (dbPath !== ':memory:') db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000; PRAGMA wal_autocheckpoint = 1000;');
  try {
    migrate(db, { allowLegacyUpgrade: opts.allowLegacyUpgrade ?? (path.basename(dbPath) !== 'vortrix.db' || process.env.AXION_ALLOW_LEGACY_UPGRADE === '1') });
  } catch (e) {
    db.close();
    throw e;
  }
  return db;
}

export function migrate(db: DB, opts: { allowLegacyUpgrade?: boolean } = {}) {
  if (isPg(db)) return; // PostgreSQL databases are created complete from db/postgres/schema.sql
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT ${NOW})`);
  const applied = new Set((db.prepare('SELECT version FROM schema_migrations').all() as any[]).map((r) => r.version as number));
  if (applied.has(SCHEMA_VERSION)) return additive(db);
  const hasUsers = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'users'").get();
  if (!hasUsers) {
    // Fresh install: create the v2 schema directly.
    tx(db, () => {
      db.exec(SCHEMA_V2);
      db.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)').run(SCHEMA_VERSION, 'axion-v2');
    });
    return additive(db);
  }
  if (!opts.allowLegacyUpgrade) {
    throw new Error('Refusing to upgrade a v1 (offline-era) database in place. Set AXION_ALLOW_LEGACY_UPGRADE=1 to convert it to the v2 schema.');
  }
  upgradeLegacy(db);
  additive(db);
}

/**
 * Idempotent, safe on every boot: hidden agent, demo and platform accounts created under an earlier brand get the
 * proxplay.local email domains. A row is skipped when the target address is already taken (unique email).
 */
export function renameLegacyEmails(db: DB): number {
  const pending = db.prepare("SELECT 1 FROM users WHERE email LIKE '%.local' LIMIT 1").get();
  if (!pending) return 0;
  const find = db.prepare('SELECT id, email FROM users WHERE email LIKE ?');
  const taken = db.prepare('SELECT 1 FROM users WHERE email = ?');
  const set = db.prepare('UPDATE users SET email = ? WHERE id = ?');
  let n = 0;
  for (const [from, to] of DOMAIN_RENAMES) {
    for (const u of find.all('%@' + from) as any[]) {
      const next = String(u.email).slice(0, -from.length) + to;
      if (taken.get(next)) continue;
      set.run(next, u.id);
      n++;
    }
  }
  return n;
}

/**
 * Additive, idempotent column migrations on top of the v2 schema (safe on every boot, no version bump):
 *  - agents.autoplay (default 1): the autoplay scheduler queues idle agents into casual matches.
 *  - queue_tickets.house_after_ms: per-ticket casual house-fill wait (play-now / autoplay tickets use 6 s).
 *  - queue_tickets.origin: 'autoplay' | 'playnow' | NULL (manual) — used for the global autoplay cap.
 */
function additive(db: DB) {
  renameLegacyEmails(db);
  const cols = (t: string) => new Set((db.prepare(`PRAGMA table_info(${t})`).all() as any[]).map((c) => c.name as string));
  const a = cols('agents');
  if (!a.has('autoplay')) db.exec('ALTER TABLE agents ADD COLUMN autoplay INTEGER NOT NULL DEFAULT 1');
  if (!a.has('avatar')) db.exec('ALTER TABLE agents ADD COLUMN avatar TEXT');
  const mp = cols('match_participants');
  if (!mp.has('credit_delta')) db.exec('ALTER TABLE match_participants ADD COLUMN credit_delta INTEGER');
  agentStatsSchema(db, cols);
  // HOUSE BANK: the platform's own credit account (no CHECK: it may go negative). Balance = SUM(amount).
  db.exec(`CREATE TABLE IF NOT EXISTS house_ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    amount INTEGER NOT NULL,
    balance_after INTEGER NOT NULL,
    kind TEXT NOT NULL,
    ref TEXT,
    idem_key TEXT NOT NULL UNIQUE,
    memo TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_house_ledger_ref ON house_ledger(ref)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_credit_tx_ref ON credit_tx(ref)');
  // admin console: account bans (sessions revoked, agents parked with disabled = 2) + runtime settings
  const u = cols('users');
  if (!u.has('banned_at')) db.exec('ALTER TABLE users ADD COLUMN banned_at TEXT');
  if (!u.has('ban_reason')) db.exec('ALTER TABLE users ADD COLUMN ban_reason TEXT');
  // admin console query indexes
  db.exec(`CREATE INDEX IF NOT EXISTS idx_mp_owner ON match_participants(owner_id, match_id);
    CREATE INDEX IF NOT EXISTS idx_matches_game_status ON matches(game, status, created_at);
    CREATE INDEX IF NOT EXISTS idx_matches_status_created ON matches(status, created_at);
    CREATE INDEX IF NOT EXISTS idx_credit_tx_kind ON credit_tx(kind, created_at);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_house_ledger_created ON house_ledger(created_at);
    CREATE INDEX IF NOT EXISTS idx_users_created ON users(created_at)`);
  db.exec(`CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')))`);
  const q = cols('queue_tickets');
  if (!q.has('house_after_ms')) db.exec('ALTER TABLE queue_tickets ADD COLUMN house_after_ms INTEGER');
  if (!q.has('origin')) db.exec('ALTER TABLE queue_tickets ADD COLUMN origin TEXT');
  // notifications for humans (match results, challenges, tournaments); last 200 per user are kept
  db.exec(`CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    agent_id INTEGER,
    match_id INTEGER,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    data TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    read_at TEXT
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, id)');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_match ON notifications(user_id, agent_id, match_id, kind) WHERE match_id IS NOT NULL');
  // house agents (the platform's named opponents, controlled from the admin console; see ./houseAgents.ts)
  db.exec(`CREATE TABLE IF NOT EXISTS house_agents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT ${NOW}
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_mp_house ON match_participants(house_id)');
  walletSchema(db); // on chain payments: wallets, deposits, withdrawals (see ./wallet)
  financeSchema(db); // double entry journal, commission, pool snapshots, reconciliation (see ./finance)
}

/**
 * Read model columns for the agent directory (no JSON parsing or idempotency key parsing on hot aggregate paths):
 *  - matches.winner_team: copy of json_extract(result, '$.winnerTeam'), kept in step by triggers on every write of result
 *    (NULL on a finished match = no winning team = draw). Backfilled once when the column is added.
 *  - credit_tx.agent_ref: virtual generated column, the agent a ledger row belongs to (match rows end in the agent id,
 *    tournament rows carry it after :entry: / :prize:), indexed so per agent net IDLE is an index range sum.
 */
export const CREDIT_TX_AGENT_SQL = `CASE
  WHEN kind IN ('match_entry','match_payout','match_refund') THEN CAST(substr(idem_key, length(rtrim(idem_key, '0123456789')) + 1) AS INTEGER)
  WHEN kind IN ('tournament_entry','tournament_prize','tournament_refund') THEN CAST(substr(idem_key, CASE WHEN instr(idem_key, ':prize:') > 0 THEN instr(idem_key, ':prize:') ELSE instr(idem_key, ':entry:') END + 7) AS INTEGER)
  END`;
const WINNER_OF = (col: string) => `CASE WHEN json_valid(${col}) THEN json_extract(${col}, '$.winnerTeam') END`;
function agentStatsSchema(db: DB, cols: (t: string) => Set<string>) {
  const m = cols('matches');
  if (!m.has('winner_team')) {
    tx(db, () => {
      db.exec('ALTER TABLE matches ADD COLUMN winner_team INTEGER');
      db.exec(`UPDATE matches SET winner_team = ${WINNER_OF('result')} WHERE result IS NOT NULL`);
    });
  }
  db.exec(`CREATE TRIGGER IF NOT EXISTS trg_matches_winner_ins AFTER INSERT ON matches WHEN NEW.result IS NOT NULL
      BEGIN UPDATE matches SET winner_team = ${WINNER_OF('NEW.result')} WHERE id = NEW.id; END;
    CREATE TRIGGER IF NOT EXISTS trg_matches_winner_upd AFTER UPDATE OF result ON matches
      BEGIN UPDATE matches SET winner_team = ${WINNER_OF('NEW.result')} WHERE id = NEW.id; END;`);
  const xcols = new Set((db.prepare('PRAGMA table_xinfo(credit_tx)').all() as any[]).map((c) => c.name as string));
  if (!xcols.has('agent_ref')) db.exec(`ALTER TABLE credit_tx ADD COLUMN agent_ref INTEGER GENERATED ALWAYS AS (${CREDIT_TX_AGENT_SQL}) VIRTUAL`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_matches_outcome ON matches(status, kind, winner_team, created_at);
    CREATE INDEX IF NOT EXISTS idx_mp_match_agent ON match_participants(match_id, agent_id, team);
    CREATE INDEX IF NOT EXISTS idx_mp_agent_match ON match_participants(agent_id, match_id, team);
    CREATE INDEX IF NOT EXISTS idx_credit_tx_agent ON credit_tx(agent_ref, amount);
    CREATE INDEX IF NOT EXISTS idx_matches_ended ON matches(ended_at);
    CREATE INDEX IF NOT EXISTS idx_matches_period ON matches(status, created_at, kind, is_demo, game)`);
}

/** Migration 3: v1 → v2. One transaction with FK enforcement off; verified with foreign_key_check before commit. */
function upgradeLegacy(db: DB) {
  const has = (t: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
  const cols = (t: string) => new Set((db.prepare(`PRAGMA table_info(${t})`).all() as any[]).map((c) => c.name as string));
  db.exec('PRAGMA foreign_keys = OFF;');
  try {
    tx(db, () => {
      // Keep old tables under temporary names, then build the v2 schema and copy across.
      const keep = ['users', 'sessions', 'audit_log', 'agents', 'agent_versions', 'matches', 'replays', 'match_participants', 'ratings', 'rating_history', 'collection_benchmarks'];
      for (const t of keep) if (has(t)) db.exec(`ALTER TABLE "${t}" RENAME TO "old_${t}"`);
      for (const t of LEGACY_TABLES) db.exec(`DROP TABLE IF EXISTS "${t}"`);
      // indexes of renamed tables keep their names; drop them so the new schema can recreate them
      for (const r of db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL").all() as any[]) db.exec(`DROP INDEX IF EXISTS "${r.name}"`);
      db.exec(SCHEMA_V2);

      // users: referee/organizer roles no longer exist; everyone starts with the 1,000 IDLE signup grant.
      db.exec(`INSERT INTO users (id, email, password_hash, display_name, role, city, avatar, credits, is_demo, created_at)
        SELECT id, email, password_hash, display_name, CASE WHEN role = 'admin' THEN 'admin' ELSE 'user' END, city, avatar, 1000,
               CASE WHEN email LIKE '%@${LEGACY_DEMO_DOMAIN}' THEN 1 ELSE 0 END, created_at FROM old_users`);
      db.exec(`INSERT INTO credit_tx (user_id, amount, balance_after, kind, idem_key, memo)
        SELECT id, 1000, 1000, 'signup', 'signup:' || id, 'Welcome grant (v2 migration)' FROM users`);
      if (has('old_sessions')) db.exec('INSERT INTO sessions SELECT id, user_id, expires_at, revoked, created_at FROM old_sessions');
      if (has('old_audit_log')) db.exec('INSERT INTO audit_log SELECT id, actor_id, action, entity, entity_id, data, created_at FROM old_audit_log');
      // demo organizer/referee accounts are removed (if they own nothing)
      for (const email of [`organizer@${LEGACY_DOMAIN}`, `referee@${LEGACY_DOMAIN}`]) {
        const u = db.prepare('SELECT id FROM users WHERE email = ?').get(email) as any;
        if (u && !db.prepare('SELECT 1 FROM old_agents WHERE owner_id = ?').get(u.id)) {
          db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
          db.prepare('DELETE FROM credit_tx WHERE user_id = ?').run(u.id);
          db.prepare('DELETE FROM users WHERE id = ?').run(u.id);
        }
      }

      // agents: existing Spin agents become builtin agents with their current version as the spin loadout/strategy.
      if (has('old_agents')) {
        db.exec(`INSERT INTO agents (id, owner_id, name, kind, claimed_at, disabled, is_demo, created_at)
          SELECT id, owner_id, name, 'builtin', created_at, disabled, is_demo, created_at FROM old_agents`);
        if (has('old_agent_versions')) {
          db.exec(`INSERT INTO agent_games (agent_id, game, loadout, strategy)
            SELECT a.id, 'spin', v.top, v.strategy FROM old_agents a JOIN old_agent_versions v ON v.agent_id = a.id AND v.version = a.current_version`);
        }
      }
      // matches: all v1 matches are Spin matches with the v1 replay format.
      if (has('old_matches')) {
        const oc = cols('old_matches');
        db.exec(`INSERT INTO matches (id, game, mode, kind, venue, seed, status, live_mode, replay_format, rules_version, result, featured, finalized, is_demo, error, created_at, started_at, ended_at)
          SELECT id, 'spin', format,
            CASE kind WHEN 'ranked' THEN 'ranked' WHEN 'pool' THEN 'ranked' WHEN 'broadcast' THEN 'broadcast' WHEN 'friendly' THEN 'challenge' WHEN 'benchmark' THEN 'benchmark' ELSE 'casual' END,
            arena, seed, CASE status WHEN 'done' THEN 'done' ELSE 'failed' END, 'instant', 'spin-v1', '1.0.0', result, featured, 1, ${oc.has('is_demo') ? 'is_demo' : '0'},
            CASE status WHEN 'done' THEN error ELSE coalesce(error, 'interrupted by v2 migration') END, created_at, created_at, created_at FROM old_matches`);
        if (has('old_replays')) db.exec('INSERT INTO replays SELECT match_id, data FROM old_replays WHERE match_id IN (SELECT id FROM matches)');
        if (has('old_match_participants')) {
          db.exec(`INSERT INTO match_participants (match_id, slot, team, agent_id, house_id, kind, name, owner_name, loadout, strategy, color_primary)
            SELECT p.match_id, p.idx, p.team, p.agent_id, p.house_id, CASE WHEN p.agent_id IS NULL THEN 'house' ELSE 'builtin' END, p.name, p.owner_name,
              coalesce((SELECT v.top FROM old_agent_versions v WHERE v.agent_id = p.agent_id AND v.version = p.agent_version), json_object('topClass', p.top_class, 'colorPrimary', p.color_primary)),
              json_object('preset', p.preset), p.color_primary
            FROM old_match_participants p WHERE p.match_id IN (SELECT id FROM matches)`);
        }
      }
      if (has('old_ratings')) {
        db.exec(`INSERT INTO ratings (agent_id, game, mode, rating, games, wins, losses, draws)
          SELECT agent_id, 'spin', format, rating, games, wins, losses, draws FROM old_ratings WHERE agent_id IN (SELECT id FROM agents)`);
      }
      if (has('old_rating_history')) {
        db.exec(`INSERT INTO rating_history (agent_id, game, mode, match_id, before, after, delta, created_at)
          SELECT agent_id, 'spin', format, match_id, before, after, delta, created_at FROM old_rating_history`);
      }
      if (has('old_collection_benchmarks')) db.exec('INSERT INTO collection_benchmarks SELECT key, rules_version, data, created_at FROM old_collection_benchmarks');
      for (const t of keep) db.exec(`DROP TABLE IF EXISTS "old_${t}"`);
      const bad = db.prepare('PRAGMA foreign_key_check').all();
      if (bad.length) throw new Error(`migration 3: foreign key check failed (${bad.length} rows)`);
      db.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)').run(SCHEMA_VERSION, 'axion-v2-online-only');
    });
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

/** Synchronous transaction helper (supports nesting via savepoints). */
const depth = new WeakMap<DB, number>();
export function tx<T>(db: DB, fn: () => T): T {
  const d = depth.get(db) ?? 0;
  const sp = `sp${d}`;
  if (d === 0) db.exec('BEGIN IMMEDIATE');
  else db.exec(`SAVEPOINT ${sp}`);
  depth.set(db, d + 1);
  try {
    const r = fn();
    depth.set(db, d);
    if (d === 0) db.exec('COMMIT');
    else db.exec(`RELEASE ${sp}`);
    return r;
  } catch (e) {
    depth.set(db, d);
    // SQLite rolls the whole transaction back by itself on some errors (SQLITE_FULL, SQLITE_IOERR, SQLITE_NOMEM). A
    // second ROLLBACK then throws "cannot rollback - no transaction is active" and hides the real error, so the
    // rollback is best effort and the original error always propagates.
    try {
      if ((db as any).isTransaction !== false) {
        if (d === 0) db.exec('ROLLBACK');
        else db.exec(`ROLLBACK TO ${sp}; RELEASE ${sp}`);
      }
    } catch (re) {
      log.warn('db.rollback.failed', { err: String(re), cause: String((e as Error)?.message ?? e) });
    }
    throw e;
  }
}

export function audit(db: DB, actorId: number | null, action: string, entity: string, entityId: string | number | null, data?: unknown) {
  db.prepare('INSERT INTO audit_log (actor_id, action, entity, entity_id, data) VALUES (?, ?, ?, ?, ?)').run(
    actorId,
    action,
    entity,
    entityId == null ? null : String(entityId),
    data === undefined ? null : JSON.stringify(data),
  );
}

/** Small JSON helpers for TEXT columns. */
export const j = (v: unknown) => JSON.stringify(v ?? null);
export function pj<T = any>(s: string | null | undefined, fallback: T = null as T): T {
  if (s == null) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}
