import type { RequestHandler } from 'msw';
import type { FakeCompanyApi } from './fakeCompanyApi';

/*
 * Test-only stand-in for the REAL company API: company notifications (MW_006 §9): GET /api/notifications, POST /api/notifications/read.
 * Uses fakeKit.ts (companyRoute = membership + permission check, ok / fail, formOf).
 */
export function createNotificationsFake(base: FakeCompanyApi) {
  void base;
  const state = {};
  const handlers: RequestHandler[] = [];
  const helpers = {};
  return { state, handlers, helpers };
}
