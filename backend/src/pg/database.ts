/**
 * PgDatabase: the subset of node:sqlite's DatabaseSync the app uses (prepare → get / all / run, exec, close,
 * isTransaction), on PostgreSQL. Statements are translated once (translate.ts) and run as named prepared statements on
 * one connection (bridge.ts), so the rest of the server keeps its synchronous code and its SQL.
 *
 * Results look like SQLite's: integers and sums are numbers, booleans 1 / 0, text stays text, blobs are Uint8Array.
 * Inside a transaction every write runs under its own savepoint, so a failed statement undoes only itself (SQLite
 * semantics) and the caller can catch the error and carry on.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SyncPg, type BridgeOptions } from './bridge.js';
import { COMPAT_SQL } from './compat.js';
import { translate, translateScript, type Meta, type TableMeta, type Translated } from './translate.js';

type Param = string | number | bigint | null | Uint8Array | boolean | undefined;

export interface RunResult {
  changes: number;
  lastInsertRowid: number;
}

const SETUP = ["SET TIME ZONE 'UTC'", "SET client_min_messages = 'warning'", 'SET statement_timeout = 60000'];

function bindValue(v: Param): unknown {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'bigint') return v.toString();
  if (v instanceof Uint8Array && !Buffer.isBuffer(v)) return Buffer.from(v.buffer, v.byteOffset, v.byteLength);
  if (typeof v === 'number' && !Number.isFinite(v)) throw new Error(`cannot bind ${v} as a database parameter`);
  return v;
}
function pgTypeOf(v: unknown): string {
  if (v === null) return 'text';
  if (typeof v === 'number') return Number.isInteger(v) ? 'bigint' : 'double precision';
  if (Buffer.isBuffer(v)) return 'bytea';
  return 'text';
}

export class PgStatement {
  private typed = false;
  constructor(private db: PgDatabase, private tr: Translated, readonly sourceSQL: string) {}

  private exec(params: Param[]) {
    const values = params.map(bindValue);
    if (values.length !== this.tr.params) throw new Error(`expected ${this.tr.params} parameter(s), got ${values.length}: ${this.sourceSQL.slice(0, 120)}`);
    if (this.tr.kind === 'noop') return { rows: [], rowCount: 0 };
    try {
      return this.db._run(this.typed ? withTypes(this.tr.text, values) : this.tr.text, values, this.tr.kind);
    } catch (e: any) {
      // a parameter whose type PostgreSQL cannot infer from its position (e.g. `? IS NULL`): say it from the JS value
      if (!this.typed && (e?.pgCode === '42P18' || e?.pgCode === '42725') && !this.db.isTransaction) {
        this.typed = true;
        return this.db._run(withTypes(this.tr.text, values), values, this.tr.kind);
      }
      debugLog(this.sourceSQL, this.tr.text, e);
      throw e;
    }
  }
  get(...params: Param[]): Record<string, unknown> | undefined {
    const r = this.exec(params);
    if (this.tr.returningId) return undefined;
    return r.rows[0];
  }
  all(...params: Param[]): Record<string, unknown>[] {
    const r = this.exec(params);
    if (this.tr.returningId) return [];
    return r.rows;
  }
  run(...params: Param[]): RunResult {
    const r = this.exec(params);
    if (this.tr.returningId && r.rows.length) this.db._lastRowid = Number(Object.values(r.rows[0])[0]);
    return { changes: r.rowCount, lastInsertRowid: this.db._lastRowid };
  }
}

/** SAX_PG_DEBUG=<file>: append every failing statement (source SQL, translation, error) as one JSON line. */
function debugLog(source: string, translated: string, e: any) {
  const f = process.env.SAX_PG_DEBUG;
  if (!f) return;
  try {
    fs.appendFileSync(f, JSON.stringify({ source, translated, error: e?.pgMessage ?? e?.message, code: e?.pgCode, stack: String(new Error().stack).split('\n').slice(3, 7).join(' | ') }) + '\n');
  } catch { /* debugging only */ }
}

function withTypes(text: string, values: unknown[]): string {
  return text.replace(/\$(\d+)\b(?!::)/g, (m, n) => `${m}::${pgTypeOf(values[Number(n) - 1])}`);
}

export class PgDatabase {
  private bridge: SyncPg;
  private meta!: Meta;
  private cache = new Map<string, PgStatement>();
  private inTx = false;
  private open = true;
  _lastRowid = 0;
  /** Called after close (test databases drop themselves). */
  onClose?: () => void;

