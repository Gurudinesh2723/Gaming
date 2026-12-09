/**
 * Admin financial command view: platform totals for a period and the period before it, a per game breakdown, tournaments and
 * the on chain wallet segment, a bucketed time series and the live IDLE USD price.
 *
 * Definitions (all amounts in whole IDLE; 1 ledger IDLE = 1 on chain IDLE):
 *  - paidIn: entry fees players paid (match, tournament and legacy ranked or challenge stakes).
 *  - paidOut: prizes and refunds players received for those entries.
 *  - revenue: platform commission booked to the house bank (`house_commission`).
 *  - deposits / withdrawals: credited on chain deposits and completed on chain withdrawals.
 *  - netWalletFlow = deposits - withdrawals; volume = paidIn + paidOut + deposits + withdrawals.
 * Demo accounts, demo agents and demo matches are excluded everywhere, like the other admin summaries.
 */
import type { DB } from './db.js';
import { allGames } from './games.js';
import { clusterOf, PAY_IN_KINDS, PAY_OUT_KINDS } from './feeds.js';
import { fromFixed, quoteNow } from './wallet/price.js';

export type Period = 'day' | 'week' | 'month' | 'all';
export const parsePeriod = (v: unknown): Period => (v === 'day' || v === 'week' || v === 'month' || v === 'all' ? v : 'week');

const list = (ks: string[]) => ks.map((k) => `'${k}'`).join(',');
const IN_SQL = list(PAY_IN_KINDS);
const OUT_SQL = list(PAY_OUT_KINDS);

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const iso = (ms: number) => new Date(ms).toISOString();
const ACTIVE_WINDOW_MS = 15 * 60_000;

export interface Totals {
  gamesPlayed: number; agentsPlayed: number; paidIn: number; paidOut: number; revenue: number;
  deposits: number; depositCount: number; withdrawals: number; withdrawalCount: number; netWalletFlow: number; volume: number; txCount: number;
}

interface Window { from: string | null; to: string }
const win = (w: Window, col: string) => (w.from ? `${col} >= ? AND ${col} < ?` : `${col} < ?`);
const wargs = (w: Window) => (w.from ? [w.from, w.to] : [w.to]);
const MATCH_JOIN = `LEFT JOIN matches m ON t.ref LIKE 'match:%' AND m.id = CAST(substr(t.ref, 7) AS INTEGER)`;
const HOUSE_MATCH_JOIN = `LEFT JOIN matches m ON h.ref LIKE 'match:%' AND m.id = CAST(substr(h.ref, 7) AS INTEGER)`;
const SEG = `CASE WHEN t.ref LIKE 'match:%' THEN COALESCE(m.game, '#other') WHEN t.ref LIKE 'tournament:%' THEN '#tournament' ELSE '#other' END`;

