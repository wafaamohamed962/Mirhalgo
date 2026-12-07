import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cairoDatePlus } from '@mirhalgo/shared';
import { RpcFailure, createFakeDb } from './fakeDb.js';
import {
  CLIENT_SECRETS,
  OUTSIDER,
  RIVAL,
  WINNER,
  seedCompany,
  seedOffer,
  seedOrder,
} from './marketplaceFixtures.js';

/* /api/company/* (MW_005 A3): scoping, privacy, validation, error mapping, rate limits. */

const fake = createFakeDb();
vi.mock('../src/lib/supabase.js', () => ({ db: fake.db }));
vi.spyOn(console, 'log').mockImplementation(() => {});

const { createApp } = await import('../src/app.js');
const app = createApp();

const ORDER_ID = '99999999-0000-4000-8000-000000000001';
const as = (token: string) => ({ Authorization: `Bearer ${token}` });
/** MW_006 §2.2: every offer has a validity date. */
const VALID = cairoDatePlus(7);

/** company_requests(): the SQL function, over the fake tables. */
function companyRequests({ p_company, p_reference }: Record<string, unknown>) {
  const matches = (fake.tables.order_company_matches ?? []).filter(
    (m) => m.company_id === p_company,
  );
  return matches.flatMap((m) => {
    const o = fake.tables.orders!.find((row) => row.id === m.order_id)!;
    const open = o.status === 'awaiting_offers' || o.status === 'offers_received';
    if (p_reference ? o.reference !== p_reference : !open) return [];
    const offers = (fake.tables.offers ?? []).filter((f) => f.order_id === o.id);
    const accepted = offers.find((f) => f.id === o.accepted_offer_id);
    return [
      {
        order_id: o.id,
        reference: o.reference,
        service: 'international',
        category: o.category,
        status: o.status,
        submitted_at: o.submitted_at,
        offers_count: offers.length,
        our_offers_count: offers.filter((f) => f.company_id === p_company).length,
        first_viewed_at: m.first_viewed_at ?? null,
        accepted_offer_company: accepted?.company_id ?? null,
        hidden: false,
      },
    ];
  });
}

beforeEach(() => {
  fake.reset();
  for (const c of [WINNER, RIVAL, OUTSIDER]) {
    fake.user(c.id, c);
    seedCompany(fake, c, c !== OUTSIDER);
  }
  fake.user('customer-token', {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'c@x.com',
    role: 'customer',
  });
  seedOrder(fake, { id: ORDER_ID, reference: 'MG1001' });
  fake.tables.order_company_matches = [
    { order_id: ORDER_ID, company_id: WINNER.id, first_viewed_at: null },
    { order_id: ORDER_ID, company_id: RIVAL.id, first_viewed_at: null },
  ];
  fake.rpcs.company_requests = companyRequests;
  // MW_006 §2.1: the paginated list (filters are covered by the SQL checks)
  fake.rpcs.company_request_page = (args) => {
    const items = companyRequests(args).map((r) => ({
      id: r.reference,
      category: r.category,
      service: r.service,
      createdAt: r.submitted_at,
      status: r.status,
      offersCount: r.offers_count,
      ourOffersCount: r.our_offers_count,
      isNew: r.first_viewed_at === null,
      hidden: false,
    }));
    return { items, total: items.length, hiddenCount: 0 };
  };
});

describe('access', () => {
  it('401 without a token, 403 for a customer and for a company that is not approved', async () => {
    expect((await request(app).get('/api/company/requests')).status).toBe(401);
    expect((await request(app).get('/api/company/requests').set(as('customer-token'))).status).toBe(
      403,
    );
    expect((await request(app).get('/api/company/requests').set(as(OUTSIDER.id))).status).toBe(403);
  });

  it('a company that was not matched gets 404 for the order and cannot offer on it', async () => {
    fake.tables.company_applications!.find((a) => a.company_id === OUTSIDER.id)!.status =
      'approved';
    const details = await request(app).get('/api/company/requests/MG1001').set(as(OUTSIDER.id));
    expect(details.status).toBe(404);
    const offer = await request(app)
      .post('/api/company/requests/MG1001/offers')
      .set(as(OUTSIDER.id))
      .send({ template: 'air', details: {}, total: { egp: 100 }, validUntil: VALID });
    expect(offer.status).toBe(404);
  });
});

