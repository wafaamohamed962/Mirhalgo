import type { Page } from '@playwright/test';
import { getResponse, type RequestHandler } from 'msw';
import { createFakeCompanyApi } from '../test/company/fakeCompanyApi';
import { createNotificationsFake } from '../test/company/fakeNotifications';
import { createReportsFake } from '../test/company/fakeReports';
import { createReviewsFake } from '../test/company/fakeReviews';
import { createSettingsFake } from '../test/company/fakeSettings';
import { createShipmentsFake } from '../test/company/fakeShipments';
import { createSupportFake } from '../test/company/fakeSupport';
import { createOrdersApi, seedDemoOrders, type FakeOrder } from '../test/portal/fakeOrders';
import { createNotificationsApi, fakeNotificationRows } from '../test/portal/fakeNotifications';
import {
  createDirectoryApi,
  fakeDirectoryCompanies,
  fakeDirectoryReviews,
} from '../test/portal/fakeDirectory';

/*
 * MW_005: the real marketplace API in the browser tests. The same fakes as the unit tests
 * (test/company/fakeCompanyApi.ts, test/portal/fakeOrders.ts) answer through Playwright's
 * routing, so the E2E and the unit tests agree on the contract. Requests they do not handle
 * fall through to the other mocks (mockPortalApi, mockMeApi…). Register this LAST: the most
 * recently added route runs first.
 */

async function serve(page: Page, handlers: RequestHandler[]) {
  await page.context().route('http://api.test/api/**', async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fallback();
    const response = await getResponse(
      handlers,
      new Request(request.url(), {
        method: request.method(),
        headers: request.headers(),
        body: ['GET', 'HEAD'].includes(request.method()) ? undefined : request.postDataBuffer(),
      }),
    );
    if (!response) return route.fallback();
    // keep the fake's content type and bytes (JSON, or the reports' CSV with its BOM)
    const headers: Record<string, string> = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
      'access-control-expose-headers': 'content-disposition',
    };
    const disposition = response.headers.get('content-disposition');
    if (disposition) headers['content-disposition'] = disposition;
    return route.fulfill({
      status: response.status,
      contentType: response.headers.get('content-type') ?? 'application/json',
      headers,
      body: Buffer.from(await response.arrayBuffer()),
    });
  });
}

/**
 * The client's My Orders with the 12 demo orders (MG1001 … MG1012), their notifications
 * (MW_006 §9: 3 unread) and the companies directory (MW_006 §6.2). Returns the live orders.
 */
export async function mockOrdersApi(page: Page) {
  const orders: Record<string, FakeOrder> = {};
  seedDemoOrders(orders);
  const notifications = { rows: fakeNotificationRows() };
  const directory = { companies: fakeDirectoryCompanies(), reviews: fakeDirectoryReviews() };
  await serve(page, [
    ...createOrdersApi(orders),
    ...createNotificationsApi(notifications),
    ...createDirectoryApi(directory),
  ]);
  return orders;
}

/**
 * The company API over the MW_004 fixtures: overview, requests, offers, inquiries, competitors
 * and, MW_006, one fake per area (shipments, reviews, reports, support, notifications,
 * settings + team) sharing the base fake's state, like the unit-test harness (renderCompany).
 * `areas` gives each area's state and helpers (e.g. to add notifications before a test).
 */
export async function mockCompanyApi(page: Page) {
  const fake = createFakeCompanyApi();
  const areas = {
    shipments: createShipmentsFake(fake),
    reviews: createReviewsFake(fake),
    reports: createReportsFake(fake),
    support: createSupportFake(fake),
    notifications: createNotificationsFake(fake),
    settings: createSettingsFake(fake),
  };
  await serve(page, [...fake.handlers, ...Object.values(areas).flatMap((area) => area.handlers)]);
  return Object.assign(fake, { areas });
}
