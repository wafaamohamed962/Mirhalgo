import { describe, expect, it } from 'vitest';
import {
  ROLE_PERMISSIONS,
  acceptInvitationSchema,
  can,
  companyProfileSchema,
  formatMoney,
  inviteMemberSchema,
  markNotificationsReadSchema,
  memberPreferencesSchema,
  minorToDecimalString,
  minorToInput,
  notificationPreferencesSchema,
  orderReviewSchema,
  parseMoneyInput,
  reportQuerySchema,
  reviewReplySchema,
  shipmentUpdateSchema,
  sumByCurrency,
  supportTicketSchema,
  updateMemberSchema,
  withdrawOfferSchema,
} from '../src/index.js';

/* MW_006 shared contract: money, permissions and the new inputs. */

describe('money (§12.1): integer minor units + ISO codes', () => {
  it('parses typed text without float rounding', () => {
    expect(parseMoneyInput('1,234.56', 'USD')).toBe(123_456);
    expect(parseMoneyInput('١٬٢٣٤٫٥', 'EGP')).toBe(123_450);
    expect(parseMoneyInput(' 19.99 ', 'AED')).toBe(1999);
    expect(parseMoneyInput(19.99, 'SAR')).toBe(1999);
    expect(parseMoneyInput(0.1 + 0.2, 'EUR')).toBe(30);
    for (const bad of ['', '0', '-1', '1.234', '1e5', 'abc', null, undefined, Number.NaN]) {
      expect(parseMoneyInput(bad, 'EGP')).toBeNull();
    }
  });

  it('round-trips through the form input text', () => {
    for (const minor of [1, 10, 100, 12_345, 100_050]) {
      expect(parseMoneyInput(minorToInput(minor, 'EGP'), 'EGP')).toBe(minor);
    }
    expect(minorToInput(100_050, 'USD')).toBe('1000.5');
    expect(minorToDecimalString(100_050, 'USD')).toBe('1000.50');
  });

  it('formats with Western digits in the code style, decimals only when there are any', () => {
    expect(formatMoney({ amountMinor: 125_000, currency: 'USD' }, 'ar', { style: 'code' })).toBe(
      '1,250 USD',
    );
    expect(
      formatMoney({ amountMinor: 125_050, currency: 'EGP' }, 'en', {
        style: 'code',
        currencyLabel: 'EGP',
      }),
    ).toBe('1,250.50 EGP');
  });

  it('never adds different currencies together', () => {
    expect(
      sumByCurrency([
        { amountMinor: 100, currency: 'USD' },
        { amountMinor: 250, currency: 'EGP' },
        { amountMinor: 50, currency: 'USD' },
      ]),
    ).toEqual([
      { amountMinor: 250, currency: 'EGP' },
      { amountMinor: 150, currency: 'USD' },
    ]);
  });
});

describe('team permissions (§3.1)', () => {
  it('matches the spec table', () => {
    expect(ROLE_PERMISSIONS.agent).toEqual(['work']);
    for (const p of ['competitors', 'reports', 'reviews.reply', 'profile', 'privacy'] as const) {
      expect(can('manager', p)).toBe(true);
      expect(can('agent', p)).toBe(false);
    }
    for (const p of ['team', 'billing', 'deactivate', 'reports.team'] as const) {
      expect(can('owner', p)).toBe(true);
      expect(can('manager', p)).toBe(false);
    }
  });

  it('invites only managers and agents; an update needs a role or a status', () => {
    const invite = { email: 'A@B.example', firstName: 'Sara', lastName: 'Adel', role: 'agent' };
    expect(inviteMemberSchema.parse(invite).email).toBe('a@b.example');
    expect(inviteMemberSchema.safeParse({ ...invite, role: 'owner' }).success).toBe(false);
    expect(updateMemberSchema.safeParse({}).success).toBe(false);
    expect(updateMemberSchema.safeParse({ status: 'deactivated' }).success).toBe(true);
  });

  it('the invitee sets a strong password (same policy) twice', () => {
    const base = {
      phone: '+201011112222',
      gender: 'female',
      password: 'Str0ng!Pass',
      confirmPassword: 'Str0ng!Pass',
    };
    expect(acceptInvitationSchema.safeParse(base).success).toBe(true);
    expect(acceptInvitationSchema.safeParse({ ...base, confirmPassword: 'x' }).success).toBe(false);
    expect(
      acceptInvitationSchema.safeParse({ ...base, password: 'weak', confirmPassword: 'weak' })
        .success,
    ).toBe(false);
  });
});

