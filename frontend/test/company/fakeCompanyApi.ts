import { http, HttpResponse, type JsonBodyType } from 'msw';
import type { z } from 'zod';
import {
  COMPANY_OFFER_FILTERS,
  DASHBOARD_RANGES,
  OVERVIEW_LIMITS,
  TEMPLATE_OF,
  categoryOf,
  inquiryReplySchema,
  isOrderOpen,
  offerInputSchema,
  splitClientData,
  type ActivityEntry,
  type ApiError,
  type CompanyAccount,
  type CompanyDashboard,
  type CompanyEventType,
  type CompanyInquiry,
  type CompanyOffer,
  type CompanyOfferFilter,
  type CompanyRequest,
  type CompanyRequestDetails,
  type DashboardRange,
  type ErrorCode,
  type OfferDetails,
  type OfferStatus,
  type OfferSubmissionStatus,
  type OfferTemplate,
  type OfferTotal,
  type Order,
  type OrderStatus,
} from '@mirhalgo/shared';
import { COMPANIES, SELF_ID, buildFixtures } from '../../src/mocks/company/fixtures';

/*
 * A test-only stand-in for the REAL company API (MW_005, backend/src/services/companyPortal.ts
 * + the SQL functions). Built from the MW_004 fixtures (fictional orders, offers, inquiries),
 * re-read with the MW_005 lifecycle, and following the backend rules:
 * - only matched orders; the request list shows open ones, details any status;
 * - submit only on an open matched order with the order's template; edit only `submitted` on
 *   an open order; both refused while suspended (403 OFFER_SUBMISSION_SUSPENDED);
 * - opening details marks the request as viewed (isNew → false);
 * - the client contact only for the company whose offer was accepted;
 * - mark delivered only on our accepted offer of an in-progress order;
 * - one final reply per inquiry;
 * - KPIs per period (offers by submission date, completions by completion date).
 * The helpers act as the client / the administration (accept, reject, cancel, ask, suspend).
 */

export type FakeOrder = {
  id: string;
  order: Order;
  createdAt: string;
  status: OrderStatus;
  matched: boolean;
  firstViewedAt: string | null;
  completedAt: string | null;
  attachments: Array<{ name: string; slot: string }>;
};

export type FakeOffer = {
  id: string;
  orderId: string;
  companyId: string;
  template: OfferTemplate;
  details: OfferDetails;
  total: OfferTotal;
  status: OfferStatus;
  createdAt: string;
  editedAt: string | null;
  decidedAt: string | null;
  rejectionReason: string | null;
};

export type FakeInquiry = {
  id: string;
  orderId: string;
  offerId: string;
  question: string;
  createdAt: string;
  reply: { text: string; sentAt: string } | null;
};

const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();

const ok = (data: JsonBodyType, status = 200) => HttpResponse.json({ ok: true, data }, { status });
const fail = (status: number, code: ErrorCode) =>
  HttpResponse.json<ApiError>({ ok: false, error: { code, message: code } }, { status });

function claims(request: Request): { sub: string; email: string; role: unknown } | null {
  const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  const payload = token?.split('.')[1];
  if (!payload) return null;
  try {
    const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as {
      sub?: string;
      email?: string;
      app_metadata?: { role?: unknown };
    };
    return json.sub
      ? { sub: json.sub, email: json.email ?? '', role: json.app_metadata?.role }
      : null;
  } catch {
    return null;
  }
}

