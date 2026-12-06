import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MEMBER_IDS } from './fakeSettings';
import {
  companyStatus,
  fakeApi,
  fakeAreas,
  renderCompany,
  resetCompanyMocks,
  server,
} from './renderCompany';

/*
 * Team (MW_006 §3, Settings → Team, Owner only) over the fake real API (fakeSettings.ts).
 * Fixtures: Omar Adel (owner, the logged-in member), Laila Hassan (manager), Youssef Ali
 * (agent), Nour Said (agent, deactivated) and one pending invitation (Hana Saleh); 10 max.
 */

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  resetCompanyMocks();
  localStorage.clear();
});

const settings = () => fakeAreas().settings;
const main = () => within(screen.getByRole('main'));
/** A card of the Team tab, by its title. */
const card = async (title: string) =>
  within(
    (await main().findByRole('heading', { level: 2, name: title })).closest('div.flex')!
      .parentElement!,
  );
/** The row of a member or an invitation, by the visible name. */
const row = async (name: RegExp) =>
  within((await main().findAllByText(name)).map((el) => el.closest('li')).find(Boolean)!);
const send = (path: string, method: string, body?: object) =>
  companyStatus(path, { method, body: body ? JSON.stringify(body) : undefined });

async function invite(user: ReturnType<typeof userEvent.setup>, email: string) {
  const form = await card('Invite a member');
  await user.type(form.getByLabelText(/Email/), email);
  await user.type(form.getByLabelText(/First name/), 'Mariam');
  await user.type(form.getByLabelText(/Last name/), 'Fathy');
  await user.selectOptions(form.getByLabelText('Role'), 'manager');
  await user.click(form.getByRole('button', { name: 'Send invitation' }));
}

describe('team members (§3)', { timeout: 20_000 }, () => {
  it('lists the members; the owner and yourself cannot be changed', async () => {
    renderCompany('/company/settings/team');
    const members = await card('Members');
    expect(members.getByText('4 of 10 members')).toBeVisible();
    const me = await row(/Omar Adel/);
    expect(me.getByText('You')).toBeVisible();
    expect(me.getByText('Owner')).toBeVisible();
    expect(me.queryByRole('button')).not.toBeInTheDocument();
    expect(me.queryByRole('combobox')).not.toBeInTheDocument();

    const laila = await row(/Laila Hassan/);
    expect(laila.getByRole('combobox', { name: 'Role of Laila' })).toHaveValue('manager');
    expect(laila.getByRole('button', { name: 'Deactivate' })).toBeVisible();
    expect((await row(/Nour Said/)).getByText('Deactivated')).toBeVisible();

    // the server refuses it too
    expect(await send('/team/company-a', 'PATCH', { role: 'agent' })).toBe(403);
  });

  it('changes a role at once', async () => {
    const user = userEvent.setup();
    renderCompany('/company/settings/team');
    const youssef = await row(/Youssef Ali/);
    await user.selectOptions(youssef.getByRole('combobox', { name: 'Role of Youssef' }), 'manager');
    await waitFor(() =>
      expect(settings().helpers.member(MEMBER_IDS.youssef)!.role).toBe('manager'),
    );
    expect(await screen.findByText('Changes saved.')).toBeVisible();
  });

  it('deactivates after a confirmation and reactivates', async () => {
    const user = userEvent.setup();
    renderCompany('/company/settings/team');
    await user.click((await row(/Youssef Ali/)).getByRole('button', { name: 'Deactivate' }));
    const dialog = screen.getByRole('dialog', { name: 'Deactivate Youssef?' });
    expect(
      within(dialog).getByText('They are signed out of every session at once and cannot log in.'),
    ).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: 'Deactivate' }));
    await waitFor(() =>
      expect(settings().helpers.member(MEMBER_IDS.youssef)!.status).toBe('deactivated'),
    );
    const youssef = await row(/Youssef Ali/);
    expect(await youssef.findByText('Deactivated')).toBeVisible();

    await user.click(youssef.getByRole('button', { name: 'Reactivate' }));
    await waitFor(() =>
      expect(settings().helpers.member(MEMBER_IDS.youssef)!.status).toBe('active'),
    );
  });

  it('removes a member after a confirmation; Cancel keeps them', async () => {
    const user = userEvent.setup();
    renderCompany('/company/settings/team');
    await user.click((await row(/Nour Said/)).getByRole('button', { name: 'Remove' }));
    await user.click(
      within(screen.getByRole('dialog', { name: 'Remove Nour?' })).getByRole('button', {
        name: 'Cancel',
      }),
    );
    expect(settings().helpers.member(MEMBER_IDS.nour)).toBeDefined();

    await user.click((await row(/Nour Said/)).getByRole('button', { name: 'Remove' }));
    await user.click(
      within(screen.getByRole('dialog', { name: 'Remove Nour?' })).getByRole('button', {
        name: 'Remove',
      }),
    );
    expect(await screen.findByText('Member removed.')).toBeVisible();
    await waitFor(() => expect(main().queryByText(/Nour Said/)).not.toBeInTheDocument());
    expect((await card('Members')).getByText('3 of 10 members')).toBeVisible();
  });
});

