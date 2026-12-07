import type { CurrencyCode, Money } from '@mirhalgo/shared';

/*
 * MW_006 §12.3: the payment gateway interface. Only the ManualProvider exists now; a real
 * gateway implements this interface and is registered in ./index.ts (see docs/payments.md).
 * Card and bank data never reach our servers: a gateway's hosted checkout or tokenization is
 * the only allowed integration.
 */

export type CreatePaymentInput = {
  orderReference: string;
  amount: Money;
  /** Where the hosted checkout returns the client. */
  returnUrl: string;
  /** Idempotency key passed to the gateway (one per order attempt). */
  idempotencyKey: string;
};

export type PaymentState = 'pending' | 'succeeded' | 'failed';

export type ProviderPayment = {
  providerReference: string;
  state: PaymentState;
  amount: Money;
  /** Hosted checkout URL (null for providers without one, e.g. manual). */
  checkoutUrl: string | null;
  raw: Record<string, unknown>;
};

/** A verified, parsed webhook event. `eventId` is unique per provider (idempotency). */
export type WebhookEvent = {
  eventId: string;
  type: 'payment.succeeded' | 'payment.failed' | 'refund.succeeded' | 'other';
  providerReference: string | null;
  amount: Money | null;
  raw: Record<string, unknown>;
};

export interface PaymentProvider {
  /** Lowercase id, stored with every transaction (`payment_transactions.provider`). */
  readonly id: string;
  createPayment(input: CreatePaymentInput): Promise<ProviderPayment>;
  getPayment(providerReference: string): Promise<ProviderPayment>;
  refund(providerReference: string, amount: Money): Promise<ProviderPayment>;
  /** True only when the signature matches the raw body (constant-time comparison). */
  verifyWebhook(rawBody: Buffer, headers: Record<string, string | undefined>): boolean;
  parseWebhook(rawBody: Buffer): WebhookEvent;
}

export type ManualPaymentInput = {
  orderReference: string;
  amountMinor: number;
  currency: CurrencyCode;
  /** The bank transfer / receipt reference entered by the team. */
  reference: string;
  note?: string;
};
