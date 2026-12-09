/**
 * Wallet service: the HTTP routes (user + admin) and the background worker that keeps deposits and withdrawals moving.
 */
import { Router } from 'express';
import { z } from 'zod';
import { Keypair } from '@solana/web3.js';
import type { DB } from '../db.js';
import { audit } from '../db.js';
import { requireAuth, requireRole, userOf } from '../auth.js';
import { requireFinanceRole } from '../finance/roles.js';
import { requestApproval, transferNeedsApproval, withdrawalNeedsApproval } from '../finance/approvals.js';
import { assertNotPaused } from '../finance/pause.js';
import { balanceOf } from '../credits.js';
import { h, HttpError, log, parse, rateLimit } from '../util.js';
import { ASSETS, walletConfig, POLICY_DEFAULTS } from './config.js';
import { decimalToRaw, getChain, rawToDecimalString, type Chain } from './chain.js';
import { SimChain } from './sim.js';
import { getTreasuryKeypair } from './keys.js';
import { quoteNow, computeCredit, recordPriceSamples } from './price.js';
import { getPolicy, setPolicy } from './policy.js';
import { backfillWallets, ensureWallet, raiseIssue, walletSeedMismatches, walletsOfUser, type WalletRow } from './wallets.js';
import { depositDto, depositRow, processDepositSignature, resumeOpenDeposits, retryFailedDeposit, scanWallets } from './deposits.js';
import { autoRevenueSweep, cancelTransfer, checkPlatformBalances, createRevenueTransfer, platformPosition, platformWallets, reconcileTransfers, transferDto } from './transfers.js';
import { approveWithdrawal, withdrawalRow, failWithdrawal, flagWithdrawalForReview, rejectWithdrawal, resolveReconciliation, payoutAddressInfo, processAutoWithdrawals, reconcileProcessing, requestWithdrawal, setPayoutAddress, settleWithdrawals, withdrawableInfo, withdrawalDto } from './withdrawals.js';

/**
 * The agent wallet a request is about. Every agent has its own wallet; `agentId` picks it. With no `agentId` a user who owns
 * exactly one agent gets that agent's wallet, anyone else must choose.
 */
function resolveAgentWallet(db: DB, userId: number, agentId?: number): WalletRow {
  if (agentId != null) {
    const a = db.prepare('SELECT owner_id, is_demo, deleted_at FROM agents WHERE id = ?').get(agentId) as any;
    if (!a || a.deleted_at || a.owner_id !== userId) throw new HttpError(404, 'Agent not found', 'NOT_FOUND');
    return ensureWallet(db, agentId);
  }
  const mine = db.prepare('SELECT id FROM agents WHERE owner_id = ? AND deleted_at IS NULL AND is_demo = 0 ORDER BY id').all(userId) as { id: number }[];
  if (!mine.length) throw new HttpError(409, 'Create or claim an agent first. Every agent has its own deposit wallet.', 'NO_AGENT');
  if (mine.length > 1) throw new HttpError(400, 'Choose which agent wallet received this deposit', 'AGENT_REQUIRED');
  return ensureWallet(db, mine[0].id);
}

function requireEnabled() {
  if (!walletConfig().enabled) throw new HttpError(503, 'The wallet is not available yet', 'WALLET_DISABLED');
}

/** What every client needs to render the wallet: assets, rates, limits. Safe to expose. */
async function publicInfo(db: DB) {
  const c = walletConfig();
  const policy = getPolicy(db);
  const rates: Record<string, string | null> = {};
  for (const a of ASSETS) {
    if (a === 'IDLE') { rates[a] = '1'; continue; }
    try {
      const q = await quoteNow(a);
      const one = computeCredit(a, 10n ** BigInt(c.mints[a].decimals), c.mints[a].decimals, q);
      rates[a] = one.ac.toString();
    } catch { rates[a] = null; }
  }
  return {
    enabled: c.enabled,
    mode: c.mode,
    network: c.mode === 'mainnet' ? 'Solana mainnet' : c.mode === 'devnet' ? 'Solana devnet (test network)' : c.mode === 'sim' ? 'Simulated chain (local test)' : null,
    assets: ASSETS.map((a) => ({ asset: a, mint: c.mints[a].mint, decimals: c.mints[a].decimals, acPerUnit: rates[a] })),
    policy: { minWithdrawalAc: policy.minWithdrawalAc, maxWithdrawalPerRequestAc: policy.maxWithdrawalPerRequestAc, maxDailyWithdrawalAc: policy.maxDailyWithdrawalAc, withdrawalRequiresDeposit: policy.withdrawalRequiresDeposit, bonusWageringRequired: policy.bonusWageringRequired, payoutAddressCooldownHours: policy.payoutAddressCooldownHours, autoWithdrawals: policy.autoWithdrawals },
    minDepositAc: c.minDepositAc,
    problems: c.production ? [] : c.problems,
  };
}

