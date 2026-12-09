/**
 * Platform wallets and revenue.
 *
 *     AGENT wallets  ──sweep──▶  TREASURY  ──revenue──▶  ADMIN (revenue) wallet
 *
 *   TREASURY  sits between the agent wallets and the admin wallet. It receives every swept deposit, pays gas, pays withdrawals
 *             and forwards revenue. It is the only platform wallet whose key this server holds (from the environment).
 *   ADMIN     the revenue wallet. PUBLIC address only: it only ever receives, its key is never loaded here.
 *
 * Both are on the internal transfer allowlist, so anything arriving in an agent wallet from them never creates credits.
 *
 * Safety:
 *  - The treasury can never be drained below what it owes: a revenue transfer may only move the SURPLUS =
 *      treasury IDLE − IDLE held by real players − withdrawals in flight − transfers in flight − reserve.
 *    Player balances are counted in full, welcome bonuses included, so the surplus is always conservative.
 *  - Same lifecycle as withdrawals: sign, COMMIT signature and bytes, then broadcast; unknown outcomes are re-sent as the SAME
 *    bytes (lands once); provably dead transactions return to pending. A transfer is never signed twice for the same row.
 */
import crypto from 'node:crypto';
import type { DB } from '../db.js';
import { audit } from '../db.js';
import { HttpError, log } from '../util.js';
import { walletConfig } from './config.js';
import { rawToDecimalString, type Chain } from './chain.js';
import { getTreasuryKeypair } from './keys.js';
import { getPolicy } from './policy.js';
import { clearIssue, raiseIssue } from './wallets.js';
import { assertNoSettlementHold } from '../finance/reconcile.js';
import { assertNotPaused, isPaused } from '../finance/pause.js';
import { ensureMemoSchema } from '../finance/memo/schema.js';

const nowIso = () => new Date().toISOString();
const MIN_GAS_LAMPORTS = 50_000_000n; // 0.05 SOL of gas kept in the treasury

export const transferRow = (db: DB, id: string) => db.prepare('SELECT * FROM platform_transfers WHERE id = ?').get(id) as any;
const sum = (db: DB, sql: string, ...a: any[]) => Number((db.prepare(sql).get(...a) as any).s ?? 0);

export function adminDestination(): string {
  const dest = walletConfig().adminAddress;
  if (!dest) throw new HttpError(400, 'The admin (revenue) wallet address is not configured', 'WALLET_NOT_CONFIGURED');
  return dest;
}

/** What the treasury holds, what it owes, and what is left over. All in whole IDLE (1 IDLE on chain = 1 IDLE in the ledger), floored. */
export async function platformPosition(db: DB, chain: Chain) {
  const c = walletConfig();
  const idle = c.mints.IDLE;
  const bal = await chain.platformBalances(idle.mint!);
  const treasuryAc = Number(bal.idle / 10n ** BigInt(idle.decimals));
  const players = sum(db, 'SELECT COALESCE(SUM(credits),0) s FROM users WHERE is_demo = 0');
  const withdrawalsOwed = sum(db, "SELECT COALESCE(SUM(amount_ac),0) s FROM withdrawals WHERE status IN ('pending','processing','manual_review','reconciliation_required')");
  ensureMemoSchema(db);
  // Per match platform fees not yet landed are owed to the admin wallet out of the treasury, like a queued transfer.
  const transfersOut = sum(db, "SELECT COALESCE(SUM(amount_ac),0) s FROM platform_transfers WHERE status IN ('pending','processing')")
    + sum(db, "SELECT COALESCE(SUM(amount),0) s FROM onchain_memo_events WHERE kind = 'platform_fee' AND status IN ('pending','funding')");
  const reserve = getPolicy(db).treasuryReserveAc;
  const surplus = Math.max(0, treasuryAc - players - withdrawalsOwed - transfersOut - reserve);
  return { treasuryIdle: rawToDecimalString(bal.idle, idle.decimals), treasurySol: rawToDecimalString(bal.sol, 9), treasuryAc, players, withdrawalsOwed, transfersOut, reserve, surplus };
}

/** The platform wallets with balances, for the admin console. Agent wallets are summarised by count. */
export async function platformWallets(db: DB, chain: Chain) {
  const c = walletConfig();
  const idle = c.mints.IDLE;
  const one = async (role: string, address: string | undefined) => {
    if (!address) return { role, address: null, sol: null, idle: null };
    try {
      const sol = await chain.getSolBalance(address);
      const tok = (await chain.getTokenAccountBalance(chain.ata(address, idle.mint!))) ?? 0n;
      return { role, address, sol: rawToDecimalString(sol, 9), idle: rawToDecimalString(tok, idle.decimals) };
    } catch {
      return { role, address, sol: null, idle: null };
    }
  };
  const agentWallets = sum(db, 'SELECT COUNT(*) s FROM wallets');
  return { agentWallets, treasury: await one('TREASURY', getTreasuryKeypair().publicKey.toBase58()), admin: await one('ADMIN', c.adminAddress) };
}

