/**
 * Two person approval for high risk finance actions.
 *
 * An action above its threshold is not executed. It becomes a row in `financial_approvals` (status pending, payload hash,
 * expiry). A DIFFERENT admin who holds the role the action needs approves it, and only then does it run.
 *   - the requester can never approve (or execute) their own request
 *   - approval is one atomic claim (pending to executing): a second approve, a replay or a race executes nothing
 *   - the payload is hashed at request time and verified again before it runs
 *   - expired requests do nothing and are marked expired
 *   - request, approve, reject, expire, execute and failure each write an audit row
 * Actions: revenue_transfer, revenue_settle, withdrawal_approve, role_grant, commission_change, approval_policy.
 * Thresholds live in settings.finance.approval_policy. 0 disables the amount check for that action.
 */
import crypto from 'node:crypto';
import type { DB } from '../db.js';
import { audit } from '../db.js';
import { HttpError } from '../util.js';
import { getChain } from '../wallet/chain.js';
import { createRevenueTransfer } from '../wallet/transfers.js';
import { approveWithdrawal, withdrawalRow } from '../wallet/withdrawals.js';
import { DEFAULT_COMMISSION_BPS, clearConfig, getCommissionBps, setConfig, type ConfigKey } from './config.js';
import { settleRevenue, commissionSummary } from './revenue.js';
import { hasFinanceRole, type FinanceRole } from './roles.js';

export type ApprovalAction = 'revenue_transfer' | 'revenue_settle' | 'withdrawal_approve' | 'role_grant' | 'commission_change' | 'approval_policy';
export interface ApprovalPolicy { transferThresholdAc: number; withdrawalThresholdAc: number; commissionDeltaBps: number; ttlMinutes: number }
export const APPROVAL_POLICY_DEFAULTS: ApprovalPolicy = { transferThresholdAc: 100_000, withdrawalThresholdAc: 10_000, commissionDeltaBps: 1000, ttlMinutes: 60 };
const POLICY_KEY = 'finance.approval_policy';

/** The role that may approve (and, bootstrap aside, request) each action. */
export const ROLE_FOR: Record<ApprovalAction, FinanceRole> = {
  revenue_transfer: 'treasury_exec', revenue_settle: 'treasury_exec', withdrawal_approve: 'treasury_exec',
  role_grant: 'finance_config', commission_change: 'finance_config', approval_policy: 'finance_config',
};

export function getApprovalPolicy(db: DB): ApprovalPolicy {
  const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(POLICY_KEY) as any;
  let v: Partial<ApprovalPolicy> = {};
  try { v = r ? JSON.parse(r.value) : {}; } catch { /* defaults */ }
  const num = (x: unknown, d: number) => (Number.isInteger(x) && (x as number) >= 0 ? (x as number) : d);
  return {
    transferThresholdAc: num(v.transferThresholdAc, APPROVAL_POLICY_DEFAULTS.transferThresholdAc),
    withdrawalThresholdAc: num(v.withdrawalThresholdAc, APPROVAL_POLICY_DEFAULTS.withdrawalThresholdAc),
    commissionDeltaBps: num(v.commissionDeltaBps, APPROVAL_POLICY_DEFAULTS.commissionDeltaBps),
    ttlMinutes: Math.max(1, num(v.ttlMinutes, APPROVAL_POLICY_DEFAULTS.ttlMinutes)),
  };
}

/** A change loosens the controls when a threshold goes up, is switched off, or the expiry gets longer. Tightening applies at once. */
export function loosens(cur: ApprovalPolicy, next: ApprovalPolicy): boolean {
  const amt = (a: number, b: number) => b !== a && (b === 0 || (a !== 0 && b > a));
  return amt(cur.transferThresholdAc, next.transferThresholdAc) || amt(cur.withdrawalThresholdAc, next.withdrawalThresholdAc) || amt(cur.commissionDeltaBps, next.commissionDeltaBps) || next.ttlMinutes > cur.ttlMinutes;
}
export function writeApprovalPolicy(db: DB, p: ApprovalPolicy) {
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(POLICY_KEY, JSON.stringify(p));
}

