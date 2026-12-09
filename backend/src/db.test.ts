import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import * as sim from '@vortrix/sim';
import { LEGACY_TABLES, migrate, openDb, renameLegacyEmails, SCHEMA_VERSION } from './db.js';
import { LEGACY_AGENT_DOMAIN, LEGACY_DEMO_DOMAIN, LEGACY_DOMAIN } from './legacyBrand.js';
import { agentDto, loadAgentRow } from './agents.js';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
const FIXTURE = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '__fixtures__/v1-schema.sql'), 'utf8');
const tables = (db: any) => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as any[]).map((r) => r.name as string);

function legacyDb() {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT)');
  db.exec(FIXTURE);
  db.exec("INSERT INTO schema_migrations (version, name) VALUES (1, 'initial'), (2, 'collection-benchmark')");
  db.exec(`
    INSERT INTO users (id, email, password_hash, display_name, role) VALUES (1, 'admin@${LEGACY_DOMAIN}', 'x', 'Admin', 'admin'), (2, 'organizer@${LEGACY_DOMAIN}', 'x', 'Org', 'organizer'),
      (3, 'referee@${LEGACY_DOMAIN}', 'x', 'Ref', 'referee'), (4, 'kestrel@${LEGACY_DEMO_DOMAIN}', 'x', 'Kestrel Labs (Demo)', 'user');
    INSERT INTO cities (name, slug, state) VALUES ('Hyderabad', 'hyderabad', 'TS');
    INSERT INTO tournaments (name, city_id, starts_at) VALUES ('Old Cup', 1, '2026-01-01');
    INSERT INTO agents (id, owner_id, name, current_version, is_demo) VALUES (10, 4, 'Kestrel', 2, 1);
  `);
  const top = JSON.stringify(sim.COLLECTION[0].top);
  const strat = JSON.stringify(sim.presetStrategy('aggressive-hunter'));
  db.prepare("INSERT INTO agent_versions (agent_id, version, top, strategy, policy) VALUES (10, 1, ?, ?, '{\"kind\":\"rule\"}'), (10, 2, ?, ?, '{\"kind\":\"rule\"}')").run(JSON.stringify(sim.defaultTop('attack')), strat, top, strat);
  db.exec(`
    INSERT INTO matches (id, kind, format, arena, seed, status, result, finalized, is_demo) VALUES (100, 'ranked', '1v1', 'titanium', 7, 'done', '{"winnerTeam":0}', 1, 1), (101, 'practice', '2v2', 'storm', 8, 'running', NULL, 0, 0);
    INSERT INTO replays (match_id, data) VALUES (100, '{"v":1}');
    INSERT INTO match_participants (match_id, idx, team, agent_id, agent_version, house_id, name, owner_name, preset, top_class, color_primary) VALUES
      (100, 0, 0, 10, 2, NULL, 'Kestrel', 'Kestrel Labs (Demo)', 'aggressive-hunter', 'attack', '#fff'), (100, 1, 1, NULL, NULL, 'house-1', 'House', 'House', 'balanced-tactician', 'balance', '#000');
    INSERT INTO ratings (agent_id, format, rating, games, wins) VALUES (10, '1v1', 1612, 12, 9);
    INSERT INTO rating_history (agent_id, format, match_id, before, after, delta) VALUES (10, '1v1', 100, 1590, 1612, 22);
  `);
  return db;
}

