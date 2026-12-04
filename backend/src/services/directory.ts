import {
  GOVERNORATES,
  type CompanyCard,
  type CompanyCategory,
  type CompanyProfile,
  type CompanySort,
  type Governorate,
  type Review,
} from '@mirhalgo/shared';
import type { DirectoryCompanyRaw } from '../types/database.js';
import { notFound, rpc } from './marketplace.js';
import { publicReviews } from './reviews.js';
import { publicProfile } from './companySettings.js';

/*
 * MW_006 §6.2: the client directory on real data (it was mocked): approved, active companies
 * with ratings and reviews calculated on the server. Clients can no longer send ratings here;
 * a rating comes only from a completed order (POST /api/orders/:ref/review).
 */

const TOP_RATED = { rating: 4.5, reviews: 3 };

function categories(raw: DirectoryCompanyRaw): CompanyCategory[] {
  const list: CompanyCategory[] = [];
  if (raw.activities.includes('international')) {
    if (raw.internationalScope !== 'customs') list.push('international');
    if (raw.internationalScope === 'customs' || raw.internationalScope === 'both')
      list.push('customs');
  }
  if (raw.activities.includes('china')) list.push('china');
  if (raw.activities.includes('domestic')) list.push('domestic');
  return list;
}

/** Egyptian region ids (ISO 3166-2 "EG-C") → the governorate slugs the UI translates. */
const REGION_TO_GOVERNORATE: Record<string, Governorate> = {
  'EG-C': 'cairo',
  'EG-GZ': 'giza',
  'EG-ALX': 'alexandria',
  'EG-KB': 'qalyubia',
  'EG-SHR': 'sharqia',
  'EG-DK': 'dakahlia',
  'EG-GH': 'gharbia',
  'EG-MNF': 'monufia',
  'EG-BH': 'beheira',
  'EG-KFS': 'kafr_el_sheikh',
  'EG-DT': 'damietta',
  'EG-PTS': 'port_said',
  'EG-IS': 'ismailia',
  'EG-SUZ': 'suez',
  'EG-SIN': 'north_sinai',
  'EG-JS': 'south_sinai',
  'EG-BA': 'red_sea',
  'EG-FYM': 'faiyum',
  'EG-BNS': 'beni_suef',
  'EG-MN': 'minya',
  'EG-AST': 'asyut',
  'EG-SHG': 'sohag',
  'EG-KN': 'qena',
  'EG-LX': 'luxor',
  'EG-ASN': 'aswan',
  'EG-WAD': 'new_valley',
  'EG-MT': 'matrouh',
};

function services(raw: DirectoryCompanyRaw): string[] {
  const keys: string[] = [];
  if (raw.activities.includes('international')) {
    keys.push('sea_freight', 'air_freight');
    if (raw.internationalScope !== 'shipping') keys.push('customs_clearance');
  }
  if (raw.activities.includes('china')) keys.push('purchasing', 'consolidation');
  if (raw.activities.includes('domestic')) keys.push('door_to_door');
  return keys;
}

const toCard = (raw: DirectoryCompanyRaw, logoUrl: string | null = null): CompanyCard => {
  const rating = raw.rating === null ? 0 : Number(raw.rating);
  return {
    id: raw.id,
    name: raw.displayName,
    logoUrl,
    categories: categories(raw),
    rating,
    reviewsCount: raw.reviewsCount,
    completedOrders: raw.completedOrders,
    topRated: rating >= TOP_RATED.rating && raw.reviewsCount >= TOP_RATED.reviews,
  };
};

/** GET /api/companies?q=&category=&sort= (customers). */
export async function listDirectory(params: {
  q?: string;
  category?: CompanyCategory;
  sort?: CompanySort;
}): Promise<CompanyCard[]> {
  const rows = await rpc('directory_companies', {});
  const q = params.q?.trim().toLowerCase();
  const cards = rows
    .map((raw) => toCard(raw))
    .filter(
      (c) =>
        (!q || c.name.toLowerCase().includes(q)) &&
        (!params.category || c.categories.includes(params.category)),
    );
  const sort = params.sort ?? 'top_rated';
  return cards.sort((a, b) =>
    sort === 'name'
      ? a.name.localeCompare(b.name)
      : sort === 'most_completed'
        ? b.completedOrders - a.completedOrders
        : b.rating - a.rating || b.reviewsCount - a.reviewsCount,
  );
}

/** GET /api/companies/:id (customers): the public profile with real averages. */
export async function getDirectoryCompany(id: string, lang: 'ar' | 'en'): Promise<CompanyProfile> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const [raw] = await rpc('directory_companies', { p_company: id });
  const profile = await publicProfile(id);
  if (!raw || !profile) throw notFound();
  const regions = raw.domesticRegions
    .map((r) => REGION_TO_GOVERNORATE[r])
    .filter((g): g is Governorate => Boolean(g) && GOVERNORATES.includes(g!));
  return {
    ...toCard(raw, profile.logoUrl),
    about: (lang === 'en' ? (raw.aboutEn ?? raw.aboutAr) : (raw.aboutAr ?? raw.aboutEn)) ?? '',
    yearsInBusiness: raw.yearsInBusiness ?? 0,
    services: services(raw),
    coveredGovernorates: regions,
    allGovernorates: Boolean(raw.domesticAllRegions),
    // ratings come only from completed orders now (MW_006 §6.2)
    canRate: false,
    myRating: null,
  };
}

/** GET /api/companies/:id/reviews?sort= (customers). */
export async function listDirectoryReviews(id: string, sort?: string): Promise<Review[]> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const reviews = await publicReviews(id);
  const items = reviews.map((r) => ({
    id: r.id,
    author: r.clientName,
    rating: r.overall,
    comment: [r.comment, r.reply ? `— ${r.reply.text}` : null].filter(Boolean).join('\n'),
    createdAt: r.createdAt,
    likes: 0,
    dislikes: 0,
    myReaction: null,
  }));
  if (sort === 'highest') items.sort((a, b) => b.rating - a.rating);
  if (sort === 'lowest') items.sort((a, b) => a.rating - b.rating);
  return items;
}