describe('reviews (§6)', () => {
  it('overall 1–5 required, sub-ratings optional, comment ≤ 500', () => {
    expect(orderReviewSchema.parse({ overall: '4', communication: '', comment: ' Good ' })).toEqual(
      {
        overall: 4,
        comment: 'Good',
      },
    );
    expect(orderReviewSchema.safeParse({ overall: 6 }).success).toBe(false);
    expect(orderReviewSchema.safeParse({ overall: 3, comment: 'x'.repeat(501) }).success).toBe(
      false,
    );
    expect(reviewReplySchema.safeParse({ text: 'x'.repeat(501) }).success).toBe(false);
  });
});

describe('settings, shipments, support, reports, notifications inputs', () => {
  it('profile links are http(s) only', () => {
    const base = {
      displayName: 'Golden Carrier',
      representativeName: 'Omar Adel',
      representativeTitle: 'Manager',
      region: 'EG-C',
      city: 'Cairo',
      street: '12 Tahrir Street',
    };
    expect(companyProfileSchema.parse({ ...base, website: 'golden.example' }).website).toBe(
      'https://golden.example',
    );
    expect(
      companyProfileSchema.safeParse({ ...base, website: 'javascript:alert(1)' }).success,
    ).toBe(false);
    expect(
      companyProfileSchema.safeParse({ ...base, socialLinks: { x: 'ftp://x.example' } }).success,
    ).toBe(false);
  });

  it('preferences: validity 1–60 days, an ISO currency', () => {
    expect(
      memberPreferencesSchema.safeParse({
        language: 'ar',
        defaultCurrency: 'SAR',
        defaultValidityDays: 60,
      }).success,
    ).toBe(true);
    expect(
      memberPreferencesSchema.safeParse({
        language: 'ar',
        defaultCurrency: 'SAR',
        defaultValidityDays: 61,
      }).success,
    ).toBe(false);
  });

  it('shipment update: a milestone code; multipart flags arrive as text', () => {
    expect(
      shipmentUpdateSchema.parse({ milestone: 'departed_origin', visibleToClient: 'false' }),
    ).toEqual({
      milestone: 'departed_origin',
      visibleToClient: false,
    });
    expect(shipmentUpdateSchema.safeParse({ milestone: 'DROP TABLE' }).success).toBe(false);
  });

  it('support ticket: category, subject, optional order, message', () => {
    expect(
      supportTicketSchema.parse({
        category: 'legal_change',
        subject: 'Update tax number',
        orderReference: 'mg1001',
        message: 'Our tax number has changed.',
      }).orderReference,
    ).toBe('MG1001');
    expect(supportTicketSchema.safeParse({ category: 'x', subject: '', message: '' }).success).toBe(
      false,
    );
  });

  it('reports: a custom range needs from ≤ to', () => {
    expect(reportQuerySchema.parse({}).range).toBe('month');
    expect(
      reportQuerySchema.safeParse({ range: 'custom', from: '2026-05-01', to: '2026-04-01' })
        .success,
    ).toBe(false);
    expect(
      reportQuerySchema.safeParse({ range: 'custom', from: '2026-01-01', to: '2026-06-30' })
        .success,
    ).toBe(true);
  });

  it('notifications: mark some ids or all; security events cannot be switched off', () => {
    expect(markNotificationsReadSchema.safeParse({ all: true }).success).toBe(true);
    expect(markNotificationsReadSchema.safeParse({ ids: ['12'] }).success).toBe(true);
    expect(markNotificationsReadSchema.safeParse({ ids: ['x'] }).success).toBe(false);
    expect(
      notificationPreferencesSchema.safeParse({
        events: { new_login: { inApp: false, email: false } },
        dailySummary: false,
      }).success,
    ).toBe(false);
  });

  it('withdraw: optional reason ≤ 300', () => {
    expect(withdrawOfferSchema.parse({})).toEqual({});
    expect(withdrawOfferSchema.safeParse({ reason: 'x'.repeat(301) }).success).toBe(false);
  });
});
