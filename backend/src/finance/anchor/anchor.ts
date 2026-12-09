/**
 * On chain result anchoring, idlegames style (backend/src/utils/resultAnchor.js there).
 *
 * Every ANCHOR_INTERVAL_MS (default 10 minutes) the matches finished since the last batch are hashed into a Merkle tree (merkle.ts)
 * and ONE Memo transaction, signed and paid by the treasury, records the root:
 *
 *   proxplay-anchor v1 #<seq> n=<matches> root=<64 hex> prev=<previous root | 0>
 *
 * Afterwards anyone can check a match: its leaf recomputed from the stored row, plus its Merkle proof, must give the root on chain
 * (GET /api/anchor/matches/:id). A match edited later no longer matches. Nothing about matches or money changes: this only reads
 * finished, finalized rows, and the game never waits for it. Switch: wallet policy `resultAnchoring` (Admin, Wallet; default off).
 *
 * Safety, like the memo outbox: a batch's rows and signed bytes are COMMITTED before broadcast; an unknown outcome re-sends the SAME
 * bytes; a new transaction is signed only once the chain says the old one failed or expired. Batches go out strictly in order (each
 * names the previous root), so at most one is open at a time.
 * Settings: anchor.player_salt (random, created once, NEVER change: every stored leaf depends on it), anchor.start_at (first switched
 * on; matches finished before it are not anchored).
 */
import crypto from 'node:crypto';
import { Router } from 'express';
import type { DB } from '../../db.js';
import { tx as dbtx } from '../../db.js';
import { isPgDb } from '../../pg/database.js';
import { h, HttpError, log } from '../../util.js';
import type { Chain } from '../../wallet/chain.js';
import { getChain } from '../../wallet/chain.js';
import { walletConfig } from '../../wallet/config.js';
import { getPolicy } from '../../wallet/policy.js';
import { isPaused } from '../pause.js';
import { buildLevels, leafHash, leafOf, memoText, proofFor, rootOf, splitLeaves, type MatchRowForLeaf, type ParticipantForLeaf } from './merkle.js';

export const anchorConfig = (env: NodeJS.ProcessEnv = process.env) => ({
  intervalMs: Math.max(60_000, Number(env.ANCHOR_INTERVAL_MS) || 10 * 60_000),
  /** Matches are read only once they ended this long ago, so a row finalized a moment late is never skipped. */
  lagMs: Math.max(0, Number(env.ANCHOR_LAG_MS ?? 2 * 60_000)),
  maxLeaves: Math.min(50_000, Math.max(1, Number(env.ANCHOR_MAX_LEAVES) || 20_000)),
  maxAttempts: 8,
});
/** Test hook: shift the clock (ms). */
export const anchorClock = { skewMs: 0 };
const nowMs = () => Date.now() + anchorClock.skewMs;

const done = new WeakSet<DB>();
export function ensureAnchorSchema(db: DB) {
  if (done.has(db)) return;
  if (!isPgDb(db)) {
    db.exec(`
CREATE TABLE IF NOT EXISTS result_anchor_batches (
  seq INTEGER PRIMARY KEY,
  count INTEGER NOT NULL,
  root TEXT NOT NULL,
  prev_root TEXT,
  leaves TEXT NOT NULL,
  memo TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','confirmed','failed')),
  signature TEXT,
  tx_b64 TEXT,
  last_valid_block_height INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL,
  confirmed_at TEXT
);
CREATE TABLE IF NOT EXISTS result_anchor_matches (
  match_id INTEGER PRIMARY KEY,
  seq INTEGER NOT NULL,
  leaf_index INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_anchor_matches_seq ON result_anchor_matches(seq);`);
  }
  done.add(db);
}

interface Batch {
  seq: number; count: number; root: string; prev_root: string | null; leaves: string; memo: string; status: 'pending' | 'sent' | 'confirmed' | 'failed';
  signature: string | null; tx_b64: string | null; last_valid_block_height: number | null; attempts: number; last_error: string | null; created_at: string; confirmed_at: string | null;
}