/** The fixture data re-read with the MW_005 lifecycle. */
function buildState(now: number) {
  const data = buildFixtures(now);
  const offers: FakeOffer[] = data.offers.map((o) => ({
    id: o.id,
    orderId: o.orderId,
    companyId: o.companyId,
    template: o.template,
    details: o.details,
    total: o.total,
    status: o.status,
    createdAt: o.createdAt,
    editedAt: o.updatedAt === o.createdAt ? null : o.updatedAt,
    decidedAt: o.status === 'submitted' ? null : iso(Date.parse(o.createdAt) + 24 * HOUR),
    rejectionReason: o.rejectionReason,
  }));
  const orders: FakeOrder[] = data.orders.map((o) => {
    const hasOffers = offers.some((f) => f.orderId === o.id);
    const status: OrderStatus =
      o.status === 'open'
        ? hasOffers
          ? 'offers_received'
          : 'awaiting_offers'
        : o.status === 'awarded'
          ? 'in_progress'
          : o.status;
    return {
      id: o.id,
      order: o.order,
      createdAt: o.createdAt,
      status,
      matched: o.assignedTo.includes(SELF_ID),
      firstViewedAt: null,
      completedAt: status === 'completed' ? iso(Date.parse(o.createdAt) + 48 * HOUR) : null,
      attachments: o.attachments,
    };
  });
  // an offer still "submitted" on a closed order was closed with it (spec §2)
  for (const offer of offers) {
    const order = orders.find((o) => o.id === offer.orderId)!;
    if (offer.status !== 'submitted' || isOrderOpen(order.status)) continue;
    offer.status = order.status === 'cancelled' ? 'order_cancelled' : 'not_selected';
    offer.decidedAt = iso(Date.parse(offer.createdAt) + 24 * HOUR);
  }
  const inquiries: FakeInquiry[] = data.inquiries.map((i) => ({
    id: i.id,
    orderId: i.orderId,
    offerId: offers.find((o) => o.orderId === i.orderId && o.companyId === SELF_ID)!.id,
    question: i.question,
    createdAt: i.createdAt,
    reply: i.reply,
  }));

  const events: Array<Omit<ActivityEntry, 'id'>> = [];
  for (const order of orders.filter((o) => o.matched))
    events.push({
      type: 'request_matched',
      at: iso(Date.parse(order.createdAt) + HOUR),
      orderId: order.id,
    });
  for (const offer of offers.filter((o) => o.companyId === SELF_ID)) {
    events.push({
      type: 'offer_submitted',
      at: offer.createdAt,
      orderId: offer.orderId,
      offerId: offer.id,
    });
    const decided: Partial<Record<OfferStatus, CompanyEventType>> = {
      accepted: 'offer_accepted',
      rejected: 'offer_rejected',
      not_selected: 'offer_not_selected',
      order_cancelled: 'order_cancelled',
    };
    const type = decided[offer.status];
    if (type && offer.decidedAt)
      events.push({ type, at: offer.decidedAt, orderId: offer.orderId, offerId: offer.id });
  }
  for (const inquiry of inquiries) {
    events.push({
      type: 'inquiry_received',
      at: inquiry.createdAt,
      orderId: inquiry.orderId,
      inquiryId: inquiry.id,
    });
    if (inquiry.reply)
      events.push({
        type: 'inquiry_replied',
        at: inquiry.reply.sentAt,
        orderId: inquiry.orderId,
        inquiryId: inquiry.id,
      });
  }
  const activity: ActivityEntry[] = events
    .filter((e) => Date.parse(e.at) <= now)
    .sort((a, b) => b.at.localeCompare(a.at))
    .map((e, i) => ({ ...e, id: String(events.length - i) }));

  return {
    offerSubmission: 'allowed' as OfferSubmissionStatus,
    orders,
    offers,
    inquiries,
    activity,
    seq: { offer: data.offerSeq, inquiry: data.inquirySeq, event: events.length },
  };
}

export type FakeState = ReturnType<typeof buildState>;

