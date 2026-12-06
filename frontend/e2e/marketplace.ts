import type { Page } from '@playwright/test';
import { getResponse, type RequestHandler } from 'msw';
import { createFakeCompanyApi } from '../test/company/fakeCompanyApi';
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
    return route.fulfill({
      status: response.status,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
      body: await response.text(),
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

/** The company API (overview, requests, offers, inquiries) over the MW_004 fixtures. */
export async function mockCompanyApi(page: Page) {
  const fake = createFakeCompanyApi();
  await serve(page, fake.handlers);
  return fake;
}
