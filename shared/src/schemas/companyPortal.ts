import { z } from 'zod';
import { FOREIGN_CURRENCIES, type ForeignCurrency } from '../companyPortal.js';
import { OFFER_VALIDITY } from '../marketplace.js';
import { CURRENCY_CODES, parseMoneyInput, type CurrencyCode } from '../money.js';
import { emailSchema, optional, optionalIntSchema, phoneSchema, textSchema } from './fields.js';
import { cairoToday, notPastDate, numberInput } from './orders.js';

/*
 * Company portal forms (MW_004 B1, spec B5 + B8 + B9; MW_006 §2.2). The same schemas validate
 * the web forms and the API. Money (MW_006 §12.1): a person types a major-unit amount, the
 * schema turns it into integer minor units with the shared money utility; responses carry
 * minor units too (`amountMinor`, `egpMinor`).
 */

const required = () => ({ errorMap: () => ({ message: 'validation.required' }) });

export const COMPANY_PORTAL_LIMITS = {
  days: { min: 1, max: 365 },
  shortText: { min: 1, max: 100 },
  longText: { min: 1, max: 500 },
  reply: { min: 10, max: 2000 },
  /** MW_006 §2.2 */
  terms: { min: 1, max: 1000 },
  inclusionsNote: { min: 1, max: 300 },
  withdrawReason: { min: 1, max: 300 },
} as const;
const L = COMPANY_PORTAL_LIMITS;

// ── fields ───────────────────────────────────────────────────────────────────────────

/** A form sends `{ amount: '', currency }` for an untouched line: that means "no value". */
const withoutEmptyAmount = (value: unknown) =>
  value && typeof value === 'object' && 'amount' in value && numberInput(value.amount) === undefined
    ? undefined
    : value;

/**
 * `{ amount, currency }` as typed (Arabic digits, "٫", thousands separators accepted) →
 * `{ amountMinor, currency }`. A positive amount with at most 2 decimals.
 */
const moneyLine = <C extends readonly [CurrencyCode, ...CurrencyCode[]]>(currencies: C) =>
  z
    .object({ amount: z.unknown(), currency: z.enum(currencies, required()) })
    .strict()
    .transform((line, ctx) => {
      const amountMinor = parseMoneyInput(line.amount, line.currency as CurrencyCode);
      if (amountMinor === null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'validation.positiveNumber',
          path: ['amount'],
        });
        return z.NEVER;
      }
      return { amountMinor, currency: line.currency as C[number] };
    });

/** An optional cost line (ocean freight, THC…) in any currency. Not summed into the total. */
const costLine = z.preprocess(withoutEmptyAmount, moneyLine(CURRENCY_CODES).optional());

/** An EGP amount typed alone (EGP-only totals) → minor units. */
const egpAmount = z.unknown().transform((value, ctx) => {
  const minor = parseMoneyInput(value, 'EGP');
  if (minor === null) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message:
        numberInput(value) === undefined ? 'validation.required' : 'validation.positiveNumber',
    });
    return z.NEVER;
  }
  return minor;
});
const optionalEgpAmount = z.preprocess(
  (value) => (numberInput(value) === undefined ? undefined : value),
  egpAmount.optional(),
);

const days = optionalIntSchema(L.days, 'validation.daysRange');
const date = optional(notPastDate);
const shortText = optional(textSchema(L.shortText, 'validation.offerTextLength'));
const longText = optional(
  textSchema(L.longText, 'validation.offerLongTextLength', { multiline: true }),
);
/** A `truck_types` reference id (the existing list, MW_003 B1). */
const vehicleType = optional(z.string().regex(/^[A-Za-z0-9_.-]{1,60}$/, 'validation.required'));

// ── total cost (spec B5) ────────────────────────────────────────────────────────────────

/** Foreign currency (USD / EUR / SAR / AED) and/or EGP: at least one, both allowed. */
const dualTotal = z
  .object({
    foreign: z.preprocess(withoutEmptyAmount, moneyLine(FOREIGN_CURRENCIES).optional()),
    egp: optionalEgpAmount,
  })
  .strict()
  .refine((total) => total.foreign !== undefined || total.egp !== undefined, {
    message: 'validation.offerTotalRequired',
    path: ['egp'],
  })
  .transform(({ foreign, egp }) => totalOf(foreign, egp));
const egpTotal = z
  .object({ egp: egpAmount })
  .strict()
  .transform(({ egp }) => totalOf(undefined, egp));

/** Stored / returned totals, in minor units. */
export type OfferTotal = {
  foreign?: { amountMinor: number; currency: ForeignCurrency };
  egpMinor?: number;
};
function totalOf(
  foreign: { amountMinor: number; currency: ForeignCurrency } | undefined,
  egpMinor: number | undefined,
): OfferTotal {
  return {
    ...(foreign && { foreign }),
    ...(egpMinor !== undefined && { egpMinor }),
  };
}

// ── validity, inclusions, terms (MW_006 §2.2) ──────────────────────────────────────────

