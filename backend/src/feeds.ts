/**
 * Transaction feeds: the signed in user's on chain history and unified platform activity, plus the admin merged feed
 * (platform ledger, house ledger, chain deposits and withdrawals) and the per agent detail slices that reuse them.
 *
 * Attribution of a ledger row to an agent comes from its idempotency key (match rows end in the agent id, tournament rows carry
 * `:entry:<agent>` / `:prize:<agent>`) or, for deposits, from the receiving agent wallet. Withdrawals are per user.
 */
import type { Router } from 'express';
import type { DB } from './db.js';
import { requireAuth, userOf } from './auth.js';
import { h } from './util.js';
import { walletConfig } from './wallet/config.js';
import { rawToDecimalString } from './wallet/chain.js';

export type Cluster = 'mainnet' | 'devnet' | 'sim' | null;
export const clusterOf = (): Cluster => {
  const m = walletConfig().mode;
  return m === 'mainnet' || m === 'devnet' || m === 'sim' ? m : null;
};

const lim = (v: unknown, def = 50, max = 200) => Math.max(1, Math.min(max, Number(v) || def));
const likeOf = (q: string) => `%${q.replace(/[%_!]/g, (c) => '!' + c)}%`;
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const num = (v: unknown) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : undefined);
const dec = (raw: string, decimals: number) => Number(rawToDecimalString(BigInt(raw), decimals));
const IDLE_DECIMALS = () => walletConfig().mints.IDLE.decimals;

