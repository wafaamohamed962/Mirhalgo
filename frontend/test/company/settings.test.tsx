import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  companyStatus,
  fakeApi,
  fakeAreas,
  renderCompany,
  resetCompanyMocks,
  server,
  signOut,
} from './renderCompany';

/*
 * Settings (MW_006 §8) over the fake real API (fakeSettings.ts): which tabs each role sees,
 * the read-only view, one Save per tab, and the server rules behind them. The Team tab:
 * team.test.tsx.
 */

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  resetCompanyMocks();
  localStorage.clear();
  signOut.mockClear();
});

const settings = () => fakeAreas().settings;
const main = () => within(screen.getByRole('main'));
const tabs = async () =>
  within(await main().findByRole('navigation', { name: 'Settings section' }))
    .getAllByRole('link')
    .map((a) => a.textContent);
const send = (path: string, method: string, body: object) =>
  companyStatus(path, { method, body: JSON.stringify(body) });

const ALL_TABS = [
  'Company profile',
  'Services & coverage',
  'Documents',
  'Account & login',
  'Contact details',
  'Team',
  'Notifications',
  'Privacy',
  'Offer submission',
  'Preferences',
  'Billing',
  'Danger zone',
];

describe('settings tabs per role (§8, §3.1)', { timeout: 20_000 }, () => {
  it('the owner sees every tab; /company/settings opens the first one', async () => {
    const router = renderCompany('/company/settings');
    await waitFor(() => expect(router.state.location.pathname).toBe('/company/settings/profile'));
    expect(await tabs()).toEqual(ALL_TABS);
  });

  it('a manager has no Team, Billing or Danger zone; their URLs redirect', async () => {
    fakeApi().helpers.setRole('manager');
    const router = renderCompany('/company/settings/team');
    await waitFor(() => expect(router.state.location.pathname).toBe('/company/settings/profile'));
    expect(await tabs()).toEqual(
      ALL_TABS.filter((t) => !['Team', 'Billing', 'Danger zone'].includes(t)),
    );
    expect(await companyStatus('/team')).toBe(403);
    expect(await companyStatus('/billing/profile')).toBe(403);
  });

  it('an agent reads the company profile but cannot change it (UI and server)', async () => {
    fakeApi().helpers.setRole('agent');
    renderCompany('/company/settings/profile');
    expect(
      await main().findByText('Your role can view this section but not change it.'),
    ).toBeVisible();
    expect(main().getByLabelText(/Display name/)).toBeDisabled();
    expect(main().queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(await companyStatus('/profile')).toBe(200);
    expect(await send('/profile', 'PATCH', { displayName: 'Changed' })).toBe(403);
    expect(await send('/settings/privacy', 'PATCH', { hideOffers: true })).toBe(403);
  });
});

describe('company tabs (§8.1, §8.5, §8.7)', { timeout: 20_000 }, () => {
  it('profile: the legal data is locked; Save is enabled only after a change', async () => {
    const user = userEvent.setup();
    renderCompany('/company/settings/profile');
    const name = await main().findByLabelText(/Display name/);
    expect(main().getByText('Golden Carrier for Shipping')).toBeVisible();
    expect(main().getByText('9990000001')).toBeVisible();
    const save = main().getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();

    await user.clear(name);
    await user.type(name, 'Golden Carrier Express');
    expect(save).toBeEnabled();
    await user.click(save);
    expect(await screen.findByText('Changes saved.')).toBeVisible();
    expect(settings().state.profile.displayName).toBe('Golden Carrier Express');
    await waitFor(() => expect(main().getByRole('button', { name: 'Save' })).toBeDisabled());
  });

  it('profile: an invalid value is shown on its field and nothing is sent', async () => {
    const user = userEvent.setup();
    renderCompany('/company/settings/profile');
    const name = await main().findByLabelText(/Display name/);
    await user.clear(name);
    await user.type(name, 'G');
    await user.click(main().getByRole('button', { name: 'Save' }));
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(settings().state.profile.displayName).toBe('Golden Carrier');
  });

  it('contact: the operations email is saved', async () => {
    const user = userEvent.setup();
    renderCompany('/company/settings/contact');
    const ops = await main().findByLabelText(/Operations email/);
    await user.type(ops, 'ops@golden-carrier.test');
    await user.click(main().getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Changes saved.')).toBeVisible();
    expect(settings().state.contact).toMatchObject({
      contactEmail: 'demo.company@mirhalgo.com',
      operationsEmail: 'ops@golden-carrier.test',
    });
  });

  it('privacy: hiding our offers saves at once', async () => {
    const user = userEvent.setup();
    renderCompany('/company/settings/privacy');
    const hide = await main().findByRole('switch', {
      name: 'Hide our offers from competitor companies',
    });
    expect(hide).not.toBeChecked();
    await user.click(hide);
    await waitFor(() => expect(fakeApi().state.hideOffers).toBe(true));
    await waitFor(() => expect(hide).toBeChecked());
  });

  it('offer submission is read-only and shows the suspension', async () => {
    fakeApi().helpers.setOfferSubmission('suspended');
    renderCompany('/company/settings/submission');
    expect(await main().findByText('Suspended')).toBeVisible();
    expect(main().getByText('Set by MirhalGo; it cannot be changed here.')).toBeVisible();
  });
});

describe('member tabs (§8.8)', { timeout: 20_000 }, () => {
  it('notification preferences per event and channel, and the daily summary', async () => {
    const user = userEvent.setup();
    renderCompany('/company/settings/notifications');
    const email = await main().findByRole('checkbox', { name: 'New matching request — Email' });
    expect(email).toBeChecked();
    await user.click(email);
    await user.click(
      main().getByRole('switch', {
        name: 'Daily summary email of new matching requests (instead of one email each)',
      }),
    );
    await user.click(main().getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Changes saved.')).toBeVisible();
    expect(settings().state.preferences.events.request_matched).toEqual({
      inApp: true,
      email: false,
    });
    expect(settings().state.preferences.dailySummary).toBe(true);
    expect(settings().state.preferences.events.offer_accepted).toEqual({
      inApp: true,
      email: true,
    });
  });

  it('an agent manages their own notification preferences too', async () => {
    fakeApi().helpers.setRole('agent');
    expect(await send('/settings/notifications', 'PATCH', { events: {}, dailySummary: true })).toBe(
      200,
    );
  });
});

describe('owner tabs (§8.11, §8.12)', { timeout: 20_000 }, () => {
  it('billing: no invoices yet; the billing profile is saved', async () => {
    const user = userEvent.setup();
    renderCompany('/company/settings/billing');
    expect(await main().findByText('No invoices yet')).toBeVisible();
    expect(
      main().getByText('Coming soon. No card or bank details are collected now.'),
    ).toBeVisible();
    await user.type(main().getByLabelText(/Legal billing name/), 'Golden Carrier for Shipping');
    await user.type(main().getByLabelText(/Billing email/), 'billing@golden-carrier.test');
    await user.type(main().getByLabelText(/Billing address/), '12 Makram Ebeid St., Cairo');
    await user.click(main().getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Changes saved.')).toBeVisible();
    expect(settings().state.billing).toMatchObject({
      legalName: 'Golden Carrier for Shipping',
      email: 'billing@golden-carrier.test',
    });
  });

  it('danger zone: refused while a shipment is active, then deactivates and signs out', async () => {
    const user = userEvent.setup();
    renderCompany('/company/settings/danger');
    const deactivate = async (name: string, password: string) => {
      const nameField = await main().findByLabelText(/Type the company name/);
      await user.clear(nameField);
      await user.type(nameField, name);
      const passwordField = main().getByLabelText(/Current password/);
      await user.clear(passwordField);
      await user.type(passwordField, password);
      await user.click(main().getByRole('button', { name: 'Deactivate account' }));
      const dialog = screen.getByRole('dialog', { name: 'Deactivate the company account?' });
      await user.click(within(dialog).getByRole('button', { name: 'Deactivate account' }));
    };

    await deactivate('Another company', 'Secret123!');
    expect(await screen.findByText('The company name does not match.')).toBeVisible();

    await deactivate('Golden Carrier for Shipping', 'Secret123!');
    expect(await screen.findByText('Finish the active shipments first.')).toBeVisible();
    expect(settings().state.deactivated).toBe(false);

    settings().helpers.finishShipments();
    await deactivate('golden carrier for shipping', 'Secret123!');
    expect(await screen.findByText('Company account deactivated.')).toBeVisible();
    expect(settings().state.deactivated).toBe(true);
    await waitFor(() => expect(signOut).toHaveBeenCalled());
  });
});
