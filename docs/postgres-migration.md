# SQLite to PostgreSQL migration

Tool: `apps/server/scripts/sqlite-to-postgres.mjs` (Node 24, no dependencies, uses `psql`).
Credentials come from the environment only: `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`. Nothing is stored in a file.

## What it does

1. Opens the SQLite file read only and analyses every table, column, default, constraint, index and trigger.
2. Stops with a list of blockers (and writes nothing) if anything does not map exactly: mixed storage types in a column,
   NUL bytes, invalid UTF-8, unknown triggers or generated columns, other collations, SQL functions in CHECK or index
   definitions, NULL in a primary key, WITHOUT ROWID, views.
3. Creates the database (UTF8, `C` collation) and loads everything in ONE transaction: all or nothing.
4. Builds indexes, foreign keys, id sequences and triggers after the data is in.
5. Reads every row of every table back from Postgres and compares it with SQLite (row counts plus an order independent
   SHA-256 checksum of every column, including the computed `credit_tx.agent_ref`). Any difference fails the run.

How SQLite behaviour is kept: TEXT columns are `COLLATE "C"` (byte order, like SQLite), `users.email` is `citext`
(was `COLLATE NOCASE`), dates and JSON stay TEXT exactly as stored, integers are 64 bit `BIGINT` (read as BigInt, never as a
double), `INTEGER PRIMARY KEY AUTOINCREMENT` becomes an identity column that continues from `sqlite_sequence`,
`matches.winner_team` is maintained by Postgres triggers equivalent to the SQLite ones, `credit_tx.agent_ref` is a stored
generated column with the same result as the SQLite expression.

## Commands

```
node apps/server/scripts/sqlite-to-postgres.mjs --source <file.db> --analyze-only          # report only, no Postgres needed
node apps/server/scripts/sqlite-to-postgres.mjs --source <file.db> --db StringArena --create-db --schema-only
node apps/server/scripts/sqlite-to-postgres.mjs --source <backup.db> --db StringArena --replace   # structure + all data + verification
node apps/server/scripts/sqlite-to-postgres.mjs --source <backup.db> --db StringArena --verify-only
```

`--replace` is required to touch a database that already has tables. Without it the tool refuses.

## Moving the live data (SQLite file `/var/data/stringarenax.db`)

The live file exists only on the server disk. Use a consistent copy, never the file the server is writing to:

1. Admin console, Live ops: switch maintenance mode on (no new writes).
2. Admin console, Settings, Database backup: download the backup file.
3. Run the tool with `--source <that file> --db StringArena --replace`. It must end with `ALL CHECKS PASSED`.
4. Switch the application to Postgres (see Cutover below), then switch maintenance mode off.

A Postgres on a developer PC cannot be reached from the server. Production needs a Postgres the server can reach (on our own server, see docs/DEPLOY_SERVER.md);
point `PGHOST` / `PGUSER` / `PGPASSWORD` at it and run the same commands from a machine that can reach it.

## The application on PostgreSQL

The server runs on either database. With `DATABASE_URL` set (a `postgres://` URL) it uses PostgreSQL; without it, the SQLite
file at `DB_PATH` as before.

How it works (`apps/server/src/pg/`):

- `database.ts`: a database object with the same API the code uses from `node:sqlite` (`prepare` → `get` / `all` / `run`,
  `exec`, `close`, `isTransaction`), so the roughly 860 database calls are unchanged. Results look like SQLite's (numbers,
  1 / 0 for comparisons, text), constraint errors use SQLite's wording, and inside a transaction each write runs under its own
  savepoint so a failed statement undoes only itself, as in SQLite.
- `bridge.ts`: the `pg` client runs on a worker thread; each call waits for its answer (one connection, statements in order,
  exactly like the single SQLite handle). A request that gets no answer within 120 s fails instead of hanging the server.
- `translate.ts`: rewrites SQLite SQL once per statement (parameters, `strftime`, casts, `INSERT OR IGNORE / REPLACE`,
  `LIKE`, `COLLATE NOCASE`, NULL ordering, camelCase aliases, upserts, PRAGMAs, ...). Unit tests: `translate.test.ts`.
- `compat.ts`: PostgreSQL functions with SQLite's behaviour (`sax_now`, `sax_cast_int`, `sax_julianday`, `sax_round`,
  `sum(boolean)`, a `sqlite_master` view, ...), installed on every start.
- An empty database gets `db/postgres/schema.sql`; a database loaded from an older file gets any table it lacks. The SQLite
  migrations never run on PostgreSQL.
- One writing server at a time: the server holds an advisory lock; a new deploy waits up to 10 minutes for the old server to
  let go of it.
- The SQLite backup job and the admin backup download are off on PostgreSQL: the database host backs it up.

Tests: `SAX_TEST_PG=postgres://postgres@127.0.0.1:5499/postgres npx vitest run apps/server` runs every server test on
PostgreSQL (each test database is copied from a template and dropped afterwards). `SAX_PG_DEBUG=<file>` logs every failing
statement with its translation. `SAX_PG_SIMULATE_LATENCY_MS` adds a delay per database call (testing only).

Checked on 26 Nov 2026: all server tests pass on PostgreSQL (393) and on SQLite (741). The 26 Nov copy of the live
database (729,257 rows) loaded and verified, then the built server ran on it under 10 simulated players with an endpoint
sweep: no errors, every match finished. With 1 ms simulated network per call the median response stayed at 4 ms.

## Cutover (not done yet)

1. Create the PostgreSQL database on our own server (see docs/DEPLOY_SERVER.md).
2. Rehearsal: load a fresh backup into it with the tool, start a second, private copy of the server against it, check.
3. Cutover: maintenance mode on, download the backup, prune replays to the last 30 days, load with the tool
   (`ALL CHECKS PASSED`), set `DATABASE_URL` in `.env` on the server, restart, smoke test, maintenance off.
4. Rollback: remove `DATABASE_URL` and restart; the SQLite file on the disk is untouched by the move.
