import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { EMAIL_CODE, TAKEN_PHONE } from './fakeSettings';
import { fakeApi, fakeAreas, renderCompany, resetCompanyMocks, server } from './renderCompany';

/*
 * Settings → Account & login (MW_006 §8.4, every member, their own account) and Preferences
 * (§8.10) over the fake real API (fakeSettings.ts; the preferences GET is the base fake's).
 * The member's password is "Secret123!"; the email-change code is EMAIL_CODE.
 */

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  resetCompanyMocks();
  localStorage.clear();
});

const settings = () => fakeAreas().settings;
const main = () => within(screen.getByRole('main'));
const PASSWORD = 'Secret123!';
/** A card of the tab, by its title. */
const card = async (title: string) =>
  within(
    (await main().findByRole('heading', { level: 2, name: title })).parentElement!.parentElement!,
  );

describe('account & login (§8.4)', { timeout: 20_000 }, () => {
  it('changes the name', async () => {
    const user = userEvent.setup();
    renderCompany('/company/settings/account');
    const name = await card('Name');
    const first = name.getByLabelText(/First name/);
    expect(first).toHaveValue('Omar');
    await user.clear(first);
    await user.type(first, 'Omran');
    await user.click(name.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Changes saved.')).toBeVisible();
    expect(settings().state.account.firstName).toBe('Omran');
  });

  it('changes the login email with the password and a code sent to the new address', async () => {
    const user = userEvent.setup();
    renderCompany('/company/settings/account');
    const email = await card('Login email');
    expect(email.getByText('demo.company@mirhalgo.com')).toBeVisible();

    await user.type(email.getByLabelText(/New email/), 'new@golden-carrier.test');
    await user.type(email.getByLabelText(/Current password/), 'NotMine1!');
    await user.click(email.getByRole('button', { name: 'Send code' }));
    expect(await screen.findByText('Invalid email/phone or password')).toBeVisible();
    expect(settings().state.account.pendingEmail).toBeNull();

    await user.clear(email.getByLabelText(/Current password/));
    await user.type(email.getByLabelText(/Current password/), PASSWORD);
    await user.click(email.getByRole('button', { name: 'Send code' }));
    expect(await screen.findByText('Code sent to the new email.')).toBeVisible();
    expect(await email.findByText('Enter the code sent to new@golden-carrier.test.')).toBeVisible();

    const confirm = email.getByRole('button', { name: 'Confirm new email' });
    expect(confirm).toBeDisabled();
    await user.click(email.getByRole('textbox', { name: 'Digit 1 of 6' }));
    await user.keyboard('000000');
    await user.click(confirm);
    expect(await screen.findByText('The code is incorrect.')).toBeVisible();

    await user.click(email.getByRole('textbox', { name: 'Digit 1 of 6' }));
    await user.keyboard(EMAIL_CODE);
    await user.click(confirm);
    expect(await screen.findByText('Login email changed.')).toBeVisible();
    expect(await email.findByText('new@golden-carrier.test')).toBeVisible();
    expect(settings().state.account).toMatchObject({
      email: 'new@golden-carrier.test',
      pendingEmail: null,
    });
  });

  it('an email that already has an account is refused', async () => {
    const user = userEvent.setup();
    renderCompany('/company/settings/account');
    const email = await card('Login email');
    await user.type(email.getByLabelText(/New email/), 'client@example.com');
    await user.type(email.getByLabelText(/Current password/), PASSWORD);
    await user.click(email.getByRole('button', { name: 'Send code' }));
    expect(await screen.findByText('This email already has an account.')).toBeVisible();
  });

  it('changes the phone with the password; a number of another account is refused', async () => {
    const user = userEvent.setup();
    renderCompany('/company/settings/account');
    const phone = await card('Phone number');
    const number = phone.getByLabelText(/^Phone number/);
    await user.clear(number);
    await user.type(number, TAKEN_PHONE.replace('+20', '0'));
    await user.type(phone.getByLabelText(/Current password/), PASSWORD);
    await user.click(phone.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('This phone number already has an account.')).toBeVisible();

    await user.clear(number);
    await user.type(number, '01033334445');
    await user.click(phone.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Changes saved.')).toBeVisible();
    expect(settings().state.account.phone).toBe('+201033334445');
  });

  it('changes the password: checked on the form, and other sessions are signed out', async () => {
    const user = userEvent.setup();
    renderCompany('/company/settings/account');
    const sessions = await card('Active sessions');
    expect(await sessions.findByText(/Safari · iPhone/)).toBeVisible();

    const form = await card('Password');
    await user.type(form.getByLabelText(/^Current password/), PASSWORD);
    await user.type(form.getByLabelText(/^New password/), 'NewSecret456!');
    await user.type(form.getByLabelText(/^Confirm new password/), 'NewSecret457!');
    await user.click(form.getByRole('button', { name: 'Change password' }));
    expect(await form.findByText("Passwords don't match")).toBeVisible();
    expect(settings().state.password).toBe(PASSWORD);

    await user.clear(form.getByLabelText(/^Confirm new password/));
    await user.type(form.getByLabelText(/^Confirm new password/), 'NewSecret456!');
    await user.click(form.getByRole('button', { name: 'Change password' }));
    expect(
      await screen.findByText('Password changed. Other sessions were signed out.'),
    ).toBeVisible();
    expect(settings().state.password).toBe('NewSecret456!');
    await waitFor(() => expect(sessions.queryByText(/Safari · iPhone/)).not.toBeInTheDocument());
    expect(sessions.getByText(/Chrome · Windows/)).toBeVisible();
  });

  it('sessions: this device is marked; another one is signed out; the login history', async () => {
    const user = userEvent.setup();
    renderCompany('/company/settings/account');
    const sessions = await card('Active sessions');
    const current = (await sessions.findByText(/Chrome · Windows/)).closest('li')!;
    expect(within(current).getByText('This device')).toBeVisible();
    expect(within(current).queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument();

    const other = sessions.getByText(/Safari · iPhone/).closest('li')!;
    await user.click(within(other).getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText('Session signed out.')).toBeVisible();
    await waitFor(() => expect(sessions.queryByText(/Safari · iPhone/)).not.toBeInTheDocument());
    expect(settings().state.sessions).toHaveLength(1);

    const logins = await card('Login history (last 20)');
    expect(logins.getAllByRole('row').map((r) => r.lastElementChild?.textContent)).toEqual([
      'Result',
      'Failed',
      'Success',
    ]);
  });

  it('"Sign out of all other devices"; an agent manages their own account too', async () => {
    const user = userEvent.setup();
    fakeApi().helpers.setRole('agent');
    renderCompany('/company/settings/account');
    const sessions = await card('Active sessions');
    await sessions.findByText(/Safari · iPhone/);
    await user.click(sessions.getByRole('button', { name: 'Sign out of all other devices' }));
    expect(await screen.findByText('Other devices signed out.')).toBeVisible();
    expect(settings().state.sessions.map((s) => s.current)).toEqual([true]);
  });
});

describe('preferences and quick replies (§8.10)', { timeout: 20_000 }, () => {
  it('saves the default currency and offer validity', async () => {
    const user = userEvent.setup();
    renderCompany('/company/settings/preferences');
    const currency = await main().findByLabelText('Default currency for offers');
    expect(currency).toHaveValue('EGP');
    await user.selectOptions(currency, 'USD');
    const validity = main().getByLabelText(/Default offer validity/);
    await user.clear(validity);
    await user.type(validity, '14');
    expect(validity).toHaveValue(14);
    await user.click(main().getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(fakeApi().state.preferences).toEqual({
        language: 'ar',
        defaultCurrency: 'USD',
        defaultValidityDays: 14,
      }),
    );
  });

  it('offer validity: clamped to 1–60 on blur and on save, empty falls back', async () => {
    const user = userEvent.setup();
    renderCompany('/company/settings/preferences');
    const validity = await main().findByLabelText(/Default offer validity/);
    // empty while typing, then back to the last valid value on blur
    await user.clear(validity);
    expect(validity).toHaveValue(null);
    await user.tab();
    expect(validity).toHaveValue(7);
    // over the maximum → 60 on blur
    await user.clear(validity);
    await user.type(validity, '99');
    expect(validity).toHaveValue(99);
    await user.tab();
    expect(validity).toHaveValue(60);
    // below the minimum, saved without a blur → 1
    await user.clear(validity);
    await user.type(validity, '0');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(fakeApi().state.preferences?.defaultValidityDays).toBe(1));
  });

  it('quick replies: a template needs a title and 10 characters; added and removed', async () => {
    const user = userEvent.setup();
    renderCompany('/company/settings/preferences');
    await user.click(await main().findByRole('button', { name: 'Add template' }));
    const invalid = 'Every template needs a title and at least 10 characters of text.';
    expect(main().getByText(invalid)).toBeVisible();
    await user.click(main().getByRole('button', { name: 'Save' }));
    expect(fakeApi().state.quickReplies).toEqual([]);

    await user.type(main().getByLabelText('Title'), 'Price includes customs');
    await user.type(main().getByLabelText('Text'), 'Our price includes customs clearance fees.');
    expect(main().queryByText(invalid)).not.toBeInTheDocument();
    await user.click(main().getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Changes saved.')).toBeVisible();
    expect(fakeApi().state.quickReplies).toEqual([
      {
        id: 'qr-1',
        title: 'Price includes customs',
        text: 'Our price includes customs clearance fees.',
      },
    ]);

    await user.click(await main().findByRole('button', { name: 'Remove template' }));
    await user.click(main().getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fakeApi().state.quickReplies).toEqual([]));
  });
});
