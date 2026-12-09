/**
 * Financial configuration: commission (basis points, integers only), entry fee and payout rule, global with optional per game
 * overrides. Every change writes a history row and an audit_log row. Pools read their terms ONCE, at creation, into
 * `game_pool_financials` (see pool.ts), so a later change never touches an accepted entry.
 */
import type { DB } from '../db.js';
import { audit, tx } from '../db.js';
import { HttpError } from '../util.js';
import { GAME_IDS } from '../games.js';

export const DEFAULT_COMMISSION_BPS = 3000; // 30.00%
export const MAX_COMMISSION_BPS = 5000;     // admin ceiling: 50%
export const BPS = 10_000;
export const PAYOUT_RULES = ['default', 'winner_takes_all'] as const;
export type PayoutRule = (typeof PAYOUT_RULES)[number];
export type ConfigKey = 'commission_bps' | 'entry_fee' | 'payout_rule' | 'payout_split';

/**
 * Prize split for the top 3 (global only, set by the admin): three whole percentages of the prize pool for 1st, 2nd and 3rd,
 * stored as basis points "5000,3000,2000". 1st >= 2nd >= 3rd > 0 and the three add up to exactly 100%. Used by every pool that
 * pays a podium: free for all matches with 5+ players, tournaments and championships. Snapshotted with each pool.
 */
export const DEFAULT_PAYOUT_SPLIT_BPS: readonly [number, number, number] = [5000, 3000, 2000];
export function parseSplit(v: unknown): [number, number, number] | null {
  const parts = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : null;
  if (!parts || parts.length !== 3) return null;
  const n = parts.map((x) => Number(x));
  if (n.some((x) => !Number.isInteger(x) || x <= 0 || x % 100 !== 0) || n[0] < n[1] || n[1] < n[2] || n[0] + n[1] + n[2] !== BPS) return null;
  return [n[0], n[1], n[2]];
}
/** The global prize split in basis points (default 50 / 30 / 20). */
export const getPayoutSplitBps = (db: DB): [number, number, number] => parseSplit(raw(db, 'global', 'payout_split')) ?? [...DEFAULT_PAYOUT_SPLIT_BPS] as [number, number, number];

/** Integer only commission: floor(pot * bps / 10000). The remainder of the pot always stays with the players. */
export const commissionOf = (pot: number, bps: number) => Math.floor((pot * bps) / BPS);

function raw(db: DB, scope: string, key: ConfigKey): string | null {
  const r = db.prepare('SELECT value FROM financial_configurations WHERE scope = ? AND key = ?').get(scope, key) as any;
  return r ? (r.value as string) : null;
}
const resolve = (db: DB, game: string | null | undefined, key: ConfigKey) => (game ? raw(db, game, key) : null) ?? raw(db, 'global', key);

export const getCommissionBps = (db: DB, game?: string | null): number => {
  const v = resolve(db, game, 'commission_bps');
  return v == null ? DEFAULT_COMMISSION_BPS : Number(v);
};
export const getEntryFeeOverride = (db: DB, game?: string | null): number | null => {
  const v = resolve(db, game, 'entry_fee');
  return v == null ? null : Number(v);
};
export const getPayoutRuleOverride = (db: DB, game?: string | null): PayoutRule | null => (resolve(db, game, 'payout_rule') as PayoutRule | null) ?? null;
/** Monotonic rule version: id of the latest history row (0 before any change). Snapshotted with every pool. */
export const ruleVersion = (db: DB): number => Number((db.prepare('SELECT COALESCE(MAX(id), 0) v FROM financial_configuration_history').get() as any).v);