// ------------------------------------------------------------------ what needs approval
export const transferNeedsApproval = (db: DB, amountAc: number) => { const t = getApprovalPolicy(db).transferThresholdAc; return t > 0 && amountAc > t; };
export const withdrawalNeedsApproval = (db: DB, withdrawalId: string) => {
  const t = getApprovalPolicy(db).withdrawalThresholdAc;
  const w = withdrawalRow(db, withdrawalId);
  return t > 0 && !!w && w.amount_ac > t;
};
export const settleNeedsApproval = (db: DB) => { const t = getApprovalPolicy(db).transferThresholdAc; return t > 0 && commissionSummary(db).unsettled > t; };
/**
 * Granting finance_config, treasury_exec or pause needs a second admin once the role has TWO OR MORE holders. With zero holders
 * (bootstrap) or exactly one, the grant is direct: otherwise a role could never get its second person. finance_view is implicit.
 */
export const roleGrantNeedsApproval = (db: DB, role: FinanceRole) => role !== 'finance_view' && Number((db.prepare('SELECT COUNT(*) n FROM finance_roles WHERE role = ?').get(role) as any).n) >= 2;

/** Change in basis points of the effective commission after a set (value) or a clear (null) for a scope. */
export function commissionDelta(db: DB, scope: string, value: number | null): number {
  const cur = getCommissionBps(db, scope === 'global' ? null : scope);
  const next = value != null ? value : scope === 'global' ? DEFAULT_COMMISSION_BPS : getCommissionBps(db, null);
  return Math.abs(next - cur);
}
export const commissionNeedsApproval = (db: DB, scope: string, value: number | null) => {
  const d = getApprovalPolicy(db).commissionDeltaBps;
  return d > 0 && commissionDelta(db, scope, value) > d;
};

