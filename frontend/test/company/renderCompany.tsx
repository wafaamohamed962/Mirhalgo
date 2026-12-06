import { StrictMode, type ReactNode } from 'react';
import { configure, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, Navigate, RouterProvider } from 'react-router';
import { setupServer } from 'msw/node';
import type { Session } from '@supabase/supabase-js';
import { vi } from 'vitest';
import { Toaster } from '../../src/components/ui/Toast';
import { AuthContext, type AuthContextValue } from '../../src/features/auth/authContext';
import {
  CompanyLayout,
  PermissionGate,
} from '../../src/features/companyPortal/layout/CompanyLayout';
import CompetitorsPage from '../../src/features/companyPortal/pages/CompetitorsPage';
import InquiriesPage from '../../src/features/companyPortal/pages/InquiriesPage';
import OffersPage from '../../src/features/companyPortal/pages/OffersPage';
import OverviewPage from '../../src/features/companyPortal/pages/OverviewPage';
import RequestsPage from '../../src/features/companyPortal/pages/RequestsPage';
import SettingsPage from '../../src/features/companyPortal/settings/SettingsPage';
import ShipmentsPage from '../../src/features/companyPortal/pages/ShipmentsPage';
import ReviewsPage from '../../src/features/companyPortal/pages/ReviewsPage';
import SupportPage from '../../src/features/companyPortal/pages/SupportPage';
import ShipmentDetailsPage from '../../src/features/companyPortal/pages/ShipmentDetailsPage';
import ReportsPage from '../../src/features/companyPortal/pages/ReportsPage';
import TicketPage from '../../src/features/companyPortal/pages/TicketPage';
import NotificationsPage from '../../src/features/companyPortal/pages/NotificationsPage';
import { createFakeCompanyApi, type FakeCompanyApi } from './fakeCompanyApi';
import { createNotificationsFake } from './fakeNotifications';
import { createReportsFake } from './fakeReports';
import { createReviewsFake } from './fakeReviews';
import { createSettingsFake } from './fakeSettings';
import { createShipmentsFake } from './fakeShipments';
import { createSupportFake } from './fakeSupport';

/*
 * Company portal test harness (MW_004 B2+, MW_005): the real layout and pages over
 * - a fake of the REAL company API (fakeCompanyApi.ts: account, dashboard, requests, offers,
 *   inquiries, competitors) and, MW_006, one fake per area (fakeShipments.ts, fakeReviews.ts,
 *   fakeReports.ts, fakeSupport.ts, fakeNotifications.ts, fakeSettings.ts) sharing its state
 *   (the member role, the orders and offers).
 * MW_006: no mocks remain in the company portal; every section uses the fake real API.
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

/** The HTTP status of a company API call as the logged-in company (server-side rules). */
export async function companyStatus(path: string, init: RequestInit = {}): Promise<number> {
  const response = await fetch(`http://api.test/api/company${path}`, {
    ...init,
    headers: { authorization: `Bearer ${ACCESS_TOKEN}`, 'content-type': 'application/json' },
  });
  return response.status;
}

const createAreas = (base: FakeCompanyApi) => ({
  shipments: createShipmentsFake(base),
  reviews: createReviewsFake(base),
  reports: createReportsFake(base),
  support: createSupportFake(base),
  notifications: createNotificationsFake(base),
  settings: createSettingsFake(base),
});
export type FakeAreas = ReturnType<typeof createAreas>;

let current: FakeCompanyApi | null = null;
let areas: FakeAreas | null = null;
/** The fake real API of the current test: its state and the client / admin helpers. */
export function fakeApi(): FakeCompanyApi {
  if (!current) throw new Error('call resetCompanyMocks() first');
  return current;
}
/** The MW_006 area fakes of the current test (state + helpers per area). */
export function fakeAreas(): FakeAreas {
  if (!areas) throw new Error('call resetCompanyMocks() first');
  return areas;
}

/** Fresh fake API + mock state for each test (call after server.listen()). */
export function resetCompanyMocks() {
  current = createFakeCompanyApi();
  areas = createAreas(current);
  server.resetHandlers(
    ...current.handlers,
    ...Object.values(areas).flatMap((area) => area.handlers),
  );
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

/** The real section pages, gated like app/router.tsx (which loads the same ones lazily). */
const PAGES: Record<string, ReactNode> = {
  overview: <OverviewPage />,
  requests: <RequestsPage />,
  offers: <OffersPage />,
  shipments: <ShipmentsPage />,
  'shipments/:id': <ShipmentDetailsPage />,
  competitors: (
    <PermissionGate permission="competitors">
      <CompetitorsPage />
    </PermissionGate>
  ),
  inquiries: <InquiriesPage />,
  reviews: <ReviewsPage />,
  reports: (
    <PermissionGate permission="reports">
      <ReportsPage />
    </PermissionGate>
  ),
  'settings/:section?': <SettingsPage />,
  support: <SupportPage />,
  'support/tickets/:id': <TicketPage />,
  notifications: <NotificationsPage />,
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
            handle: { title: section.split('/')[0] },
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
