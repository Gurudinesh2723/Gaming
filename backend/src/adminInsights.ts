/**
 * Admin console insights (read only): the command center period view, agent directory facets, per agent performance
 * series and the economy analytics (circulation, house bank, commission, settings change history).
 *
 * Population rules, shared by every number here:
 *  - players are real human accounts: is_demo = 0 AND role != 'admin' (admins are controllers and hold no IDLE).
 *  - money uses the same definitions as txOverview.ts (paidIn = entry kinds, paidOut = prize and refund kinds,
 *    revenue = house_commission rows of non demo matches, deposits = credited chain deposits, withdrawals = completed).
 * Mounted under /api/admin behind requireRole('admin').
 */
import { Router } from 'express';
import type { DB } from './db.js';
import { pj } from './db.js';
import { commissionPct, ENTRY_FEE_AC, houseBalance, joiningBonus } from './credits.js';
import { adminTransactions, PAY_IN_KINDS, PAY_OUT_KINDS } from './feeds.js';
import { getPolicy } from './wallet/policy.js';
import { h, intParam, notFound } from './util.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const iso = (ms: number) => new Date(ms).toISOString();
const list = (ks: string[]) => ks.map((k) => `'${k}'`).join(',');
const IN_SQL = list(PAY_IN_KINDS);
const OUT_SQL = list(PAY_OUT_KINDS);
const PLAYER = "u.is_demo = 0 AND u.role != 'admin'";
const num = (v: unknown) => Number(v ?? 0) || 0;
const one = (db: DB, sql: string, ...a: any[]) => num((db.prepare(sql).get(...a) as any)?.n);

export type InsightPeriod = '24h' | '7d' | '30d' | '90d';
export const parseInsightPeriod = (v: unknown): InsightPeriod => (v === '24h' || v === '7d' || v === '30d' || v === '90d' ? v : '7d');
const LAYOUT: Record<InsightPeriod, { size: number; count: number; unit: 'hour' | '6h' | 'day' }> = {
  '24h': { size: HOUR, count: 24, unit: 'hour' },
  '7d': { size: 6 * HOUR, count: 28, unit: '6h' },
  '30d': { size: DAY, count: 30, unit: 'day' },
  '90d': { size: DAY, count: 90, unit: 'day' },
};

interface Win { from: string; to: string }
export interface PeriodTotals {
  revenue: number; paidIn: number; paidOut: number; volume: number; deposits: number; depositCount: number; withdrawals: number; withdrawalCount: number;
  matches: number; failedMatches: number; activePlayers: number; activeAgents: number; signups: number; newAgents: number; entries: number;
}