const setting = (db: DB, key: string) => (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value;
const putOnce = (db: DB, key: string, value: string) => db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING').run(key, value, new Date().toISOString());

/** The player salt: created once, never changed. */
export function anchorSalt(db: DB): string {
  putOnce(db, 'anchor.player_salt', crypto.randomBytes(32).toString('hex'));
  return setting(db, 'anchor.player_salt')!;
}
/** When anchoring was first switched on: matches that ended earlier are not anchored (no backfill). */
function startAt(db: DB): string {
  putOnce(db, 'anchor.start_at', new Date(nowMs()).toISOString());
  return setting(db, 'anchor.start_at')!;
}

const lastBatch = (db: DB) => db.prepare('SELECT * FROM result_anchor_batches ORDER BY seq DESC LIMIT 1').get() as unknown as Batch | undefined;
const setBatch = (db: DB, seq: number, f: Partial<Batch>) => {
  const keys = Object.keys(f);
  db.prepare(`UPDATE result_anchor_batches SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE seq = ?`).run(...keys.map((k) => (f as any)[k] ?? null), seq);
};

function participants(db: DB, matchId: number) {
  return db.prepare('SELECT slot, team, agent_id, house_id, entry_fee, credit_delta FROM match_participants WHERE match_id = ? ORDER BY slot').all(matchId) as unknown as ParticipantForLeaf[];
}
function matchRow(db: DB, id: number) {
  return db.prepare('SELECT id, game, mode, kind, seed, rules_version, result, started_at, ended_at FROM matches WHERE id = ?').get(id) as unknown as MatchRowForLeaf | undefined;
}

/** Creates the next batch from finished, finalized, not yet anchored matches. Returns its seq, or null when there is nothing to do. */
export function createBatch(db: DB): number | null {
  ensureAnchorSchema(db);
  const cfg = anchorConfig();
  const since = startAt(db);
  const until = new Date(nowMs() - cfg.lagMs).toISOString();
  const ids = (db.prepare(
    `SELECT m.id FROM matches m LEFT JOIN result_anchor_matches a ON a.match_id = m.id
     WHERE a.match_id IS NULL AND m.status = 'done' AND m.finalized = 1 AND m.ended_at IS NOT NULL AND m.ended_at >= ? AND m.ended_at <= ?
     ORDER BY m.id LIMIT ?`,
  ).all(since, until, cfg.maxLeaves) as { id: number }[]).map((r) => r.id);
  if (!ids.length) return null;
  const salt = anchorSalt(db);
  const hashes = ids.map((id) => leafHash(leafOf(matchRow(db, id)!, participants(db, id), salt)));
  const root = rootOf(hashes).toString('hex');
  return dbtx(db, () => {
    const prev = lastBatch(db);
    const seq = (prev?.seq ?? 0) + 1;
    const prevRoot = prev?.root ?? null;
    const memo = memoText({ seq, count: ids.length, root, prevRoot });
    db.prepare("INSERT INTO result_anchor_batches (seq, count, root, prev_root, leaves, memo, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)")
      .run(seq, ids.length, root, prevRoot, Buffer.concat(hashes).toString('hex'), memo, new Date(nowMs()).toISOString());
    const ins = db.prepare('INSERT INTO result_anchor_matches (match_id, seq, leaf_index) VALUES (?, ?, ?)');
    ids.forEach((id, i) => ins.run(id, seq, i));
    return seq;
  });
}

/** Signs (if needed), commits, broadcasts and settles the open batch. Never throws. */
export async function advanceBatch(db: DB, chain: Chain, seq: number): Promise<Batch['status']> {
  const b = db.prepare('SELECT * FROM result_anchor_batches WHERE seq = ?').get(seq) as unknown as Batch;
  if (b.status === 'confirmed' || b.status === 'failed') return b.status;
  try {
    if (b.status === 'sent' && b.signature) {
      let st = await chain.getState(b.signature, b.last_valid_block_height ?? 0);
      if (st === 'unknown') {
        const err = await chain.broadcast(b.tx_b64!).catch((e) => String(e?.message ?? e));
        if (err) setBatch(db, seq, { last_error: `broadcast: ${err}`.slice(0, 300) });
        st = await chain.getState(b.signature, b.last_valid_block_height ?? 0);
      }
      if (st === 'confirmed') {
        setBatch(db, seq, { status: 'confirmed', confirmed_at: new Date(nowMs()).toISOString(), tx_b64: null, last_error: null });
        log.info('anchor.confirmed', { seq, count: b.count, signature: b.signature });
        return 'confirmed';
      }
      if (st === 'unknown') return 'sent';
      // failed or expired: nothing landed, sign a fresh transaction below
      setBatch(db, seq, { status: 'pending', signature: null, tx_b64: null, last_valid_block_height: null, last_error: `anchor tx ${b.signature} ${st}` });
    }
    const attempts = (db.prepare('SELECT attempts FROM result_anchor_batches WHERE seq = ?').get(seq) as any).attempts as number;
    if (attempts >= anchorConfig().maxAttempts) {
      setBatch(db, seq, { status: 'failed', last_error: 'attempts exhausted' });
      log.error('anchor.failed', { seq });
      return 'failed';
    }
    const s = await chain.buildMemo({ memo: b.memo });
    setBatch(db, seq, { status: 'sent', signature: s.signature, tx_b64: s.rawB64, last_valid_block_height: s.lastValidBlockHeight, attempts: attempts + 1, last_error: null }); // durable BEFORE broadcast
    const err = await chain.broadcast(s.rawB64).catch((e) => String(e?.message ?? e));
    if (err) setBatch(db, seq, { last_error: `broadcast: ${err}`.slice(0, 300) });
    if ((await chain.getState(s.signature, s.lastValidBlockHeight)) === 'confirmed') {
      setBatch(db, seq, { status: 'confirmed', confirmed_at: new Date(nowMs()).toISOString(), tx_b64: null, last_error: null });
      log.info('anchor.confirmed', { seq, count: b.count, signature: s.signature });
      return 'confirmed';
    }
    return 'sent';
  } catch (e: any) {
    setBatch(db, seq, { last_error: String(e?.message ?? e).slice(0, 300) });
    log.warn('anchor.advance_failed', { seq, err: String(e?.message ?? e) });
    return (db.prepare('SELECT status FROM result_anchor_batches WHERE seq = ?').get(seq) as any).status;
  }
}

/** One worker pass: finish the open batch first (strict order), then start the next one when the interval has passed. */
export async function runAnchorCycle(db: DB, chain?: Chain): Promise<{ seq: number | null; status: string }> {
  ensureAnchorSchema(db);
  if (!walletConfig().enabled || !getPolicy(db).resultAnchoring || isPaused(db)) return { seq: null, status: 'off' };
  let c: Chain;
  try { c = chain ?? getChain(db); } catch { return { seq: null, status: 'off' }; }
  const last = lastBatch(db);
  if (last && (last.status === 'pending' || last.status === 'sent')) return { seq: last.seq, status: await advanceBatch(db, c, last.seq) };
  if (last?.status === 'failed') return { seq: last.seq, status: 'failed' }; // needs an admin retry: later batches name this root
  if (last && nowMs() - Date.parse(last.created_at) < anchorConfig().intervalMs) return { seq: last.seq, status: 'waiting' };
  const seq = createBatch(db);
  if (seq == null) return { seq: null, status: 'nothing to anchor' };
  return { seq, status: await advanceBatch(db, c, seq) };
}

/** Admin: give a failed batch a fresh attempt budget. */
export function retryFailedAnchor(db: DB): number {
  ensureAnchorSchema(db);
  return Number(db.prepare("UPDATE result_anchor_batches SET status = 'pending', attempts = 0, signature = NULL, tx_b64 = NULL WHERE status = 'failed'").run().changes);
}

export function startAnchorWorker(db: DB, opts: { tickMs?: number } = {}) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try { await runAnchorCycle(db); } catch (e: any) { log.error('anchor.worker', { err: String(e?.message ?? e) }); } finally { running = false; }
  }, opts.tickMs ?? 60_000);
  timer.unref?.();
  return () => clearInterval(timer);
}

