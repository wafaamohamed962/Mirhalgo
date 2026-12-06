import type { RequestHandler } from 'msw';
import type { FakeCompanyApi } from './fakeCompanyApi';

/*
 * Test-only stand-in for the REAL company API: reviews (MW_006 §6.2): list + header, reply once, edit within 24 h, report.
 * Uses fakeKit.ts (companyRoute = membership + permission check, ok / fail, formOf).
 */
export function createReviewsFake(base: FakeCompanyApi) {
  void base;
  const state = {};
  const handlers: RequestHandler[] = [];
  const helpers = {};
  return { state, handlers, helpers };
}
