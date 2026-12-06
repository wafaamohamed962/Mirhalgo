import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CompanyDashboard, CompanyRequest } from '@mirhalgo/shared';
import { cairoDatePlus } from '@mirhalgo/shared';
import i18n from '../../src/i18n';
import OverviewPage from '../../src/features/companyPortal/pages/OverviewPage';
import { relativeTime } from '../../src/lib/relativeTime';
import { SELF_ID } from './fixtures';
import { companyFetch, fakeApi, renderCompany, resetCompanyMocks, server } from './renderCompany';

/*
 * Overview (MW_005 spec §4): 4 KPIs per period (links to Our offers), the 4 blocks with their
 * own loading / empty / error states, "New" from the server, relative times, suspension.
 */

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  resetCompanyMocks();
  localStorage.clear();
});

const renderOverview = (path = '/company/overview') =>
  renderCompany(path, { overview: <OverviewPage /> });
const block = async (name: string) =>
  within(await screen.findByRole('region', { name }, { timeout: 5000 }));
const kpiLink = (label: string) => screen.getByRole('link', { name: `${label}: view offers` });
/** The KPI card (its link covers the card; the number is next to it). */
const kpi = (label: string) => kpiLink(label).closest('dl > div') as HTMLElement;
const dashboard = (range = 'all') => companyFetch<CompanyDashboard>(`/dashboard?range=${range}`);

const EMPTY: CompanyDashboard = {
  range: 'all',
  kpis: { offersSubmitted: 0, offersAccepted: 0, offersRejected: 0, completedOrders: 0 },
  counts: { requestsWithoutOffer: 0, offersUnderReview: 0, inquiriesAwaiting: 0 },
  offerSubmission: 'allowed',
  awaitingOffer: [],
  latestOffers: [],
  awaitingInquiries: [],
  activity: [],
};

