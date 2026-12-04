import { isMinorAmount, type OrderStatus } from '@mirhalgo/shared';
import { config } from '../../config.js';
import { db } from '../../lib/supabase.js';
import { HttpError } from '../../middleware/errorHandler.js';
import { rpc } from '../marketplace.js';
import type { ManualPaymentInput, PaymentProvider, WebhookEvent } from './provider.js';

/*
 * MW_006 §12: payments are switched off (PAYMENTS_ENABLED=false). The ManualProvider records a
 * payment the team entered with a script; the webhook endpoint exists and answers 503 while
 * payments are off, and is built for signature checks + idempotent processing.
 */

const unsupported = () => {
  throw new HttpError(501, 'PAYMENTS_DISABLED', 'Not supported by the manual provider');
};

/** Payments entered by the team (bank transfer, cash). No gateway, no webhooks. */
export const manualProvider: PaymentProvider = {
  id: 'manual',
  createPayment: async () => unsupported(),
  getPayment: async () => unsupported(),
  refund: async () => unsupported(),
  verifyWebhook: () => false,
  parseWebhook: () => unsupported(),
};

/** Registered providers by id. A real gateway is added here (docs/payments.md). */
const PROVIDERS: Record<string, PaymentProvider> = { manual: manualProvider };

export const paymentProvider = (id: string): PaymentProvider | undefined => PROVIDERS[id];

/** `npm run record-payment`: an awaiting_payment order becomes in_progress (paid). */
export async function recordManualPayment(input: ManualPaymentInput): Promise<OrderStatus> {
  if (!isMinorAmount(input.amountMinor))
    throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid amount');
  return rpc('record_manual_payment', {
    p_reference: input.orderReference,
    p_amount_minor: input.amountMinor,
    p_currency: input.currency,
    p_provider_ref: input.reference,
    p_note: input.note ?? null,
  });
}

/**
 * POST /api/payments/webhook/:provider. 503 while payments are off. When on: the signature
 * is verified on the raw body, every event is stored once (unique provider + event id), and a
 * repeat of an event already processed changes nothing.
 */
export async function handleWebhook(
  providerId: string,
  rawBody: Buffer,
  headers: Record<string, string | undefined>,
): Promise<{ received: true; duplicate: boolean }> {
  if (!config.PAYMENTS_ENABLED) {
    throw new HttpError(503, 'PAYMENTS_DISABLED', 'Payments are disabled');
  }
  const provider = paymentProvider(providerId);
  if (!provider || provider.id === 'manual') throw new HttpError(404, 'NOT_FOUND', 'Not found');
  const valid = provider.verifyWebhook(rawBody, headers);
  let event: WebhookEvent | null = null;
  if (valid) event = provider.parseWebhook(rawBody);
  const eventId = event?.eventId ?? `invalid:${Date.now()}`;
  const { error } = await db.from('payment_webhook_events').insert({
    provider: provider.id,
    event_id: eventId,
    payload: valid ? (event?.raw ?? {}) : {},
    signature_valid: valid,
  });
  if (error?.code === '23505') return { received: true, duplicate: true };
  if (error) throw error;
  if (!valid) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid signature');
  // Processing (order / transaction updates) is added with the first real gateway.
  await db
    .from('payment_webhook_events')
    .update({ processed_at: new Date().toISOString() })
    .eq('provider', provider.id)
    .eq('event_id', eventId);
  return { received: true, duplicate: false };
}
