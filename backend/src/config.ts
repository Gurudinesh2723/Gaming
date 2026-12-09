/**
 * Runtime configuration from environment variables, read once at boot (see `.env.example`).
 * Development defaults keep `npm run dev` working with zero config.
 *
 * Design rule: a bad or missing OPTIONAL setting must never take the site down. Invalid values fall back to a safe
 * default and are reported in `warnings` (logged at boot as `config.warning`). Examples:
 *  - ADMIN_EMAIL / ADMIN_PASSWORD invalid or too short → the bootstrap admin is skipped (site still starts).
 *  - PUBLIC_WEB_URL invalid → URLs are derived from the request host instead.
 *  - TOKEN_SECRET missing/weak in production → a random secret is generated for this process (sessions reset on
 *    restart) and a loud warning is logged. Always set a strong value in production.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LEGACY_DB_PATH } from './legacyBrand.js';

export interface ServerConfig {
  nodeEnv: string;
  production: boolean;
  port: number;
  host: string;
  dbPath: string;
  /** PostgreSQL connection URL (DATABASE_URL). When set the app uses PostgreSQL and dbPath only locates data files. */
  databaseUrl: string | undefined;
  tokenSecret: string | undefined;
  publicWebUrl: string | undefined;
  /** Serve the built SPA from `webDist` (single-service deploy). */
  serveWeb: boolean;
  webDist: string;
  seedDemo: boolean;
  sampleAgents: boolean;
  sampleAgentCount: number;
  trustProxy: boolean | number | string;
  logLevel: string;
  backupDir: string;
  backupKeep: number;
  backupEveryHours: number;
  /** Minutes after boot before the first backup check (broken backup cleanup and the daily copy). */
  backupBootDelayMinutes: number;
  shutdownGraceMs: number;
  demoReplayRetentionHours: number;
  replayRetentionDays: number;
  /** Optional bootstrap admin (created or password-reset at boot). */
  adminEmail: string | undefined;
  adminPassword: string | undefined;
  /** Non-fatal configuration problems (logged at boot). */
  warnings: string[];
}

export class ConfigError extends Error {}

const here = path.dirname(fileURLToPath(import.meta.url));
/** Backend root (`backend/`), whether running from `backend/src` (tsx) or compiled `backend/dist`. */
export const BACKEND_ROOT = path.resolve(here, '..');
/** Repo root, whether running from `backend/src` (tsx) or compiled `backend/dist`. */
export const REPO_ROOT = path.resolve(BACKEND_ROOT, '..');

