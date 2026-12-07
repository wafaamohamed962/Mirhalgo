import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RpcFailure, createFakeDb } from './fakeDb.js';
import {
  CUSTOMER,
  RIVAL,
  WINNER,
  seedCompany,
  seedOffer,
  seedOrder,
} from './marketplaceFixtures.js';

/*
 * MW_006 API: permissions per role (spec §3.1) re-checked on the server, deactivated members,
 * competitor privacy (§5), shipments privacy (§4, §14), reports (§7), notifications (§9),
 * invitations (§3.2), payments off (§12) and the protected CLI parsers.
 */

const fake = createFakeDb();
vi.mock('../src/lib/supabase.js', () => ({
  db: fake.db,
  createSignInClient: () => ({
    auth: {
      signInWithPassword: async ({ password }: { password: string }) =>
        password === 'Right#Pass1'
          ? {
              data: {
                session: { access_token: 'x.e30.y', refresh_token: 'r' },
                user: { id: WINNER.id, app_metadata: { role: 'company' } },
              },
              error: null,
            }
          : { data: { session: null, user: null }, error: { code: 'invalid_credentials' } },
    },
  }),
}));
vi.mock('../src/services/mail/index.js', () => ({
  assertMailConfigured: () => {},
  mail: { invitation: vi.fn(async () => undefined), supportTicket: vi.fn(async () => undefined) },
}));
vi.spyOn(console, 'log').mockImplementation(() => {});

const { createApp } = await import('../src/app.js');
const { reportCsv } = await import('../src/services/reports.js');
const { unsubscribeUrl } = await import('../src/services/notifications.js');
const { notificationPath } = await import('../src/services/outbox.js');
const { parseCliInput } = await import('../src/services/adminCli.js');
const { hashToken } = await import('../src/services/team.js');
const app = createApp();

const ORDER_ID = '99999999-0000-4000-8000-000000000006';
const MANAGER = {
  id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  email: 'm@co.example',
  role: 'company',
};
const AGENT = {
  id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
  email: 'a@co.example',
  role: 'company',
};
const as = (token: string) => ({ Authorization: `Bearer ${token}` });

beforeEach(() => {
  fake.reset();
  for (const c of [WINNER, RIVAL]) {
    fake.user(c.id, c);
    seedCompany(fake, c);
  }
  fake.user('client', CUSTOMER);
  fake.user(MANAGER.id, MANAGER);
  fake.user(AGENT.id, AGENT);
  fake.tables.company_members = [
    { user_id: MANAGER.id, company_id: WINNER.id, role: 'manager', status: 'active' },
    { user_id: AGENT.id, company_id: WINNER.id, role: 'agent', status: 'active' },
  ];
  fake.tables.profiles!.push(
    {
      id: MANAGER.id,
      email: MANAGER.email,
      phone: '+201100000021',
      first_name: 'Mona',
      last_name: 'Ali',
    },
    {
      id: AGENT.id,
      email: AGENT.email,
      phone: '+201100000022',
      first_name: 'Karim',
      last_name: 'Saeed',
    },
    {
      id: CUSTOMER.id,
      email: CUSTOMER.email,
      phone: '+201100000099',
      first_name: 'Wafaa',
      last_name: 'Mohamed',
      role: 'customer',
    },
  );
  seedOrder(fake, {
    id: ORDER_ID,
    reference: 'MG1006',
    status: 'in_progress',
    acceptedOfferId: 'OF-000060',
  });
  seedOffer(fake, { id: 'OF-000060', orderId: ORDER_ID, companyId: WINNER.id, status: 'accepted' });
  fake.rpcs.company_competitors = () => [
    {
      orderId: 'MG1006',
      category: 'air',
      service: 'international',
      ours: [
        {
          id: 'OF-000060',
          status: 'accepted',
          foreignMinor: null,
          foreignCurrency: null,
          egpMinor: 500_000,
        },
      ],
      visibleCount: 1,
      hiddenCount: 1,
    },
  ];
});

