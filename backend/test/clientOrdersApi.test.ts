import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RpcFailure, createFakeDb } from './fakeDb.js';
import {
  CUSTOMER,
  OTHER_CUSTOMER,
  RIVAL,
  WINNER,
  seedCompany,
  seedOffer,
  seedOrder,
} from './marketplaceFixtures.js';

/* Client side of the marketplace (MW_005 A4): My Orders, details, actions, privacy. */

const fake = createFakeDb();
vi.mock('../src/lib/supabase.js', () => ({ db: fake.db }));
vi.spyOn(console, 'log').mockImplementation(() => {});

const { createApp } = await import('../src/app.js');
const app = createApp();

const ORDER_ID = '99999999-0000-4000-8000-000000000002';
const as = (token: string) => ({ Authorization: `Bearer ${token}` });

beforeEach(() => {
  fake.reset();
  fake.user('client', CUSTOMER);
  fake.user('other', OTHER_CUSTOMER);
  fake.user('company', WINNER);
  for (const c of [WINNER, RIVAL]) seedCompany(fake, c);
  seedOrder(fake, { id: ORDER_ID, reference: 'MG1002' });
  // the rival offered first → Partner #1; the winner second → Partner #2
  seedOffer(fake, {
    id: 'OF-000010',
    orderId: ORDER_ID,
    companyId: RIVAL.id,
    submitted_at: '2026-11-30T09:00:00Z',
  });
  seedOffer(fake, {
    id: 'OF-000011',
    orderId: ORDER_ID,
    companyId: WINNER.id,
    submitted_at: '2026-11-30T10:00:00Z',
    edited_at: '2026-11-30T10:30:00Z',
  });
  seedOffer(fake, {
    id: 'OF-000012',
    orderId: ORDER_ID,
    companyId: RIVAL.id,
    submitted_at: '2026-11-30T11:00:00Z',
  });
  fake.tables.order_status_history = [
    { order_id: ORDER_ID, status: 'awaiting_offers', created_at: '2026-11-30T08:00:00Z' },
    { order_id: ORDER_ID, status: 'offers_received', created_at: '2026-11-30T09:00:00Z' },
  ];
});

describe('access', () => {
  it("customers only; another customer's order → 404", async () => {
    expect((await request(app).get('/api/orders')).status).toBe(401);
    expect((await request(app).get('/api/orders').set(as('company'))).status).toBe(403);
    expect((await request(app).get('/api/orders/MG1002').set(as('other'))).status).toBe(404);
  });
});

describe('GET /api/orders', () => {
  it('passes the validated filters and computes the next page', async () => {
    fake.rpcs.customer_orders = (args) => {
      expect(args).toEqual({
        p_customer: CUSTOMER.id,
        p_status: 'offers_received',
        p_search: 'MG10',
        p_oldest: true,
        p_offset: 10,
        p_limit: 10,
      });
      return {
        items: Array(10).fill({ reference: 'MG1002' }),
        total: 25,
        counts: {},
        withNewOffers: 1,
      };
    };
    const res = await request(app)
      .get('/api/orders?status=offers_received&sort=oldest&q=MG10&cursor=10')
      .set(as('client'));
    expect(res.status).toBe(200);
    expect(res.body.data.nextCursor).toBe(20);
    expect((await request(app).get('/api/orders?status=rejected').set(as('client'))).status).toBe(
      400,
    );
  });
});

