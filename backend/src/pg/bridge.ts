/**
 * A blocking PostgreSQL connection for code written in SQLite's synchronous style.
 *
 * The `pg` client lives on a worker thread. The caller posts a request and sleeps on an Atomics flag until the worker has
 * the answer, then reads it with receiveMessageOnPort. One connection gives one ordered stream of statements, exactly like
 * the single SQLite handle the app was written for (no interleaving between requests, transactions stay serial).
 *
 * The worker source is a plain string (eval worker), so it survives the esbuild bundle unchanged; `pg` is loaded from the
 * path resolved here.
 */
import { createRequire } from 'node:module';
import { MessageChannel, receiveMessageOnPort, Worker, type MessagePort } from 'node:worker_threads';

export interface PgError {
  message: string;
  code?: string;
  detail?: string;
  constraint?: string;
  table?: string;
  column?: string;
}
export interface QueryResult {
  rows: Record<string, unknown>[];
  rowCount: number;
}
interface Reply {
  ok: boolean;
  rows?: Record<string, unknown>[];
  rowCount?: number;
  error?: PgError;
}

export interface BridgeOptions {
  /** Statements run after every (re)connect, e.g. SET TIME ZONE. */
  setup?: string[];
  /** Hold this advisory lock for the life of the connection; wait up to lockWaitMs for it. */
  lockKey?: number;
  lockWaitMs?: number;
  /** Longest a single request may block the caller. */
  timeoutMs?: number;
  /** Application name shown in pg_stat_activity. */
  appName?: string;
  /** Testing only: add this many ms before every request (simulates the network between server and database). */
  latencyMs?: number;
}

const WORKER_SRC = String.raw`
const { workerData } = require('node:worker_threads');
const pg = require(workerData.pgPath);
const { sab, port, conn, opts } = workerData;
const flag = new Int32Array(sab);
const types = {
  getTypeParser(oid, format) {
    if (format === 'binary') return pg.types.getTypeParser(oid, format);
    switch (oid) {
      case 20: case 1700: return (v) => Number(v);          // int8, numeric: plain numbers, as SQLite returns them
      case 16: return (v) => (v === 't' ? 1 : 0);            // boolean: 1 / 0, as SQLite
      case 114: case 3802: case 1082: case 1114: case 1184: case 1083: case 1266: return (v) => v; // json, dates: text
      default: return pg.types.getTypeParser(oid, format);
    }
  },
};
let client = null;
let broken = false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function connect() {
  const c = new pg.Client({ connectionString: conn, application_name: opts.appName || 'stringarenax', types, keepAlive: true });
  c.on('error', () => { broken = true; });
  await c.connect();
  for (const s of opts.setup || []) await c.query(s);
  if (opts.lockKey != null) {
    const until = Date.now() + (opts.lockWaitMs || 0);
    for (;;) {
      const r = await c.query('SELECT pg_try_advisory_lock($1) AS ok', [opts.lockKey]);
      if (r.rows[0].ok) break;
      if (Date.now() >= until) { await c.end().catch(() => {}); throw Object.assign(new Error('another ProxPlay server holds the database lock (only one server may write at a time)'), { code: 'SAX_LOCKED' }); }
      await sleep(1000);
    }
  }
  client = c;
  broken = false;
}
function errOf(e) {
  return { message: String(e && e.message || e), code: e && e.code, detail: e && e.detail, constraint: e && e.constraint, table: e && e.table, column: e && e.column };
}
async function handle(m) {
  if (m.op === 'end') {
    if (client) await client.end().catch(() => {});
    client = null;
    return { ok: true };
  }
  if (!client || broken) {
    if (m.inTx && client) return { ok: false, error: { message: 'the database connection was lost during a transaction', code: '08006' } };
    if (client) { client.end().catch(() => {}); client = null; }
    await connect();
  }
  if (opts.latencyMs) { const until = performance.now() + opts.latencyMs; while (performance.now() < until); } // testing only: one network round trip (a spin: OS timers are too coarse)
  if (m.op === 'simple') {
    await client.query(m.text);
    return { ok: true, rows: [], rowCount: 0 };
  }
  const q = { text: m.text, values: m.values };
  if (m.name) q.name = m.name;
  if (!m.savepoint) {
    const r = await client.query(q);
    return { ok: true, rows: r.rows, rowCount: r.rowCount ?? 0 };
  }
  // statement level atomicity inside a transaction, as in SQLite: a failed statement undoes only itself
  await client.query('SAVEPOINT sax_stmt');
  try {
    const r = await client.query(q);
    await client.query('RELEASE SAVEPOINT sax_stmt');
    return { ok: true, rows: r.rows, rowCount: r.rowCount ?? 0 };
  } catch (e) {
    await client.query('ROLLBACK TO SAVEPOINT sax_stmt; RELEASE SAVEPOINT sax_stmt').catch(() => { broken = true; });
    throw e;
  }
}
port.on('message', async (m) => {
  let reply;
  try { reply = await handle(m); } catch (e) { reply = { ok: false, error: errOf(e) }; }
  try { port.postMessage(reply); } catch (e) { port.postMessage({ ok: false, error: errOf(e) }); }
  Atomics.store(flag, 0, 1);
  Atomics.notify(flag, 0);
});
`;

