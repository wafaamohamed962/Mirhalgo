import { expect, test, type Locator, type Page } from '@playwright/test';
import { mockCompanyApi } from './marketplace';
import { mockMeApi, mockSupabase, seedSession, setLanguage } from './mocks';

/*
 * The MW_006 company sections in the browser: Shipments, Reviews, Reports, Settings, Team,
 * Notifications and Help & Support, over the same fakes of the real API as the unit tests
 * (mockCompanyApi serves the base fake + one fake per area). Each test runs on the portal
 * build at desktop size and at 360 px (portal-desktop / portal-mobile), and every new page is
 * checked for horizontal overflow in Arabic and English.
 */

let fake: Awaited<ReturnType<typeof mockCompanyApi>>;

test.beforeEach(async ({ page }) => {
  await seedSession(page, 'company');
  await mockSupabase(page, 'company', 'approved');
  await mockMeApi(page, 'company', 'approved');
  fake = await mockCompanyApi(page); // last: it runs first
});

const LOAD = { timeout: 15_000 };
const main = (page: Page) => page.getByRole('main');
/** The <section> that holds a heading (Shipment details). */
const sectionOf = (scope: Locator, heading: string) =>
  scope.locator('section').filter({
    has: scope.page().getByRole('heading', { name: heading, exact: true }),
  });