  constructor(readonly url: string, opts: BridgeOptions & { schemaFile?: string } = {}) {
    const latencyMs = Number(process.env.SAX_PG_SIMULATE_LATENCY_MS) || 0; // testing only
    this.bridge = new SyncPg(url, { ...opts, latencyMs, setup: [...SETUP, ...(opts.setup ?? [])] });
    try {
      if (opts.schemaFile) this.ensureSchema(opts.schemaFile);
      this.bridge.simple(COMPAT_SQL);
      this.loadMeta();
    } catch (e) {
      this.bridge.close();
      throw e;
    }
  }

  get isOpen() {
    return this.open;
  }
  get isTransaction() {
    return this.inTx;
  }

  /** An empty database gets the full schema (db/postgres/schema.sql) in one transaction. */
  private ensureSchema(file: string) {
    const sql = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
    const has =this.bridge.query("SELECT to_regclass('users') IS NOT NULL AS ok", []).rows[0]?.ok;
    if (!has) {
      this.bridge.simple(`BEGIN; ${sql}; INSERT INTO schema_migrations (version, name) VALUES (3, 'axion-v2'); COMMIT;`);
      return;
    }
    // A database loaded from an older SQLite file can lack tables the app creates on first use (e.g. the payment
    // provider tables): add every table of schema.sql that is missing, with its indexes and foreign keys. Existing tables
    // are never touched.
    const existing = new Set(this.bridge.query("SELECT tablename::text AS t FROM pg_tables WHERE schemaname = current_schema()", []).rows.map((r) => r.t as string));
    const missing: string[] = [];
    const parts: string[] = [];
    for (const m of sql.matchAll(/^CREATE TABLE "([A-Za-z0-9_]+)" \([\s\S]*?\n\);$/gm)) {
      if (existing.has(m[1])) continue;
      missing.push(m[1]);
      parts.push(m[0]);
    }
    if (!missing.length) return;
    for (const line of sql.split('\n')) {
      const ix = /^CREATE (?:UNIQUE )?INDEX "[^"]+" ON "([A-Za-z0-9_]+)"/.exec(line);
      const fk = /^ALTER TABLE "([A-Za-z0-9_]+)" ADD CONSTRAINT/.exec(line);
      const owner = ix?.[1] ?? fk?.[1];
      if (owner && missing.includes(owner)) parts.push(line);
    }
    this.bridge.simple(`BEGIN; ${parts.join('\n')}; COMMIT;`);
  }

  private loadMeta() {
    const cols = this.bridge.query(
      `SELECT c.relname AS t, a.attname AS col, a.attnotnull AS nn, a.attidentity AS ident,
         EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indisprimary AND a.attnum = ANY (i.indkey)) AS pk
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_attribute a ON a.attrelid = c.oid
       WHERE n.nspname = current_schema() AND c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped
       ORDER BY c.relname, a.attnum`,
      [],
    ).rows as { t: string; col: string; nn: number; ident: string; pk: number }[];
    const tables = new Map<string, TableMeta>();
    const nullable = new Set<string>();
    for (const r of cols) {
      let t = tables.get(r.t);
      if (!t) tables.set(r.t, (t = { cols: [], pk: [], identity: null }));
      t.cols.push(r.col);
      if (r.pk) t.pk.push(r.col);
      if (r.ident) t.identity = r.col;
      if (!r.nn) nullable.add(r.col);
    }
    const indexes = new Set(this.bridge.query('SELECT indexname::text AS n FROM pg_indexes WHERE schemaname = current_schema()', []).rows.map((r) => r.n as string));
    const triggers = new Set(
      this.bridge.query("SELECT t.tgname::text AS n FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace s ON s.oid = c.relnamespace WHERE s.nspname = current_schema() AND NOT t.tgisinternal", []).rows.map((r) => r.n as string),
    );
    this.meta = { tables, nullable, indexes, triggers };
    this.cache.clear();
  }

  /** Internal: run one translated statement. */
  _run(text: string, values: unknown[], kind: Translated['kind']) {
    const name = `s${crypto.createHash('sha1').update(text).digest('base64url').slice(0, 20)}`;
    return this.bridge.query(text, values, { name, savepoint: this.inTx && kind === 'write', inTx: this.inTx });
  }

  prepare(sql: string): PgStatement {
    if (!this.open) throw new Error('database is not open');
    let st = this.cache.get(sql);
    if (!st) {
      let tr: Translated;
      try {
        tr = translate(sql, this.meta);
      } catch (e) {
        debugLog(sql, '(translation failed)', e);
        throw e;
      }
      st = new PgStatement(this, tr, sql);
      if (this.cache.size > 5000) this.cache.clear();
      this.cache.set(sql, st);
    }
    return st;
  }

  exec(sql: string): void {
    if (!this.open) throw new Error('database is not open');
    let ddl = false;
    let ts: Translated[];
    try {
      ts = translateScript(sql, this.meta);
    } catch (e) {
      debugLog(sql, '(translation failed)', e);
      throw e;
    }
    for (const t of ts) {
      try {
        this.execOne(t);
      } catch (e) {
        debugLog(sql, t.text, e);
        throw e;
      }
      if (t.kind === 'ddl') ddl = true;
    }
    if (ddl) this.loadMeta();
  }

  private execOne(t: Translated) {
    {
      if (t.kind === 'noop') return;
      if (t.kind === 'begin') {
        if (this.inTx) throw new Error('cannot start a transaction within a transaction');
        this.bridge.simple('BEGIN');
        this.inTx = true;
      } else if (t.kind === 'end') {
        if (!this.inTx) throw new Error(`cannot ${t.text.toLowerCase()} - no transaction is active`);
        try {
          this.bridge.simple(t.text, true);
        } finally {
          this.inTx = false;
        }
      } else if (t.kind === 'write' && this.inTx) {
        this.bridge.query(t.text, [], { savepoint: true, inTx: true });
      } else {
        this.bridge.simple(t.text, this.inTx);
      }
    }
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    this.bridge.close();
    this.onClose?.();
  }
}