const explorer = (sig: string | null) => {
  if (!sig) return null;
  const m = walletConfig().mode;
  return m === 'mainnet' ? `https://solscan.io/tx/${sig}` : m === 'devnet' ? `https://solscan.io/tx/${sig}?cluster=devnet` : null;
};

/** Everything needed to check one match independently: its leaf, the leaf hash, the Merkle proof, the root and the transaction. */
export function matchProof(db: DB, matchId: number) {
  ensureAnchorSchema(db);
  const a = db.prepare('SELECT seq, leaf_index FROM result_anchor_matches WHERE match_id = ?').get(matchId) as { seq: number; leaf_index: number } | undefined;
  if (!a) return { anchored: false as const, matchId };
  const b = db.prepare('SELECT * FROM result_anchor_batches WHERE seq = ?').get(a.seq) as unknown as Batch;
  const m = matchRow(db, matchId);
  const leaf = m ? leafOf(m, participants(db, matchId), anchorSalt(db)) : null;
  const levels = buildLevels(splitLeaves(b.leaves));
  const stored = levels[0][a.leaf_index].toString('hex');
  const now = leaf ? leafHash(leaf).toString('hex') : null;
  return {
    anchored: true as const, matchId, seq: b.seq, status: b.status, root: b.root, prevRoot: b.prev_root, memo: b.memo, signature: b.signature, explorer: explorer(b.signature),
    leafIndex: a.leaf_index, leaf, leafHash: stored, proof: proofFor(levels, a.leaf_index),
    /** false = the stored match no longer matches what was anchored (it was edited after the fact). */
    unchanged: now === stored,
  };
}

export function anchorStatus(db: DB) {
  ensureAnchorSchema(db);
  const last = lastBatch(db);
  const n = (db.prepare("SELECT COUNT(*) n, COALESCE(SUM(count),0) m FROM result_anchor_batches WHERE status = 'confirmed'").get() as any);
  return {
    enabled: walletConfig().enabled && getPolicy(db).resultAnchoring, intervalMs: anchorConfig().intervalMs,
    confirmedBatches: Number(n.n), anchoredMatches: Number(n.m),
    last: last ? { seq: last.seq, count: last.count, root: last.root, status: last.status, signature: last.signature, explorer: explorer(last.signature), createdAt: last.created_at, lastError: last.last_error } : null,
  };
}

/** Public: anyone may check a match against the chain. */
export function anchorRouter(db: DB) {
  const r = Router();
  r.get('/anchor/status', h((_req, res) => res.json(anchorStatus(db))));
  r.get('/anchor/matches/:id', h((req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, 'Bad match id', 'BAD_ID');
    res.json(matchProof(db, id));
  }));
  return r;
}

/** Admin (mounted behind requireRole('admin')): status and retrying a failed batch. */
export function anchorAdminRouter(db: DB) {
  const r = Router();
  r.get('/anchor/status', h((_req, res) => res.json(anchorStatus(db))));
  r.post('/anchor/retry', h((_req, res) => res.json({ retried: retryFailedAnchor(db) })));
  return r;
}