describe('GET /api/orders/:reference', () => {
  it('anonymous offers numbered per order by first offer, "Updated" tag, timeline; marks seen', async () => {
    const res = await request(app).get('/api/orders/MG1002').set(as('client'));
    expect(res.status).toBe(200);
    const { offers, timeline, status, category } = res.body.data;
    expect([status, category]).toEqual(['offers_received', 'air']);
    expect(
      offers.map((o: { id: string; partnerNumber: number }) => [o.id, o.partnerNumber]),
    ).toEqual([
      ['OF-000010', 1],
      ['OF-000011', 2],
      ['OF-000012', 1],
    ]);
    expect(offers[1]).toMatchObject({
      updatedAt: '2026-11-30T10:30:00Z',
      company: null,
      isNew: true,
      total: { egpMinor: 500_000 },
    });
    expect(offers[0].updatedAt).toBeNull();
    expect(timeline).toEqual([
      { status: 'awaiting_offers', at: '2026-11-30T08:00:00Z' },
      { status: 'offers_received', at: '2026-11-30T09:00:00Z' },
    ]);
    // no company id, name or contact anywhere before acceptance
    const json = JSON.stringify(res.body);
    for (const value of [WINNER.id, RIVAL.id, WINNER.email, 'Legal '])
      expect(json).not.toContain(value);
    // opened → seen
    expect(fake.tables.offers!.every((o) => o.client_seen_at)).toBe(true);
    const again = await request(app).get('/api/orders/MG1002').set(as('client'));
    expect(again.body.data.offers.every((o: { isNew: boolean }) => !o.isNew)).toBe(true);
  });

  it("after acceptance: the winner's name + contact on its offer only", async () => {
    fake.tables.offers![1]!.status = 'accepted';
    Object.assign(fake.tables.orders![0]!, {
      status: 'in_progress',
      accepted_offer_id: 'OF-000011',
    });
    const res = await request(app).get('/api/orders/MG1002').set(as('client'));
    const [first, winner, third] = res.body.data.offers;
    expect(winner.company).toEqual({
      name: `Legal ${WINNER.email}`,
      email: WINNER.email,
      phone: '+201100000001',
      whatsapp: '+201100000000',
    });
    expect(first.company).toBeNull();
    expect(third.company).toBeNull();
    expect(JSON.stringify(res.body)).not.toContain(RIVAL.email);
  });

  it('the questions and replies sit under their offer', async () => {
    fake.tables.inquiries = [
      {
        id: 'IQ-000005',
        offer_id: 'OF-000011',
        order_id: ORDER_ID,
        company_id: WINNER.id,
        customer_id: CUSTOMER.id,
        question: 'Is insurance included?',
        reply: 'Yes, it is included.',
        status: 'replied',
        asked_at: '2026-11-30T12:00:00Z',
        replied_at: '2026-11-30T13:00:00Z',
      },
    ];
    const res = await request(app).get('/api/orders/MG1002').set(as('client'));
    expect(res.body.data.offers[1].inquiries).toEqual([
      {
        id: 'IQ-000005',
        question: 'Is insurance included?',
        askedAt: '2026-11-30T12:00:00Z',
        reply: { text: 'Yes, it is included.', sentAt: '2026-11-30T13:00:00Z', attachment: null },
      },
    ]);
    expect(res.body.data.offers[0].inquiries).toEqual([]);
  });
});

describe('seen stamps', () => {
  it('only the offers in the response: one submitted meanwhile stays new', async () => {
    await request(app).get('/api/orders/MG1002').set(as('client'));
    // an offer arriving after the read (not in that response)
    seedOffer(fake, { id: 'OF-000013', orderId: ORDER_ID, companyId: WINNER.id });
    expect(fake.tables.offers!.find((o) => o.id === 'OF-000013')!.client_seen_at).toBeNull();
    const next = await request(app).get('/api/orders/MG1002').set(as('client'));
    expect(next.body.data.offers.find((o: { id: string }) => o.id === 'OF-000013').isNew).toBe(
      true,
    );
  });
});

