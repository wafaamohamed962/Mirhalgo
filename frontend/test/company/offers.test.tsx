import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { isOrderOpen, type CompanyOffer } from '@mirhalgo/shared';
import OffersPage from '../../src/features/companyPortal/pages/OffersPage';
import { SELF_ID } from './fixtures';
import { companyFetch, fakeApi, renderCompany, resetCompanyMocks, server } from './renderCompany';

/*
 * Our submitted offers (MW_005 spec §5): stats, the 7 filters, search, groups, cards,
 * rejection reason, Edit only while awaiting the client on an open order, Mark as delivered.
 */

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  resetCompanyMocks();
  localStorage.clear();
});

const renderOffers = (path = '/company/offers') => renderCompany(path, { offers: <OffersPage /> });
const groups = async () => {
  await screen.findAllByRole('region', { name: /^Our offers on request/ }, { timeout: 5000 });
  return screen.getAllByRole('region', { name: /^Our offers on request/ });
};
const card = (id: string) => within(screen.getByText(id).closest('li')!);
const ourOffers = () => companyFetch<CompanyOffer[]>('/offers');

/** One of our offers accepted by the client: its order is in progress. */
function acceptOne() {
  const offer = fakeApi().state.offers.find(
    (o) =>
      o.companyId === SELF_ID &&
      o.status === 'submitted' &&
      isOrderOpen(fakeApi().state.orders.find((x) => x.id === o.orderId)!.status),
  )!;
  fakeApi().helpers.acceptOffer(offer.id);
  return offer;
}