function totals(db: DB, w: Win): PeriodTotals {
  const led = db.prepare(`SELECT COALESCE(SUM(CASE WHEN t.kind IN (${IN_SQL}) THEN -t.amount END), 0) i, COALESCE(SUM(CASE WHEN t.kind IN (${OUT_SQL}) THEN t.amount END), 0) o,
      SUM(CASE WHEN t.kind IN (${IN_SQL}) THEN 1 ELSE 0 END) e
    FROM credit_tx t JOIN users u ON u.id = t.user_id WHERE u.is_demo = 0 AND t.kind IN (${IN_SQL},${OUT_SQL}) AND t.created_at >= ? AND t.created_at < ?`).get(w.from, w.to) as any;
  const revenue = one(db, `SELECT COALESCE(SUM(h.amount), 0) n FROM house_ledger h LEFT JOIN matches m ON h.ref LIKE 'match:%' AND m.id = CAST(substr(h.ref, 7) AS INTEGER)
    WHERE h.kind = 'house_commission' AND COALESCE(m.is_demo, 0) = 0 AND h.created_at >= ? AND h.created_at < ?`, w.from, w.to);
  const dep = db.prepare(`SELECT COALESCE(SUM(d.ac_amount), 0) s, COUNT(*) n FROM chain_deposits d JOIN users u ON u.id = d.user_id
    WHERE u.is_demo = 0 AND d.status = 'credited' AND COALESCE(d.credited_at, d.created_at) >= ? AND COALESCE(d.credited_at, d.created_at) < ?`).get(w.from, w.to) as any;
  const wd = db.prepare(`SELECT COALESCE(SUM(x.amount_ac), 0) s, COUNT(*) n FROM withdrawals x JOIN users u ON u.id = x.user_id
    WHERE u.is_demo = 0 AND x.status = 'completed' AND COALESCE(x.completed_at, x.created_at) >= ? AND COALESCE(x.completed_at, x.created_at) < ?`).get(w.from, w.to) as any;
  const paidIn = num(led?.i), paidOut = num(led?.o);
  return {
    revenue, paidIn, paidOut, volume: paidIn + paidOut + num(dep?.s) + num(wd?.s),
    deposits: num(dep?.s), depositCount: num(dep?.n), withdrawals: num(wd?.s), withdrawalCount: num(wd?.n), entries: num(led?.e),
    matches: one(db, "SELECT COUNT(*) n FROM matches WHERE status = 'done' AND kind != 'benchmark' AND is_demo = 0 AND created_at >= ? AND created_at < ?", w.from, w.to),
    failedMatches: one(db, "SELECT COUNT(*) n FROM matches WHERE status = 'failed' AND kind != 'benchmark' AND created_at >= ? AND created_at < ?", w.from, w.to),
    activePlayers: one(db, `SELECT COUNT(DISTINCT mp.owner_id) n FROM match_participants mp JOIN matches m ON m.id = mp.match_id JOIN users u ON u.id = mp.owner_id
      WHERE ${PLAYER} AND m.kind != 'benchmark' AND m.status IN ('done','live') AND m.created_at >= ? AND m.created_at < ?`, w.from, w.to),
    activeAgents: one(db, `SELECT COUNT(DISTINCT mp.agent_id) n FROM match_participants mp JOIN matches m ON m.id = mp.match_id JOIN agents a ON a.id = mp.agent_id
      WHERE a.is_demo = 0 AND m.kind != 'benchmark' AND m.status IN ('done','live') AND m.created_at >= ? AND m.created_at < ?`, w.from, w.to),
    signups: one(db, `SELECT COUNT(*) n FROM users u WHERE ${PLAYER} AND u.created_at >= ? AND u.created_at < ?`, w.from, w.to),
    newAgents: one(db, 'SELECT COUNT(*) n FROM agents WHERE is_demo = 0 AND deleted_at IS NULL AND created_at >= ? AND created_at < ?', w.from, w.to),
  };
}

