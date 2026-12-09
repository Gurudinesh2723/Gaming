/**
 * Withdrawals and payout addresses.
 *
 * Lifecycle:  request (IDLE debited immediately = reserved) → pending → [auto worker or admin settles] → processing → completed
 *                                                              ↘ admin declines / user cancels → failed (IDLE refunded)
 *
 *  Extended lifecycle (statuses are lowercase in the table):
 *    pending > manual_review (admin hold or program cap) > pending (approve) | rejected (refund)
 *    processing > reconciliation_required (chain cannot be asked, or chain and row disagree) > completed | pending (admin resolves)
 *  Funds stay reserved (debited) in every open status, and no open status is refunded without an admin decision.
 *  Settlement is refused while a finance reconciliation hold is set (in flight payouts are still reconciled).
 *  Path: plain treasury transfer by default. With WITHDRAWAL_PROGRAM_ENABLED=1 and a complete configuration the server signs
 *  an attestation and the relayer sends [ed25519, withdraw] to the program (doc 09); the program's nonce account makes a
 *  second release of the same request impossible.
 *  - Policy (admin tunable, see config.ts): minimum, per request and 24h caps, "must have deposited", and bonus wagering:
 *    welcome and daily bonuses only become withdrawable after an equal amount has been spent on entry fees, so a free grant
 *    cannot be farmed out through many accounts.
 *  - A withdrawal pays ONLY the user's registered payout address. The first address is active immediately; a change waits
 *    out a cooldown, so a stolen session cannot redirect funds at once.
 *  - Never pays twice: a payout is signed first and committed as `processing` with its signature BEFORE broadcast. A repeated or
 *    concurrent settle skips it. An unconfirmed payout stays `processing` until the chain proves it landed (→ completed) or can
 *    never land (→ pending, safe to settle again). Unknown outcomes are re-sent as the SAME signed bytes.
 */
import crypto from 'node:crypto';
import { PublicKey } from '@solana/web3.js';
import type { DB } from '../db.js';
import { audit, tx as dbtx } from '../db.js';
import { applyCredit, balanceOf } from '../credits.js';
import { queueWithdrawalDecision, sendWithdrawalDecisionNow } from '../finance/memoHooks.js';
import { tryNotify } from '../notifications.js';
import { HttpError, log } from '../util.js';
import { walletConfig } from './config.js';
import { rawToDecimalString, type Chain } from './chain.js';
import { getPolicy } from './policy.js';
import { platformControlled, raiseIssue, validateExternalAddress } from './wallets.js';
import { balanceBuckets } from '../finance/buckets.js';
import { assertNoSettlementHold, getHold } from '../finance/reconcile.js';
import { assertNotPaused, isPaused } from '../finance/pause.js';
import { requestIdFromUuid, signAttestation } from '../finance/attestation.js';
import { attestationSigner, withdrawalProgramConfig } from '../finance/withdrawalProgram.js';

const nowIso = () => new Date().toISOString();
const BONUS_KINDS = ['signup', 'agent_bonus', 'daily', 'migration_topup'];
const WAGER_KINDS = ['match_entry', 'tournament_entry', 'challenge_stake', 'ranked_entry', 'match_refund', 'tournament_refund', 'challenge_refund', 'ranked_refund'];
/** After this many failed program attempts the request goes to manual review instead of retrying forever. */
export const MAX_PROGRAM_ATTEMPTS = 3;
/** After this many consecutive failed chain lookups a processing withdrawal needs a human (it is never re-signed). */
export const MAX_RECONCILE_ERRORS = 10;
const qs = (n: number) => Array(n).fill('?').join(',');

