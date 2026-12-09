import crypto from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import type { DB } from './db.js';
import { HttpError } from './util.js';

export type Role = 'user' | 'admin';
export interface AuthUser {
  id: number;
  email: string;
  displayName: string;
  role: Role;
  city: string | null;
  avatar: string | null;
  credits: number;
  isDemo: boolean;
}

const TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 14; // 14 days

export function hashPassword(pw: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
export function verifyPassword(pw: string, stored: string): boolean {
  const [scheme, saltHex, hashHex] = stored.split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const got = crypto.scryptSync(pw, Buffer.from(saltHex, 'hex'), expected.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(expected, got);
}

export function rowToUser(r: any): AuthUser {
  return { id: r.id, email: r.email, displayName: r.display_name, role: r.role === 'admin' ? 'admin' : 'user', city: r.city ?? null, avatar: r.avatar ?? null, credits: r.credits ?? 0, isDemo: !!r.is_demo };
}

/**
 * Tokens: `<sessionId>.<expiresMs>.<hmac>` — HMAC-SHA256 over `sessionId.expires` with TOKEN_SECRET.
 * The signature is checked first (cheap, no DB), then the session row is checked so logout/revocation works.
 */
export class Auth {
  constructor(private db: DB, private secret: string) {}

  issue(userId: number): string {
    const sid = crypto.randomBytes(18).toString('base64url');
    const exp = Date.now() + TOKEN_TTL_MS;
    this.db.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)').run(sid, userId, exp);
    return `${sid}.${exp}.${this.sign(`${sid}.${exp}`)}`;
  }
  private sign(s: string) {
    return crypto.createHmac('sha256', this.secret).update(s).digest('base64url');
  }
  verify(token: string): AuthUser | null {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [sid, expS, sig] = parts;
    const expected = this.sign(`${sid}.${expS}`);
    if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
    const exp = Number(expS);
    if (!Number.isFinite(exp) || exp < Date.now()) return null;
    const row = this.db
      .prepare('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND s.revoked = 0 AND s.expires_at > ? AND u.banned_at IS NULL')
      .get(sid, Date.now());
    return row ? rowToUser(row) : null;
  }

  /** Attaches req.user when a valid bearer token is present (never rejects). */
  attach: RequestHandler = (req, _res, next) => {
    const hdr = req.headers.authorization;
    let token = hdr?.startsWith('Bearer ') ? hdr.slice(7).trim() : undefined;
    if (token && hasApiKeyPrefix(token)) return next(); // agent keys are handled by the /api/v1 middleware
    // EventSource can't set headers: allow ?token= for SSE GETs only.
    if (!token && req.method === 'GET' && typeof req.query.token === 'string') token = req.query.token;
    if (token) {
      const u = this.verify(token);
      if (u) (req as any).user = u;
    }
    next();
  };
}

export const userOf = (req: Request): AuthUser => {
  const u = (req as any).user as AuthUser | undefined;
  if (!u) throw new HttpError(401, 'Authentication required', 'UNAUTHORIZED');
  return u;
};
export const maybeUser = (req: Request): AuthUser | undefined => (req as any).user;

export const requireAuth: RequestHandler = (req, res, next) => {
  if (!(req as any).user) return res.status(401).json({ error: 'Authentication required', code: 'UNAUTHORIZED' });
  next();
};
export const requireRole =
  (...roles: Role[]): RequestHandler =>
  (req, res, next) => {
    const u = (req as any).user as AuthUser | undefined;
    if (!u) return res.status(401).json({ error: 'Authentication required', code: 'UNAUTHORIZED' });
    if (!roles.includes(u.role)) return res.status(403).json({ error: 'Insufficient role', code: 'FORBIDDEN' });
    next();
  };

/** Players only. Admins are controllers and monitors: they never queue, stake, claim credits or hold a balance. */
export const requirePlayer: RequestHandler = (req, res, next) => {
  const u = (req as any).user as AuthUser | undefined;
  if (!u) return res.status(401).json({ error: 'Authentication required', code: 'UNAUTHORIZED' });
  if (u.role === 'admin') return res.status(403).json({ error: 'Admin accounts manage the platform and do not play or hold credits.', code: 'ADMIN_NO_PLAY' });
  next();
};

// ------------------------------------------------------------------ agent API keys
/** `sax_sk_` + 32 random bytes in base62 (43 chars). Only the SHA-256 hex digest is stored. */
export const API_KEY_PREFIX = 'sax_sk_';
/** Keys issued before the ProxPlay rebrand (AXION era) — still accepted. */
export const LEGACY_API_KEY_PREFIX = 'axn_sk_';
export const hasApiKeyPrefix = (key: string) => key.startsWith(API_KEY_PREFIX) || key.startsWith(LEGACY_API_KEY_PREFIX);
const B62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

export function base62(buf: Buffer, minLen = 43): string {
  let n = BigInt('0x' + (buf.toString('hex') || '0'));
  let out = '';
  while (n > 0n) {
    out = B62[Number(n % 62n)] + out;
    n /= 62n;
  }
  return out.padStart(minLen, '0');
}
export function generateApiKey(): string {
  return API_KEY_PREFIX + base62(crypto.randomBytes(32));
}
export function hashApiKey(key: string): string {
  return crypto.createHash('sha256').update(key, 'utf8').digest('hex');
}
export const apiKeyDisplayPrefix = (key: string) => key.slice(0, API_KEY_PREFIX.length + 6);
export const isApiKeyShaped = (key: string) => /^(sax|axn)_sk_[0-9A-Za-z]{43}$/.test(key);

/** Claim codes: SAX-XXXX-XXXX from an unambiguous alphabet (no 0/O/1/I/L). */
const CLAIM_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export function generateClaimCode(): string {
  const b = crypto.randomBytes(8);
  const ch = [...b].map((x) => CLAIM_ALPHABET[x % CLAIM_ALPHABET.length]).join('');
  return `SAX-${ch.slice(0, 4)}-${ch.slice(4, 8)}`;
}