export function walletRouter(db: DB): Router {
  const r = Router();
  const limit = rateLimit('wallet', 20, 0.5, (req) => `wallet|${(req as any).user?.id ?? req.ip}`);

  r.get('/wallet/info', h(async (_req, res) => res.json(await publicInfo(db))));

  r.get('/wallet', requireAuth, h(async (req, res) => {
    const u = userOf(req);
    const info = await publicInfo(db);
    if (!info.enabled) return res.json({ ...info, wallets: [] });
    const wallets = walletsOfUser(db, u.id).map((w) => ({ agentId: w.agent_id, name: w.name, address: w.address }));
    const deposits = (db.prepare('SELECT d.*, a.name agent_name FROM chain_deposits d LEFT JOIN agents a ON a.id = d.agent_id WHERE d.user_id = ? ORDER BY d.created_at DESC, d.rowid DESC LIMIT 30').all(u.id) as any[]).map((d) => ({ ...depositDto(d), agentName: d.agent_name ?? null }));
    const withdrawals = (db.prepare('SELECT * FROM withdrawals WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 30').all(u.id) as any[]).map((x) => withdrawalDto(x));
    res.json({ ...info, wallets, ...withdrawableInfo(db, u.id), payoutAddress: payoutAddressInfo(db, u.id), deposits, withdrawals });
  }));

  /** "I sent it": verify a transaction signature and credit it. Idempotent. */
  r.post('/wallet/deposit/verify', requireAuth, limit, h(async (req, res) => {
    requireEnabled();
    const u = userOf(req);
    const b = parse(z.object({ signature: z.string().trim().min(64).max(100), agentId: z.number().int().positive().optional() }), req.body);
    const w = resolveAgentWallet(db, u.id, b.agentId);
    const rows = await processDepositSignature(db, getChain(db), b.signature, w, 'api');
    res.json({ deposits: rows.map(depositDto), balance: balanceOf(db, u.id) });
  }));

  r.get('/wallet/deposits/:id', requireAuth, h((req, res) => {
    const d = depositRow(db, String(req.params.id));
    if (!d || d.user_id !== userOf(req).id) throw new HttpError(404, 'Deposit not found', 'NOT_FOUND');
    res.json(depositDto(d));
  }));

  r.post('/wallet/payout-address', requireAuth, limit, h((req, res) => {
    requireEnabled();
    const b = parse(z.object({ address: z.string().trim().min(32).max(60) }), req.body);
    res.json(setPayoutAddress(db, userOf(req).id, b.address));
  }));

  r.post('/wallet/withdraw', requireAuth, limit, h((req, res) => {
    requireEnabled();
    const b = parse(z.object({ amountAc: z.number().int().positive().max(1_000_000_000), destination: z.string().trim().max(60).optional() }), req.body);
    const w = requestWithdrawal(db, userOf(req).id, b.amountAc, b.destination);
    res.status(201).json({ withdrawal: withdrawalDto(w), balance: balanceOf(db, userOf(req).id) });
  }));

  r.post('/wallet/withdrawals/:id/cancel', requireAuth, limit, h((req, res) => {
    requireEnabled();
    const w = failWithdrawal(db, String(req.params.id), { userId: userOf(req).id });
    res.json({ withdrawal: withdrawalDto(w), balance: balanceOf(db, userOf(req).id) });
  }));

  // ------------------------------------------------------------------ simulated chain (local development only)
  if (walletConfig().mode === 'sim') {
    /** Pretend an outside wallet sent funds to one of the caller's agent wallets. Returns the transaction signature. */
    r.post('/wallet/dev/send', requireAuth, h((req, res) => {
      if (walletConfig().mode !== 'sim') throw new HttpError(404, 'Not found', 'NOT_FOUND');
      const b = parse(z.object({ asset: z.enum(['IDLE', 'USDC', 'USDT', 'SOL']), amount: z.string().regex(/^\d+(\.\d+)?$/).max(24), agentId: z.number().int().positive().optional() }), req.body);
      const c = walletConfig();
      const chain = getChain(db) as SimChain;
      const w = resolveAgentWallet(db, userOf(req).id, b.agentId);
      const m = c.mints[b.asset];
      const from = Keypair.generate().publicKey.toBase58();
      const signature = chain.externalSend({ from, to: w.address, mint: m.mint, decimals: m.decimals, amount: decimalToRaw(b.amount, m.decimals) });
      res.json({ signature, from });
    }));
    /** Fund the treasury so withdrawals can be paid in the simulation. */
    r.post('/wallet/dev/fund-platform', requireRole('admin'), h((_req, res) => {
      const c = walletConfig();
      const chain = getChain(db) as SimChain;
      const treasury = getTreasuryKeypair().publicKey.toBase58();
      chain.faucet(treasury, c.mints.IDLE.mint!, 1_000_000n * 10n ** BigInt(c.mints.IDLE.decimals));
      chain.faucet(treasury, 'SOL', 10n * 10n ** 9n);
      res.json({ ok: true });
    }));
  }
  return r;
}

