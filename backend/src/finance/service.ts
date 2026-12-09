/**
 * Finance runtime: background workers (memo outbox, periodic reconciliation), the provider webhook handler and the player
 * finance API. Everything here respects WALLET_MODE=off (nothing starts, checkout answers 503). A memo is evidence only:
 * no code in this file can change a balance except the verified provider webhook path in providers/deposits.ts.
 */
import { startAnchorWorker } from './anchor/anchor.js';
import crypto from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { DB } from '../db.js';
import { requireAuth, userOf } from '../auth.js';
import { balanceOf } from '../credits.js';
import { h, HttpError, log, parse } from '../util.js';
import { walletConfig } from '../wallet/config.js';
import { getChain } from '../wallet/chain.js';
import { walletsOfUser } from '../wallet/wallets.js';
import { quoteNow, SCALE } from '../wallet/price.js';
import { balanceBuckets } from './buckets.js';
import { reconcileMemos, runMemoCycle, startMemoWorker } from './memo/outbox.js';
import { runReconciliation } from './reconcile.js';
import { handleWebhook, startDeposit } from './providers/deposits.js';
import { getProvider, providerNames } from './providers/registry.js';
import { ProviderError } from './providers/types.js';

// ------------------------------------------------------------------ workers
export class FinanceWorker {
  private stopMemo: (() => void) | null = null;
  private stopAnchor: (() => void) | null = null;
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  constructor(private db: DB) {}

  start() {
    if (!walletConfig().enabled) return log.info('finance.workers_disabled', { mode: walletConfig().mode });
    this.stopMemo = startMemoWorker(this.db, { intervalMs: Number(process.env.MEMO_WORKER_MS) || 15_000 });
    this.stopAnchor = startAnchorWorker(this.db); // idlegames style result anchoring; does nothing while the admin switch is off
    this.timer = setInterval(() => void this.reconcileTick(), Number(process.env.FINANCE_RECONCILE_MS) || 10 * 60_000);
    this.timer.unref?.();
    log.info('finance.workers_started', {});
  }
  stop() {
    this.stopMemo?.();
    this.stopAnchor?.();
    if (this.timer) clearInterval(this.timer);
    this.stopMemo = this.stopAnchor = this.timer = null;
  }
  /** Ledger reconciliation (a failed run sets the settlement hold, see docs/finance/05) plus the memo reconciler. Never throws. */
  async reconcileTick() {
    if (this.running || !walletConfig().enabled) return null;
    this.running = true;
    try {
      const run = runReconciliation(this.db);
      const memos = await reconcileMemos(this.db, getChain(this.db)).catch((e) => ({ error: String((e as Error).message) }));
      if (!run.ok) log.error('finance.reconcile_failed', { runId: run.runId, failed: run.checks.filter((c) => !c.ok).map((c) => c.name) });
      return { run, memos };
    } catch (e) {
      log.error('finance.reconcile_tick_failed', { err: String((e as Error)?.stack ?? e) });
      return null;
    } finally {
      this.running = false;
    }
  }
  /** Run one memo cycle now (tests and admin). */
  memoCycle() {
    return runMemoCycle(this.db);
  }
}

// ------------------------------------------------------------------ webhook (mounted BEFORE express.json with the raw body)
export function webhookHandler(db: DB): RequestHandler {
  return (req, res) => {
    const provider = getProvider(String(req.params.provider));
    if (!provider) return void res.status(404).json({ error: 'Unknown payment provider', code: 'NOT_FOUND' });
    const raw: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
    try {
      const r = handleWebhook(db, provider, raw, req.headers);
      res.json({ ok: true, outcome: r.outcome });
    } catch (e) {
      if (e instanceof ProviderError) {
        const status = e.code === 'BAD_SIGNATURE' ? 401 : e.code === 'BAD_PAYLOAD' ? 400 : e.code === 'NOT_FOUND' ? 404 : 503;
        return void res.status(status).json({ error: e.message, code: e.code });
      }
      log.error('finance.webhook_failed', { err: String((e as Error)?.stack ?? e) });
      res.status(500).json({ error: 'Webhook processing failed', code: 'WEBHOOK_FAILED' });
    }
  };
}

