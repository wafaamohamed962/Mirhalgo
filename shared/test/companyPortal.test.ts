import { describe, expect, it } from 'vitest';
import {
  OFFER_TEMPLATES,
  SERVICE_CATEGORIES,
  TEMPLATE_OF,
  TOTAL_KIND,
  cairoDatePlus,
  cairoToday,
  categoryOf,
  companyContactSchema,
  inquiryReplySchema,
  offerInputSchema,
  offerSchemas,
  orderSchema,
  splitClientData,
  toCompanyOrder,
  type Order,
} from '../src/index.js';
import { air, chinaManual, domesticGeneral, landFtl, seaFcl, tomorrow } from './orderFixtures.js';

/* Company portal contract (MW_004 B1): categories, privacy, offer templates, total cost rules. */

const order = (input: unknown): Order => orderSchema.parse(input);
const shein = {
  ...chinaManual,
  order: {
    source: 'shein',
    sheinSite: 'shein_sa',
    addMethod: 'cart_link',
    cartLink: 'https://shein.com/cart/1',
  },
  delivery: { ...chinaManual.delivery, shippingMethod: 'air' },
};

/** Messages by path, for readable assertions. */
function issues(
  schema: {
    safeParse: (v: unknown) => {
      error?: { issues: Array<{ path: (string | number)[]; message: string }> };
    };
  },
  value: unknown,
) {
  const map: Record<string, string[]> = {};
  for (const i of schema.safeParse(value).error?.issues ?? [])
    (map[i.path.join('.')] ??= []).push(i.message);
  return map;
}

describe('categories and templates', () => {
  it.each([
    ['sea FCL', seaFcl, 'sea', 'sea'],
    ['air', air, 'air', 'air'],
    ['land FTL', landFtl, 'international_land', 'international_land'],
    ['domestic', domesticGeneral, 'domestic_land', 'domestic_land'],
    ['Chinese sites', chinaManual, 'chinese_sites', 'china'],
  ] as const)('%s → category %s, template %s', (_, input, category, template) => {
    expect(categoryOf(order(input))).toBe(category);
    expect(TEMPLATE_OF[category]).toBe(template);
  });

  it('SHEIN has its own category but the China template', () => {
    expect(categoryOf(order(shein))).toBe('shein');
    expect(TEMPLATE_OF.shein).toBe('china');
  });

  it('every category has a template; dual currency for sea / land / air, EGP only otherwise', () => {
    for (const category of SERVICE_CATEGORIES)
      expect(OFFER_TEMPLATES).toContain(TEMPLATE_OF[category]);
    expect(TOTAL_KIND).toEqual({
      sea: 'dual',
      international_land: 'dual',
      domestic_land: 'egp',
      air: 'dual',
      china: 'egp',
    });
  });
});

describe('toCompanyOrder / splitClientData (privacy, MW_005 spec §5)', () => {
  const CONTACT_VALUES = ['Wafaa Mohamed', '+201012345678', 'Nile Imports'];

  it.each([
    ['international', seaFcl],
    ['domestic', domesticGeneral],
    ['china (receiver too)', chinaManual],
  ])(
    '%s: no name, phone, WhatsApp or business name anywhere; the client type stays',
    (_, input) => {
      const visible = toCompanyOrder(order(input));
      const json = JSON.stringify(visible);
      for (const value of CONTACT_VALUES) expect(json).not.toContain(value);
      expect(visible).not.toHaveProperty('contact');
      expect(visible.clientType).toBe(order(input).contact.clientType);
    },
  );

  it('removes every street address; airports, countries and cities stay', () => {
    const visible = toCompanyOrder(order(air));
    if (visible.service !== 'international') throw new Error('expected international');
    const json = JSON.stringify(visible);
    expect(json).not.toContain('Abbas El Akkad');
    expect(json).not.toContain('Al Hamra District');
    expect(visible.shipment).not.toHaveProperty('pickupAddress');
    expect(visible.shipment).not.toHaveProperty('deliveryAddress');
    expect(visible.shipment.origin).toEqual(order(air).shipment.origin);
  });

  it('the winner gets the removed data back: contact, receiver and addresses', () => {
    const china = order(chinaManual);
    if (china.service !== 'china') throw new Error('expected china');
    const { client } = splitClientData(china);
    expect(client).toEqual({
      name: china.contact.fullName,
      phone: china.contact.phone,
      whatsapp: china.contact.phone,
      businessName: null,
      receiverName: china.delivery.receiverName,
      receiverPhone: china.delivery.receiverPhone,
      addresses: [{ field: 'address', value: 'Building 4, Street 9, Maadi' }],
    });
    const { client: airClient } = splitClientData(order(air));
    expect(airClient.addresses.map((a) => a.field)).toEqual(['pickupAddress', 'deliveryAddress']);
  });

  it('never changes the order it is given', () => {
    const china = order(chinaManual);
    const copy = structuredClone(china);
    splitClientData(china);
    expect(china).toEqual(copy);
  });

  it('keeps everything a company needs to quote', () => {
    const visible = toCompanyOrder(order(chinaManual));
    if (visible.service !== 'china') throw new Error('expected china');
    expect(visible.delivery).toEqual({
      shippingMethod: 'sea',
      country: { id: 'EG' },
      city: { id: 'EG-CAIRO' },
    });
    expect(visible.order.products).toHaveLength(2);
    expect(categoryOf(visible)).toBe('chinese_sites');
  });
});

