/**
 * Payment provider adapter interface. A provider turns a fiat checkout into a verified, normalised event stream. Nothing in
 * this interface credits anyone: crediting happens only in `deposits.ts`, after a VERIFIED, FINAL settlement.
 */

/** Normalised payment states. Only SETTLED may ever lead to a credit. */
export type PaymentStatus = 'PENDING' | 'AUTHORIZED' | 'SETTLED' | 'FAILED' | 'REVERSED' | 'REVIEW_REQUIRED';

export class ProviderError extends Error {
  constructor(public code: 'NOT_CONFIGURED' | 'NOT_IMPLEMENTED' | 'BAD_SIGNATURE' | 'BAD_PAYLOAD' | 'NOT_FOUND', message: string) {
    super(message);
    this.name = 'ProviderError';
  }
}

export interface CheckoutRequest {
  /** Our own idempotency reference for this checkout (unique per deposit attempt). */
  reference: string;
  amountCents: number;
  currency: string;
  returnUrl?: string;
}
export interface CheckoutResult { providerPaymentId: string; checkoutUrl: string }

/** A webhook that passed signature verification, reduced to the fields the platform needs. No card or personal data. */
export interface VerifiedEvent {
  provider: string;
  /** The provider's unique event id: the idempotency key together with `provider`. */
  eventId: string;
  type: string;
  providerPaymentId: string;
  status: PaymentStatus;
  amountCents: number;
  currency: string;
  reference?: string;
}

export interface PaymentInfo { providerPaymentId: string; status: PaymentStatus; amountCents: number; currency: string; reference?: string }

export interface PaymentProvider {
  readonly name: string;
  createCheckout(req: CheckoutRequest): Promise<CheckoutResult>;
  /** Throws ProviderError('BAD_SIGNATURE') for a forged or tampered body and ProviderError('BAD_PAYLOAD') for a malformed one. */
  verifyWebhook(rawBody: string | Buffer, headers: Record<string, string | string[] | undefined>): VerifiedEvent;
  /** Authoritative lookup, used to confirm a state before trusting it. */
  getPayment(providerPaymentId: string): Promise<PaymentInfo>;
}
