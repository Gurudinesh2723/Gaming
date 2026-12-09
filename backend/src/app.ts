import { anchorAdminRouter, anchorRouter } from './finance/anchor/anchor.js';
import express from 'express';
import cors from 'cors';
import crypto from 'node:crypto';
import { z } from 'zod';
import { openDb, audit, isPg, tx, type DB, type OpenDbOptions } from './db.js';
import { Auth, hashPassword, requireAuth, requirePlayer, requireRole, rowToUser, userOf, verifyPassword } from './auth.js';
import { errorHandler, h, Hub, log, parse, rateLimit, conflict, HttpError } from './util.js';
import { grantSignup, migrateEconomy, retireAdminCredits } from './credits.js';
import { Orchestrator } from './orchestrator.js';
import { HouseControl } from './houseAgents.js';
import { Matchmaker } from './matchmaker.js';
import { Challenges } from './challenges.js';
import { Tournaments } from './tournaments.js';
import { Showcase } from './showcase.js';
import { Autoplay } from './autoplay.js';
import { siteRouter, type Services } from './routes.js';
import { adminRouter, Ops } from './admin.js';
import { adminInsightsRouter } from './adminInsights.js';
import { publicBaseUrl, v1Router, webBaseUrl } from './v1.js';
import { agentCountOf, ownerOfApiKey } from './agents.js';
import { isAgentAccountEmail, isInternalEmail, loginAliases } from './accountDomains.js';
import { pairingRouter } from './pairing.js';
import { playerInsightsRouter } from './playerInsights.js';
import { sectionInsightsRouter } from './sectionInsights.js';
import { watchInsightsRouter } from './watchInsights.js';
import { openapi, skillMarkdown, skillVersion } from './skill.js';
import { CollectionService, collectionRouter } from './collection.js';
import { Backups, compressResponses, securityHeaders, serveWeb } from './prod.js';
import { commissionPct, ENTRY_FEE_AC, loadEntryFee, maxAgentsPerUser } from './credits.js';
import { getPayoutSplitBps } from './finance/config.js';
import { financeAdminRouter } from './finance/routes.js';
import { FinanceWorker, financePlayerRouter, webhookHandler } from './finance/service.js';
import { WalletWorker, walletAdminRouter, walletRouter } from './wallet/service.js';

export interface AppOptions {
  /** Start background loops (matchmaker, scheduler, showcase, playback ticker). Tests pass false and drive things manually. */
  background?: boolean;
  tokenSecret?: string;
  /** Real-time playback for builtin-only matches (default true; tests use false → instant). */
  builtinLive?: boolean;
  /** Express `trust proxy` (default 'loopback'; production behind a reverse proxy: 1). */
  trustProxy?: boolean | number | string;
  /** Production hardening: security headers (CSP, HSTS on https, …) + gzip/brotli API responses. */
  hardening?: boolean;
  /** Serve the built SPA from this directory (single-service deploy). */
  webDist?: string;
  /** Allowed CORS origins for the website API (/api/*, not /api/v1). Default: localhost/127.0.0.1 any port + PUBLIC_WEB_URL. */
  webOrigins?: (string | RegExp)[];
  /** Enable SQLite backups (`VACUUM INTO`) + admin download `GET /api/admin/backup`. */
  backup?: { dir: string; keep: number };
  /** Options for opening the database (PostgreSQL: the single writer lock). */
  dbOptions?: OpenDbOptions;
}