describe('actions', () => {
  it('accept → the function with this customer; repeated errors are mapped', async () => {
    fake.rpcs.accept_offer = () => 'in_progress';
    const ok = await request(app)
      .post('/api/orders/MG1002/offers/OF-000011/accept')
      .set(as('client'));
    expect(ok.body.data).toEqual({ reference: 'MG1002', status: 'in_progress' });
    expect(fake.calls.at(-1)).toEqual({
      name: 'accept_offer',
      // MW_006 §12.3: payments off → the order goes straight to in_progress
      args: {
        p_customer: CUSTOMER.id,
        p_reference: 'MG1002',
        p_offer: 'OF-000011',
        p_require_payment: false,
      },
    });
    fake.rpcs.accept_offer = () => {
      throw new RpcFailure('ORDER_NOT_OPEN');
    };
    const late = await request(app)
      .post('/api/orders/MG1002/offers/OF-000010/accept')
      .set(as('client'));
    expect([late.status, late.body.error.code]).toEqual([409, 'ORDER_NOT_OPEN']);
  });

  it('reject: reason optional, max 300', async () => {
    fake.rpcs.reject_offer = () => 'offers_received';
    expect(
      (
        await request(app)
          .post('/api/orders/MG1002/offers/OF-000010/reject')
          .set(as('client'))
          .send({})
      ).status,
    ).toBe(200);
    expect(fake.calls.at(-1)!.args.p_reason).toBeNull();
    await request(app)
      .post('/api/orders/MG1002/offers/OF-000010/reject')
      .set(as('client'))
      .send({ reason: 'Too expensive' });
    expect(fake.calls.at(-1)!.args.p_reason).toBe('Too expensive');
    expect(
      (
        await request(app)
          .post('/api/orders/MG1002/offers/OF-000010/reject')
          .set(as('client'))
          .send({ reason: 'x'.repeat(301) })
      ).status,
    ).toBe(400);
  });

  it('cancel needs a reason; after acceptance → ORDER_NOT_CANCELLABLE', async () => {
    expect(
      (await request(app).post('/api/orders/MG1002/cancel').set(as('client')).send({})).status,
    ).toBe(400);
    fake.rpcs.cancel_order = () => {
      throw new RpcFailure('ORDER_NOT_CANCELLABLE');
    };
    const res = await request(app)
      .post('/api/orders/MG1002/cancel')
      .set(as('client'))
      .send({ reason: 'Plans changed' });
    expect([res.status, res.body.error.code]).toEqual([409, 'ORDER_NOT_CANCELLABLE']);
  });

  it('confirm receipt → completed; before delivery → ORDER_NOT_DELIVERED', async () => {
    fake.rpcs.confirm_receipt = () => 'completed';
    expect(
      (await request(app).post('/api/orders/MG1002/confirm-receipt').set(as('client'))).body.data
        .status,
    ).toBe('completed');
    fake.rpcs.confirm_receipt = () => {
      throw new RpcFailure('ORDER_NOT_DELIVERED');
    };
    expect(
      (await request(app).post('/api/orders/MG1002/confirm-receipt').set(as('client'))).status,
    ).toBe(409);
  });

  it('ask: validated, returns the question; 20 per hour per client', async () => {
    fake.rpcs.ask_inquiry = () => {
      (fake.tables.inquiries ??= []).push({
        id: 'IQ-000006',
        offer_id: 'OF-000011',
        question: 'Is insurance included?',
        reply: null,
        status: 'awaiting_reply',
        asked_at: '2026-11-30T12:00:00Z',
        replied_at: null,
      });
      return 'IQ-000006';
    };
    expect(
      (
        await request(app)
          .post('/api/orders/MG1002/offers/OF-000011/inquiries')
          .set(as('client'))
          .send({ question: 'Hi' })
      ).status,
    ).toBe(400);
    const ok = await request(app)
      .post('/api/orders/MG1002/offers/OF-000011/inquiries')
      .set(as('client'))
      .send({ question: 'Is insurance included?' });
    expect([ok.status, ok.body.data]).toEqual([
      201,
      {
        id: 'IQ-000006',
        question: 'Is insurance included?',
        askedAt: '2026-11-30T12:00:00Z',
        reply: null,
      },
    ]);
    let last = 0;
    for (let i = 0; i < 20; i++)
      last = (
        await request(app)
          .post('/api/orders/MG1002/offers/OF-000011/inquiries')
          .set(as('client'))
          .send({ question: 'Is insurance included?' })
      ).status;
    expect(last).toBe(429);
  });
});
