import { z } from 'zod';
import type { Money } from './money.js';
import { emailSchema, optional, textSchema } from './schemas/fields.js';

/*
 * MW_006 §12: payment readiness. No gateway is connected (PAYMENTS_ENABLED=false); these are
 * the statuses and shapes the data model and the future integration share. Card and bank data
 * are never handled by our servers.
 */

export const PAYMENT_STATUSES = [
  'not_required',
  'pending',
  'paid',
  'failed',
  'refunded',
  'partially_refunded',
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const INVOICE_STATUSES = ['draft', 'issued', 'paid', 'void'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const INVOICE_PARTIES = ['company', 'customer'] as const;
export type InvoiceParty = (typeof INVOICE_PARTIES)[number];

export const TRANSACTION_TYPES = ['charge', 'refund', 'payout'] as const;
export type TransactionType = (typeof TRANSACTION_TYPES)[number];

export const TRANSACTION_STATUSES = ['pending', 'succeeded', 'failed'] as const;
export type TransactionStatus = (typeof TRANSACTION_STATUSES)[number];

export const FEE_TYPES = ['percent', 'fixed'] as const;
export type FeeType = (typeof FEE_TYPES)[number];

export const BILLING_LIMITS = {
  legalName: { min: 2, max: 120 },
  taxNumber: { min: 3, max: 30 },
  address: { min: 5, max: 300 },
} as const;

/** Settings → Billing (Owner only): the company's billing profile. */
export const billingProfileSchema = z.object({
  legalName: textSchema(BILLING_LIMITS.legalName, 'validation.companyNameLength'),
  taxNumber: optional(
    z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9-]{3,30}$/, 'validation.taxNumber'),
  ),
  address: textSchema(BILLING_LIMITS.address, 'validation.streetLength', { multiline: true }),
  email: emailSchema,
});
export type BillingProfileInput = z.input<typeof billingProfileSchema>;
export type BillingProfile = z.output<typeof billingProfileSchema> & { updatedAt: string | null };

export type Invoice = {
  id: string;
  number: string;
  status: InvoiceStatus;
  orderReference: string | null;
  subtotal: Money;
  tax: Money;
  total: Money;
  issuedAt: string | null;
};
