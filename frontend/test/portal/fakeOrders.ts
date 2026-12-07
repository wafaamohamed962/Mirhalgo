import { http, HttpResponse } from 'msw';
import {
  CLIENT_ORDERS_PAGE_SIZE,
  CLIENT_ORDER_FILTERS,
  isOrderOpen,
  orderReviewSchema,
  REVIEW_RULES,
  type ClientOffer,
  type ClientOrderDetails,
  type ClientOrderSummary,
  type ClientReview,
  type ErrorCode,
  type OfferTotal,
  type OrderRecord,
  type OrderStatus,
} from '@mirhalgo/shared';

/*
 * Test stand-in for the REAL My Orders API (MW_005 spec §7.2): list, details (marks offers
 * seen), accept / reject / ask / cancel / confirm receipt, with the database rules (accept is
 * final and closes the others as "not selected", cancel only while open, confirm only when
 * delivered) and the review (MW_006 §6.1: completed only, once, editable for 14 days). The
 * backend + SQL are tested in backend/ and on PGlite; this checks the UI.
 */

export type FakeOrder = ClientOrderDetails & { offers: Array<ClientOffer & { seen?: boolean }> };

const fail = (status: number, code: ErrorCode) =>
  HttpResponse.json({ ok: false, error: { code, message: code } }, { status });
const ok = (data: unknown, status = 200) => HttpResponse.json({ ok: true, data }, { status });

/** A stored order record → a My Orders order with no offers yet. */
export function fakeOrder(record: OrderRecord, extra: Partial<FakeOrder> = {}): FakeOrder {
  return {
    ...record,
    status: 'awaiting_offers',
    category:
      record.service === 'domestic'
        ? 'domestic_land'
        : record.service === 'china'
          ? 'chinese_sites'
          : 'sea',
    updatedAt: record.submittedAt,
    offers: [],
    timeline: [{ status: 'awaiting_offers', at: record.submittedAt }],
    acceptedOfferId: null,
    deliveredAt: null,
    completedAt: null,
    completionMode: null,
    cancelledAt: null,
    cancelReason: null,
    // MW_006
    agreedTotal: null,
    paymentStatus: 'not_required',
    shipment: null,
    review: null,
    canReview: false,
    ...extra,
  };
}

export function fakeOffer(
  id: string,
  partnerNumber: number,
  total: OfferTotal,
  extra: Partial<ClientOffer> & { seen?: boolean } = {},
): ClientOffer & { seen?: boolean } {
  return {
    id,
    partnerNumber,
    template: 'sea',
    status: 'submitted',
    details: { transitDays: 18, notes: 'Weekly sailing' },
    total,
    submittedAt: '2026-11-30T10:00:00.000Z',
    updatedAt: null,
    rejectionReason: null,
    validUntil: '2099-12-31',
    terms: { included: [], excluded: [] },
    withdrawalReason: null,
    company: null,
    inquiries: [],
    isNew: true,
    ...extra,
  };
}

const summary = (order: FakeOrder): ClientOrderSummary => ({
  reference: order.reference,
  service: order.service,
  category: order.category,
  status: order.status,
  submittedAt: order.submittedAt,
  updatedAt: order.updatedAt,
  offersCount: order.offers.length,
  newOffers: order.offers.filter((o) => !o.seen).length,
});

/** The winner's identity, revealed only after acceptance (spec §1 decision 5). */
export const WINNER = {
  name: 'Nile Shipping Co.',
  email: 'ops@nile.example',
  phone: '+201011112222',
  whatsapp: '+201011112222',
};