describe('requests + privacy (spec §5)', () => {
  it('lists matched open orders with "New" and counts', async () => {
    const res = await request(app).get('/api/company/requests').set(as(WINNER.id));
    expect(res.status).toBe(200);
    expect(res.body.data.items).toEqual([
      expect.objectContaining({ id: 'MG1001', category: 'air', isNew: true, offersCount: 0 }),
    ]);
  });

  it('details hide every client contact value and address before acceptance; opening marks it seen', async () => {
    const res = await request(app).get('/api/company/requests/MG1001').set(as(WINNER.id));
    expect(res.status).toBe(200);
    const json = JSON.stringify(res.body);
    for (const secret of CLIENT_SECRETS) expect(json).not.toContain(secret);
    expect(res.body.data.client).toBeNull();
    expect(res.body.data.order.shipment.destination).toEqual({
      country: 'SA',
      airport: { id: 'JED' },
    });
    expect(fake.tables.order_company_matches![0]!.first_viewed_at).toEqual(expect.any(String));
  });

  it('after acceptance only the winner receives the client contact', async () => {
    seedOffer(fake, {
      id: 'OF-000001',
      orderId: ORDER_ID,
      companyId: WINNER.id,
      status: 'accepted',
    });
    seedOffer(fake, {
      id: 'OF-000002',
      orderId: ORDER_ID,
      companyId: RIVAL.id,
      status: 'not_selected',
    });
    Object.assign(fake.tables.orders![0]!, {
      status: 'in_progress',
      accepted_offer_id: 'OF-000001',
    });

    const winner = await request(app).get('/api/company/requests/MG1001').set(as(WINNER.id));
    expect(winner.body.data.client).toEqual({
      name: 'Wafaa Mohamed',
      phone: '+201012345678',
      whatsapp: '+201012345678',
      businessName: 'Nile Imports',
      receiverName: null,
      receiverPhone: null,
      addresses: [
        { field: 'pickupAddress', value: '12 Abbas El Akkad, Nasr City' },
        { field: 'deliveryAddress', value: 'Al Hamra District, Jeddah' },
      ],
    });

    const rival = await request(app).get('/api/company/requests/MG1001').set(as(RIVAL.id));
    const json = JSON.stringify(rival.body);
    for (const secret of CLIENT_SECRETS) expect(json).not.toContain(secret);
  });
});

