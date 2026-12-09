/**
 * Production-only HTTP pieces for the single-service deploy: security headers, response compression,
 * the built SPA (static + history fallback), SQLite backups, and the in-process supervisor for the sample agents.
 * Everything here is opt-in from `createApp`/`index.ts`; tests and the dev stack never load it implicitly.
 */
import express, { type Request, type RequestHandler, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { Worker } from 'node:worker_threads';
import { spawn, type ChildProcess } from 'node:child_process';
import type { DB } from './db.js';
import { LEGACY_BACKUP_PREFIX } from './legacyBrand.js';
import { HttpError, log } from './util.js';

// ------------------------------------------------------------------------------------------------ security headers

/** CSP for the SPA: own origin + Google Fonts; three.js needs blob: workers/images, data: buffers and wasm (draco/meshopt). */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' blob:",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "connect-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export function securityHeaders(): RequestHandler {
  return (req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY + (req.secure ? '; upgrade-insecure-requests' : ''));
    // req.secure honours X-Forwarded-Proto via `trust proxy` (the reverse proxy terminates TLS).
    if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  };
}

// ------------------------------------------------------------------------------------------------ compression

const COMPRESSIBLE = /^(text\/|application\/(json|javascript|xml|wasm|manifest\+json|x-ndjson)|image\/svg\+xml|model\/gltf\+json)/;

function pickEncoding(req: Request): 'br' | 'gzip' | null {
  const ae = String(req.headers['accept-encoding'] ?? '');
  if (/\bbr\b/.test(ae)) return 'br';
  if (/\bgzip\b/.test(ae)) return 'gzip';
  return null;
}

/**
 * Dynamic gzip/brotli for API responses sent with `res.send/res.json` (≥ 1 KB, compressible type). SSE streams use
 * `res.write` and are never buffered or compressed. Static files are pre-compressed at build time (see serveWeb).
 */
export function compressResponses(minBytes = 1024): RequestHandler {
  return (req, res, next) => {
    const enc = pickEncoding(req);
    if (!enc || req.method === 'HEAD') return next();
    const send = res.send.bind(res);
    res.send = (body?: any) => {
      try {
        if (res.getHeader('Content-Encoding') || res.statusCode === 204 || res.statusCode === 304) return send(body);
        if (body === undefined || body === null || typeof body === 'boolean' || typeof body === 'number') return send(body);
        // res.json → res.send(string) with Content-Type already set; plain objects go through res.json again.
        if (typeof body === 'object' && !Buffer.isBuffer(body)) return send(body);
        const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
        if (!res.getHeader('Content-Type') && typeof body === 'string') res.type('html');
        const type = String(res.getHeader('Content-Type') ?? '');
        res.vary('Accept-Encoding');
        if (buf.length < minBytes || !COMPRESSIBLE.test(type)) return send(body);
        const out =
          enc === 'br'
            ? zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } })
            : zlib.gzipSync(buf, { level: 6 });
        res.setHeader('Content-Encoding', enc);
        res.removeHeader('Content-Length');
        res.removeHeader('ETag');
        return send(out);
      } catch (e) {
        log.warn('compress.failed', { err: String(e) });
        return send(body);
      }
    };
    next();
  };
}

// ------------------------------------------------------------------------------------------------ SPA

export const PRECOMPRESS_EXT = /\.(js|mjs|css|html|svg|json|wasm|txt|xml|map|gltf|ico)$/i;

/**
 * Serve the Vite build: hashed `/assets/*` immutable for a year, `index.html` always revalidated, other public files
 * (models, textures, brand) cached for an hour. Uses `<file>.br` / `<file>.gz` siblings written by the build
 * (`scripts/build-prod.mjs`). Unknown non-API GET routes fall back to index.html (client-side routing).
 */
