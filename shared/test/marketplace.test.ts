import { describe, expect, it } from 'vitest';
import {
  KPI_OFFER_FILTER,
  askQuestionSchema,
  canCancelOrder,
  cancelOrderSchema,
  clientOrderListQuerySchema,
  companyOffersQuerySchema,
  dashboardQuerySchema,
  isOrderOpen,
  rejectOfferSchema,
} from '../src/index.js';

/* MW_005: lifecycle helpers and the client action / list query schemas. */

describe('order lifecycle helpers', () => {
  it('only awaiting_offers and offers_received are open (and cancellable)', () => {
    expect(isOrderOpen('awaiting_offers')).toBe(true);
    expect(isOrderOpen('offers_received')).toBe(true);
    for (const status of [
      'under_review',
      'in_progress',
      'delivered',
      'completed',
      'cancelled',
    ] as const) {
      expect(isOrderOpen(status)).toBe(false);
      expect(canCancelOrder(status)).toBe(false);
    }
  });

  it('every KPI card opens a matching Our offers filter (spec §4.1)', () => {
    expect(KPI_OFFER_FILTER).toEqual({
      offersSubmitted: 'all',
      offersAccepted: 'accepted',
      offersRejected: 'rejected',
      completedOrders: 'completed',
    });
  });
});

describe('client action schemas', () => {
  it('reject: the reason is optional, at most 300 characters', () => {
    expect(rejectOfferSchema.parse({})).toEqual({ reason: undefined });
    expect(rejectOfferSchema.parse({ reason: '  ' })).toEqual({ reason: undefined });
    expect(rejectOfferSchema.parse({ reason: 'Too expensive' }).reason).toBe('Too expensive');
    expect(rejectOfferSchema.safeParse({ reason: 'x'.repeat(301) }).success).toBe(false);
  });

  it('cancel: a reason is required (3–300)', () => {
    expect(cancelOrderSchema.safeParse({}).success).toBe(false);
    expect(cancelOrderSchema.safeParse({ reason: 'ab' }).success).toBe(false);
    expect(cancelOrderSchema.safeParse({ reason: 'x'.repeat(301) }).success).toBe(false);
    expect(cancelOrderSchema.parse({ reason: ' Plans changed ' }).reason).toBe('Plans changed');
  });

  it('plain text only: control characters are refused', () => {
    expect(askQuestionSchema.safeParse({ question: 'Is insurance\u0000 included?' }).success).toBe(
      false,
    );
    expect(
      askQuestionSchema.safeParse({ question: 'Is insurance included?\nThanks' }).success,
    ).toBe(true);
  });
});

describe('list queries (query strings)', () => {
  it('defaults and coercion', () => {
    expect(clientOrderListQuerySchema.parse({})).toEqual({
      status: 'all',
      sort: 'newest',
      q: undefined,
      cursor: 0,
    });
    expect(
      clientOrderListQuerySchema.parse({ status: 'delivered', cursor: '10', q: ' MG10 ' }),
    ).toEqual({
      status: 'delivered',
      sort: 'newest',
      q: 'MG10',
      cursor: 10,
    });
    expect(dashboardQuerySchema.parse({}).range).toBe('all');
  });

  it('unknown values are refused', () => {
    expect(clientOrderListQuerySchema.safeParse({ status: 'rejected' }).success).toBe(false);
    expect(dashboardQuerySchema.safeParse({ range: 'year' }).success).toBe(false);
    expect(companyOffersQuerySchema.safeParse({ status: 'under_review' }).success).toBe(false);
    expect(clientOrderListQuerySchema.safeParse({ cursor: '-1' }).success).toBe(false);
  });
});