// ------------------------------------------------------------------ payout addresses
function addrRows(db: DB, userId: number) {
  const rows = db.prepare("SELECT * FROM payout_addresses WHERE user_id = ? AND status IN ('active','pending')").all(userId) as any[];
  return { active: rows.find((r) => r.status === 'active'), pending: rows.find((r) => r.status === 'pending') };
}
/** Promotes a pending address whose cooldown has passed. */
function promoteDue(db: DB, userId: number) {
  return dbtx(db, () => {
    let { active, pending } = addrRows(db, userId);
    if (pending && Date.parse(pending.effective_at) <= Date.now()) {
      if (active) db.prepare("UPDATE payout_addresses SET status = 'superseded' WHERE id = ?").run(active.id);
      db.prepare("UPDATE payout_addresses SET status = 'active' WHERE id = ?").run(pending.id);
      [active, pending] = [{ ...pending, status: 'active' }, undefined];
    }
    return { active, pending };
  });
}

export function payoutAddressInfo(db: DB, userId: number) {
  const { active, pending } = promoteDue(db, userId);
  return { active: active?.address ?? null, pending: pending?.address ?? null, pendingEffectiveAt: pending?.effective_at ?? null, cooldownHours: getPolicy(db).payoutAddressCooldownHours };
}

export function setPayoutAddress(db: DB, userId: number, address: string) {
  let a: string;
  try { a = validateExternalAddress(address); } catch (e) { throw new HttpError(400, (e as Error).message, 'BAD_ADDRESS'); }
  if (platformControlled(db, [a]).size) throw new HttpError(400, 'That address belongs to the platform. Register your own external wallet.', 'PLATFORM_ADDRESS');
  const cooldownH = getPolicy(db).payoutAddressCooldownHours;
  dbtx(db, () => {
    const { active, pending } = promoteDue(db, userId);
    const now = new Date();
    if (!active) {
      db.prepare("INSERT INTO payout_addresses (user_id, address, status, effective_at) VALUES (?, ?, 'active', ?)").run(userId, a, now.toISOString());
    } else if (active.address === a) {
      if (pending) db.prepare("UPDATE payout_addresses SET status = 'cancelled' WHERE id = ?").run(pending.id); // changing back cancels the change
    } else {
      if (pending) db.prepare("UPDATE payout_addresses SET status = 'cancelled' WHERE id = ?").run(pending.id);
      const eff = new Date(now.getTime() + cooldownH * 3600_000).toISOString();
      db.prepare("INSERT INTO payout_addresses (user_id, address, status, effective_at) VALUES (?, ?, 'pending', ?)").run(userId, a, eff);
      tryNotify(db, { userId, kind: 'payout_address_change', title: 'Payout address change requested', body: `A new payout address takes effect after ${cooldownH} hours. If this was not you, cancel it in your wallet.` });
    }
    audit(db, userId, 'wallet.payout_address', 'user', userId, { address: a });
  });
  return payoutAddressInfo(db, userId);
}

// ------------------------------------------------------------------ what can be withdrawn
export function withdrawableInfo(db: DB, userId: number) {
  const balance = balanceOf(db, userId);
  // grants, net of joining bonus reversals (negative signup_adjust rows)
  const bonuses = Math.max(0, (db.prepare(`SELECT COALESCE(SUM(amount),0) s FROM credit_tx WHERE user_id = ? AND ((amount > 0 AND (kind IN (${qs(BONUS_KINDS.length)}) OR kind = 'admin_adjust')) OR kind = 'signup_adjust')`).get(userId, ...BONUS_KINDS) as any).s as number);
  const wagered = Math.max(0, -((db.prepare(`SELECT COALESCE(SUM(amount),0) s FROM credit_tx WHERE user_id = ? AND kind IN (${qs(WAGER_KINDS.length)})`).get(userId, ...WAGER_KINDS) as any).s as number));
  const deposited = (db.prepare("SELECT COALESCE(SUM(ac_amount),0) s FROM chain_deposits WHERE user_id = ? AND status = 'credited'").get(userId) as any).s as number;
  const locked = Math.max(0, bonuses - wagered);
  return { balance, bonusesGranted: bonuses, wagered, lockedBonus: locked, withdrawable: Math.max(0, balance - locked), lifetimeDeposited: deposited };
}