export function createOrdersApi(orders: Record<string, FakeOrder>) {
  const now = () => new Date().toISOString();
  const find = (reference: unknown) => orders[String(reference)];
  const move = (order: FakeOrder, status: OrderStatus) => {
    order.status = status;
    order.updatedAt = now();
    order.timeline.push({ status, at: order.updatedAt });
  };
  const result = (order: FakeOrder) => ok({ reference: order.reference, status: order.status });

  return [
    http.get('*/api/orders', ({ request }) => {
      const params = new URL(request.url).searchParams;
      const status = params.get('status') ?? 'all';
      const q = (params.get('q') ?? '').toLowerCase();
      const cursor = Number(params.get('cursor') ?? 0);
      const sorted = Object.values(orders).sort((a, b) =>
        params.get('sort') === 'oldest'
          ? a.submittedAt.localeCompare(b.submittedAt)
          : b.submittedAt.localeCompare(a.submittedAt),
      );
      const searched = sorted.filter((o) => !q || o.reference.toLowerCase().includes(q));
      const filtered = searched.filter((o) => status === 'all' || o.status === status);
      const items = filtered.slice(cursor, cursor + CLIENT_ORDERS_PAGE_SIZE).map(summary);
      const next = cursor + items.length;
      return ok({
        items,
        total: filtered.length,
        nextCursor: next < filtered.length ? next : null,
        counts: Object.fromEntries(
          CLIENT_ORDER_FILTERS.map((f) => [
            f,
            searched.filter((o) => f === 'all' || o.status === f).length,
          ]),
        ),
        withNewOffers: sorted.filter((o) => o.offers.some((offer) => !offer.seen)).length,
      });
    }),

    http.get('*/api/orders/:reference', ({ params }) => {
      const order = find(params.reference);
      if (!order) return fail(404, 'NOT_FOUND');
      const response = structuredClone(order);
      // as the real API: the prompt shows on a completed order that is not rated yet
      response.canReview = order.status === 'completed' && order.review === null;
      response.offers = response.offers.map(({ seen, ...offer }) => ({ ...offer, isNew: !seen }));
      for (const offer of order.offers) offer.seen = true;
      return ok(response);
    }),

    http.post('*/api/orders/:reference/offers/:offerId/accept', ({ params }) => {
      const order = find(params.reference);
      const offer = order?.offers.find((o) => o.id === params.offerId);
      if (!order || !offer) return fail(404, 'NOT_FOUND');
      if (order.acceptedOfferId === offer.id) return result(order);
      if (!isOrderOpen(order.status)) return fail(409, 'ORDER_NOT_OPEN');
      if (offer.status !== 'submitted') return fail(409, 'OFFER_ALREADY_DECIDED');
      for (const other of order.offers)
        if (other.status === 'submitted') other.status = 'not_selected';
      offer.status = 'accepted';
      offer.company = WINNER;
      order.acceptedOfferId = offer.id;
      move(order, 'in_progress');
      return result(order);
    }),

    http.post('*/api/orders/:reference/offers/:offerId/reject', async ({ params, request }) => {
      const order = find(params.reference);
      const offer = order?.offers.find((o) => o.id === params.offerId);
      if (!order || !offer) return fail(404, 'NOT_FOUND');
      if (offer.status !== 'submitted') return fail(409, 'OFFER_ALREADY_DECIDED');
      const { reason } = (await request.json()) as { reason?: string };
      offer.status = 'rejected';
      offer.rejectionReason = reason ?? null;
      return result(order);
    }),

    http.post('*/api/orders/:reference/offers/:offerId/inquiries', async ({ params, request }) => {
      const order = find(params.reference);
      const offer = order?.offers.find((o) => o.id === params.offerId);
      if (!order || !offer) return fail(404, 'NOT_FOUND');
      const { question } = (await request.json()) as { question: string };
      const inquiry = {
        id: `IQ-${100 + offer.inquiries.length}`,
        question,
        askedAt: now(),
        reply: null,
      };
      offer.inquiries.push(inquiry);
      return ok(inquiry, 201);
    }),

    http.post('*/api/orders/:reference/cancel', async ({ params, request }) => {
      const order = find(params.reference);
      if (!order) return fail(404, 'NOT_FOUND');
      if (!isOrderOpen(order.status)) return fail(409, 'ORDER_NOT_CANCELLABLE');
      const { reason } = (await request.json()) as { reason: string };
      for (const offer of order.offers)
        if (offer.status === 'submitted') offer.status = 'order_cancelled';
      order.cancelledAt = now();
      order.cancelReason = reason;
      move(order, 'cancelled');
      return result(order);
    }),

    http.post('*/api/orders/:reference/confirm-receipt', ({ params }) => {
      const order = find(params.reference);
      if (!order) return fail(404, 'NOT_FOUND');
      if (order.status !== 'delivered') return fail(409, 'ORDER_NOT_DELIVERED');
      order.completedAt = now();
      order.completionMode = 'manual';
      move(order, 'completed');
      return result(order);
    }),

    // MW_006 §6.1 (submit_review / update_review): the same rules and error codes
    http.post('*/api/orders/:reference/review', async ({ params, request }) => {
      const order = find(params.reference);
      if (!order) return fail(404, 'NOT_FOUND');
      const input = orderReviewSchema.safeParse(await request.json());
      if (!input.success) return fail(400, 'VALIDATION_ERROR');
      if (order.status !== 'completed') return fail(409, 'REVIEW_NOT_ALLOWED');
      if (order.review) return fail(409, 'REVIEW_ALREADY_EXISTS');
      const createdAt = now();
      order.review = {
        ...ratings(input.data),
        createdAt,
        editedAt: null,
        editableUntil: new Date(
          Date.parse(createdAt) + REVIEW_RULES.editDays * 86_400_000,
        ).toISOString(),
        reply: null,
      };
      return ok(order.review, 201);
    }),

    http.patch('*/api/orders/:reference/review', async ({ params, request }) => {
      const order = find(params.reference);
      if (!order?.review) return fail(404, 'NOT_FOUND');
      const input = orderReviewSchema.safeParse(await request.json());
      if (!input.success) return fail(400, 'VALIDATION_ERROR');
      if (Date.parse(order.review.editableUntil) <= Date.now()) {
        return fail(409, 'REVIEW_EDIT_CLOSED');
      }
      order.review = { ...order.review, ...ratings(input.data), editedAt: now() };
      return ok(order.review);
    }),
  ];
}

