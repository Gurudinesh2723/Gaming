/** Admin finance API, mounted at /api/admin/finance behind requireRole('admin'). Roles: finance_view (read), finance_config (write). */
import { Router } from 'express';
import { z } from 'zod';
import type { DB } from '../db.js';
import { audit } from '../db.js';
import { userOf } from '../auth.js';
import { h, HttpError, parse } from '../util.js';
import { getChain } from '../wallet/chain.js';
import { walletConfig } from '../wallet/config.js';
import { MAX_COMMISSION_BPS, clearConfig, configHistory, listConfig, setConfig } from './config.js';
import { agentAttribution, balanceBuckets } from './buckets.js';
import { assertNoSettlementHold, getHold, releaseHold, reconcile, runReconciliation } from './reconcile.js';
import { commissionSummary, listSettlements, settleRevenue, syncRevenueSettlements } from './revenue.js';
import { FINANCE_ROLES, requireFinanceRole } from './roles.js';
import { approveRequest, approvalRow, approvalDto, commissionNeedsApproval, getApprovalPolicy, listApprovals, loosens, rejectRequest, requestApproval, roleGrantNeedsApproval, settleNeedsApproval, writeApprovalPolicy, APPROVAL_POLICY_DEFAULTS } from './approvals.js';
import { assertNotPaused, getPause, liftPause, setPause } from './pause.js';
import { ensureMemoSchema } from './memo/schema.js';
import { memoStats, reconcileMemos } from './memo/outbox.js';
import { platformPosition } from '../wallet/transfers.js';
import { withdrawalDto } from '../wallet/withdrawals.js';
import { explorerTx } from './service.js';
import { midearthProgramId } from '../wallet/midearthCore.js';
import { treasuryAddress } from '../wallet/keys.js';

const lim = (v: unknown, def = 50) => Math.max(1, Math.min(500, Number(v) || def));

