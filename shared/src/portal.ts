/**
 * Customer portal API contract (MW_002 Part B). The web app is built against these shapes
 * with MSW mocks; the real API (later plans) must return exactly the same ones, so
 * switching means only removing the mocks. Dates are ISO strings, money is EGP.
 */
import type { Gender } from './schemas/auth.js';
import type { Governorate } from './company.js';

export const SERVICE_TYPES = ['international', 'domestic', 'china'] as const;
export type ServiceType = (typeof SERVICE_TYPES)[number];

/** Request quota (spec B3): the "X of 5" total shown to the customer. */
export const MAX_REQUEST_ATTEMPTS = 5;
/** Requests granted when a customer verifies the email (MW_003 B7, backfilled for MW_001 users). */
export const INITIAL_REQUEST_BALANCE = 5;
/** "Send to all companies in this category": max companies per request (decision 19). */
export const MAX_COMPANIES_PER_REQUEST = 10;

// ── profile ────────────────────────────────────────────────────────────────

export type Me = {
  id: string;
  firstName: string;
  lastName: string;
  gender: Gender;
  email: string;
  phone: string;
  avatarUrl: string | null;
};

// ── requests & orders ──────────────────────────────────────────────────────

export type Attempts = { remaining: number; total: number };

export type RequestDraft = { service: ServiceType; updatedAt: string };

/**
 * GET /api/me/summary (MW_003 B2, real API): what the New Request page needs in one call.
 * `drafts`: one per service with a saved draft (B3), most recent first.
 */
export type MeSummary = {
  firstName: string;
  gender: Gender;
  balance: Attempts;
  drafts: RequestDraft[];
};

/**
 * Order statuses the client can see (MW_005 spec §2). `under_review` is only on orders from
 * before MW_005 (no admin step since then); the database enum also keeps two unused values.
 */
export const ORDER_STATUSES = [
  'under_review',
  'awaiting_offers',
  'offers_received',
  // MW_006 §12.3: between acceptance and in_progress, only while PAYMENTS_ENABLED=true
  'awaiting_payment',
  'in_progress',
  'delivered',
  'completed',
  'cancelled',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

// ── companies directory ────────────────────────────────────────────────────

export const COMPANY_CATEGORIES = ['international', 'customs', 'china', 'domestic'] as const;
export type CompanyCategory = (typeof COMPANY_CATEGORIES)[number];

export const COMPANY_SORTS = ['top_rated', 'most_completed', 'name'] as const;
export type CompanySort = (typeof COMPANY_SORTS)[number];

export type CompanyCard = {
  id: string;
  /** Hidden by the UI when company identity is off (pending product decision, spec B5). */
  name: string;
  logoUrl: string | null;
  categories: CompanyCategory[];
  rating: number;
  reviewsCount: number;
  completedOrders: number;
  topRated: boolean;
};

export type CompanyProfile = CompanyCard & {
  about: string;
  yearsInBusiness: number;
  /** i18n keys under `portal.companyServices.*`. */
  services: string[];
  /** Empty with `allGovernorates` = covers all of Egypt. */
  coveredGovernorates: Governorate[];
  allGovernorates: boolean;
};

/**
 * GET /api/companies/:id/reviews?sort= (MW_006 §6.2: real reviews from completed orders; a
 * rating is given from the order, never from the profile).
 */
export const REVIEW_SORTS = ['newest', 'highest'] as const;
export type ReviewSort = (typeof REVIEW_SORTS)[number];

export type Review = {
  id: string;
  /** "Sara A.": never the client's full name. */
  author: string;
  rating: number;
  /** The comment, then the company's public reply ("— …") if any. */
  comment: string;
  createdAt: string;
};

// ── notifications ──────────────────────────────────────────────────────────

export const NOTIFICATION_EVENTS = [
  'new_offer',
  'order_status',
  'question_reply',
  'security',
  'news',
] as const;
export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number];

export type AppNotification = {
  id: string;
  event: NotificationEvent;
  /** Interpolation values for `portal.notifications.text.<event>`. */
  params: Record<string, string>;
  createdAt: string;
  read: boolean;
  /** In-app path the item opens. */
  link: string;
};

export type NotificationPrefs = Record<NotificationEvent, { inApp: boolean; email: boolean }>;

// ── account ────────────────────────────────────────────────────────────────

export type DeviceSession = {
  id: string;
  device: string;
  browser: string;
  location: string;
  lastActive: string;
  current: boolean;
};

export type LoginActivity = {
  id: string;
  at: string;
  device: string;
  location: string;
  success: boolean;
};

export type SecurityOverview = { sessions: DeviceSession[]; activity: LoginActivity[] };

export type Address = {
  id: string;
  label: string;
  governorate: Governorate;
  city: string;
  street: string;
  landmark: string;
  phone: string;
  isDefault: boolean;
};

export type BalanceEntry = {
  id: string;
  at: string;
  orderReference: string | null;
  type: 'request' | 'refund' | 'bonus';
  before: number;
  after: number;
  /** i18n key under `portal.balance.reasons.*`. */
  reason: string;
};

export type Balance = Attempts & { history: BalanceEntry[] };

// ── support ────────────────────────────────────────────────────────────────

export const TICKET_CATEGORIES = ['order', 'offer', 'payment', 'account', 'other'] as const;
export type TicketCategory = (typeof TICKET_CATEGORIES)[number];
export type TicketStatus = 'open' | 'in_progress' | 'resolved';

export type TicketMessage = {
  id: string;
  from: 'customer' | 'support';
  body: string;
  at: string;
  attachment: { name: string; size: number } | null;
};

export type TicketSummary = {
  id: string;
  reference: string;
  subject: string;
  category: TicketCategory;
  status: TicketStatus;
  orderReference: string | null;
  updatedAt: string;
};

export type Ticket = TicketSummary & { messages: TicketMessage[] };
