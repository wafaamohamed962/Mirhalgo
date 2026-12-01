import { setupServer } from 'msw/node';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CompanyAccount, CompetitorComparison, CompetitorRow } from '@mirhalgo/shared';
import { createCompanyStore, type KeyValueStorage } from '../../src/mocks/company/db';
import { COMPANIES } from '../../src/mocks/company/fixtures';
import { createCompanyHandlers } from '../../src/mocks/company/handlers';

/*
 * What the company mock still serves in MW_005 (out of scope there): Competitor offers and the
 * settings saves. Raw responses, not the UI: competitor privacy, the saves merged into the
 * REAL account, auth like the API. Every other company endpoint is the real API (not mocked).
 */

function memoryStorage(): KeyValueStorage {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = (sub: string, role = 'company') =>
  [b64({ alg: 'none' }), b64({ sub, email: 'x@example.com', app_metadata: { role } }), 'sig'].join(
    '.',
  );

/** What the real GET /api/company/me answers (the saves read it with msw bypass()). */
const REAL_ACCOUNT: CompanyAccount = {
  id: 'company-a',
  legalName: 'Real Legal Name LLC',
  alias: null,
  email: 'real@example.com',
  contactEmail: 'real@example.com',
  contactPhone: '+201100000001',
  activities: ['international'],
  internationalScope: 'both',
  accountStatus: 'approved',
  offerSubmission: 'allowed',
  hideOffers: false,
};

const server = setupServer();
let realMeCalls = 0;
beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
  // a bypassed request skips MSW and would reach the network: answer it here, like the API
  const next = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    if (
      input instanceof Request &&
      (input.headers.get('accept') ?? '').includes('msw/passthrough') &&
      new URL(input.url).pathname === '/api/company/me'
    ) {
      realMeCalls++;
      return Promise.resolve(Response.json({ ok: true, data: REAL_ACCOUNT }));
    }
    return next(input, init);
  };
});
afterAll(() => server.close());
beforeEach(() => {
  realMeCalls = 0;
  server.resetHandlers(
    ...createCompanyHandlers(createCompanyStore(memoryStorage()), { latency: 0 }),
  );
});

async function call<T>(method: string, path: string, body?: unknown, who = token('company-a')) {
  const response = await fetch(`http://api.test/api/company${path}`, {
    method,
    headers: { authorization: `Bearer ${who}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const raw = await response.text();
  return {
    status: response.status,
    body: JSON.parse(raw) as { ok: boolean; data: T; error?: { code: string } },
    raw,
  };
}

const competitorNames = COMPANIES.slice(1).flatMap((c) => [
  c.id,
  c.legalName,
  ...(c.alias ? [c.alias] : []),
]);

describe('company mock (competitors + settings saves only)', () => {
  it('401 without a valid token, 403 for a customer', async () => {
    const none = await fetch('http://api.test/api/company/competitors');
    expect(none.status).toBe(401);
    expect((await call('GET', '/competitors', undefined, token('c', 'customer'))).status).toBe(403);
  });

  it('the real endpoints are NOT mocked (they reach the real API)', async () => {
    for (const path of ['/dashboard', '/requests', '/offers', '/inquiries']) {
      await expect(call('GET', path)).rejects.toThrow(); // unhandled → error in this test server
    }
  });

  it('competitors: never named; hidden companies only counted; "#N" labels per order', async () => {
    const rows = await call<CompetitorRow[]>('GET', '/competitors');
    expect(rows.status).toBe(200);
    for (const name of competitorNames) expect(rows.raw).not.toContain(name);
    const target = rows.body.data.find((r) => r.hiddenCount > 0 && r.visibleCount > 0)!;
    const comparison = await call<CompetitorComparison>('GET', `/competitors/${target.orderId}`);
    for (const name of competitorNames) expect(comparison.raw).not.toContain(name);
    expect(comparison.raw).not.toContain('companyId');
    expect(comparison.body.data.hiddenCount).toBe(target.hiddenCount);
    const labels = [...new Set(comparison.body.data.competitors.map((c) => c.label))];
    expect(labels).toEqual(labels.map((_, i) => i + 1));
    expect((await call('GET', '/competitors/MG9999')).status).toBe(404);
  });

  it('settings saves are kept: GET /me = the real account + the saved changes', async () => {
    const contact = await call<CompanyAccount>('PATCH', '/settings/contact', {
      contactEmail: 'ops@example.com',
      contactPhone: '+201100000002',
    });
    expect(contact.body.data).toEqual({
      ...REAL_ACCOUNT,
      contactEmail: 'ops@example.com',
      contactPhone: '+201100000002',
    });
    const privacy = await call<CompanyAccount>('PATCH', '/settings/privacy', { hideOffers: true });
    const saved = {
      ...REAL_ACCOUNT,
      contactEmail: 'ops@example.com',
      contactPhone: '+201100000002',
      hideOffers: true,
    };
    expect(privacy.body.data).toEqual(saved);
    // the portal re-reads the account after a save: the changes stay (they used to flip back)
    expect((await call<CompanyAccount>('GET', '/me')).body.data).toEqual(saved);
    expect(realMeCalls).toBe(3);
    expect(
      (await call('PATCH', '/settings/contact', { contactEmail: 'bad', contactPhone: '1' })).status,
    ).toBe(400);
  });

  it('password: mocked; "wrong" is the wrong current password', async () => {
    const body = (current: string) => ({
      currentPassword: current,
      password: 'N3w!Password',
      confirmPassword: 'N3w!Password',
    });
    expect((await call('POST', '/settings/password', body('wrong'))).body.error?.code).toBe(
      'INVALID_CREDENTIALS',
    );
    expect((await call('POST', '/settings/password', body('old-password'))).status).toBe(200);
  });
});