/** "Price includes / excludes" checklist (shown to the client). */
export const OFFER_INCLUSIONS = [
  'customs_duties',
  'vat',
  'port_charges',
  'insurance',
  'door_delivery',
  'loading_unloading',
  'packaging',
  'storage',
] as const;
export type OfferInclusion = (typeof OFFER_INCLUSIONS)[number];

/** "YYYY-MM-DD" `days` after today (Cairo). */
export function cairoDatePlus(days: number, now = new Date()): string {
  const [y, m, d] = cairoToday(now).split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Today … today + 60 days (Cairo). Default 7 days (the form's default value). */
export const validUntilSchema = z
  .string(required())
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'validation.required')
  .refine(
    (value) => value >= cairoToday() && value <= cairoDatePlus(OFFER_VALIDITY.maxDays),
    'validation.validUntilRange',
  );

const inclusionList = z
  .array(z.enum(OFFER_INCLUSIONS))
  .max(OFFER_INCLUSIONS.length)
  .refine((list) => new Set(list).size === list.length, 'validation.duplicate')
  .default([]);

export const offerTermsSchema = z
  .object({
    included: inclusionList,
    excluded: inclusionList,
    inclusionsNote: optional(
      textSchema(L.inclusionsNote, 'validation.inclusionsNoteLength', { multiline: true }),
    ),
    notes: optional(textSchema(L.terms, 'validation.termsLength', { multiline: true })),
  })
  .strict()
  .refine((terms) => !terms.included.some((key) => terms.excluded.includes(key)), {
    message: 'validation.inclusionConflict',
    path: ['excluded'],
  })
  .default({});
export type OfferTerms = z.output<typeof offerTermsSchema>;

// ── the five templates (every field optional, the total required) ──────────────────────────

const seaDetails = z
  .object({
    oceanFreight: costLine,
    thc: costLine,
    blFee: costLine,
    telexRelease: costLine,
    transitDays: days,
    freeDays: days,
    departureDate: date,
  })
  .strict();
const internationalLandDetails = z
  .object({
    vehicleType,
    transportCost: costLine,
    transitDays: days,
    loadingDate: date,
    borderCrossing: shortText,
    notes: longText,
  })
  .strict();
const domesticLandDetails = z
  .object({
    vehicleType,
    transportCost: costLine,
    transitDays: days,
    loadingDate: date,
    notes: longText,
  })
  .strict();
const airDetails = z
  .object({
    airFreightCost: costLine,
    airline: shortText,
    flightDate: date,
    transitDays: days,
    extraCharges: longText,
  })
  .strict();
const chinaDetails = z
  .object({ weightCost: costLine, productPurchaseCost: costLine, shippingDays: days })
  .strict();

const offerOf = <T extends string, D extends z.ZodTypeAny, M extends z.ZodTypeAny>(
  template: T,
  details: D,
  total: M,
) =>
  z
    .object({
      template: z.literal(template),
      details,
      total,
      validUntil: validUntilSchema,
      terms: offerTermsSchema,
    })
    .strict();

/** One schema per template, for the form resolver (spec B5: the form follows the category). */
export const offerSchemas = {
  sea: offerOf('sea', seaDetails, dualTotal),
  international_land: offerOf('international_land', internationalLandDetails, dualTotal),
  domestic_land: offerOf('domestic_land', domesticLandDetails, egpTotal),
  air: offerOf('air', airDetails, dualTotal),
  china: offerOf('china', chinaDetails, egpTotal),
};

/**
 * POST /company/requests/:id/offers and PATCH /company/offers/:id. The server also checks that
 * the template is the order's (TEMPLATE_OF[category]).
 */
export const offerInputSchema = z.discriminatedUnion('template', [
  offerSchemas.sea,
  offerSchemas.international_land,
  offerSchemas.domestic_land,
  offerSchemas.air,
  offerSchemas.china,
]);
export type OfferInput = z.input<typeof offerInputSchema>;
export type OfferValues = z.output<typeof offerInputSchema>;
export type OfferDetails = OfferValues['details'];
/** A stored cost line (details): minor units + ISO code. */
export type CostLine = { amountMinor: number; currency: CurrencyCode };

/** POST /company/offers/:id/withdraw (MW_006 §2.3): optional reason. */
export const withdrawOfferSchema = z.object({
  reason: optional(textSchema(L.withdrawReason, 'validation.reasonLength', { multiline: true })),
});
export type WithdrawOfferInput = z.infer<typeof withdrawOfferSchema>;

// ── inquiries and settings (spec B8, B9) ────────────────────────────────────────────────

export const inquiryReplySchema = z.object({
  reply: textSchema(L.reply, 'validation.replyLength', { multiline: true }),
});
export type InquiryReplyInput = z.infer<typeof inquiryReplySchema>;

export const companyContactSchema = z.object({
  contactEmail: emailSchema,
  contactPhone: phoneSchema,
});
export type CompanyContactInput = z.infer<typeof companyContactSchema>;

export const offerPrivacySchema = z.object({ hideOffers: z.boolean() });
export type OfferPrivacyInput = z.infer<typeof offerPrivacySchema>;
