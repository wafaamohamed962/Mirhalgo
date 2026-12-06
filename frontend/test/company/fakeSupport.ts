import type { RequestHandler } from 'msw';
import type { FakeCompanyApi } from './fakeCompanyApi';

/*
 * Test-only stand-in for the REAL company API: support tickets (MW_006 §10): list, details, new ticket, messages.
 * Uses fakeKit.ts (companyRoute = membership + permission check, ok / fail, formOf).
 */
export function createSupportFake(base: FakeCompanyApi) {
  void base;
  const state = {};
  const handlers: RequestHandler[] = [];
  const helpers = {};
  return { state, handlers, helpers };
}