// ------------------------------------------------------------------ player API
export const explorerTx = (sig: string | null | undefined) => {
  if (!sig) return null;
  const m = walletConfig().mode;
  if (m === 'mainnet') return `https://explorer.solana.com/tx/${sig}`;
  if (m === 'devnet') return `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
  return null; // the simulated chain has no public explorer
};
const ON_CHAIN_KINDS = new Set(['deposit', 'withdrawal', 'withdrawal_refund']);
const PROOF_LABEL: Record<string, string> = {
  entry_fee: 'On chain proof, not a transfer',
  winner_payout: 'On chain proof, not a transfer',
  withdrawal_approved: 'On chain approval record',
  withdrawal_rejected: 'On chain rejection record',
};
export const MEMO_NOTE = 'A proof is a public record on Solana that an entry or a prize happened. It moves no funds and never affects your balance.';

export function playerFinance(db: DB, userId: number) {
  const buckets = balanceBuckets(db, userId);
  const agentIds = walletsOfUser(db, userId).map((w) => w.agent_id);
  const hasMemoTable = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'onchain_memo_events'").get();
  // MidEarth records of this person: entry and prize proofs of their agents and the on chain approval or rejection of their
  // withdrawals. Platform fee (commission) transfers are admin only: they are never sent to owners or agents.
  const inAgents = agentIds.map(() => '?').join(',');
  const memos = hasMemoTable
    ? (db.prepare(`SELECT event_id, kind, source_type, source_id, agent_id, amount, status, funding_signature, completed_at, created_at FROM onchain_memo_events m
        WHERE m.kind != 'platform_fee' AND (${agentIds.length ? `m.agent_id IN (${inAgents}) OR ` : ''}(m.kind IN ('withdrawal_approved','withdrawal_rejected') AND m.source_id IN (SELECT w.id FROM withdrawals w WHERE w.user_id = ?)))
        ORDER BY m.id DESC LIMIT 100`).all(...agentIds, userId) as any[])
    : [];
  const rows = db.prepare('SELECT id, amount, balance_after, kind, ref, idem_key, memo, created_at FROM credit_tx WHERE user_id = ? ORDER BY id DESC LIMIT 100').all(userId) as any[];
  const wdSig = new Map((db.prepare('SELECT id, tx_signature FROM withdrawals WHERE user_id = ?').all(userId) as any[]).map((w) => [w.id as string, w.tx_signature as string | null]));
  return {
    currency: 'IDLE',
    buckets: { available: buckets.availableToPlay, promoLocked: buckets.promoLocked, pendingWithdrawal: buckets.pendingWithdrawal, withdrawable: buckets.withdrawable, inPools: buckets.inPools, total: buckets.total },
    proofNote: MEMO_NOTE,
    proofs: memos.map((m) => {
      const wd = m.source_type === 'withdrawal';
      return {
        id: m.event_id, kind: m.kind, sourceType: m.source_type, matchId: wd ? null : Number(m.source_id), withdrawalId: wd ? m.source_id : null, agentId: m.agent_id,
        amount: m.amount, status: m.status, signature: m.funding_signature, explorerUrl: explorerTx(m.funding_signature), label: PROOF_LABEL[m.kind] ?? PROOF_LABEL.entry_fee,
        createdAt: m.created_at, completedAt: m.completed_at,
      };
    }),
    history: rows.map((r) => {
      const fiat = String(r.idem_key).startsWith('fiat');
      const sig = r.kind === 'withdrawal' ? wdSig.get(String(r.idem_key).replace('withdraw:', '')) ?? null : null;
      return {
        id: r.id, amount: r.amount, balanceAfter: r.balance_after, kind: r.kind, memo: r.memo, createdAt: r.created_at,
        ledger: ON_CHAIN_KINDS.has(r.kind) ? 'on_chain' : 'virtual',
        source: fiat ? 'card_provider' : ON_CHAIN_KINDS.has(r.kind) ? 'solana' : 'platform',
        signature: sig, explorerUrl: explorerTx(sig),
      };
    }),
  };
}

const FIAT_MIN_CENTS = 100;
const FIAT_MAX_CENTS = 1_000_000;

export function financePlayerRouter(db: DB): Router {
  const r = Router();
  r.get('/finance/me', requireAuth, h((req, res) => res.json({ ...playerFinance(db, userOf(req).id), balance: balanceOf(db, userOf(req).id) })));
  r.get('/finance/providers', requireAuth, h((_req, res) => res.json({ providers: providerNames(), walletEnabled: walletConfig().enabled })));
  r.post('/finance/checkout', requireAuth, h(async (req, res) => {
    if (!walletConfig().enabled) throw new HttpError(503, 'Deposits are not available yet', 'WALLET_DISABLED');
    const b = parse(z.object({ provider: z.string().min(1).max(20).default('mock'), amountCents: z.number().int().min(FIAT_MIN_CENTS).max(FIAT_MAX_CENTS), currency: z.string().length(3).default('USD'), returnUrl: z.string().url().max(300).optional() }), req.body ?? {});
    const provider = getProvider(b.provider);
    if (!provider) throw new HttpError(404, 'Unknown payment provider', 'NOT_FOUND');
    if (b.currency.toUpperCase() !== 'USD') throw new HttpError(400, 'Only USD is supported', 'BAD_CURRENCY');
    let idleUsd: bigint | null = null;
    try { idleUsd = (await quoteNow('IDLE')).idleUsd; } catch { /* handled below */ }
    if (!idleUsd || idleUsd <= 0n) throw new HttpError(503, 'No IDLE price is available right now. Try again later.', 'NO_PRICE');
    const acAmount = Number((BigInt(b.amountCents) * SCALE) / (idleUsd * 100n)); // floor, whole IDLE
    if (acAmount < 1) throw new HttpError(400, 'Amount is too small', 'BELOW_MINIMUM');
    try {
      const co = await startDeposit(db, provider, { userId: userOf(req).id, amountCents: b.amountCents, currency: 'USD', acAmount, reference: `dep_${userOf(req).id}_${crypto.randomUUID()}`, returnUrl: b.returnUrl });
      res.status(201).json({ provider: provider.name, providerPaymentId: co.providerPaymentId, checkoutUrl: co.checkoutUrl, acAmount, note: 'IDLE is credited only after the provider confirms the payment.' });
    } catch (e) {
      if (e instanceof ProviderError) throw new HttpError(e.code === 'NOT_CONFIGURED' ? 503 : 501, e.code === 'NOT_CONFIGURED' ? 'This payment provider is not configured' : e.message, e.code);
      throw e;
    }
  }));
  return r;
}