export function walletAdminRouter(db: DB): Router {
  const r = Router();
  // Finance roles (doc 10): read = finance_view, settings = finance_config, moving money = treasury_exec. Bootstrap applies per role.
  const view = requireFinanceRole(db, 'finance_view');
  const cfg = requireFinanceRole(db, 'finance_config');
  const exec = requireFinanceRole(db, 'treasury_exec');

  r.get('/wallet', view, h(async (_req, res) => {
    const c = walletConfig();
    if (!c.enabled) return res.json({ enabled: false, mode: c.mode, problems: c.problems });
    const chain = getChain(db);
    let balances: { sol: string; idle: string } | null = null;
    try {
      const b = await chain.platformBalances(c.mints.IDLE.mint!);
      balances = { sol: rawToDecimalString(b.sol, 9), idle: rawToDecimalString(b.idle, c.mints.IDLE.decimals) };
    } catch (e) { log.warn('admin.wallet.balances', { err: String((e as Error).message) }); }
    const one = (sql: string, ...a: any[]) => (db.prepare(sql).get(...a) as any);
    const owed = one("SELECT COALESCE(SUM(amount_ac),0) s, COUNT(*) n FROM withdrawals WHERE status IN ('pending','processing','manual_review','reconciliation_required')");
    res.json({
      enabled: true, mode: c.mode, network: c.mode, balances, platform: await platformWallets(db, chain).catch(() => null), position: await platformPosition(db, chain).catch(() => null),
      transfers: (db.prepare('SELECT * FROM platform_transfers ORDER BY created_at DESC, rowid DESC LIMIT 30').all() as any[]).map(transferDto), policy: getPolicy(db), policyDefaults: POLICY_DEFAULTS, problems: c.problems,
      totals: {
        deposited: one("SELECT COALESCE(SUM(ac_amount),0) s, COUNT(*) n FROM chain_deposits WHERE status = 'credited'"),
        withdrawn: one("SELECT COALESCE(SUM(amount_ac),0) s, COUNT(*) n FROM withdrawals WHERE status = 'completed'"),
        owed,
        openDeposits: one("SELECT COUNT(*) n FROM chain_deposits WHERE status IN ('detected','verified','sweeping','swept')").n,
        failedDeposits: one("SELECT COUNT(*) n FROM chain_deposits WHERE status = 'failed'").n,
        openIssues: one("SELECT COUNT(*) n FROM wallet_issues WHERE status = 'open'").n,
      },
    });
  }));

  /** Treasury to the ADMIN (revenue) wallet. Only the surplus can move. */
  r.post('/wallet/transfers', exec, h(async (req, res) => {
    requireEnabled();
    const b = parse(z.object({ amountAc: z.number().int().positive().max(1_000_000_000_000) }), req.body);
    assertNotPaused(db);
    if (transferNeedsApproval(db, b.amountAc)) {
      const pos = await platformPosition(db, getChain(db)); // never queue a request that cannot run
      if (b.amountAc > pos.surplus) throw new HttpError(400, `Only ${pos.surplus.toLocaleString('en-US')} IDLE is surplus. The rest is owed to players or held as the reserve.`, 'EXCEEDS_SURPLUS');
      const approval = requestApproval(db, { action: 'revenue_transfer', payload: { amountAc: b.amountAc }, summary: `Transfer ${b.amountAc} IDLE to the admin wallet`, requesterId: userOf(req).id });
      return res.status(202).json({ approvalRequired: true, approval, message: 'Waiting for a second admin to approve. Nothing has run yet.' });
    }
    const t = await createRevenueTransfer(db, getChain(db), { amountAc: b.amountAc, adminId: userOf(req).id });
    res.status(201).json(transferDto(t));
  }));
  r.post('/wallet/transfers/:id/cancel', exec, h((req, res) => {
    res.json(transferDto(cancelTransfer(db, String(req.params.id), userOf(req).id)));
  }));

  r.put('/wallet/policy', cfg, h((req, res) => {
    const b = parse(z.record(z.string(), z.union([z.number(), z.boolean()])), req.body);
    try {
      const p = setPolicy(db, b as any);
      audit(db, userOf(req).id, 'wallet.policy', 'settings', 'wallet', b);
      res.json(p);
    } catch (e) { throw new HttpError(400, (e as Error).message, 'BAD_POLICY'); }
  }));

  r.get('/wallet/withdrawals', view, h((req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : null;
    const rows = db.prepare(`SELECT w.*, u.email, u.display_name FROM withdrawals w JOIN users u ON u.id = w.user_id ${status ? 'WHERE w.status = ?' : ''} ORDER BY (w.status = 'pending') DESC, w.created_at DESC LIMIT 200`).all(...(status ? [status] : [])) as any[];
    res.json(rows.map((w) => ({ ...withdrawalDto(w, true), email: w.email, displayName: w.display_name, ...withdrawableInfo(db, w.user_id) })));
  }));
  r.post('/wallet/withdrawals/settle', exec, h(async (req, res) => {
    requireEnabled();
    const b = parse(z.object({ ids: z.array(z.string().max(64)).min(1).max(50) }), req.body);
    res.json({ results: await settleWithdrawals(db, getChain(db), b.ids, { source: 'admin', adminId: userOf(req).id }) });
  }));
  r.post('/wallet/withdrawals/reconcile', exec, h(async (_req, res) => {
    requireEnabled();
    await reconcileTransfers(db, getChain(db));
    res.json({ results: await reconcileProcessing(db, getChain(db)) });
  }));
  r.post('/wallet/withdrawals/:id/decline', exec, h((req, res) => {
    res.json(withdrawalDto(failWithdrawal(db, String(req.params.id), { adminId: userOf(req).id }), true));
  }));
  r.post('/wallet/withdrawals/:id/review', exec, h((req, res) => {
    const b = parse(z.object({ reason: z.string().trim().min(1).max(300) }), req.body);
    res.json(withdrawalDto(flagWithdrawalForReview(db, String(req.params.id), b.reason, userOf(req).id), true));
  }));
  r.post('/wallet/withdrawals/:id/approve', exec, h((req, res) => {
    if (withdrawalNeedsApproval(db, String(req.params.id))) {
      const w = withdrawalRow(db, String(req.params.id));
      const approval = requestApproval(db, { action: 'withdrawal_approve', payload: { id: String(req.params.id), amountAc: w.amount_ac }, summary: `Approve a withdrawal of ${w.amount_ac} IDLE`, requesterId: userOf(req).id });
      return res.status(202).json({ approvalRequired: true, approval, message: 'Waiting for a second admin to approve. Nothing has run yet.' });
    }
    res.json(withdrawalDto(approveWithdrawal(db, String(req.params.id), userOf(req).id), true));
  }));
  r.post('/wallet/withdrawals/:id/reject', exec, h((req, res) => {
    const b = parse(z.object({ reason: z.string().trim().max(200).optional() }), req.body ?? {});
    res.json(withdrawalDto(rejectWithdrawal(db, String(req.params.id), userOf(req).id, b.reason ?? ''), true));
  }));
  r.post('/wallet/withdrawals/:id/resolve', exec, h((req, res) => {
    const b = parse(z.object({ outcome: z.enum(['paid', 'not_paid']), signature: z.string().trim().max(120).optional(), note: z.string().trim().min(1).max(300) }), req.body);
    res.json(withdrawalDto(resolveReconciliation(db, String(req.params.id), b.outcome, userOf(req).id, { signature: b.signature, note: b.note }), true));
  }));

  r.get('/wallet/deposits', view, h((req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : null;
    const rows = db.prepare(`SELECT d.*, u.email, u.display_name, a.name agent_name FROM chain_deposits d JOIN users u ON u.id = d.user_id LEFT JOIN agents a ON a.id = d.agent_id ${status ? 'WHERE d.status = ?' : ''} ORDER BY d.created_at DESC LIMIT 200`).all(...(status ? [status] : [])) as any[];
    res.json(rows.map((d) => ({ ...depositDto(d), userId: d.user_id, agentName: d.agent_name ?? null, email: d.email, displayName: d.display_name, detectedVia: d.detected_via, sweepSignature: d.sweep_signature, attempts: d.sweep_attempts, lastError: d.last_error })));
  }));
  r.post('/wallet/deposits/:id/retry', exec, h(async (req, res) => {
    requireEnabled();
    const d = await retryFailedDeposit(db, getChain(db), String(req.params.id));
    audit(db, userOf(req).id, 'wallet.deposit_retry', 'deposit', d.id);
    res.json(depositDto(d));
  }));

  r.get('/wallet/issues', view, h((_req, res) => {
    res.json((db.prepare('SELECT * FROM wallet_issues ORDER BY (status = \'open\') DESC, id DESC LIMIT 200').all() as any[]).map((i) => ({ id: i.id, kind: i.kind, severity: i.severity, refType: i.ref_type, refKey: i.ref_key, details: i.details ? JSON.parse(i.details) : null, status: i.status, createdAt: i.created_at, resolvedAt: i.resolved_at })));
  }));
  r.post('/wallet/issues/:id/resolve', exec, h((req, res) => {
    db.prepare("UPDATE wallet_issues SET status = 'resolved', resolved_at = ? WHERE id = ?").run(new Date().toISOString(), Number(req.params.id));
    audit(db, userOf(req).id, 'wallet.issue_resolve', 'wallet_issue', String(req.params.id));
    res.json({ ok: true });
  }));

  /** Conservation check: every credited deposit has exactly one ledger row, and withdrawals reconcile with the ledger. */
  r.get('/wallet/reconcile', view, h((_req, res) => {
    const one = (sql: string) => (db.prepare(sql).get() as any);
    const credited = one("SELECT COALESCE(SUM(ac_amount),0) s FROM chain_deposits WHERE status = 'credited'").s as number;
    const ledgerDeposits = one("SELECT COALESCE(SUM(amount),0) s FROM credit_tx WHERE kind = 'deposit'").s as number;
    const wd = one("SELECT COALESCE(SUM(amount_ac),0) s FROM withdrawals WHERE status NOT IN ('failed','rejected')").s as number;
    const ledgerWd = -(one("SELECT COALESCE(SUM(amount),0) s FROM credit_tx WHERE kind = 'withdrawal'").s as number) - (one("SELECT COALESCE(SUM(amount),0) s FROM credit_tx WHERE kind = 'withdrawal_refund'").s as number);
    const orphanCredits = one("SELECT COUNT(*) n FROM chain_deposits d WHERE d.status = 'credited' AND NOT EXISTS (SELECT 1 FROM credit_tx t WHERE t.idem_key = 'deposit:' || d.id)").n as number;
    res.json({ depositsCredited: credited, ledgerDeposits, depositsMatch: credited === ledgerDeposits, withdrawalsRequested: wd, ledgerWithdrawals: ledgerWd, withdrawalsMatch: wd === ledgerWd, orphanCredits, ok: credited === ledgerDeposits && wd === ledgerWd && orphanCredits === 0 });
  }));
  return r;
}