/** `before` as an ISO timestamp or epoch milliseconds. */
function beforeIso(v: unknown): string | undefined {
  if (v == null || v === '') return undefined;
  const n = Number(v);
  const d = Number.isFinite(n) && n > 1e11 ? new Date(n) : new Date(String(v));
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

const KIND_LABELS: Record<string, string> = {
  signup: 'Joining bonus', agent_bonus: 'Agent bonus', daily: 'Daily bonus', migration_topup: 'Starting balance top up', admin_adjust: 'Admin adjustment',
  match_entry: 'Match entry', match_payout: 'Match payout', match_refund: 'Match refund',
  ranked_entry: 'Ranked entry', ranked_refund: 'Ranked refund', ranked_win: 'Ranked win',
  challenge_stake: 'Challenge stake', challenge_refund: 'Challenge refund', challenge_win: 'Challenge win',
  tournament_entry: 'Tournament entry', tournament_refund: 'Tournament refund', tournament_prize: 'Tournament prize',
  deposit: 'Deposit', withdrawal: 'Withdrawal', withdrawal_refund: 'Withdrawal refund',
};
export const kindLabel = (k: string) => KIND_LABELS[k] ?? k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** SQL for the agent a credit_tx row belongs to (t = credit_tx, d = chain_deposits join). NULL when not agent specific. */
const TX_AGENT = `COALESCE(NULLIF(CASE
  WHEN t.kind IN ('match_entry','match_payout','match_refund') THEN CAST(substr(t.idem_key, length(rtrim(t.idem_key, '0123456789')) + 1) AS INTEGER)
  WHEN t.kind IN ('tournament_entry','tournament_prize','tournament_refund') THEN CAST(substr(t.idem_key, instr(t.idem_key, CASE WHEN t.idem_key LIKE '%:prize:%' THEN ':prize:' ELSE ':entry:' END) + 7) AS INTEGER)
  ELSE 0 END, 0), d.agent_id)`;
const TX_JOINS = `
  LEFT JOIN chain_deposits d ON t.kind = 'deposit' AND d.id = substr(t.ref, 9)
  LEFT JOIN withdrawals w ON t.kind IN ('withdrawal','withdrawal_refund') AND w.id = substr(t.ref, 12)
  LEFT JOIN agents a ON a.id = ${TX_AGENT}
  LEFT JOIN matches m ON t.ref LIKE 'match:%' AND m.id = CAST(substr(t.ref, 7) AS INTEGER)`;

function txItem(t: any, cluster: Cluster) {
  const kind = t.kind as string;
  const sig = (t.d_sig ?? t.w_sig ?? null) as string | null;
  return {
    id: t.id as number, kind, label: kindLabel(kind), amount: t.amount as number, balanceAfter: t.balance_after as number,
    memo: (t.memo ?? '') as string, ref: (t.ref ?? null) as string | null, createdAt: t.created_at as string,
    agentId: (t.agent_id ?? null) as number | null, agentName: (t.agent_name ?? null) as string | null, agentAvatar: (t.agent_avatar ?? null) as string | null,
    matchId: (t.match_id ?? null) as number | null, game: (t.match_game ?? null) as string | null,
    tournamentId: typeof t.ref === 'string' && t.ref.startsWith('tournament:') ? Number(t.ref.slice(11)) || null : null,
    chain: sig ? { signature: sig, cluster } : null,
    status: 'completed' as const, statusGroup: 'settled' as StatusGroup,
  };
}
const TX_COLS = `t.*, a.id agent_id, a.name agent_name, a.avatar agent_avatar, m.id match_id, m.game match_game, d.tx_signature d_sig, w.tx_signature w_sig`;

// ------------------------------------------------------------------------------------------------ chain transactions

export type StatusGroup = "settled" | "pending" | "failed";
const SETTLED = ["credited", "swept", "confirmed", "completed"];
const PENDING = ["detected", "verified", "sweeping", "pending", "requested", "queued", "processing"];
const FAILED = ["failed", "rejected", "declined", "cancelled"];
export const statusGroupOf = (status: string): StatusGroup => (FAILED.includes(status) ? "failed" : PENDING.includes(status) ? "pending" : "settled");
export const parseGroup = (v: unknown): StatusGroup | undefined => (v === "settled" || v === "pending" || v === "failed" ? v : undefined);
const DEP_GROUPS: Record<StatusGroup, string[]> = { settled: ["credited", "swept"], pending: ["detected", "verified", "sweeping"], failed: ["failed", "rejected"] };
const WD_GROUPS: Record<StatusGroup, string[]> = { settled: ["completed"], pending: ["pending", "processing"], failed: ["failed"] };
const inSql = (col: string, vals: string[]) => col + " IN (" + vals.map((v) => "'" + v + "'").join(",") + ")";
const emptyCounts = () => ({ all: 0, settled: 0, pending: 0, failed: 0 });
const finishCounts = (c: ReturnType<typeof emptyCounts>) => ((c.all = c.settled + c.pending + c.failed), c);

interface ChainOpts { userId?: number; agentId?: number; q?: string; limit: number; before?: string; group?: StatusGroup; realOnly?: boolean }
/** Rows of demo accounts are left out of the real accounts view (`col` = the row's user id column). */
const NOT_DEMO = (col: string) => `NOT EXISTS (SELECT 1 FROM users du WHERE du.id = ${col} AND du.is_demo = 1)`;

/** Counts per status group for the chain feed (every filter except status and paging). */
export function chainCounts(db: DB, o: { userId?: number; agentId?: number; q?: string; parts?: { dep: boolean; sweep: boolean; wd: boolean }; realOnly?: boolean }) {
  const parts = o.parts ?? { dep: true, sweep: true, wd: true };
  const c = emptyCounts();
  const dw: string[] = [];
  const da: any[] = [];
  if (o.realOnly) dw.push(NOT_DEMO('d.user_id'));
  if (o.userId) (dw.push("d.user_id = ?"), da.push(o.userId));
  if (o.agentId) (dw.push("d.agent_id = ?"), da.push(o.agentId));
  if (o.q) (dw.push("(d.tx_signature LIKE ? ESCAPE '!' OR d.address LIKE ? ESCAPE '!' OR d.source_address LIKE ? ESCAPE '!')"), da.push(likeOf(o.q), likeOf(o.q), likeOf(o.q)));
  const w = dw.length ? "WHERE " + dw.join(" AND ") : "";
  if (parts.dep) for (const r of db.prepare("SELECT d.status s, COUNT(*) n FROM chain_deposits d " + w + " GROUP BY d.status").all(...da) as any[]) c[(Object.keys(DEP_GROUPS) as StatusGroup[]).find((g) => DEP_GROUPS[g].includes(r.s)) ?? "pending"] += r.n;
  if (parts.sweep) for (const r of db.prepare("SELECT d.swept_at IS NOT NULL done, COUNT(*) n FROM chain_deposits d " + (w ? w + " AND" : "WHERE") + " d.sweep_signature IS NOT NULL GROUP BY done").all(...da) as any[]) c[r.done ? "settled" : "pending"] += r.n;
  if (!o.agentId && parts.wd) {
    const ww: string[] = [];
    const wa: any[] = [];
    if (o.realOnly) ww.push(NOT_DEMO('w.user_id'));
    if (o.userId) (ww.push("w.user_id = ?"), wa.push(o.userId));
    if (o.q) (ww.push("(w.tx_signature LIKE ? ESCAPE '!' OR w.destination LIKE ? ESCAPE '!')"), wa.push(likeOf(o.q), likeOf(o.q)));
    for (const r of db.prepare("SELECT w.status s, COUNT(*) n FROM withdrawals w " + (ww.length ? "WHERE " + ww.join(" AND ") : "") + " GROUP BY w.status").all(...wa) as any[]) c[(Object.keys(WD_GROUPS) as StatusGroup[]).find((g) => WD_GROUPS[g].includes(r.s)) ?? "pending"] += r.n;
  }
  return finishCounts(c);
}

/** Deposits, sweeps and withdrawals, newest first. Withdrawals belong to the user, never to one agent. */
export function chainTransactions(db: DB, o: ChainOpts) {
  const cluster = clusterOf();
  const dec9 = IDLE_DECIMALS();
  const items: any[] = [];
  const dw: string[] = [];
  const da: any[] = [];
  if (o.realOnly) dw.push(NOT_DEMO('d.user_id'));
  if (o.userId) (dw.push('d.user_id = ?'), da.push(o.userId));
  if (o.agentId) (dw.push('d.agent_id = ?'), da.push(o.agentId));
  if (o.q) (dw.push("(d.tx_signature LIKE ? ESCAPE '!' OR d.address LIKE ? ESCAPE '!' OR d.source_address LIKE ? ESCAPE '!')"), da.push(likeOf(o.q), likeOf(o.q), likeOf(o.q)));
  const baseNoGroup = dw.slice();
  if (o.group) dw.push(inSql('d.status', DEP_GROUPS[o.group]));
  const base = dw.length ? `WHERE ${dw.join(' AND ')}` : '';
  const sel = `SELECT d.*, a.name agent_name, a.avatar agent_avatar, u.display_name user_name FROM chain_deposits d LEFT JOIN agents a ON a.id = d.agent_id LEFT JOIN users u ON u.id = d.user_id`;
  const deps = db.prepare(`${sel} ${base}${o.before ? `${base ? ' AND' : 'WHERE'} d.created_at < ?` : ''} ORDER BY d.created_at DESC LIMIT ?`).all(...da, ...(o.before ? [o.before] : []), o.limit + 1) as any[];
  for (const d of deps) {
    const bad = d.status === 'rejected' || d.status === 'failed';
    items.push({
      id: d.id, kind: 'deposit', direction: 'in', asset: d.asset, amount: dec(d.raw_amount, d.decimals), acAmount: bad ? 0 : d.ac_amount ?? 0,
      usdValue: d.usd_value != null ? Number(d.usd_value) : null, status: d.status, signature: d.tx_signature, address: d.source_address ?? d.address, walletAddress: d.address,
      agentId: d.agent_id ?? null, agentName: d.agent_name ?? null, agentAvatar: d.agent_avatar ?? null, userId: d.user_id, userName: d.user_name ?? null,
      createdAt: d.created_at, confirmedAt: d.credited_at ?? d.verified_at ?? null, memo: d.rejection_reason ?? (bad ? d.last_error : null) ?? undefined,
    });
  }
  const swWhere = [...baseNoGroup, 'd.sweep_signature IS NOT NULL'];
  if (o.group === 'settled') swWhere.push('d.swept_at IS NOT NULL');
  if (o.group === 'pending') swWhere.push('d.swept_at IS NULL');
  if (o.before) swWhere.push('COALESCE(d.swept_at, d.created_at) < ?');
  const sw = o.group === 'failed' ? [] : db.prepare(`${sel} WHERE ${swWhere.join(' AND ')} ORDER BY COALESCE(d.swept_at, d.created_at) DESC LIMIT ?`)
    .all(...da, ...(o.before ? [o.before] : []), o.limit + 1) as any[];
  for (const d of sw) {
    items.push({
      id: `${d.id}:sweep`, kind: 'sweep', direction: 'out', asset: d.asset, amount: dec(d.swept_raw ?? d.raw_amount, d.decimals), acAmount: 0, usdValue: null,
      status: d.swept_at ? 'confirmed' : 'pending', signature: d.sweep_signature, address: d.address, walletAddress: d.address,
      agentId: d.agent_id ?? null, agentName: d.agent_name ?? null, agentAvatar: d.agent_avatar ?? null, userId: d.user_id, userName: d.user_name ?? null,
      createdAt: d.swept_at ?? d.created_at, confirmedAt: d.swept_at ?? null, memo: 'Moved to the platform treasury',
    });
  }
  if (!o.agentId) {
    const ww: string[] = [];
    const wa: any[] = [];
    if (o.realOnly) ww.push(NOT_DEMO('w.user_id'));
    if (o.userId) (ww.push('w.user_id = ?'), wa.push(o.userId));
    if (o.before) (ww.push('w.created_at < ?'), wa.push(o.before));
    if (o.group) ww.push(inSql('w.status', WD_GROUPS[o.group]));
    if (o.q) (ww.push("(w.tx_signature LIKE ? ESCAPE '!' OR w.destination LIKE ? ESCAPE '!')"), wa.push(likeOf(o.q), likeOf(o.q)));
    const ws = db.prepare(`SELECT w.*, u.display_name user_name FROM withdrawals w LEFT JOIN users u ON u.id = w.user_id ${ww.length ? 'WHERE ' + ww.join(' AND ') : ''} ORDER BY w.created_at DESC LIMIT ?`).all(...wa, o.limit + 1) as any[];
    for (const w of ws) {
      items.push({
        id: w.id, kind: 'withdrawal', direction: 'out', asset: 'IDLE', amount: dec(w.amount_raw, dec9), acAmount: w.status === 'failed' ? 0 : -w.amount_ac, usdValue: null,
        status: w.status, signature: w.tx_signature ?? null, address: w.destination, walletAddress: null, agentId: null, agentName: null, userId: w.user_id, userName: w.user_name ?? null,
        createdAt: w.created_at, confirmedAt: w.completed_at ?? null, memo: w.note ?? undefined,
      });
    }
  }
  items.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : String(a.id) < String(b.id) ? 1 : -1));
  const page = items.slice(0, o.limit).map((i) => ({ ...i, statusGroup: statusGroupOf(i.status) }));
  return { cluster, items: page, nextBefore: items.length > o.limit ? page[page.length - 1].createdAt : null };
}

