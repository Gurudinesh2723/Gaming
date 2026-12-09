/**
 * Permanent per AGENT deposit wallets, the platform address allowlist and the issue queue.
 *
 * Every agent that has an owner has exactly one wallet for its whole life. "Creating" it is purely off chain: the key is derived
 * (keys.ts) and only the public address is stored; a Solana address exists the moment funds arrive. ensureWallet is idempotent
 * and race free (derivation is deterministic and the insert is OR IGNORE), so a retry or a crash can never produce two wallets
 * for one agent. Credits are per owner: a deposit into an agent's wallet is swept to the treasury and credited to that agent's
 * owner, and the deposit row remembers which agent's wallet received it.
 */
import { PublicKey } from '@solana/web3.js';
import type { DB } from '../db.js';
import { log } from '../util.js';
import { deriveAgentKeypair, getTreasuryKeypair, AGENT_WALLET_KEY_VERSION } from './keys.js';
import { walletConfig } from './config.js';
import { HttpError } from '../util.js';

export interface WalletRow { agent_id: number; user_id: number; address: string; key_version: number; last_scanned_block_time: number | null; last_scanned_at: string | null }

export const getWallet = (db: DB, agentId: number) => db.prepare('SELECT * FROM wallets WHERE agent_id = ?').get(agentId) as unknown as WalletRow | undefined;

/** The wallet of an owned, real agent; provisions it on first use. Unclaimed agents have no wallet (nobody to credit). */
export function ensureWallet(db: DB, agentId: number): WalletRow {
  const existing = getWallet(db, agentId);
  if (existing) return existing;
  const a = db.prepare('SELECT id, owner_id, is_demo, deleted_at FROM agents WHERE id = ?').get(agentId) as any;
  if (!a || a.deleted_at) throw new HttpError(404, 'Agent not found', 'NOT_FOUND');
  if (!a.owner_id) throw new HttpError(409, 'Claim this agent first. Its wallet is created once it has an owner.', 'AGENT_UNCLAIMED');
  const address = deriveAgentKeypair(agentId, AGENT_WALLET_KEY_VERSION).publicKey.toBase58();
  db.prepare('INSERT OR IGNORE INTO wallets (agent_id, user_id, address, key_version) VALUES (?, ?, ?, ?)').run(agentId, a.owner_id, address, AGENT_WALLET_KEY_VERSION);
  const w = getWallet(db, agentId);
  if (!w || w.address !== address) throw new Error(`Could not provision a wallet for agent ${agentId}`);
  log.info('wallet.created', { agentId, userId: a.owner_id, address });
  return w;
}

/** Wallets of every live agent a user owns, provisioning any that are missing. */
export function walletsOfUser(db: DB, userId: number): (WalletRow & { name: string })[] {
  const agents = db.prepare('SELECT id, name FROM agents WHERE owner_id = ? AND deleted_at IS NULL AND is_demo = 0 ORDER BY id').all(userId) as any[];
  return agents.map((a) => ({ ...ensureWallet(db, a.id), name: a.name as string }));
}

/** Re-derives a wallet's key for one transaction. The caller keeps it in a local variable only. */
export function signingKeypair(w: WalletRow) {
  const kp = deriveAgentKeypair(w.agent_id, w.key_version);
  if (kp.publicKey.toBase58() !== w.address) throw new Error(`Derived key does not match the wallet of agent ${w.agent_id}, refusing to sign`);
  return kp;
}

/**
 * Boot guard: re-derives a sample of stored wallet addresses (the oldest, the newest and a random spread) with the current
 * master seed. Any mismatch means the database came from another environment (a copied local DB) or the seed changed:
 * deposits into those addresses could never be swept, so the caller must refuse to run. Returns the mismatching agent ids.
 */
export function walletSeedMismatches(db: DB, sample = 50): number[] {
  const rows = db.prepare(
    `SELECT agent_id, address, key_version FROM wallets WHERE agent_id IN (
       SELECT agent_id FROM (SELECT agent_id FROM wallets ORDER BY agent_id LIMIT 10)
       UNION SELECT agent_id FROM (SELECT agent_id FROM wallets ORDER BY agent_id DESC LIMIT 10)
       UNION SELECT agent_id FROM (SELECT agent_id FROM wallets ORDER BY RANDOM() LIMIT ?))`,
  ).all(Math.max(0, sample - 20)) as { agent_id: number; address: string; key_version: number }[];
  return rows.filter((w) => deriveAgentKeypair(w.agent_id, w.key_version).publicKey.toBase58() !== w.address).map((w) => w.agent_id);
}

