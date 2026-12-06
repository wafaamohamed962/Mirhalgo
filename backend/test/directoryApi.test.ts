import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeDb } from './fakeDb.js';
import { CUSTOMER, RIVAL, WINNER } from './marketplaceFixtures.js';

/* The client directory on real data (MW_006 §6.2): GET /api/companies, /:id, /:id/reviews. */

const fake = createFakeDb();
vi.mock('../src/lib/supabase.js', () => ({ db: fake.db }));
vi.spyOn(console, 'log').mockImplementation(() => {});

const { createApp } = await import('../src/app.js');
const app = createApp();

const as = (token: string) => ({ Authorization: `Bearer ${token}` });
const get = (path: string, token = 'client') => request(app).get(path).set(as(token));

const raw = (id: string, displayName: string, rating: number | null, reviewsCount: number) => ({
  id,
  displayName,
  activities: ['international'],
  internationalScope: 'both',
  aboutAr: 'About (ar)',
  aboutEn: 'About',
  yearsInBusiness: 5,
  fleetSize: null,
  website: null,
  socialLinks: {},
  country: 'EG',
  region: 'EG-C',
  domesticAllRegions: null,
  domesticRegions: [],
  rating,
  reviewsCount,
  completedOrders: reviewsCount,
  logoPath: null,
});

const review = (id: string, overall: number, createdAt: string, reply: string | null = null) => ({
  id,
  company_id: WINNER.id,
  customer_id: CUSTOMER.id,
  overall,
  communication: null,
  punctuality: null,
  value: null,
  comment: `comment ${id}`,
  created_at: createdAt,
  reply,
  replied_at: reply ? createdAt : null,
  reply_edited_at: null,
});

beforeEach(() => {
  fake.reset();
  fake.user('client', CUSTOMER);
  fake.user('company', WINNER);
  const rows = [raw(WINNER.id, 'Winner Freight', 4.5, 2), raw(RIVAL.id, 'Alpha Cargo', 4.8, 9)];
  fake.rpcs.directory_companies = (args) =>
    args.p_company ? rows.filter((r) => r.id === args.p_company) : rows;
  fake.tables.profiles = [{ id: CUSTOMER.id, first_name: 'Sara', last_name: 'Adel' }];
  fake.tables.reviews = [
    review('r1', 3, '2026-12-01T10:00:00Z'),
    review('r2', 5, '2026-11-20T10:00:00Z', 'Thank you'),
    review('r3', 4, '2026-11-25T10:00:00Z'),
  ];
});

describe('GET /api/companies', () => {
  it('customers only', async () => {
    expect((await request(app).get('/api/companies')).status).toBe(401);
    expect((await get('/api/companies', 'company')).status).toBe(403);
  });

  it('real averages; filtered by q, sorted; no rating fields from the client side', async () => {
    const res = await get('/api/companies');
    expect(res.status).toBe(200);
    expect(res.body.data.map((c: { name: string }) => c.name)).toEqual([
      'Alpha Cargo',
      'Winner Freight',
    ]);
    expect(res.body.data[0]).toMatchObject({ rating: 4.8, reviewsCount: 9, topRated: true });
    const named = await get('/api/companies?q=winner&sort=name');
    expect(named.body.data.map((c: { id: string }) => c.id)).toEqual([WINNER.id]);
    expect((await get('/api/companies?category=unknown')).status).toBe(400);
  });

  it('profile: no canRate / myRating any more (ratings come from completed orders)', async () => {
    const res = await get(`/api/companies/${WINNER.id}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ name: 'Winner Freight', about: 'About (ar)' });
    expect(res.body.data).not.toHaveProperty('canRate');
    expect(res.body.data).not.toHaveProperty('myRating');
    expect((await get('/api/companies/not-a-uuid')).status).toBe(404);
  });
});

describe('GET /api/companies/:id/reviews', () => {
  it('newest first by default, short client name, the reply after the comment', async () => {
    const res = await get(`/api/companies/${WINNER.id}/reviews`);
    expect(res.status).toBe(200);
    expect(res.body.data.map((r: { id: string }) => r.id)).toEqual(['r1', 'r3', 'r2']);
    expect(res.body.data[2]).toEqual({
      id: 'r2',
      author: 'Sara A.',
      rating: 5,
      comment: 'comment r2\n— Thank you',
      createdAt: '2026-11-20T10:00:00Z',
    });
  });

  it('?sort=highest; an unknown sort → 400', async () => {
    const res = await get(`/api/companies/${WINNER.id}/reviews?sort=highest`);
    expect(res.body.data.map((r: { rating: number }) => r.rating)).toEqual([5, 4, 3]);
    expect((await get(`/api/companies/${WINNER.id}/reviews?sort=top`)).status).toBe(400);
  });

  it('there is no rating endpoint on the directory', async () => {
    const res = await request(app)
      .post(`/api/companies/${WINNER.id}/reviews`)
      .set(as('client'))
      .send({ rating: 5 });
    expect(res.status).toBe(404);
  });
});
