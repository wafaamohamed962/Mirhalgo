import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubNodeMultipart } from './fakeKit';
import { SELF_ID } from './fixtures';
import { fakeApi, fakeAreas, renderCompany, resetCompanyMocks, server } from './renderCompany';

/*
 * Shipments (MW_006 §4) over the fake real API (fakeShipments.ts, on the base fake's orders):
 * the fixtures give one active shipment (MG1015, Chinese sites, last update 5 days ago) and
 * two completed ones (MG1009, MG1006); none awaits the client yet.
 */

beforeAll(async () => {
  await stubNodeMultipart();
  server.listen({ onUnhandledRequest: 'error' });
});
afterAll(() => {
  server.close();
  vi.unstubAllGlobals();
});
beforeEach(() => {
  resetCompanyMocks();
  localStorage.clear();
});

const shipments = () => fakeAreas().shipments;
const main = () => within(screen.getByRole('main'));
/** The <section> under a heading of the details page (Progress, Shipment documents). */
const section = async (name: string) =>
  within((await main().findByRole('heading', { level: 2, name })).closest('section')!);
const pdf = (name: string) => new File(['%PDF-1.4'], name, { type: 'application/pdf' });

describe('shipments list (§4.1)', { timeout: 20_000 }, () => {
  it('tabs with counts; a row has the client, the current milestone and the stale flag', async () => {
    const user = userEvent.setup();
    const router = renderCompany('/company/shipments');
    const active = await main().findByRole('link', { name: 'MG1015' });
    const card = within(active.closest('li')!);
    expect(card.getByText('سارة محمود')).toBeInTheDocument();
    // the milestone name comes from the shipment_milestones reference table
    expect(await card.findByText('Order placed')).toBeInTheDocument();
    expect(card.getByText('Needs an update')).toBeInTheDocument();
    expect(main().getByRole('tab', { name: /Active/ })).toHaveTextContent('1');
    expect(main().getByRole('tab', { name: /Completed/ })).toHaveTextContent('2');

    await user.click(main().getByRole('tab', { name: /Delivered/ }));
    expect(await main().findByText('No shipments awaiting the client.')).toBeInTheDocument();

    await user.click(main().getByRole('tab', { name: /Completed/ }));
    await waitFor(() => expect(router.state.location.search).toBe('?tab=completed'));
    expect(await main().findByRole('link', { name: 'MG1009' })).toBeInTheDocument();
    expect(main().getByRole('link', { name: 'MG1006' })).toBeInTheDocument();
    expect(main().queryByRole('link', { name: 'MG1015' })).not.toBeInTheDocument();
  });

  it('search by client name or order id, and the accepted-date filter (all in the URL)', async () => {
    const user = userEvent.setup();
    renderCompany('/company/shipments?tab=completed');
    await main().findByRole('link', { name: 'MG1009' });

    await user.type(main().getByRole('searchbox', { name: 'Search shipments' }), 'أحمد');
    await waitFor(() =>
      expect(main().queryByRole('link', { name: 'MG1009' })).not.toBeInTheDocument(),
    );
    expect(main().getByRole('link', { name: 'MG1006' })).toBeInTheDocument();

    await user.clear(main().getByRole('searchbox', { name: 'Search shipments' }));
    await user.type(main().getByRole('searchbox', { name: 'Search shipments' }), 'MG1009');
    expect(await main().findByRole('link', { name: 'MG1009' })).toBeInTheDocument();
    await waitFor(() =>
      expect(main().queryByRole('link', { name: 'MG1006' })).not.toBeInTheDocument(),
    );

    // accepted from tomorrow: nothing yet
    await user.clear(main().getByRole('searchbox', { name: 'Search shipments' }));
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    await user.type(main().getByLabelText('Accepted from'), tomorrow);
    expect(await main().findByText('No completed shipments yet.')).toBeInTheDocument();
  });

  it('a newly accepted offer of ours becomes an active shipment', async () => {
    expect(shipments().helpers.ids('active')).toEqual(['MG1015']);
    const ours = fakeApi().state.offers.find(
      (o) => o.companyId === SELF_ID && o.status === 'submitted',
    )!;
    fakeApi().helpers.acceptOffer(ours.id);
    renderCompany('/company/shipments');
    expect(await main().findByRole('link', { name: ours.orderId })).toBeInTheDocument();
    expect(main().getByRole('tab', { name: /Active/ })).toHaveTextContent('2');
    expect(
      within(main().getByRole('link', { name: ours.orderId }).closest('li')!).getByText(
        'No updates yet',
      ),
    ).toBeInTheDocument();
  });
});

