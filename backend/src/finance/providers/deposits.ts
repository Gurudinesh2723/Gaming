/**
 * Fiat deposit credit path (STUB, not wired to any route). Rules:
 *  - a credit happens only after a VERIFIED webhook reports SETTLED (final) and amount and currency match what was quoted;
 *  - PENDING and AUTHORIZED never credit;
 *  - every event is recorded once per (provider, event id); a redelivery changes nothing;
 *  - REVERSED (chargeback, refund) after a credit claws the credit back if the balance allows, otherwise parks the deposit as
 *    REVIEW_REQUIRED for a human, never driving a balance negative;
 *  - REVERSED beats a late SETTLED: a reversed deposit is never credited afterwards.
 * The credit itself is idempotent through the ledger's own idem key, a second line of defence behind the event table.
 */
import type { DB } from '../../db.js';
import { tx as dbtx } from '../../db.js';
import { applyCredit } from '../../credits.js';
import { ensureProviderSchema } from './schema.js';
import type { PaymentProvider, VerifiedEvent } from './types.js';

export interface ProviderDepositRow {
  id: number; provider: string; provider_payment_id: string; user_id: number; amount_cents: number; currency: string; ac_amount: number;
  status: 'pending' | 'authorized' | 'credited' | 'failed' | 'reversed' | 'review_required'; note: string | null;
}
export const providerDeposit = (db: DB, provider: string, paymentId: string) => {
  ensureProviderSchema(db);
  return db.prepare('SELECT * FROM provider_deposits WHERE provider = ? AND provider_payment_id = ?').get(provider, paymentId) as unknown as ProviderDepositRow | undefined;
};

/** Starts a checkout with the provider and records the quote. `acAmount` is the IDLE the deposit is worth, fixed now by the caller. */
export async function startDeposit(db: DB, provider: PaymentProvider, p: { userId: number; amountCents: number; currency: string; acAmount: number; reference: string; returnUrl?: string }) {
  ensureProviderSchema(db);
  if (!Number.isInteger(p.amountCents) || p.amountCents <= 0 || !Number.isInteger(p.acAmount) || p.acAmount <= 0) throw new Error('amounts must be positive integers');
  const co = await provider.createCheckout({ reference: p.reference, amountCents: p.amountCents, currency: p.currency, returnUrl: p.returnUrl });
  db.prepare('INSERT INTO provider_deposits (provider, provider_payment_id, user_id, amount_cents, currency, ac_amount) VALUES (?, ?, ?, ?, ?, ?)').run(provider.name, co.providerPaymentId, p.userId, p.amountCents, p.currency, p.acAmount);
  return co;
}

export type EventOutcome = 'duplicate' | 'unknown_payment' | 'noted' | 'credited' | 'already_credited' | 'reversed' | 'reversal_clawed_back' | 'review_required' | 'failed' | 'ignored_after_reversal';

const creditKey = (e: { provider: string; providerPaymentId: string }) => `fiat:${e.provider}:${e.providerPaymentId}`;

/** Applies one VERIFIED event. Call `handleWebhook` instead unless you have already verified the event yourself. */
export function applyProviderEvent(db: DB, ev: VerifiedEvent): { outcome: EventOutcome } {
  ensureProviderSchema(db);
  return dbtx(db, () => {
    const ins = db.prepare('INSERT OR IGNORE INTO payment_provider_events (provider, event_id, provider_payment_id, type, status, amount_cents, currency) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      ev.provider, ev.eventId, ev.providerPaymentId, ev.type, ev.status, ev.amountCents, ev.currency,
    );
    if (Number(ins.changes) === 0) return { outcome: 'duplicate' as const };
    const eventRowId = Number(ins.lastInsertRowid);
    const finish = (outcome: EventOutcome) => {
      db.prepare('UPDATE payment_provider_events SET result = ? WHERE id = ?').run(outcome, eventRowId);
      return { outcome };
    };
    const dep = providerDeposit(db, ev.provider, ev.providerPaymentId);
    if (!dep) return finish('unknown_payment');
    const set = (status: ProviderDepositRow['status'], note: string | null = null, creditTxId?: number) =>
      db.prepare("UPDATE provider_deposits SET status = ?, note = COALESCE(?, note), credit_tx_id = COALESCE(?, credit_tx_id), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(status, note, creditTxId ?? null, dep.id);

    switch (ev.status) {
      case 'PENDING':
      case 'AUTHORIZED':
        if (dep.status === 'pending' && ev.status === 'AUTHORIZED') set('authorized');
        return finish('noted'); // not final: never credits
      case 'SETTLED': {
        if (dep.status === 'reversed') return finish('ignored_after_reversal');
        if (dep.status === 'credited') return finish('already_credited');
        if (ev.amountCents !== dep.amount_cents || ev.currency !== dep.currency) {
          set('review_required', `settled amount ${ev.amountCents} ${ev.currency} differs from quote`);
          return finish('review_required');
        }
        const r = applyCredit(db, dep.user_id, dep.ac_amount, 'deposit', creditKey(ev), `fiat deposit ${ev.provider}`, ev.providerPaymentId);
        set('credited', null, r.txId ?? undefined);
        return finish(r.applied ? 'credited' : 'already_credited');
      }
      case 'REVERSED': {
        if (dep.status === 'reversed') return finish('reversed');
        if (dep.status !== 'credited') {
          set('reversed', 'reversed before credit');
          return finish('reversed');
        }
        try {
          applyCredit(db, dep.user_id, -dep.ac_amount, 'deposit', `fiat-reversal:${ev.provider}:${ev.providerPaymentId}`, `fiat deposit reversed ${ev.provider}`, ev.providerPaymentId);
        } catch {
          set('review_required', 'reversal exceeds available balance, manual review');
          return finish('review_required');
        }
        set('reversed', 'credit clawed back');
        return finish('reversal_clawed_back');
      }
      case 'REVIEW_REQUIRED':
        set('review_required', 'provider flagged for review');
        return finish('review_required');
      case 'FAILED':
        if (dep.status === 'credited') {
          set('review_required', 'provider reported failure after credit');
          return finish('review_required');
        }
        if (dep.status !== 'reversed') set('failed');
        return finish('failed');
    }
  });
}

/** Verifies the webhook signature (throws ProviderError on a forged body) and applies the event. */
export function handleWebhook(db: DB, provider: PaymentProvider, rawBody: string | Buffer, headers: Record<string, string | string[] | undefined>) {
  const ev = provider.verifyWebhook(rawBody, headers);
  return { event: ev, ...applyProviderEvent(db, ev) };
}
