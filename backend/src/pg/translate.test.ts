import { describe, expect, it } from 'vitest';
import { translate, translateScript, type Meta } from './translate.js';

const meta: Meta = {
  tables: new Map([
    ['replays', { cols: ['match_id', 'data'], pk: ['match_id'], identity: null }],
    ['users', { cols: ['id', 'email', 'display_name', 'credits'], pk: ['id'], identity: 'id' }],
    ['window_actions', { cols: ['match_id', 'idx', 'slot', 'action', 'submitted_at'], pk: ['match_id', 'idx', 'slot'], identity: null }],
  ]),
  nullable: new Set(['ended_at', 'last_played']),
  indexes: new Set(['idx_users_created']),
  triggers: new Set(['trg_matches_winner_ins']),
};
const t = (sql: string) => translate(sql, meta).text.replace(/\s+/g, ' ').trim();

describe('SQLite to PostgreSQL translation', () => {
  it('numbers parameters and leaves question marks inside strings alone', () => {
    expect(t("SELECT * FROM users WHERE email = ? AND display_name <> '?' AND id > ?")).toBe("SELECT * FROM users WHERE email = $1 AND display_name <> '?' AND id > $2");
    expect(translate('SELECT ?, ?', meta).params).toBe(2);
  });

  it('timestamps, casts and SQLite functions keep their SQLite meaning', () => {
    expect(t("UPDATE users SET credits = 1, display_name = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?")).toBe('UPDATE users SET credits = 1, display_name = sax_now() WHERE id = $1');
    expect(t('SELECT CAST(substr(ref, 7) AS INTEGER) n FROM x')).toBe('SELECT sax_cast_int((substr(ref, 7))::text) n FROM x');
    expect(t('SELECT CAST((julianday(a) - julianday(?)) * 24 AS INTEGER) b FROM x')).toBe('SELECT sax_cast_int(((sax_julianday(a) - sax_julianday($1)) * 24)::text) b FROM x');
    expect(t('SELECT CAST(x AS REAL) FROM y')).toBe('SELECT CAST(x AS double precision) FROM y');
    expect(t("SELECT instr(k, ':prize:'), round(r * 10) / 10.0, max(0, a - b), min(a, b), max(c) FROM y")).toBe("SELECT strpos(k, ':prize:'), sax_round(r * 10) / 10.0, GREATEST(0, a - b), LEAST(a, b), max(c) FROM y");
    expect(t("SELECT json_extract(result, '$.winnerTeam') w FROM matches WHERE EXISTS (SELECT 1 FROM json_each(agent_ids) WHERE value = ?)")).toBe(
      "SELECT sax_json_extract(result, '$.winnerTeam') w FROM matches WHERE EXISTS (SELECT 1 FROM sax_json_each(agent_ids) WHERE value = $1)",
    );
    expect(t('SELECT 1 FROM x WHERE a == b')).toBe('SELECT 1 FROM x WHERE a = b');
  });

  it('LIKE ignores case as in SQLite; COLLATE NOCASE becomes lower()', () => {
    expect(t('SELECT 1 FROM x WHERE k LIKE ? AND j NOT LIKE ? AND i ILIKE ?')).toBe('SELECT 1 FROM x WHERE k ILIKE $1 AND j NOT ILIKE $2 AND i ILIKE $3');
    expect(t('SELECT id FROM agents WHERE name = ? COLLATE NOCASE')).toBe('SELECT id FROM agents WHERE lower(name) = lower($1)');
    expect(t('SELECT id FROM users u ORDER BY u.display_name COLLATE NOCASE ASC')).toBe('SELECT id FROM users u ORDER BY lower(u.display_name) ASC');
  });

  it('keeps camelCase aliases and SQLite NULL ordering on nullable columns only', () => {
    expect(t('SELECT created_at AS createdAt, user_id userId FROM x ORDER BY createdAt')).toBe('SELECT created_at AS "createdAt", user_id "userId" FROM x ORDER BY "createdAt"');
    expect(t('SELECT * FROM m ORDER BY m.ended_at DESC, id DESC LIMIT 5')).toBe('SELECT * FROM m ORDER BY m.ended_at DESC NULLS LAST, id DESC LIMIT 5');
    expect(t('SELECT * FROM m ORDER BY last_played, id')).toBe('SELECT * FROM m ORDER BY last_played NULLS FIRST, id');
    expect(t('SELECT row_number() OVER (ORDER BY ended_at) r FROM m')).toBe('SELECT row_number() OVER (ORDER BY ended_at NULLS FIRST) r FROM m');
  });

  it('INSERT OR IGNORE / OR REPLACE and lastInsertRowid', () => {
    expect(t('INSERT OR IGNORE INTO replays (match_id, data) VALUES (?, ?)')).toBe('INSERT INTO replays (match_id, data) VALUES ($1, $2) ON CONFLICT DO NOTHING');
    expect(t('INSERT OR REPLACE INTO window_actions (match_id, idx, slot, action, submitted_at) VALUES (?, ?, ?, ?, ?)')).toBe(
      'INSERT INTO window_actions (match_id, idx, slot, action, submitted_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (match_id, idx, slot) DO UPDATE SET action = EXCLUDED.action, submitted_at = EXCLUDED.submitted_at',
    );
    const ins = translate("INSERT INTO users (email, display_name) VALUES (?, 'x')", meta);
    expect(ins.text).toBe("INSERT INTO users (email, display_name) VALUES ($1, 'x') RETURNING id");
    expect(ins.returningId).toBe(true);
    expect(translate('INSERT INTO users (email) VALUES (?) RETURNING id, email', meta).returningId).toBe(false);
    expect(translate('INSERT OR IGNORE INTO users (email) VALUES (?) RETURNING id', meta).text).toBe('INSERT INTO users (email) VALUES ($1) ON CONFLICT DO NOTHING RETURNING id');
  });

  it('SQLite only syntax: CROSS JOIN ... ON, bare columns in upserts, rowid, last_insert_rowid()', () => {
    expect(t('SELECT m.id FROM matches m CROSS JOIN match_participants p ON p.match_id = m.id AND p.agent_id = ? WHERE m.status = ?')).toBe(
      'SELECT m.id FROM matches m JOIN match_participants p ON p.match_id = m.id AND p.agent_id = $1 WHERE m.status = $2',
    );
    expect(t('SELECT 1 FROM a CROSS JOIN b WHERE a.x = b.y')).toBe('SELECT 1 FROM a CROSS JOIN b WHERE a.x = b.y');
    const m2: Meta = { ...meta, tables: new Map([...meta.tables, ['ratings', { cols: ['agent_id', 'game', 'games', 'wins', 'status'], pk: ['agent_id', 'game'], identity: null }]]) };
    expect(
      translate("INSERT INTO ratings (agent_id, game, games, wins) VALUES (?, ?, 1, ?) ON CONFLICT(agent_id, game) DO UPDATE SET games = games + 1, wins = wins + excluded.wins, status = COALESCE(status, 'x') WHERE status <> 'closed'", m2).text,
    ).toBe(
      "INSERT INTO ratings (agent_id, game, games, wins) VALUES ($1, $2, 1, $3) ON CONFLICT(agent_id, game) DO UPDATE SET games = ratings.games + 1, wins = ratings.wins + excluded.wins, status = COALESCE(ratings.status, 'x') WHERE ratings.status <> 'closed'",
    );
    expect(t('SELECT * FROM withdrawals WHERE user_id = ? ORDER BY created_at DESC, rowid DESC')).toBe('SELECT * FROM withdrawals WHERE user_id = $1 ORDER BY created_at DESC, ctid DESC');
    expect(t('SELECT d.* FROM chain_deposits d ORDER BY d.rowid DESC')).toBe('SELECT d.* FROM chain_deposits d ORDER BY d.ctid DESC');
    expect(t('SELECT last_insert_rowid() id')).toBe('SELECT lastval() id');
  });

  it('scripts: PRAGMAs, transactions and existing SQLite DDL', () => {
    const s = translateScript(
      "PRAGMA foreign_keys = ON; BEGIN IMMEDIATE; CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT); CREATE INDEX IF NOT EXISTS idx_users_created ON users(created_at); SAVEPOINT sp0; ROLLBACK TO sp0; COMMIT",
      meta,
    );
    expect(s.map((x) => [x.kind, x.text])).toEqual([
      ['noop', ''],
      ['begin', 'BEGIN'],
      ['noop', ''],
      ['noop', ''],
      ['tx', 'SAVEPOINT sp0'],
      ['tx', 'ROLLBACK TO sp0'],
      ['end', 'COMMIT'],
    ]);
    expect(() => translateScript('CREATE TABLE IF NOT EXISTS brand_new (id INTEGER)', meta)).toThrow(/missing from the PostgreSQL schema/);
    expect(translate('PRAGMA table_info(users)', meta).text).toMatch(/information_schema\.columns/);
  });
});
