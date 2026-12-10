// Settings file (.env) first: ports, passwords and keys must be in place before any module reads them.
import { envFile } from './envBoot.js';
import http from 'node:http';
import path from 'node:path';
import { createApp } from './app.js';
import { BACKEND_ROOT, ConfigError, loadConfig, type ServerConfig } from './config.js';
import { hashPassword, verifyPassword } from './auth.js';
import { retireAdminCredits } from './credits.js';
import { diskFree, relieveDisk, ReplayRetention, SampleAgents } from './prod.js';
import { isEmpty, seed } from './seed.js';
import { log } from './util.js';

let cfg: ServerConfig;
try {
  cfg = loadConfig();
} catch (e) {
  if (!(e instanceof ConfigError)) throw e;
  log.error('config.invalid', { error: e.message });
  process.exit(1);
}
// Non-fatal configuration problems never stop the site; surface them loudly in the logs instead.
for (const w of cfg.warnings) log.warn('config.warning', { warning: w });
log.info('config.env_file', envFile ? { file: envFile.file, applied: envFile.applied } : { file: null });
// Normalised origin (no trailing slash) for skill.md / claim URLs; LOG_LEVEL default for util.log.
if (cfg.publicWebUrl) process.env.PUBLIC_WEB_URL = cfg.publicWebUrl;
process.env.LOG_LEVEL = cfg.logLevel;
if (!cfg.tokenSecret && !cfg.production) log.warn('TOKEN_SECRET not set; using an insecure development secret');

process.on('unhandledRejection', (err) => log.error('unhandledRejection', { err: String((err as Error)?.stack ?? err) }));

// Bind the port BEFORE opening the database, so a second instance (e.g. a stale watcher) exits without touching any DB.
const server = http.createServer();
server.keepAliveTimeout = 65_000; // longer than typical proxy idle timeouts
server.headersTimeout = 66_000;
server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') log.error('listen.failed', { port: cfg.port, error: `Port ${cfg.port} is already in use — is another ProxPlay server running? Set PORT to use a different port.` });
  else log.error('listen.failed', { port: cfg.port, error: err.message });
  process.exit(1);
});

const onListening = () => {
  // Free disk BEFORE the database is opened: with a full disk every SQLite write fails, including the ones at boot.
  const usePg = !!cfg.databaseUrl;
  if (cfg.dbPath !== ':memory:' && !usePg) {
    const dataDir = path.dirname(path.resolve(cfg.dbPath));
    const relief = relieveDisk(cfg.backupDir);
    log.info('disk.boot', { dataDir, freeMb: Math.round(diskFree(dataDir) / 1024 ** 2), backupsRemoved: relief.removed.length });
  }
  if (usePg) log.info('db.postgres', { host: safeHost(cfg.databaseUrl!) });
  const ctx = createApp(usePg ? cfg.databaseUrl! : cfg.dbPath, {
    // PostgreSQL: one writing server at a time. A new deploy waits (up to 10 minutes) for the old server to release the lock.
    dbOptions: usePg ? { pgLockKey: PG_WRITER_LOCK, pgLockWaitMs: 10 * 60_000 } : undefined,
    background: false,
    builtinLive: process.env.BUILTIN_LIVE !== '0',
    tokenSecret: cfg.tokenSecret ?? 'vortrix-dev-secret-change-me',
    trustProxy: cfg.trustProxy,
    hardening: cfg.production || cfg.serveWeb,
    webDist: cfg.serveWeb ? cfg.webDist : undefined,
    // Production: the website API is same-origin only (plus the public URL if it differs, e.g. a custom domain).
    webOrigins: cfg.production ? (cfg.publicWebUrl ? [cfg.publicWebUrl] : []) : undefined,
    backup: cfg.dbPath === ':memory:' || usePg ? undefined : { dir: cfg.backupDir, keep: cfg.backupKeep },
  });
  if (cfg.seedDemo && isEmpty(ctx.db)) {
    log.info('seed.start', { dbPath: cfg.dbPath });
    seed(ctx.db, { demoPasswords: !cfg.production, ...(cfg.dbPath === ':memory:' ? {} : { keysFile: path.join(path.dirname(cfg.dbPath), 'sample-agent-keys.json') }) });
  }
  if (cfg.adminEmail && cfg.adminPassword) {
    try {
      ensureAdmin(ctx.db, cfg.adminEmail, cfg.adminPassword);
    } catch (e) {
      // never take the whole site down over the admin bootstrap (e.g. a full disk); the next boot retries
      log.error('admin.ensure.failed', { err: String((e as Error)?.stack ?? e) });
    }
  }
  ctx.startBackground();
  ctx.backups?.start(cfg.backupEveryHours, cfg.backupBootDelayMinutes * 60_000);
  const retention = new ReplayRetention(ctx.db, { demoHours: cfg.demoReplayRetentionHours, allDays: cfg.replayRetentionDays });
  retention.start();
  server.on('request', ctx.app);

  const sampleAgents = cfg.sampleAgents
    ? new SampleAgents({
        script: path.join(BACKEND_ROOT, 'scripts/run-sample-agents.mjs'),
        base: `http://127.0.0.1:${cfg.port}`,
        keysDir: cfg.dbPath === ':memory:' ? path.join(BACKEND_ROOT, 'data') : path.dirname(path.resolve(cfg.dbPath)),
        count: cfg.sampleAgentCount,
      })
    : null;
  if (sampleAgents) setTimeout(() => sampleAgents.start(), 3000).unref();

  log.info('listening', { port: cfg.port, host: cfg.host || '::', env: cfg.nodeEnv, dbPath: cfg.dbPath, web: cfg.serveWeb ? cfg.webDist : null, sampleAgents: cfg.sampleAgents, publicWebUrl: cfg.publicWebUrl ?? null });

  // Graceful shutdown (a deploy sends SIGTERM): stop accepting, stop schedulers, end SSE streams, let
  // in-flight requests finish (bounded), then checkpoint + close SQLite. Live matches are persisted per window and
  // resumed by `orch.resumeAll()` on the next boot.
  let shuttingDown = false;
  const shutdown = async (sig: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info('shutdown.start', { sig, liveMatches: ctx.orch.live.size, sse: ctx.hub.count() });
    setTimeout(() => {
      log.error('shutdown.forced');
      process.exit(1);
    }, cfg.shutdownGraceMs + 5000).unref();
    const closed = new Promise<void>((resolve) => server.close(() => resolve()));
    server.closeIdleConnections();
    ctx.mm.stop();
    ctx.tournaments.stop();
    ctx.showcase.stop();
    ctx.autoplay.stop();
    retention.stop();
    ctx.hub.closeAll();
    await sampleAgents?.stop();
    const grace = new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), cfg.shutdownGraceMs).unref());
    if ((await Promise.race([closed, grace])) === 'timeout') {
      log.warn('shutdown.closing_connections', { afterMs: cfg.shutdownGraceMs });
      server.closeAllConnections();
    }
    try {
      ctx.close();
    } catch (e) {
      log.error('shutdown.close_failed', { err: String(e) });
    }
    log.info('shutdown.done', { sig });
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
};