describe('permissions (spec §3.1) are enforced by the server', () => {
  const get = (token: string, path: string) =>
    request(app).get(`/api/company${path}`).set(as(token));

  it('an agent works on requests but cannot open competitors, reports, team, billing or edit the profile', async () => {
    fake.rpcs.company_request_page = () => ({ items: [], total: 0, hiddenCount: 0 });
    expect((await get(AGENT.id, '/requests')).status).toBe(200);
    for (const path of ['/competitors', '/reports/funnel', '/team', '/billing/profile']) {
      expect((await get(AGENT.id, path)).status, path).toBe(403);
    }
    const edit = await request(app)
      .patch('/api/company/settings/privacy')
      .set(as(AGENT.id))
      .send({ hideOffers: true });
    expect(edit.status).toBe(403);
  });

  it('a manager opens competitors and reports, never team, billing or team performance', async () => {
    fake.rpcs.company_report = () => ({ submitted: 0 });
    expect((await get(MANAGER.id, '/competitors')).status).toBe(200);
    expect((await get(MANAGER.id, '/reports/funnel')).status).toBe(200);
    for (const path of ['/team', '/billing/invoices', '/reports/team']) {
      expect((await get(MANAGER.id, path)).status, path).toBe(403);
    }
  });

  it('GET /company/me tells the portal the role and its permissions', async () => {
    const me = await get(AGENT.id, '/me');
    expect(me.body.data.member).toEqual({
      id: AGENT.id,
      name: 'Karim Saeed',
      email: AGENT.email,
      role: 'agent',
      permissions: ['work'],
    });
    expect(me.body.data.id).toBe(WINNER.id);
  });

  it('a deactivated member or company is refused at once', async () => {
    fake.tables.company_members![1]!.status = 'deactivated';
    const res = await get(AGENT.id, '/me');
    expect([res.status, res.body.error.code]).toEqual([403, 'ACCOUNT_DEACTIVATED']);
    fake.tables.companies!.find((c) => c.id === WINNER.id)!.deactivated_at = '2026-12-04T00:00:00Z';
    expect((await get(MANAGER.id, '/me')).body.error.code).toBe('ACCOUNT_DEACTIVATED');
  });
});

describe('competitor offers (spec §5)', () => {
  it('anonymous labels and totals only; hidden companies counted', async () => {
    fake.rpcs.company_competitor_offers = () => ({
      orderId: 'MG1006',
      category: 'air',
      ourOfferIds: ['OF-000060'],
      competitors: [
        {
          label: 1,
          status: 'not_selected',
          template: 'air',
          createdAt: '2026-11-30T11:00:00Z',
          foreignMinor: 90_000,
          foreignCurrency: 'USD',
          egpMinor: null,
        },
      ],
      hiddenCount: 1,
    });
    const res = await request(app).get('/api/company/competitors/MG1006').set(as(WINNER.id));
    expect(res.status).toBe(200);
    expect(res.body.data.competitors).toEqual([
      {
        label: 1,
        status: 'not_selected',
        template: 'air',
        createdAt: '2026-11-30T11:00:00Z',
        total: { foreign: { amountMinor: 90_000, currency: 'USD' } },
      },
    ]);
    expect(JSON.stringify(res.body)).not.toContain(RIVAL.id);
    const competitorsJson = JSON.stringify(res.body.data.competitors);
    for (const leak of [RIVAL.email, 'companyId', 'details'])
      expect(competitorsJson).not.toContain(leak);
  });
});

describe('offers: withdraw / duplicate (spec §2.3)', () => {
  it('withdraw records the member and the reason; duplicate needs an open order', async () => {
    seedOffer(fake, { id: 'OF-000061', orderId: ORDER_ID, companyId: WINNER.id });
    fake.rpcs.withdraw_offer = () => null;
    await request(app)
      .post('/api/company/offers/OF-000061/withdraw')
      .set(as(AGENT.id))
      .send({ reason: 'Rates changed' });
    expect(fake.calls.find((c) => c.name === 'withdraw_offer')!.args).toEqual({
      p_company: WINNER.id,
      p_member: AGENT.id,
      p_offer: 'OF-000061',
      p_reason: 'Rates changed',
    });
    const dup = await request(app)
      .post('/api/company/offers/OF-000061/duplicate')
      .set(as(AGENT.id));
    expect([dup.status, dup.body.error.code]).toEqual([409, 'ORDER_NOT_OPEN']);
  });
});

