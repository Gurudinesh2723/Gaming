/** Fully working in memory provider for tests and local development. Webhooks are HMAC-SHA256 signed with a shared secret. */
import crypto from 'node:crypto';
import { ProviderError, type CheckoutRequest, type CheckoutResult, type PaymentInfo, type PaymentProvider, type PaymentStatus, type VerifiedEvent } from './types.js';

export const MOCK_SIGNATURE_HEADER = 'x-mock-signature';
const STATUSES: PaymentStatus[] = ['PENDING', 'AUTHORIZED', 'SETTLED', 'FAILED', 'REVERSED', 'REVIEW_REQUIRED'];

export class MockProvider implements PaymentProvider {
  readonly name = 'mock';
  private payments = new Map<string, PaymentInfo>();
  private seq = 0;
  constructor(private secret = 'mock-webhook-secret') {}

  async createCheckout(req: CheckoutRequest): Promise<CheckoutResult> {
    const providerPaymentId = `mockpay_${++this.seq}_${crypto.createHash('sha256').update(req.reference).digest('hex').slice(0, 8)}`;
    this.payments.set(providerPaymentId, { providerPaymentId, status: 'PENDING', amountCents: req.amountCents, currency: req.currency, reference: req.reference });
    return { providerPaymentId, checkoutUrl: `https://mock.invalid/checkout/${providerPaymentId}` };
  }

  async getPayment(providerPaymentId: string): Promise<PaymentInfo> {
    const p = this.payments.get(providerPaymentId);
    if (!p) throw new ProviderError('NOT_FOUND', 'unknown payment');
    return { ...p };
  }

  /** Test helper: sign a raw body the way this provider's webhooks are signed. */
  sign(rawBody: string | Buffer): string {
    return crypto.createHmac('sha256', this.secret).update(rawBody).digest('hex');
  }

  /** Test helper: move a payment to a state and return a correctly signed webhook (body and headers). */
  makeWebhook(providerPaymentId: string, status: PaymentStatus, opts: { eventId?: string; amountCents?: number } = {}) {
    const p = this.payments.get(providerPaymentId);
    if (!p) throw new ProviderError('NOT_FOUND', 'unknown payment');
    p.status = status;
    const body = JSON.stringify({
      id: opts.eventId ?? `evt_${providerPaymentId}_${status}`,
      type: `payment.${status.toLowerCase()}`,
      paymentId: providerPaymentId,
      status,
      amountCents: opts.amountCents ?? p.amountCents,
      currency: p.currency,
      reference: p.reference,
    });
    return { body, headers: { [MOCK_SIGNATURE_HEADER]: this.sign(body) } as Record<string, string> };
  }

  verifyWebhook(rawBody: string | Buffer, headers: Record<string, string | string[] | undefined>): VerifiedEvent {
    const given = headers[MOCK_SIGNATURE_HEADER];
    const sig = Array.isArray(given) ? given[0] : given;
    const expected = this.sign(rawBody);
    const ok = typeof sig === 'string' && sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
    if (!ok) throw new ProviderError('BAD_SIGNATURE', 'webhook signature does not match');
    let j: any;
    try {
      j = JSON.parse(rawBody.toString());
    } catch {
      throw new ProviderError('BAD_PAYLOAD', 'webhook body is not JSON');
    }
    if (!j || typeof j.id !== 'string' || typeof j.paymentId !== 'string' || !STATUSES.includes(j.status) || !Number.isInteger(j.amountCents) || typeof j.currency !== 'string') {
      throw new ProviderError('BAD_PAYLOAD', 'webhook body is missing required fields');
    }
    return { provider: this.name, eventId: j.id, type: String(j.type ?? ''), providerPaymentId: j.paymentId, status: j.status, amountCents: j.amountCents, currency: j.currency, reference: j.reference };
  }
}
