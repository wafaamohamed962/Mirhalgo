import { screen, waitFor, within } from '@testing-library/react';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { MemberRole } from '@mirhalgo/shared';
import { fakeApi, renderCompany, resetCompanyMocks, server } from './renderCompany';

/*
 * MW_006 §3.1: what each member role sees, and what the server refuses. Items a role cannot
 * use are hidden and their routes are blocked (→ Overview); the API answers 403 regardless of
 * the UI. Per-tab Settings rules: settings.test.tsx; review replies: reviews.test.tsx.
 */

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  resetCompanyMocks();
  localStorage.clear();
});

const sidebar = () => within(screen.getAllByRole('navigation', { name: 'Company portal' })[0]!);

const ALL = [
  'Overview',
  'Available requests',
  'Our submitted offers',
  'Shipments',
  'Competitor offers',
  'Client inquiries',
  'Reviews',
  'Reports',
  'Account settings',
  'Help & Support',
];

/** The sidebar sections, by their visible label (the badge text follows some of them). */
async function sections() {
  await sidebar().findByRole('link', { name: /Shipments/ });
  return sidebar()
    .getAllByRole('link')
    .map((link) => ALL.find((label) => link.textContent?.startsWith(label)));
}

/** A company API call with the test company's token (the fake reads `sub` and the role). */
async function status(path: string) {
  const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const token = [b64({}), b64({ sub: 'company-a', app_metadata: { role: 'company' } }), 's'].join(
    '.',
  );
  const response = await fetch(`http://api.test/api/company${path}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  return response.status;
}

describe('roles (MW_006 §3.1)', { timeout: 20_000 }, () => {
  it.each<[MemberRole, string[]]>([
    ['owner', ALL],
    ['manager', ALL],
    ['agent', ALL.filter((label) => label !== 'Competitor offers' && label !== 'Reports')],
  ])('%s: the sidebar shows only the sections the role can use', async (role, expected) => {
    fakeApi().helpers.setRole(role);
    renderCompany('/company/overview');
    expect(await sections()).toEqual(expected);
  });

  it.each(['/company/competitors', '/company/reports'])(
    'an agent opening %s directly lands on the Overview',
    async (path) => {
      fakeApi().helpers.setRole('agent');
      const router = renderCompany(path);
      await waitFor(() => expect(router.state.location.pathname).toBe('/company/overview'));
      expect(await screen.findByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
    },
  );

  it('a manager opens Competitor offers (no redirect)', async () => {
    fakeApi().helpers.setRole('manager');
    const router = renderCompany('/company/competitors');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Competitor offers' }),
    ).toBeVisible();
    expect(router.state.location.pathname).toBe('/company/competitors');
  });

  it('the server refuses what the role cannot do, whatever the UI shows', async () => {
    fakeApi().helpers.setRole('agent');
    expect(await status('/competitors')).toBe(403);
    expect(await status('/offers')).toBe(200); // `work` stays allowed
    fakeApi().helpers.setRole('manager');
    expect(await status('/competitors')).toBe(200);
  });
});