export function serveWeb(dist: string): RequestHandler {
  const root = path.resolve(dist);
  const indexFile = path.join(root, 'index.html');
  if (!fs.existsSync(indexFile)) throw new Error(`SERVE_WEB is on but ${indexFile} does not exist. Run \`npm run build:prod\` (or set WEB_DIST).`);
  const exists = new Map<string, boolean>();
  const has = (abs: string) => {
    let v = exists.get(abs);
    if (v === undefined) {
      v = fs.existsSync(abs) && fs.statSync(abs).isFile();
      if (exists.size > 5000) exists.clear();
      exists.set(abs, v);
    }
    return v;
  };
  const setCache = (res: Response, file: string) => {
    const rel = path.relative(root, file).replace(/\\/g, '/');
    if (rel === 'index.html') res.setHeader('Cache-Control', 'no-cache');
    else if (rel.startsWith('assets/')) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    else res.setHeader('Cache-Control', 'public, max-age=3600');
  };
  const statics = express.static(root, {
    index: false,
    redirect: false,
    fallthrough: true,
    etag: true,
    lastModified: true,
    setHeaders: (res, file) => setCache(res, file.replace(/\.(br|gz)$/, '')),
  });

  /** Rewrite to a pre-compressed sibling when the client accepts it. */
  const serveFile = (req: Request, res: Response, next: () => void, urlPath: string) => {
    const abs = path.join(root, urlPath);
    if (!abs.startsWith(root + path.sep) && abs !== root) return next();
    if (!has(abs)) return next();
    const enc = pickEncoding(req);
    res.vary('Accept-Encoding');
    if (enc && PRECOMPRESS_EXT.test(abs)) {
      const ext = enc === 'br' ? '.br' : '.gz';
      if (has(abs + ext)) {
        res.type(path.extname(abs));
        res.setHeader('Content-Encoding', enc);
        req.url = encodeURI(urlPath + ext);
        return statics(req, res, next);
      }
    }
    req.url = encodeURI(urlPath);
    return statics(req, res, next);
  };

  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (req.path.startsWith('/api/') || req.path === '/api' || req.path === '/skill.md') return next();
    let p: string;
    try {
      p = decodeURIComponent(req.path);
    } catch {
      return next();
    }
    if (p.includes('\0')) return next();
    // Hidden files (.env, .git) and path tricks are never part of the site: a plain 404, not the app shell.
    if (/(^|[\\/])\.(?!well-known[\\/])/.test(p) || p.includes('..') || p.includes('\\')) return next();
    if (p !== '/' && p !== '/index.html' && has(path.join(root, p))) return serveFile(req, res, next, p);
    // History fallback: extension-less paths (or anything asking for HTML) get the app shell; missing assets 404.
    const wantsHtml = !path.extname(p) || String(req.headers.accept ?? '').includes('text/html');
    if (!wantsHtml) return next();
    return serveFile(req, res, next, '/index.html');
  };
}

// ------------------------------------------------------------------------------------------------ backups

/** New backups are named `<prefix><YYYYMMDD-HHMMSS>.db`; backups written under the legacy prefix are still recognised. */
const BACKUP_PREFIX = 'proxplay-';
const BACKUP_RE = new RegExp(String.raw`^(${BACKUP_PREFIX}|${LEGACY_BACKUP_PREFIX})\d{8}-\d{6}\.db$`);
const BACKUP_SIDECAR_RE = new RegExp(String.raw`^(${BACKUP_PREFIX}|${LEGACY_BACKUP_PREFIX}).*\.db-(journal|wal|shm)$`);
/** Oldest first by the timestamp in the name, so legacy and new prefixes interleave correctly. */
const stampOf = (name: string) => name.slice(-18); // YYYYMMDD-HHMMSS.db
const byStamp = (a: string, b: string) => stampOf(a).localeCompare(stampOf(b));
/** Always leave this much room for the live database and its WAL. */
const MIN_FREE_BYTES = 1024 ** 3;
/** Below this, old backups are removed to protect the live database. */
const LOW_DISK_BYTES = 2 * 1024 ** 3;
const mb = (n: number) => Math.round(n / 1024 ** 2);

/** Free bytes on the filesystem holding `dir` (Infinity when it cannot be measured). */
export function diskFree(dir: string): number {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const s = fs.statfsSync(dir);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return Infinity;
  }
}

/** Below this, even the newest backup goes: a live site matters more than yesterday's snapshot. */
const CRITICAL_DISK_BYTES = 512 * 1024 ** 2;

/**
 * Frees disk without touching the database, so it can run before the DB is opened at boot. Removes stale download
 * snapshots; when free space is low, removes old backups down to the newest one; when critical, removes that too.
 */