/** Lifetime on chain totals (not just the returned page). */
export function chainTotals(db: DB, o: { userId?: number; agentId?: number } = {}) {
  const dw = o.agentId ? 'agent_id = ?' : o.userId ? 'user_id = ?' : '1 = 1';
  const arg = o.agentId ?? o.userId;
  const args = arg ? [arg] : [];
  const dep = db.prepare(`SELECT COALESCE(SUM(CASE WHEN status = 'credited' THEN ac_amount END), 0) s, COALESCE(SUM(CASE WHEN status IN ('detected','verified','sweeping','swept') THEN 1 ELSE 0 END), 0) p FROM chain_deposits WHERE ${dw}`).get(...args) as any;
  const wd = o.agentId ? { s: 0, p: 0 } : (db.prepare(`SELECT COALESCE(SUM(CASE WHEN status = 'completed' THEN amount_ac END), 0) s, COALESCE(SUM(CASE WHEN status IN ('pending','processing') THEN 1 ELSE 0 END), 0) p FROM withdrawals WHERE ${o.userId ? 'user_id = ?' : '1 = 1'}`).get(...(o.userId ? [o.userId] : [])) as any);
  return { depositedAc: dep.s as number, withdrawnAc: wd.s as number, pending: (dep.p + wd.p) as number };
}