if (!process.env.VITEST) {
  const envPath = path.resolve(BACKEND_ROOT, process.env.ENV_FILE || '.env');
  if (fs.existsSync(envPath)) {
    try {
      process.loadEnvFile(envPath);
    } catch {
      // Malformed or unreadable env files are surfaced by envBoot / check.
    }
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const warnings: string[] = [];
  const warn = (m: string) => warnings.push(m);

  function bool(v: string | undefined, dflt: boolean, name: string): boolean {
    if (v === undefined || v === '') return dflt;
    const s = v.trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(s)) return true;
    if (['0', 'false', 'no', 'off'].includes(s)) return false;
    warn(`${name} must be a boolean (1/0/true/false), got "${v}"; using default ${dflt}`);
    return dflt;
  }
  function int(v: string | undefined, dflt: number, name: string, min: number, max: number): number {
    if (v === undefined || v === '') return dflt;
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) {
      warn(`${name} must be an integer in [${min}, ${max}], got "${v}"; using default ${dflt}`);
      return dflt;
    }
    return n;
  }

  const nodeEnv = env.NODE_ENV || 'development';
  const production = nodeEnv === 'production';
  const port = int(env.PORT, 8787, 'PORT', 1, 65535);
  let dbPath = env.DB_PATH || (production ? '/var/data/proxplay.db' : path.resolve(BACKEND_ROOT, 'data/axion.db'));
  if (!env.DB_PATH && production && !fs.existsSync(dbPath) && fs.existsSync(LEGACY_DB_PATH)) {
    // Keep serving the database created before the rebrand rather than starting an empty one beside it.
    warn(`Using the existing database ${LEGACY_DB_PATH} (no ${dbPath} yet). Set DB_PATH to choose a file explicitly.`);
    dbPath = LEGACY_DB_PATH;
  }

  let tokenSecret = env.TOKEN_SECRET || undefined;
  if (production) {
    const weak = !tokenSecret || tokenSecret.length < 32 || /change-me|secret|password/i.test(tokenSecret) || new Set(tokenSecret).size < 10;
    if (weak) {
      warn('TOKEN_SECRET is missing or weak: generated a random secret for this process. Sign-ins will reset on every restart. Set TOKEN_SECRET to at least 32 random characters.');
      tokenSecret = crypto.randomBytes(48).toString('base64url');
    }
  }

  // Some hosts inject RENDER_EXTERNAL_URL; use it until a public URL is configured.
  let publicWebUrl: string | undefined = env.PUBLIC_WEB_URL?.trim() || env.RENDER_EXTERNAL_URL?.trim() || undefined;
  if (publicWebUrl) {
    try {
      const u = new URL(publicWebUrl);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('protocol');
      if (production && u.protocol !== 'https:' && !/^(localhost|127\.0\.0\.1)$/.test(u.hostname)) {
        warn(`PUBLIC_WEB_URL should use https:// in production (got "${publicWebUrl}"); using it anyway`);
      }
      publicWebUrl = u.origin;
    } catch {
      warn(`PUBLIC_WEB_URL is not a valid absolute URL ("${publicWebUrl}"); deriving URLs from the request host instead`);
      publicWebUrl = undefined;
    }
  }

  // Without a fixed public address, links in skill.md and the agent API follow the Host header of each request.
  if (production && !publicWebUrl) warn('PUBLIC_WEB_URL is not set: agent instructions and links use the address of each request. Set it to the public https address.');

  const tp = env.TRUST_PROXY;
  // Most hosts put exactly one proxy hop in front of the app.
  const trustProxy: ServerConfig['trustProxy'] =
    tp === undefined || tp === '' ? (production ? 1 : 'loopback') : /^\d+$/.test(tp) ? Number(tp) : /^(true|false)$/i.test(tp) ? tp.toLowerCase() === 'true' : tp;

  let logLevel = env.LOG_LEVEL || 'info';
  if (!['debug', 'info', 'warn', 'error', 'silent'].includes(logLevel)) {
    warn(`LOG_LEVEL must be one of debug|info|warn|error|silent, got "${logLevel}"; using info`);
    logLevel = 'info';
  }

  let adminEmail = env.ADMIN_EMAIL?.trim().toLowerCase() || undefined;
  let adminPassword = env.ADMIN_PASSWORD || undefined;
  const skipAdmin = (why: string) => {
    warn(`Bootstrap admin skipped: ${why}. The site runs normally; fix the setting and restart to create the admin.`);
    adminEmail = undefined;
    adminPassword = undefined;
  };
  if (!!adminEmail !== !!adminPassword) skipAdmin('set both ADMIN_EMAIL and ADMIN_PASSWORD (or neither)');
  else if (adminEmail && !/^[^@\s]+@[^@\s]+$/.test(adminEmail)) skipAdmin('ADMIN_EMAIL is not a valid email');
  else if (adminPassword && production && adminPassword.length < 12) skipAdmin('ADMIN_PASSWORD must be at least 12 characters in production');

  let databaseUrl = env.DATABASE_URL?.trim() || undefined;
  if (databaseUrl && !/^postgres(ql)?:\/\//i.test(databaseUrl)) {
    warn('DATABASE_URL must start with postgres:// or postgresql://; ignoring it and using the SQLite file');
    databaseUrl = undefined;
  }

  const dataDir = dbPath === ':memory:' ? path.resolve(BACKEND_ROOT, 'data') : path.dirname(path.resolve(dbPath));
  return {
    nodeEnv,
    production,
    port,
    databaseUrl,
    // Hosts need 0.0.0.0. Dev keeps Node's default (dual-stack ::) so Vite's proxy to `localhost` (often ::1) still works.
    host: env.HOST || (production ? '0.0.0.0' : ''),
    dbPath,
    tokenSecret,
    publicWebUrl,
    serveWeb: bool(env.SERVE_WEB, production, 'SERVE_WEB'),
    webDist: path.resolve(REPO_ROOT, env.WEB_DIST || 'frontend/dist'),
    seedDemo: bool(env.SEED_DEMO, true, 'SEED_DEMO'),
    sampleAgents: bool(env.SAMPLE_AGENTS, production, 'SAMPLE_AGENTS'),
    sampleAgentCount: int(env.SAMPLE_AGENT_COUNT, 3, 'SAMPLE_AGENT_COUNT', 1, 12),
    trustProxy,
    logLevel,
    backupDir: env.BACKUP_DIR || path.join(dataDir, 'backups'),
    backupKeep: int(env.BACKUP_KEEP, 3,'BACKUP_KEEP', 1, 365),
    backupEveryHours: int(env.BACKUP_EVERY_HOURS, production ? 24 : 0, 'BACKUP_EVERY_HOURS', 0, 24 * 30),
    backupBootDelayMinutes: int(env.BACKUP_BOOT_DELAY_MINUTES, 10, 'BACKUP_BOOT_DELAY_MINUTES', 0, 24 * 60),
    shutdownGraceMs: int(env.SHUTDOWN_GRACE_MS, 8000, 'SHUTDOWN_GRACE_MS', 0, 120_000),
    adminEmail,
    adminPassword,
    demoReplayRetentionHours: int(env.DEMO_REPLAY_RETENTION_HOURS, production ? 12 : 0, 'DEMO_REPLAY_RETENTION_HOURS', 0, 24 * 365),
    replayRetentionDays: int(env.REPLAY_RETENTION_DAYS, 0, 'REPLAY_RETENTION_DAYS', 0, 3650),
    warnings,
  };
}