describe('offer schemas (spec B5, MW_006 §2.2: minor units, validity, terms)', () => {
  const validUntil = cairoDatePlus(7);
  const offer = (template: string, details: unknown, total: unknown, extra = {}) => ({
    template,
    details,
    total,
    validUntil,
    ...extra,
  });

  it('every template field is optional: the total and the validity are enough', () => {
    expect(offerInputSchema.parse(offer('sea', {}, { egp: '5200' }))).toEqual({
      template: 'sea',
      details: {},
      total: { egpMinor: 520_000 },
      validUntil,
      terms: { included: [], excluded: [] },
    });
    expect(offerSchemas.china.parse(offer('china', {}, { egp: 900 })).total).toEqual({
      egpMinor: 90_000,
    });
  });

  it('dual currency: foreign (USD / EUR / SAR / AED) and/or EGP, at least one', () => {
    const dual = (total: unknown) => offer('air', {}, total);
    expect(
      offerInputSchema.parse(dual({ foreign: { amount: '1000', currency: 'USD' }, egp: '38000' }))
        .total,
    ).toEqual({ foreign: { amountMinor: 100_000, currency: 'USD' }, egpMinor: 3_800_000 });
    expect(
      offerInputSchema.parse(dual({ foreign: { amount: '250.5', currency: 'SAR' } })).total,
    ).toEqual({ foreign: { amountMinor: 25_050, currency: 'SAR' } });
    expect(
      offerInputSchema.parse(dual({ foreign: { amount: '', currency: 'EUR' }, egp: '500' })).total,
    ).toEqual({ egpMinor: 50_000 });
    expect(
      issues(offerInputSchema, dual({ foreign: { amount: '', currency: 'USD' }, egp: '' })),
    ).toEqual({ 'total.egp': ['validation.offerTotalRequired'] });
    // EGP is not a "foreign" currency; a currency name is never accepted as a currency
    expect(
      issues(offerInputSchema, dual({ foreign: { amount: 5, currency: 'EGP' } })),
    ).toHaveProperty('total.foreign.currency');
    expect(
      issues(offerInputSchema, dual({ foreign: { amount: 5, currency: 'dollar' } })),
    ).toHaveProperty('total.foreign.currency');
  });

  it('EGP only (domestic, China): one amount, required; no foreign amount accepted', () => {
    expect(issues(offerInputSchema, offer('domestic_land', {}, {}))).toEqual({
      'total.egp': ['validation.required'],
    });
    expect(
      issues(
        offerInputSchema,
        offer('china', {}, { egp: 10, foreign: { amount: 1, currency: 'USD' } }),
      ),
    ).toHaveProperty('total');
  });

  it('amounts become integer minor units: Arabic digits, "٫" and separators accepted', () => {
    const egp = (value: unknown) =>
      offerSchemas.domestic_land.safeParse(offer('domestic_land', {}, { egp: value }));
    expect(egp('٥٢٠٠').data?.total.egpMinor).toBe(520_000);
    expect(egp('١٢٫٥').data?.total.egpMinor).toBe(1250);
    expect(egp('1,250.75').data?.total.egpMinor).toBe(125_075);
    expect(egp(0.1 + 0.2).data?.total.egpMinor).toBe(30); // no float drift
    for (const bad of ['0', '-5', 'abc', 'Infinity', '10.456']) {
      expect(egp(bad).success).toBe(false);
    }
  });

  it('a full sea offer: cost lines in any currency, days, a date from today', () => {
    const value = offerInputSchema.parse(
      offer(
        'sea',
        {
          oceanFreight: { amount: '٨٠٠', currency: 'USD' },
          thc: { amount: '', currency: 'USD' }, // untouched → dropped
          blFee: { amount: '1500', currency: 'EGP' },
          telexRelease: { amount: '75', currency: 'AED' },
          transitDays: '٢٥',
          freeDays: '',
          departureDate: tomorrow(),
        },
        { foreign: { amount: 900, currency: 'USD' } },
      ),
    );
    expect(value.details).toEqual({
      oceanFreight: { amountMinor: 80_000, currency: 'USD' },
      blFee: { amountMinor: 150_000, currency: 'EGP' },
      telexRelease: { amountMinor: 7500, currency: 'AED' },
      transitDays: 25,
      departureDate: tomorrow(),
    });
  });

  it('validity: required, today … today + 60 days (Cairo)', () => {
    const at = (date: unknown) => offer('sea', {}, { egp: 1 }, { validUntil: date });
    expect(offerInputSchema.safeParse(at(cairoToday())).success).toBe(true);
    expect(offerInputSchema.safeParse(at(cairoDatePlus(60))).success).toBe(true);
    expect(issues(offerInputSchema, at(cairoDatePlus(61)))).toEqual({
      validUntil: ['validation.validUntilRange'],
    });
    expect(issues(offerInputSchema, at('2020-01-01'))).toEqual({
      validUntil: ['validation.validUntilRange'],
    });
    expect(issues(offerInputSchema, at(undefined))).toHaveProperty('validUntil');
  });

  it('terms: includes / excludes checklist (never both), a note and terms up to 1000', () => {
    const withTerms = (terms: unknown) => offer('sea', {}, { egp: 1 }, { terms });
    expect(
      offerInputSchema.parse(
        withTerms({ included: ['insurance'], excluded: ['customs_duties'], notes: ' Cash only ' }),
      ).terms,
    ).toEqual({ included: ['insurance'], excluded: ['customs_duties'], notes: 'Cash only' });
    expect(issues(offerInputSchema, withTerms({ included: ['vat'], excluded: ['vat'] }))).toEqual({
      'terms.excluded': ['validation.inclusionConflict'],
    });
    expect(issues(offerInputSchema, withTerms({ notes: 'x'.repeat(1001) }))).toEqual({
      'terms.notes': ['validation.termsLength'],
    });
    expect(issues(offerInputSchema, withTerms({ included: ['free_lunch'] }))).toHaveProperty(
      'terms.included.0',
    );
  });

  it('field rules: days 1–365, no past date, text lengths, unknown fields rejected', () => {
    const land = (details: Record<string, unknown>) =>
      offer('international_land', details, { egp: 1 });
    expect(issues(offerInputSchema, land({ transitDays: '0' }))).toEqual({
      'details.transitDays': ['validation.daysRange'],
    });
    expect(issues(offerInputSchema, land({ loadingDate: '2020-01-01' }))).toEqual({
      'details.loadingDate': ['validation.readyDate'],
    });
    expect(issues(offerInputSchema, land({ borderCrossing: 'x'.repeat(101) }))).toEqual({
      'details.borderCrossing': ['validation.offerTextLength'],
    });
    expect(issues(offerInputSchema, land({ notes: 'x'.repeat(501) }))).toEqual({
      'details.notes': ['validation.offerLongTextLength'],
    });
    expect(
      issues(offerInputSchema, land({ oceanFreight: { amount: 1, currency: 'USD' } })),
    ).toHaveProperty('details');
    expect(offerInputSchema.safeParse(offer('rail', {}, { egp: 1 })).success).toBe(false);
  });
});

describe('inquiry reply and contact settings (spec B8, B9)', () => {
  it('reply: required, 10–2000 characters, line breaks allowed', () => {
    // like every text field: "required" first (the one the form shows), then the length rule
    expect(issues(inquiryReplySchema, { reply: '' }).reply?.[0]).toBe('validation.required');
    expect(issues(inquiryReplySchema, { reply: 'Too short' })).toEqual({
      reply: ['validation.replyLength'],
    });
    expect(
      inquiryReplySchema.parse({ reply: 'Yes, door to door.\nTransit 25 days.' }).reply,
    ).toContain('\n');
  });

  it('contact: a valid email and an E.164 phone with its country code', () => {
    expect(
      companyContactSchema.safeParse({
        contactEmail: 'ops@alex.example',
        contactPhone: '+201000000002',
      }).success,
    ).toBe(true);
    expect(
      Object.keys(issues(companyContactSchema, { contactEmail: 'nope', contactPhone: '0100' })),
    ).toEqual(['contactEmail', 'contactPhone']);
  });
});