describe('invitations (§3.2)', { timeout: 20_000 }, () => {
  it('invites a member; the pending invitation can be resent or revoked', async () => {
    const user = userEvent.setup();
    renderCompany('/company/settings/team');
    expect(await row(/Hana Saleh · Agent/)).toBeTruthy();

    await invite(user, 'Mariam@Golden-Carrier.test');
    expect(await screen.findByText('Invitation sent.')).toBeVisible();
    const mariam = await row(/Mariam Fathy · Manager/);
    expect(mariam.getByText('mariam@golden-carrier.test')).toBeVisible();
    expect(mariam.getByText(/^expires /)).toBeVisible();
    // the form is cleared for the next one
    expect((await card('Invite a member')).getByLabelText(/Email/)).toHaveValue('');

    await user.click(mariam.getByRole('button', { name: 'Resend' }));
    expect(await screen.findByText('Invitation sent again.')).toBeVisible();
    expect(settings().state.sentInvitations).toEqual([
      'mariam@golden-carrier.test',
      'mariam@golden-carrier.test',
    ]);

    await user.click((await row(/Hana Saleh/)).getByRole('button', { name: 'Revoke' }));
    expect(await screen.findByText('Invitation revoked.')).toBeVisible();
    await waitFor(() => expect(main().queryByText(/Hana Saleh/)).not.toBeInTheDocument());
  });

  it('the form checks its fields; the server refuses existing accounts and duplicates', async () => {
    const user = userEvent.setup();
    renderCompany('/company/settings/team');
    const form = await card('Invite a member');
    await user.click(form.getByRole('button', { name: 'Send invitation' }));
    expect(form.getByLabelText(/Email/)).toHaveAttribute('aria-invalid', 'true');
    expect(form.getByLabelText(/First name/)).toHaveAttribute('aria-invalid', 'true');
    expect(settings().state.sentInvitations).toEqual([]);

    await invite(user, 'client@example.com');
    expect(await screen.findByText(/already/i)).toBeVisible();
    expect(settings().state.sentInvitations).toEqual([]);

    const body = { email: 'hana@golden-carrier.test', firstName: 'Hana', lastName: 'Saleh' };
    expect(await send('/team/invitations', 'POST', { ...body, role: 'agent' })).toBe(409);
  });

  it('the member limit counts pending invitations and locks the form', async () => {
    settings().state.maxMembers = 5; // 4 members + 1 pending invitation
    renderCompany('/company/settings/team');
    const form = await card('Invite a member');
    expect(await form.findByText('The member limit is reached.')).toBeVisible();
    expect(form.getByRole('button', { name: 'Send invitation' })).toBeDisabled();
    const body = { email: 'new@golden-carrier.test', firstName: 'New', lastName: 'Member' };
    expect(await send('/team/invitations', 'POST', { ...body, role: 'agent' })).toBe(409);
  });
});

describe('ownership and access (§3.1)', { timeout: 20_000 }, () => {
  it('transfers ownership to an active Manager with the password; the old owner becomes a Manager', async () => {
    const user = userEvent.setup();
    const router = renderCompany('/company/settings/team');
    const transfer = await card('Transfer ownership');
    const action = transfer.getByRole('button', { name: 'Transfer' });
    expect(action).toBeDisabled();
    expect(
      within(transfer.getByLabelText('New owner'))
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Choose', 'Laila Hassan']); // the only active Manager

    await user.selectOptions(transfer.getByLabelText('New owner'), MEMBER_IDS.laila);
    await user.type(transfer.getByLabelText(/Current password/), settings().helpers.WRONG_PASSWORD);
    await user.click(action);
    expect(await screen.findByText('Invalid email/phone or password')).toBeVisible();
    expect(settings().helpers.member(MEMBER_IDS.laila)!.role).toBe('manager');

    await user.clear(transfer.getByLabelText(/Current password/));
    await user.type(transfer.getByLabelText(/Current password/), 'Secret123!');
    await user.click(action);
    expect(await screen.findByText('Ownership transferred.')).toBeVisible();
    expect(settings().helpers.member(MEMBER_IDS.laila)!.role).toBe('owner');
    expect(settings().helpers.member('company-a')!.role).toBe('manager');
    // now a Manager: the Team tab is gone and its URL redirects
    await waitFor(() => expect(router.state.location.pathname).toBe('/company/settings/profile'));
  });

  it('no active Manager: nothing to transfer to', async () => {
    settings().helpers.member(MEMBER_IDS.laila)!.status = 'deactivated';
    renderCompany('/company/settings/team');
    expect(
      await (
        await card('Transfer ownership')
      ).findByText('There is no active Manager to transfer to.'),
    ).toBeVisible();
  });

  it('only the owner manages the team (server rules)', async () => {
    expect(await send(`/team/${MEMBER_IDS.laila}`, 'DELETE')).toBe(200);
    fakeApi().helpers.setRole('manager');
    expect(await companyStatus('/team')).toBe(403);
    expect(await send(`/team/${MEMBER_IDS.youssef}`, 'PATCH', { role: 'manager' })).toBe(403);
    const body = { email: 'x@golden-carrier.test', firstName: 'Xavier', lastName: 'Young' };
    expect(await send('/team/invitations', 'POST', { ...body, role: 'agent' })).toBe(403);
  });
});