export function relieveDisk(backupDir: string, opts: { keepPartial?: boolean } = {}): { freeMb: number; removed: string[] } {
  const removed: string[] = [];
  const rm = (f: string, reason: string) => {
    try {
      const size = fs.statSync(path.join(backupDir, f)).size;
      fs.rmSync(path.join(backupDir, f), { force: true });
      fs.rmSync(path.join(backupDir, `${f}.ok`), { force: true });
      removed.push(f);
      log.warn('backup.pruned', { file: f, reason, mb: mb(size) });
    } catch (e) {
      log.warn('backup.prune.failed', { file: f, err: String(e) });
    }
  };
  let files: string[] = [];
  try {
    files = fs.readdirSync(backupDir);
  } catch {}
  // leftovers of a backup that never finished: old style download copies and journals, and `.partial` files (unless one is being written right now)
  // a finished download copy younger than 30 minutes may still be streaming to an admin: leave it
  const young = (f: string) => { try { return Date.now() - fs.statSync(path.join(backupDir, f)).mtimeMs < 30 * 60_000; } catch { return false; } };
  for (const f of files) if ((/^download-\d+-\d+\.db$/.test(f) && !young(f)) || /^download-\d+-\d+\.db-journal$/.test(f) || BACKUP_SIDECAR_RE.test(f) || (!opts.keepPartial && /\.partial(-journal)?$/.test(f))) rm(f, 'stale');
  for (const f of files) if (f.endsWith('.ok') && !files.includes(f.slice(0, -3))) rm(f, 'orphan_marker');
  const backups = files.filter((f) => BACKUP_RE.test(f)).sort(byStamp);
  while (backups.length > 1 && diskFree(backupDir) < LOW_DISK_BYTES) rm(backups.shift()!, 'low_disk');
  if (backups.length && diskFree(backupDir) < CRITICAL_DISK_BYTES) rm(backups.shift()!, 'critical_disk');
  return { freeMb: mb(diskFree(backupDir)), removed };
}

/**
 * Runs one job on a separate thread, so the website keeps answering while a multi GB database is copied or checked.
 * (A synchronous VACUUM INTO on the main thread froze the whole site for minutes; the host's health check then killed it.)
 * The worker is plain JavaScript passed as a string, so it needs no extra file in the single file production bundle.
 */
function backupWorker(job: { kind: 'vacuum'; src: string; dest: string } | { kind: 'check'; file: string }): Promise<void> {
  const code = `
    const { workerData: j, parentPort } = require('node:worker_threads');
    const { DatabaseSync } = require('node:sqlite');
    let src = null, chk = null, result;
    try {
      let target = j.file;
      if (j.kind === 'vacuum') {
        src = new DatabaseSync(j.src, { readOnly: true });
        src.exec('PRAGMA busy_timeout = 60000');
        src.prepare('VACUUM INTO ?').run(j.dest);
        src.close(); src = null;
        target = j.dest;
      }
      chk = new DatabaseSync(target, { readOnly: true });
      const r = chk.prepare('PRAGMA quick_check(1)').get();
      chk.close(); chk = null;
      const v = String(Object.values(r)[0]);
      if (v !== 'ok') throw new Error('integrity check failed: ' + v);
      result = { ok: true };
    } catch (e) {
      result = { ok: false, message: String((e && e.message) || e) };
    } finally {
      // every handle is closed BEFORE the answer is sent: the caller may delete the file the moment it hears back (Windows refuses to delete an open file)
      try { if (src) src.close(); } catch (e) {}
      try { if (chk) chk.close(); } catch (e) {}
    }
    parentPort.postMessage(result);
  `;
  return new Promise((resolve, reject) => {
    const w = new Worker(code, { eval: true, workerData: job });
    let settled = false;
    const end = (fn: () => void) => { if (!settled) { settled = true; fn(); } };
    w.once('message', (m: { ok: boolean; message?: string }) => end(() => (m.ok ? resolve() : reject(new Error(m.message)))));
    w.once('error', (e) => end(() => reject(e)));
    w.once('exit', (c) => end(() => reject(new Error(`the backup worker stopped (exit code ${c})`))));
  });
}

export class Backups {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  constructor(private db: DB, public dir: string, public keep = 7) {}

  /** True while a backup (scheduled or downloaded) is being made. Only one runs at a time. */
  isRunning() {
    return this.running;
  }

  /** Path of the live database file ('' for an in memory database). */
  private dbFile(): string {
    const rows = this.db.prepare('PRAGMA database_list').all() as { name: string; file: string }[];
    return rows.find((r) => r.name === 'main')?.file ?? '';
  }

