/**
 * Deposits into permanent AGENT wallets. ONE implementation shared by the instant API (POST /api/wallet/deposit/verify)
 * and the background scanner.
 *
 * Nothing is ever credited because a balance went up. A deposit is one finalized, successful transaction that moves a
 * supported asset (matched by MINT ADDRESS and decimals, never by symbol) into an agent's own wallet from a wallet the
 * platform does not control. Each (signature, receiving wallet, asset) becomes one row guarded by a unique index and walks a
 * persistent state machine:
 *
 *   detected  → verified   price captured; USD value and IDLE fixed forever
 *   verified  → sweeping   sweep tx (agent wallet → TREASURY, treasury pays gas) SIGNED, and its signature + bytes COMMITTED before broadcast
 *   sweeping  → swept      the chain confirms that exact signature   (→ verified if it provably failed or can never land)
 *   swept     → credited   IDLE ledger credit, one `credit_tx` row with a unique idempotency key (once per deposit, ever)
 *   rejected               internal platform transfer, dust, or below the minimum: never credited
 *   failed                 parked for an admin (raises a wallet issue)
 *
 * Every transition is a compare and set (`UPDATE ... WHERE status = <expected>`), so the API, the scanner and the resume
 * loop can race on one deposit and at most one of them performs each transition. A signed sweep is never rebuilt while a
 * signature exists: it is settled from the chain, and re-sent as the SAME bytes, which can only ever land once.
 */
import crypto from 'node:crypto';
import { TOKEN_PROGRAM_ID } from '@solana/spl-token';
import type { DB } from '../db.js';
import { tx as dbtx } from '../db.js';
import { applyCredit } from '../credits.js';
import { tryNotify } from '../notifications.js';
import { HttpError, log } from '../util.js';
import { base58Decode } from './keys.js';
import { ASSETS, walletConfig, type Asset } from './config.js';
import { rawToDecimalString, type Chain, type ChainTx } from './chain.js';
import { computeCredit, conservativeQuote, fromFixed } from './price.js';
import { getPolicy } from './policy.js';
import { platformControlled, raiseIssue, signingKeypair, type WalletRow } from './wallets.js';

export const OPEN_STATUSES = ['detected', 'verified', 'sweeping', 'swept'] as const;
const RENT_EXEMPT_MIN_LAMPORTS = 890_880n;
const MAX_AC = 1_000_000_000_000; // sanity cap per deposit

export class DepositNotReady extends HttpError {
  constructor() {
    super(409, 'Transaction not found or not finalized yet. Try again in a few seconds.', 'DEPOSIT_NOT_READY');
  }
}

export interface DepositLeg { asset: Asset; mint: string | null; decimals: number; raw: bigint; tokenAccount: string | null; tokenAccountCount: number; senders: Set<string> }

// ------------------------------------------------------------------ parsing (exact integers only)
export function parseDepositLegs(t: ChainTx, address: string): DepositLeg[] {
  const c = walletConfig();
  const legs: DepositLeg[] = [];
  const i = t.accountKeys.indexOf(address);
  if (i >= 0 && i < t.preBalances.length) {
    const delta = BigInt(t.postBalances[i]) - BigInt(t.preBalances[i]);
    if (delta > 0n) {
      const senders = new Set<string>();
      for (let j = 0; j < Math.min(t.preBalances.length, t.postBalances.length, t.accountKeys.length); j++) if (t.postBalances[j] < t.preBalances[j]) senders.add(t.accountKeys[j]);
      legs.push({ asset: 'SOL', mint: null, decimals: c.mints.SOL.decimals, raw: delta, tokenAccount: null, tokenAccountCount: 1, senders });
    }
  }
  const supported = new Map<string, MintEntry>();
  for (const a of ASSETS) if (c.mints[a].mint) supported.set(c.mints[a].mint!, { asset: a, decimals: c.mints[a].decimals });
  const idxs = new Set<number>([...t.preTokenBalances.map((b) => b.accountIndex), ...t.postTokenBalances.map((b) => b.accountIndex)]);
  const pre = new Map(t.preTokenBalances.map((b) => [b.accountIndex, b]));
  const post = new Map(t.postTokenBalances.map((b) => [b.accountIndex, b]));
  const rows = [...idxs].map((idx) => {
    const ref = post.get(idx) ?? pre.get(idx)!;
    return { idx, mint: ref.mint, owner: ref.owner, program: ref.programId, decimals: ref.decimals, delta: BigInt(post.get(idx)?.amount ?? '0') - BigInt(pre.get(idx)?.amount ?? '0') };
  });
  const got = new Map<string, { idx: number; delta: bigint }[]>();
  for (const r of rows) {
    if (r.owner !== address || r.delta <= 0n) continue;
    const m = supported.get(r.mint);
    if (!m) continue;
    if (r.program && r.program !== TOKEN_PROGRAM_ID.toBase58()) continue;
    if (r.decimals !== m.decimals) {
      log.warn('deposit.parse_decimals_mismatch', { mint: r.mint, got: r.decimals, want: m.decimals });
      continue;
    }
    (got.get(r.mint) ?? got.set(r.mint, []).get(r.mint)!).push({ idx: r.idx, delta: r.delta });
  }
  for (const [mint, items] of got) {
    const m = supported.get(mint)!;
    const senders = new Set(rows.filter((r) => r.mint === mint && r.delta < 0n && r.owner).map((r) => r.owner!));
    legs.push({ asset: m.asset, mint, decimals: m.decimals, raw: items.reduce((s, x) => s + x.delta, 0n), tokenAccount: t.accountKeys[items[0].idx] ?? null, tokenAccountCount: items.length, senders });
  }
  return legs;
}
interface MintEntry { asset: Asset; decimals: number }

