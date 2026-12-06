import type { RequestHandler } from 'msw';
import type { FakeCompanyApi } from './fakeCompanyApi';

/*
 * Test-only stand-in for the REAL company API: shipments (MW_006 §4): list, details, milestone updates, documents.
 * Uses fakeKit.ts (companyRoute = membership + permission check, ok / fail, formOf).
 */
export function createShipmentsFake(base: FakeCompanyApi) {
  void base;
  const state = {};
  const handlers: RequestHandler[] = [];
  const helpers = {};
  return { state, handlers, helpers };
}
