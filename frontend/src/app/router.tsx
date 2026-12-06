import type { ComponentType } from 'react';
import type { Permission } from '@mirhalgo/shared';
import { createBrowserRouter, Navigate } from 'react-router';
import { PageLoader } from '../components/layout/PageLoader';
import {
  CompanyStatusRoute,
  GuestRoute,
  HomeRedirect,
  PendingVerificationRoute,
  ProtectedRoute,
} from '../features/auth/guards';
import { COMPANY_STATUS_PAGE } from '../features/auth/roles';
import type { PortalHandle } from '../features/portal/layout/nav';
import { RootLayout } from './RootLayout';

/** Route-level code splitting (spec 8.2, 8.5): every page is its own chunk. */
const page = (load: () => Promise<{ default: ComponentType }>) => async () => ({
  Component: (await load()).default,
});

/** A portal page (customer MW_002 B9, company MW_004): lazy chunk + its title. */
const portal = (path: string, title: string, load: () => Promise<{ default: ComponentType }>) => ({
  path,
  lazy: page(load),
  handle: { title } satisfies PortalHandle,
});

type Load = () => Promise<{ default: ComponentType }>;

/**
 * The company portal pages (MW_006 §1): [path, title (`companyPortal.nav.<title>`), page,
 * the permission it needs]. A page the role cannot use redirects to the Overview.
 */
const COMPANY_SECTIONS: ReadonlyArray<
  [path: string, title: string, load: Load, permission?: Permission]
> = [
  ['overview', 'overview', () => import('../features/companyPortal/pages/OverviewPage')],
  ['requests', 'requests', () => import('../features/companyPortal/pages/RequestsPage')],
  ['offers', 'offers', () => import('../features/companyPortal/pages/OffersPage')],
  ['shipments', 'shipments', () => import('../features/companyPortal/pages/ShipmentsPage')],
  [
    'shipments/:id',
    'shipments',
    () => import('../features/companyPortal/pages/ShipmentDetailsPage'),
  ],
  [
    'competitors',
    'competitors',
    () => import('../features/companyPortal/pages/CompetitorsPage'),
    'competitors',
  ],
  ['inquiries', 'inquiries', () => import('../features/companyPortal/pages/InquiriesPage')],
  ['reviews', 'reviews', () => import('../features/companyPortal/pages/ReviewsPage')],
  ['reports', 'reports', () => import('../features/companyPortal/pages/ReportsPage'), 'reports'],
  [
    'settings/:section?',
    'settings',
    () => import('../features/companyPortal/settings/SettingsPage'),
  ],
  ['support', 'support', () => import('../features/companyPortal/pages/SupportPage')],
  ['support/tickets/:id', 'support', () => import('../features/companyPortal/pages/TicketPage')],
  [
    'notifications',
    'notifications',
    () => import('../features/companyPortal/pages/NotificationsPage'),
  ],
];

/** A company page, wrapped in its permission check when it has one. */
const companyPage = ([path, title, load, permission]: (typeof COMPANY_SECTIONS)[number]) => ({
  path,
  handle: { title } satisfies PortalHandle,
  lazy: async () => {
    const [{ default: Page }, { PermissionGate }] = await Promise.all([
      load(),
      import('../features/companyPortal/layout/CompanyLayout'),
    ]);
    return {
      Component: permission
        ? () => (
            <PermissionGate permission={permission}>
              <Page />
            </PermissionGate>
          )
        : Page,
    };
  },
});

