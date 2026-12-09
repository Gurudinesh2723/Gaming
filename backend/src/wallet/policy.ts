/** Admin tunable wallet policy: stored in the `settings` table (keys `wallet.<name>`), defaults in config.ts. */
import type { DB } from '../db.js';
import { POLICY_DEFAULTS, type WalletPolicy } from './config.js';

const KEYS = Object.keys(POLICY_DEFAULTS) as (keyof WalletPolicy)[];

export function getPolicy(db: DB): WalletPolicy {
  const out: any = { ...POLICY_DEFAULTS };
  for (const k of KEYS) {
    const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(`wallet.${k}`) as any;
    if (!r) continue;
    try {
      const v = JSON.parse(r.value);
      if (typeof v === typeof POLICY_DEFAULTS[k]) out[k] = v;
    } catch { /* keep default */ }
  }
  return out as WalletPolicy;
}

/** Validates and persists a partial policy. Returns the new full policy. */
export function setPolicy(db: DB, patch: Partial<WalletPolicy>): WalletPolicy {
  for (const [k, v] of Object.entries(patch)) {
    if (!KEYS.includes(k as keyof WalletPolicy)) throw new Error(`Unknown policy setting ${k}`);
    const d = POLICY_DEFAULTS[k as keyof WalletPolicy];
    if (typeof v !== typeof d) throw new Error(`${k} must be a ${typeof d}`);
    if (typeof v === 'number' && (!Number.isFinite(v) || v < 0)) throw new Error(`${k} must be zero or more`);
    if (k === 'depositPriceMaxDropPct' && (v as number) > 0.9) throw new Error('depositPriceMaxDropPct must be at most 0.9');
    if (k === 'minWithdrawalAc' && (v as number) < 1) throw new Error('minWithdrawalAc must be at least 1');
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(`wallet.${k}`, JSON.stringify(v));
  }
  return getPolicy(db);
}