describe('offers', () => {
  it("submit: validated with the shared schema, template must be the order's, returns the offer", async () => {
    fake.rpcs.submit_offer = (args) => {
      seedOffer(fake, {
        id: 'OF-000009',
        orderId: ORDER_ID,
        companyId: String(args.p_company),
        egp: Number(args.p_egp_minor) / 100,
      });
      return 'OF-000009';
    };
    const bad = await request(app)
      .post('/api/company/requests/MG1001/offers')
      .set(as(WINNER.id))
      .send({ template: 'air', details: {}, total: {}, validUntil: VALID });
    expect(bad.status).toBe(400);
    const wrongTemplate = await request(app)
      .post('/api/company/requests/MG1001/offers')
      .set(as(WINNER.id))
      .send({ template: 'sea', details: {}, total: { egp: 100 }, validUntil: VALID });
    expect(wrongTemplate.status).toBe(400);

    const ok = await request(app)
      .post('/api/company/requests/MG1001/offers')
      .set(as(WINNER.id))
      .send({
        template: 'air',
        details: {},
        total: { foreign: { amount: '1000', currency: 'USD' }, egp: '٣٨٠٠٠' },
        validUntil: VALID,
      });
    expect(ok.status).toBe(201);
    expect(fake.calls.find((c) => c.name === 'submit_offer')!.args).toMatchObject({
      p_company: WINNER.id,
      p_reference: 'MG1001',
      p_template: 'air',
      p_member: WINNER.id,
      p_foreign_minor: 100_000,
      p_foreign_currency: 'USD',
      p_egp_minor: 3_800_000,
      p_valid_until: VALID,
    });
    expect(ok.body.data).toMatchObject({
      id: 'OF-000009',
      orderId: 'MG1001',
      status: 'submitted',
      orderStatus: 'offers_received',
    });
  });

  it('database errors become API errors', async () => {
    fake.rpcs.submit_offer = () => {
      throw new RpcFailure('OFFER_SUBMISSION_SUSPENDED');
    };
    const suspended = await request(app)
      .post('/api/company/requests/MG1001/offers')
      .set(as(WINNER.id))
      .send({ template: 'air', details: {}, total: { egp: 100 }, validUntil: VALID });
    expect(suspended.status).toBe(403);
    expect(suspended.body.error.code).toBe('OFFER_SUBMISSION_SUSPENDED');

    seedOffer(fake, {
      id: 'OF-000003',
      orderId: ORDER_ID,
      companyId: WINNER.id,
      status: 'accepted',
    });
    fake.rpcs.update_offer = () => {
      throw new RpcFailure('ORDER_NOT_OPEN');
    };
    const edit = await request(app)
      .patch('/api/company/offers/OF-000003')
      .set(as(WINNER.id))
      .send({ template: 'air', details: {}, total: { egp: 100 }, validUntil: VALID });
    expect(edit.status).toBe(409);
    expect(edit.body.error.code).toBe('ORDER_NOT_OPEN');
  });

  it("editing another company's offer → 404 (never reaches the database function)", async () => {
    seedOffer(fake, { id: 'OF-000004', orderId: ORDER_ID, companyId: RIVAL.id });
    fake.rpcs.update_offer = vi.fn();
    const res = await request(app)
      .patch('/api/company/offers/OF-000004')
      .set(as(WINNER.id))
      .send({ template: 'air', details: {}, total: { egp: 100 }, validUntil: VALID });
    expect(res.status).toBe(404);
    expect(fake.rpcs.update_offer).not.toHaveBeenCalled();
  });

  it('list filters: own offers only; "completed" = accepted on a completed order', async () => {
    seedOffer(fake, {
      id: 'OF-000005',
      orderId: ORDER_ID,
      companyId: WINNER.id,
      status: 'accepted',
    });
    seedOffer(fake, {
      id: 'OF-000006',
      orderId: ORDER_ID,
      companyId: RIVAL.id,
      status: 'not_selected',
    });
    const all = await request(app).get('/api/company/offers').set(as(WINNER.id));
    expect(all.body.data.map((o: { id: string }) => o.id)).toEqual(['OF-000005']);
    const completed = await request(app)
      .get('/api/company/offers?status=completed')
      .set(as(WINNER.id));
    expect(completed.body.data).toEqual([]);
    fake.tables.orders![0]!.status = 'completed';
    const after = await request(app).get('/api/company/offers?status=completed').set(as(WINNER.id));
    expect(after.body.data.map((o: { id: string }) => o.id)).toEqual(['OF-000005']);
    expect(
      (await request(app).get('/api/company/offers?status=nope').set(as(WINNER.id))).status,
    ).toBe(400);
  });

  it('mark delivered calls the function for this company', async () => {
    seedOffer(fake, {
      id: 'OF-000007',
      orderId: ORDER_ID,
      companyId: WINNER.id,
      status: 'accepted',
    });
    fake.rpcs.mark_delivered = () => 'delivered';
    const res = await request(app)
      .post('/api/company/offers/OF-000007/delivered')
      .set(as(WINNER.id));
    expect(res.status).toBe(200);
    expect(fake.calls.find((c) => c.name === 'mark_delivered')!.args).toEqual({
      p_company: WINNER.id,
      p_member: WINNER.id,
      p_offer: 'OF-000007',
    });
  });
});