// ------------------------------------------------------------------ request
export function requestWithdrawal(db: DB, userId: number, amountAc: number, destination?: string) {
  const c = walletConfig();
  if (!c.enabled) throw new HttpError(503, 'Wallet is not available', 'WALLET_DISABLED');
  if (!Number.isInteger(amountAc) || amountAc <= 0) throw new HttpError(400, 'Enter a whole number of IDLE to withdraw', 'BAD_AMOUNT');
  const p = getPolicy(db);
  if (amountAc < p.minWithdrawalAc) throw new HttpError(400, `Minimum withdrawal is ${p.minWithdrawalAc.toLocaleString('en-US')} IDLE`, 'BELOW_MINIMUM');
  if (p.maxWithdrawalPerRequestAc > 0 && amountAc > p.maxWithdrawalPerRequestAc) throw new HttpError(400, `Maximum withdrawal per request is ${p.maxWithdrawalPerRequestAc.toLocaleString('en-US')} IDLE`, 'ABOVE_MAXIMUM');
  const idle = c.mints.IDLE;
  const raw = BigInt(amountAc) * 10n ** BigInt(idle.decimals);
  return dbtx(db, () => {
    if (p.maxDailyWithdrawalAc > 0) {
      const since = new Date(Date.now() - 24 * 3600_000).toISOString();
      const recent = (db.prepare("SELECT COALESCE(SUM(amount_ac),0) s FROM withdrawals WHERE user_id = ? AND status NOT IN ('failed','rejected') AND created_at >= ?").get(userId, since) as any).s as number;
      if (recent + amountAc > p.maxDailyWithdrawalAc) throw new HttpError(400, `Daily withdrawal limit is ${p.maxDailyWithdrawalAc.toLocaleString('en-US')} IDLE. You can withdraw ${Math.max(0, p.maxDailyWithdrawalAc - recent).toLocaleString('en-US')} IDLE more right now.`, 'DAILY_LIMIT');
    }
    const w = withdrawableInfo(db, userId);
    if (w.balance < p.minWithdrawalAc) throw new HttpError(400, `Your balance must reach ${p.minWithdrawalAc.toLocaleString('en-US')} IDLE before you can withdraw. You have ${w.balance.toLocaleString('en-US')} IDLE.`, 'BALANCE_BELOW_MINIMUM', { balance: w.balance, required: p.minWithdrawalAc });
    if (p.withdrawalRequiresDeposit && w.lifetimeDeposited < 1) throw new HttpError(400, 'Make at least one deposit before withdrawing. Welcome bonuses alone cannot be withdrawn.', 'DEPOSIT_REQUIRED');
    if (p.bonusWageringRequired && amountAc > w.withdrawable) throw new HttpError(400, `Only ${w.withdrawable.toLocaleString('en-US')} IDLE is withdrawable right now: ${w.lockedBonus.toLocaleString('en-US')} IDLE of bonuses must first be spent on entry fees.`, 'BONUS_LOCKED');
    // Hard floor, independent of the admin policy switches: promotional IDLE that has not been wagered is never withdrawable.
    const buckets = balanceBuckets(db, userId);
    if (amountAc > buckets.withdrawable) throw new HttpError(400, `Only ${buckets.withdrawable.toLocaleString('en-US')} IDLE is withdrawable right now: promotional IDLE must first be spent on entry fees.`, 'BONUS_LOCKED');
    if (amountAc > w.balance) throw new HttpError(402, 'Not enough IDLE Tokens', 'INSUFFICIENT_CREDITS', { balance: w.balance, required: amountAc });

    let { active } = promoteDue(db, userId);
    if (!active) {
      if (!destination) throw new HttpError(400, 'Register a payout address first', 'NO_PAYOUT_ADDRESS');
      setPayoutAddress(db, userId, destination);
      active = promoteDue(db, userId).active;
    } else if (destination && validateOrThrow(destination) !== active.address) {
      throw new HttpError(400, 'That is not your registered payout address. Change it in your wallet; the change takes effect after a cooldown.', 'ADDRESS_MISMATCH');
    }
    const id = crypto.randomUUID();
    db.prepare("INSERT INTO withdrawals (id, user_id, amount_ac, amount_raw, destination, status) VALUES (?, ?, ?, ?, ?, 'pending')").run(id, userId, amountAc, raw.toString(), active!.address);
    // Reserve now: the debit is the escrow. Throws 402 and rolls everything back if the balance moved.
    applyCredit(db, userId, -amountAc, 'withdrawal', `withdraw:${id}`, `Withdrawal · ${amountAc.toLocaleString('en-US')} IDLE`, `withdrawal:${id}`);
    audit(db, userId, 'wallet.withdraw_request', 'withdrawal', id, { amountAc });
    log.info('withdrawal.requested', { withdrawalId: id, userId, amountAc });
    return withdrawalRow(db, id);
  });
}
function validateOrThrow(a: string) {
  try { return validateExternalAddress(a); } catch (e) { throw new HttpError(400, (e as Error).message, 'BAD_ADDRESS'); }
}
export const withdrawalRow = (db: DB, id: string) => db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id) as any;