  /**
   * Consistent online snapshot via `VACUUM INTO`, written on a worker thread to `<name>.partial`, integrity checked,
   * and only then renamed to its final name: a half written file can never look like a backup.
   */
  async snapshotAsync(file?: string): Promise<string> {
    if (this.running) throw new HttpError(409, 'A backup is already being made. Wait for it to finish (a few minutes for a large database) and try again.', 'BACKUP_BUSY');
    this.running = true;
    try {
      return await this.makeSnapshot(file);
    } finally {
      this.running = false;
    }
  }

  private async makeSnapshot(file?: string): Promise<string> {
    fs.mkdirSync(this.dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    const out = file ?? path.join(this.dir, `${BACKUP_PREFIX}${stamp}.db`);
    const partial = `${out}.partial`;
    const clean = () => { for (const p of [out, partial, `${partial}-journal`]) fs.rmSync(p, { force: true }); };
    clean();
    fs.rmSync(`${out}.ok`, { force: true });
    // A snapshot is about the size of the live data. Never write one that would fill the disk: free the oldest
    // backups first, and skip the snapshot if there is still not enough room (a full disk takes the whole site down).
    const need = Math.ceil(this.liveBytes() * 1.2) + MIN_FREE_BYTES;
    while (diskFree(this.dir) < need && this.list().length > 1) this.dropOldest('low_disk');
    if (diskFree(this.dir) < need) {
      // A typed error with the numbers, so the admin screen can say exactly what is missing (a plain Error becomes a bare 500).
      throw new HttpError(
        507,
        `Not enough free disk to take a backup: it needs about ${mb(need)} MB free and the server has ${mb(diskFree(this.dir))} MB. Free some disk space or enlarge the server disk, then try again.`,
        'BACKUP_NO_DISK',
        { neededMb: mb(need), freeMb: mb(diskFree(this.dir)), dataMb: mb(this.liveBytes()) },
      );
    }
    const t0 = Date.now();
    try {
      const src = this.dbFile();
      if (src) await backupWorker({ kind: 'vacuum', src, dest: partial });
      else this.db.prepare('VACUUM INTO ?').run(partial); // in memory database (tests, dev): there is no file for another thread to open
      fs.renameSync(partial, out); // atomic: the final name only ever points at a complete, checked copy
      if (BACKUP_RE.test(path.basename(out))) fs.writeFileSync(`${out}.ok`, String(fs.statSync(out).size));
    } catch (e) {
      clean(); // never leave a half written snapshot behind
      const msg = String((e as Error)?.message ?? e);
      log.error('backup.snapshot_failed', { err: String((e as Error)?.stack ?? e) });
      if (/full|no space|ENOSPC/i.test(msg)) {
        throw new HttpError(507, `The disk filled up while the backup was being written (${msg}). Free some disk space or enlarge the server disk, then try again.`, 'BACKUP_NO_DISK', { freeMb: mb(diskFree(this.dir)) });
      }
      throw new HttpError(500, `The backup could not be written: ${msg}`, 'BACKUP_FAILED');
    }
    log.info('backup.done', { file: out, bytes: fs.statSync(out).size, ms: Date.now() - t0 });
    return out;
  }

  /** Bytes of live data in the database (pages in use, not the free list). */
  liveBytes(): number {
    const g = (p: string) => Number((this.db.prepare(`PRAGMA ${p}`).get() as any)?.[p] ?? 0);
    return (g('page_count') - g('freelist_count')) * g('page_size');
  }

  /** Removes a backup and its marker and journals. Returns false (and logs) if the file could not be removed, for example because it is locked. */
  private rmBackup(f: string): boolean {
    let ok = true;
    for (const p of [f, `${f}.ok`, `${f}-journal`, `${f}-wal`, `${f}-shm`]) {
      try {
        fs.rmSync(path.join(this.dir, p), { force: true });
      } catch (e) {
        ok = false;
        log.warn('backup.remove_failed', { file: p, err: String((e as Error)?.message ?? e) });
      }
    }
    return ok;
  }

  private dropOldest(reason: string) {
    const f = this.list()[0];
    if (!f) return;
    this.rmBackup(f);
    log.warn('backup.pruned', { file: f, reason });
  }

  /** Low disk: see `relieveDisk`. Called at boot and hourly. A backup that is being written is never touched. */
  relieveDisk() {
    relieveDisk(this.dir, { keepPartial: this.running });
  }

  list(): string[] {
    try {
      return fs.readdirSync(this.dir).filter((f) => BACKUP_RE.test(f)).sort(byStamp);
    } catch {
      return [];
    }
  }

  prune() {
    const files = this.list();
    for (const f of files.slice(0, Math.max(0, files.length - this.keep))) {
      try {
        this.rmBackup(f);
        log.info('backup.pruned', { file: f });
      } catch (e) {
        log.warn('backup.prune.failed', { file: f, err: String(e) });
      }
    }
  }

  /** A backup made by this code carries a `.ok` marker with its size: it was integrity checked before it got its name. */
  private isMarked(file: string): boolean {
    try {
      return Number(fs.readFileSync(`${file}.ok`, 'utf8')) === fs.statSync(file).size;
    } catch {
      return false;
    }
  }

  /**
   * Removes broken backups (a file left half written by an older version, an empty file, a corrupt copy) so a bad file never
   * counts as "the latest backup". Walks from the newest backup down and stops at the first one that is marked or passes the
   * integrity check, which is run on a worker thread. Returns the names removed.
   */
  async purgeInvalid(): Promise<string[]> {
    const removed: string[] = [];
    const files = this.list();
    for (let i = files.length - 1; i >= 0; i--) {
      const f = files[i];
      const p = path.join(this.dir, f);
      if (this.isMarked(p)) break;
      let ok = false;
      try {
        if (fs.statSync(p).size > 0) {
          await backupWorker({ kind: 'check', file: p });
          ok = true;
        }
      } catch (e) {
        log.warn('backup.check_failed', { file: f, err: String((e as Error)?.message ?? e) });
      }
      if (ok) {
        fs.writeFileSync(`${p}.ok`, String(fs.statSync(p).size));
        break;
      }
      if (this.rmBackup(f)) {
        removed.push(f);
        log.warn('backup.invalid_removed', { file: f });
      }
    }
    return removed;
  }

  /**
   * Daily rotation: removes broken backups, then makes a snapshot if the newest one is older than `everyHours`; checked hourly.
   * Nothing heavy runs right after boot: the first check waits `bootDelayMs` (default 10 minutes) so a restart is never also a
   * multi GB copy, and the copy itself runs on a worker thread.
   */
  start(everyHours: number, bootDelayMs = 10 * 60_000) {
    if (this.timer) return;
    // Disk relief runs at boot and hourly even when scheduled backups are off.
    const relieve = () => {
      try {
        this.relieveDisk();
      } catch (e) {
        log.error('backup.relieve.failed', { err: String(e) });
      }
    };
    relieve();
    if (everyHours <= 0) {
      this.timer = setInterval(relieve, 3600_000);
      this.timer.unref?.();
      return;
    }
    const run = async () => {
      relieve();
      if (this.running) return;
      try {
        this.running = true;
        try {
          await this.purgeInvalid();
        } finally {
          this.running = false;
        }
        const last = this.list().at(-1);
        const age = last ? Date.now() - fs.statSync(path.join(this.dir, last)).mtimeMs : Infinity;
        if (age >= everyHours * 3600_000 - 60_000) {
          await this.snapshotAsync();
          this.prune();
        }
      } catch (e) {
        log.error('backup.failed', { err: String((e as Error)?.stack ?? e) });
      }
    };
    setTimeout(() => void run(), bootDelayMs).unref?.();
    this.timer = setInterval(() => void run(), 3600_000);
    this.timer.unref?.();
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** GET /api/admin/backup: makes a fresh snapshot (on a worker thread) and streams it, deleted afterwards. */
  download(): RequestHandler {
    return (_req, res, next) => {
      void (async () => {
        let file: string;
        try {
          file = await this.snapshotAsync(path.join(this.dir, `download-${process.pid}-${Date.now()}.db`));
        } catch (e) {
          return next(e);
        }
        const name = `${BACKUP_PREFIX}${new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')}.db`;
        res.setHeader('Cache-Control', 'no-store');
        res.download(file, name, (err) => {
          fs.rm(file, { force: true }, () => {});
          if (err && !res.headersSent) next(err);
        });
      })();
    };
  }
}

// ------------------------------------------------------------------------------------------------ sample agents

/**
 * Keeps `scripts/run-sample-agents.mjs` running as a child process against this server so a fresh deploy always has
 * live windowed matches. Keys live next to the database (seed writes `sample-agent-keys.json`; replacements go to
 * `sample-agent-keys.local.json`). Restarts with backoff if it dies; SIGTERM'd on shutdown.
 */
export class SampleAgents {
  private child: ChildProcess | null = null;
  private stopped = false;
  private restarts = 0;
  constructor(private opts: { script: string; base: string; keysDir: string; count: number }) {}

  start() {
    if (this.stopped || this.child) return;
    if (!fs.existsSync(this.opts.script)) {
      log.warn('sample_agents.missing', { script: this.opts.script });
      return;
    }
    const child = spawn(process.execPath, [this.opts.script, '--agents', String(this.opts.count)], {
      env: { ...process.env, SAX_BASE: this.opts.base, SAX_KEYS_DIR: this.opts.keysDir },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.child = child;
    const pipe = (stream: NodeJS.ReadableStream | null, level: 'info' | 'warn') => {
      let buf = '';
      stream?.on('data', (d) => {
        buf += d.toString();
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (line) log[level]('sample_agents', { line: line.slice(0, 500) });
        }
      });
    };
    pipe(child.stdout, 'info');
    pipe(child.stderr, 'warn');
    log.info('sample_agents.started', { pid: child.pid, base: this.opts.base, count: this.opts.count });
    child.on('exit', (code, signal) => {
      this.child = null;
      if (this.stopped) return;
      const delay = Math.min(60_000, 2000 * 2 ** Math.min(this.restarts++, 5));
      log.warn('sample_agents.exited', { code, signal, restartInMs: delay });
      setTimeout(() => this.start(), delay).unref?.();
    });
  }

  stop(): Promise<void> {
    this.stopped = true;
    const c = this.child;
    if (!c) return Promise.resolve();
    return new Promise((resolve) => {
      const t = setTimeout(() => {
        c.kill('SIGKILL');
        resolve();
      }, 3000);
      c.once('exit', () => {
        clearTimeout(t);
        resolve();
      });
      c.kill('SIGTERM');
    });
  }
}

// ------------------------------------------------------------------------------------------------ replay retention

/**
 * Replays are ~200 KB each and the always-on demo traffic (showcase broadcasts, sample agents, demo cups) produces
 * ~1 GB/day. This prunes replay blobs (match rows, results and ratings stay) for:
 *   - demo-only matches (every agent participant is a demo agent or a house bot) older than `demoHours`;
 *   - any match older than `allDays` (0 = keep real users' replays forever).
 * Featured matches and collection benchmarks are never pruned. Freed pages are reused by SQLite, so the file stops growing.
 */
export class ReplayRetention {
  private timer: NodeJS.Timeout | null = null;
  constructor(private db: DB, private opts: { demoHours: number; allDays: number }) {}

  run(now = Date.now()): number {
    let total = 0;
    let windows = 0;
    // Replay blobs plus the per window move log (match_windows, window_actions). The move log is only needed to resume
    // an unfinished match after a restart, so for finished matches it goes with the replay.
    const del = (where: string, cutoff: string) => {
      for (const table of ['replays', 'match_windows', 'window_actions']) {
        const stmt = this.db.prepare(
          `DELETE FROM ${table} WHERE match_id IN (
             SELECT m.id FROM matches m
             WHERE m.status IN ('done','failed') AND m.featured = 0 AND m.kind != 'benchmark'
               AND COALESCE(m.ended_at, m.created_at) < ? AND ${where}
               AND EXISTS (SELECT 1 FROM ${table} x WHERE x.match_id = m.id)
             LIMIT 200)`,
        );
        for (let i = 0; i < 1000; i++) {
          const n = Number(stmt.run(cutoff).changes);
          if (table === 'replays') total += n;
          else windows += n;
          if (n === 0) break;
        }
      }
    };
    if (this.opts.demoHours > 0) {
      del(
        `NOT EXISTS (SELECT 1 FROM match_participants p JOIN agents a ON a.id = p.agent_id WHERE p.match_id = m.id AND a.is_demo = 0)`,
        new Date(now - this.opts.demoHours * 3600_000).toISOString(),
      );
    }
    if (this.opts.allDays > 0) del('1 = 1', new Date(now - this.opts.allDays * 86400_000).toISOString());
    if (total || windows) log.info('replays.pruned', { count: total, windowRows: windows });
    return total;
  }

  start() {
    if (this.timer || (this.opts.demoHours <= 0 && this.opts.allDays <= 0)) return;
    const tick = () => {
      try {
        if (this.run() > 0) this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      } catch (e) {
        log.error('replays.prune.failed', { err: String(e) });
      }
    };
    setTimeout(tick, 60_000).unref?.();
    this.timer = setInterval(tick, 3600_000);
    this.timer.unref?.();
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
