import { StrictMode, type ReactNode } from 'react';
import { configure, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, Navigate, RouterProvider } from 'react-router';
import { getResponse } from 'msw';
import { setupServer } from 'msw/node';
import type { Session } from '@supabase/supabase-js';
import { vi } from 'vitest';
import { Toaster } from '../../src/components/ui/Toast';
import { AuthContext, type AuthContextValue } from '../../src/features/auth/authContext';
import { CompanyLayout } from '../../src/features/companyPortal/layout/CompanyLayout';
import CompetitorsPage from '../../src/features/companyPortal/pages/CompetitorsPage';
import InquiriesPage from '../../src/features/companyPortal/pages/InquiriesPage';
import OffersPage from '../../src/features/companyPortal/pages/OffersPage';
import OverviewPage from '../../src/features/companyPortal/pages/OverviewPage';
import RequestsPage from '../../src/features/companyPortal/pages/RequestsPage';
import SettingsPage from '../../src/features/companyPortal/pages/SettingsPage';
import { createCompanyStore, type KeyValueStorage } from '../../src/mocks/company/db';
import { createCompanyHandlers } from '../../src/mocks/company/handlers';
import { createFakeCompanyApi, type FakeCompanyApi } from './fakeCompanyApi';

/*
 * Company portal test harness (MW_004 B2+, MW_005): the real layout and pages over
 * - a fake of the REAL company API (fakeCompanyApi.ts: dashboard, requests, offers, inquiries),
 * - the mocks that stay in the app for the out-of-scope parts (competitors, settings saves),
 * like the customer portal's renderPortal.
 */

export const ACCOUNT_ID = 'company-a';

// The company UI tests are long flows (modals, typing, submit, cache refresh). Under the full
// parallel run the 1 s default wait was too short (flaky); this applies to the company test
// files only (each test file has its own module scope).
configure({ asyncUtilTimeout: 5000 });
export const server = setupServer();

const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
/** A JWT-shaped token: the mock reads `sub` and the role (no signature check). */
const ACCESS_TOKEN = [
  b64({ alg: 'none' }),
  b64({ sub: ACCOUNT_ID, email: 'demo.company@mirhalgo.com', app_metadata: { role: 'company' } }),
  'sig',
].join('.');

/** Calls the company API (fake + mocks) as the logged-in company (to prepare a test's state). */
export async function companyFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`http://api.test/api/company${path}`, {
    ...init,
    headers: { authorization: `Bearer ${ACCESS_TOKEN}`, 'content-type': 'application/json' },
  });
  return ((await response.json()) as { data: T }).data;
}

/** In-memory localStorage stand-in for the mock state (the page's localStorage stays free). */
export function memoryStorage(): KeyValueStorage {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

let current: FakeCompanyApi | null = null;
/** The fake real API of the current test: its state and the client / admin helpers. */
export function fakeApi(): FakeCompanyApi {
  if (!current) throw new Error('call resetCompanyMocks() first');
  return current;
}

/**
 * The company mocks read the real account with msw bypass(), which skips every handler (it
 * would go to the network). In tests the fake real API answers that one call directly, like
 * the backend behind the service worker would.
 */
let wrappedFetch: typeof fetch | null = null;
function answerBypassedAccount() {
  if (globalThis.fetch === wrappedFetch) return;
  const next = globalThis.fetch;
  wrappedFetch = (input, init) => {
    if (
      input instanceof Request &&
      (input.headers.get('accept') ?? '').includes('msw/passthrough')
    ) {
      if (new URL(input.url).pathname.endsWith('/api/company/me')) {
        const authorization = input.headers.get('authorization') ?? '';
        return getResponse(
          fakeApi().handlers,
          new Request(input.url, { headers: { authorization } }),
        ).then((response) => response ?? new Response(null, { status: 404 }));
      }
    }
    return next(input, init);
  };
  globalThis.fetch = wrappedFetch;
}

/** Fresh fake API + mock state for each test (call after server.listen()). */
export function resetCompanyMocks() {
  current = createFakeCompanyApi();
  // like the browser: the app's mocks (service worker) first, the real API (the fake) behind
  server.resetHandlers(
    ...createCompanyHandlers(createCompanyStore(memoryStorage()), { latency: 0 }),
    ...current.handlers,
  );
  answerBypassedAccount();
}

/** A stored supabase-js session, so apiRequest sends the company's Bearer token. */
function seedSession() {
  localStorage.setItem(
    'mirhalgo.auth',
    JSON.stringify({
      access_token: ACCESS_TOKEN,
      refresh_token: 'test-refresh-token',
      token_type: 'bearer',
      expires_in: 86_400,
      expires_at: Math.floor(Date.now() / 1000) + 86_400,
      user: { id: ACCOUNT_ID, aud: 'authenticated', email: 'demo.company@mirhalgo.com' },
    }),
  );
}

export const signOut = vi.fn(async () => {});

const company: AuthContextValue = {
  session: { user: { id: ACCOUNT_ID, email_confirmed_at: 'now' } } as unknown as Session,
  loading: false,
  isVerified: true,
  role: 'company',
  companyStatus: 'approved',
  signIn: async () => {},
  signOut,
  signedOut: false,
};

/** The real section pages (app/router.tsx loads the same ones lazily). */
const PAGES: Record<string, ReactNode> = {
  overview: <OverviewPage />,
  requests: <RequestsPage />,
  offers: <OffersPage />,
  competitors: <CompetitorsPage />,
  inquiries: <InquiriesPage />,
  settings: <SettingsPage />,
};

/** The company portal at `path`; `pages` can replace a section's page (e.g. a lone modal). */
export function renderCompany(path: string, pages: Record<string, ReactNode> = {}) {
  seedSession();
  const router = createMemoryRouter(
    [
      {
        path: '/company',
        element: <CompanyLayout />,
        children: [
          { index: true, element: <Navigate to="overview" replace /> },
          ...Object.keys(PAGES).map((section) => ({
            path: section,
            element: pages[section] ?? PAGES[section],
            handle: { title: section },
          })),
        ],
      },
    ],
    { initialEntries: [path] },
  );
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <AuthContext.Provider value={company}>
          <RouterProvider router={router} />
          <Toaster />
        </AuthContext.Provider>
      </QueryClientProvider>
    </StrictMode>,
  );
  return router;
}