/** Refund a withdrawal that was never sent. `by` = user cancelling or an admin declining. The refund key is shared, so it can only ever refund once. */
export function failWithdrawal(db: DB, id: string, by: { userId?: number; adminId?: number }) {
  return refundWithdrawal(db, id, by, { final: 'failed', from: ['pending'], note: by.adminId ? 'declined by admin' : 'cancelled by user' });
}

/** Admin rejection (compliance or risk): pending or manual_review becomes rejected and is refunded. Never from processing or reconciliation_required. */
export function rejectWithdrawal(db: DB, id: string, adminId: number, reason = '') {
  return refundWithdrawal(db, id, { adminId }, { final: 'rejected', from: ['pending', 'manual_review'], note: `rejected by admin${reason ? `: ${reason}` : ''}`.slice(0, 300) });
}

function refundWithdrawal(db: DB, id: string, by: { userId?: number; adminId?: number }, o: { final: 'failed' | 'rejected'; from: string[]; note: string }) {
  return dbtx(db, () => {
    const w = withdrawalRow(db, id);
    if (!w || (by.userId && w.user_id !== by.userId)) throw new HttpError(404, 'Withdrawal not found', 'NOT_FOUND');
    if (!o.from.includes(w.status)) throw new HttpError(409, `This withdrawal is already ${w.status}`, 'NOT_PENDING');
    const r = db.prepare(`UPDATE withdrawals SET status = ?, note = ?, updated_at = ? WHERE id = ? AND status IN (${qs(o.from.length)})`).run(o.final, o.note, nowIso(), id, ...o.from);
    if (Number(r.changes) !== 1) throw new HttpError(409, 'This withdrawal is no longer pending', 'NOT_PENDING');
    applyCredit(db, w.user_id, w.amount_ac, 'withdrawal_refund', `refund:withdraw:${id}`, 'Withdrawal refunded', `withdrawal:${id}`);
    if (by.adminId) {
      queueWithdrawalDecision(db, w, 'rejected'); // MidEarth admin_reject_withdrawal, sent by the memo worker
      audit(db, by.adminId, o.final === 'rejected' ? 'wallet.withdraw_reject' : 'wallet.withdraw_decline', 'withdrawal', id);
      tryNotify(db, { userId: w.user_id, kind: 'withdrawal_failed', title: o.final === 'rejected' ? 'Withdrawal not approved' : 'Withdrawal declined', body: `Your withdrawal of ${w.amount_ac.toLocaleString('en-US')} IDLE was not approved and the IDLE was returned to your balance.` });
    }
    return withdrawalRow(db, id);
  });
}