export function financeAdminRouter(db: DB): Router {
  const r = Router();
  const view = requireFinanceRole(db, 'finance_view');
  const config = requireFinanceRole(db, 'finance_config');
  const exec = requireFinanceRole(db, 'treasury_exec');
  const pauseRole = requireFinanceRole(db, 'pause');
  /** 202 with the pending request: the action did NOT run, a second admin must approve it. */
  const needsSecond = (res: any, approval: unknown) => res.status(202).json({ approvalRequired: true, approval, message: 'Waiting for a second admin to approve. Nothing has run yet.' });
  const actor = (req: any) => userOf(req).id as number;

  r.get('/summary', view, h((_req, res) => {
    syncRevenueSettlements(db);
    res.json({ commission: commissionSummary(db), hold: getHold(db), pause: getPause(db), pendingApprovals: (listApprovals(db, 'pending') as any[]).length, config: listConfig(db), lastRun: db.prepare('SELECT id, status, hold_set AS holdSet, created_at AS createdAt FROM reconciliation_runs ORDER BY id DESC LIMIT 1').get() ?? null });
  }));

  /** Treasury overview: on chain position (when the wallet is on), liabilities, commission, memo outbox and the settlement hold. */
  r.get('/treasury', view, h(async (_req, res) => {
    syncRevenueSettlements(db);
    const c = walletConfig();
    const one = (sql: string) => Number((db.prepare(sql).get() as any).s ?? 0);
    let position: unknown = null;
    if (c.enabled) position = await platformPosition(db, getChain(db)).catch(() => null);
    res.json({
      walletMode: c.mode, position, hold: getHold(db), commission: commissionSummary(db), memos: memoStats(db),
      liabilities: {
        playerBalances: one('SELECT COALESCE(SUM(credits),0) s FROM users WHERE is_demo = 0'),
        pendingWithdrawals: one("SELECT COALESCE(SUM(amount_ac),0) s FROM withdrawals WHERE status IN ('pending','processing','manual_review','reconciliation_required')"),
        houseBank: one('SELECT COALESCE(SUM(amount),0) s FROM house_ledger'),
      },
    });
  }));
  r.get('/commissions/pending', view, h((req, res) => res.json({
    total: commissionSummary(db).unsettled,
    items: db.prepare('SELECT * FROM commission_allocations WHERE settlement_id IS NULL ORDER BY id LIMIT ?').all(lim(req.query.limit)),
  })));
  r.get('/withdrawals/queue', view, h((req, res) => {
    const rows = db.prepare("SELECT w.*, u.email, u.display_name FROM withdrawals w JOIN users u ON u.id = w.user_id WHERE w.status IN ('pending','processing','manual_review','reconciliation_required') ORDER BY w.created_at LIMIT ?").all(lim(req.query.limit, 200)) as any[];
    res.json({ total: rows.reduce((s, w) => s + w.amount_ac, 0), items: rows.map((w) => ({ ...withdrawalDto(w, true), email: w.email, displayName: w.display_name, explorerUrl: explorerTx(w.tx_signature) })) });
  }));
  // Every on chain record of the platform: entry and prize proofs (MidEarth program), the REAL per match platform fee transfers
  // (treasury to the revenue wallet) and withdrawal approvals or rejections. Filters: kind (comma list), status, q (signature,
  // wallet, match or ticket id), before (row id, for paging). Totals are over the whole table, not the page.
  r.get('/memos', view, h((req, res) => {
    ensureMemoSchema(db);
    const KINDS = ['entry_fee', 'winner_payout', 'platform_fee', 'withdrawal_approved', 'withdrawal_rejected'];
    const where: string[] = [];
    const args: any[] = [];
    const status = typeof req.query.status === 'string' && ['pending', 'funding', 'completed', 'failed'].includes(req.query.status) ? req.query.status : null;
    if (status) (where.push('m.status = ?'), args.push(status));
    const kinds = typeof req.query.kind === 'string' ? req.query.kind.split(',').map((k) => k.trim()).filter((k) => KINDS.includes(k)) : [];
    if (kinds.length) (where.push(`m.kind IN (${kinds.map(() => '?').join(',')})`), args.push(...kinds));
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    if (q) (where.push('(m.funding_signature = ? OR m.wallet = ? OR m.source_id = ? OR a.name LIKE ?)'), args.push(q, q, q, `%${q.replace(/[%_]/g, '')}%`));
    const before = Number(req.query.before);
    if (Number.isInteger(before) && before > 0) (where.push('m.id < ?'), args.push(before));
    const limit = lim(req.query.limit, 100);
    const rows = db.prepare(`SELECT m.id, m.event_id, m.kind, m.source_type, m.source_id, m.agent_id, a.name agent_name, m.wallet, m.amount, m.status, m.attempt_count, m.last_error,
        m.funding_signature, m.created_at, m.completed_at FROM onchain_memo_events m LEFT JOIN agents a ON a.id = m.agent_id
        ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY m.id DESC LIMIT ?`).all(...args, limit + 1) as any[];
    const page = rows.slice(0, limit);
    const totals = Object.fromEntries((db.prepare(`SELECT kind, COUNT(*) n, COALESCE(SUM(CASE WHEN status = 'completed' THEN amount END), 0) done_amount,
        SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) done, SUM(CASE WHEN status IN ('pending','funding') THEN 1 ELSE 0 END) open,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) failed FROM onchain_memo_events GROUP BY kind`).all() as any[])
      .map((t) => [t.kind, { count: t.n, completed: t.done, open: t.open, failed: t.failed, completedAmount: t.done_amount }]));
    const c = walletConfig();
    let treasury: string | null = null;
    try { treasury = c.enabled ? (c.treasuryAddress ?? treasuryAddress()) : null; } catch { treasury = null; }
    res.json({
      stats: memoStats(db), totals, cluster: c.mode, programId: midearthProgramId(), treasury, revenueWallet: c.adminAddress ?? null,
      items: page.map((m) => ({ ...m, explorerUrl: explorerTx(m.funding_signature) })),
      nextBefore: rows.length > limit ? page[page.length - 1].id : null,
    });
  }));
  r.post('/memos/reconcile', config, h(async (_req, res) => {
    if (!walletConfig().enabled) throw new HttpError(503, 'Wallet is not available', 'WALLET_DISABLED');
    res.json(await reconcileMemos(db, getChain(db)));
  }));

  r.get('/config', view, h((_req, res) => res.json(listConfig(db))));
  r.get('/config/history', view, h((req, res) => res.json({ items: configHistory(db, lim(req.query.limit, 100)) })));
  r.put('/config', config, h((req, res) => {
    const b = parse(z.object({ scope: z.string().min(1).default('global'), key: z.enum(['commission_bps', 'entry_fee', 'payout_rule', 'payout_split']), value: z.union([z.number(), z.string()]), reason: z.string().max(500).default('') }), req.body ?? {});
    if (b.key === 'commission_bps' && (!Number.isInteger(b.value) || (b.value as number) < 0 || (b.value as number) > MAX_COMMISSION_BPS)) throw new HttpError(400, `commission_bps must be a whole number from 0 to ${MAX_COMMISSION_BPS}`, 'BAD_VALUE'); // never queue an invalid request
    if (b.key === 'commission_bps' && typeof b.value === 'number' && commissionNeedsApproval(db, b.scope, b.value)) {
      return needsSecond(res, requestApproval(db, { action: 'commission_change', payload: { scope: b.scope, key: b.key, value: b.value, reason: b.reason }, summary: `Set ${b.scope} commission to ${b.value / 100} percent`, requesterId: actor(req) }));
    }
    res.json({ ...setConfig(db, { ...b, actorId: actor(req) }), config: listConfig(db) });
  }));
  r.delete('/config', config, h((req, res) => {
    const b = parse(z.object({ scope: z.string().min(1).default('global'), key: z.enum(['commission_bps', 'entry_fee', 'payout_rule', 'payout_split']), reason: z.string().max(500).default('') }), req.body ?? {});
    if (b.key === 'commission_bps' && commissionNeedsApproval(db, b.scope, null)) {
      return needsSecond(res, requestApproval(db, { action: 'commission_change', payload: { scope: b.scope, key: b.key, value: null, reason: b.reason }, summary: `Remove the ${b.scope} commission override`, requesterId: actor(req) }));
    }
    res.json({ ...clearConfig(db, { ...b, actorId: actor(req) }), config: listConfig(db) });
  }));

  r.get('/pools', view, h((req, res) => res.json({ items: db.prepare('SELECT * FROM game_pool_financials ORDER BY match_id DESC LIMIT ?').all(lim(req.query.limit)) })));
  r.get('/allocations', view, h((req, res) => res.json({ items: db.prepare('SELECT * FROM commission_allocations ORDER BY id DESC LIMIT ?').all(lim(req.query.limit)) })));
  r.get('/users/:id/buckets', view, h((req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw new HttpError(400, 'Bad user id', 'BAD_ID');
    res.json({ buckets: balanceBuckets(db, id), agents: agentAttribution(db, id) });
  }));

  r.get('/reconciliation', view, h((req, res) => res.json({ hold: getHold(db), runs: db.prepare('SELECT id, status, hold_set AS holdSet, actor_id AS actorId, created_at AS createdAt FROM reconciliation_runs ORDER BY id DESC LIMIT ?').all(lim(req.query.limit, 20)), live: reconcile(db) })));
  r.post('/reconciliation/run', config, h((req, res) => res.json(runReconciliation(db, { actorId: actor(req) }))));
  r.post('/hold/release', config, h((req, res) => {
    const b = parse(z.object({ reason: z.string().min(3).max(500) }), req.body ?? {});
    res.json({ released: releaseHold(db, actor(req), b.reason) });
  }));

  r.get('/revenue/settlements', view, h((req, res) => { syncRevenueSettlements(db); res.json({ items: listSettlements(db, lim(req.query.limit)), commission: commissionSummary(db) }); }));
  r.post('/revenue/settle', exec, h(async (req, res) => {
    if (!walletConfig().enabled) throw new HttpError(503, 'Wallet is not available', 'WALLET_DISABLED');
    assertNoSettlementHold(db);
    assertNotPaused(db);
    if (settleNeedsApproval(db)) return needsSecond(res, requestApproval(db, { action: 'revenue_settle', payload: { unsettled: commissionSummary(db).unsettled }, summary: `Move up to ${commissionSummary(db).unsettled} IDLE of commission to the admin wallet`, requesterId: actor(req) }));
    res.json(await settleRevenue(db, getChain(db), { adminId: actor(req) }));
  }));

  r.get('/roles', view, h((_req, res) => res.json({ items: db.prepare('SELECT user_id AS userId, role, granted_by AS grantedBy, created_at AS createdAt FROM finance_roles ORDER BY user_id, role').all() })));
  const roleEnum = z.enum(FINANCE_ROLES);
  r.post('/roles', config, h((req, res) => {
    const b = parse(z.object({ userId: z.number().int(), role: roleEnum }), req.body ?? {});
    const u = db.prepare('SELECT role FROM users WHERE id = ?').get(b.userId) as any;
    if (!u || u.role !== 'admin') throw new HttpError(400, 'Finance roles can only be granted to admin accounts', 'NOT_ADMIN');
    if (roleGrantNeedsApproval(db, b.role)) {
      return needsSecond(res, requestApproval(db, { action: 'role_grant', payload: { userId: b.userId, role: b.role }, summary: `Grant ${b.role} to admin ${b.userId}`, requesterId: actor(req) }));
    }
    db.prepare('INSERT OR IGNORE INTO finance_roles (user_id, role, granted_by) VALUES (?, ?, ?)').run(b.userId, b.role, actor(req));
    audit(db, actor(req), 'finance.role_grant', 'user', b.userId, { role: b.role });
    res.status(201).json({ ok: true });
  }));
  r.delete('/roles', config, h((req, res) => {
    const b = parse(z.object({ userId: z.number().int(), role: roleEnum }), req.body ?? {});
    const holds = db.prepare('SELECT 1 FROM finance_roles WHERE user_id = ? AND role = ?').get(b.userId, b.role);
    if (holds && b.role !== 'finance_view' && Number((db.prepare('SELECT COUNT(*) n FROM finance_roles WHERE role = ?').get(b.role) as any).n) <= 1) {
      throw new HttpError(409, `This is the last ${b.role} grant. Revoking it would hand the role back to every admin.`, 'LAST_ROLE_GRANT');
    }
    db.prepare('DELETE FROM finance_roles WHERE user_id = ? AND role = ?').run(b.userId, b.role);
    audit(db, actor(req), 'finance.role_revoke', 'user', b.userId, { role: b.role });
    res.json({ ok: true });
  }));

  // ---- emergency pause (role: pause)
  r.get('/pause', view, h((_req, res) => res.json({ pause: getPause(db) })));
  r.post('/pause', pauseRole, h((req, res) => {
    const b = parse(z.object({ reason: z.string().trim().min(3).max(300) }), req.body ?? {});
    if (getPause(db)) throw new HttpError(409, 'Money movement is already paused', 'ALREADY_PAUSED');
    res.status(201).json({ pause: setPause(db, actor(req), b.reason) });
  }));
  r.delete('/pause', pauseRole, h((req, res) => {
    const b = parse(z.object({ reason: z.string().trim().min(3).max(300) }), req.body ?? {});
    res.json({ lifted: liftPause(db, actor(req), b.reason), pause: getPause(db) });
  }));

  // ---- two person approvals (approve and reject check the action's own role inside)
  r.get('/approvals', view, h((req, res) => res.json({ items: listApprovals(db, typeof req.query.status === 'string' ? req.query.status : null, lim(req.query.limit, 100)), policy: getApprovalPolicy(db), defaults: APPROVAL_POLICY_DEFAULTS })));
  r.get('/approvals/:id', view, h((req, res) => {
    const a = approvalRow(db, String(req.params.id));
    if (!a) throw new HttpError(404, 'Approval request not found', 'APPROVAL_NOT_FOUND');
    res.json(approvalDto(a));
  }));
  r.post('/approvals/:id/approve', view, h(async (req, res) => res.json(await approveRequest(db, String(req.params.id), actor(req)))));
  r.post('/approvals/:id/reject', view, h((req, res) => {
    const b = parse(z.object({ note: z.string().trim().max(300).default('') }), req.body ?? {});
    res.json(rejectRequest(db, String(req.params.id), actor(req), b.note));
  }));
  r.put('/approval-policy', config, h((req, res) => {
    const cur = getApprovalPolicy(db);
    const b = parse(z.object({ transferThresholdAc: z.number().int().min(0).max(1_000_000_000_000).optional(), withdrawalThresholdAc: z.number().int().min(0).max(1_000_000_000_000).optional(), commissionDeltaBps: z.number().int().min(0).max(5000).optional(), ttlMinutes: z.number().int().min(1).max(1440).optional() }), req.body ?? {});
    const next = { ...cur, ...b };
    if (loosens(cur, next)) return needsSecond(res, requestApproval(db, { action: 'approval_policy', payload: { policy: next }, summary: 'Loosen the approval thresholds', requesterId: actor(req) }));
    writeApprovalPolicy(db, next);
    audit(db, actor(req), 'finance.approval_policy', 'settings', 'finance.approval_policy', { policy: next });
    res.json({ policy: next });
  }));
  return r;
}