describe('inquiries', () => {
  beforeEach(() => {
    seedOffer(fake, { id: 'OF-000008', orderId: ORDER_ID, companyId: WINNER.id });
    fake.tables.inquiries = [
      {
        id: 'IQ-000001',
        offer_id: 'OF-000008',
        order_id: ORDER_ID,
        company_id: WINNER.id,
        customer_id: 'x',
        question: 'Is insurance included?',
        reply: null,
        status: 'awaiting_reply',
        asked_at: '2026-11-30T12:00:00Z',
        replied_at: null,
      },
      {
        id: 'IQ-000002',
        offer_id: 'OF-000002',
        order_id: ORDER_ID,
        company_id: RIVAL.id,
        customer_id: 'x',
        question: 'Other company',
        reply: null,
        status: 'awaiting_reply',
        asked_at: '2026-11-30T12:00:00Z',
        replied_at: null,
      },
    ];
  });

  it('own inquiries only, with our offers on that order', async () => {
    const res = await request(app).get('/api/company/inquiries').set(as(WINNER.id));
    expect(res.body.data).toEqual([
      expect.objectContaining({
        id: 'IQ-000001',
        orderId: 'MG1001',
        offerId: 'OF-000008',
        ours: [{ id: 'OF-000008', status: 'submitted', total: { egpMinor: 500_000 } }],
      }),
    ]);
  });

  it('reply: validated (10–2000), then mapped; a second reply → 409', async () => {
    expect(
      (
        await request(app)
          .post('/api/company/inquiries/IQ-000001/reply')
          .set(as(WINNER.id))
          .send({ reply: 'short' })
      ).status,
    ).toBe(400);
    fake.rpcs.reply_inquiry = () => {
      Object.assign(fake.tables.inquiries![0]!, {
        status: 'replied',
        reply: 'Yes, it is included.',
        replied_at: '2026-11-30T13:00:00Z',
      });
      return null;
    };
    const ok = await request(app)
      .post('/api/company/inquiries/IQ-000001/reply')
      .set(as(WINNER.id))
      .send({ reply: 'Yes, it is included.' });
    expect(ok.body.data.reply).toEqual({
      text: 'Yes, it is included.',
      sentAt: '2026-11-30T13:00:00Z',
      by: null,
      attachment: null,
    });
    fake.rpcs.reply_inquiry = () => {
      throw new RpcFailure('INQUIRY_ALREADY_REPLIED');
    };
    const again = await request(app)
      .post('/api/company/inquiries/IQ-000001/reply')
      .set(as(WINNER.id))
      .send({ reply: 'Yes, it is included.' });
    expect(again.status).toBe(409);
  });
});

const EXTRAS = {
  activeShipments: 0,
  averageRating: null,
  reviewsCount: 0,
  documentsExpiringSoon: 0,
  banners: { offersSuspended: null, documentExpired: false, pendingServiceChange: false },
};