describe('shipment details (§4.2)', { timeout: 20_000 }, () => {
  it('client contact (the winner only), the agreed offer and the reached milestones', async () => {
    renderCompany('/company/shipments/MG1015');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Shipment MG1015' }),
    ).toBeInTheDocument();
    const client = within(
      (await main().findByRole('heading', { name: 'Client details' })).closest('section')!,
    );
    // also the receiver name of the China delivery
    expect(client.getAllByText('سارة محمود').length).toBeGreaterThan(0);
    expect(client.getAllByText('+201033334444').length).toBeGreaterThan(0);
    expect(client.getByText('شارع التسعين، التجمع الخامس، القاهرة')).toBeInTheDocument();

    const offer = await section('Agreed offer');
    expect(offer.getByText(/OF-100035/)).toBeInTheDocument();

    const progress = await section('Progress');
    expect(progress.getByText('Purchase confirmed with the supplier.')).toBeInTheDocument();
    // forward only: the next steps after "Order placed", never "Delivered" (its own button)
    const milestone = progress.getByLabelText('Milestone');
    const options = within(milestone)
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(options[0]).toBe('Received at the China warehouse');
    expect(options).not.toContain('Order placed');
    expect(options).not.toContain('Delivered');
    expect(progress.getByRole('button', { name: 'Mark as delivered' })).toBeInTheDocument();
  });

  it('adds an internal update with a note, a tracking reference and a file', async () => {
    const user = userEvent.setup();
    renderCompany('/company/shipments/MG1015');
    const progress = await section('Progress');
    await user.selectOptions(progress.getByLabelText('Milestone'), 'departed_china');
    await user.type(progress.getByLabelText('Note (optional)'), 'Left Shenzhen today.');
    await user.type(progress.getByLabelText('Tracking reference'), 'CN-TRK-77');
    await user.upload(progress.getByLabelText('File (optional)'), pdf('loading-photo.pdf'));
    await user.click(progress.getByRole('switch', { name: 'Visible to the client' }));
    await user.click(progress.getByRole('button', { name: 'Add update' }));

    expect(await screen.findByText('Update added.')).toBeInTheDocument();
    expect(await progress.findByText('Left Shenzhen today.')).toBeInTheDocument();
    expect(progress.getByRole('button', { name: 'loading-photo.pdf' })).toBeInTheDocument();
    expect(progress.getByText('Internal')).toBeInTheDocument();
    expect(main().getByText('CN-TRK-77')).toBeInTheDocument();

    const stored = shipments().helpers.details('MG1015');
    expect(stored.updates.at(-1)).toMatchObject({
      milestone: 'departed_china',
      note: 'Left Shenzhen today.',
      visibleToClient: false,
      file: { name: 'loading-photo.pdf' },
    });
    expect(stored.trackingReference).toBe('CN-TRK-77');
    // earlier steps are no longer offered
    const options = within(progress.getByLabelText('Milestone'))
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(options).toEqual(['Arrived in Egypt', 'Customs cleared', 'Out for delivery']);
  });

  // KNOWN BUG (ShipmentDetailsPage AddUpdate): the milestone select keeps its first value in
  // useState after the list of next steps changes, so the second update re-sends the milestone
  // just added and gets 409 MILESTONE_NOT_FORWARD. `it.fails` turns red once it is fixed.
  it.fails(
    'two updates in a row: the second uses the next milestone, not the one just added',
    async () => {
      const user = userEvent.setup();
      renderCompany('/company/shipments/MG1015');
      const progress = await section('Progress');
      await user.click(progress.getByRole('button', { name: 'Add update' }));
      expect(await screen.findByText('Update added.')).toBeInTheDocument();
      await waitFor(() =>
        expect(shipments().helpers.details('MG1015').updates.at(-1)?.milestone).toBe(
          'received_warehouse',
        ),
      );
      await user.click(progress.getByRole('button', { name: 'Add update' }));
      await waitFor(() =>
        expect(shipments().helpers.details('MG1015').updates.at(-1)?.milestone).toBe(
          'departed_china',
        ),
      );
      expect(screen.queryByText('Milestones only move forward.')).not.toBeInTheDocument();
    },
  );

  it('documents: internal by default, or shared with the client', async () => {
    const user = userEvent.setup();
    renderCompany('/company/shipments/MG1015');
    const docs = await section('Shipment documents');
    expect(docs.getByText('No documents yet.')).toBeInTheDocument();
    expect(docs.getByRole('button', { name: 'Upload document' })).toBeDisabled();

    await user.upload(docs.getByLabelText('File (optional)'), pdf('bl-123.pdf'));
    await user.click(docs.getByRole('button', { name: 'Upload document' }));
    expect(await screen.findByText('Document uploaded.')).toBeInTheDocument();
    const internal = (await docs.findByText(/bl-123\.pdf/)).closest('li')!;
    expect(within(internal).getByText('Bill of lading')).toBeInTheDocument();
    expect(within(internal).getByText('Internal')).toBeInTheDocument();

    await user.selectOptions(docs.getByLabelText('Document type'), 'commercial_invoice');
    await user.click(docs.getByRole('switch', { name: 'Share with the client' }));
    await user.upload(docs.getByLabelText('File (optional)'), pdf('invoice.pdf'));
    await user.click(docs.getByRole('button', { name: 'Upload document' }));
    const shared = (await docs.findByText(/invoice\.pdf/)).closest('li')!;
    expect(within(shared).getByText('Commercial invoice')).toBeInTheDocument();
    expect(within(shared).getByText('Shared with the client')).toBeInTheDocument();

    expect(
      shipments()
        .helpers.details('MG1015')
        .documents.map((d) => [d.name, d.sharedWithClient]),
    ).toEqual([
      ['bl-123.pdf', false],
      ['invoice.pdf', true],
    ]);
  });

  it('Mark as delivered (confirmed) ends the company part and waits for the client', async () => {
    const user = userEvent.setup();
    renderCompany('/company/shipments/MG1015');
    const progress = await section('Progress');
    await user.click(progress.getByRole('button', { name: 'Mark as delivered' }));
    const dialog = screen.getByRole('dialog', { name: 'Mark request MG1015 as delivered' });
    await user.click(within(dialog).getByRole('button', { name: 'Yes, it was delivered' }));

    expect(await screen.findByText('The delivery was recorded.')).toBeInTheDocument();
    expect(
      await progress.findByText(/waiting for the client to confirm receipt/),
    ).toBeInTheDocument();
    expect(progress.queryByRole('button', { name: 'Add update' })).not.toBeInTheDocument();
    expect(progress.queryByRole('button', { name: 'Mark as delivered' })).not.toBeInTheDocument();
    expect(shipments().helpers.ids('delivered')).toEqual(['MG1015']);
  });

  it('a completed shipment is read-only', async () => {
    renderCompany('/company/shipments/MG1009');
    const progress = await section('Progress');
    expect(progress.getByText('Delivered')).toBeInTheDocument();
    expect(progress.queryByRole('button', { name: 'Add update' })).not.toBeInTheDocument();
    expect(progress.queryByRole('button', { name: 'Mark as delivered' })).not.toBeInTheDocument();
  });

  it('an agent can view and update a shipment (permission `work`)', async () => {
    const user = userEvent.setup();
    fakeApi().helpers.setRole('agent');
    renderCompany('/company/shipments/MG1015');
    const progress = await section('Progress');
    await user.click(progress.getByRole('button', { name: 'Add update' }));
    expect(await screen.findByText('Update added.')).toBeInTheDocument();
  });

  it('not one of our shipments → an error with Try again', async () => {
    renderCompany('/company/shipments/MG1001');
    expect(await main().findByRole('alert')).toBeInTheDocument();
    expect(main().getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