// PostgreSQL: one writing server at a time. On a zero downtime deploy (Render, Fly...) the old server keeps the writer lock
// until the platform sees the new one healthy, and the new one cannot open the database until the old one lets go. So,
// before opening the database, wait for the lock WITHOUT blocking the event loop, answering /api/health meanwhile: the
// platform then stops the old server, the lock frees, and this one takes over. Every other request gets 503 for those seconds.
const booting = (req: http.IncomingMessage, res: http.ServerResponse) => {
  const health = (req.url ?? '').split('?')[0] === '/api/health';
  res.writeHead(health ? 200 : 503, { 'content-type': 'application/json', 'cache-control': 'no-store', ...(health ? {} : { 'retry-after': '5' }) });
  res.end(JSON.stringify(health ? { ok: true, service: 'proxplay-server', starting: true } : { error: 'The server is starting, try again in a few seconds', code: 'STARTING' }));
};

async function waitForPgWriterLock(url: string, maxMs: number) {
  // @ts-expect-error pg ships no type declarations in this project (src/pg/bridge.ts uses it the same way)
  const { default: pg } = await import('pg');
  const until = Date.now() + maxMs;
  let logged = false;
  for (;;) {
    const c = new pg.Client({ connectionString: url, application_name: 'proxplay-boot' });
    try {
      await c.connect();
      const r = await c.query('SELECT pg_try_advisory_lock($1) AS ok', [PG_WRITER_LOCK]);
      if (r.rows[0]?.ok) {
        await c.query('SELECT pg_advisory_unlock($1)', [PG_WRITER_LOCK]);
        return;
      }
      if (!logged) log.info('db.waiting_for_writer_lock', { note: 'another server holds the database; answering health checks until it stops' });
      logged = true;
    } catch (e) {
      log.warn('db.lock_probe_failed', { err: String((e as Error)?.message ?? e) });
    } finally {
      await c.end().catch(() => {});
    }
    if (Date.now() >= until) return; // openDb then waits (and fails) with its own clear error
    await new Promise((r) => setTimeout(r, 2000));
  }
}

const start = () => {
  if (!cfg.databaseUrl) return onListening();
  server.on('request', booting);
  waitForPgWriterLock(cfg.databaseUrl, 15 * 60_000)
    .catch((e) => log.warn('db.lock_probe_failed', { err: String(e) }))
    .then(() => {
      server.removeListener('request', booting);
      onListening();
    });
};

if (cfg.host) server.listen(cfg.port, cfg.host, start);
else server.listen(cfg.port, start);

/** Advisory lock id held by the one server allowed to write to the PostgreSQL database. */
const PG_WRITER_LOCK = 5_381_257;

/** Host and database name of a connection URL, never the user or password (for the logs). */
function safeHost(url: string) {
  try {
    const u = new URL(url);
    return `${u.hostname}${u.port ? `:${u.port}` : ''}${u.pathname}`;
  } catch {
    return 'unparsable DATABASE_URL';
  }
}

/** Bootstrap admin from ADMIN_EMAIL / ADMIN_PASSWORD: create it, or reset its password + role on every boot. */
function ensureAdmin(db: ReturnType<typeof createApp>['db'], email: string, password: string) {
  const row = db.prepare('SELECT id, role, password_hash FROM users WHERE email = ?').get(email) as { id: number; role: string; password_hash: string } | undefined;
  if (row) {
    // unchanged password and role: no write at all (boot must not depend on free disk)
    if (row.role === 'admin' && row.password_hash && verifyPassword(password, row.password_hash)) {
      retireAdminCredits(db, row.id);
      return;
    }
    db.prepare("UPDATE users SET password_hash = ?, role = 'admin' WHERE id = ?").run(hashPassword(password), row.id);
    log.info('admin.updated', { id: row.id });
    retireAdminCredits(db, row.id);
  } else {
    const id = Number(db.prepare("INSERT INTO users (email, password_hash, display_name, role) VALUES (?, ?, 'Arena Admin', 'admin')").run(email, hashPassword(password)).lastInsertRowid);
    log.info('admin.created', { id });
  }
}