const pdf = (name: string) => ({
  name,
  mimeType: 'application/pdf',
  buffer: Buffer.from('%PDF-1.4\n%test\n'),
});
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test.describe('flows (English)', () => {
  test.beforeEach(async ({ page }) => {
    await setLanguage(page, 'en');
  });

  test('Shipments: list → details → an update with a file → Mark as delivered', async ({
    page,
  }) => {
    test.slow();
    await page.goto('/company/shipments');
    const active = main(page).getByRole('link', { name: 'MG1015' });
    await expect(active).toBeVisible(LOAD);
    await expect(main(page).getByText('Needs an update')).toBeVisible();
    await expect(main(page).getByRole('tab', { name: /Completed/ })).toContainText('2');
    await active.click();

    await expect(page).toHaveURL('/company/shipments/MG1015');
    await expect(page.getByRole('heading', { level: 1, name: 'Shipment MG1015' })).toBeVisible();
    // the client's contact is shown to the winning company only (spec §4.2)
    await expect(main(page).getByText('+201033334444').first()).toBeVisible();

    const progress = sectionOf(main(page), 'Progress');
    await progress.getByLabel('Milestone').selectOption('departed_china');
    await progress.getByLabel('Note (optional)').fill('Left Shenzhen today.');
    await progress.getByLabel('Tracking reference').fill('CN-TRK-77');
    await progress.getByLabel('File (optional)').setInputFiles(pdf('loading-photo.pdf'));
    await progress.getByRole('button', { name: 'Add update' }).click();
    await expect(page.getByText('Update added.')).toBeVisible();
    await expect(progress.getByText('Left Shenzhen today.')).toBeVisible();
    await expect(progress.getByRole('button', { name: 'loading-photo.pdf' })).toBeVisible();
    expect(fake.areas.shipments.helpers.details('MG1015').updates.at(-1)).toMatchObject({
      milestone: 'departed_china',
      file: { name: 'loading-photo.pdf' },
    });

    await progress.getByRole('button', { name: 'Mark as delivered' }).click();
    const dialog = page.getByRole('dialog', { name: 'Mark request MG1015 as delivered' });
    await dialog.getByRole('button', { name: 'Yes, it was delivered' }).click();
    await expect(page.getByText('The delivery was recorded.')).toBeVisible();
    await expect(progress.getByText(/waiting for the client to confirm receipt/)).toBeVisible();
    expect(fake.areas.shipments.helpers.ids('delivered')).toEqual(['MG1015']);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });

  test('Reviews: summary from the server; reply once', async ({ page }) => {
    await page.goto('/company/reviews');
    await expect(main(page).getByText('4 reviews')).toBeVisible(LOAD);
    await expect(main(page).getByRole('list', { name: 'Ratings by stars' })).toBeVisible();

    // the review card is the outer list item (its sub-ratings are a nested list)
    const karim = main(page).getByRole('listitem').filter({ hasText: 'Karim H.' }).first();
    await karim.getByRole('button', { name: 'Reply' }).click();
    await karim.getByLabel('Your reply').fill('Thank you, Karim!');
    await karim.getByRole('button', { name: 'Send reply' }).click();
    await expect(page.getByText('Reply saved.')).toBeVisible();
    await expect(karim.getByText('Thank you, Karim!')).toBeVisible();
    await expect(karim.getByRole('button', { name: 'Edit reply' })).toBeVisible();
    await expect(karim.getByRole('button', { name: 'Reply', exact: true })).toHaveCount(0);
    expect(fake.areas.reviews.helpers.find('rv-4')?.reply?.text).toBe('Thank you, Karim!');
  });

  test('Reports: the 7 reports, a period in the URL, CSV export with a BOM', async ({ page }) => {
    await page.goto('/company/reports');
    for (const title of [
      'Offers funnel',
      'Acceptance rate',
      'By service',
      'Ratings trend',
      'Shipments',
      'Business volume',
      'Team performance',
    ]) {
      await expect(main(page).getByRole('heading', { level: 2, name: title })).toBeVisible(LOAD);
    }
    await main(page).getByRole('tab', { name: 'Last 12 months' }).click();
    await expect(page).toHaveURL(/[?&]range=12m/);

    // the funnel is the first card: its Export CSV button is the first one
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      main(page).getByRole('button', { name: 'Export CSV' }).first().click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^mirhalgo-funnel-[\d-]+_[\d-]+\.csv$/);
    const bytes = await download.createReadStream().then(async (stream) => {
      const chunks: Buffer[] = [];
      for await (const chunk of stream) chunks.push(chunk as Buffer);
      return Buffer.concat(chunks);
    });
    // UTF-8 with a BOM, so Excel opens Arabic correctly (spec §7)
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(fake.areas.reports.state.exports.at(-1)).toMatchObject({
      type: 'funnel',
      query: { range: '12m' },
    });
  });

  test('Settings: opens Company profile; a tab saves; privacy saves at once', async ({ page }) => {
    await page.goto('/company/settings');
    await expect(page).toHaveURL('/company/settings/profile', LOAD);
    const name = main(page).getByLabel(/Display name/);
    await expect(name).toBeVisible(LOAD);
    const save = main(page).getByRole('button', { name: 'Save' });
    await expect(save).toBeDisabled();
    await name.fill('Golden Carrier Express');
    await save.click();
    await expect(page.getByText('Changes saved.')).toBeVisible();
    expect(fake.areas.settings.state.profile.displayName).toBe('Golden Carrier Express');

    await page.goto('/company/settings/privacy');
    const hide = main(page).getByRole('switch', {
      name: 'Hide our offers from competitor companies',
    });
    await expect(hide).not.toBeChecked(LOAD);
    // the switch is a visually hidden checkbox: click its label, as a user does
    await main(page)
      .locator('label')
      .filter({ hasText: 'Hide our offers from competitor companies' })
      .click();
    await expect(hide).toBeChecked();
    await expect.poll(() => fake.state.hideOffers).toBe(true);
  });

  test('Team: members, invite a Manager, revoke a pending invitation', async ({ page }) => {
    await page.goto('/company/settings/team');
    await expect(main(page).getByText('4 of 10 members')).toBeVisible(LOAD);

    // the invite form (the members' role selects are named "Role of …")
    await main(page).getByRole('textbox', { name: 'Email' }).fill('mariam@golden-carrier.test');
    await main(page)
      .getByRole('textbox', { name: /First name/ })
      .fill('Mariam');
    await main(page)
      .getByRole('textbox', { name: /Last name/ })
      .fill('Fathy');
    await main(page).getByRole('combobox', { name: 'Role', exact: true }).selectOption('manager');
    await main(page).getByRole('button', { name: 'Send invitation' }).click();
    await expect(page.getByText('Invitation sent.')).toBeVisible();
    await expect(main(page).getByText(/Mariam Fathy · Manager/)).toBeVisible();
    expect(fake.areas.settings.state.sentInvitations).toEqual(['mariam@golden-carrier.test']);

    const hana = main(page)
      .getByRole('listitem')
      .filter({ hasText: /Hana Saleh/ });
    await hana.getByRole('button', { name: 'Revoke' }).click();
    await expect(page.getByText('Invitation revoked.')).toBeVisible();
    await expect(main(page).getByText(/Hana Saleh/)).toHaveCount(0);
  });

  test('Notifications: the bell, Mark all as read, the page links to the shipment', async ({
    page,
  }) => {
    const { add } = fake.areas.notifications.helpers;
    add('ticket_replied', { ticketId: 'TK-000007' }, 60).readAt = new Date().toISOString();
    add('offer_accepted', { orderId: 'MG1015' }, 30);
    add('request_matched', { orderId: 'MG1029' }, 5);

    await page.goto('/company/overview');
    await page.getByRole('button', { name: 'Notifications, 2 unread' }).click(LOAD);
    await expect(page.getByText('New request MG1029 matches your services.')).toBeVisible();
    await page.getByRole('button', { name: 'Mark all as read' }).click();
    await expect(page.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible();
    expect(fake.areas.notifications.state.rows.every((n) => n.readAt)).toBe(true);

    await page.goto('/company/notifications');
    await main(page)
      .getByRole('link', { name: /The client accepted your offer on MG1015/ })
      .click(LOAD);
    await expect(page).toHaveURL('/company/shipments/MG1015');
  });

  test('Support: FAQ search, a new ticket with a file → its conversation', async ({ page }) => {
    await page.goto('/company/support');
    await expect(main(page).getByText('No tickets yet.')).toBeVisible(LOAD);
    const search = main(page).getByRole('searchbox', { name: 'Search the questions' });
    await search.fill('expires');
    await expect(main(page).getByText('What happens when an offer expires?')).toBeVisible();
    await expect(main(page).getByText('Which requests do we receive?')).toHaveCount(0);

    await main(page).getByRole('button', { name: 'New ticket' }).click();
    const dialog = page.getByRole('dialog', { name: 'New ticket' });
    await dialog.getByRole('combobox', { name: /Category/ }).selectOption('technical');
    await dialog.getByRole('textbox', { name: /Subject/ }).fill('Cannot upload a file');
    await dialog
      .getByRole('textbox', { name: /Message/ })
      .fill('The upload stops at 90 percent every time.');
    await dialog.getByLabel(/Attachment/).setInputFiles(pdf('screenshot.pdf'));
    await dialog.getByRole('button', { name: 'Send' }).click();

    await expect(page.getByText('Ticket TK-000001 sent to the support team.')).toBeVisible();
    await expect(page).toHaveURL('/company/support/tickets/TK-000001');
    await expect(
      page.getByRole('heading', { level: 1, name: 'TK-000001 — Cannot upload a file' }),
    ).toBeVisible();
    await expect(main(page).getByRole('button', { name: 'screenshot.pdf' })).toBeVisible();
    expect(fake.areas.support.state.uploads).toEqual([
      expect.objectContaining({ ticketId: 'TK-000001', name: 'screenshot.pdf' }),
    ]);
  });
});