// ------------------------------------------------------------------ create + execute
export async function createRevenueTransfer(db: DB, chain: Chain, p: { amountAc: number; adminId?: number; source?: 'admin' | 'auto' }) {
  const c = walletConfig();
  if (!c.enabled) throw new HttpError(503, 'Wallet is not available', 'WALLET_DISABLED');
  assertNoSettlementHold(db); // a failed finance reconciliation blocks revenue transfers
  assertNotPaused(db); // emergency pause
  if (!Number.isInteger(p.amountAc) || p.amountAc <= 0) throw new HttpError(400, 'Enter a whole number of IDLE', 'BAD_AMOUNT');
  const destination = adminDestination();
  const pos = await platformPosition(db, chain);
  if (BigInt(Math.floor(Number(pos.treasurySol) * 1e9)) < MIN_GAS_LAMPORTS) throw new HttpError(409, 'The treasury needs more SOL for gas before moving funds', 'LOW_GAS');
  if (p.amountAc > pos.surplus) throw new HttpError(400, `Only ${pos.surplus.toLocaleString('en-US')} IDLE is surplus. The rest is owed to players or held as the reserve.`, 'EXCEEDS_SURPLUS');
  const id = crypto.randomUUID();
  const raw = BigInt(p.amountAc) * 10n ** BigInt(c.mints.IDLE.decimals);
  db.prepare("INSERT INTO platform_transfers (id, kind, destination, amount_ac, amount_raw, status, source, created_by) VALUES (?, 'revenue', ?, ?, ?, 'pending', ?, ?)").run(id, destination, p.amountAc, raw.toString(), p.source ?? 'admin', p.adminId ?? null);
  if (p.adminId) audit(db, p.adminId, 'wallet.revenue_transfer', 'platform_transfer', id, { amountAc: p.amountAc, destination });
  log.info('platform_transfer.created', { id, amountAc: p.amountAc, destination });
  await executeTransfer(db, chain, id);
  return transferRow(db, id);
}

const inFlight = new Set<string>();
export async function executeTransfer(db: DB, chain: Chain, id: string, waitMs = walletConfig().verifyWaitMs) {
  if (inFlight.has(id)) return;
  if (isPaused(db)) return; // emergency pause: a pending transfer is not signed until the pause is lifted
  inFlight.add(id);
  try {
    const c = walletConfig();
    const t = transferRow(db, id);
    if (!t || t.status !== 'pending') return;
    let signed;
    try {
      const bal = await chain.platformBalances(c.mints.IDLE.mint!);
      if (bal.idle < BigInt(t.amount_raw)) throw new Error('The treasury does not hold enough IDLE');
      signed = await chain.buildPayout({ to: t.destination, mint: c.mints.IDLE.mint!, decimals: c.mints.IDLE.decimals, amountRaw: BigInt(t.amount_raw), memo: `sax:revenue:${t.id}` });
    } catch (e) {
      db.prepare('UPDATE platform_transfers SET attempts = attempts + 1, note = ?, updated_at = ? WHERE id = ?').run(String((e as Error).message).slice(0, 200), nowIso(), id);
      return; // nothing was sent
    }
    // Durable claim BEFORE any money moves.
    const claimed = db.prepare("UPDATE platform_transfers SET status = 'processing', tx_signature = ?, lvbh = ?, tx_b64 = ?, attempts = attempts + 1, note = NULL, updated_at = ? WHERE id = ? AND status = 'pending'").run(signed.signature, signed.lastValidBlockHeight, signed.rawB64, nowIso(), id);
    if (Number(claimed.changes) !== 1) return;
    log.info('platform_transfer.signed', { id, signature: signed.signature });
    const err = await chain.broadcast(signed.rawB64);
    if (err) log.warn('platform_transfer.broadcast_error', { id, err });
    let state: string;
    try { state = await chain.waitForState(signed.signature, signed.lastValidBlockHeight, waitMs); } catch { state = 'unknown'; }
    applyState(db, transferRow(db, id), state, signed.signature);
  } finally {
    inFlight.delete(id);
  }
}