function totals(db: DB, w: Window): Totals {
  const led = db.prepare(`SELECT COALESCE(SUM(CASE WHEN t.kind IN (${IN_SQL}) THEN -t.amount END), 0) i, COALESCE(SUM(CASE WHEN t.kind IN (${OUT_SQL}) THEN t.amount END), 0) o, COUNT(*) n
    FROM credit_tx t JOIN users u ON u.id = t.user_id WHERE u.is_demo = 0 AND t.kind IN (${IN_SQL},${OUT_SQL}) AND ${win(w, 't.created_at')}`).get(...wargs(w)) as any;
  const rev = db.prepare(`SELECT COALESCE(SUM(h.amount), 0) s FROM house_ledger h ${HOUSE_MATCH_JOIN} WHERE h.kind = 'house_commission' AND COALESCE(m.is_demo, 0) = 0 AND ${win(w, 'h.created_at')}`).get(...wargs(w)) as any;
  const games = db.prepare(`SELECT COUNT(*) n FROM matches WHERE status = 'done' AND kind != 'benchmark' AND is_demo = 0 AND ${win(w, 'created_at')}`).get(...wargs(w)) as any;
  const agents = db.prepare(`SELECT COUNT(DISTINCT mp.agent_id) n FROM match_participants mp JOIN matches m ON m.id = mp.match_id JOIN agents a ON a.id = mp.agent_id
    WHERE m.status IN ('done','live') AND m.kind != 'benchmark' AND a.is_demo = 0 AND ${win(w, 'm.created_at')}`).get(...wargs(w)) as any;
  const dep = db.prepare(`SELECT COALESCE(SUM(d.ac_amount), 0) s, COUNT(*) n FROM chain_deposits d JOIN users u ON u.id = d.user_id
    WHERE u.is_demo = 0 AND d.status = 'credited' AND ${win(w, 'COALESCE(d.credited_at, d.created_at)')}`).get(...wargs(w)) as any;
  const wd = db.prepare(`SELECT COALESCE(SUM(x.amount_ac), 0) s, COUNT(*) n FROM withdrawals x JOIN users u ON u.id = x.user_id
    WHERE u.is_demo = 0 AND x.status = 'completed' AND ${win(w, 'COALESCE(x.completed_at, x.created_at)')}`).get(...wargs(w)) as any;
  const paidIn = Number(led.i), paidOut = Number(led.o), deposits = Number(dep.s), withdrawals = Number(wd.s);
  return {
    gamesPlayed: Number(games.n), agentsPlayed: Number(agents.n), paidIn, paidOut, revenue: Number(rev.s),
    deposits, depositCount: Number(dep.n), withdrawals, withdrawalCount: Number(wd.n), netWalletFlow: deposits - withdrawals,
    volume: paidIn + paidOut + deposits + withdrawals, txCount: Number(led.n) + Number(dep.n) + Number(wd.n),
  };
}

interface SegRow { paidIn: number; paidOut: number; revenue: number; gamesPlayed: number; agentsPlayed: number; entries: number }
function segments(db: DB, w: Window) {
  const out = new Map<string, SegRow>();
  const get = (k: string) => {
    let r = out.get(k);
    if (!r) out.set(k, (r = { paidIn: 0, paidOut: 0, revenue: 0, gamesPlayed: 0, agentsPlayed: 0, entries: 0 }));
    return r;
  };
  for (const r of db.prepare(`SELECT ${SEG} seg, COALESCE(SUM(CASE WHEN t.kind IN (${IN_SQL}) THEN -t.amount END), 0) i, COALESCE(SUM(CASE WHEN t.kind IN (${OUT_SQL}) THEN t.amount END), 0) o,
      SUM(CASE WHEN t.kind IN (${IN_SQL}) THEN 1 ELSE 0 END) e
    FROM credit_tx t JOIN users u ON u.id = t.user_id ${MATCH_JOIN} WHERE u.is_demo = 0 AND t.kind IN (${IN_SQL},${OUT_SQL}) AND ${win(w, 't.created_at')} GROUP BY seg`).all(...wargs(w)) as any[]) {
    const s = get(r.seg);
    s.paidIn += Number(r.i); s.paidOut += Number(r.o); s.entries += Number(r.e);
  }
  for (const r of db.prepare(`SELECT COALESCE(m.game, '#other') seg, COALESCE(SUM(h.amount), 0) s FROM house_ledger h ${HOUSE_MATCH_JOIN}
    WHERE h.kind = 'house_commission' AND COALESCE(m.is_demo, 0) = 0 AND ${win(w, 'h.created_at')} GROUP BY seg`).all(...wargs(w)) as any[]) get(r.seg).revenue += Number(r.s);
  for (const r of db.prepare(`SELECT game seg, COUNT(*) n FROM matches WHERE status = 'done' AND kind != 'benchmark' AND is_demo = 0 AND ${win(w, 'created_at')} GROUP BY game`).all(...wargs(w)) as any[]) get(r.seg).gamesPlayed += Number(r.n);
  for (const r of db.prepare(`SELECT m.game seg, COUNT(DISTINCT mp.agent_id) n FROM match_participants mp JOIN matches m ON m.id = mp.match_id JOIN agents a ON a.id = mp.agent_id
    WHERE m.status IN ('done','live') AND m.kind != 'benchmark' AND a.is_demo = 0 AND ${win(w, 'm.created_at')} GROUP BY m.game`).all(...wargs(w)) as any[]) get(r.seg).agentsPlayed += Number(r.n);
  return out;
}

