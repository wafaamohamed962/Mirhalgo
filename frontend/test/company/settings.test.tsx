import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { flags } from '../../src/lib/env';
import type { CompanyAccount } from '@mirhalgo/shared';
import { companyFetch, fakeApi, renderCompany, resetCompanyMocks, server } from './renderCompany';

/*
 * Account settings (MW_004 spec B9, MW_005 plan Q2 + Q3): the identity and the submission
 * status come from the real API; the saves stay mocked (kept per account and applied over the
 * real account); without mocks they are not offered; no demo tools any more.
 */

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  resetCompanyMocks();
  localStorage.clear();
});

const block = async (name: string) =>
  within(await screen.findByRole('region', { name }, { timeout: 5000 }));

describe('Account settings', { timeout: 20_000 }, () => {
  it('company data: legal name and activity read-only; contact email / phone validated and saved', async () => {
    const user = userEvent.setup();
    renderCompany('/company/settings');
    const company = await block('Company data');
    expect(company.getByText('أليكس إكسبريس للشحن الدولي واللوجستيات')).toBeInTheDocument();
    expect(
      company.getByText('International shipping (shipping & customs clearance)'),
    ).toBeInTheDocument();
    const email = company.getByLabelText(/Contact email/);
    expect(email).toHaveValue('demo.company@mirhalgo.com');

    await user.clear(email);
    await user.type(email, 'not-an-email');
    await user.click(company.getByRole('button', { name: 'Save' }));
    expect(await company.findByText('Enter a valid email address')).toBeInTheDocument();

    await user.clear(email);
    await user.type(email, 'ops@alex.example');
    await user.click(company.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('The contact details were saved.')).toBeInTheDocument();
    expect(email).toHaveValue('ops@alex.example');
    // mocked save (plan Q2), kept for this account: the account read after it shows the change
    // (it used to flip back to the real value); the login email is never changed
    const account = await companyFetch<CompanyAccount>('/me');
    expect([account.contactEmail, account.email]).toEqual([
      'ops@alex.example',
      'demo.company@mirhalgo.com',
    ]);
  });

  it('offer privacy: the switch saves and shows a toast', async () => {
    const user = userEvent.setup();
    renderCompany('/company/settings');
    const privacy = await block('Offer privacy');
    expect(
      privacy.getByText(/stay fully visible to the platform administration and the client/),
    ).toBeInTheDocument();
    await user.click(
      privacy.getByRole('switch', { name: 'Hide our offers from competitor companies' }),
    );
    expect(
      await screen.findByText('Your offers are now hidden from competitor companies.'),
    ).toBeInTheDocument();
    await waitFor(() => expect(privacy.getByRole('switch')).toBeChecked());
    // the page re-reads the account after the save: the switch must not flip back (review fix)
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(privacy.getByRole('switch')).toBeChecked();
  });

  it('without mocks the mocked saves are not offered (they would fail): a note instead', async () => {
    flags.useMocks = false;
    onTestFinished(() => {
      flags.useMocks = true;
    });
    renderCompany('/company/settings');
    expect(await block('Offer submission status')).toBeTruthy();
    expect(screen.getByText(/coming soon/)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Offer privacy' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change password' })).not.toBeInTheDocument();
  });

  it('offer submission status: read-only, from the real account (set with approve-company)', async () => {
    fakeApi().helpers.setOfferSubmission('suspended');
    renderCompany('/company/settings');
    const status = await block('Offer submission status');
    expect(await status.findByText('Suspended')).toBeInTheDocument();
    expect(status.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('no demo tools: no reset and no suspension switch', async () => {
    renderCompany('/company/settings');
    expect(await screen.findByRole('region', { name: 'Password' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Demo tools' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reset demo data' })).not.toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: /Simulate/ })).not.toBeInTheDocument();
  });

  it('password: current + new + confirm, the sign-up policy; a wrong current password fails', async () => {
    const user = userEvent.setup();
    renderCompany('/company/settings');
    const password = await block('Password');
    await user.type(password.getByLabelText(/^Current password/), 'wrong');
    await user.type(password.getByLabelText(/^New password/), 'short');
    await user.type(password.getByLabelText(/^Confirm the new password/), 'short');
    await user.click(password.getByRole('button', { name: 'Change password' }));
    expect(await password.findAllByText(/at least 8 characters|8 characters/)).not.toHaveLength(0);

    await user.clear(password.getByLabelText(/^New password/));
    await user.type(password.getByLabelText(/^New password/), 'N3w!Password');
    await user.clear(password.getByLabelText(/^Confirm the new password/));
    await user.type(password.getByLabelText(/^Confirm the new password/), 'N3w!Password');
    await user.click(password.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText('Invalid email/phone or password')).toBeInTheDocument();

    await user.clear(password.getByLabelText(/^Current password/));
    await user.type(password.getByLabelText(/^Current password/), 'old-password');
    await user.click(password.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText('The password was changed.')).toBeInTheDocument();
    await waitFor(() => expect(password.getByLabelText(/^Current password/)).toHaveValue(''));
  });
});