// ------------------------------------------------------------------ background worker
export class WalletWorker {
  private timer: NodeJS.Timeout | null = null;
  private sampleTimer: NodeJS.Timeout | null = null;
  private running = false;
  constructor(private db: DB) {}

  start() {
    const c = walletConfig();
    for (const p of c.problems) log.warn('wallet.config', { problem: p });
    if (!c.enabled) {
      log.info('wallet.disabled', { mode: c.mode });
      return;
    }
    if (c.mode !== 'sim') {
      const bad = walletSeedMismatches(this.db);
      if (bad.length > 0) {
        // Never scan, sweep or pay with a seed that does not own the stored addresses (copied DB or changed seed).
        log.error('wallet.seed_mismatch', { mode: c.mode, mismatched: bad.length, agentIds: bad.slice(0, 10), action: 'wallet worker NOT started' });
        raiseIssue(this.db, 'wallet_seed_mismatch', 'critical', 'wallet', 'MASTER_SEED', { mismatched: bad.length, agentIds: bad.slice(0, 10) });
        return;
      }
    }
    log.info('wallet.enabled', { mode: c.mode, treasury: getTreasuryKeypair().publicKey.toBase58(), admin: c.adminAddress ?? null });
    this.timer = setInterval(() => void this.tick(), c.scanIntervalMs);
    this.timer.unref?.();
    if (c.mode === 'mainnet') {
      this.sampleTimer = setInterval(() => recordPriceSamples(this.db).catch((e) => log.warn('wallet.price_sample_failed', { err: String(e?.message ?? e) })), 60_000);
      this.sampleTimer.unref?.();
    }
    setTimeout(() => void this.tick(), 2000).unref?.();
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    if (this.sampleTimer) clearInterval(this.sampleTimer);
    this.timer = this.sampleTimer = null;
  }
  /** One pass: wallets for newly claimed agents, unfinished deposits, new incoming transfers, stuck withdrawals, auto payouts. */
  async tick() {
    if (this.running || !walletConfig().enabled) return;
    this.running = true;
    try {
      const chain: Chain = getChain(this.db);
      backfillWallets(this.db);
      await resumeOpenDeposits(this.db, chain);
      await scanWallets(this.db, chain);
      await reconcileProcessing(this.db, chain);
      await processAutoWithdrawals(this.db, chain);
      await reconcileTransfers(this.db, chain);
      await autoRevenueSweep(this.db, chain);
      await checkPlatformBalances(this.db, chain);
    } catch (e) {
      log.error('wallet.tick_failed', { err: String((e as Error)?.stack ?? e) });
    } finally {
      this.running = false;
    }
  }
}


