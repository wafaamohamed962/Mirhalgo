import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CompanyRequest } from '@mirhalgo/shared';
import RequestsPage from '../../src/features/companyPortal/pages/RequestsPage';
import { SELF_ID } from './fixtures';
import { companyFetch, fakeApi, renderCompany, resetCompanyMocks, server } from './renderCompany';

/*
 * Available requests (MW_005 spec §5): matched open orders, search, "New" from the server,
 * details without client data (the winner gets it), URL modals, suspension.
 */

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  resetCompanyMocks();
  localStorage.clear();
});

const renderRequests = (path = '/company/requests') =>
  renderCompany(path, { requests: <RequestsPage /> });
/** The desktop table (the phone cards repeat the same content, hidden by CSS). */
const table = async () => within(await screen.findByRole('table', {}, { timeout: 5000 }));
const row = async (id: string) => within((await table()).getByText(id).closest('tr')!);
const CLIENT_VALUES = ['منى عبد الرحمن', 'كريم حسن', 'سارة محمود', 'أحمد يوسف', '+2010'];

describe('Available requests', { timeout: 20_000 }, () => {
  it('matched open requests only, newest first, with every column', async () => {
    const requests = await companyFetch<CompanyRequestPage>('/requests').then((page) => page.items);
    expect(
      requests.every((r) => r.status === 'awaiting_offers' || r.status === 'offers_received'),
    ).toBe(true);
    renderRequests();
    const rows = (await table()).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(requests.length);
    expect(within(rows[0]!).getByText(requests[0]!.id)).toBeInTheDocument();
    expect((await table()).getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Order ID',
      'Date',
      'Service',
      'Offers on this order',
      'Status',
      'Actions',
    ]);
    expect(within(rows[0]!).getByText('Receiving offers')).toBeInTheDocument();
  });

  it('offers column: the total and "(you have N)" (no comparison link); additional offer label', async () => {
    const requests = await companyFetch<CompanyRequestPage>('/requests').then((page) => page.items);
    const withOurs = requests.find((r) => r.ourOffersCount > 0)!;
    renderRequests();
    const r = await row(withOurs.id);
    expect(r.getByText(String(withOurs.offersCount))).toBeInTheDocument();
    expect(r.getByText(`(you have ${withOurs.ourOffersCount})`)).toBeInTheDocument();
    expect(
      r.getByRole('button', { name: `Submit additional offer — ${withOurs.id}` }),
    ).toBeInTheDocument();
    expect(r.queryByRole('button', { name: /Compare/ })).not.toBeInTheDocument();
  });

  it('search by order id (server side), kept in the URL; "Not interested" hides and restores', async () => {
    const user = userEvent.setup();
    const [first] = await companyFetch<CompanyRequestPage>('/requests').then((page) => page.items);
    const router = renderRequests();
    await table();
    await user.type(screen.getByRole('searchbox', { name: 'Search requests' }), first!.id);
    await waitFor(() => expect(router.state.location.search).toBe(`?search=${first!.id}`));
    await waitFor(async () => expect((await table()).getAllByRole('row').slice(1)).toHaveLength(1));

    await user.click(
      (await row(first!.id)).getByRole('button', { name: `Not interested — ${first!.id}` }),
    );
    expect(await screen.findByText(/hidden\. Find it under/)).toBeInTheDocument();
    expect(fakeApi().state.hidden.has(first!.id)).toBe(true);
    await user.click(screen.getByRole('tab', { name: /Not interested/ }));
    // the table (md+) and the phone cards both render in jsdom
    const [restore] = await screen.findAllByRole('button', { name: `Restore — ${first!.id}` });
    await user.click(restore!);
    await waitFor(() => expect(fakeApi().state.hidden.has(first!.id)).toBe(false));

    await user.clear(screen.getByRole('searchbox'));
    await user.type(screen.getByRole('searchbox'), 'zzz');
    expect(await screen.findByText('No requests match your search.')).toBeInTheDocument();
  });

  it('details: privacy notice, no contact data or address; opening marks it viewed on the server', async () => {
    const user = userEvent.setup();
    const requests = await companyFetch<CompanyRequestPage>('/requests').then((page) => page.items);
    const id = requests.find((r) => r.category === 'chinese_sites')!.id;
    const router = renderRequests();
    expect((await row(id)).getByText('New')).toBeInTheDocument();
    await user.click((await row(id)).getByRole('button', { name: `Details of request ${id}` }));
    expect(router.state.location.search).toBe(`?order=${id}`);

    const dialog = within(await screen.findByRole('dialog', { name: `Request ${id} details` }));
    expect(await dialog.findByText(/contact details are hidden/)).toBeInTheDocument();
    expect(await dialog.findByRole('heading', { name: 'Order' })).toBeInTheDocument();
    expect(dialog.getByRole('heading', { name: 'Shipping & delivery' })).toBeInTheDocument();
    expect(dialog.getByText('Client type')).toBeInTheDocument();
    expect(dialog.queryByText('Client details')).not.toBeInTheDocument();
    const text = screen.getByRole('dialog').textContent!;
    for (const value of CLIENT_VALUES) expect(text).not.toContain(value);

    expect(fakeApi().state.orders.find((o) => o.id === id)!.firstViewedAt).not.toBeNull();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(router.state.location.search).toBe('');
    await waitFor(async () => expect((await row(id)).queryByText('New')).not.toBeInTheDocument());
  });

  it('after the client accepts our offer: we see the client contact; the order leaves the list', async () => {
    const requests = await companyFetch<CompanyRequestPage>('/requests').then((page) => page.items);
    const target = requests.find((r) => r.ourOffersCount > 0)!;
    const ours = fakeApi().state.offers.find(
      (o) => o.orderId === target.id && o.companyId === SELF_ID && o.status === 'submitted',
    )!;
    fakeApi().helpers.acceptOffer(ours.id);
    renderRequests(`/company/requests?order=${target.id}`);
    const dialog = within(
      await screen.findByRole(
        'dialog',
        { name: `Request ${target.id} details` },
        { timeout: 5000 },
      ),
    );
    expect(await dialog.findByText('Client details')).toBeInTheDocument();
    expect(dialog.getByText('In progress')).toBeInTheDocument();
    expect(dialog.queryByText(/contact details are hidden/)).not.toBeInTheDocument();
    // no Submit offer on an order that is no longer open
    expect(dialog.queryByRole('button', { name: /Submit/ })).not.toBeInTheDocument();
    expect((await table()).queryByText(target.id)).not.toBeInTheDocument();
  });

  it('a link opens the modal directly; closing removes the params (nothing to go back to)', async () => {
    const user = userEvent.setup();
    const [first] = await companyFetch<CompanyRequestPage>('/requests').then((page) => page.items);
    const router = renderRequests(`/company/requests?order=${first!.id}`);
    expect(
      await screen.findByRole(
        'dialog',
        { name: `Request ${first!.id} details` },
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();
    await user.click(
      within(screen.getByRole('dialog')).getAllByRole('button', { name: 'Close' })[0]!,
    );
    await waitFor(() => expect(router.state.location.search).toBe(''));
    expect(router.state.historyAction).toBe('REPLACE');
  });

  it('a request we were never matched to: not found', async () => {
    const other = fakeApi().state.orders.find((o) => !o.matched)!;
    renderRequests(`/company/requests?order=${other.id}`);
    const dialog = within(
      await screen.findByRole('dialog', { name: `Request ${other.id} details` }, { timeout: 5000 }),
    );
    expect(await dialog.findByRole('alert')).toBeInTheDocument();
  });

  it('offer submission suspended: an explanation and disabled Submit buttons', async () => {
    fakeApi().helpers.setOfferSubmission('suspended');
    renderRequests();
    expect(
      await screen.findByText(/suspended offer submission/, {}, { timeout: 5000 }),
    ).toBeInTheDocument();
    const buttons = (await table()).getAllByRole('button', { name: /^Submit/ });
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) expect(button).toBeDisabled();
  });
});
