import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { ZodError, type ZodTypeAny, type z } from 'zod';

/** Structured JSON logger (one line per event). Silent when LOG_LEVEL=silent (tests). */
export const log = {
  info: (msg: string, data: Record<string, unknown> = {}) => emit('info', msg, data),
  warn: (msg: string, data: Record<string, unknown> = {}) => emit('warn', msg, data),
  error: (msg: string, data: Record<string, unknown> = {}) => emit('error', msg, data),
};
const LEVELS: Record<string, number> = { debug: 10, info: 20, warn: 30, error: 40, silent: 99 };
function emit(level: string, msg: string, data: Record<string, unknown>) {
  if ((LEVELS[level] ?? 20) < (LEVELS[process.env.LOG_LEVEL ?? 'info'] ?? 20)) return;
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg, ...data });
  if (level === 'error') console.error(line);
  else console.log(line);
}

const DEFAULT_CODES: Record<number, string> = {
  400: 'BAD_REQUEST', 401: 'UNAUTHORIZED', 402: 'INSUFFICIENT_CREDITS', 403: 'FORBIDDEN', 404: 'NOT_FOUND', 409: 'CONFLICT', 410: 'GONE', 429: 'RATE_LIMITED', 500: 'INTERNAL',
};

/** Every API error is `{ error, code }` (code is a stable machine-readable UPPER_SNAKE string). */
export class HttpError extends Error {
  code: string;
  constructor(public status: number, message: string, code?: string, public extra?: Record<string, unknown>) {
    super(message);
    this.code = code ?? DEFAULT_CODES[status] ?? 'ERROR';
  }
}
export const bad = (msg: string, code = 'BAD_REQUEST') => new HttpError(400, msg, code);
export const notFound = (what = 'Not found', code = 'NOT_FOUND') => new HttpError(404, what, code);
export const forbidden = (msg = 'Forbidden', code = 'FORBIDDEN') => new HttpError(403, msg, code);
export const conflict = (msg: string, code = 'CONFLICT') => new HttpError(409, msg, code);

/** Wrap a handler so thrown errors (sync or async) reach the error middleware. */
export const h =
  (fn: (req: Request, res: Response, next: NextFunction) => unknown): RequestHandler =>
  (req, res, next) => {
    try {
      const r = fn(req, res, next);
      if (r && typeof (r as Promise<unknown>).catch === 'function') (r as Promise<unknown>).catch(next);
    } catch (e) {
      next(e);
    }
  };

export function parse<S extends ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  const r = schema.safeParse(data);
  if (!r.success) {
    const first = r.error.issues[0];
    throw bad(`${first.path.join('.') || 'body'}: ${first.message}`, 'VALIDATION_ERROR');
  }
  return r.data;
}

export function errorHandler(err: any, req: Request, res: Response, _next: NextFunction) {
  if (res.headersSent) return;
  if (err instanceof HttpError) {
    if (err.status === 429 && err.extra?.retryAfter) res.setHeader('Retry-After', String(err.extra.retryAfter));
    return res.status(err.status).json({ error: err.message, code: err.code, ...(err.extra ?? {}) });
  }
  if (err instanceof ZodError) return res.status(400).json({ error: err.issues[0]?.message ?? 'Invalid input', code: 'VALIDATION_ERROR' });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body', code: 'INVALID_JSON' });
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Body too large', code: 'BODY_TOO_LARGE' });
  if (typeof err?.message === 'string' && /UNIQUE constraint failed/.test(err.message)) return res.status(409).json({ error: 'Already exists', code: 'ALREADY_EXISTS' });
  if (typeof err?.message === 'string' && /CHECK constraint failed: credits/.test(err.message)) return res.status(402).json({ error: 'Not enough IDLE Tokens', code: 'INSUFFICIENT_CREDITS' });
  log.error('unhandled', { path: req.path, method: req.method, err: String(err?.stack ?? err) });
  res.status(500).json({ error: 'Internal server error', code: 'INTERNAL' });
}

/** In-memory token bucket. Returns null when allowed, or the seconds to wait. */
export class TokenBuckets {
  private buckets = new Map<string, { tokens: number; at: number }>();
  constructor(public capacity: number, public refillPerSec: number) {}
  take(key: string, now = Date.now()): number | null {
    const b = this.buckets.get(key) ?? { tokens: this.capacity, at: now };
    b.tokens = Math.min(this.capacity, b.tokens + ((now - b.at) / 1000) * this.refillPerSec);
    b.at = now;
    this.buckets.set(key, b);
    if (this.buckets.size > 20000) this.buckets.clear();
    if (b.tokens < 1) return Math.max(1, Math.ceil((1 - b.tokens) / this.refillPerSec));
    b.tokens -= 1;
    return null;
  }
}

/** Express rate limit keyed by ip+user (or a custom key). */
export function rateLimit(name: string, capacity: number, refillPerSec: number, keyOf?: (req: Request) => string): RequestHandler {
  const tb = new TokenBuckets(capacity, refillPerSec);
  return (req, res, next) => {
    if (process.env.DISABLE_RATE_LIMIT === '1') return next();
    const key = keyOf ? keyOf(req) : `${req.ip}|${(req as any).user?.id ?? ''}`;
    const wait = tb.take(key);
    if (wait != null) {
      res.setHeader('Retry-After', String(wait));
      return res.status(429).json({ error: `Too many requests (${name}), slow down`, code: 'RATE_LIMITED', retryAfter: wait });
    }
    next();
  };
}

export const intParam = (v: string | string[] | undefined, name = 'id') => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw bad(`Invalid ${name}`);
  return n;
};

export const nowIso = () => new Date().toISOString();

/** Server-side seed for matches (sim must never use Math.random; the server picks a uint32 seed). */
export const randomSeed = () => (Math.random() * 0xffffffff) >>> 0;

/** SSE helper. */
export function sseInit(res: Response) {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  res.write(': connected\n\n');
}
export function sseSend(res: Response, event: string, data: unknown) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

/** Pub/sub hub for SSE channels. */
export class Hub {
  private subs = new Map<string, Set<Response>>();
  subscribe(channel: string, res: Response) {
    let s = this.subs.get(channel);
    if (!s) this.subs.set(channel, (s = new Set()));
    s.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 20000);
    res.on('close', () => {
      clearInterval(ping);
      s!.delete(res);
      if (s!.size === 0) this.subs.delete(channel);
    });
  }
  publish(channel: string, event: string, data: unknown) {
    const s = this.subs.get(channel);
    if (!s) return;
    for (const r of s) sseSend(r, event, data);
  }
  count(channel?: string) {
    if (channel) return this.subs.get(channel)?.size ?? 0;
    let n = 0;
    for (const s of this.subs.values()) n += s.size;
    return n;
  }
  closeAll() {
    for (const s of this.subs.values()) for (const r of s) r.end();
    this.subs.clear();
  }
}
