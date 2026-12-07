import {
  OFFER_VALIDITY,
  TOTAL_KIND,
  cairoDatePlus,
  minorToInput,
  type CompanyOffer,
  type CurrencyCode,
  type ForeignCurrency,
  type OfferInclusion,
  type OfferTemplate,
} from '@mirhalgo/shared';

/*
 * The offer form per template (MW_004 spec B5). Every template field is optional; the total
 * is required (dual currency or EGP only, TOTAL_KIND). Validation = the shared offerSchemas.
 */

export type OfferFieldKind = 'cost' | 'days' | 'date' | 'text' | 'longText' | 'vehicle';
export type OfferField = { name: string; kind: OfferFieldKind };

const f = (name: string, kind: OfferFieldKind): OfferField => ({ name, kind });

export const OFFER_FIELDS: Record<OfferTemplate, readonly OfferField[]> = {
  sea: [
    f('oceanFreight', 'cost'),
    f('thc', 'cost'),
    f('blFee', 'cost'),
    f('telexRelease', 'cost'),
    f('transitDays', 'days'),
    f('freeDays', 'days'),
    f('departureDate', 'date'),
  ],
  international_land: [
    f('vehicleType', 'vehicle'),
    f('transportCost', 'cost'),
    f('transitDays', 'days'),
    f('loadingDate', 'date'),
    f('borderCrossing', 'text'),
    f('notes', 'longText'),
  ],
  domestic_land: [
    f('vehicleType', 'vehicle'),
    f('transportCost', 'cost'),
    f('transitDays', 'days'),
    f('loadingDate', 'date'),
    f('notes', 'longText'),
  ],
  air: [
    f('airFreightCost', 'cost'),
    f('airline', 'text'),
    f('flightDate', 'date'),
    f('transitDays', 'days'),
    f('extraCharges', 'longText'),
  ],
  china: [f('weightCost', 'cost'), f('productPurchaseCost', 'cost'), f('shippingDays', 'days')],
};

/** Cost lines start in the usual currency of the template (plan Q6); the user can change it. */
export const DEFAULT_COST_CURRENCY: Record<OfferTemplate, CurrencyCode> = {
  sea: 'USD',
  international_land: 'USD',
  domestic_land: 'EGP',
  air: 'USD',
  china: 'EGP',
};

type CostValue = { amount: string; currency: string };
export type OfferTermsValues = {
  included: OfferInclusion[];
  excluded: OfferInclusion[];
  inclusionsNote: string;
  notes: string;
};
export type OfferFormValues = {
  template: OfferTemplate;
  details: Record<string, string | CostValue>;
  total: { foreign?: CostValue; egp: string };
  /** MW_006 §2.2 */
  validUntil: string;
  terms: OfferTermsValues;
};

/** The member's defaults (Settings → Preferences, spec §8.10). */
export type OfferDefaults = { currency: CurrencyCode; validityDays: number };

const text = (value: unknown) => (value === undefined || value === null ? '' : String(value));
const amountText = (line: { amountMinor: number; currency: string } | undefined) =>
  line ? minorToInput(line.amountMinor, line.currency as CurrencyCode) : '';

/**
 * Form values (strings, as inputs hold them). New offer: empty, the member's default currency
 * and validity. Edit: the offer's values. Duplicate (spec §2.3): the offer's values with a fresh
 * validity date.
 */
export function toFormValues(
  template: OfferTemplate,
  offer?: CompanyOffer,
  { duplicate = false, defaults }: { duplicate?: boolean; defaults?: OfferDefaults } = {},
): OfferFormValues {
  const saved = (offer?.details ?? {}) as Record<string, unknown>;
  const details: OfferFormValues['details'] = {};
  const costCurrency = defaults?.currency ?? DEFAULT_COST_CURRENCY[template];
  for (const field of OFFER_FIELDS[template]) {
    const value = saved[field.name];
    if (field.kind === 'cost') {
      const line = value as { amountMinor: number; currency: string } | undefined;
      details[field.name] = { amount: amountText(line), currency: line?.currency ?? costCurrency };
    } else {
      details[field.name] = text(value);
    }
  }
  const total = offer?.total;
  const foreignDefault =
    defaults && defaults.currency !== 'EGP' ? (defaults.currency as ForeignCurrency) : 'USD';
  const days = defaults?.validityDays ?? OFFER_VALIDITY.defaultDays;
  return {
    template,
    details,
    total:
      TOTAL_KIND[template] === 'dual'
        ? {
            foreign: {
              amount: amountText(total?.foreign),
              currency: total?.foreign?.currency ?? foreignDefault,
            },
            egp: total?.egpMinor === undefined ? '' : minorToInput(total.egpMinor, 'EGP'),
          }
        : { egp: total?.egpMinor === undefined ? '' : minorToInput(total.egpMinor, 'EGP') },
    validUntil: offer && !duplicate && offer.validUntil ? offer.validUntil : cairoDatePlus(days),
    terms: {
      included: offer?.terms.included ?? [],
      excluded: offer?.terms.excluded ?? [],
      inclusionsNote: offer?.terms.inclusionsNote ?? '',
      notes: offer?.terms.notes ?? '',
    },
  };
}