describe('shipments (spec §4, §14)', () => {
  it('only the winning company reaches a shipment; the client sees shared items only', async () => {
    fake.rpcs.company_shipments = ({ p_company }) =>
      p_company === WINNER.id
        ? [
            {
              order_id: ORDER_ID,
              reference: 'MG1006',
              service: 'international',
              category: 'air',
              status: 'in_progress',
              customer_id: CUSTOMER.id,
              contact_name: 'Wafaa Mohamed',
              accepted_at: '2026-11-30T12:00:00Z',
              accepted_offer_id: 'OF-000060',
              agreed_foreign_minor: null,
              agreed_foreign_currency: null,
              agreed_egp_minor: 500_000,
              tracking_reference: null,
              current_milestone: null,
              last_update_at: null,
            },
          ]
        : [];
    fake.tables.shipment_milestones = [
      {
        category: 'air',
        code: 'booking_confirmed',
        position: 1,
        label_ar: 'تأكيد الحجز',
        label_en: 'Booking confirmed',
        active: true,
      },
    ];
    fake.tables.shipment_updates = [
      {
        id: 1,
        order_id: ORDER_ID,
        company_id: WINNER.id,
        category: 'air',
        milestone: 'booking_confirmed',
        note: 'Shared',
        visible_to_client: true,
        member_id: AGENT.id,
        created_at: '2026-12-01T00:00:00Z',
        file_path: null,
        file_name: null,
      },
      {
        id: 2,
        order_id: ORDER_ID,
        company_id: WINNER.id,
        category: 'air',
        milestone: 'cargo_received',
        note: 'Internal note',
        visible_to_client: false,
        member_id: AGENT.id,
        created_at: '2026-12-02T00:00:00Z',
        file_path: 'p',
        file_name: 'internal.pdf',
      },
    ];
    fake.tables.shipment_documents = [
      {
        id: 'd1',
        order_id: ORDER_ID,
        company_id: WINNER.id,
        type: 'bill_of_lading',
        storage_path: 'x',
        original_name: 'bl.pdf',
        mime_type: 'application/pdf',
        size_bytes: 10,
        shared_with_client: true,
        member_id: AGENT.id,
        uploaded_at: '2026-12-01T00:00:00Z',
      },
      {
        id: 'd2',
        order_id: ORDER_ID,
        company_id: WINNER.id,
        type: 'other',
        storage_path: 'y',
        original_name: 'cost-sheet.pdf',
        mime_type: 'application/pdf',
        size_bytes: 10,
        shared_with_client: false,
        member_id: AGENT.id,
        uploaded_at: '2026-12-01T00:00:00Z',
      },
    ];
    expect((await request(app).get('/api/company/shipments/MG1006').set(as(RIVAL.id))).status).toBe(
      404,
    );
    const list = await request(app).get('/api/company/shipments').set(as(AGENT.id));
    expect(list.body.data.items[0]).toMatchObject({
      orderId: 'MG1006',
      clientName: 'Wafaa Mohamed',
      agreedTotal: { egpMinor: 500_000 },
    });

    const client = await request(app).get('/api/orders/MG1006').set(as('client'));
    const json = JSON.stringify(client.body.data.shipment);
    expect(json).toContain('Shared');
    expect(json).toContain('bl.pdf');
    for (const hidden of ['Internal note', 'internal.pdf', 'cost-sheet.pdf', 'Karim'])
      expect(json).not.toContain(hidden);
  });
});

describe('reports (spec §7)', () => {
  it('CSV: UTF-8 BOM, one row per currency, formulas neutralised', () => {
    const csv = reportCsv(
      {
        type: 'volume',
        from: '2026-01-01',
        to: '2026-03-31',
        data: {
          months: [
            {
              month: '2026-01',
              totals: [
                { amountMinor: 125_050, currency: 'EGP' },
                { amountMinor: 100, currency: 'USD' },
              ],
            },
          ],
          totals: [
            { amountMinor: 125_050, currency: 'EGP' },
            { amountMinor: 100, currency: 'USD' },
          ],
        },
      },
      'ar',
    );
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv).toContain('"2026-01","EGP","1250.50"');
    expect(csv).toContain('"2026-01","USD","1.00"');
    const team = reportCsv(
      {
        type: 'team',
        from: 'a',
        to: 'b',
        data: { rows: [{ memberId: 'x', name: '=HYPERLINK("x")', offers: 1, accepted: 0 }] },
      },
      'en',
    );
    expect(team).toContain(`"'=HYPERLINK(""x"")"`);
  });
});

