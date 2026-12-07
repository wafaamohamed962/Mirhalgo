import { expect, test, type Page } from '@playwright/test';
import { mockCompanyApi } from './marketplace';
import { mockMeApi, mockSupabase, seedSession, setLanguage, USER } from './mocks';

/*
 * Company portal shell (MW_004 B2) on the build with the MSW mocks on: an approved company's
 * stored session; role + status from GET /api/me (mocked here: it is the real API). Since
 * MW_005 the portal data is the real API too, answered by the unit-test fake (mockCompanyApi);
 * only Competitor offers and the settings saves still come from the service worker.
 */

const SECTIONS = ['overview', 'requests', 'offers', 'competitors', 'inquiries', 'settings'];

test.beforeEach(async ({ page }) => {
  await seedSession(page, 'company');
  await mockSupabase(page, 'company', 'approved');
  await mockMeApi(page, 'company', 'approved');
  await mockCompanyApi(page); // last: it runs first
});

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test('Arabic by default: RTL, sidebar on the right with 3 badges (desktop) / a drawer (mobile)', async ({
  page,
  isMobile,
}) => {
  await page.goto('/company');
  await expect(page).toHaveURL('/company/overview', { timeout: 15_000 });
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { level: 1, name: 'نظرة عامة' })).toBeVisible();
  // no alias in the real account: the legal name
  await expect(page.getByText('مرحبًا بكم، أليكس إكسبريس للشحن الدولي واللوجستيات')).toBeVisible();

  const sidebar = page.locator('aside');
  if (isMobile) {
    await expect(sidebar).toBeHidden();
    await page.getByRole('button', { name: 'فتح القائمة' }).click();
    const drawer = page.getByRole('dialog', { name: 'القائمة' });
    await expect(drawer.getByRole('link')).toHaveCount(10); // the 10 sections (MW_006 §1)
    await expect(drawer.getByText('حساب مقبول')).toBeVisible();
    await drawer.getByRole('link', { name: /^عروضنا المقدمة/ }).click();
    await expect(page).toHaveURL('/company/offers');
    await expect(drawer).toBeHidden();
  } else {
    const box = (await sidebar.boundingBox())!;
    expect(box.x + box.width).toBeGreaterThan(page.viewportSize()!.width - 2); // the right edge
    await expect(page.getByText('حساب مقبول')).toBeVisible();
    await expect(sidebar.getByText('مرحال جو — بوابة الشركات الشريكة')).toBeVisible();
    // badges: requests without our offer, offers awaiting the client, inquiries awaiting reply
    await expect(sidebar.getByRole('link', { name: /استفسارات العملاء \d+ / })).toBeVisible();
    await expect(sidebar.getByRole('link', { name: /الطلبات المتاحة \d+ / })).toBeVisible();
    await expect(sidebar.getByRole('link', { name: /عروضنا المقدمة \d+ / })).toBeVisible();
    await expect(sidebar.getByText(USER.email)).toBeVisible(); // the login email
  }
});

test('Overview (Arabic): 4 KPIs (links), the period, the 4 blocks, Submit offer → requests', async ({
  page,
}) => {
  await page.goto('/company/overview');
  // the first <dl> = the 4 KPIs; the second = the MW_006 §11 card row (shipments, rating…)
  const kpis = page.locator('dl').first().locator('> div');
  await expect(kpis).toHaveCount(4, { timeout: 15_000 });
  await expect(page.locator('dl').nth(1)).toBeVisible();
  await expect(page.getByText('نسبة التسليم في الموعد')).toHaveCount(0);
  await page.getByRole('button', { name: 'آخر 30 يومًا' }).click();
  await expect(page).toHaveURL('/company/overview?range=30d');
  await page.getByRole('link', { name: 'العروض المقبولة: عرض العروض' }).click();
  await expect(page).toHaveURL('/company/offers?status=accepted');
  await page.goto('/company/overview');
  for (const name of [
    'طلبات بانتظار عرضنا',
    'أحدث عروضنا',
    'استفسارات بانتظار الرد',
    'النشاط الأخير على الحساب',
  ]) {
    await expect(page.getByRole('region', { name })).toBeVisible();
  }
  const requests = page.getByRole('region', { name: 'طلبات بانتظار عرضنا' });
  await expect(requests.getByText('جديد').first()).toBeVisible();
  const submit = requests.getByRole('link', { name: /^تقديم عرض على الطلب MG\d+$/ }).first();
  const id = (await submit.getAttribute('aria-label'))!.match(/MG\d+/)![0];
  await submit.click();
  await expect(page).toHaveURL(`/company/requests?order=${id}&offer=new`);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

for (const lang of ['ar', 'en'] as const) {
  test(`every section fits the screen (${lang}); Back on every section but Overview`, async ({
    page,
  }) => {
    await setLanguage(page, lang);
    for (const section of SECTIONS) {
      await page.goto(`/company/${section}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15_000 });
      const back = page.getByRole('button', {
        name: lang === 'ar' ? 'رجوع إلى الصفحة السابقة' : 'Back to the previous page',
      });
      await expect(back).toHaveCount(section === 'overview' ? 0 : 1);
      expect(await overflow(page)).toBeLessThanOrEqual(0);
    }
  });
}

/** Opens a section inside the app (sidebar on desktop, the drawer on mobile). */
async function openSection(page: Page, isMobile: boolean, name: RegExp) {
  if (isMobile) {
    await page.getByRole('button', { name: 'Open the menu' }).click();
    await page.getByRole('dialog', { name: 'Menu' }).getByRole('link', { name }).click();
  } else {
    await page.locator('aside').getByRole('link', { name }).click();
  }
}

test('Back returns to the previous section, else Overview; customer URLs bounce back', async ({
  page,
  isMobile,
}) => {
  await setLanguage(page, 'en');
  await page.goto('/company/inquiries');
  await page.getByRole('button', { name: 'Back to the previous page' }).click();
  await expect(page).toHaveURL('/company/overview', { timeout: 15_000 }); // opened directly

  await openSection(page, isMobile, /^Available requests/);
  await expect(page).toHaveURL('/company/requests');
  await openSection(page, isMobile, /^Account settings/);
  await expect(page).toHaveURL('/company/settings/profile'); // Settings opens its first tab
  await page.getByRole('button', { name: 'Back to the previous page' }).click();
  await expect(page).toHaveURL('/company/requests');

  await page.goto('/app/orders');
  await expect(page).toHaveURL('/company/overview', { timeout: 15_000 });
});