/** Admin hold: pending to manual_review. The IDLE stays reserved; nothing is sent while a request is in review. */
export function flagWithdrawalForReview(db: DB, id: string, reason: string, adminId: number | null) {
  return dbtx(db, () => {
    const r = db.prepare("UPDATE withdrawals SET status = 'manual_review', review_reason = ?, updated_at = ? WHERE id = ? AND status = 'pending'").run(reason.slice(0, 300), nowIso(), id);
    if (Number(r.changes) !== 1) throw new HttpError(409, 'Only a pending withdrawal can be held for review', 'NOT_PENDING');
    audit(db, adminId, 'wallet.withdraw_review', 'withdrawal', id, { reason });
    return withdrawalRow(db, id);
  });
}
/** manual_review to pending (a human approved it; the normal settle or auto path then pays it). */
export function approveWithdrawal(db: DB, id: string, adminId: number) {
  return dbtx(db, () => {
    const r = db.prepare("UPDATE withdrawals SET status = 'pending', review_reason = NULL, note = NULL, updated_at = ? WHERE id = ? AND status = 'manual_review'").run(nowIso(), id);
    if (Number(r.changes) !== 1) throw new HttpError(409, 'This withdrawal is not in manual review', 'NOT_IN_REVIEW');
    audit(db, adminId, 'wallet.withdraw_approve', 'withdrawal', id);
    return withdrawalRow(db, id);
  });
}
/**
 * An admin looked at the chain and decided a reconciliation_required withdrawal: `paid` (the release did happen) completes it,
 * `not_paid` returns it to pending (a program withdrawal re checks its nonce before it is ever sent again).
 */
export function resolveReconciliation(db: DB, id: string, outcome: 'paid' | 'not_paid', adminId: number, opts: { signature?: string; note: string }) {
  if (!opts.note?.trim()) throw new HttpError(400, 'A note is required', 'NOTE_REQUIRED');
  return dbtx(db, () => {
    const w = withdrawalRow(db, id);
    if (!w) throw new HttpError(404, 'Withdrawal not found', 'NOT_FOUND');
    if (w.status !== 'reconciliation_required') throw new HttpError(409, 'This withdrawal does not need reconciliation', 'NOT_RECONCILIATION');
    if (outcome === 'paid') {
      db.prepare("UPDATE withdrawals SET status = 'completed', completed_at = ?, tx_signature = COALESCE(?, tx_signature), payout_tx_b64 = NULL, payout_lvbh = NULL, note = ?, updated_at = ? WHERE id = ?").run(nowIso(), opts.signature ?? null, opts.note.slice(0, 300), nowIso(), id);
    } else {
      db.prepare("UPDATE withdrawals SET status = 'pending', tx_signature = NULL, payout_tx_b64 = NULL, payout_lvbh = NULL, reconcile_attempts = 0, note = ?, updated_at = ? WHERE id = ?").run(opts.note.slice(0, 300), nowIso(), id);
    }
    audit(db, adminId, 'wallet.withdraw_resolve', 'withdrawal', id, { outcome, signature: opts.signature ?? null });
    return withdrawalRow(db, id);
  });
}
function toReconciliation(db: DB, w: any, reason: string) {
  db.prepare("UPDATE withdrawals SET status = 'reconciliation_required', review_reason = ?, updated_at = ? WHERE id = ? AND status IN ('processing','pending')").run(reason.slice(0, 300), nowIso(), w.id);
  raiseIssue(db, 'withdrawal_reconciliation_required', 'critical', 'withdrawal', w.id, { reason, signature: w.tx_signature ?? null });
  log.warn('withdrawal.reconciliation_required', { withdrawalId: w.id, reason });
}

// ------------------------------------------------------------------ settlement
function applyPayoutState(db: DB, w: any, state: string) {
  if (state === 'confirmed') {
    db.prepare("UPDATE withdrawals SET status = 'completed', completed_at = ?, payout_tx_b64 = NULL, payout_lvbh = NULL, updated_at = ? WHERE id = ? AND status = 'processing'").run(nowIso(), nowIso(), w.id);
    log.info('withdrawal.completed', { withdrawalId: w.id, userId: w.user_id, signature: w.tx_signature });
    tryNotify(db, { userId: w.user_id, kind: 'withdrawal_completed', title: `Withdrawal sent · ${w.amount_ac.toLocaleString('en-US')} IDLE`, body: `${rawToDecimalString(BigInt(w.amount_raw), walletConfig().mints.IDLE.decimals)} IDLE was sent to your payout address.`, data: { signature: w.tx_signature } });
  } else if (state === 'failed' || state === 'expired') {
    // The funds provably did not move: back to pending so it can be settled again.
    log.warn('withdrawal.payout_not_landed', { withdrawalId: w.id, signature: w.tx_signature, state });
    const escalate = w.method === 'program' && Number(w.attempts) >= MAX_PROGRAM_ATTEMPTS;
    db.prepare("UPDATE withdrawals SET status = ?, review_reason = ?, tx_signature = NULL, payout_lvbh = NULL, payout_tx_b64 = NULL, updated_at = ? WHERE id = ? AND status = 'processing'").run(escalate ? 'manual_review' : 'pending', escalate ? `program path failed ${w.attempts} times (last ${state})` : null, nowIso(), w.id);
  }
}