function validate(scope: string, key: ConfigKey, value: unknown): string {
  if (scope !== 'global' && !GAME_IDS.includes(scope as any)) throw new HttpError(400, `Unknown scope ${scope}`, 'BAD_SCOPE');
  if (key === 'commission_bps') {
    if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > MAX_COMMISSION_BPS) throw new HttpError(400, `commission_bps must be a whole number from 0 to ${MAX_COMMISSION_BPS}`, 'BAD_VALUE');
  } else if (key === 'entry_fee') {
    if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 1_000_000) throw new HttpError(400, 'entry_fee must be a whole number of IDLE from 1 to 1000000', 'BAD_VALUE');
  } else if (key === 'payout_split') {
    if (scope !== 'global') throw new HttpError(400, 'The prize split is a global setting', 'BAD_SCOPE');
    const sp = parseSplit(value);
    if (!sp) throw new HttpError(400, 'The prize split needs three whole percentages for 1st, 2nd and 3rd, each above 0, 1st at least 2nd at least 3rd, adding up to 100', 'BAD_VALUE');
    return sp.join(',');
  } else if (key === 'payout_rule') {
    if (!PAYOUT_RULES.includes(value as PayoutRule)) throw new HttpError(400, `payout_rule must be one of ${PAYOUT_RULES.join(', ')}`, 'BAD_VALUE');
  } else throw new HttpError(400, `Unknown config key ${String(key)}`, 'BAD_KEY');
  return String(value);
}

export function setConfig(db: DB, p: { scope: string; key: ConfigKey; value: unknown; actorId: number | null; reason?: string }) {
  const v = validate(p.scope, p.key, p.value);
  return tx(db, () => {
    const cur = db.prepare('SELECT value, version FROM financial_configurations WHERE scope = ? AND key = ?').get(p.scope, p.key) as any;
    if (cur && cur.value === v) return { changed: false, version: cur.version as number };
    const version = (cur?.version ?? 0) + 1;
    db.prepare(
      `INSERT INTO financial_configurations (scope, key, value, version, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
       ON CONFLICT(scope, key) DO UPDATE SET value = excluded.value, version = excluded.version, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    ).run(p.scope, p.key, v, version, p.actorId);
    db.prepare('INSERT INTO financial_configuration_history (scope, key, old_value, new_value, version, actor_id, reason) VALUES (?, ?, ?, ?, ?, ?, ?)').run(p.scope, p.key, cur?.value ?? null, v, version, p.actorId, (p.reason ?? '').slice(0, 500));
    audit(db, p.actorId, 'finance.config_set', 'financial_configuration', `${p.scope}:${p.key}`, { from: cur?.value ?? null, to: v, version, reason: p.reason ?? '' });
    return { changed: true, version };
  });
}

/** Remove an override (global commission falls back to the 30% default). */
export function clearConfig(db: DB, p: { scope: string; key: ConfigKey; actorId: number | null; reason?: string }) {
  return tx(db, () => {
    const cur = db.prepare('SELECT value, version FROM financial_configurations WHERE scope = ? AND key = ?').get(p.scope, p.key) as any;
    if (!cur) return { changed: false };
    db.prepare('DELETE FROM financial_configurations WHERE scope = ? AND key = ?').run(p.scope, p.key);
    db.prepare('INSERT INTO financial_configuration_history (scope, key, old_value, new_value, version, actor_id, reason) VALUES (?, ?, ?, NULL, ?, ?, ?)').run(p.scope, p.key, cur.value, cur.version + 1, p.actorId, (p.reason ?? '').slice(0, 500));
    audit(db, p.actorId, 'finance.config_clear', 'financial_configuration', `${p.scope}:${p.key}`, { from: cur.value, reason: p.reason ?? '' });
    return { changed: true };
  });
}

export function listConfig(db: DB) {
  return {
    defaults: { commissionBps: DEFAULT_COMMISSION_BPS, maxCommissionBps: MAX_COMMISSION_BPS },
    effectiveGlobalCommissionBps: getCommissionBps(db),
    payoutSplitBps: getPayoutSplitBps(db),
    ruleVersion: ruleVersion(db),
    entries: db.prepare('SELECT scope, key, value, version, updated_by AS updatedBy, updated_at AS updatedAt FROM financial_configurations ORDER BY scope, key').all(),
  };
}
export const configHistory = (db: DB, limit = 100) =>
  db.prepare('SELECT id, scope, key, old_value AS oldValue, new_value AS newValue, version, actor_id AS actorId, reason, created_at AS createdAt FROM financial_configuration_history ORDER BY id DESC LIMIT ?').all(limit);