/** Agents (real, non demo) in a match that is running now or finished in the last 15 minutes, overall and per game. */
function activeNow(db: DB, now: number) {
  const since = iso(now - ACTIVE_WINDOW_MS);
  // driven from the few recent matches (status, ended_at and created_at indexes), never from every participant row:
  // running now, or COALESCE(ended_at, created_at) >= since split into its two indexable halves
  const rows = db.prepare(`WITH recent(id, game) AS (
      SELECT id, game FROM matches WHERE status IN ('pending','live') AND kind != 'benchmark'
      UNION SELECT id, game FROM matches WHERE ended_at >= ? AND kind != 'benchmark'
      UNION SELECT id, game FROM matches WHERE ended_at IS NULL AND created_at >= ? AND kind != 'benchmark')
    SELECT DISTINCT r.game g, mp.agent_id id FROM recent r JOIN match_participants mp ON mp.match_id = r.id JOIN agents a ON a.id = mp.agent_id
    WHERE a.is_demo = 0`).all(since, since) as { g: string; id: number }[];
  const byGame = new Map<string, number>();
  for (const r of rows) byGame.set(r.g, (byGame.get(r.g) ?? 0) + 1);
  return { total: new Set(rows.map((r) => r.id)).size, byGame };
}

/** Bucket layout for a period: the last bucket ends now. */
function bucketsFor(db: DB, period: Period, now: number): { size: number; count: number; unit: 'hour' | '6h' | 'day' | 'week' } {
  if (period === 'day') return { size: HOUR, count: 24, unit: 'hour' };
  if (period === 'week') return { size: 6 * HOUR, count: 28, unit: '6h' };
  if (period === 'month') return { size: DAY, count: 30, unit: 'day' };
  const first = db.prepare(`SELECT MIN(x) f FROM (
    SELECT MIN(t.created_at) x FROM credit_tx t JOIN users u ON u.id = t.user_id WHERE u.is_demo = 0 AND t.kind IN (${IN_SQL},${OUT_SQL})
    UNION ALL SELECT MIN(created_at) FROM house_ledger WHERE kind = 'house_commission'
    UNION ALL SELECT MIN(created_at) FROM chain_deposits WHERE status = 'credited'
    UNION ALL SELECT MIN(created_at) FROM withdrawals WHERE status = 'completed')`).get() as any;
  const span = first?.f ? Math.max(0, now - Date.parse(first.f)) : 0;
  const days = Math.ceil(span / DAY) + 1;
  if (days <= 92) return { size: DAY, count: Math.max(7, days), unit: 'day' };
  return { size: 7 * DAY, count: Math.ceil(days / 7), unit: 'week' };
}