/** Resolve withdrawals left `processing` (crash, timeout, RPC error after broadcast) by asking the chain. */
export async function reconcileProcessing(db: DB, chain: Chain) {
  const out: { id: string; state: string }[] = [];
  for (const w of db.prepare("SELECT * FROM withdrawals WHERE status = 'processing'").all() as any[]) {
    let state = 'unknown';
    let errored = false;
    try {
      if (!w.tx_signature || w.payout_lvbh == null) throw new Error('processing withdrawal has no signature');
      state = await chain.getState(w.tx_signature, w.payout_lvbh);
    } catch (e) {
      log.warn('withdrawal.reconcile_error', { withdrawalId: w.id, err: String((e as Error)?.message) });
      errored = true;
    }
    if (state === 'unknown' && w.payout_tx_b64) {
      await chain.broadcast(w.payout_tx_b64); // same signed bytes: can only land once
      try { state = await chain.getState(w.tx_signature, w.payout_lvbh); errored = false; } catch { state = 'unknown'; errored = true; }
    }
    if (errored) {
      const n = Number(w.reconcile_attempts ?? 0) + 1;
      db.prepare('UPDATE withdrawals SET reconcile_attempts = ? WHERE id = ?').run(n, w.id);
      if (n >= MAX_RECONCILE_ERRORS) { toReconciliation(db, w, `chain lookups failed ${n} times; verify the signature on an explorer`); state = 'reconciliation_required'; }
    } else if (Number(w.reconcile_attempts ?? 0) > 0) db.prepare('UPDATE withdrawals SET reconcile_attempts = 0 WHERE id = ?').run(w.id);
    if (state !== 'reconciliation_required') applyPayoutState(db, w, state);
    out.push({ id: w.id, state });
  }
  return out;
}