type SeriesKey = 'revenue' | 'paidIn' | 'paidOut' | 'deposits' | 'withdrawals' | 'matches' | 'signups' | 'activePlayers';
function series(db: DB, start: number, size: number, count: number) {
  const pts = Array.from({ length: count }, (_, i) => ({ t: iso(start + i * size), revenue: 0, paidIn: 0, paidOut: 0, deposits: 0, withdrawals: 0, matches: 0, signups: 0, activePlayers: 0 }));
  const from = iso(start), factor = DAY / size;
  const B = (col: string) => `CAST((julianday(${col}) - julianday(?)) * ${factor} AS INTEGER)`;
  const add = (key: SeriesKey, sql: string) => { for (const r of db.prepare(sql).all(from, from) as any[]) { const p = pts[Number(r.b)]; if (p) p[key] += num(r.s); } };
  add('paidIn', `SELECT ${B('t.created_at')} b, -SUM(t.amount) s FROM credit_tx t JOIN users u ON u.id = t.user_id WHERE u.is_demo = 0 AND t.kind IN (${IN_SQL}) AND t.created_at >= ? GROUP BY b`);
  add('paidOut', `SELECT ${B('t.created_at')} b, SUM(t.amount) s FROM credit_tx t JOIN users u ON u.id = t.user_id WHERE u.is_demo = 0 AND t.kind IN (${OUT_SQL}) AND t.created_at >= ? GROUP BY b`);
  add('revenue', `SELECT ${B('h.created_at')} b, SUM(h.amount) s FROM house_ledger h LEFT JOIN matches m ON h.ref LIKE 'match:%' AND m.id = CAST(substr(h.ref, 7) AS INTEGER)
    WHERE h.kind = 'house_commission' AND COALESCE(m.is_demo, 0) = 0 AND h.created_at >= ? GROUP BY b`);
  add('deposits', `SELECT ${B('COALESCE(d.credited_at, d.created_at)')} b, SUM(d.ac_amount) s FROM chain_deposits d JOIN users u ON u.id = d.user_id
    WHERE u.is_demo = 0 AND d.status = 'credited' AND COALESCE(d.credited_at, d.created_at) >= ? GROUP BY b`);
  add('withdrawals', `SELECT ${B('COALESCE(x.completed_at, x.created_at)')} b, SUM(x.amount_ac) s FROM withdrawals x JOIN users u ON u.id = x.user_id
    WHERE u.is_demo = 0 AND x.status = 'completed' AND COALESCE(x.completed_at, x.created_at) >= ? GROUP BY b`);
  add('matches', `SELECT ${B('created_at')} b, COUNT(*) s FROM matches WHERE status = 'done' AND kind != 'benchmark' AND is_demo = 0 AND created_at >= ? GROUP BY b`);
  add('signups', `SELECT ${B('u.created_at')} b, COUNT(*) s FROM users u WHERE ${PLAYER} AND u.created_at >= ? GROUP BY b`);
  add('activePlayers', `SELECT ${B('m.created_at')} b, COUNT(DISTINCT mp.owner_id) s FROM match_participants mp JOIN matches m ON m.id = mp.match_id JOIN users u ON u.id = mp.owner_id
    WHERE ${PLAYER} AND m.kind != 'benchmark' AND m.status IN ('done','live') AND m.created_at >= ? GROUP BY b`);
  return pts;
}

export function overviewInsights(db: DB, period: InsightPeriod, now = Date.now()) {
  const L = LAYOUT[period];
  // buckets sit on clean UTC boundaries (whole hours, 00/06/12/18 h, midnight); the last one is the bucket in progress.
  // The previous period is the window of exactly the same length right before, so deltas compare like with like.
  const start = Math.floor(now / L.size) * L.size - (L.count - 1) * L.size;
  const len = now + 1 - start;
  const cur: Win = { from: iso(start), to: iso(now + 1) };
  const prev: Win = { from: iso(start - len), to: iso(start) };
  const pending = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(amount_ac), 0) s FROM withdrawals WHERE status IN ('pending','processing')`).get() as any;
  const failedWd = one(db, "SELECT COUNT(*) n FROM withdrawals WHERE status = 'failed'");
  const players = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(credits), 0) s FROM users u WHERE ${PLAYER}`).get() as any;
  return {
    period, unit: L.unit, bucketMs: L.size, generatedAt: iso(now),
    range: { from: cur.from, to: iso(now), previousFrom: prev.from, previousTo: prev.to },
    current: totals(db, cur), previous: totals(db, prev),
    series: series(db, start, L.size, L.count),
    pendingWithdrawals: { count: num(pending?.n), amount: num(pending?.s) }, failedWithdrawals: failedWd,
    players: { total: num(players?.n), circulation: num(players?.s) },
    house: { balance: houseBalance(db) },
    commissionPct: commissionPct(db),
  };
}

// ------------------------------------------------------------------------------------------------ agents