/** Provision wallets for owned agents that predate the feature or were claimed since. Demo agents never deposit. */
export function backfillWallets(db: DB, batch = 200): number {
  const ids = db.prepare('SELECT a.id FROM agents a LEFT JOIN wallets w ON w.agent_id = a.id WHERE w.agent_id IS NULL AND a.owner_id IS NOT NULL AND a.deleted_at IS NULL AND a.is_demo = 0 LIMIT ?').all(batch) as { id: number }[];
  for (const { id } of ids) ensureWallet(db, id);
  return ids.length;
}

/**
 * The subset of `addresses` whose keys the platform controls: every agent wallet, the treasury and the admin (revenue)
 * wallet. A transfer FROM any of these into an agent wallet is internal and must never create credits.
 */
export function platformControlled(db: DB, addresses: Iterable<string>): Set<string> {
  const found = new Set<string>();
  const c = walletConfig();
  let treasury: string | undefined;
  try { treasury = getTreasuryKeypair().publicKey.toBase58(); } catch { treasury = c.treasuryAddress; }
  const extra = new Set([treasury, c.treasuryAddress, c.adminAddress, ...(process.env.PLATFORM_EXTRA_ADDRESSES ?? '').split(',').map((s) => s.trim())].filter(Boolean) as string[]);
  const q = db.prepare('SELECT 1 FROM wallets WHERE address = ?');
  const hasLegacy = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'wallets_user_legacy'").get();
  const ql = hasLegacy ? db.prepare('SELECT 1 FROM wallets_user_legacy WHERE address = ?') : null;
  for (const a of addresses) if (extra.has(a) || q.get(a) || ql?.get(a)) found.add(a);
  return found;
}

export function raiseIssue(db: DB, kind: string, severity: 'warning' | 'critical', refType: string, refKey: string, details: unknown) {
  // Upsert: an issue a human resolved is reopened if the condition comes back.
  const r = db.prepare("INSERT INTO wallet_issues (kind, severity, ref_type, ref_key, details) VALUES (?, ?, ?, ?, ?) ON CONFLICT(kind, ref_key) DO UPDATE SET status = 'open', resolved_at = NULL, severity = excluded.severity, details = excluded.details WHERE wallet_issues.status = 'resolved'").run(kind, severity, refType, refKey, JSON.stringify(details ?? {}));
  log.warn('wallet.issue', { kind, severity, refType, refKey });
  if (Number(r.changes) > 0) alertIssue({ kind, severity, refType, refKey }); // new or reopened only: an open issue re-raised every tick stays quiet
}

/**
 * Optional pager: WALLET_ALERT_WEBHOOK_URL (Slack, Discord or any JSON webhook) gets one POST per new or reopened wallet issue.
 * WALLET_ALERT_MIN_SEVERITY=critical skips warnings. Fire and forget with a timeout: alerting never blocks or breaks the money path.
 * Only the issue kind and reference are sent, never balances, keys or user data.
 */
export function alertIssue(i: { kind: string; severity: 'warning' | 'critical'; refType: string; refKey: string }, env: NodeJS.ProcessEnv = process.env) {
  const url = env.WALLET_ALERT_WEBHOOK_URL?.trim();
  if (!url || !/^https:\/\//.test(url)) return null;
  if (env.WALLET_ALERT_MIN_SEVERITY === 'critical' && i.severity !== 'critical') return null;
  const text = `[${env.WALLET_MODE || 'wallet'}] ${i.severity.toUpperCase()} wallet issue: ${i.kind} (${i.refType} ${i.refKey}). See Admin, Wallet, Issues.`;
  const body = JSON.stringify({ text, content: text, ...i });
  return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: AbortSignal.timeout(5000) })
    .then((res) => { if (!res.ok) log.warn('wallet.alert_failed', { kind: i.kind, status: res.status }); })
    .catch((e) => log.warn('wallet.alert_failed', { kind: i.kind, err: String(e?.message ?? e) }));
}

/** Valid on-curve wallet (owner) address, never a token account or a program derived address. */
export function validateExternalAddress(address: string): string {
  const a = (address ?? '').trim();
  let pk: PublicKey;
  try { pk = new PublicKey(a); } catch { throw new Error('Not a valid Solana address'); }
  if (a.length < 32 || a.length > 44) throw new Error('Not a valid Solana address');
  if (!PublicKey.isOnCurve(pk.toBytes())) throw new Error('Use a wallet address, not a token account or program derived address');
  return pk.toBase58();
}

/** Closes an open issue whose condition no longer holds (balance checks). */
export function clearIssue(db: DB, kind: string, refKey: string) {
  db.prepare("UPDATE wallet_issues SET status = 'resolved', resolved_at = ? WHERE kind = ? AND ref_key = ? AND status = 'open'").run(new Date().toISOString(), kind, refKey);
}