export function createFakeCompanyApi(now = Date.now()) {
  const state = buildState(now);
  const api = (path: string) => `*/api/company${path}`;

  // ── views ──────────────────────────────────────────────────────────────────────────────

  const ours = (orderId?: string) =>
    state.offers.filter((o) => o.companyId === SELF_ID && (!orderId || o.orderId === orderId));
  const orderOf = (id: string) => state.orders.find((o) => o.id === id);
  const newest = <T extends { createdAt: string }>(list: T[]) =>
    [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const log = (entry: Omit<ActivityEntry, 'id' | 'at'>) => {
    state.seq.event += 1;
    state.activity.unshift({ ...entry, id: String(state.seq.event), at: new Date().toISOString() });
  };

  const requestView = (order: FakeOrder): CompanyRequest => ({
    id: order.id,
    category: categoryOf(order.order),
    service: order.order.service,
    createdAt: order.createdAt,
    status: order.status,
    offersCount: state.offers.filter((o) => o.orderId === order.id).length,
    ourOffersCount: ours(order.id).length,
    isNew: order.firstViewedAt === null,
  });

  const offerView = (offer: FakeOffer): CompanyOffer => {
    const order = orderOf(offer.orderId)!;
    return {
      id: offer.id,
      orderId: offer.orderId,
      category: categoryOf(order.order),
      template: offer.template,
      status: offer.status,
      orderStatus: order.status,
      details: offer.details,
      total: offer.total,
      createdAt: offer.createdAt,
      updatedAt: offer.editedAt ?? offer.createdAt,
      decidedAt: offer.decidedAt,
      rejectionReason: offer.rejectionReason,
    };
  };

  const inquiryView = (inquiry: FakeInquiry): CompanyInquiry => ({
    id: inquiry.id,
    orderId: inquiry.orderId,
    offerId: inquiry.offerId,
    category: categoryOf(orderOf(inquiry.orderId)!.order),
    status: inquiry.reply ? 'replied' : 'awaiting_reply',
    question: inquiry.question,
    createdAt: inquiry.createdAt,
    reply: inquiry.reply,
    ours: newest(ours(inquiry.orderId)).map((o) => ({
      id: o.id,
      status: o.status,
      total: o.total,
    })),
  });

  const account = (accountId: string, email: string): CompanyAccount => ({
    id: accountId,
    legalName: COMPANIES[0].legalName,
    alias: null,
    email,
    contactEmail: email,
    contactPhone: '+201000000001',
    activities: ['international'],
    internationalScope: 'both',
    accountStatus: 'approved',
    offerSubmission: state.offerSubmission,
    hideOffers: false,
  });

  const openRequests = () =>
    newest(state.orders.filter((o) => o.matched && isOrderOpen(o.status))).map(requestView);

  function since(range: DashboardRange) {
    if (range === '30d') return Date.now() - 30 * 24 * HOUR;
    if (range === 'month') {
      const d = new Date();
      return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
    }
    return -Infinity;
  }

  function dashboard(range: DashboardRange): CompanyDashboard {
    const from = since(range);
    const mine = ours();
    const inPeriod = mine.filter((o) => Date.parse(o.createdAt) >= from);
    const requests = openRequests();
    const awaitingOffer = requests.filter((r) => r.ourOffersCount === 0);
    const awaiting = newest(state.inquiries.filter((i) => !i.reply));
    return {
      range,
      kpis: {
        offersSubmitted: inPeriod.length,
        offersAccepted: inPeriod.filter((o) => o.status === 'accepted').length,
        offersRejected: inPeriod.filter((o) => o.status === 'rejected').length,
        completedOrders: mine.filter((o) => {
          const order = orderOf(o.orderId)!;
          return (
            o.status === 'accepted' &&
            order.status === 'completed' &&
            Date.parse(order.completedAt!) >= from
          );
        }).length,
      },
      counts: {
        requestsWithoutOffer: awaitingOffer.length,
        offersUnderReview: mine.filter((o) => o.status === 'submitted').length,
        inquiriesAwaiting: awaiting.length,
      },
      offerSubmission: state.offerSubmission,
      awaitingOffer: awaitingOffer.slice(0, OVERVIEW_LIMITS.awaitingOffer),
      latestOffers: newest(mine).slice(0, OVERVIEW_LIMITS.latestOffers).map(offerView),
      awaitingInquiries: awaiting.slice(0, OVERVIEW_LIMITS.inquiries).map(inquiryView),
      activity: state.activity.slice(0, OVERVIEW_LIMITS.activity),
    };
  }

  // ── routing ────────────────────────────────────────────────────────────────────────────

  type Ctx = { accountId: string; email: string };
  const route =
    (
      handler: (
        ctx: Ctx,
        request: Request,
        params: Record<string, string>,
      ) => Promise<Response> | Response,
    ) =>
    ({
      request,
      params,
    }: {
      request: Request;
      params: Record<string, string | readonly string[] | undefined>;
    }) => {
      const who = claims(request);
      if (!who) return fail(401, 'UNAUTHORIZED');
      if (who.role !== 'company') return fail(403, 'FORBIDDEN');
      return handler(
        { accountId: who.sub, email: who.email },
        request,
        params as Record<string, string>,
      );
    };

  async function parse<S extends z.ZodTypeAny>(request: Request, schema: S) {
    const body: unknown = await request.json().catch(() => undefined);
    const result = schema.safeParse(body);
    return result.success ? (result.data as z.output<S>) : null;
  }

  const handlers = [
    http.get(
      api('/me'),
      route(({ accountId, email }) => ok(account(accountId, email))),
    ),

    http.get(
      api('/dashboard'),
      route((_ctx, request) => {
        const range = (new URL(request.url).searchParams.get('range') ?? 'all') as DashboardRange;
        if (!DASHBOARD_RANGES.includes(range)) return fail(400, 'VALIDATION_ERROR');
        return ok(dashboard(range));
      }),
    ),

    http.get(
      api('/requests'),
      route(() => ok(openRequests())),
    ),

    http.get(
      api('/requests/:id'),
      route((_ctx, _request, { id }) => {
        const order = orderOf(id!);
        if (!order?.matched) return fail(404, 'NOT_FOUND');
        const view = requestView(order);
        order.firstViewedAt ??= new Date().toISOString();
        const { order: companyOrder, client } = splitClientData(order.order);
        const winner = ours(order.id).some((o) => o.status === 'accepted');
        const details: CompanyRequestDetails = {
          ...view,
          order: companyOrder,
          client: winner ? client : null,
          attachments: order.attachments,
        };
        return ok(details);
      }),
    ),

    http.post(
      api('/requests/:id/offers'),
      route(async (_ctx, request, { id }) => {
        const order = orderOf(id!);
        if (!order?.matched) return fail(404, 'NOT_FOUND');
        if (state.offerSubmission === 'suspended') return fail(403, 'OFFER_SUBMISSION_SUSPENDED');
        if (!isOrderOpen(order.status)) return fail(409, 'ORDER_NOT_OPEN');
        const input = await parse(request, offerInputSchema);
        if (!input || input.template !== TEMPLATE_OF[categoryOf(order.order)])
          return fail(400, 'VALIDATION_ERROR');
        const offer: FakeOffer = {
          id: `OF-${++state.seq.offer}`,
          orderId: order.id,
          companyId: SELF_ID,
          template: input.template,
          details: input.details,
          total: input.total,
          status: 'submitted',
          createdAt: new Date().toISOString(),
          editedAt: null,
          decidedAt: null,
          rejectionReason: null,
        };
        state.offers.push(offer);
        order.firstViewedAt ??= offer.createdAt;
        if (order.status === 'awaiting_offers') order.status = 'offers_received';
        log({ type: 'offer_submitted', orderId: order.id, offerId: offer.id });
        return ok(offerView(offer), 201);
      }),
    ),

    http.get(
      api('/offers'),
      route((_ctx, request) => {
        const status = (new URL(request.url).searchParams.get('status') ??
          'all') as CompanyOfferFilter;
        if (!COMPANY_OFFER_FILTERS.includes(status)) return fail(400, 'VALIDATION_ERROR');
        return ok(newest(ours()).map(offerView));
      }),
    ),

    http.patch(
      api('/offers/:id'),
      route(async (_ctx, request, { id }) => {
        const offer = ours().find((o) => o.id === id);
        if (!offer) return fail(404, 'NOT_FOUND');
        if (state.offerSubmission === 'suspended') return fail(403, 'OFFER_SUBMISSION_SUSPENDED');
        if (!isOrderOpen(orderOf(offer.orderId)!.status)) return fail(409, 'ORDER_NOT_OPEN');
        if (offer.status !== 'submitted') return fail(409, 'OFFER_NOT_EDITABLE');
        const input = await parse(request, offerInputSchema);
        if (!input || input.template !== offer.template) return fail(400, 'VALIDATION_ERROR');
        Object.assign(offer, {
          details: input.details,
          total: input.total,
          editedAt: new Date().toISOString(),
        });
        log({ type: 'offer_updated', orderId: offer.orderId, offerId: offer.id });
        return ok(offerView(offer));
      }),
    ),

    http.post(
      api('/offers/:id/delivered'),
      route((_ctx, _request, { id }) => {
        const offer = ours().find((o) => o.id === id);
        if (!offer) return fail(404, 'NOT_FOUND');
        const order = orderOf(offer.orderId)!;
        if (
          offer.status === 'accepted' &&
          (order.status === 'delivered' || order.status === 'completed')
        )
          return ok(offerView(offer));
        if (offer.status !== 'accepted' || order.status !== 'in_progress')
          return fail(409, 'ORDER_NOT_IN_PROGRESS');
        order.status = 'delivered';
        log({ type: 'order_delivered', orderId: order.id, offerId: offer.id });
        return ok(offerView(offer));
      }),
    ),

    http.get(
      api('/inquiries'),
      route(() => ok(newest(state.inquiries).map(inquiryView))),
    ),

    http.post(
      api('/inquiries/:id/reply'),
      route(async (_ctx, request, { id }) => {
        const inquiry = state.inquiries.find((i) => i.id === id);
        if (!inquiry) return fail(404, 'NOT_FOUND');
        if (inquiry.reply) return fail(409, 'INQUIRY_ALREADY_REPLIED');
        const input = await parse(request, inquiryReplySchema);
        if (!input) return fail(400, 'VALIDATION_ERROR');
        inquiry.reply = { text: input.reply, sentAt: new Date().toISOString() };
        log({ type: 'inquiry_replied', orderId: inquiry.orderId, inquiryId: inquiry.id });
        return ok(inquiryView(inquiry));
      }),
    ),
  ];

  // ── the client / the administration ───────────────────────────────────────────────────

  const decide = (offer: FakeOffer, status: OfferStatus, reason: string | null = null) => {
    offer.status = status;
    offer.decidedAt = new Date().toISOString();
    offer.rejectionReason = reason;
  };

  const helpers = {
    /** approve-company --suspend / --allow */
    setOfferSubmission(status: OfferSubmissionStatus) {
      state.offerSubmission = status;
    },
    /** The client accepts an offer: the others become not selected (spec §1 decision 3). */
    acceptOffer(offerId: string) {
      const offer = state.offers.find((o) => o.id === offerId)!;
      decide(offer, 'accepted');
      for (const other of state.offers.filter(
        (o) => o.orderId === offer.orderId && o.id !== offerId && o.status === 'submitted',
      )) {
        decide(other, 'not_selected');
        if (other.companyId === SELF_ID)
          log({ type: 'offer_not_selected', orderId: other.orderId, offerId: other.id });
      }
      orderOf(offer.orderId)!.status = 'in_progress';
      if (offer.companyId === SELF_ID)
        log({ type: 'offer_accepted', orderId: offer.orderId, offerId });
    },
    rejectOffer(offerId: string, reason: string | null = null) {
      const offer = state.offers.find((o) => o.id === offerId)!;
      decide(offer, 'rejected', reason);
      if (offer.companyId === SELF_ID)
        log({ type: 'offer_rejected', orderId: offer.orderId, offerId });
    },
    /** The client confirms receipt of a delivered order. */
    completeOrder(orderId: string) {
      const order = orderOf(orderId)!;
      order.status = 'completed';
      order.completedAt = new Date().toISOString();
      log({ type: 'order_completed', orderId });
    },
    /** A client question on one of our offers. */
    addInquiry(offerId: string, question: string) {
      const offer = state.offers.find((o) => o.id === offerId)!;
      const inquiry: FakeInquiry = {
        id: `IQ-${++state.seq.inquiry}`,
        orderId: offer.orderId,
        offerId,
        question,
        createdAt: new Date().toISOString(),
        reply: null,
      };
      state.inquiries.push(inquiry);
      log({ type: 'inquiry_received', orderId: offer.orderId, inquiryId: inquiry.id });
      return inquiry;
    },
  };

  return { state, handlers, helpers };
}

export type FakeCompanyApi = ReturnType<typeof createFakeCompanyApi>;