export async function settleWithdrawals(db: DB, chain: Chain, ids: string[], opts: { source: 'admin' | 'auto'; autoCapAc?: number; adminId?: number; waitMs?: number } = { source: 'admin' }) {
  const c = walletConfig();
  const idle = c.mints.IDLE;
  await reconcileProcessing(db, chain);
  assertNoSettlementHold(db); // a failed finance reconciliation blocks new payouts (in flight ones were reconciled above)
  assertNotPaused(db); // emergency pause: nothing new is signed or sent
  const prog = withdrawalProgramConfig();
  if (prog.flag && !prog.active) log.warn('withdrawal.program_misconfigured', { problems: prog.problems }); // falls back to the plain transfer path
  const results: { id: string; ok: boolean; status?: string; signature?: string; error?: string }[] = [];
  for (const id of ids) {
    const w = withdrawalRow(db, id);
    if (!w) { results.push({ id, ok: false, error: 'not found' }); continue; }
    if (w.status !== 'pending') { results.push({ id, ok: false, error: `not pending (status ${w.status})` }); continue; }
    if (opts.autoCapAc !== undefined && opts.autoCapAc > 0 && w.amount_ac > opts.autoCapAc) { results.push({ id, ok: false, error: 'above the auto payout limit' }); continue; }
    let signed;
    let method: 'transfer' | 'program' = 'transfer';
    let attExpiry: number | null = null;
    try {
      if (w.method === 'program' && !prog.active && Number(w.attestation_expiry ?? 0) > Math.floor(Date.now() / 1000)) {
        throw new Error('An earlier program attestation for this withdrawal is still valid; wait for it to expire before using another path');
      }
      if (prog.active && c.mode !== 'off') {
        method = 'program';
        const rid = requestIdFromUuid(w.id);
        const capAc = prog.maxPerTxAc;
        if (capAc > 0 && w.amount_ac > capAc) {
          db.prepare("UPDATE withdrawals SET status = 'manual_review', review_reason = ?, updated_at = ? WHERE id = ? AND status = 'pending'").run(`amount exceeds the program cap of ${capAc} IDLE`, nowIso(), id);
          results.push({ id, ok: false, status: 'manual_review', error: `Above the program cap of ${capAc} IDLE; moved to manual review` });
          continue;
        }
        // Check the chain BEFORE signing anything new: if the nonce already exists, the release happened (or is a ghost) and we must not send again.
        if (await chain.withdrawalNonceUsed({ programId: prog.programId!.toBase58(), config: prog.config!.toBase58(), requestId: rid })) {
          toReconciliation(db, w, 'the program nonce for this request already exists on chain but no confirmed signature is recorded');
          results.push({ id, ok: false, status: 'reconciliation_required', error: 'The chain already shows a release for this request. Marked for reconciliation, nothing was sent.' });
          continue;
        }
        const vaultBal = chain.mode === 'sim' ? (await chain.platformBalances(idle.mint!)).idle : (await chain.getTokenAccountBalance(prog.vault!)) ?? 0n;
        if (vaultBal < BigInt(w.amount_raw)) throw new Error('The withdrawal vault does not hold enough IDLE for this payout');
        const signer = attestationSigner();
        attExpiry = Math.floor(Date.now() / 1000) + prog.ttlSecs;
        const att = await signAttestation(signer, { programId: prog.programId!, config: prog.config!, mint: prog.mint!, recipient: new PublicKey(w.destination), amount: BigInt(w.amount_raw), requestId: rid, expiry: attExpiry });
        signed = await chain.buildProgramWithdrawal({
          programId: prog.programId!.toBase58(), configAdmin: prog.configAdmin!.toBase58(), config: prog.config!.toBase58(), vault: prog.vault!, mint: idle.mint!, decimals: idle.decimals,
          to: w.destination, amountRaw: BigInt(w.amount_raw), requestId: rid, expiry: attExpiry, authority: signer.publicKey.toBase58(), message: att.message, signature: att.signature,
        });
      } else {
        const bal = await chain.platformBalances(idle.mint!);
        if (bal.idle < BigInt(w.amount_raw)) throw new Error('The treasury does not hold enough IDLE for this payout');
        signed = await chain.buildPayout({ to: w.destination, mint: idle.mint!, decimals: idle.decimals, amountRaw: BigInt(w.amount_raw), memo: `sax:withdrawal:${w.id}` });
      }
    } catch (e) {
      results.push({ id, ok: false, error: (e as Error).message });
      db.prepare('UPDATE withdrawals SET attempts = attempts + 1, updated_at = ? WHERE id = ?').run(nowIso(), id);
      continue; // nothing was sent
    }
    // Durable claim BEFORE any money moves.
    const claimed = db.prepare("UPDATE withdrawals SET status = 'processing', tx_signature = ?, payout_lvbh = ?, payout_tx_b64 = ?, payout_source = ?, method = ?, attestation_expiry = ?, attempts = attempts + 1, updated_at = ? WHERE id = ? AND status = 'pending'").run(signed.signature, signed.lastValidBlockHeight, signed.rawB64, opts.source, method, attExpiry, nowIso(), id);
    if (Number(claimed.changes) !== 1) { results.push({ id, ok: false, error: 'resolved elsewhere meanwhile' }); continue; }
    if (opts.adminId) audit(db, opts.adminId, 'wallet.withdraw_settle', 'withdrawal', id, { signature: signed.signature });
    log.info('withdrawal.signed', { withdrawalId: id, userId: w.user_id, source: opts.source, signature: signed.signature });
    // MidEarth: the approval of this ticket goes on chain (admin_approve_withdrawal) before the payout is broadcast. Evidence only.
    queueWithdrawalDecision(db, w, 'approved');
    await sendWithdrawalDecisionNow(db, chain, id, 'approved');

    const err = await chain.broadcast(signed.rawB64);
    if (err) log.warn('withdrawal.broadcast_error', { withdrawalId: id, err });
    let state: string;
    try {
      state = await chain.waitForState(signed.signature, signed.lastValidBlockHeight, opts.waitMs ?? c.verifyWaitMs);
    } catch {
      state = 'unknown';
    }
    const now = withdrawalRow(db, id);
    if (now.status === 'processing' && now.tx_signature === signed.signature) {
      applyPayoutState(db, now, state);
    } else if (state === 'confirmed') {
      // Landed, but the row no longer records this signature: money left under a signature the DB lost track of.
      raiseIssue(db, 'withdrawal_untracked_payout', 'critical', 'withdrawal', id, { landed: signed.signature, rowSignature: now.tx_signature, rowStatus: now.status });
      if (['pending', 'processing'].includes(now.status)) toReconciliation(db, now, `a payout landed under signature ${signed.signature} that the row does not record`);
    }
    const after = withdrawalRow(db, id);
    results.push(
      state === 'confirmed' ? { id, ok: true, status: after.status, signature: signed.signature }
      : state === 'unknown' ? { id, ok: false, status: after.status, signature: signed.signature, error: 'Sent but not confirmed yet. It stays processing and is reconciled automatically. Do not resend.' }
      : { id, ok: false, status: after.status, error: `Payout ${state} on chain; returned to pending` },
    );
  }
  return results;
}