describe('schema', () => {
  it('fresh installs create only v2 tables (no offline tables)', () => {
    const db = openDb(':memory:');
    const t = tables(db);
    for (const x of ['users', 'agents', 'agent_games', 'matches', 'match_windows', 'window_actions', 'queue_tickets', 'challenges', 'tournaments', 'tournament_entries', 'tournament_matches', 'credit_tx']) expect(t).toContain(x);
    for (const x of ['cities', 'registrations', 'offline_players', 'offline_matches', 'disputes', 'pools', 'pool_entries', 'training_jobs', 'agent_versions']) expect(t).not.toContain(x);
    expect(db.prepare('SELECT MAX(version) v FROM schema_migrations').get()).toMatchObject({ v: SCHEMA_VERSION });
    db.close();
  });

  it('upgrades a v1 database in place: drops offline tables, converts agents/matches/ratings', () => {
    const db = legacyDb();
    migrate(db, { allowLegacyUpgrade: true });
    const t = tables(db);
    for (const x of LEGACY_TABLES.filter((n) => n !== 'tournaments' && n !== 'queue_tickets')) expect(t).not.toContain(x);
    expect(t).not.toContain('agent_versions');
    expect(t.some((n) => n.startsWith('old_'))).toBe(false);
    // the online tournaments table replaced the offline one
    expect(db.prepare('SELECT COUNT(*) n FROM tournaments').get()).toMatchObject({ n: 0 });
    // users: organizer/referee demo accounts removed; everyone gets the welcome grant
    expect((db.prepare('SELECT email, role, credits FROM users ORDER BY id').all() as any[]).map((u) => [u.email, u.role, u.credits])).toEqual([
      ['admin@proxplay.local', 'admin', 1000],
      ['kestrel@demo.proxplay.local', 'user', 1000],
    ]);
    // agents → builtin with the current version as the spin setup; smash/knockout get defaults lazily
    const a = loadAgentRow(db, 10);
    expect(a.kind).toBe('builtin');
    const dto = agentDto(db, a);
    expect(dto.loadouts.spin).toEqual(sim.COLLECTION[0].top);
    expect((dto.strategies.spin as any).preset).toBe('aggressive-hunter');
    expect(dto.loadouts.smash).toBeTruthy();
    expect(dto.loadouts.knockout).toBeTruthy();
    expect(dto.ratings.spin['1v1']).toMatchObject({ rating: 1612, games: 12, wins: 9 });
    // matches → spin, v1 replay format; interrupted matches are marked failed
    expect(db.prepare('SELECT game, mode, kind, status, replay_format FROM matches WHERE id = 100').get()).toMatchObject({ game: 'spin', mode: '1v1', kind: 'ranked', status: 'done', replay_format: 'spin-v1' });
    expect(db.prepare('SELECT kind, status FROM matches WHERE id = 101').get()).toMatchObject({ kind: 'casual', status: 'failed' });
    expect(db.prepare('SELECT kind, loadout FROM match_participants WHERE match_id = 100 AND slot = 0').get()).toMatchObject({ kind: 'builtin', loadout: JSON.stringify(sim.COLLECTION[0].top) });
    expect(db.prepare('SELECT game, mode, delta FROM rating_history').get()).toMatchObject({ game: 'spin', mode: '1v1', delta: 22 });
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    // idempotent
    migrate(db, { allowLegacyUpgrade: true });
    expect(db.prepare('SELECT COUNT(*) n FROM schema_migrations WHERE version = 3').get()).toMatchObject({ n: 1 });
    db.close();
  });

  it('refuses to upgrade the legacy production file (vortrix.db) unless explicitly allowed', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'axion-legacy-'));
    const file = path.join(dir, 'vortrix.db');
    const raw = new DatabaseSync(file);
    raw.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT)');
    raw.exec(FIXTURE);
    raw.exec("INSERT INTO schema_migrations (version, name) VALUES (1, 'initial'), (2, 'collection-benchmark')");
    raw.close();
    try {
      expect(() => openDb(file)).toThrow(/Refusing to upgrade/);
      const check = new DatabaseSync(file);
      expect(tables(check)).toContain('offline_matches'); // untouched
      check.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  it('renames hidden account emails to proxplay.local, idempotently, skipping rows whose target exists', () => {
    const db = openDb(':memory:');
    const ins = db.prepare('INSERT INTO users (email, password_hash, display_name) VALUES (?, ?, ?)');
    for (const e of [`a-1@${LEGACY_AGENT_DOMAIN}`, `kestrel@${LEGACY_DEMO_DOMAIN}`, `admin@${LEGACY_DOMAIN}`, 'a-2@agents.proxplay.local', `a-2@${LEGACY_AGENT_DOMAIN}`, 'real@example.com']) ins.run(e, '!', 'x');
    expect(renameLegacyEmails(db)).toBe(3);
    const emails = (db.prepare('SELECT email FROM users ORDER BY id').all() as any[]).map((r) => r.email);
    expect(emails).toEqual(['a-1@agents.proxplay.local', 'kestrel@demo.proxplay.local', 'admin@proxplay.local', 'a-2@agents.proxplay.local', `a-2@${LEGACY_AGENT_DOMAIN}`, 'real@example.com']);
    expect(renameLegacyEmails(db)).toBe(0);
    db.close();
  });
});
