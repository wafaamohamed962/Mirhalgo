import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fakeAreas, renderCompany, resetCompanyMocks, server } from './renderCompany';

/*
 * Company notifications (MW_006 §9.1) over the fake real API (fakeNotifications.ts): the bell
 * (unread count, latest 10, mark all), the full page (All · Unread · by type, Load more), and
 * each row opening its page and marking itself read.
 */

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  resetCompanyMocks();
  localStorage.clear();
});

const notifications = () => fakeAreas().notifications;
const main = () => within(screen.getByRole('main'));

/** Three rows, newest first: a matching request, an accepted offer, a support reply (read). */
function seed() {
  const { add } = notifications().helpers;
  const reply = add('ticket_replied', { ticketId: 'TK-000007' }, 60);
  reply.readAt = new Date().toISOString();
  add('offer_accepted', { orderId: 'MG1015' }, 30);
  add('request_matched', { orderId: 'MG1029' }, 5);
}

describe('notifications (§9.1)', { timeout: 20_000 }, () => {
  it('the bell shows the unread count and the latest rows; Mark all as read', async () => {
    const user = userEvent.setup();
    seed();
    renderCompany('/company/overview');
    const bell = await screen.findByRole('button', { name: 'Notifications, 2 unread' });
    await user.click(bell);
    expect(await screen.findByText('New request MG1029 matches your services.')).toBeVisible();
    expect(screen.getByText('The client accepted your offer on MG1015.')).toBeVisible();
    expect(screen.getByText('Support replied to ticket TK-000007.')).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Mark all as read' }));
    expect(await screen.findByRole('button', { name: 'Notifications' })).toBeInTheDocument();
    expect(notifications().state.rows.every((n) => n.readAt)).toBe(true);
  });

  it('the page: newest first; the Unread tab and the type filter are in the URL', async () => {
    const user = userEvent.setup();
    seed();
    const router = renderCompany('/company/notifications');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Notifications' }),
    ).toBeInTheDocument();
    const texts = async () =>
      within(await main().findByRole('list'))
        .getAllByRole('link')
        .map((a) => a.textContent);
    await waitFor(async () =>
      expect((await texts()).map((t) => t?.slice(0, 20))).toEqual([
        'New request MG1029 m',
        'The client accepted ',
        'Support replied to t',
      ]),
    );
    expect(main().getByRole('tab', { name: /Unread/ })).toHaveTextContent('2');

    await user.click(main().getByRole('tab', { name: /Unread/ }));
    await waitFor(() => expect(router.state.location.search).toBe('?filter=unread'));
    await waitFor(async () => expect(await texts()).toHaveLength(2));

    await user.selectOptions(main().getByLabelText('Type'), 'offer_accepted');
    await waitFor(() =>
      expect(router.state.location.search).toBe('?filter=unread&type=offer_accepted'),
    );
    await waitFor(async () =>
      expect(await texts()).toEqual([
        expect.stringContaining('The client accepted your offer on MG1015.'),
      ]),
    );

    await user.selectOptions(main().getByLabelText('Type'), 'review_received');
    expect(await main().findByText('No notifications.')).toBeInTheDocument();
  });

  it('opening a row marks it read and goes to its page', async () => {
    const user = userEvent.setup();
    seed();
    const router = renderCompany('/company/notifications');
    const row = await main().findByRole('link', {
      name: /The client accepted your offer on MG1015/,
    });
    expect(row).toHaveAttribute('href', '/company/shipments/MG1015');
    await user.click(row);
    await waitFor(() => expect(router.state.location.pathname).toBe('/company/shipments/MG1015'));
    await waitFor(() => expect(notifications().helpers.find('2')!.readAt).not.toBeNull());
    expect(notifications().helpers.find('3')!.readAt).toBeNull();
  });

  it('each type leads to its section', async () => {
    const { add } = notifications().helpers;
    add('review_received', { orderId: 'MG1009' }, 4);
    add('document_expiring', { documentType: 'tax_card', days: 7 }, 3);
    add('invitation_accepted', { memberName: 'Laila' }, 2);
    add('offer_rejected', { orderId: 'MG1020' }, 1);
    renderCompany('/company/notifications');
    const link = (name: string) => main().findByRole('link', { name: new RegExp(name) });
    expect(await link('New review for order MG1009')).toHaveAttribute('href', '/company/reviews');
    expect(await link('Tax card expires in 7 days')).toHaveAttribute(
      'href',
      '/company/settings/documents',
    );
    expect(await link('Laila joined your team')).toHaveAttribute('href', '/company/settings/team');
    expect(await link('rejected your offer on MG1020')).toHaveAttribute(
      'href',
      '/company/offers?search=MG1020',
    );
  });

  it('Load more fetches the next page (20 per page)', async () => {
    const user = userEvent.setup();
    for (let i = 1; i <= 23; i++)
      notifications().helpers.add('request_matched', { orderId: `MG${2000 + i}` }, 100 - i);
    renderCompany('/company/notifications');
    const list = async () => within(await main().findByRole('list')).getAllByRole('link');
    await waitFor(async () => expect(await list()).toHaveLength(20));
    expect((await list())[0]).toHaveTextContent('MG2023');
    await user.click(main().getByRole('button', { name: 'Load more' }));
    await waitFor(async () => expect(await list()).toHaveLength(23));
    expect((await list()).at(-1)).toHaveTextContent('MG2001');
    expect(main().queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  it('no notifications: the empty state, and Mark all is disabled', async () => {
    renderCompany('/company/notifications');
    expect(await main().findByText('No notifications.')).toBeInTheDocument();
    expect(main().getByRole('button', { name: 'Mark all as read' })).toBeDisabled();
  });
});