// ------------------------------------------------------------------------------------------------ activity

interface ActivityOpts { userId?: number; agentId?: number; kinds?: string[]; limit: number; before?: number }

export function userActivity(db: DB, o: ActivityOpts & { userId: number; group?: StatusGroup }) {
  const cluster = clusterOf();
  if (o.group && o.group !== 'settled') return { items: [] as ReturnType<typeof txItem>[], nextBefore: null };
  const where = ['t.user_id = ?'];
  const args: any[] = [o.userId];
  if (o.kinds?.length) (where.push(`t.kind IN (${o.kinds.map(() => '?').join(',')})`), args.push(...o.kinds));
  if (o.agentId) (where.push(`${TX_AGENT} = ?`), args.push(o.agentId));
  if (o.before) (where.push('t.id < ?'), args.push(o.before));
  const rows = db.prepare(`SELECT ${TX_COLS} FROM credit_tx t ${TX_JOINS} WHERE ${where.join(' AND ')} ORDER BY t.id DESC LIMIT ?`).all(...args, o.limit + 1) as any[];
  const page = rows.slice(0, o.limit);
  return { items: page.map((t) => txItem(t, cluster)), nextBefore: rows.length > o.limit ? (page[page.length - 1].id as number) : null };
}

export function activitySummary(db: DB, userId: number, f: { kinds?: string[]; agentId?: number } = {}) {
  const cw = ['t.user_id = ?'];
  const ca: any[] = [userId];
  if (f.kinds?.length) (cw.push(`t.kind IN (${f.kinds.map(() => '?').join(',')})`), ca.push(...f.kinds));
  if (f.agentId) (cw.push(`${TX_AGENT} = ?`), ca.push(f.agentId));
  const all = (db.prepare(`SELECT COUNT(*) n FROM credit_tx t ${TX_JOINS} WHERE ${cw.join(' AND ')}`).get(...ca) as any).n as number;
  const tot = db.prepare('SELECT COUNT(*) n, COALESCE(SUM(CASE WHEN amount > 0 THEN amount END), 0) i, COALESCE(SUM(CASE WHEN amount < 0 THEN -amount END), 0) o FROM credit_tx WHERE user_id = ?').get(userId) as any;
  const by = db.prepare(
    `SELECT a.id agent_id, a.name, COALESCE(SUM(t.amount), 0) net,
       SUM(CASE WHEN t.kind IN ('match_payout','tournament_prize') THEN 1 ELSE 0 END) wins,
       SUM(CASE WHEN t.kind IN ('match_entry','tournament_entry') THEN 1 ELSE 0 END) entries
     FROM credit_tx t ${TX_JOINS}
     WHERE t.user_id = ? AND a.id IS NOT NULL AND t.kind IN ('match_entry','match_payout','match_refund','tournament_entry','tournament_prize','tournament_refund')
     GROUP BY a.id ORDER BY net DESC`).all(userId) as any[];
  return {
    inflow: tot.i as number, outflow: tot.o as number, net: (tot.i - tot.o) as number, count: tot.n as number,
    counts: { all, settled: all, pending: 0, failed: 0 },
    byAgent: by.map((b) => ({ agentId: b.agent_id as number, name: b.name as string, net: b.net as number, wins: b.wins as number, entries: b.entries as number })),
  };
}