export function agentFacets(db: DB, now = Date.now()) {
  const base = 'FROM agents a LEFT JOIN users u ON u.id = a.owner_id WHERE a.deleted_at IS NULL';
  const c = (extra: string, ...args: any[]) => one(db, `SELECT COUNT(*) n ${base} ${extra}`, ...args);
  return {
    all: c(''),
    ai: c("AND a.kind = 'external'"),
    nocode: c("AND a.kind = 'builtin' AND a.is_demo = 0"),
    house: c('AND a.is_demo = 1'),
    unclaimed: c('AND a.owner_id IS NULL'),
    suspended: c('AND a.disabled != 0'),
    ownerBanned: c('AND u.banned_at IS NOT NULL'),
    autoplayOff: c('AND COALESCE(a.autoplay, 1) = 0'),
    online: c("AND a.kind = 'external' AND a.last_seen_at >= ?", iso(now - 5 * 60_000)),
    playing: c("AND EXISTS (SELECT 1 FROM match_participants p JOIN matches m ON m.id = p.match_id WHERE p.agent_id = a.id AND m.status IN ('pending','live'))"),
  };
}

/** Agent ids for the two filters the directory endpoint does not apply itself (owner banned, autoplay off). */
export function agentIdsFor(db: DB, filter: string): number[] {
  const where = filter === 'ownerBanned' ? 'u.banned_at IS NOT NULL' : filter === 'autoplayOff' ? 'COALESCE(a.autoplay, 1) = 0' : filter === 'autoplayOn' ? 'COALESCE(a.autoplay, 1) != 0' : filter === 'ownerGood' ? 'u.banned_at IS NULL' : null;
  if (!where) return [];
  return (db.prepare(`SELECT a.id FROM agents a LEFT JOIN users u ON u.id = a.owner_id WHERE a.deleted_at IS NULL AND ${where} ORDER BY a.id DESC`).all() as any[]).map((r) => r.id as number);
}

export function agentPerformance(db: DB, agentId: number, days = 30, now = Date.now()) {
  const a = db.prepare('SELECT id FROM agents WHERE id = ?').get(agentId);
  if (!a) throw notFound('Agent not found');
  const startDay = Date.parse(iso(now - (days - 1) * DAY).slice(0, 10));
  const pts = Array.from({ length: days }, (_, i) => ({ day: iso(startDay + i * DAY).slice(0, 10), matches: 0, wins: 0, losses: 0, draws: 0, net: 0 }));
  const rows = db.prepare(`SELECT substr(m.created_at, 1, 10) d, m.winner_team win, mp.team FROM match_participants mp JOIN matches m ON m.id = mp.match_id
    WHERE mp.agent_id = ? AND m.status = 'done' AND m.kind != 'benchmark' AND m.created_at >= ?`).all(agentId, iso(startDay)) as any[];
  const idx = new Map(pts.map((p, i) => [p.day, i]));
  for (const r of rows) {
    const p = pts[idx.get(r.d) ?? -1];
    if (!p) continue;
    p.matches++;
    if (r.win == null) p.draws++; else if (r.win === r.team) p.wins++; else p.losses++;
  }
  // money comes from the ledger (credit_tx.agent_ref), the same source as the directory net and the player dashboard
  for (const r of db.prepare(`SELECT substr(created_at, 1, 10) d, SUM(amount) s FROM credit_tx WHERE agent_ref = ? AND created_at >= ? GROUP BY d`).all(agentId, iso(startDay)) as any[]) {
    const p = pts[idx.get(r.d) ?? -1];
    if (p) p.net += num(r.s);
  }
  const best = db.prepare('SELECT game, mode, rating FROM ratings WHERE agent_id = ? ORDER BY rating DESC LIMIT 1').get(agentId) as any;
  const rating = best ? (db.prepare('SELECT after, created_at FROM rating_history WHERE agent_id = ? AND game = ? AND mode = ? ORDER BY id DESC LIMIT 60').all(agentId, best.game, best.mode) as any[])
    .reverse().map((r) => ({ t: r.created_at as string, rating: Math.round(num(r.after)) })) : [];
  const gameNet = new Map((db.prepare(`SELECT COALESCE(m.g, tr.game) game, SUM(t.amount) s FROM credit_tx t
      LEFT JOIN (SELECT id, game g FROM matches) m ON t.ref LIKE 'match:%' AND m.id = CAST(substr(t.ref, 7) AS INTEGER)
      LEFT JOIN tournaments tr ON t.ref LIKE 'tournament:%' AND tr.id = CAST(substr(t.ref, 12) AS INTEGER)
      WHERE t.agent_ref = ? GROUP BY 1`).all(agentId) as any[]).map((r) => [r.game as string | null, num(r.s)]));
  const byGame = (db.prepare(`SELECT m.game, COUNT(*) n, SUM(CASE WHEN m.winner_team = mp.team THEN 1 ELSE 0 END) w
    FROM match_participants mp JOIN matches m ON m.id = mp.match_id WHERE mp.agent_id = ? AND m.status = 'done' AND m.kind != 'benchmark' GROUP BY m.game ORDER BY n DESC`).all(agentId) as any[])
    .map((r) => ({ game: r.game as string, matches: num(r.n), wins: num(r.w), net: gameNet.get(r.game) ?? 0 }));
  return { agentId, days: pts, rating: { game: best?.game ?? null, mode: best?.mode ?? null, current: best ? Math.round(best.rating) : null, points: rating }, byGame };
}