function series(db: DB, start: number, size: number, count: number) {
  const pts = Array.from({ length: count }, (_, i) => ({ t: iso(start + i * size), paidIn: 0, paidOut: 0, revenue: 0, deposits: 0, withdrawals: 0, volume: 0 }));
  const from = iso(start), factor = 86_400_000 / size;
  const B = (col: string) => `CAST((julianday(${col}) - julianday(?)) * ${factor} AS INTEGER)`;
  const add = (rows: any[], key: 'paidIn' | 'paidOut' | 'revenue' | 'deposits' | 'withdrawals') => {
    for (const r of rows) { const p = pts[Number(r.b)]; if (p) p[key] += Number(r.s); }
  };
  add(db.prepare(`SELECT ${B('t.created_at')} b, -SUM(t.amount) s FROM credit_tx t JOIN users u ON u.id = t.user_id WHERE u.is_demo = 0 AND t.kind IN (${IN_SQL}) AND t.created_at >= ? GROUP BY b`).all(from, from) as any[], 'paidIn');
  add(db.prepare(`SELECT ${B('t.created_at')} b, SUM(t.amount) s FROM credit_tx t JOIN users u ON u.id = t.user_id WHERE u.is_demo = 0 AND t.kind IN (${OUT_SQL}) AND t.created_at >= ? GROUP BY b`).all(from, from) as any[], 'paidOut');
  add(db.prepare(`SELECT ${B('h.created_at')} b, SUM(h.amount) s FROM house_ledger h ${HOUSE_MATCH_JOIN} WHERE h.kind = 'house_commission' AND COALESCE(m.is_demo, 0) = 0 AND h.created_at >= ? GROUP BY b`).all(from, from) as any[], 'revenue');
  add(db.prepare(`SELECT ${B('COALESCE(d.credited_at, d.created_at)')} b, SUM(d.ac_amount) s FROM chain_deposits d JOIN users u ON u.id = d.user_id WHERE u.is_demo = 0 AND d.status = 'credited' AND COALESCE(d.credited_at, d.created_at) >= ? GROUP BY b`).all(from, from) as any[], 'deposits');
  add(db.prepare(`SELECT ${B('COALESCE(x.completed_at, x.created_at)')} b, SUM(x.amount_ac) s FROM withdrawals x JOIN users u ON u.id = x.user_id WHERE u.is_demo = 0 AND x.status = 'completed' AND COALESCE(x.completed_at, x.created_at) >= ? GROUP BY b`).all(from, from) as any[], 'withdrawals');
  for (const p of pts) p.volume = p.paidIn + p.paidOut + p.deposits + p.withdrawals;
  return pts;
}

export interface IdlePrice { usd: number | null; source: string | null; quotedAt: string | null }
const NO_PRICE: IdlePrice = { usd: null, source: null, quotedAt: null };
/** Fresh for this long; after that the cached value is still served while one background refresh runs (stale while revalidate). */
export const PRICE_TTL_MS = 60_000;
let priceCache: { at: number; v: IdlePrice } | null = null;
let priceInflight: Promise<IdlePrice> | null = null;

/** One network quote (bounded at 10 s by the price source). Failures resolve to a null price, never throw. */
async function fetchIdlePrice(): Promise<IdlePrice> {
  try {
    const q = await quoteNow('IDLE');
    if (!q || q.idleUsd == null || q.idleUsd <= 0n) return { usd: null, source: q?.source ?? null, quotedAt: q?.quotedAt ?? null };
    return { usd: Number(fromFixed(q.idleUsd)), source: q.source, quotedAt: q.quotedAt };
  } catch {
    return NO_PRICE;
  }
}

/** Start a refresh unless one is already running; the cache is updated when it lands. */
export function refreshIdlePrice(): Promise<IdlePrice> {
  priceInflight ??= fetchIdlePrice().then((v) => {
    // keep the last good price when a refresh fails, but still mark the attempt so a dead source is not hammered
    priceCache = { at: Date.now(), v: v.usd == null && priceCache?.v.usd != null ? priceCache.v : v };
    return priceCache.v;
  }).finally(() => { priceInflight = null; });
  return priceInflight;
}

/**
 * Live IDLE price in USD from a 60 s cache. Never waits on the network: returns the cached quote (or a null price before
 * the first quote lands) immediately and refreshes in the background when the cache is missing or stale.
 */
export function idlePrice(now = Date.now()): IdlePrice {
  if (!priceCache || now - priceCache.at >= PRICE_TTL_MS) void refreshIdlePrice();
  return priceCache?.v ?? NO_PRICE;
}
/** Test hook: forget the cached price. */
export function resetIdlePriceCache() { priceCache = null; priceInflight = null; }