export function registerUserFeeds(r: Router, db: DB) {
  r.get('/me/chain-transactions', requireAuth, h((req, res) => {
    const u = userOf(req);
    const out = chainTransactions(db, { userId: u.id, limit: lim(req.query.limit), before: beforeIso(req.query.before), group: parseGroup(req.query.status) });
    res.json({ cluster: out.cluster, items: out.items, totals: chainTotals(db, { userId: u.id }), summary: { counts: chainCounts(db, { userId: u.id }) }, nextBefore: out.nextBefore });
  }));
  r.get('/me/activity', requireAuth, h((req, res) => {
    const u = userOf(req);
    const kinds = str(req.query.kind)?.split(',').map((k) => k.trim()).filter(Boolean);
    const out = userActivity(db, { userId: u.id, kinds, agentId: num(req.query.agent ?? req.query.agentId), limit: lim(req.query.limit), before: num(req.query.before), group: parseGroup(req.query.status) });
    const agentId = num(req.query.agent ?? req.query.agentId);
    res.json({ items: out.items, nextBefore: out.nextBefore, summary: activitySummary(db, u.id, { kinds, agentId }) });
  }));
}

// ------------------------------------------------------------------------------------------------ admin merged feed

/** Money players pay into the platform (entry fees) and money the platform pays back (prizes, refunds). */
export const PAY_IN_KINDS = ['match_entry', 'tournament_entry', 'ranked_entry', 'challenge_stake'];
export const PAY_OUT_KINDS = ['match_payout', 'match_refund', 'tournament_prize', 'tournament_refund', 'ranked_win', 'ranked_refund', 'challenge_win', 'challenge_refund'];
/** Feed direction filter: pay-ins are entry fees and deposits, pay-outs are prizes, refunds and withdrawals. */
export const DIR_KINDS: Record<'in' | 'out', string[]> = {
  in: [...PAY_IN_KINDS, 'deposit', 'chain_deposit'],
  out: [...PAY_OUT_KINDS, 'withdrawal', 'chain_withdrawal'],
};