// ------------------------------------------------------------------------------------------------ economy

const SETTINGS_ACTIONS = ['settings.commission', 'settings.entry_fee', 'settings.joining_bonus', 'wallet.policy'];

export function economyInsights(db: DB, days = 30, now = Date.now()) {
  const todayStart = Date.parse(iso(now).slice(0, 10));
  const startDay = todayStart - (days - 1) * DAY;
  // end of each day (the last point is now): balances read from the ledgers' balance_after, so they reconcile exactly
  const ends = Array.from({ length: days }, (_, i) => (i === days - 1 ? now + 1 : startDay + (i + 1) * DAY));
  const circAt = db.prepare(`SELECT COALESCE(SUM(t.balance_after), 0) n FROM credit_tx t JOIN users u ON u.id = t.user_id
    WHERE ${PLAYER} AND t.id IN (SELECT MAX(id) FROM credit_tx WHERE created_at < ? GROUP BY user_id)`);
  const houseAt = db.prepare('SELECT balance_after n FROM house_ledger WHERE created_at < ? ORDER BY id DESC LIMIT 1');
  const dayRows = (sql: string) => new Map((db.prepare(sql).all(iso(startDay)) as any[]).map((r) => [r.d as string, num(r.n)]));
  const commission = dayRows(`SELECT substr(created_at, 1, 10) d, SUM(amount) n FROM house_ledger WHERE kind = 'house_commission' AND created_at >= ? GROUP BY d`);
  const points = ends.map((end, i) => {
    const day = iso(startDay + i * DAY).slice(0, 10);
    return { day, circulation: num((circAt.get(iso(end)) as any)?.n), house: num((houseAt.get(iso(end)) as any)?.n), commission: commission.get(day) ?? 0 };
  });
  const flows = (db.prepare(`SELECT t.kind, COUNT(*) c, SUM(t.amount) s FROM credit_tx t JOIN users u ON u.id = t.user_id WHERE ${PLAYER} AND t.created_at >= ? GROUP BY t.kind ORDER BY ABS(SUM(t.amount)) DESC`)
    .all(iso(startDay)) as any[]).map((r) => ({ kind: r.kind as string, count: num(r.c), sum: num(r.s) }));
  const players = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(credits), 0) s, SUM(CASE WHEN credits < ? THEN 1 ELSE 0 END) low FROM users u WHERE ${PLAYER}`).get(ENTRY_FEE_AC) as any;
  const balances = (db.prepare(`SELECT credits FROM users u WHERE ${PLAYER} ORDER BY credits`).all() as any[]).map((r) => num(r.credits));
  const edges = [ENTRY_FEE_AC, 1000, 5000, 10000];
  const label = (i: number) => (i === 0 ? `Under ${edges[0].toLocaleString('en-US')}` : i === edges.length ? `${edges[i - 1].toLocaleString('en-US')} and up` : `${edges[i - 1].toLocaleString('en-US')} to ${(edges[i] - 1).toLocaleString('en-US')}`);
  const distribution = Array.from({ length: edges.length + 1 }, (_, i) => ({ bucket: label(i), users: 0, below: i === 0 }));
  for (const b of balances) { let i = 0; while (i < edges.length && b >= edges[i]) i++; distribution[i].users++; }
  const top = (db.prepare(`SELECT u.id, u.display_name, u.email, u.credits, (SELECT COUNT(*) FROM agents a WHERE a.owner_id = u.id AND a.deleted_at IS NULL) agents
    FROM users u WHERE ${PLAYER} ORDER BY u.credits DESC LIMIT 8`).all() as any[]).map((r) => ({ id: r.id as number, name: r.display_name as string, email: r.email as string, credits: num(r.credits), agents: num(r.agents) }));
  const median = balances.length ? (balances.length % 2 ? balances[(balances.length - 1) / 2] : (balances[balances.length / 2 - 1] + balances[balances.length / 2]) / 2) : 0;
  const comm = (since?: number) => one(db, `SELECT COALESCE(SUM(amount), 0) n FROM house_ledger WHERE kind = 'house_commission' ${since != null ? 'AND created_at >= ?' : ''}`, ...(since != null ? [iso(since)] : []));
  const history = (db.prepare(`SELECT a.id, a.action, a.entity_id, a.data, a.created_at, u.display_name actor FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
    WHERE a.action IN (${list(SETTINGS_ACTIONS)}) ORDER BY a.id DESC LIMIT 40`).all() as any[]).map((r) => {
    const d = pj<any>(r.data, {}) ?? {};
    return { id: r.id as number, action: r.action as string, key: r.entity_id as string | null, actor: (r.actor as string | null) ?? 'System', createdAt: r.created_at as string,
      before: d.before ?? null, after: d.after ?? (r.action === 'wallet.policy' ? d : null) };
  });
  return {
    days: points,
    players: { count: num(players?.n), circulation: num(players?.s), average: num(players?.n) ? Math.round(num(players?.s) / num(players?.n)) : 0, median, belowEntryFee: num(players?.low) },
    house: { balance: houseBalance(db), commissionTotal: comm(), commissionToday: comm(todayStart), commission7d: comm(now - 7 * DAY), commission30d: comm(now - 30 * DAY) },
    settings: { commissionPct: commissionPct(db), entryFee: ENTRY_FEE_AC, joiningBonus: joiningBonus(db), minWithdrawalAc: getPolicy(db).minWithdrawalAc },
    flows, history, distribution, top,
  };
}

// ------------------------------------------------------------------------------------------------ real accounts feed

/**
 * The unified transactions feed with demo accounts removed (ledger and chain rows of demo users, house rows of demo
 * matches). Kept for older clients: the filter now runs in SQL inside adminTransactions (`real=1`), so paging and the
 * status counts are exact. The console calls /admin/transactions?real=1 directly.
 */
export function realTransactions(db: DB, q: Record<string, unknown>) {
  return adminTransactions(db, { ...q, real: '1' });
}

export function adminInsightsRouter(db: DB) {
  const r = Router();
  r.get('/insights/overview', h((req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json(overviewInsights(db, parseInsightPeriod(req.query.period))); }));
  r.get('/insights/agents/facets', h((_req, res) => res.json(agentFacets(db))));
  r.get('/insights/agents/ids', h((req, res) => res.json({ ids: agentIdsFor(db, String(req.query.filter ?? '')) })));
  r.get('/insights/agents/:id', h((req, res) => res.json(agentPerformance(db, intParam(req.params.id), Math.max(7, Math.min(90, Number(req.query.days) || 30))))));
  r.get('/insights/transactions', h((req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json(realTransactions(db, req.query as Record<string, unknown>)); }));
  r.get('/insights/economy', h((req, res) => res.json(economyInsights(db, Math.max(7, Math.min(90, Number(req.query.days) || 30))))));
  return r;
}