// ------------------------------------------------------------------ request
const nowIso = () => new Date().toISOString();
const canon = (v: unknown): string => (v && typeof v === 'object' && !Array.isArray(v) ? `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canon((v as any)[k])}`).join(',')}}` : JSON.stringify(v));
export const payloadHash = (action: string, payload: unknown) => crypto.createHash('sha256').update(`${action}|${canon(payload)}`).digest('hex');

export function approvalDto(a: any) {
  return {
    id: a.id, action: a.action, summary: a.summary, payload: JSON.parse(a.payload), payloadHash: a.payload_hash, status: a.status, requesterId: a.requester_id, approverId: a.approver_id ?? null,
    decisionNote: a.decision_note ?? null, result: a.result ? JSON.parse(a.result) : null, createdAt: a.created_at, expiresAt: a.expires_at, decidedAt: a.decided_at ?? null, executedAt: a.executed_at ?? null,
    requiredRole: ROLE_FOR[a.action as ApprovalAction],
  };
}
export const approvalRow = (db: DB, id: string) => db.prepare('SELECT * FROM financial_approvals WHERE id = ?').get(id) as any;

/** Mark every pending request past its expiry as expired (audited). Safe to call any time. */
export function expireStale(db: DB): number {
  const rows = db.prepare("SELECT id FROM financial_approvals WHERE status = 'pending' AND expires_at <= ?").all(nowIso()) as { id: string }[];
  let n = 0;
  for (const r of rows) {
    const c = db.prepare("UPDATE financial_approvals SET status = 'expired', decided_at = ? WHERE id = ? AND status = 'pending'").run(nowIso(), r.id);
    if (Number(c.changes) === 1) { n++; audit(db, null, 'finance.approval_expired', 'financial_approval', r.id); }
  }
  return n;
}

export function requestApproval(db: DB, p: { action: ApprovalAction; payload: Record<string, unknown>; summary: string; requesterId: number }) {
  expireStale(db);
  const hash = payloadHash(p.action, p.payload);
  const dup = db.prepare("SELECT * FROM financial_approvals WHERE status = 'pending' AND payload_hash = ? AND requester_id = ?").get(hash, p.requesterId) as any;
  if (dup) return approvalDto(dup); // the same request twice is the same request
  const id = crypto.randomUUID();
  const expires = new Date(Date.now() + getApprovalPolicy(db).ttlMinutes * 60_000).toISOString();
  db.prepare("INSERT INTO financial_approvals (id, action, payload, payload_hash, summary, requester_id, status, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)").run(id, p.action, JSON.stringify(p.payload), hash, p.summary.slice(0, 300), p.requesterId, nowIso(), expires);
  audit(db, p.requesterId, 'finance.approval_requested', 'financial_approval', id, { action: p.action, payload: p.payload, payloadHash: hash, expiresAt: expires });
  return approvalDto(approvalRow(db, id));
}

// ------------------------------------------------------------------ decide
type Exec = (db: DB, payload: any, ctx: { requesterId: number; approverId: number }) => Promise<unknown> | unknown;
const EXECUTORS: Record<ApprovalAction, Exec> = {
  revenue_transfer: async (db, p, c) => { const t = await createRevenueTransfer(db, getChain(db), { amountAc: p.amountAc, adminId: c.approverId }); return { transferId: t.id, status: t.status }; },
  revenue_settle: (db, _p, c) => settleRevenue(db, getChain(db), { adminId: c.approverId }),
  withdrawal_approve: (db, p, c) => { const w = approveWithdrawal(db, p.id, c.approverId); return { id: w.id, status: w.status }; },
  role_grant: (db, p, c) => {
    db.prepare('INSERT OR IGNORE INTO finance_roles (user_id, role, granted_by) VALUES (?, ?, ?)').run(p.userId, p.role, c.approverId);
    audit(db, c.approverId, 'finance.role_grant', 'user', p.userId, { role: p.role, requestedBy: c.requesterId });
    return { userId: p.userId, role: p.role };
  },
  commission_change: (db, p, c) => (p.value == null
    ? clearConfig(db, { scope: p.scope, key: p.key as ConfigKey, actorId: c.approverId, reason: p.reason })
    : setConfig(db, { scope: p.scope, key: p.key as ConfigKey, value: p.value, actorId: c.approverId, reason: p.reason })),
  approval_policy: (db, p, c) => { writeApprovalPolicy(db, p.policy); audit(db, c.approverId, 'finance.approval_policy', 'settings', POLICY_KEY, { policy: p.policy, requestedBy: c.requesterId }); return p.policy; },
};

const userRole = (db: DB, id: number) => (db.prepare('SELECT role FROM users WHERE id = ?').get(id) as any)?.role as string | undefined;
const holds = (db: DB, id: number, role: FinanceRole) => hasFinanceRole(db, { id, role: userRole(db, id) ?? '' }, role);

export async function approveRequest(db: DB, id: string, approverId: number) {
  expireStale(db);
  const a = approvalRow(db, id);
  if (!a) throw new HttpError(404, 'Approval request not found', 'APPROVAL_NOT_FOUND');
  if (a.status === 'expired') throw new HttpError(410, 'This request expired and did nothing. Ask for it again.', 'APPROVAL_EXPIRED');
  if (a.status !== 'pending') throw new HttpError(409, `This request is already ${a.status}`, 'APPROVAL_ALREADY_DECIDED', { status: a.status });
  if (a.requester_id === approverId) throw new HttpError(403, 'You cannot approve your own request. A second admin must approve it.', 'SELF_APPROVAL');
  const role = ROLE_FOR[a.action as ApprovalAction];
  if (!holds(db, approverId, role)) throw new HttpError(403, `Approving this needs the ${role} role`, 'FORBIDDEN_ROLE', { role });
  if (payloadHash(a.action, JSON.parse(a.payload)) !== a.payload_hash) {
    db.prepare("UPDATE financial_approvals SET status = 'failed', result = ?, decided_at = ? WHERE id = ? AND status = 'pending'").run(JSON.stringify({ error: 'payload hash mismatch' }), nowIso(), id);
    audit(db, approverId, 'finance.approval_tampered', 'financial_approval', id);
    throw new HttpError(409, 'The request no longer matches its recorded hash and was refused', 'APPROVAL_TAMPERED');
  }
  // The single atomic claim: only one caller can move pending to executing, so the action runs at most once.
  const claim = db.prepare("UPDATE financial_approvals SET status = 'executing', approver_id = ?, decided_at = ? WHERE id = ? AND status = 'pending' AND expires_at > ?").run(approverId, nowIso(), id, nowIso());
  if (Number(claim.changes) !== 1) {
    const now = approvalRow(db, id);
    throw new HttpError(409, `This request is already ${now?.status ?? 'decided'}`, 'APPROVAL_ALREADY_DECIDED', { status: now?.status });
  }
  audit(db, approverId, 'finance.approval_approved', 'financial_approval', id, { action: a.action, requestedBy: a.requester_id });
  try {
    const result = await EXECUTORS[a.action as ApprovalAction](db, JSON.parse(a.payload), { requesterId: a.requester_id, approverId });
    db.prepare("UPDATE financial_approvals SET status = 'executed', result = ?, executed_at = ? WHERE id = ?").run(JSON.stringify(result ?? null), nowIso(), id);
    audit(db, approverId, 'finance.approval_executed', 'financial_approval', id, { action: a.action });
    return approvalDto(approvalRow(db, id));
  } catch (e) {
    const msg = String((e as Error).message ?? e).slice(0, 300);
    db.prepare("UPDATE financial_approvals SET status = 'failed', result = ?, executed_at = ? WHERE id = ?").run(JSON.stringify({ error: msg, code: (e as any).code ?? null }), nowIso(), id);
    audit(db, approverId, 'finance.approval_failed', 'financial_approval', id, { action: a.action, error: msg });
    throw e;
  }
}

export function rejectRequest(db: DB, id: string, actorId: number, note: string) {
  expireStale(db);
  const a = approvalRow(db, id);
  if (!a) throw new HttpError(404, 'Approval request not found', 'APPROVAL_NOT_FOUND');
  if (a.status === 'expired') throw new HttpError(410, 'This request already expired', 'APPROVAL_EXPIRED');
  if (a.status !== 'pending') throw new HttpError(409, `This request is already ${a.status}`, 'APPROVAL_ALREADY_DECIDED', { status: a.status });
  const role = ROLE_FOR[a.action as ApprovalAction];
  if (a.requester_id !== actorId && !holds(db, actorId, role)) throw new HttpError(403, `Rejecting this needs the ${role} role`, 'FORBIDDEN_ROLE', { role });
  const c = db.prepare("UPDATE financial_approvals SET status = 'rejected', approver_id = ?, decision_note = ?, decided_at = ? WHERE id = ? AND status = 'pending'").run(actorId, note.slice(0, 300), nowIso(), id);
  if (Number(c.changes) !== 1) throw new HttpError(409, 'This request was just decided', 'APPROVAL_ALREADY_DECIDED');
  audit(db, actorId, 'finance.approval_rejected', 'financial_approval', id, { action: a.action, requestedBy: a.requester_id, note });
  return approvalDto(approvalRow(db, id));
}

export function listApprovals(db: DB, status: string | null, limit = 100) {
  expireStale(db);
  const rows = db.prepare(`SELECT * FROM financial_approvals ${status ? 'WHERE status = ?' : ''} ORDER BY (status = 'pending') DESC, created_at DESC LIMIT ?`).all(...(status ? [status] : []), limit) as any[];
  return rows.map(approvalDto);
}
