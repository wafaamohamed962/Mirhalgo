import { http, HttpResponse } from 'msw';
import {
  COMPANY_CATEGORIES,
  COMPANY_SORTS,
  REVIEW_SORTS,
  type CompanyCard,
  type CompanyProfile,
  type Review,
} from '@mirhalgo/shared';

/*
 * A test stand-in for the REAL companies directory (MW_006 §6.2, backend/src/services/
 * directory.ts): GET /api/companies?q=&category=&sort=, GET /api/companies/:id and
 * GET /api/companies/:id/reviews?sort=newest|highest. Same filters, sorts and 400 / 404 as the
 * API. There is no rating endpoint any more: a rating comes from a completed order.
 * Every company and person here is fictional.
 */

const DAY = 24 * 60 * 60 * 1000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

const company = (
  id: string,
  name: string,
  categories: CompanyProfile['categories'],
  rating: number,
  reviewsCount: number,
  completedOrders: number,
  extra: Partial<CompanyProfile> = {},
): CompanyProfile => ({
  id,
  name,
  logoUrl: null,
  categories,
  rating,
  reviewsCount,
  completedOrders,
  topRated: rating >= 4.5 && reviewsCount >= 3,
  about: 'شركة شحن وتخليص جمركي تخدم المستوردين والتجار في مصر، مع فريق متابعة حتى وصول الشحنة.',
  yearsInBusiness: 8,
  services: ['door_to_door'],
  coveredGovernorates: ['cairo', 'giza', 'alexandria'],
  allGovernorates: false,
  ...extra,
});

export function fakeDirectoryCompanies(): CompanyProfile[] {
  return [
    company('co_nile', 'Nile Bridge Logistics', ['international', 'customs'], 4.8, 126, 412, {
      yearsInBusiness: 14,
      services: ['sea_freight', 'air_freight', 'customs_clearance', 'door_to_door'],
    }),
    company('co_delta', 'دلتا للشحن والنقل', ['domestic'], 4.6, 88, 960, {
      allGovernorates: true,
      coveredGovernorates: [],
    }),
    company('co_dragon', 'Red Dragon Sourcing', ['china'], 4.9, 203, 1350, {
      services: ['purchasing', 'consolidation'],
    }),
    company('co_pharos', 'فاروس للتخليص الجمركي', ['customs'], 4.4, 47, 230, {
      services: ['sea_freight', 'air_freight', 'customs_clearance'],
      coveredGovernorates: ['alexandria', 'port_said', 'suez'],
    }),
    company('co_sinai', 'Sinai Express', ['domestic'], 4.1, 35, 310, {
      coveredGovernorates: ['north_sinai', 'south_sinai', 'ismailia', 'suez'],
    }),
    company('co_lotus', 'Lotus Freight', ['international'], 4.7, 64, 280, {
      services: ['sea_freight', 'air_freight'],
    }),
    company('co_gate', 'بوابة الصين للتسوق', ['china'], 4.5, 151, 2210, {
      services: ['purchasing', 'consolidation'],
    }),
    company('co_horus', 'Horus Global Shipping', ['international', 'customs'], 4.3, 29, 145),
    company('co_upper', 'الصعيد للنقل البري', ['domestic'], 4.2, 41, 520, {
      coveredGovernorates: ['minya', 'asyut', 'sohag', 'qena', 'luxor', 'aswan'],
    }),
    company('co_canal', 'Canal Line Cargo', ['international', 'domestic'], 3.9, 18, 96),
    company('co_yangtze', 'Yangtze Link', ['china', 'customs'], 4.6, 72, 640),
    company('co_alex', 'Alex Port Services', ['customs', 'international'], 4.0, 22, 133),
  ];
}

const review = (
  id: string,
  author: string,
  rating: number,
  comment: string,
  age: number,
): Review => ({ id, author, rating, comment, createdAt: ago(age) });

/** Newest first, as the API stores them; the reply follows the comment ("— …"). */
export function fakeDirectoryReviews(): Record<string, Review[]> {
  return {
    co_nile: [
      review('r1', 'أحمد م.', 4, 'اكتمل التخليص في يومين، وكان التواصل ممتازًا.', 3 * DAY),
      review(
        'r2',
        'Sara K.',
        5,
        'Good price and updates every day.\n— Thank you, Sara. We are glad to help.',
        9 * DAY,
      ),
      review('r3', 'محمود ع.', 3, 'أفضل شركة تعاملت معها في الشحن البحري.', 20 * DAY),
    ],
    co_dragon: [
      review('r4', 'نور هـ.', 5, 'جمعوا طلبات شي إن في شحنة واحدة ووفّروا عليّ الكثير.', 2 * DAY),
      review('r5', 'Omar T.', 4, 'Reliable, but the consolidation took a week.', 15 * DAY),
    ],
  };
}

export type FakeDirectory = {
  companies: CompanyProfile[];
  reviews: Record<string, Review[]>;
};

const toCard = ({
  id,
  name,
  logoUrl,
  categories,
  rating,
  reviewsCount,
  completedOrders,
  topRated,
}: CompanyProfile): CompanyCard => ({
  id,
  name,
  logoUrl,
  categories,
  rating,
  reviewsCount,
  completedOrders,
  topRated,
});

const oneOf = <T extends string>(list: readonly T[], value: string | null): value is T | null =>
  value === null || (list as readonly string[]).includes(value);

export function createDirectoryApi(state: FakeDirectory) {
  const ok = (data: unknown) => HttpResponse.json({ ok: true, data });
  const fail = (status: number, code: string) =>
    HttpResponse.json({ ok: false, error: { code, message: code } }, { status });
  const find = (id: unknown) => state.companies.find((c) => c.id === id);

  return [
    http.get('*/api/companies', ({ request }) => {
      const params = new URL(request.url).searchParams;
      const q = params.get('q')?.trim().toLowerCase();
      const category = params.get('category');
      const sort = params.get('sort');
      if (!oneOf(COMPANY_CATEGORIES, category) || !oneOf(COMPANY_SORTS, sort)) {
        return fail(400, 'VALIDATION_ERROR');
      }
      const cards = state.companies
        .filter(
          (c) =>
            (!q || c.name.toLowerCase().includes(q)) &&
            (!category || c.categories.includes(category)),
        )
        .map(toCard)
        .sort((a, b) =>
          sort === 'name'
            ? a.name.localeCompare(b.name)
            : sort === 'most_completed'
              ? b.completedOrders - a.completedOrders
              : b.rating - a.rating || b.reviewsCount - a.reviewsCount,
        );
      return ok(cards);
    }),
    http.get('*/api/companies/:id', ({ params }) => {
      const found = find(params.id);
      return found ? ok(found) : fail(404, 'NOT_FOUND');
    }),
    http.get('*/api/companies/:id/reviews', ({ params, request }) => {
      const sort = new URL(request.url).searchParams.get('sort');
      if (!oneOf(REVIEW_SORTS, sort)) return fail(400, 'VALIDATION_ERROR');
      const items = [...(state.reviews[String(params.id)] ?? [])];
      if (sort === 'highest') items.sort((a, b) => b.rating - a.rating);
      return ok(items);
    }),
  ];
}