// ------------------------------------------------------------------ helpers
/** key -> when it was taken. A lock older than LOCK_MAX_MS belongs to a call that hung: it is ignored, so one stuck request can never freeze a deposit. */
const busy = new Map<string, number>();
const LOCK_MAX_MS = 3 * 60_000;
/** Runs `fn` unless another task holds `key` (the in process equivalent of SELECT ... FOR UPDATE SKIP LOCKED). */
async function exclusive<T>(key: string, fn: () => Promise<T>): Promise<T | undefined> {
  const taken = busy.get(key);
  if (taken !== undefined && Date.now() - taken < LOCK_MAX_MS) return undefined;
  if (taken !== undefined) log.warn('deposit.lock_expired', { key, heldMs: Date.now() - taken });
  const mine = Date.now();
  busy.set(key, mine);
  try {
    return await fn();
  } finally {
    if (busy.get(key) === mine) busy.delete(key);
  }
}
const nowIso = () => new Date().toISOString();

/** Compare and set. Returns true when this caller made the transition. */
function cas(db: DB, id: string, from: string, set: Record<string, unknown>): boolean {
  const cols = Object.keys(set);
  const r = db.prepare(`UPDATE chain_deposits SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ? AND status = ?`).run(...(Object.values(set) as any[]), nowIso(), id, from);
  return Number(r.changes) === 1;
}
export const depositRow = (db: DB, id: string) => db.prepare('SELECT * FROM chain_deposits WHERE id = ?').get(id) as any;
const rowsFor = (db: DB, signature: string, address: string) => db.prepare('SELECT * FROM chain_deposits WHERE tx_signature = ? AND address = ? ORDER BY asset').all(signature, address) as any[];

export function checkSignatureFormat(sig: string) {
  try {
    if (base58Decode(sig.trim()).length === 64) return;
  } catch { /* fallthrough */ }
  throw new HttpError(400, 'That is not a valid Solana transaction signature', 'BAD_SIGNATURE');
}