export function transactionsOverviewData(db: DB, period: Period, now = Date.now()) {
  const b = bucketsFor(db, period, now);
  const len = b.size * b.count;
  const start = now - len;
  const cur: Window = { from: period === 'all' ? null : iso(start), to: iso(now + 1) };
  const prev: Window | null = period === 'all' ? null : { from: iso(start - len), to: iso(start) };
  const curSeg = segments(db, cur);
  const prevSeg = prev ? segments(db, prev) : null;
  const active = activeNow(db, now);
  const seg = (k: string) => curSeg.get(k) ?? { paidIn: 0, paidOut: 0, revenue: 0, gamesPlayed: 0, agentsPlayed: 0, entries: 0 };
  const games = allGames().map((g) => {
    const s = seg(g.id);
    const p = prevSeg?.get(g.id);
    return {
      game: g.id, name: g.name, gamesPlayed: s.gamesPlayed, agentsPlayed: s.agentsPlayed, agentsActiveNow: active.byGame.get(g.id) ?? 0,
      paidIn: s.paidIn, paidOut: s.paidOut, revenue: s.revenue, volume: s.paidIn + s.paidOut,
      previous: prevSeg ? { gamesPlayed: p?.gamesPlayed ?? 0, paidIn: p?.paidIn ?? 0, revenue: p?.revenue ?? 0, volume: (p?.paidIn ?? 0) + (p?.paidOut ?? 0) } : null,
    };
  }).sort((a, z) => z.volume - a.volume || z.gamesPlayed - a.gamesPlayed || a.name.localeCompare(z.name));
  const tr = seg('#tournament');
  const pt = prevSeg?.get('#tournament');
  const t = totals(db, cur);
  const pTotals = prev ? totals(db, prev) : null;
  const pending = db.prepare(`SELECT
      (SELECT COUNT(*) FROM chain_deposits WHERE status IN ('detected','verified','sweeping')) d,
      (SELECT COUNT(*) FROM withdrawals WHERE status IN ('pending','processing')) w,
      (SELECT COALESCE(SUM(amount_ac), 0) FROM withdrawals WHERE status IN ('pending','processing')) wa`).get() as any;
  const everPlayed = Number((db.prepare(`SELECT COUNT(DISTINCT mp.agent_id) n FROM match_participants mp JOIN matches m ON m.id = mp.match_id JOIN agents a ON a.id = mp.agent_id
    WHERE m.status IN ('done','live') AND m.kind != 'benchmark' AND a.is_demo = 0`).get() as any).n);
  return {
    period, cluster: clusterOf(), generatedAt: iso(now),
    range: { from: cur.from, to: iso(now), previousFrom: prev?.from ?? null, previousTo: prev?.to ?? null },
    totals: { current: t, previous: pTotals },
    live: {
      agentsActiveNow: active.total, agentsEverPlayed: everPlayed, activeWindowMinutes: ACTIVE_WINDOW_MS / 60_000,
      liveMatches: Number((db.prepare("SELECT COUNT(*) n FROM matches WHERE status = 'live' AND kind != 'benchmark' AND is_demo = 0").get() as any).n),
    },
    games,
    tournaments: {
      entries: tr.entries, paidIn: tr.paidIn, paidOut: tr.paidOut, volume: tr.paidIn + tr.paidOut,
      previous: prevSeg ? { paidIn: pt?.paidIn ?? 0, volume: (pt?.paidIn ?? 0) + (pt?.paidOut ?? 0) } : null,
    },
    wallet: {
      deposits: t.deposits, depositCount: t.depositCount, withdrawals: t.withdrawals, withdrawalCount: t.withdrawalCount, net: t.netWalletFlow,
      volume: t.deposits + t.withdrawals, pendingDeposits: Number(pending.d), pendingWithdrawals: Number(pending.w), pendingWithdrawalAc: Number(pending.wa),
      previous: pTotals ? { deposits: pTotals.deposits, withdrawals: pTotals.withdrawals, volume: pTotals.deposits + pTotals.withdrawals } : null,
    },
    series: { unit: b.unit, bucketMs: b.size, points: series(db, start, b.size, b.count) },
  };
}

export function transactionsOverview(db: DB, period: Period) {
  const data = transactionsOverviewData(db, period);
  return { ...data, price: idlePrice() };
}
