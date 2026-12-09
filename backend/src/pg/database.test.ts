/**
 * The PostgreSQL layer behaves like the SQLite handle the app was written for. Runs only with SAX_TEST_PG set
 * (an admin URL of a test PostgreSQL server); skipped otherwise.
 */
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDb, tx, type DB } from '../db.js';
import { BACKEND_ROOT } from '../config.js';
import { PgDatabase } from './database.js';

const PG = process.env.SAX_TEST_PG;
const opened: DB[] = [];
const fresh = () => {
  const d = openDb(':memory:');
  opened.push(d);
  return d;
};
afterEach(() => {
  while (opened.length) opened.pop()!.close();
});

describe.skipIf(!PG)('PostgreSQL database layer', () => {
  it('run() reports changes and lastInsertRowid like SQLite; get/all of an INSERT return nothing', () => {
    const db = fresh();
    const a = db.prepare("INSERT INTO users (email, password_hash, display_name) VALUES (?, 'h', 'A')").run('a@x.test');
    const b = db.prepare("INSERT INTO users (email, password_hash, display_name) VALUES (?, 'h', 'B')").run('b@x.test');
    expect(a.changes).toBe(1);
    expect(Number(b.lastInsertRowid)).toBe(Number(a.lastInsertRowid) + 1);
    expect(db.prepare("UPDATE users SET display_name = 'Z' WHERE id IN (?, ?)").run(a.lastInsertRowid, b.lastInsertRowid).changes).toBe(2);
    // OR IGNORE on a duplicate: nothing changes and lastInsertRowid keeps the previous value, as in SQLite
    const dup = db.prepare("INSERT OR IGNORE INTO users (email, password_hash, display_name) VALUES (?, 'h', 'C')").run('a@x.test');
    expect(dup.changes).toBe(0);
    expect(dup.lastInsertRowid).toBe(b.lastInsertRowid);
  });

  it('values come back as SQLite returns them: numbers for integers and sums, 1/0 for comparisons, text stays text', () => {
    const db = fresh();
    db.prepare("INSERT INTO users (email, password_hash, display_name, credits) VALUES ('n@x.test', 'h', 'N', 1234567890123)").run();
    const r = db.prepare("SELECT credits, COUNT(*) n, SUM(credits) s, AVG(credits) a, credits > 5 big, 'x' || credits t FROM users WHERE email = ? GROUP BY credits").get('N@X.TEST') as any;
    expect(r).toEqual({ credits: 1234567890123, n: 1, s: 1234567890123, a: 1234567890123, big: 1, t: 'x1234567890123' });
    expect(db.prepare('SELECT SUM(credits > 0) k, round(2.5) r FROM users').get()).toEqual({ k: 1, r: 3 });
  });

  it('a failed statement inside a transaction undoes only itself; the transaction carries on (SQLite semantics)', () => {
    const db = fresh();
    tx(db, () => {
      db.prepare("INSERT INTO users (email, password_hash, display_name) VALUES ('t1@x.test', 'h', 'T1')").run();
      expect(() => db.prepare("INSERT INTO users (email, password_hash, display_name) VALUES ('T1@x.test', 'h', 'dup')").run()).toThrow(/UNIQUE constraint failed: users\.email/);
      db.prepare("INSERT INTO users (email, password_hash, display_name) VALUES ('t2@x.test', 'h', 'T2')").run();
    });
    expect((db.prepare("SELECT COUNT(*) n FROM users WHERE email LIKE 't_@x.test'").get() as any).n).toBe(2);
    // and a thrown callback rolls the whole transaction back
    expect(() => tx(db, () => {
      db.prepare("INSERT INTO users (email, password_hash, display_name) VALUES ('t3@x.test', 'h', 'T3')").run();
      throw new Error('stop');
    })).toThrow('stop');
    expect(db.prepare("SELECT 1 FROM users WHERE email = 't3@x.test'").get()).toBeUndefined();
    expect((db as any).isTransaction).toBe(false);
  });

  it('constraint errors read like SQLite (the API turns them into 409 / 402)', () => {
    const db = fresh();
    const id = db.prepare("INSERT INTO users (email, password_hash, display_name) VALUES ('c@x.test', 'h', 'C')").run().lastInsertRowid;
    expect(() => db.prepare('UPDATE users SET credits = -1 WHERE id = ?').run(id)).toThrow(/^CHECK constraint failed: credits$/);
    expect(() => db.prepare("INSERT INTO notifications (user_id, kind, title) VALUES (999999, 'k', 't')").run()).toThrow(/FOREIGN KEY constraint failed/);
  });

  it('a database loaded from an older file gets the tables it lacks from schema.sql, and keeps its data', () => {
    const db = fresh() as unknown as PgDatabase;
    db.prepare("INSERT INTO users (email, password_hash, display_name) VALUES ('keep@x.test', 'h', 'K')").run();
    db.exec('DROP TABLE payment_provider_events');
    const url = db.url;
    const again = new PgDatabase(url, { schemaFile: path.join(BACKEND_ROOT, 'db/postgres/schema.sql') });
    try {
      expect(again.prepare("SELECT 1 ok FROM sqlite_master WHERE type = 'table' AND name = 'payment_provider_events'").get()).toEqual({ ok: 1 });
      expect(again.prepare("SELECT display_name FROM users WHERE email = 'keep@x.test'").get()).toEqual({ display_name: 'K' });
    } finally {
      again.close();
    }
  });
});
