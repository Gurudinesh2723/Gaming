-- AXION v1 schema (migrations 1 + 2, offline era). Test fixture for the v2 upgrade (migration 3).

CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','referee','organizer','admin')),
  city TEXT,
  avatar TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE cities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL
);
CREATE TABLE tournaments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  city_id INTEGER NOT NULL REFERENCES cities(id),
  venue TEXT NOT NULL DEFAULT '',
  starts_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'upcoming' CHECK (status IN ('upcoming','live','completed','cancelled')),
  format TEXT NOT NULL DEFAULT 'single-elim',
  capacity INTEGER NOT NULL DEFAULT 32,
  registration_open INTEGER NOT NULL DEFAULT 1,
  is_demo INTEGER NOT NULL DEFAULT 0,
  description TEXT NOT NULL DEFAULT '',
  rules TEXT NOT NULL DEFAULT '',
  season TEXT NOT NULL DEFAULT '2026',
  winner_player_id INTEGER,
  organizer_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE offline_players (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id),
  display_name TEXT NOT NULL,
  city_id INTEGER REFERENCES cities(id),
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX offline_players_user ON offline_players(user_id) WHERE user_id IS NOT NULL;
CREATE TABLE registrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tournament_id INTEGER NOT NULL REFERENCES tournaments(id),
  user_id INTEGER REFERENCES users(id),
  player_id INTEGER REFERENCES offline_players(id),
  display_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  city TEXT NOT NULL,
  age_group TEXT NOT NULL CHECK (age_group IN ('18+','13-17','under-13')),
  guardian_name TEXT,
  guardian_email TEXT,
  guardian_consent INTEGER NOT NULL DEFAULT 0,
  rules_consent INTEGER NOT NULL DEFAULT 0,
  needs_review INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX registrations_unique_user ON registrations(tournament_id, user_id) WHERE user_id IS NOT NULL AND status != 'cancelled';
CREATE TABLE offline_matches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tournament_id INTEGER NOT NULL REFERENCES tournaments(id),
  round INTEGER NOT NULL,
  slot INTEGER NOT NULL,
  player_a_id INTEGER REFERENCES offline_players(id),
  player_b_id INTEGER REFERENCES offline_players(id),
  score_a INTEGER NOT NULL DEFAULT 0,
  score_b INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','live','final')),
  winner_id INTEGER,
  verified INTEGER NOT NULL DEFAULT 0,
  is_bye INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (tournament_id, round, slot)
);
CREATE TABLE disputes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id INTEGER NOT NULL REFERENCES offline_matches(id),
  raised_by INTEGER REFERENCES users(id),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
  resolution TEXT,
  resolved_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  data TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE agents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  current_version INTEGER NOT NULL DEFAULT 1,
  disabled INTEGER NOT NULL DEFAULT 0,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE agent_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_id INTEGER NOT NULL REFERENCES agents(id),
  version INTEGER NOT NULL,
  top TEXT NOT NULL,
  strategy TEXT NOT NULL,
  policy TEXT NOT NULL,
  frozen INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (agent_id, version)
);
CREATE TABLE matches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('practice','ranked','pool','broadcast','friendly')),
  format TEXT NOT NULL,
  arena TEXT NOT NULL,
  seed INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','done','failed')),
  result TEXT,
  featured INTEGER NOT NULL DEFAULT 0,
  finalized INTEGER NOT NULL DEFAULT 0,
  pool_id INTEGER,
  is_demo INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX matches_created ON matches(created_at);
CREATE TABLE replays (
  match_id INTEGER PRIMARY KEY REFERENCES matches(id),
  data TEXT NOT NULL
);
CREATE TABLE match_participants (
  match_id INTEGER NOT NULL REFERENCES matches(id),
  idx INTEGER NOT NULL,
  team INTEGER NOT NULL,
  agent_id INTEGER,           -- NULL for house bots
  agent_version INTEGER,
  house_id TEXT,
  name TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  preset TEXT NOT NULL,
  top_class TEXT NOT NULL,
  color_primary TEXT NOT NULL,
  PRIMARY KEY (match_id, idx)
);
CREATE INDEX mp_agent ON match_participants(agent_id);
CREATE TABLE ratings (
  agent_id INTEGER NOT NULL REFERENCES agents(id),
  format TEXT NOT NULL,
  rating REAL NOT NULL DEFAULT 1500,
  games INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  draws INTEGER NOT NULL DEFAULT 0,
  kos INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (agent_id, format)
);
CREATE TABLE rating_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_id INTEGER NOT NULL,
  format TEXT NOT NULL,
  match_id INTEGER NOT NULL,
  before REAL NOT NULL,
  after REAL NOT NULL,
  delta REAL NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (agent_id, match_id)
);
CREATE TABLE pools (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  format TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('bracket','round-robin')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','running','completed')),
  max_entries INTEGER NOT NULL DEFAULT 8,
  starts_at TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE pool_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pool_id INTEGER NOT NULL REFERENCES pools(id),
  owner_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  agent_ids TEXT NOT NULL,      -- JSON [{agentId,version}]
  points INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  draws INTEGER NOT NULL DEFAULT 0,
  eliminated INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE training_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_id INTEGER NOT NULL REFERENCES agents(id),
  owner_id INTEGER NOT NULL,
  mode TEXT NOT NULL,
  episodes INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed')),
  progress TEXT NOT NULL DEFAULT '[]',
  eval TEXT,
  policy_version INTEGER,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  finished_at TEXT
);
CREATE TABLE queue_tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL,
  format TEXT NOT NULL,
  agent_ids TEXT NOT NULL,
  rating REAL NOT NULL DEFAULT 1500,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','matched','cancelled','failed')),
  match_id INTEGER,
  created_at_ms INTEGER NOT NULL
);

-- migration 2

CREATE TABLE matches_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('practice','ranked','pool','broadcast','friendly','benchmark')),
  format TEXT NOT NULL,
  arena TEXT NOT NULL,
  seed INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','done','failed')),
  result TEXT,
  featured INTEGER NOT NULL DEFAULT 0,
  finalized INTEGER NOT NULL DEFAULT 0,
  pool_id INTEGER,
  is_demo INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
INSERT INTO matches_new (id, kind, format, arena, seed, status, result, featured, finalized, pool_id, is_demo, error, created_at)
  SELECT id, kind, format, arena, seed, status, result, featured, finalized, pool_id, is_demo, error, created_at FROM matches;
DROP TABLE matches;
ALTER TABLE matches_new RENAME TO matches;
CREATE INDEX matches_created ON matches(created_at);
CREATE INDEX matches_kind ON matches(kind);
CREATE TABLE collection_benchmarks (
  key TEXT PRIMARY KEY,            -- RULES_VERSION + collection hash + seeds
  rules_version TEXT NOT NULL,
  data TEXT NOT NULL,              -- JSON benchmark (per-top records, ratings, head-to-head, match ids)
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