const ratings = (input: ReturnType<typeof orderReviewSchema.parse>) => ({
  overall: input.overall,
  communication: input.communication ?? null,
  punctuality: input.punctuality ?? null,
  value: input.value ?? null,
  comment: input.comment ?? null,
});

/** A client review created `daysAgo` days ago (the 14-day edit window runs from creation). */
export function fakeClientReview(daysAgo: number, extra: Partial<ClientReview> = {}): ClientReview {
  const created = Date.now() - daysAgo * 86_400_000;
  return {
    overall: 4,
    communication: null,
    punctuality: null,
    value: null,
    comment: 'Good service.',
    createdAt: new Date(created).toISOString(),
    editedAt: null,
    editableUntil: new Date(created + REVIEW_RULES.editDays * 86_400_000).toISOString(),
    reply: null,
    ...extra,
  };
}

// ── demo data (unit tests and E2E) ───────────────────────────────────────────────────────

const STATUSES: OrderStatus[] = [
  'awaiting_offers',
  'completed',
  'cancelled',
  'delivered',
  'in_progress',
  'awaiting_offers',
  'awaiting_offers',
  'completed',
  'in_progress',
  'delivered',
  'offers_received',
  'offers_received',
];

/**
 * MG1001 … MG1012 (newest last) in every status; MG1011 and MG1012 have two offers each,
 * MG1012's both unseen and one of MG1011's (the My Orders badge reads 2). Unit tests + E2E.
 */
export function seedDemoOrders(orderRecords: Record<string, FakeOrder>) {
  STATUSES.forEach((status, i) => {
    const reference = `MG${1001 + i}`;
    const order: FakeOrder = fakeOrder(
      {
        reference,
        service: 'international',
        status,
        submittedAt: new Date(Date.UTC(2026, 10, 1 + i, 9)).toISOString(),
        order: {},
        derived: { items: [], totalContainers: null, totalTrucks: null, totalCbm: null },
        attachments: [],
      },
      { status },
    );
    if (status === 'offers_received') {
      order.offers = [
        fakeOffer(`OF-${i}01`, 1, { egpMinor: 5_200_000 }, { seen: reference !== 'MG1012' }),
        fakeOffer(
          `OF-${i}02`,
          2,
          { foreign: { amountMinor: 100_000, currency: 'USD' }, egpMinor: 900_000 },
          {
            seen: reference !== 'MG1012',
          },
        ),
      ];
    }
    orderRecords[reference] = order;
  });
  // MG1011: one unseen offer too, so two orders count for the badge
  orderRecords.MG1011!.offers[0]!.seen = false;
}