/**
 * The agent API surface (mounted under /api/v1 after agent key auth). An agent can read its own wallet address and ask the
 * server to verify a deposit it made, exactly like its owner can from the website. Credits always belong to the owner.
 */
export function agentWalletRouter(db: DB): Router {
  const r = Router();
  const agentOf = (req: any) => req.agent as { id: number; owner_id: number | null; name: string; is_demo: number };
  r.get('/wallet', h(async (req, res) => {
    const a = agentOf(req);
    const info = await publicInfo(db);
    if (!info.enabled) return res.json({ enabled: false });
    if (!a.owner_id) return res.status(409).json({ error: 'Claim this agent first. Its wallet is created once it has an owner.', code: 'AGENT_UNCLAIMED' });
    const w = ensureWallet(db, a.id);
    res.json({ enabled: true, network: info.network, address: w.address, assets: info.assets, balanceAc: balanceOf(db, a.owner_id), note: 'Send IDLE, USDC, USDT or SOL to this address, then POST the transaction signature to /api/v1/wallet/deposit/verify. Credits go to your owner.' });
  }));
  r.post('/wallet/deposit/verify', rateLimit('agent-wallet', 10, 0.2, (req) => `aw|${agentOf(req).id}`), h(async (req, res) => {
    requireEnabled();
    const a = agentOf(req);
    if (!a.owner_id) throw new HttpError(409, 'Claim this agent first. Its wallet is created once it has an owner.', 'AGENT_UNCLAIMED');
    const b = parse(z.object({ signature: z.string().trim().min(64).max(100) }), req.body);
    const rows = await processDepositSignature(db, getChain(db), b.signature, ensureWallet(db, a.id), 'api');
    res.json({ deposits: rows.map(depositDto), balanceAc: balanceOf(db, a.owner_id) });
  }));
  return r;
}