/** Routes and access rules (spec 8.2 + MW_002 B9 + MW_004 A1). */
export const router = createBrowserRouter([
  {
    element: <RootLayout />,
    HydrateFallback: PageLoader,
    children: [
      { path: '/', lazy: page(() => import('../pages/LandingPage')) },
      {
        element: <GuestRoute />,
        children: [
          { path: '/login', lazy: page(() => import('../features/auth/pages/LoginPage')) },
          { path: '/signup', lazy: page(() => import('../features/auth/pages/SignupRolePage')) },
          {
            path: '/signup/customer',
            lazy: page(() => import('../features/auth/pages/SignupCustomerPage')),
          },
          {
            path: '/signup/company',
            lazy: page(
              () => import('../features/companyRegistration/pages/CompanyRegistrationPage'),
            ),
          },
          {
            path: '/forgot-password',
            lazy: page(() => import('../features/auth/pages/ForgotPasswordPage')),
          },
        ],
      },
      {
        path: '/signup/company/submitted',
        lazy: page(() => import('../features/companyRegistration/pages/ApplicationSubmittedPage')),
      },
      {
        element: <PendingVerificationRoute />,
        children: [
          {
            path: '/verify-email',
            lazy: page(() => import('../features/auth/pages/VerifyEmailPage')),
          },
        ],
      },
      {
        element: <ProtectedRoute />,
        children: [{ path: '/dashboard', element: <HomeRedirect /> }],
      },
      {
        // customer portal (MW_002 B9): verified customers only
        element: <ProtectedRoute allow={['customer']} />,
        children: [
          {
            path: '/app',
            lazy: async () => ({
              Component: (await import('../features/portal/layout/PortalLayout')).PortalLayout,
            }),
            children: [
              { index: true, element: <Navigate to="new-request" replace /> },
              portal(
                'new-request',
                'newRequest',
                () => import('../features/portal/requests/NewRequestPage'),
              ),
              portal(
                'new-request/success/:reference',
                'newRequest',
                () => import('../features/requests/RequestSuccessPage'),
              ),
              portal(
                'new-request/:service',
                'newRequest',
                () => import('../features/requests/RequestFormPage'),
              ),
              portal('orders', 'orders', () => import('../features/portal/orders/OrdersPage')),
              portal(
                'orders/:id',
                'portal.orders.detailTitle',
                () => import('../features/portal/orders/OrderDetailsPage'),
              ),
              portal(
                'companies',
                'companies',
                () => import('../features/portal/companies/CompaniesPage'),
              ),
              portal(
                'companies/:id',
                'portal.companies.profileTitle',
                () => import('../features/portal/companies/CompanyProfilePage'),
              ),
              portal(
                'account/:section?',
                'account',
                () => import('../features/portal/account/AccountPage'),
              ),
              portal(
                'notifications',
                'notifications',
                () => import('../features/portal/notifications/NotificationsPage'),
              ),
              portal('support', 'support', () => import('../features/portal/support/SupportPage')),
              portal(
                'support/tickets/:id',
                'portal.support.ticketTitle',
                () => import('../features/portal/support/TicketPage'),
              ),
            ],
          },
        ],
      },
      {
        // company portal (MW_004): verified companies only; approved ones get the portal,
        // every other status only the application status page
        path: '/company',
        element: <ProtectedRoute allow={['company']} />,
        children: [
          {
            element: <CompanyStatusRoute approved />,
            children: [
              { index: true, element: <Navigate to="overview" replace /> },
              {
                lazy: async () => ({
                  Component: (await import('../features/companyPortal/layout/CompanyLayout'))
                    .CompanyLayout,
                }),
                children: COMPANY_SECTIONS.map(companyPage),
              },
            ],
          },
          {
            element: <CompanyStatusRoute approved={false} />,
            children: [
              {
                path: 'application-status',
                lazy: page(() => import('../features/companyPortal/pages/ApplicationStatusPage')),
              },
            ],
          },
        ],
      },
      // MW_002 URL of the status page (bookmarks): the guards above pick the right page
      { path: '/application-status', element: <Navigate to={COMPANY_STATUS_PAGE} replace /> },
      // MW_006 §3.2: the invitee sets a password (public: the single-use token is the secret)
      {
        path: '/invitation/:token',
        lazy: page(() => import('../features/companyPortal/pages/InvitationPage')),
      },
      { path: '*', lazy: page(() => import('../pages/NotFoundPage')) },
    ],
  },
]);
