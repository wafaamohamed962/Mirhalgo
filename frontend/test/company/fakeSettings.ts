import type { RequestHandler } from 'msw';
import type { FakeCompanyApi } from './fakeCompanyApi';

/*
 * Test-only stand-in for the REAL company API: settings (MW_006 §8): profile, services, documents, account, contact, team, notification preferences, privacy, billing, deactivate.
 * Uses fakeKit.ts (companyRoute = membership + permission check, ok / fail, formOf).
 */
export function createSettingsFake(base: FakeCompanyApi) {
  void base;
  const state = {};
  const handlers: RequestHandler[] = [];
  const helpers = {};
  return { state, handlers, helpers };
}