describe('notifications (spec §9)', () => {
  it('lists and marks only the caller’s own notifications', async () => {
    fake.tables.notifications = [
      {
        id: 1,
        recipient_id: AGENT.id,
        type: 'request_matched',
        data: { orderId: 'MG1006' },
        created_at: '2026-12-01T00:00:00Z',
        read_at: null,
      },
      {
        id: 2,
        recipient_id: MANAGER.id,
        type: 'request_matched',
        data: {},
        created_at: '2026-12-01T00:00:00Z',
        read_at: null,
      },
    ];
    const list = await request(app).get('/api/notifications').set(as(AGENT.id));
    expect(list.body.data).toMatchObject({
      unread: 1,
      items: [{ id: '1', type: 'request_matched' }],
    });
    await request(app).post('/api/notifications/read').set(as(AGENT.id)).send({ all: true });
    expect(fake.tables.notifications![0]!.read_at).toEqual(expect.any(String));
    expect(fake.tables.notifications![1]!.read_at).toBeNull();
  });

  it('unsubscribe links are signed; security emails have none; links follow the portal', async () => {
    const url = new URL(unsubscribeUrl(AGENT.id, 'request_matched'));
    const ok = await request(app).get(`/api/notifications/unsubscribe${url.search}`);
    expect(ok.status).toBe(200);
    expect(fake.tables.notification_preferences).toEqual([
      { user_id: AGENT.id, type: 'request_matched', in_app: true, email: false },
    ]);
    url.searchParams.set('t', 'new_login');
    expect((await request(app).get(`/api/notifications/unsubscribe${url.search}`)).status).toBe(
      400,
    );
    expect(notificationPath('offer_accepted', { orderId: 'MG1006' }, 'company')).toBe(
      '/company/shipments/MG1006',
    );
    expect(notificationPath('offer_received', { orderId: 'MG1006' }, 'customer')).toBe(
      '/app/orders/MG1006',
    );
  });
});

describe('invitations (spec §3.2)', () => {
  it('an email with an account cannot be invited; a token is single use and hashed', async () => {
    const taken = await request(app)
      .post('/api/company/team/invitations')
      .set(as(WINNER.id))
      .send({ email: MANAGER.email, firstName: 'Mona', lastName: 'Ali', role: 'manager' });
    expect([taken.status, taken.body.error.code]).toEqual([409, 'EMAIL_ALREADY_REGISTERED']);

    const ok = await request(app)
      .post('/api/company/team/invitations')
      .set(as(WINNER.id))
      .send({ email: 'new@co.example', firstName: 'Sara', lastName: 'Adel', role: 'agent' });
    expect(ok.status).toBe(201);
    const stored = fake.tables.company_invitations![0]!;
    expect(stored.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(ok.body)).not.toContain(String(stored.token_hash));

    expect((await request(app).get('/api/invitations/not-a-token')).status).toBe(410);
    const token = 'A'.repeat(43);
    stored.token_hash = hashToken(token);
    stored.status = 'pending';
    const preview = await request(app).get(`/api/invitations/${token}`);
    expect(preview.body.data).toMatchObject({ email: 'new@co.example', role: 'agent' });
  });

  it('only the owner manages the team', async () => {
    const res = await request(app)
      .post('/api/company/team/invitations')
      .set(as(MANAGER.id))
      .send({ email: 'x@co.example', firstName: 'Sara', lastName: 'Adel', role: 'agent' });
    expect(res.status).toBe(403);
  });

  it('transfer of ownership needs the current password', async () => {
    fake.rpcs.transfer_ownership = () => null;
    fake.rpcs.revoke_session = () => true;
    const wrong = await request(app)
      .post('/api/company/team/transfer-ownership')
      .set(as(WINNER.id))
      .send({ memberId: MANAGER.id, password: 'nope' });
    expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');
    const right = await request(app)
      .post('/api/company/team/transfer-ownership')
      .set(as(WINNER.id))
      .send({ memberId: MANAGER.id, password: 'Right#Pass1' });
    expect(right.status).toBe(200);
  });
});