export const isPgDb = (db: unknown): db is PgDatabase => db instanceof PgDatabase;
export const isPgUrl = (s: string) => /^postgres(ql)?:\/\//i.test(s);

// ------------------------------------------------------------------ test databases
// With SAX_TEST_PG set (an admin URL, e.g. postgres://postgres@127.0.0.1:5499/postgres), every openDb(':memory:') gets
// its own fresh PostgreSQL database copied from a template that holds the schema, and drops it again on close.
let admin: SyncPg | null = null;
let seq = 0;
const live = new Set<string>();
function dbUrl(base: string, name: string) {
  const u = new URL(base);
  u.pathname = `/${name}`;
  return u.toString();
}
export function openTestPg(adminUrl: string, schemaFile: string): PgDatabase {
  if (!admin) {
    admin = new SyncPg(adminUrl, { setup: SETUP });
    process.once('exit', () => {
      for (const n of live) {
        try {
          admin!.query(`DROP DATABASE IF EXISTS "${n}" WITH (FORCE)`, []);
        } catch { /* best effort */ }
      }
    });
  }
  const sql = fs.readFileSync(schemaFile, 'utf8');
  const tpl = `sax_tpl_${crypto.createHash('sha1').update(sql).update(COMPAT_SQL).digest('hex').slice(0, 12)}`;
  if (!admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [tpl]).rows.length) {
    admin.query('SELECT pg_advisory_lock(424242)', []);
    try {
      if (!admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [tpl]).rows.length) {
        const building = `${tpl}_build_${process.pid}`;
        admin.query(`DROP DATABASE IF EXISTS "${building}" WITH (FORCE)`, []);
        admin.query(`CREATE DATABASE "${building}" TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER libc LC_COLLATE 'C' LC_CTYPE 'C'`, []);
        const b = new PgDatabase(dbUrl(adminUrl, building), { schemaFile });
        b.close();
        admin.query(`ALTER DATABASE "${building}" RENAME TO "${tpl}"`, []);
        admin.query(`ALTER DATABASE "${tpl}" IS_TEMPLATE true`, []);
      }
    } finally {
      admin.query('SELECT pg_advisory_unlock(424242)', []);
    }
  }
  const name = `sax_t_${process.pid}_${++seq}`;
  admin.query(`CREATE DATABASE "${name}" TEMPLATE "${tpl}" STRATEGY FILE_COPY`, []);
  live.add(name);
  const db = new PgDatabase(dbUrl(adminUrl, name));
  db.onClose = () => {
    try {
      admin!.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`, []);
      live.delete(name);
    } catch { /* dropped at exit */ }
  };
  return db;
}

export const SCHEMA_FILE_REL = path.join('db', 'postgres', 'schema.sql');