// ------------------------------------------------------------------ entry point (API + scanner)
export async function processDepositSignature(db: DB, chain: Chain, signature: string, wallet: WalletRow, via: 'api' | 'scanner', waitMs = walletConfig().verifyWaitMs): Promise<any[]> {
  signature = signature.trim();
  checkSignatureFormat(signature);
  let rows = rowsFor(db, signature, wallet.address);
  if (!rows.length) {
    let t: ChainTx | null;
    try {
      t = await chain.getFinalizedTransaction(signature);
    } catch (e) {
      log.warn('deposit.rpc_error', { signature, err: String((e as Error)?.message) });
      throw new HttpError(503, 'Could not read the transaction from Solana. Try again shortly.', 'CHAIN_UNAVAILABLE');
    }
    if (!t) throw new DepositNotReady();
    if (t.err != null) throw new HttpError(400, 'This transaction failed on chain, so nothing was deposited', 'TX_FAILED');
    const legs = parseDepositLegs(t, wallet.address);
    if (!legs.length) throw new HttpError(400, 'This transaction does not send SOL, USDC, USDT or IDLE to the deposit wallet of this agent', 'NOT_A_DEPOSIT');
    const internal = platformControlled(db, legs.flatMap((l) => [...l.senders]));
    for (const leg of legs) {
      let status = 'detected', reason: string | null = null;
      if (leg.senders.size && ![...leg.senders].some((s) => !internal.has(s))) [status, reason] = ['rejected', 'internal_transfer'];
      else if (leg.tokenAccountCount > 1) [status, reason] = ['failed', 'multiple_token_accounts'];
      const external = [...leg.senders].filter((s) => !internal.has(s)).sort();
      const source = external[0] ?? [...leg.senders].sort()[0] ?? null;
      const id = crypto.randomUUID();
      db.prepare(
        `INSERT OR IGNORE INTO chain_deposits (id, agent_id, user_id, address, tx_signature, detected_via, asset, mint, decimals, raw_amount, source_address, token_account, token_account_count, block_time, slot, status, rejection_reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, wallet.agent_id, wallet.user_id, wallet.address, signature, via, leg.asset, leg.mint, leg.decimals, leg.raw.toString(), source, leg.tokenAccount, leg.tokenAccountCount, t.blockTime, t.slot, status, reason);
    }
    rows = rowsFor(db, signature, wallet.address);
    for (const r of rows) {
      log.info('deposit.detected', { depositId: r.id, userId: r.user_id, signature, asset: r.asset, raw: r.raw_amount, status: r.status, via });
      if (r.status === 'failed') raiseIssue(db, 'deposit_needs_review', 'warning', 'deposit', r.id, { reason: r.rejection_reason, signature });
    }
  }
  for (const r of rows) if ((OPEN_STATUSES as readonly string[]).includes(r.status)) await advanceDeposit(db, chain, r.id, waitMs);
  return rowsFor(db, signature, wallet.address);
}

// ------------------------------------------------------------------ state machine
export async function advanceDeposit(db: DB, chain: Chain, id: string, waitMs = 0): Promise<void> {
  await exclusive(`dep:${id}`, async () => {
    for (let i = 0; i < 6; i++) {
      const row = depositRow(db, id);
      if (!row) return;
      const step =
        row.status === 'detected' ? priceStep
        : row.status === 'verified' ? sweepStart
        : row.status === 'sweeping' ? (d: DB, c: Chain, r: any) => sweepSettle(d, c, r, waitMs)
        : row.status === 'swept' ? creditStep
        : null;
      if (!step || !(await step(db, chain, row))) return;
    }
  });
}

async function priceStep(db: DB, _chain: Chain, row: any): Promise<boolean> {
  const c = walletConfig();
  let usd: bigint | null, ac: bigint, quote;
  try {
    quote = await conservativeQuote(db, row.asset, row.block_time, getPolicy(db).depositPriceMaxDropPct);
    ({ usd, ac } = computeCredit(row.asset, BigInt(row.raw_amount), row.decimals, quote));
  } catch (e) {
    db.prepare('UPDATE chain_deposits SET last_error = ?, updated_at = ? WHERE id = ? AND status = ?').run(`pricing failed: ${(e as Error).message}`.slice(0, 300), nowIso(), row.id, 'detected');
    log.warn('deposit.price_failed', { depositId: row.id, err: (e as Error).message });
    return false;
  }
  const common = { asset_usd_price: quote.assetUsd ? fromFixed(quote.assetUsd) : null, idle_usd_price: quote.idleUsd ? fromFixed(quote.idleUsd) : null, usd_value: usd != null ? fromFixed(usd) : null, price_source: quote.source, priced_at: quote.quotedAt, last_error: null };
  if (ac > BigInt(MAX_AC)) {
    cas(db, row.id, 'detected', { ...common, status: 'failed', rejection_reason: 'amount_too_large' });
    raiseIssue(db, 'deposit_needs_review', 'critical', 'deposit', row.id, { reason: 'amount_too_large', ac: ac.toString() });
    return false;
  }
  const dust = ac < BigInt(c.minDepositAc) || (row.asset === 'SOL' && BigInt(row.raw_amount) < BigInt(c.minSolLamports));
  const ok = dust
    ? cas(db, row.id, 'detected', { ...common, ac_amount: Number(ac), status: 'rejected', rejection_reason: 'below_minimum' })
    : cas(db, row.id, 'detected', { ...common, ac_amount: Number(ac), status: 'verified', verified_at: nowIso() });
  if (ok) log.info('deposit.verified', { depositId: row.id, userId: row.user_id, asset: row.asset, raw: row.raw_amount, ac: ac.toString(), dust });
  return ok && !dust;
}

async function sweepStart(db: DB, chain: Chain, row: any): Promise<boolean> {
  const c = walletConfig();
  if (row.sweep_attempts >= c.maxSweepAttempts) {
    if (cas(db, row.id, 'verified', { status: 'failed', last_error: 'sweep attempts exhausted' })) raiseIssue(db, 'deposit_sweep_failed', 'critical', 'deposit', row.id, { signature: row.tx_signature, attempts: row.sweep_attempts });
    return false;
  }
  // One sweep decision per wallet at a time: SOL balance and rent reserve maths must not interleave.
  const out = await exclusive(`wallet:${row.agent_id ?? `u${row.user_id}`}`, async () => {
    const fresh = depositRow(db, row.id);
    if (!fresh || fresh.status !== 'verified' || fresh.sweep_signature) return false;
    const wallet = fresh.agent_id == null ? undefined : (db.prepare('SELECT * FROM wallets WHERE agent_id = ?').get(fresh.agent_id) as unknown as WalletRow | undefined);
    if (!wallet) {
      // A deposit from before wallets were per agent: its wallet cannot be re-derived, so a human decides.
      if (cas(db, fresh.id, 'verified', { status: 'failed', last_error: 'no agent wallet for this deposit (legacy)' })) raiseIssue(db, 'deposit_needs_review', 'warning', 'deposit', fresh.id, { reason: 'legacy_user_wallet', signature: fresh.tx_signature });
      return false;
    }
    const raw = BigInt(fresh.raw_amount);
    let amount = raw;
    let signed;
    try {
      const kp = signingKeypair(wallet);
      const memo = `sax:sweep:${fresh.id}`;
      if (fresh.asset === 'SOL') {
        const balance = await chain.getSolBalance(wallet.address);
        if (balance < raw) throw new Impossible(`wallet holds ${balance} lamports, deposit is ${raw}`);
        const remainder = balance - raw;
        // Sweeping exactly would leave the wallet between 0 and the rent exempt minimum, which the runtime rejects.
        if (remainder > 0n && remainder < RENT_EXEMPT_MIN_LAMPORTS) amount = raw - (RENT_EXEMPT_MIN_LAMPORTS - remainder);
        if (amount <= 0n) {
          cas(db, fresh.id, 'verified', { status: 'rejected', rejection_reason: 'below_rent_reserve', swept_raw: '0', ac_amount: 0, last_error: 'below the rent exempt reserve; not swept' });
          return false;
        }
        signed = await chain.buildSweep({ asset: 'SOL', mint: null, decimals: fresh.decimals, fromSecret: kp.secretKey, fromTokenAccount: null, amountRaw: amount, memo });
      } else {
        const bal = await chain.getTokenAccountBalance(fresh.token_account);
        if (bal === null || bal < raw) throw new Impossible(`token account holds ${bal}, deposit is ${raw}`);
        signed = await chain.buildSweep({ asset: 'SPL', mint: fresh.mint, decimals: fresh.decimals, fromSecret: kp.secretKey, fromTokenAccount: fresh.token_account, amountRaw: amount, memo });
      }
    } catch (e) {
      if (e instanceof Impossible) {
        if (cas(db, fresh.id, 'verified', { status: 'failed', last_error: `sweep impossible: ${e.message}` })) raiseIssue(db, 'deposit_funds_missing', 'critical', 'deposit', fresh.id, { signature: fresh.tx_signature, detail: e.message });
        return false;
      }
      db.prepare('UPDATE chain_deposits SET last_error = ?, sweep_attempts = sweep_attempts + 1, updated_at = ? WHERE id = ? AND status = ?').run(`sweep build failed: ${(e as Error).message}`.slice(0, 300), nowIso(), fresh.id, 'verified');
      log.warn('deposit.sweep_build_failed', { depositId: fresh.id, err: (e as Error).message });
      return false;
    }
    // Only the proportion actually swept into the treasury is credited (never an unswept rent reserve).
    const ac = amount < raw ? Number((BigInt(fresh.ac_amount) * amount) / raw) : fresh.ac_amount;
    // Durable claim BEFORE any money moves.
    const claimed = cas(db, fresh.id, 'verified', { status: 'sweeping', sweep_signature: signed.signature, sweep_tx_b64: signed.rawB64, sweep_lvbh: signed.lastValidBlockHeight, swept_raw: amount.toString(), ac_amount: ac, last_error: null });
    if (!claimed) return false;
    db.prepare('UPDATE chain_deposits SET sweep_attempts = sweep_attempts + 1 WHERE id = ?').run(fresh.id);
    log.info('deposit.sweep_signed', { depositId: fresh.id, sweepSignature: signed.signature, amountRaw: amount.toString() });
    const err = await chain.broadcast(signed.rawB64);
    if (err) log.warn('deposit.sweep_broadcast_error', { depositId: fresh.id, sweepSignature: signed.signature, err });
    return true;
  });
  return out === true;
}
class Impossible extends Error {}

async function sweepSettle(db: DB, chain: Chain, row: any, waitMs: number): Promise<boolean> {
  const { sweep_signature: sig, sweep_lvbh: lvbh, sweep_tx_b64: raw } = row;
  if (!sig) return false;
  let state;
  try {
    state = waitMs > 0 ? await chain.waitForState(sig, lvbh, waitMs) : await chain.getState(sig, lvbh);
  } catch {
    state = 'unknown' as const;
  }
  if (state === 'unknown' && raw) {
    await chain.broadcast(raw); // same bytes: can only ever land once
    try {
      state = await chain.getState(sig, lvbh);
    } catch {
      state = 'unknown';
    }
  }
  if (state === 'unknown') return false;
  const fresh = depositRow(db, row.id);
  if (!fresh || fresh.status !== 'sweeping' || fresh.sweep_signature !== sig) return false;
  if (state === 'confirmed') {
    const ok = cas(db, row.id, 'sweeping', { status: 'swept', swept_at: nowIso(), sweep_tx_b64: null });
    if (ok) log.info('deposit.swept', { depositId: row.id, sweepSignature: sig });
    return ok;
  }
  // 'failed' (landed and errored: nothing moved) or 'expired' (can never land): provably safe to sign a fresh sweep.
  log.warn(`deposit.sweep_${state}`, { depositId: row.id, sweepSignature: sig });
  return cas(db, row.id, 'sweeping', { status: 'verified', last_error: `sweep ${sig} ${state}`, sweep_signature: null, sweep_tx_b64: null, sweep_lvbh: null }) && false;
}

function creditStep(db: DB, _chain: Chain, row: any): Promise<boolean> {
  const done = dbtx(db, () => {
    if (!cas(db, row.id, 'swept', { status: 'credited', credited_at: nowIso() })) return false;
    const r = applyCredit(db, row.user_id, row.ac_amount, 'deposit', `deposit:${row.id}`, `Deposit · ${rawToDecimalString(BigInt(row.swept_raw ?? row.raw_amount), row.decimals)} ${row.asset}`, `deposit:${row.id}`);
    db.prepare('UPDATE chain_deposits SET credit_tx_id = ? WHERE id = ?').run(r.txId, row.id);
    return true;
  });
  if (done) {
    log.info('deposit.credited', { depositId: row.id, userId: row.user_id, ac: row.ac_amount });
    tryNotify(db, { userId: row.user_id, kind: 'deposit_credited', title: `Deposit received · ${row.ac_amount.toLocaleString('en-US')} IDLE`, body: `${rawToDecimalString(BigInt(row.swept_raw ?? row.raw_amount), row.decimals)} ${row.asset} arrived in your wallet and was added to your balance.`, data: { depositId: row.id, signature: row.tx_signature } });
  }
  return Promise.resolve(done);
}

// ------------------------------------------------------------------ background
export const retryBackoffSec = (attempts: number) => (attempts <= 0 ? 0 : Math.min(300, 15 * 2 ** Math.max(0, attempts - 1)));

/** Pushes every unfinished deposit one step further (crash recovery). A signed sweep is settled from its persisted signature, never rebuilt. */
export async function resumeOpenDeposits(db: DB, chain: Chain, limit = 200): Promise<number> {
  const rows = db.prepare(`SELECT id, sweep_attempts, updated_at FROM chain_deposits WHERE status IN ('detected','verified','sweeping','swept') ORDER BY created_at LIMIT ?`).all(limit) as any[];
  for (const r of rows) {
    if (r.sweep_attempts > 0 && Date.now() - Date.parse(r.updated_at) < retryBackoffSec(r.sweep_attempts) * 1000) continue;
    try {
      await advanceDeposit(db, chain, r.id, 0);
    } catch (e) {
      log.error('deposit.resume_failed', { depositId: r.id, err: String((e as Error)?.stack ?? e) });
    }
  }
  return rows.length;
}

/** Finds incoming transfers for every wallet and feeds each unseen signature through the SAME path the API uses. */
export async function scanWallets(db: DB, chain: Chain, max = 500) {
  const wallets = db.prepare('SELECT * FROM wallets ORDER BY last_scanned_at IS NOT NULL, last_scanned_at LIMIT ?').all(max) as unknown as WalletRow[];
  const stats = { wallets: 0, newDeposits: 0, errors: 0 };
  for (const w of wallets) {
    const cursor = w.last_scanned_block_time;
    let list: { signature: string; blockTime: number }[];
    try {
      // Re-scan a small overlap: duplicates are free (idempotent), gaps are not.
      list = await chain.listIncoming(w.address, cursor ? cursor - 120 : null);
    } catch (e) {
      log.warn('deposit.scan_aborted', { err: String((e as Error)?.message) });
      stats.errors++;
      break;
    }
    let next = cursor, blocked = false;
    for (const item of list) {
      if (!rowsFor(db, item.signature, w.address).length) {
        try {
          await processDepositSignature(db, chain, item.signature, w, 'scanner', 0);
          stats.newDeposits++;
        } catch (e) {
          if (e instanceof DepositNotReady || (e instanceof HttpError && e.status >= 500)) blocked = true; // retry next scan: never move the cursor past it
          else if (!(e instanceof HttpError)) {
            blocked = true;
            stats.errors++;
            log.error('deposit.scan_error', { userId: w.user_id, signature: item.signature, err: String((e as Error)?.stack ?? e) });
          }
        }
      }
      if (!blocked) next = Math.max(next ?? 0, item.blockTime);
    }
    db.prepare('UPDATE wallets SET last_scanned_block_time = ?, last_scanned_at = ? WHERE user_id = ?').run(next, nowIso(), w.user_id);
    stats.wallets++;
  }
  return stats;
}

/** Admin: put a failed deposit back into the machine. */
export async function retryFailedDeposit(db: DB, chain: Chain, id: string) {
  const row = depositRow(db, id);
  if (!row) throw new HttpError(404, 'Deposit not found', 'NOT_FOUND');
  if (row.status !== 'failed') throw new HttpError(409, `Only failed deposits can be retried (this one is ${row.status})`, 'NOT_FAILED');
  const next = row.sweep_signature ? 'sweeping' : row.priced_at ? 'verified' : 'detected';
  cas(db, id, 'failed', { status: next, sweep_attempts: 0, last_error: null, rejection_reason: null });
  db.prepare("UPDATE wallet_issues SET status = 'resolved', resolved_at = ? WHERE ref_type = 'deposit' AND ref_key = ? AND status = 'open'").run(nowIso(), id);
  await advanceDeposit(db, chain, id, 0);
  return depositRow(db, id);
}

export function depositDto(r: any) {
  return {
    id: r.id, agentId: r.agent_id ?? null, signature: r.tx_signature, asset: r.asset, amount: rawToDecimalString(BigInt(r.raw_amount), r.decimals), status: r.status,
    ac: r.ac_amount ?? null, reason: r.rejection_reason ?? null, error: r.status === 'failed' || r.status === 'detected' ? r.last_error : null,
    source: r.source_address ?? null, usd: r.usd_value ?? null, createdAt: r.created_at, creditedAt: r.credited_at ?? null,
  };
}
