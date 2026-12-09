/**
 * Coinflow provider SKELETON. No Coinflow API detail is invented here: endpoints, request shapes, webhook signature scheme and
 * status vocabulary are all unverified. Every method throws NOT_CONFIGURED unless the credentials below exist in the environment,
 * and NOT_IMPLEMENTED when they do (until each TODO is completed against the official Coinflow documentation).
 *
 *   COINFLOW_API_KEY, COINFLOW_MERCHANT_ID, COINFLOW_WEBHOOK_SECRET
 */
import { ProviderError, type CheckoutRequest, type CheckoutResult, type PaymentInfo, type PaymentProvider, type VerifiedEvent } from './types.js';

export class CoinflowProvider implements PaymentProvider {
  readonly name = 'coinflow';
  constructor(private env: NodeJS.ProcessEnv = process.env) {}

  get configured(): boolean {
    return !!(this.env.COINFLOW_API_KEY?.trim() && this.env.COINFLOW_MERCHANT_ID?.trim() && this.env.COINFLOW_WEBHOOK_SECRET?.trim());
  }
  private guard(what: string): never {
    if (!this.configured) throw new ProviderError('NOT_CONFIGURED', 'Coinflow credentials are not configured (COINFLOW_API_KEY, COINFLOW_MERCHANT_ID, COINFLOW_WEBHOOK_SECRET)');
    throw new ProviderError('NOT_IMPLEMENTED', `Coinflow ${what} is not implemented`);
  }

  async createCheckout(_req: CheckoutRequest): Promise<CheckoutResult> {
    // TODO verify against official Coinflow docs: checkout/session creation endpoint, auth header, amount and currency fields, idempotency.
    return this.guard('createCheckout');
  }
  verifyWebhook(_rawBody: string | Buffer, _headers: Record<string, string | string[] | undefined>): VerifiedEvent {
    // TODO verify against official Coinflow docs: signature header name and algorithm, event id field, status vocabulary (settlement
    // finality, chargeback and refund events) and how each maps to PaymentStatus. Must use a constant time comparison.
    return this.guard('verifyWebhook');
  }
  async getPayment(_id: string): Promise<PaymentInfo> {
    // TODO verify against official Coinflow docs: payment lookup endpoint and response shape.
    return this.guard('getPayment');
  }
}