let pgPath: string | undefined;
function resolvePg(): string {
  if (!pgPath) pgPath = createRequire(import.meta.url).resolve('pg');
  return pgPath;
}

export class SyncPg {
  private worker: Worker;
  private port: MessagePort;
  private flag: Int32Array;
  private closed = false;
  private readonly timeoutMs: number;

  constructor(conn: string, private opts: BridgeOptions = {}) {
    this.timeoutMs = opts.timeoutMs ?? 120_000;
    const sab = new SharedArrayBuffer(4);
    this.flag = new Int32Array(sab);
    const { port1, port2 } = new MessageChannel();
    this.port = port1;
    this.worker = new Worker(WORKER_SRC, { eval: true, workerData: { sab, port: port2, conn, opts, pgPath: resolvePg() }, transferList: [port2] });
    this.worker.unref();
    this.port.unref();
    // connect now (the first request would do it anyway): a bad URL or a held lock fails here, at boot
    this.request({ op: 'connect-check', text: 'SELECT 1', values: [] }, (opts.lockWaitMs ?? 0) + this.timeoutMs);
  }

  private request(msg: Record<string, unknown>, timeoutMs = this.timeoutMs): QueryResult {
    if (this.closed) throw new Error('database is closed');
    Atomics.store(this.flag, 0, 0);
    this.port.postMessage(msg);
    const r = Atomics.wait(this.flag, 0, 0, timeoutMs);
    if (r === 'timed-out') {
      this.kill();
      throw Object.assign(new Error(`the database did not answer within ${Math.round(timeoutMs / 1000)} s`), { code: 'SAX_TIMEOUT' });
    }
    const got = receiveMessageOnPort(this.port);
    if (!got) throw new Error('database bridge: no reply');
    const reply = got.message as Reply;
    if (!reply.ok) throw toError(reply.error!);
    return { rows: reply.rows ?? [], rowCount: reply.rowCount ?? 0 };
  }

  query(text: string, values: unknown[], o: { name?: string; savepoint?: boolean; inTx?: boolean } = {}): QueryResult {
    return this.request({ op: 'query', text, values, name: o.name, savepoint: !!o.savepoint, inTx: !!o.inTx });
  }
  simple(text: string, inTx = false): void {
    this.request({ op: 'simple', text, inTx });
  }
  close(): void {
    if (this.closed) return;
    try {
      this.request({ op: 'end' }, 10_000);
    } catch {
      /* closing anyway */
    }
    this.kill();
  }
  private kill() {
    this.closed = true;
    void this.worker.terminate();
    this.port.close();
  }
}

/** A PostgreSQL error with the wording the app (and its tests) know from SQLite. */
export function toError(e: PgError): Error {
  let message = e.message;
  if (e.code === '23505') {
    const cols = /^Key \(([^)]*)\)=/.exec(e.detail ?? '')?.[1];
    message = `UNIQUE constraint failed: ${(cols ?? '').split(',').map((c) => `${e.table ?? '?'}.${c.trim()}`).join(', ')}`;
  } else if (e.code === '23514') {
    const name = (e.constraint ?? '').replace(new RegExp(`^${e.table ?? ''}_`), '').replace(/_check\d*$/, '');
    message = `CHECK constraint failed: ${name}`;
  } else if (e.code === '23503') message = 'FOREIGN KEY constraint failed';
  else if (e.code === '23502') message = `NOT NULL constraint failed: ${e.table ?? '?'}.${e.column ?? '?'}`;
  const err = new Error(message) as Error & { pgCode?: string; pgMessage?: string; code?: string };
  err.pgCode = e.code;
  err.pgMessage = e.message;
  if (e.code === 'SAX_LOCKED' || e.code === 'SAX_TIMEOUT') err.code = e.code;
  return err;
}