describe('payments stay off (spec §12)', () => {
  it('the webhook exists and answers 503', async () => {
    const res = await request(app).post('/api/payments/webhook/paymob').send('{"id":"evt_1"}');
    expect([res.status, res.body.error.code]).toEqual([503, 'PAYMENTS_DISABLED']);
  });
});

describe('expired offers (spec §2.3)', () => {
  it('accepting an expired offer is refused with OFFER_EXPIRED', async () => {
    fake.rpcs.accept_offer = () => {
      throw new RpcFailure('OFFER_EXPIRED');
    };
    const res = await request(app)
      .post('/api/orders/MG1006/offers/OF-000060/accept')
      .set(as('client'));
    expect([res.status, res.body.error.code]).toEqual([409, 'OFFER_EXPIRED']);
  });
});

describe('protected CLI scripts', () => {
  it('parse safely: dry run by default, production refused, bad input refused', () => {
    const id = '11111111-2222-4333-8444-555555555555';
    expect(parseCliInput('approve-change', [id], 'development')).toEqual({
      command: { kind: 'approve-change', id },
      write: false,
    });
    expect(() => parseCliInput('approve-change', [id, '--yes'], 'production')).toThrow(
      /production/,
    );
    expect(() => parseCliInput('approve-document', ['x'], 'development')).toThrow(/usage/);
    expect(
      parseCliInput(
        'ticket-reply',
        ['TK-000001', ' Done ', '--status=resolved', '--yes'],
        'development',
      ),
    ).toEqual({
      command: { kind: 'ticket-reply', id: 'TK-000001', message: 'Done', status: 'resolved' },
      write: true,
    });
    expect(
      parseCliInput('record-payment', ['MG1006', '1,250.5', 'EGP', 'BANK-1'], 'development')
        .command,
    ).toEqual({
      kind: 'record-payment',
      reference: 'MG1006',
      amountMinor: 125_050,
      currency: 'EGP',
      providerRef: 'BANK-1',
    });
    expect(() =>
      parseCliInput('record-payment', ['MG1006', '0', 'EGP', 'X'], 'development'),
    ).toThrow(/amount/);
  });
});

describe('rate limits beyond the spec (pre-push review S2, S3)', () => {
  const statuses = async (n: number, send: () => request.Test) => {
    const out: number[] = [];
    for (let i = 0; i < n; i++) out.push((await send()).status);
    return out;
  };

  it('password-confirmed endpoints share one budget: 10 per 15 minutes per member', async () => {
    const phone = await statuses(5, () =>
      request(app).patch('/api/company/account/phone').set(as(AGENT.id)).send({}),
    );
    const password = await statuses(6, () =>
      request(app).post('/api/company/account/password').set(as(AGENT.id)).send({}),
    );
    expect([...phone, ...password.slice(0, 5)].every((s) => s === 400)).toBe(true);
    expect(password[5]).toBe(429);
    // another member keeps its own budget
    const other = await request(app)
      .post('/api/company/account/password')
      .set(as(MANAGER.id))
      .send({});
    expect(other.status).toBe(400);
  });

  it('shipment updates + documents: 60 per hour per member', async () => {
    const updates = await statuses(30, () =>
      request(app).post('/api/company/shipments/MG1006/updates').set(as(AGENT.id)).send({}),
    );
    const documents = await statuses(31, () =>
      request(app).post('/api/company/shipments/MG1006/documents').set(as(AGENT.id)).send({}),
    );
    expect(updates.includes(429)).toBe(false);
    expect(documents.at(-1)).toBe(429);
  });

  it('support ticket messages: 30 per hour per member', async () => {
    const sent = await statuses(31, () =>
      request(app)
        .post('/api/company/support/tickets/TK-000001/messages')
        .set(as(AGENT.id))
        .send({}),
    );
    expect(sent.slice(0, 30).includes(429)).toBe(false);
    expect(sent[30]).toBe(429);
  });
});
