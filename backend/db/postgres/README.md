# PostgreSQL schema

`schema.sql` is the complete PostgreSQL structure for ProxPlay: every table, key, check, index, foreign key,
trigger and helper function that the server uses (49 tables). It holds no data.

The app uses this structure when `DATABASE_URL` points at PostgreSQL (the live site still runs on SQLite until the cutover;
see `docs/postgres-migration.md`).

## Checked

- Generated from a fresh database created by the app itself, then compared table by table with the live database
  (26 Nov 2026 copy): every column, constraint, index, foreign key and trigger is identical.
- The live database also holds five `vx_*` tables left over from the removed Velocity X feature. No code uses them,
  so they are not part of this schema.
- Applied to an empty PostgreSQL 18 database in one transaction with `ON_ERROR_STOP`: no errors.

## Use

Create the structure in an empty database (credentials come from the PG* environment variables, never a file):

```
psql -v ON_ERROR_STOP=1 -1 -d <database> -f db/postgres/schema.sql
```

To load the structure together with real data, use the migration tool instead. It creates the same structure and
verifies every row:

```
node apps/server/scripts/sqlite-to-postgres.mjs --source <backup.db> --db <database> --create-db
```

## Regenerate after a schema change

1. Create a fresh database with the app (start the server once with a new `DB_PATH` and `SEED_DEMO=0`). The
   `onchain_memo_events` table is only created when on-chain memos are enabled (`memoSchema` in
   `apps/server/src/finance/memo/schema.ts`), so check it is present: the file must list 49 tables or more. The payment provider tables (`apps/server/src/finance/providers/schema.ts`) are also created on first use only: call `providerSchema` on the fresh database too.
2. `node apps/server/scripts/sqlite-to-postgres.mjs --source <fresh.db> --emit-schema db/postgres/schema.sql`
