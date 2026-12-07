import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { REPORT_TYPES, cairoToday } from '@mirhalgo/shared';
import {
  companyStatus,
  fakeApi,
  fakeAreas,
  renderCompany,
  resetCompanyMocks,
  server,
} from './renderCompany';

/*
 * Reports (MW_006 §7) over the fake real API (fakeReports.ts): the numbers come from the base
 * fake's offers and orders, so the expectations are built with `helpers.report` (the same
 * data the API answers). Owner + Manager; team performance Owner only.
 */

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  resetCompanyMocks();
  localStorage.clear();
});

const reports = () => fakeAreas().reports;
const main = () => within(screen.getByRole('main'));
/** The card of a report, found by its title (Card > header row > h2). */
const card = async (title: string) =>
  within(
    (await main().findByRole('heading', { level: 2, name: title })).parentElement!.parentElement!,
  );
/** The value next to a label in a chart's table view. */
const tableValue = (scope: ReturnType<typeof within>, label: string) =>
  scope.getByText(label, { selector: 'th' }).nextElementSibling?.textContent;
const types = (range: string) =>
  reports()
    .state.requests.filter((r) => r.query.range === range)
    .map((r) => r.type);

describe('reports page (§7)', { timeout: 20_000 }, () => {
  it('the owner gets the 7 reports for this month (one request each)', async () => {
    renderCompany('/company/reports');
    for (const title of [
      'Offers funnel',
      'Acceptance rate',
      'By service',
      'Ratings trend',
      'Shipments',
      'Business volume',
      'Team performance',
    ])
      expect(await main().findByRole('heading', { level: 2, name: title })).toBeInTheDocument();
    expect(main().getByRole('tab', { name: 'This month' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await waitFor(() => expect(new Set(types('month'))).toEqual(new Set(REPORT_TYPES)));

    const team = await card('Team performance');
    const owner = (await team.findByRole('rowheader', { name: 'Owner Demo' })).closest('tr')!;
    expect(
      within(owner)
        .getAllByRole('cell')
        .map((c) => c.textContent),
    ).toEqual(['12', '4']);
  });

  it('last 12 months: the funnel, the services and the volume show the server numbers', async () => {
    const user = userEvent.setup();
    const router = renderCompany('/company/reports');
    await card('Offers funnel');
    await user.click(main().getByRole('tab', { name: 'Last 12 months' }));
    await waitFor(() => expect(router.state.location.search).toBe('?range=12m'));

    const funnel = reports().helpers.report('funnel', { range: '12m' });
    expect(funnel.submitted).toBeGreaterThan(0);
    const funnelCard = await card('Offers funnel');
    await waitFor(() => expect(tableValue(funnelCard, 'Submitted')).toBe(String(funnel.submitted)));
    const pct = ((funnel.accepted / funnel.submitted) * 100).toFixed(1);
    expect(tableValue(funnelCard, 'Accepted')).toBe(`${funnel.accepted} (${pct}%)`);

    const services = reports().helpers.report('by_service', { range: '12m' });
    const serviceCard = await card('By service');
    expect(serviceCard.getAllByText(/ · accepted /, { selector: 'td' })).toHaveLength(
      services.rows.length,
    );

    // business volume: one chart per currency, never added together
    const volume = reports().helpers.report('volume', { range: '12m' });
    expect(volume.totals.length).toBeGreaterThan(0);
    const volumeCard = await card('Business volume');
    const headings = await volumeCard.findAllByRole('heading', { level: 3 });
    expect(headings).toHaveLength(volume.totals.length);
    expect(headings.map((h) => h.textContent?.split(' · ')[0])).toEqual(
      volume.totals.map((x) => x.currency),
    );
    expect(types('12m')).toContain('volume');
  });

  it('custom range: asks for both dates, then loads that period', async () => {
    const user = userEvent.setup();
    renderCompany('/company/reports?range=custom');
    expect(await main().findByText('Choose a start and an end date.')).toBeInTheDocument();
    expect(main().queryByRole('heading', { level: 2 })).not.toBeInTheDocument();

    const today = cairoToday();
    const from = `${today.slice(0, 4)}-01-01`;
    // the end before the start: still waiting
    await user.type(main().getByLabelText('To'), '2000-01-01');
    await user.type(main().getByLabelText('From'), from);
    expect(main().getByText('Choose a start and an end date.')).toBeInTheDocument();

    await user.clear(main().getByLabelText('To'));
    await user.type(main().getByLabelText('To'), today);
    expect(await main().findByRole('heading', { level: 2, name: 'Offers funnel' })).toBeVisible();
    await waitFor(() =>
      expect(reports().state.requests).toContainEqual({
        type: 'funnel',
        query: { range: 'custom', from, to: today },
      }),
    );
  });

  it('no activity: every chart says so', async () => {
    reports().helpers.setEmpty();
    renderCompany('/company/reports');
    const volume = await card('Business volume');
    expect(await volume.findByText('No data for this period.')).toBeInTheDocument();
    const funnel = await card('Offers funnel');
    expect(await funnel.findByText('No data for this period.')).toBeInTheDocument();
  });

  it('Export CSV downloads the report of the chosen period; Print prints', async () => {
    const user = userEvent.setup();
    // jsdom has no object URLs: put stand-ins on URL for this test only
    const createObjectURL = vi.fn(() => 'blob:report');
    const saved = { createObjectURL: URL.createObjectURL, revokeObjectURL: URL.revokeObjectURL };
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    try {
      renderCompany('/company/reports?range=3m');
      const funnel = await card('Offers funnel');
      await user.click(funnel.getByRole('button', { name: 'Export CSV' }));
      await waitFor(() => expect(click).toHaveBeenCalledOnce());
      expect(reports().state.exports).toEqual([
        { type: 'funnel', query: { range: '3m', lang: 'en' } },
      ]);
      const link = click.mock.contexts[0] as HTMLAnchorElement;
      expect(link.download).toMatch(/^mirhalgo-funnel-\d{4}-\d{2}-01_\d{4}-\d{2}-\d{2}\.csv$/);
      expect(createObjectURL).toHaveBeenCalledOnce();

      await user.click(main().getByRole('button', { name: 'Print' }));
      expect(print).toHaveBeenCalledOnce();
    } finally {
      click.mockRestore();
      print.mockRestore();
      Object.assign(URL, saved);
    }
  });
});

describe('report permissions (§3.1, §7)', { timeout: 20_000 }, () => {
  it('a manager sees the reports without team performance (and the API refuses it)', async () => {
    fakeApi().helpers.setRole('manager');
    renderCompany('/company/reports');
    expect(await main().findByRole('heading', { level: 2, name: 'Offers funnel' })).toBeVisible();
    await waitFor(() => expect(types('month')).toHaveLength(REPORT_TYPES.length - 1));
    expect(main().queryByRole('heading', { name: 'Team performance' })).not.toBeInTheDocument();
    expect(types('month')).not.toContain('team');
    expect(await companyStatus('/reports/team?range=month')).toBe(403);
    expect(await companyStatus('/reports/funnel?range=month')).toBe(200);
  });

  it('an agent has no reports at all; bad queries are refused', async () => {
    expect(await companyStatus('/reports/funnel?range=week')).toBe(400);
    expect(await companyStatus('/reports/unknown?range=month')).toBe(404);
    fakeApi().helpers.setRole('agent');
    expect(await companyStatus('/reports/funnel?range=month')).toBe(403);
    expect(await companyStatus('/reports/funnel/export.csv?range=month')).toBe(403);
  });
});
