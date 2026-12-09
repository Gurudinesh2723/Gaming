import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { openDb, tx } from './db.js';
import { LEGACY_BACKUP_PREFIX } from './legacyBrand.js';
import { Backups, relieveDisk, ReplayRetention } from './prod.js';
import { errorHandler } from './util.js';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
afterEach(() => vi.restoreAllMocks());

describe('disk full resilience', () => {
  it('tx surfaces the original error when SQLite already ended the transaction', () => {
    const db = openDb(':memory:');
    // COMMIT inside fn ends the transaction, just like SQLite does by itself on SQLITE_FULL; the rollback must not mask the cause.
    expect(() =>
      tx(db, () => {
        db.exec('COMMIT');
        throw new Error('database or disk is full');
      }),
    ).toThrow('database or disk is full');
    // the connection is still usable afterwards
    expect(tx(db, () => 42)).toBe(42);
  });

  it('retention drops the move log of old demo matches along with the replay', () => {
    const db = openDb(':memory:');
    const old = new Date(Date.now() - 48 * 3600_000).toISOString();
    const id = Number(
      db.prepare("INSERT INTO matches (game, mode, kind, seed, status, is_demo, created_at, ended_at) VALUES ('spin','duel','casual',1,'done',1,?,?)").run(old, old).lastInsertRowid,
    );
    db.prepare("INSERT INTO replays (match_id, data) VALUES (?, '{}')").run(id);
    db.prepare("INSERT INTO match_windows (match_id, idx, t, opened_at, closed_at, actions, fallback) VALUES (?, 0, 0, 0, 0, '{}', '[]')").run(id);
    db.prepare("INSERT INTO window_actions (match_id, idx, slot, action, submitted_at) VALUES (?, 0, 0, '{}', 0)").run(id);
    expect(new ReplayRetention(db, { demoHours: 12, allDays: 0 }).run()).toBe(1);
    const n = (t: string) => (db.prepare(`SELECT COUNT(*) n FROM ${t} WHERE match_id = ?`).get(id) as any).n;
    expect([n('replays'), n('match_windows'), n('window_actions')]).toEqual([0, 0, 0]);
  });

  it('backups keep only the newest snapshots, measure live data, and a snapshot is a complete, checked, marked file', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sax-bk-'));
    const db = openDb(path.join(dir, 'x.db'));
    const b = new Backups(db, path.join(dir, 'backups'), 2);
    for (const s of [`${LEGACY_BACKUP_PREFIX}20261101-000000`, `${LEGACY_BACKUP_PREFIX}20261102-000000`, 'proxplay-20261103-000000', 'proxplay-20261104-000000']) {
      fs.mkdirSync(b.dir, { recursive: true });
      fs.writeFileSync(path.join(b.dir, `${s}.db`), 'x');
    }
    expect(b.list()[0]).toBe(`${LEGACY_BACKUP_PREFIX}20261101-000000.db`);
    expect(b.list()).toHaveLength(4);
    b.prune();
    expect(b.list()).toEqual(['proxplay-20261103-000000.db', 'proxplay-20261104-000000.db']);
    expect(b.liveBytes()).toBeGreaterThan(0);
    const out = await b.snapshotAsync();
    expect(path.basename(out)).toMatch(/^proxplay-\d{8}-\d{6}\.db$/);
    expect(fs.existsSync(out)).toBe(true);
    expect(fs.existsSync(`${out}.partial`)).toBe(false); // the temporary name is gone: the final name only ever points at a finished copy
    expect(fs.readFileSync(`${out}.ok`, 'utf8')).toBe(String(fs.statSync(out).size));
    const copy = new DatabaseSync(out, { readOnly: true });
    const tables = (d: any) => (d.prepare("SELECT count(*) n FROM sqlite_master WHERE type = 'table'").get() as any).n;
    expect(tables(copy)).toBe(tables(db));
    copy.close();
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('the copy runs on a worker thread: the website keeps answering while a large database is backed up', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sax-bk-'));
    const db = openDb(path.join(dir, 'x.db'));
    db.exec('CREATE TABLE big (id INTEGER PRIMARY KEY, v BLOB)');
    tx(db, () => { const st = db.prepare('INSERT INTO big (v) VALUES (?)'); for (let i = 0; i < 500; i++) st.run(Buffer.alloc(64 * 1024, i % 251)); }); // about 32 MB
    const b = new Backups(db, path.join(dir, 'backups'), 2);
    let ticks = 0;
    const beat = setInterval(() => ticks++, 2);
    try {
      const t0 = Date.now();
      const out = await b.snapshotAsync();
      const ms = Date.now() - t0;
      // a copy on the main thread would leave the heartbeat at 0 until it finished
      expect(ticks, `heartbeat ticks during a ${ms} ms backup`).toBeGreaterThan(3);
      expect(fs.statSync(out).size).toBeGreaterThan(30 * 1024 * 1024);
    } finally {
      clearInterval(beat);
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('only one backup runs at a time (a second request gets 409, not a second multi GB copy)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sax-bk-'));
    const db = openDb(path.join(dir, 'x.db'));
    const b = new Backups(db, path.join(dir, 'backups'), 2);
    const first = b.snapshotAsync();
    expect(b.isRunning()).toBe(true);
    await expect(b.snapshotAsync()).rejects.toMatchObject({ status: 409, code: 'BACKUP_BUSY' });
    await first;
    expect(b.isRunning()).toBe(false);
    await expect(b.snapshotAsync()).resolves.toMatch(/\.db$/); // free again afterwards
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('broken backups are removed so they never count as "the latest backup"; good ones are kept and marked', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sax-bk-'));
    const db = openDb(path.join(dir, 'x.db'));
    const b = new Backups(db, path.join(dir, 'backups'), 7);
    const good = await b.snapshotAsync();
    const legacy = path.join(b.dir, 'stringarenax-20261001-000000.db'); // an older version's backup, valid but unmarked
    fs.copyFileSync(good, legacy);
    // what a killed backup leaves behind: a file with real looking bytes but no valid database, and an empty file
    const junk = path.join(b.dir, 'stringarenax-29991231-235959.db');
    fs.writeFileSync(junk, Buffer.concat([fs.readFileSync(good).subarray(0, 8192), Buffer.alloc(8192, 7)]));
    const empty = path.join(b.dir, 'stringarenax-29991230-000000.db');
    fs.writeFileSync(empty, '');
    const removed = await b.purgeInvalid();
    expect(removed.sort()).toEqual(['stringarenax-29991230-000000.db', 'stringarenax-29991231-235959.db']);
    expect(fs.existsSync(junk)).toBe(false);
    expect(fs.existsSync(empty)).toBe(false);
    expect(b.list()).toEqual(['stringarenax-20261001-000000.db', path.basename(good)]);
    expect(fs.existsSync(good)).toBe(true);
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('a scheduled run waits for the boot delay, then purges and backs up off the main thread', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sax-bk-'));
    const db = openDb(path.join(dir, 'x.db'));
    const late = new Backups(db, path.join(dir, 'late'), 2);
    late.start(24, 60_000);
    await new Promise((r) => setTimeout(r, 300));
    expect(late.list()).toEqual([]); // nothing heavy right after boot
    late.stop();
    const soon = new Backups(db, path.join(dir, 'soon'), 2);
    fs.mkdirSync(soon.dir, { recursive: true });
    fs.writeFileSync(path.join(soon.dir, 'stringarenax-29991231-235959.db'), 'half a file'); // a broken "latest" backup
    soon.start(24, 50);
    for (let i = 0; i < 100 && !soon.list().some((f) => f !== 'stringarenax-29991231-235959.db'); i++) await new Promise((r) => setTimeout(r, 100));
    soon.stop();
    expect(soon.list()).toHaveLength(1);
    expect(soon.list()[0]).not.toBe('stringarenax-29991231-235959.db'); // the broken one was removed and a real backup made
    expect(fs.existsSync(path.join(soon.dir, `${soon.list()[0]}.ok`))).toBe(true);
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('the download route says exactly why a backup cannot be made (507 with the numbers), not a bare 500', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sax-bk-'));
    const db = openDb(path.join(dir, 'x.db'));
    const b = new Backups(db, path.join(dir, 'backups'), 2);
    const app = express();
    app.get('/backup', b.download());
    app.use(errorHandler);
    const server = app.listen(0);
    const port = (server.address() as any).port;
    const leftovers = () => fs.readdirSync(b.dir).filter((f) => f.startsWith('download-'));
    try {
      // 1. plenty of disk: the download works and the temporary snapshot is removed afterwards
      let res = await fetch(`http://127.0.0.1:${port}/backup`);
      expect(res.status).toBe(200);
      expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(0);
      // the copy is removed once the response has finished streaming (allow for a busy machine)
      for (let i = 0; i < 50 && leftovers().length; i++) await new Promise((r) => setTimeout(r, 100));
      expect(leftovers()).toEqual([]);
      // 2. almost no free disk: 507 with a message a person can act on, the numbers, and nothing written
      vi.spyOn(fs, 'statfsSync').mockReturnValue({ bavail: 1000, bsize: 1024 } as any);
      res = await fetch(`http://127.0.0.1:${port}/backup`);
      const body: any = await res.json();
      expect(res.status).toBe(507);
      expect(body.code).toBe('BACKUP_NO_DISK');
      expect(body.error).toMatch(/Not enough free disk to take a backup.*needs about \d+ MB free and the server has \d+ MB/);
      expect(body.neededMb).toBeGreaterThan(body.freeMb);
      expect(leftovers()).toEqual([]);
      vi.restoreAllMocks();
      // 3. the disk fills up while the finished copy is being put in place: still a clear message, no half written file
      vi.spyOn(fs, 'renameSync').mockImplementation(() => { throw Object.assign(new Error('ENOSPC: no space left on device, rename'), { code: 'ENOSPC' }); });
      res = await fetch(`http://127.0.0.1:${port}/backup`);
      expect(res.status).toBe(507);
      expect(((await res.json()) as any).error).toMatch(/disk filled up while the backup was being written/);
      vi.restoreAllMocks();
      expect(fs.readdirSync(b.dir).filter((f) => /partial|^download-/.test(f))).toEqual([]);
      // 4. a second download while one is being made is refused, not queued
      const slow = fetch(`http://127.0.0.1:${port}/backup`);
      await new Promise((r) => setTimeout(r, 5));
      const second = await fetch(`http://127.0.0.1:${port}/backup`);
      expect(second.status).toBe(409);
      expect(((await second.json()) as any).code).toBe('BACKUP_BUSY');
      expect((await slow).status).toBe(200);
    } finally {
      server.close();
      vi.restoreAllMocks();
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('boot relief removes leftovers of unfinished backups without touching the database or a backup being written', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sax-rl-'));
    const old = new Date(Date.now() - 3600_000);
    const w = (name: string, age?: Date) => { fs.writeFileSync(path.join(dir, name), 'x'); if (age) fs.utimesSync(path.join(dir, name), age, age); };
    w('download-1-2.db', old); // an abandoned download copy from a crashed run
    w('download-3-4.db'); // a download copy that may still be streaming: younger than 30 minutes, kept
    w('download-1-2.db-journal');
    w('stringarenax-20261104-000000.db.partial');
    w('stringarenax-20261104-000000.db.partial-journal');
    w('stringarenax-20261103-000000.db');
    w('stringarenax-20261103-000000.db.ok');
    w('stringarenax-20261102-000000.db.ok'); // marker of a backup that no longer exists
    const during = relieveDisk(dir, { keepPartial: true }); // a backup is being written right now
    expect(during.removed.sort()).toEqual(['download-1-2.db', 'download-1-2.db-journal', 'stringarenax-20261102-000000.db.ok']);
    expect(fs.existsSync(path.join(dir, 'stringarenax-20261104-000000.db.partial'))).toBe(true);
    const after = relieveDisk(dir);
    expect(after.removed.sort()).toEqual(['stringarenax-20261104-000000.db.partial', 'stringarenax-20261104-000000.db.partial-journal']);
    expect(fs.readdirSync(dir).sort()).toEqual(['download-3-4.db', 'stringarenax-20261103-000000.db', 'stringarenax-20261103-000000.db.ok']);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