/** When the admin enables auto withdrawals, pending requests up to the cap are paid without a click. */
export async function processAutoWithdrawals(db: DB, chain: Chain, limit = 20) {
  const p = getPolicy(db);
  if (!p.autoWithdrawals) return 0;
  if (getHold(db)) return 0; // reconciliation hold: no automatic payouts
  if (isPaused(db)) return 0; // emergency pause
  const rows = db.prepare("SELECT id, amount_ac, note FROM withdrawals WHERE status = 'pending' ORDER BY created_at LIMIT ?").all(limit * 3) as any[];
  const ids = rows.filter((r) => (p.autoWithdrawalMaxAc === 0 || r.amount_ac <= p.autoWithdrawalMaxAc) && !String(r.note ?? '').includes('[auto-halted]')).slice(0, limit).map((r) => r.id as string);
  if (!ids.length) return 0;
  const res = await settleWithdrawals(db, chain, ids, { source: 'auto', autoCapAc: p.autoWithdrawalMaxAc, waitMs: 0 });
  for (const r of res) {
    if (r.status === 'completed' || r.status === 'processing') continue;
    const w = withdrawalRow(db, r.id);
    if (!w || w.status !== 'pending') continue;
    const tries = Number(/\[auto-retry:(\d+)\]/.exec(w.note ?? '')?.[1] ?? 0) + 1;
    const base = String(w.note ?? '').replace(/\s*\[auto-retry:\d+\]/, '').replace(/\s*\[auto-halted\]/, '').trim();
    db.prepare('UPDATE withdrawals SET note = ? WHERE id = ?').run(`${base} [auto-retry:${tries}]${tries >= 3 ? ' [auto-halted]' : ''}`.trim(), w.id);
  }
  return ids.length;
}

export function withdrawalDto(w: any, admin = false) {
  return {
    id: w.id, amountAc: w.amount_ac, idle: rawToDecimalString(BigInt(w.amount_raw), walletConfig().mints.IDLE.decimals), destination: w.destination,
    status: w.status, method: w.method ?? 'transfer', signature: w.tx_signature ?? null, note: admin ? w.note ?? null : w.note?.includes('declined') || w.note?.includes('cancelled') ? w.note : null,
    createdAt: w.created_at, completedAt: w.completed_at ?? null,
    ...(admin ? { userId: w.user_id, source: w.payout_source ?? null, attempts: w.attempts, reviewReason: w.review_reason ?? null } : {}),
  };
}