describe('Our submitted offers', { timeout: 20_000 }, () => {
  it('stats bar: all, awaiting response, accepted, rejected', async () => {
    const offers = await ourOffers();
    const count = (status?: string) =>
      String(status ? offers.filter((o) => o.status === status).length : offers.length);
    renderOffers();
    await groups();
    const stats = screen
      .getAllByRole('definition')
      .slice(0, 4)
      .map((d) => d.textContent);
    expect(stats).toEqual([count(), count('submitted'), count('accepted'), count('rejected')]);
  });

  it('7 filter tabs (in the URL); "Not selected" is not "Rejected"; rejected cards show their reason', async () => {
    const user = userEvent.setup();
    // the client accepts a competitor's offer on an order we offered on: ours is "not selected"
    const { state, helpers } = fakeApi();
    const competitor = state.offers.find(
      (o) =>
        o.companyId !== SELF_ID &&
        o.status === 'submitted' &&
        state.offers.some(
          (x) => x.orderId === o.orderId && x.companyId === SELF_ID && x.status === 'submitted',
        ),
    )!;
    helpers.acceptOffer(competitor.id);
    const offers = await ourOffers();
    const router = renderOffers();
    await groups();
    expect(screen.getAllByRole('tab').map((t) => t.textContent?.replace(/\d+$/, ''))).toEqual([
      'All',
      'Awaiting response',
      'Accepted',
      'Rejected',
      'Not selected',
      'Completed',
      'Order cancelled',
      'Withdrawn',
      'Expired',
    ]);
    await user.click(screen.getByRole('tab', { name: /^Rejected/ }));
    await waitFor(() => expect(router.state.location.search).toBe('?status=rejected'));
    const rejected = offers.filter((o) => o.status === 'rejected');
    expect(screen.getAllByRole('listitem')).toHaveLength(rejected.length);
    for (const c of screen.getAllByRole('listitem'))
      expect(within(c).getByText(/Rejection reason/)).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /^Not selected/ }));
    const notSelected = offers.filter((o) => o.status === 'not_selected');
    expect(notSelected.length).toBeGreaterThan(0);
    expect(screen.getAllByRole('listitem')).toHaveLength(notSelected.length);
    expect(
      screen.getAllByText('Not selected', { selector: 'span *, span' }).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText(/Rejection reason/)).not.toBeInTheDocument();
  });

  it('"Completed" = our accepted offers on completed orders (the KPI link lands here)', async () => {
    const offers = await ourOffers();
    const completed = offers.filter(
      (o) => o.status === 'accepted' && o.orderStatus === 'completed',
    );
    renderOffers('/company/offers?status=completed');
    await screen.findAllByRole('tab', {}, { timeout: 5000 });
    expect(screen.getByRole('tab', { name: /^Completed/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(completed.length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(completed.length));
    expect(screen.getAllByText('Completed', { selector: 'span *, span' }).length).toBeGreaterThan(
      0,
    );
  });

  it('grouped by order, groups sorted by their latest offer', async () => {
    const offers = await ourOffers();
    renderOffers();
    const list = await groups();
    expect(list[0]).toHaveAccessibleName(`Our offers on request ${offers[0]!.orderId}`);
    const two = list.find((g) => within(g).queryByText('Our offers: 2'));
    expect(two).toBeDefined();
    expect(within(two!).getAllByRole('listitem')).toHaveLength(2);
    expect(within(list[0]!).getByRole('button', { name: 'Order details' })).toBeInTheDocument();
  });

  it('search by offer id or order id', async () => {
    const user = userEvent.setup();
    const offers = await ourOffers();
    renderOffers();
    await groups();
    await user.type(screen.getByRole('searchbox', { name: 'Search offers' }), offers[3]!.id);
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1));
    await user.clear(screen.getByRole('searchbox'));
    await user.type(screen.getByRole('searchbox'), 'zzz');
    expect(await screen.findByText('No offers match your search or filter.')).toBeInTheDocument();
  });

  it('opening a card shows its template fields and removes "New"', async () => {
    const user = userEvent.setup();
    const sea = (await ourOffers()).find((o) => o.template === 'sea')!;
    renderOffers();
    await groups();
    expect(card(sea.id).getByText('New')).toBeInTheDocument();
    await user.click(card(sea.id).getByRole('button', { name: 'Show offer details' }));
    expect(card(sea.id).getByText('Ocean freight')).toBeInTheDocument();
    expect(card(sea.id).getByText('Transit time (days)')).toBeInTheDocument();
    expect(card(sea.id).queryByText('New')).not.toBeInTheDocument();
  });

  it('Edit only while awaiting the client on an open order (opens the form); no Compare', async () => {
    const user = userEvent.setup();
    const offers = await ourOffers();
    const editable = offers.find((o) => o.status === 'submitted' && isOrderOpen(o.orderStatus))!;
    const done = offers.find((o) => o.status !== 'submitted')!;
    const router = renderOffers();
    await groups();
    expect(card(done.id).queryByRole('button', { name: 'Edit offer' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Compare/ })).not.toBeInTheDocument();
    await user.click(card(editable.id).getByRole('button', { name: 'Edit offer' }));
    expect(router.state.location.search).toBe(`?edit=${editable.id}`);
    expect(
      await screen.findByRole('dialog', { name: `Edit offer ${editable.id}` }),
    ).toBeInTheDocument();
  });

  it('an old edit link of a decided offer explains instead of opening the form', async () => {
    const done = (await ourOffers()).find((o) => o.status === 'rejected')!;
    renderOffers(`/company/offers?edit=${done.id}`);
    expect(
      await screen.findByText(/can no longer be edited/, {}, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('Mark as delivered: only on our accepted offer of an order in progress, after a confirmation', async () => {
    const user = userEvent.setup();
    const accepted = acceptOne();
    renderOffers(`/company/offers?search=${accepted.id}`);
    await groups();
    const c = card(accepted.id);
    expect(c.getByText('In progress')).toBeInTheDocument();
    await user.click(
      c.getByRole('button', { name: `Mark request ${accepted.orderId} as delivered` }),
    );
    const confirm = within(
      await screen.findByRole('dialog', { name: `Mark request ${accepted.orderId} as delivered` }),
    );
    expect(confirm.getByText(/within 7 days/)).toBeInTheDocument();
    // Cancel changes nothing
    await user.click(confirm.getByRole('button', { name: 'Cancel' }));
    expect(fakeApi().state.orders.find((o) => o.id === accepted.orderId)!.status).toBe(
      'in_progress',
    );

    await user.click(
      card(accepted.id).getByRole('button', {
        name: `Mark request ${accepted.orderId} as delivered`,
      }),
    );
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Yes, it was delivered',
      }),
    );
    expect(await screen.findByText('The delivery was recorded.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(fakeApi().state.orders.find((o) => o.id === accepted.orderId)!.status).toBe('delivered');
    expect(
      await card(accepted.id).findByText('Delivered, awaiting client confirmation'),
    ).toBeInTheDocument();
    expect(
      card(accepted.id).queryByRole('button', { name: /as delivered/ }),
    ).not.toBeInTheDocument();
  });

  it('no Mark as delivered on offers that are not accepted', async () => {
    renderOffers();
    await groups();
    const offers = await ourOffers();
    if (!offers.some((o) => o.status === 'accepted' && o.orderStatus === 'in_progress'))
      expect(screen.queryByRole('button', { name: /as delivered/ })).not.toBeInTheDocument();
  });
});
