import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cairoDatePlus } from '@mirhalgo/shared';
import { stubNodeMultipart } from './fakeKit';
import {
  companyStatus,
  fakeApi,
  fakeAreas,
  renderCompany,
  resetCompanyMocks,
  server,
} from './renderCompany';

/*
 * Settings → Services & coverage (MW_006 §8.2) and Documents (§8.3) over the fake real API
 * (fakeSettings.ts). Fixtures: International (sea + air, shipping + customs) and Domestic
 * (all regions, box trucks) approved; documents: commercial register (approved) and tax card
 * (expires in 20 days: "Expiring soon").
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

const settings = () => fakeAreas().settings;
const main = () => within(screen.getByRole('main'));
const pdf = (name: string) => new File(['%PDF-1.4'], name, { type: 'application/pdf' });
const save = () => main().getByRole('button', { name: 'Save' });

describe('services & coverage (§8.2)', { timeout: 20_000 }, () => {
  it('shows the approved services; Save waits for a change', async () => {
    renderCompany('/company/settings/services');
    expect(await main().findByRole('checkbox', { name: 'International shipping' })).toBeChecked();
    expect(main().getByRole('checkbox', { name: 'Domestic land' })).toBeChecked();
    expect(main().getByRole('checkbox', { name: 'Chinese sites' })).not.toBeChecked();
    expect(main().getByRole('checkbox', { name: 'Sea' })).toBeChecked();
    expect(main().getByRole('checkbox', { name: 'Land' })).not.toBeChecked();
    expect(main().getByRole('radio', { name: 'Shipping + customs' })).toBeChecked();
    expect(main().getByRole('switch', { name: 'All regions of our country' })).toBeChecked();
    expect(save()).toBeDisabled();
  });

  it('a change inside an approved activity applies at once', async () => {
    const user = userEvent.setup();
    renderCompany('/company/settings/services');
    await user.click(await main().findByRole('checkbox', { name: 'Land' }));
    await user.click(main().getByRole('radio', { name: 'Customs clearance' }));
    await user.click(save());
    expect(await screen.findByText('Changes saved.')).toBeVisible();
    expect(settings().state.services.services.international).toMatchObject({
      modes: ['sea', 'air', 'land'],
      scope: 'customs',
    });
    expect(settings().state.services.pending).toBeNull();
  });

  it('covered regions: turning off "all regions" lists the regions of our country', async () => {
    const user = userEvent.setup();
    renderCompany('/company/settings/services');
    await user.click(await main().findByRole('switch', { name: 'All regions of our country' }));
    const giza = await main().findByRole('checkbox', { name: 'Giza' });
    expect(main().queryByRole('checkbox', { name: 'Riyadh' })).not.toBeInTheDocument();
    await user.click(giza);
    await user.click(main().getByRole('checkbox', { name: 'Refrigerated' }));
    await user.click(save());
    expect(await screen.findByText('Changes saved.')).toBeVisible();
    expect(settings().state.services.services.domestic).toMatchObject({
      allRegions: false,
      regions: ['EG-GZ'],
      vehicleTypes: ['box_truck', 'refrigerated'],
    });
  });

  it('a new activity waits for review; a second request is refused until then', async () => {
    const user = userEvent.setup();
    renderCompany('/company/settings/services');
    await user.click(await main().findByRole('checkbox', { name: 'Chinese sites' }));
    await user.click(await main().findByRole('checkbox', { name: 'SHEIN' }));
    await user.click(main().getByRole('checkbox', { name: 'Purchasing' }));
    await user.click(save());

    expect(await main().findByText('Pending review: Chinese sites.')).toBeVisible();
    expect(settings().state.services.services.activities).toEqual(['international', 'domestic']);
    expect(settings().state.services.pending).toMatchObject({ addedActivities: ['china'] });

    const body = {
      ...settings().state.services.pending!.services,
      china: { sites: ['alibaba'], services: ['purchasing'] },
    };
    expect(await companyStatus('/services', { method: 'PATCH', body: JSON.stringify(body) })).toBe(
      409,
    );

    // the admin approves it: it applies
    settings().helpers.approveServiceChange();
    expect(settings().state.services.services.activities).toEqual([
      'international',
      'domestic',
      'china',
    ]);
  });

  it('only new activities left: refused (at least one approved activity stays)', async () => {
    const user = userEvent.setup();
    renderCompany('/company/settings/services');
    await user.click(await main().findByRole('checkbox', { name: 'International shipping' }));
    await user.click(main().getByRole('checkbox', { name: 'Domestic land' }));
    await user.click(main().getByRole('checkbox', { name: 'Chinese sites' }));
    await user.click(await main().findByRole('checkbox', { name: 'Alibaba' }));
    await user.click(main().getByRole('checkbox', { name: 'Consolidation' }));
    await user.click(save());
    expect(await screen.findByText('Keep at least one approved activity.')).toBeVisible();
    expect(settings().state.services.services.activities).toEqual(['international', 'domestic']);
  });

  it('an agent reads the services but cannot change them', async () => {
    fakeApi().helpers.setRole('agent');
    renderCompany('/company/settings/services');
    expect(
      await main().findByText('Your role can view this section but not change it.'),
    ).toBeVisible();
    expect(main().getByRole('checkbox', { name: 'Land' })).toBeDisabled();
    expect(main().queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    const body = JSON.stringify(settings().state.services.services);
    expect(await companyStatus('/services', { method: 'PATCH', body })).toBe(403);
  });
});

describe('documents (§8.3)', { timeout: 20_000 }, () => {
  /** The row of a document in a list, by its type label and version. */
  const doc = async (label: string, version: number) =>
    within(
      (await main().findAllByText(`v${version}`))
        .map((v) => v.closest('li')!)
        .find((li) => li.textContent?.startsWith(label))!,
    );

  it('the current documents with their status; Upload needs a file', async () => {
    renderCompany('/company/settings/documents');
    expect((await doc('Commercial register', 1)).getByText('Approved')).toBeVisible();
    expect((await doc('Tax card', 1)).getByText('Expiring soon')).toBeVisible();
    expect(main().getByRole('button', { name: 'Upload' })).toBeDisabled();
  });

  it('a replacement waits for review; the current one stays; a newer one replaces it', async () => {
    const user = userEvent.setup();
    renderCompany('/company/settings/documents');
    expect(main().queryByText('Waiting for review')).not.toBeInTheDocument();
    await user.selectOptions(await main().findByLabelText('Document'), 'tax_card');
    await user.type(main().getByLabelText(/Expiry date/), cairoDatePlus(365));
    await user.upload(main().getByLabelText(/^File/), pdf('tax-card-2027.pdf'));
    await user.click(main().getByRole('button', { name: 'Upload' }));

    expect(await screen.findByText('Document uploaded for review.')).toBeVisible();
    expect(await main().findByText('Waiting for review')).toBeVisible();
    expect((await doc('Tax card', 2)).getByText('Pending review')).toBeVisible();
    expect((await doc('Tax card', 1)).getByText('Expiring soon')).toBeVisible();

    await user.upload(main().getByLabelText(/^File/), pdf('tax-card-fixed.pdf'));
    await user.click(main().getByRole('button', { name: 'Upload' }));
    expect((await doc('Tax card', 3)).getByText('Pending review')).toBeVisible();
    expect(await main().findByText('Previous versions')).toBeInTheDocument();
    expect((await doc('Tax card', 2)).getByText('Replaced')).toBeInTheDocument();
    expect(settings().state.documents.map((d) => [d.type, d.version, d.status])).toEqual([
      ['commercial_register', 1, 'approved'],
      ['tax_card', 1, 'approved'],
      ['tax_card', 2, 'superseded'],
      ['tax_card', 3, 'pending_review'],
    ]);
  });

  it('a past expiry date is refused', async () => {
    const user = userEvent.setup();
    renderCompany('/company/settings/documents');
    await user.type(await main().findByLabelText(/Expiry date/), '2020-01-01');
    await user.upload(main().getByLabelText(/^File/), pdf('old.pdf'));
    await user.click(main().getByRole('button', { name: 'Upload' }));
    expect(await screen.findByText('Please check the highlighted fields.')).toBeVisible();
    expect(settings().state.documents).toHaveLength(2);
  });

  it('View opens the file through a signed link', async () => {
    const user = userEvent.setup();
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    try {
      renderCompany('/company/settings/documents');
      await user.click(
        await main().findByRole('button', { name: 'View — commercial-register.pdf' }),
      );
      await waitFor(() =>
        expect(open).toHaveBeenCalledWith(
          'https://files.test/commercial-register.pdf',
          '_blank',
          'noopener,noreferrer',
        ),
      );
    } finally {
      open.mockRestore();
    }
  });

  it('an agent sees the documents but cannot replace them', async () => {
    fakeApi().helpers.setRole('agent');
    renderCompany('/company/settings/documents');
    expect((await doc('Commercial register', 1)).getByText('Approved')).toBeVisible();
    expect(main().queryByRole('heading', { name: 'Replace a document' })).not.toBeInTheDocument();
    expect(await companyStatus('/documents', { method: 'POST' })).toBe(403);
  });
});