/** Platform ledger + house ledger + chain deposits/withdrawals, newest first, with global totals. */
export function adminTransactions(db: DB, q: Record<string, unknown>) {
  const cluster = clusterOf();
  const limit = lim(q.limit);
  const before = beforeIso(q.before);
  const dir = q.dir === 'in' || q.dir === 'out' ? q.dir : undefined;
  let kinds = str(q.kind)?.split(',').map((k) => k.trim()).filter(Boolean);
  if (dir) {
    kinds = (kinds?.length ? kinds : DIR_KINDS[dir]).filter((k) => DIR_KINDS[dir].includes(k));
    if (!kinds.length) kinds = ['__none__'];
  }
  const game = str(q.game);
  const agentId = num(q.agent);
  const userId = num(q.user);
  const text = str(q.q);
  const group = parseGroup(q.status);
  // real accounts only: ledger and chain rows of demo users and house rows of demo matches are filtered in SQL, so paging and counts stay exact
  const realOnly = q.real === '1' || q.real === 'true' || q.real === true;
  // the house bank has its own feed (admin House section): scope=house shows only house rows, every other request none
  const scope = str(q.scope) === 'house' ? 'house' : 'users';
  const items: any[] = [];
  const counts = emptyCounts();

  // platform ledger (real accounts)
  if (scope === 'users') {
    const where: string[] = [];
    const args: any[] = [];
    if (realOnly) where.push('u.is_demo = 0');
    if (kinds?.length) (where.push(`t.kind IN (${kinds.map(() => '?').join(',')})`), args.push(...kinds));
    if (userId) (where.push('t.user_id = ?'), args.push(userId));
    if (agentId) (where.push(`${TX_AGENT} = ?`), args.push(agentId));
    if (game) (where.push('m.game = ?'), args.push(game));
    const textAt = where.length;
    if (text) (where.push("(t.memo LIKE ? ESCAPE '!' OR t.ref = ? OR u.display_name LIKE ? ESCAPE '!' OR u.email LIKE ? ESCAPE '!' OR a.name LIKE ? ESCAPE '!' OR d.tx_signature = ? OR w.tx_signature = ?)"), args.push(likeOf(text), text, likeOf(text), likeOf(text), likeOf(text), text, text));
    void textAt;
    counts.settled += (db.prepare(`SELECT COUNT(*) n FROM credit_tx t JOIN users u ON u.id = t.user_id ${TX_JOINS} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`).get(...args) as any).n;
    if (before) (where.push('t.created_at < ?'), args.push(before));
    const rows = (group && group !== 'settled') ? [] : db.prepare(`SELECT ${TX_COLS}, u.display_name user_name FROM credit_tx t JOIN users u ON u.id = t.user_id ${TX_JOINS} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY t.created_at DESC, t.id DESC LIMIT ?`).all(...args, limit + 1) as any[];
    for (const t of rows) {
      const it = txItem(t, cluster);
      items.push({ id: `ledger:${t.id}`, source: 'ledger', kind: it.kind, label: it.label, userId: t.user_id, userName: t.user_name, agentId: it.agentId, agentName: it.agentName, agentAvatar: it.agentAvatar, tournamentId: it.tournamentId, amount: it.amount, balanceAfter: it.balanceAfter,
        status: 'completed', statusGroup: 'settled', signature: it.chain?.signature ?? null, cluster, memo: it.memo, ref: it.ref, matchId: it.matchId, game: it.game, createdAt: it.createdAt });
    }
  }
  // house ledger (no user)
  if (scope === 'house' && !userId) {
    const HA = `(SELECT mp.agent_id FROM match_participants mp WHERE h.ref LIKE 'match:%' AND mp.match_id = CAST(substr(h.ref, 7) AS INTEGER) AND mp.slot = CAST(substr(h.idem_key, length(rtrim(h.idem_key, '0123456789')) + 1) AS INTEGER) LIMIT 1)`;
    const where: string[] = [];
    const args: any[] = [];
    if (realOnly) where.push('COALESCE(hm.is_demo, 0) = 0');
    if (kinds?.length) (where.push(`h.kind IN (${kinds.map(() => '?').join(',')})`), args.push(...kinds));
    if (agentId) (where.push(`${HA} = ?`), args.push(agentId));
    if (game) (where.push('hm.game = ?'), args.push(game));
    if (text) (where.push("(h.memo LIKE ? ESCAPE '!' OR h.ref = ? OR a.name LIKE ? ESCAPE '!')"), args.push(likeOf(text), text, likeOf(text)));
    const HM = `LEFT JOIN matches hm ON h.ref LIKE 'match:%' AND hm.id = CAST(substr(h.ref, 7) AS INTEGER)`;
    counts.settled += (db.prepare(`SELECT COUNT(*) n FROM house_ledger h LEFT JOIN agents a ON a.id = ${HA} ${HM} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`).get(...args) as any).n;
    if (before) (where.push('h.created_at < ?'), args.push(before));
    const rows = (group && group !== 'settled') ? [] : db.prepare(`SELECT h.*, a.id agent_id, a.name agent_name, a.avatar agent_avatar, hm.game match_game FROM house_ledger h LEFT JOIN agents a ON a.id = ${HA} ${HM} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY h.created_at DESC, h.id DESC LIMIT ?`).all(...args, limit + 1) as any[];
    // a house stake names the house agent that sat in the seat (house:entry|payout|refund:<match>:<slot>)
    const seatName = db.prepare('SELECT name FROM match_participants WHERE match_id = ? AND slot = ?');
    for (const t of rows) {
      const seat = /^house:(?:entry|payout|refund):(\d+):(\d+)$/.exec(String(t.idem_key ?? ''));
      const botName = seat ? ((seatName.get(Number(seat[1]), Number(seat[2])) as { name: string } | undefined)?.name ?? null) : null;
      items.push({ id: `house:${t.id}`, source: 'house', kind: t.kind, label: kindLabel(String(t.kind).replace(/^house_/, '')), userId: null, userName: 'House', agentId: t.agent_id ?? null, agentName: t.agent_name ?? botName, agentAvatar: t.agent_avatar ?? null, amount: t.amount, balanceAfter: t.balance_after,
        status: 'completed', statusGroup: 'settled', signature: null, cluster, memo: t.memo ?? '', ref: t.ref ?? null, matchId: typeof t.ref === 'string' && t.ref.startsWith('match:') ? Number(t.ref.slice(6)) || null : null, game: t.match_game ?? null, createdAt: t.created_at });
    }
  }
  // chain
  const wantK = (k: string) => !kinds?.length || kinds.includes(k);
  const parts = { dep: wantK('chain_deposit'), sweep: wantK('chain_sweep'), wd: wantK('chain_withdrawal') };
  const wantChain = scope === 'users' && !game && (parts.dep || parts.sweep || parts.wd);
  if (wantChain) {
    const cc = chainCounts(db, { userId, agentId, q: text, parts, realOnly });
    counts.settled += cc.settled; counts.pending += cc.pending; counts.failed += cc.failed;
    const c = chainTransactions(db, { userId, agentId, q: text, limit, before, group, realOnly });
    for (const t of c.items) {
      const k = kinds?.length ? `chain_${t.kind}` : null;
      if (k && !kinds!.includes(k)) continue;
      items.push({ id: `chain:${t.id}`, source: 'chain', kind: `chain_${t.kind}`, label: t.kind === 'deposit' ? 'On chain deposit' : t.kind === 'withdrawal' ? 'On chain withdrawal' : 'Sweep to treasury',
        userId: t.userId, userName: t.userName, agentId: t.agentId, agentName: t.agentName, agentAvatar: (t as any).agentAvatar ?? null, amount: t.acAmount, balanceAfter: null, asset: t.asset, assetAmount: t.amount, usdValue: t.usdValue,
        status: t.status, statusGroup: t.statusGroup, signature: t.signature, cluster, address: t.address, memo: t.memo ?? '', ref: null, matchId: null, game: null, createdAt: t.createdAt });
    }
  }
  items.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.id < b.id ? 1 : -1));
  const page = items.slice(0, limit);
  return { cluster, items: page, nextBefore: items.length > limit ? page[page.length - 1].createdAt : null, realOnly, summary: { ...adminTxSummary(db), counts: finishCounts(counts) } };
}

export function adminTxSummary(db: DB) {
  const led = db.prepare("SELECT COALESCE(SUM(CASE WHEN t.amount > 0 THEN t.amount END), 0) i, COALESCE(SUM(CASE WHEN t.amount < 0 THEN -t.amount END), 0) o FROM credit_tx t JOIN users u ON u.id = t.user_id WHERE u.is_demo = 0").get() as any;
  const house = (db.prepare('SELECT COALESCE(SUM(amount), 0) s FROM house_ledger').get() as any).s as number;
  const c = chainTotals(db);
  return { inflow: led.i as number, outflow: led.o as number, houseNet: house, onchainDeposited: c.depositedAc, onchainWithdrawn: c.withdrawnAc, pending: c.pending };
}

/** Last N ledger rows attributed to one agent (used by the admin agent detail). */
export function agentTransactions(db: DB, agentId: number, limit = 30) {
  const cluster = clusterOf();
  const rows = db.prepare(`SELECT ${TX_COLS} FROM credit_tx t ${TX_JOINS} WHERE ${TX_AGENT} = ? ORDER BY t.id DESC LIMIT ?`).all(agentId, limit) as any[];
  return rows.map((t) => txItem(t, cluster));
}