describe('Overview', { timeout: 20_000 }, () => {
  it('4 KPI cards from the server (no response time / on-time rate), each a link to its filter', async () => {
    const { kpis } = await dashboard();
    renderOverview();
    await waitFor(() =>
      expect(kpi('Offers submitted')).toHaveTextContent(String(kpis.offersSubmitted)),
    );
    expect(kpi('Offers accepted')).toHaveTextContent(String(kpis.offersAccepted));
    expect(kpi('Offers rejected')).toHaveTextContent(String(kpis.offersRejected));
    expect(kpi('Completed orders')).toHaveTextContent(String(kpis.completedOrders));
    expect(kpiLink('Offers submitted')).toHaveAttribute('href', '/company/offers?status=all');
    expect(kpiLink('Offers accepted')).toHaveAttribute('href', '/company/offers?status=accepted');
    expect(kpiLink('Offers rejected')).toHaveAttribute('href', '/company/offers?status=rejected');
    expect(kpiLink('Completed orders')).toHaveAttribute('href', '/company/offers?status=completed');
    expect(screen.queryByText('Average response time')).not.toBeInTheDocument();
    expect(screen.queryByText('On-time delivery rate')).not.toBeInTheDocument();
  });

  it('the period selector asks the server for that range (in the URL)', async () => {
    const user = userEvent.setup();
    const ranges: string[] = [];
    server.events.on('request:start', ({ request }) => {
      const url = new URL(request.url);
      if (url.pathname.endsWith('/company/dashboard')) ranges.push(url.searchParams.get('range')!);
    });
    const last30 = await dashboard('30d');
    ranges.length = 0;
    const router = renderOverview();
    const group = within(await screen.findByRole('group', { name: 'Period' }));
    expect(group.getByRole('button', { name: 'All time' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(group.getByRole('button', { name: 'Last 30 days' }));
    await waitFor(() => expect(router.state.location.search).toBe('?range=30d'));
    await waitFor(() =>
      expect(kpi('Offers submitted')).toHaveTextContent(String(last30.kpis.offersSubmitted)),
    );
    expect(ranges).toContain('30d');
    expect(group.getByRole('button', { name: 'Last 30 days' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    server.events.removeAllListeners();
  });

  it('requests awaiting our offer: "New" from the server, Submit offer, View all', async () => {
    const requests = (await dashboard()).awaitingOffer;
    // one request was already opened (its details marked it viewed on the server)
    await companyFetch(`/requests/${requests[0]!.id}`);
    renderOverview();
    const block_ = await block('Requests awaiting our offer');
    const rows = await block_.findAllByRole('listitem');
    expect(rows).toHaveLength(requests.length);
    const row = (id: string) => within(block_.getByRole('link', { name: id }).closest('li')!);
    expect(row(requests[0]!.id).queryByText('New')).not.toBeInTheDocument();
    expect(row(requests[1]!.id).getByText('New')).toBeInTheDocument();
    expect(
      row(requests[1]!.id).getByRole('link', {
        name: `Submit an offer on request ${requests[1]!.id}`,
      }),
    ).toHaveAttribute('href', `/company/requests?order=${requests[1]!.id}&offer=new`);
    expect(block_.getByRole('link', { name: 'View all' })).toHaveAttribute(
      'href',
      '/company/requests',
    );
  });

  it('latest offers (5, totals + live status), inquiries awaiting reply (5), activity (≤ 10, relative time)', async () => {
    renderOverview();
    const offers = await block('Our latest offers');
    expect(await offers.findAllByRole('listitem')).toHaveLength(5);
    expect(offers.getAllByText(/\d (USD|EUR|EGP)/).length).toBeGreaterThan(0);
    expect(
      offers.getAllByText(/Awaiting client response|Accepted|Rejected|Not selected|cancelled/)
        .length,
    ).toBe(5);

    const inquiries = await block('Inquiries awaiting reply');
    expect(await inquiries.findAllByRole('listitem')).toHaveLength(5);
    expect(inquiries.getAllByText('Awaiting reply')).toHaveLength(5);

    const activity = await block('Recent account activity');
    const entries = await activity.findAllByRole('listitem');
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.length).toBeLessThanOrEqual(10);
    const times = activity.getAllByRole('time' as never);
    const at = times.map((t) => t.getAttribute('datetime')!);
    expect(at).toEqual([...at].sort().reverse()); // newest first
    expect(times[0]).toHaveTextContent(/ago|now|yesterday/);
  });

  it('a change by the client shows up: accepted offer → KPI, status and the log', async () => {
    const before = (await dashboard()).kpis.offersAccepted;
    const offer = fakeApi()
      .state.offers.filter((o) => o.companyId === SELF_ID && o.status === 'submitted')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]!;
    fakeApi().helpers.acceptOffer(offer.id);
    renderOverview();
    await waitFor(() => expect(kpi('Offers accepted')).toHaveTextContent(String(before + 1)));
    const activity = await block('Recent account activity');
    expect(
      within((await activity.findAllByRole('listitem'))[0]!).getByText(
        `The client accepted offer ${offer.id} on request ${offer.orderId}.`,
      ),
    ).toBeInTheDocument();
  });

  it('a submitted offer is first in the latest offers and the log', async () => {
    const domestic = (
      await companyFetch<CompanyRequestPage>('/requests').then((page) => page.items)
    ).find((r) => r.category === 'domestic_land')!;
    const offer = await companyFetch<{ id: string }>(`/requests/${domestic.id}/offers`, {
      method: 'POST',
      body: JSON.stringify({
        template: 'domestic_land',
        details: {},
        total: { egp: 4200 },
        validUntil: cairoDatePlus(7),
      }),
    });
    renderOverview();
    const offers = await block('Our latest offers');
    const first = within((await offers.findAllByRole('listitem'))[0]!);
    expect(first.getByText(offer.id)).toBeInTheDocument();
    expect(first.getByText('4,200 EGP')).toBeInTheDocument();
    expect(first.getByText('Awaiting client response')).toBeInTheDocument();
    const activity = await block('Recent account activity');
    expect(
      within((await activity.findAllByRole('listitem'))[0]!).getByText(
        `Offer ${offer.id} was submitted on request ${domestic.id}.`,
      ),
    ).toBeInTheDocument();
  });

  it('every block has an empty state', async () => {
    server.use(
      http.get('*/api/company/dashboard', () => HttpResponse.json({ ok: true, data: EMPTY })),
    );
    renderOverview();
    expect(
      await screen.findByText(
        'No requests are waiting for an offer from us right now.',
        {},
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('No offers submitted yet.')).toBeInTheDocument();
    expect(screen.getByText('No inquiries are awaiting a reply.')).toBeInTheDocument();
    expect(screen.getByText('No account activity yet.')).toBeInTheDocument();
    expect(kpi('Offers submitted')).toHaveTextContent('0');
  });

  it('an error: every block shows it with Try again; retrying loads the page', async () => {
    const user = userEvent.setup();
    let failing = true;
    server.use(
      http.get('*/api/company/dashboard', () =>
        failing
          ? HttpResponse.json(
              { ok: false, error: { code: 'INTERNAL', message: 'x' } },
              { status: 500 },
            )
          : undefined,
      ),
    );
    renderOverview();
    const awaiting = await block('Requests awaiting our offer');
    expect(await awaiting.findByRole('alert', {}, { timeout: 5000 })).toBeInTheDocument();
    for (const name of ['Our latest offers', 'Inquiries awaiting reply', 'Recent account activity'])
      expect((await block(name)).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    failing = false;
    await user.click(awaiting.getByRole('button', { name: 'Try again' }));
    expect(await awaiting.findAllByRole('listitem')).not.toHaveLength(0);
  });

  it('offer submission suspended: an explanation and disabled Submit offer buttons', async () => {
    fakeApi().helpers.setOfferSubmission('suspended');
    renderOverview();
    expect(
      await screen.findByText(
        /Offer submission is suspended by the administration/,
        {},
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();
    const requests = await block('Requests awaiting our offer');
    const buttons = await requests.findAllByRole('button', { name: 'Submit offer' });
    for (const button of buttons) expect(button).toBeDisabled();
    expect(requests.queryByRole('link', { name: /Submit an offer/ })).not.toBeInTheDocument();
  });

  it('relative times: grammatical Arabic and English, Western digits', () => {
    const now = Date.parse('2026-12-01T12:00:00Z');
    const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
    expect(relativeTime(ago(0.2), 'en', now)).toBe('now');
    expect(relativeTime(ago(5), 'en', now)).toBe('5 minutes ago');
    expect(relativeTime(ago(5), 'ar', now)).toMatch(/5 دقائق/);
    expect(relativeTime(ago(2 * 60), 'ar', now)).toMatch(/ساعتين/);
    expect(relativeTime(ago(3 * 24 * 60), 'en', now)).toBe('3 days ago');
  });

  it('Arabic: formal copy, Western digits in money and KPIs, the period selector', async () => {
    await act(() => i18n.changeLanguage('ar'));
    const { kpis } = await dashboard();
    renderOverview();
    const offers = await block('أحدث عروضنا');
    expect((await offers.findAllByText(/\d (دولار|يورو|جنيه)/)).length).toBeGreaterThan(0);
    expect(
      screen.getByRole('link', { name: 'العروض المقدمة: عرض العروض' }).closest('dl > div'),
    ).toHaveTextContent(String(kpis.offersSubmitted));
    expect(screen.getByRole('button', { name: 'آخر 30 يومًا' })).toBeInTheDocument();
    await act(() => i18n.changeLanguage('en'));
  });
});
