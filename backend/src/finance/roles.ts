/**
 * Finance roles, layered on top of the existing `requireRole('admin')` (which stays the outer gate):
 *   finance_view    every admin implicitly, or an explicit grant (read only)
 *   finance_config  settings: commission, fees, payout rule, wallet policy, reconciliation, hold release, role grants
 *   treasury_exec   moving money: revenue transfers and settlement, withdrawal settle, approve, reject, decline, review, resolve
 *   pause           engage or lift the global emergency pause
 * BOOTSTRAP: for each of finance_config, treasury_exec and pause, until the FIRST grant of that role exists every admin holds it.
 * After the first grant only granted admins do (and the last grant of a role can never be revoked, so bootstrap cannot reopen).
 * Users with role 'user' never pass, grants or not. Denied calls answer 403 with code FORBIDDEN_ROLE.
 */
import type { RequestHandler } from 'express';
import type { DB } from '../db.js';

export const FINANCE_ROLES = ['finance_view', 'finance_config', 'treasury_exec', 'pause'] as const;
export type FinanceRole = (typeof FINANCE_ROLES)[number];

export function hasFinanceRole(db: DB, user: { id: number; role: string } | undefined, role: FinanceRole): boolean {
  if (!user || user.role !== 'admin') return false;
  if (db.prepare('SELECT 1 FROM finance_roles WHERE user_id = ? AND role = ?').get(user.id, role)) return true;
  if (role === 'finance_view') return true;
  return !db.prepare('SELECT 1 FROM finance_roles WHERE role = ?').get(role); // bootstrap
}

/** True while nobody has been granted `role` yet (every admin passes). */
export const inBootstrap = (db: DB, role: FinanceRole): boolean => role !== 'finance_view' && !db.prepare('SELECT 1 FROM finance_roles WHERE role = ?').get(role);

export const requireFinanceRole = (db: DB, role: FinanceRole): RequestHandler => (req, res, next) => {
  const u = (req as any).user as { id: number; role: string } | undefined;
  if (!u) return res.status(401).json({ error: 'Authentication required', code: 'UNAUTHORIZED' });
  if (!hasFinanceRole(db, u, role)) return res.status(403).json({ error: `Requires the ${role} role`, code: 'FORBIDDEN_ROLE', role });
  next();
};