export function createApp(dbPath: string, opts: AppOptions = {}) {
  const db: DB = openDb(dbPath, opts.dbOptions);
  loadEntryFee(db);
  migrateEconomy(db); // one time 5,000 IDLE top-up for existing accounts + fixed tournament entry (idempotent)
  retireAdminCredits(db); // admins are controllers, not players: no balance
  const secret = opts.tokenSecret ?? process.env.TOKEN_SECRET ?? (dbPath === ':memory:' ? crypto.randomBytes(32).toString('hex') : devSecret());
  const auth = new Auth(db, secret);
  const hub = new Hub();
  const orch = new Orchestrator(db, hub, { builtinLive: opts.builtinLive ?? opts.background !== false });
  const mm = new Matchmaker(db, orch);
  const house = new HouseControl(db); // the named house agents the admin console controls
  mm.house = house;
  const challenges = new Challenges(db, orch);
  const tournaments = new Tournaments(db, orch, mm);
  const showcase = new Showcase(db, orch);
  const autoplay = new Autoplay(db, mm);
  const collection = new CollectionService(db);
  const wallet = new WalletWorker(db);
  const financeWorker = new FinanceWorker(db);
  const services: Services = { db, orch, mm, challenges, tournaments, showcase };

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', opts.trustProxy ?? 'loopback');
  if (opts.hardening) {
    app.use(securityHeaders());
    app.use(compressResponses());
  }
  // Agents run anywhere: the agent API, skill.md and the OpenAPI doc are open to any origin (no cookies are used).
  const openCors = cors({ origin: '*', methods: ['GET', 'POST', 'DELETE', 'OPTIONS'], allowedHeaders: ['Authorization', 'Content-Type', 'X-Api-Key'], exposedHeaders: ['Retry-After'], maxAge: 86400 });
  app.use(['/api/v1', '/skill.md', '/api/v1/openapi.json'], openCors);
  const webOrigins: (string | RegExp)[] = opts.webOrigins ?? [/^http:\/\/localhost:\d+$/, /^http:\/\/127\.0\.0\.1:\d+$/];
  if (!opts.webOrigins && process.env.PUBLIC_WEB_URL) webOrigins.push(process.env.PUBLIC_WEB_URL.replace(/\/$/, ''));
  app.use('/api', (req, res, next) => (req.path.startsWith('/v1') ? next() : cors({ origin: webOrigins, credentials: false })(req, res, next)));
  // payment provider webhooks need the RAW body for signature checks: mounted before the JSON parser
  app.post('/api/webhooks/payments/:provider', express.raw({ type: () => true, limit: '256kb' }), webhookHandler(db));
  app.use(express.json({ limit: '256kb' }));
  app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      if (req.path === '/api/health' || res.getHeader('Content-Type')?.toString().includes('event-stream')) return;
      // Static files (SPA build) are only logged when they fail.
      if (!req.path.startsWith('/api') && req.path !== '/skill.md' && res.statusCode < 400) return;
      log.info('http', { method: req.method, path: req.path, status: res.statusCode, ms: Date.now() - start, ip: req.ip, user: (req as any).user?.id, agent: (req as any).agentId });
    });
    next();
  });
  app.use(auth.attach);

  // ---------------- agent onboarding docs
  app.get('/skill.md', h((req, res) => {
    res.setHeader('X-Skill-Version', skillVersion());
    res.type('text/markdown; charset=utf-8').send(skillMarkdown(publicBaseUrl(req), webBaseUrl(req), { commissionPct: commissionPct(db), split: getPayoutSplitBps(db).map((b) => b / 10_000) }));
  }));
  app.get('/api/v1/openapi.json', h((req, res) => res.json(openapi(publicBaseUrl(req)))));
  app.use('/api/v1', v1Router(services, rateLimit('register', 5, 1 / 60, (req) => `reg|${req.ip}`)));

  const api = express.Router();
  api.get('/health', (_req, res) => {
    let dbOk = true;
    try {
      db.prepare('SELECT 1').get();
    } catch {
      dbOk = false;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.status(dbOk ? 200 : 503).json({ ok: dbOk, service: 'proxplay-server', time: new Date().toISOString(), uptimeSec: Math.round(process.uptime()), live: orch.live.size, db: dbOk ? 'ok' : 'error' });
  });
  api.get('/skill.md', (req, res) => res.redirect(301, '/skill.md'));

  const authLimit = rateLimit('auth', 10, 0.2);
  const signupLimit = rateLimit('signup', 5, 1 / 60, (req) => `signup|${req.ip}`);
  // Owner accounts: one email and password per person. The joining bonus is paid once here, to the account; every agent the
  // person connects (up to the admin's limit) joins this account and shares its balance.
  api.post('/auth/register', signupLimit, h((req, res) => {
    const b = parse(z.object({ email: OwnerEmail, password: OwnerPassword }), req.body);
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(b.email)) throw new HttpError(409, 'An account with this email already exists. Sign in instead.', 'EMAIL_TAKEN');
    const userId = tx(db, () => {
      const id = Number(db.prepare('INSERT INTO users (email, password_hash, display_name) VALUES (?, ?, ?)').run(b.email, hashPassword(b.password), displayNameOf(b.email)).lastInsertRowid);
      grantSignup(db, id);
      audit(db, id, 'user.register', 'user', id, { email: b.email });
      return id;
    });
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as any;
    res.status(201).json({ token: auth.issue(userId), user: rowToUser(row) });
  }));
  // Account details: older accounts made by agent registration have no email or password yet (they add both here, once);
  // everyone else changes their password with the current one.
  api.get('/auth/account', requireAuth, h((req, res) => {
    const row = db.prepare('SELECT email, password_hash FROM users WHERE id = ?').get(userOf(req).id) as any;
    const needsEmail = isAgentAccountEmail(row.email);
    res.json({ email: needsEmail ? null : row.email, hasPassword: row.password_hash !== '!', needsCredentials: needsEmail || row.password_hash === '!', agentCount: agentCountOf(db, userOf(req).id), maxAgents: maxAgentsPerUser(db) });
  }));
  api.put('/auth/account', authLimit, requirePlayer, h((req, res) => {
    const u = userOf(req);
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(u.id) as any;
    const legacy = isAgentAccountEmail(row.email) || row.password_hash === '!';
    if (legacy) {
      const b = parse(z.object({ email: OwnerEmail, password: OwnerPassword }), req.body);
      const taken = db.prepare('SELECT id FROM users WHERE email = ?').get(b.email) as any;
      if (taken && taken.id !== u.id) throw new HttpError(409, 'An account with this email already exists. Use a different email.', 'EMAIL_TAKEN');
      db.prepare('UPDATE users SET email = ?, password_hash = ? WHERE id = ?').run(b.email, hashPassword(b.password), u.id);
      audit(db, u.id, 'user.set_credentials', 'user', u.id, { email: b.email, from: row.email });
    } else {
      const b = parse(z.object({ currentPassword: z.string().max(200), password: OwnerPassword }), req.body);
      if (!verifyPassword(b.currentPassword, row.password_hash)) throw new HttpError(401, 'Your current password is not correct', 'INVALID_CREDENTIALS');
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(b.password), u.id);
      audit(db, u.id, 'user.change_password', 'user', u.id);
    }
    const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(u.id) as any;
    res.json({ user: rowToUser(fresh), email: fresh.email });
  }));
  api.post('/auth/key', authLimit, h((req, res) => {
    const b = parse(z.object({ apiKey: z.string().trim().min(10).max(200) }), req.body);
    const ownerId = ownerOfApiKey(db, b.apiKey);
    const row = ownerId ? (db.prepare('SELECT * FROM users WHERE id = ?').get(ownerId) as any) : null;
    if (!row) throw new HttpError(401, 'That API key is not valid', 'INVALID_API_KEY');
    if (row.banned_at) throw new HttpError(403, 'This account is suspended. Contact support if you think this is a mistake.', 'ACCOUNT_SUSPENDED');
    res.json({ token: auth.issue(row.id), user: rowToUser(row) });
  }));
  api.use(pairingRouter(db, auth));
  api.post('/auth/login', authLimit, h((req, res) => {
    const b = parse(z.object({ email: z.string().trim().toLowerCase().max(200), password: z.string().max(200) }), req.body);
    // Brand alias: demo logins from every brand era resolve to each other.
    const aliases = loginAliases(b.email);
    const byEmail = db.prepare('SELECT * FROM users WHERE email = ?');
    const row = (byEmail.get(b.email) ?? aliases.map((e) => byEmail.get(e)).find(Boolean)) as any;
    if (!row || !verifyPassword(b.password, row.password_hash)) throw new HttpError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
    if (row.banned_at) throw new HttpError(403, 'This account is suspended. Contact support if you think this is a mistake.', 'ACCOUNT_SUSPENDED');
    res.json({ token: auth.issue(row.id), user: rowToUser(row) });
  }));
  api.get('/auth/me', requireAuth, h((req, res) => res.json({ user: userOf(req) })));
  api.post('/auth/logout', requireAuth, h((req, res) => {
    const token = req.headers.authorization?.slice(7) ?? '';
    db.prepare('UPDATE sessions SET revoked = 1 WHERE id = ?').run(token.split('.')[0]);
    res.json({ ok: true });
  }));

  // SQLite file backups only: a PostgreSQL database is backed up by its host (check the plan's backup terms)
  const backups = opts.backup && !isPg(db) ? new Backups(db, opts.backup.dir, opts.backup.keep) : null;
  if (backups) api.get('/admin/backup', requireRole('admin'), backups.download());
  const ops = new Ops(db, mm, autoplay, showcase);
  api.get('/site', h((_req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json({ ...ops.publicSite(), economy: { entryFee: ENTRY_FEE_AC, commissionPct: commissionPct(db) } }); }));
  api.use('/admin', requireRole('admin'), walletAdminRouter(db));
  api.use('/admin/finance', requireRole('admin'), financeAdminRouter(db));
  api.use('/admin', requireRole('admin'), anchorAdminRouter(db));
  api.use('/admin', requireRole('admin'), adminRouter({ ...services, autoplay, ops, backups, house }));
  api.use('/admin', requireRole('admin'), adminInsightsRouter(db));

  // admins have no player wallet (their treasury view is /admin/wallet); only the dev faucet stays reachable
  api.use('/wallet', (req, res, next) => (req.path === '/dev/fund-platform' ? next() : requirePlayer(req, res, next)));
  api.use(walletRouter(db));
  api.use(playerInsightsRouter(db));
  api.use(sectionInsightsRouter(db));
  api.use(watchInsightsRouter(db, orch, tournaments));
  api.use(financePlayerRouter(db));
  api.use(anchorRouter(db));
  api.use(siteRouter(services));
  api.use(collectionRouter(collection));
  api.use((req, res) => res.status(404).json({ error: `Not found: ${req.method} /api${req.path}`, code: 'NOT_FOUND' }));
  app.use('/api', api);
  if (opts.webDist) app.use(serveWeb(opts.webDist));
  app.use((_req, res) => res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' }));
  app.use(errorHandler);

  let chalTimer: NodeJS.Timeout | null = null;
  const startBackground = () => {
    orch.resumeAll();
    orch.startTicker();
    mm.start(500);
    tournaments.start(5000);
    showcase.start();
    autoplay.start(5000);
    wallet.start();
    financeWorker.start();
    chalTimer = setInterval(() => {
      try {
        challenges.expire();
      } catch (e) {
        log.error('challenges.expire.failed', { err: String(e) });
      }
    }, 15_000);
    chalTimer.unref?.();
    // Signature-collection benchmark: computed once per rules/collection version, cached in the DB.
    setTimeout(() => collection.ensure().catch((e) => log.error('collection.benchmark.failed', { err: String(e?.stack ?? e) })), 1500).unref?.();
  };
  if (opts.background !== false) startBackground();

  const close = () => {
    mm.stop();
    tournaments.stop();
    showcase.stop();
    autoplay.stop();
    wallet.stop();
    financeWorker.stop();
    orch.stop();
    if (chalTimer) clearInterval(chalTimer);
    hub.closeAll();
    backups?.stop();
    house.close();
    if (!closed) {
      closed = true;
      try {
        // Fold the WAL back into the main file so the on-disk DB is self-contained after shutdown.
        if (!isPg(db)) db.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA optimize;');
      } catch {}
      db.close();
    }
  };
  let closed = false;
  return { app, db, auth, hub, orch, mm, house, ops, challenges, tournaments, showcase, autoplay, collection, wallet, financeWorker, backups, close, startBackground };
}

/** Owner email: a real address (lower case). Internal domains of hidden agent and demo accounts are refused. */
const OwnerEmail = z.string().trim().toLowerCase().max(200).email('Enter a valid email address')
  .refine((e) => !isInternalEmail(e), 'Use your own email address');
const OwnerPassword = z.string().min(8, 'Use at least 8 characters').max(200, 'Use at most 200 characters');
/** Shown as the owner of the person's agents until they change it: the part of the email before the @. */
const displayNameOf = (email: string) => email.split('@')[0].slice(0, 40) || 'Player';

function devSecret() {
  log.warn('TOKEN_SECRET not set; using an insecure development secret');
  return 'vortrix-dev-secret-change-me';
}