// ── no horizontal overflow (AR + EN, desktop + 360 px) ───────────────────────────────────

const SETTINGS_TABS = [
  'profile',
  'services',
  'documents',
  'account',
  'contact',
  'team',
  'notifications',
  'privacy',
  'submission',
  'preferences',
  'billing',
  'danger',
];
const PAGES = [
  '/company/shipments',
  '/company/shipments?tab=completed',
  '/company/shipments/MG1015',
  '/company/reviews',
  '/company/reports',
  '/company/reports?range=12m',
  '/company/notifications',
  '/company/support',
  '/company/support/tickets/TK-000001',
  ...SETTINGS_TABS.map((tab) => `/company/settings/${tab}`),
];

for (const lang of ['ar', 'en'] as const) {
  test(`the MW_006 pages fit the screen (${lang})`, async ({ page }) => {
    test.slow();
    await setLanguage(page, lang);
    // content on every page: a ticket, notifications (one per kind of link)
    fake.areas.support.helpers.seedTicket({ subject: 'Invoice question', category: 'billing' });
    const { add } = fake.areas.notifications.helpers;
    add('offer_accepted', { orderId: 'MG1015' }, 30);
    add('ticket_replied', { ticketId: 'TK-000001' }, 10);

    for (const path of PAGES) {
      await page.goto(path);
      await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible(LOAD);
      // let the page's data arrive (polling keeps a slow rhythm, so this settles)
      await page.waitForLoadState('networkidle').catch(() => {});
      expect(await overflow(page), `${path} (${lang})`).toBeLessThanOrEqual(0);
    }
  });
}