describe('dashboard: questions on closed orders', () => {
  it('a cancelled or completed order drops out of "inquiries awaiting reply"', async () => {
    fake.rpcs.company_dashboard = () => ({
      kpis: { offersSubmitted: 0, offersAccepted: 0, offersRejected: 0, completedOrders: 0 },
      counts: {
        requestsWithoutOffer: 0,
        offersUnderReview: 0,
        inquiriesAwaiting: 0,
        shipmentsNeedingUpdate: 0,
        newReviews: 0,
        settingsAlerts: 0,
        repliedTickets: 0,
        unreadNotifications: 0,
      },
      extras: EXTRAS,
    });
    seedOffer(fake, { id: 'OF-000020', orderId: ORDER_ID, companyId: WINNER.id });
    fake.tables.inquiries = [
      {
        id: 'IQ-000020',
        offer_id: 'OF-000020',
        order_id: ORDER_ID,
        company_id: WINNER.id,
        customer_id: 'x',
        question: 'Still open?',
        reply: null,
        status: 'awaiting_reply',
        asked_at: '2026-11-30T12:00:00Z',
        replied_at: null,
      },
    ];
    const open = await request(app).get('/api/company/dashboard').set(as(WINNER.id));
    expect(open.body.data.awaitingInquiries).toHaveLength(1);
    fake.tables.orders![0]!.status = 'cancelled';
    const closed = await request(app).get('/api/company/dashboard').set(as(WINNER.id));
    expect(closed.body.data.awaitingInquiries).toEqual([]);
  });

  it('the delivered audit line names the order, not the offer', async () => {
    const log = vi.spyOn(console, 'log');
    seedOffer(fake, {
      id: 'OF-000021',
      orderId: ORDER_ID,
      companyId: WINNER.id,
      status: 'accepted',
    });
    fake.rpcs.mark_delivered = () => 'delivered';
    await request(app).post('/api/company/offers/OF-000021/delivered').set(as(WINNER.id));
    const line = log.mock.calls.map(([l]) => String(l)).find((l) => l.includes('order_delivered'))!;
    expect(JSON.parse(line)).toMatchObject({ event: 'order_delivered', reference: 'MG1001' });
  });
});

describe('dashboard (spec §4)', () => {
  it('KPIs + badges from the stats function, the 4 blocks, own events only', async () => {
    fake.rpcs.company_dashboard = (args) => {
      expect(args).toEqual({ p_company: WINNER.id, p_member: WINNER.id, p_range: '30d' });
      return {
        kpis: { offersSubmitted: 3, offersAccepted: 1, offersRejected: 1, completedOrders: 0 },
        counts: { requestsWithoutOffer: 1, offersUnderReview: 1, inquiriesAwaiting: 0 },
        extras: EXTRAS,
      };
    };
    fake.tables.activity_events = [
      {
        id: 1,
        audience: 'company',
        recipient_id: WINNER.id,
        type: 'request_matched',
        order_id: ORDER_ID,
        offer_id: null,
        inquiry_id: null,
        created_at: '2026-11-30T10:00:00Z',
      },
      {
        id: 2,
        audience: 'company',
        recipient_id: RIVAL.id,
        type: 'request_matched',
        order_id: ORDER_ID,
        offer_id: null,
        inquiry_id: null,
        created_at: '2026-11-30T10:00:00Z',
      },
    ];
    const res = await request(app).get('/api/company/dashboard?range=30d').set(as(WINNER.id));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      range: '30d',
      kpis: { offersSubmitted: 3, offersAccepted: 1, offersRejected: 1, completedOrders: 0 },
      offerSubmission: 'allowed',
      awaitingOffer: [expect.objectContaining({ id: 'MG1001' })],
      latestOffers: [],
      awaitingInquiries: [],
      activity: [
        { id: '1', type: 'request_matched', at: '2026-11-30T10:00:00Z', orderId: 'MG1001' },
      ],
    });
    expect(
      (await request(app).get('/api/company/dashboard?range=year').set(as(WINNER.id))).status,
    ).toBe(400);
  });
});

describe('me', () => {
  it('returns the real identity and offer submission status', async () => {
    const res = await request(app).get('/api/company/me').set(as(WINNER.id));
    expect(res.body.data).toMatchObject({
      id: WINNER.id,
      legalName: `Legal ${WINNER.email}`,
      email: WINNER.email,
      accountStatus: 'approved',
      offerSubmission: 'allowed',
      internationalScope: 'both',
    });
  });
});

describe('rate limits (spec §8)', () => {
  it('offer submit + edit: 30 per hour per company', async () => {
    fake.rpcs.submit_offer = () => {
      throw new RpcFailure('ORDER_NOT_OPEN');
    };
    let last = 0;
    for (let i = 0; i < 31; i++) {
      last = (
        await request(app)
          .post('/api/company/requests/MG1001/offers')
          .set(as(RIVAL.id))
          .send({ template: 'air', details: {}, total: { egp: 100 }, validUntil: VALID })
      ).status;
    }
    expect(last).toBe(429);
  });
});