function applyState(db: DB, t: any, state: string, signature: string) {
  if (!t || t.status !== 'processing' || t.tx_signature !== signature) {
    if (state === 'confirmed' && t && t.tx_signature !== signature) raiseIssue(db, 'transfer_untracked_payout', 'critical', 'platform_transfer', t.id, { landed: signature, rowSignature: t.tx_signature });
    return;
  }
  if (state === 'confirmed') {
    db.prepare("UPDATE platform_transfers SET status = 'completed', completed_at = ?, tx_b64 = NULL, lvbh = NULL, updated_at = ? WHERE id = ? AND status = 'processing'").run(nowIso(), nowIso(), t.id);
    log.info('platform_transfer.completed', { id: t.id, amountAc: t.amount_ac, signature });
  } else if (state === 'failed' || state === 'expired') {
    log.warn('platform_transfer.not_landed', { id: t.id, signature, state });
    db.prepare("UPDATE platform_transfers SET status = 'pending', tx_signature = NULL, tx_b64 = NULL, lvbh = NULL, updated_at = ? WHERE id = ? AND status = 'processing'").run(nowIso(), t.id);
  }
}

/** Resolve transfers left processing (crash, timeout, RPC error after broadcast) by asking the chain; then retry pending ones. */
export async function reconcileTransfers(db: DB, chain: Chain) {
  for (const t of db.prepare("SELECT * FROM platform_transfers WHERE status = 'processing'").all() as any[]) {
    let state = 'unknown';
    try {
      if (!t.tx_signature || t.lvbh == null) throw new Error('no signature');
      state = await chain.getState(t.tx_signature, t.lvbh);
    } catch { /* stay unknown */ }
    if (state === 'unknown' && t.tx_b64) {
      await chain.broadcast(t.tx_b64); // same signed bytes: can only land once
      try { state = await chain.getState(t.tx_signature, t.lvbh); } catch { state = 'unknown'; }
    }
    applyState(db, t, state, t.tx_signature);
  }
  for (const t of db.prepare("SELECT id FROM platform_transfers WHERE status = 'pending' AND attempts < 6").all() as any[]) await executeTransfer(db, chain, t.id, 0);
}

export function cancelTransfer(db: DB, id: string, adminId: number) {
  const r = db.prepare("UPDATE platform_transfers SET status = 'failed', note = 'cancelled by admin', updated_at = ? WHERE id = ? AND status = 'pending'").run(nowIso(), id);
  if (Number(r.changes) !== 1) throw new HttpError(409, 'Only a pending transfer can be cancelled', 'NOT_PENDING');
  audit(db, adminId, 'wallet.revenue_transfer_cancel', 'platform_transfer', id);
  return transferRow(db, id);
}

/** Worker: when enabled, forward the surplus to the ADMIN (revenue) wallet once it reaches the threshold. */
export async function autoRevenueSweep(db: DB, chain: Chain) {
  const p = getPolicy(db);
  if (!p.revenueSweepEnabled || !walletConfig().adminAddress) return null;
  if (isPaused(db)) return null;
  if (db.prepare("SELECT 1 FROM platform_transfers WHERE status IN ('pending','processing')").get()) return null;
  const pos = await platformPosition(db, chain);
  if (pos.surplus < Math.max(1, p.revenueSweepThresholdAc)) return null;
  return createRevenueTransfer(db, chain, { amountAc: pos.surplus, source: 'auto' });
}

/** Worker: balance checks. Issues clear themselves when the condition goes away. */
export async function checkPlatformBalances(db: DB, chain: Chain) {
  const pos = await platformPosition(db, chain);
  // The treasury was called MID in earlier builds: close any issue raised under the old names.
  clearIssue(db, 'mid_low_sol', 'MID');
  clearIssue(db, 'mid_insufficient_idle', 'MID');
  if (BigInt(Math.floor(Number(pos.treasurySol) * 1e9)) < MIN_GAS_LAMPORTS) raiseIssue(db, 'treasury_low_sol', 'warning', 'wallet', 'TREASURY', { sol: pos.treasurySol });
  else clearIssue(db, 'treasury_low_sol', 'TREASURY');
  // The treasury must be able to move what is already queued: withdrawals and transfers.
  const needed = pos.withdrawalsOwed + pos.transfersOut;
  if (pos.treasuryAc < needed) raiseIssue(db, 'treasury_insufficient_idle', 'critical', 'wallet', 'TREASURY', { held: pos.treasuryAc, needed });
  else clearIssue(db, 'treasury_insufficient_idle', 'TREASURY');
  return pos;
}

export const transferDto = (t: any) => ({
  id: t.id, kind: 'revenue' as const, destination: t.destination, amountAc: t.amount_ac, status: t.status, signature: t.tx_signature ?? null,
  source: t.source, note: t.note ?? null, attempts: t.attempts, createdAt: t.created_at, completedAt: t.completed_at ?? null,
});
