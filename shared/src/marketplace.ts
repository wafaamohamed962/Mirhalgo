import type { OrderRecord } from './orders.js';
import type { OfferTemplate, ServiceCategory } from './companyPortal.js';
import type { OfferDetails, OfferTerms, OfferTotal } from './schemas/companyPortal.js';
import type { OrderStatus, ServiceType } from './portal.js';
import type { ClientShipment } from './shipments.js';
import type { ClientReview } from './reviews.js';
import type { PaymentStatus } from './payments.js';

/*
 * MW_005: the client ↔ company marketplace. Order and offer lifecycles, the rules both sides
 * use, and the client's API shapes. The company's shapes live in `companyPortal.ts`.
 * The database enforces the same lifecycles (backend/supabase/migrations/2026120100000*).
 */

// ── lifecycles (spec §2) ──────────────────────────────────────────────────────────────────

/** Visible to matched companies and open for offers. */
export const OPEN_ORDER_STATUSES = [
  'awaiting_offers',
  'offers_received',
] as const satisfies readonly OrderStatus[];
export const isOrderOpen = (status: OrderStatus) =>
  (OPEN_ORDER_STATUSES as readonly OrderStatus[]).includes(status);

/** The client may cancel only before accepting an offer (spec §6.2). */
export const canCancelOrder = isOrderOpen;

export const OFFER_STATUSES = [
  'submitted',
  'accepted',
  'rejected',
  'not_selected',
  'order_cancelled',
  // MW_006 §2.3: withdrawn by the company / validity date passed before the client decided
  'withdrawn',
  'expired',
] as const;
export type OfferStatus = (typeof OFFER_STATUSES)[number];

/** `auto`: completed by the scheduled job 7 days after delivery (spec §1 decision 6). */
export const COMPLETION_MODES = ['manual', 'auto'] as const;
export type CompletionMode = (typeof COMPLETION_MODES)[number];

export const MARKETPLACE_RULES = {
  /** Days after "delivered" before the order completes on its own. */
  autoCompleteDays: 7,
  /** The request balance after a completed order (existing rule, spec §1 decision 7). */
  balanceResetTo: 5,
} as const;

/** MW_006 §2.2: offer validity ("Valid until"), in days from today (Cairo). */
export const OFFER_VALIDITY = { defaultDays: 7, minDays: 0, maxDays: 60 } as const;

/** Offers that may still be accepted / rejected by the client. */
export const isOfferOpen = (status: OfferStatus) => status === 'submitted';

// ── activity events (spec §4.5, §7.4) ─────────────────────────────────────────────────────

/** Company audience: the overview's recent activity. */
export const COMPANY_EVENT_TYPES = [
  'request_matched',
  'offer_submitted',
  'offer_updated',
  'offer_accepted',
  'offer_rejected',
  'offer_not_selected',
  'order_cancelled',
  'inquiry_received',
  'inquiry_replied',
  'order_delivered',
  'order_completed',
  // MW_006
  'offer_withdrawn',
  'offer_expired',
  'shipment_updated',
  'review_received',
  'review_replied',
  'privacy_changed',
  'member_joined',
  'member_deactivated',
] as const;
export type CompanyEventType = (typeof COMPANY_EVENT_TYPES)[number];

/** Client audience: written now, shown when notifications become real (plan §5 Q9). */
export const CLIENT_EVENT_TYPES = [
  'offer_received',
  'offer_updated',
  'inquiry_replied',
  'order_delivered',
  'order_completed',
  // MW_006
  'offer_withdrawn',
  'shipment_updated',
  'review_replied',
] as const;
export type ClientEventType = (typeof CLIENT_EVENT_TYPES)[number];

// ── client: My Orders (spec §6) ───────────────────────────────────────────────────────────

/** Status filters of My Orders; `all` includes orders from before MW_005 (`under_review`). */
export const CLIENT_ORDER_FILTERS = [
  'all',
  'awaiting_offers',
  'offers_received',
  'in_progress',
  'delivered',
  'completed',
  'cancelled',
] as const;
export type ClientOrderFilter = (typeof CLIENT_ORDER_FILTERS)[number];

export const CLIENT_ORDER_SORTS = ['newest', 'oldest'] as const;
export type ClientOrderSort = (typeof CLIENT_ORDER_SORTS)[number];

export const CLIENT_ORDERS_PAGE_SIZE = 10;

export type ClientOrderSummary = {
  reference: string;
  service: ServiceType;
  category: ServiceCategory;
  status: OrderStatus;
  submittedAt: string;
  updatedAt: string;
  offersCount: number;
  /** Offers the client has not opened yet ("New offer"). */
  newOffers: number;
};

/** GET /api/orders */
export type ClientOrderList = {
  items: ClientOrderSummary[];
  /** Offset of the next page; null on the last page. */
  nextCursor: number | null;
  total: number;
  counts: Record<ClientOrderFilter, number>;
  /** Orders with unseen offers: the My Orders sidebar badge. */
  withNewOffers: number;
};

/** The winning company, returned only after acceptance (spec §1 decision 5). */
export type WinnerCompany = {
  name: string;
  email: string;
  phone: string;
  whatsapp: string | null;
};

export type ClientInquiry = {
  id: string;
  question: string;
  askedAt: string;
  /** MW_006 §2.4: the reply may carry one file (download: /api/orders/:ref/files/:id). */
  reply: { text: string; sentAt: string; attachment: { id: string; name: string } | null } | null;
};

/** An offer as the client sees it: anonymous ("MirhalGo Partner #NNN") until accepted. */
export type ClientOffer = {
  id: string;
  /** Per order, in the order the companies first offered (plan answer). */
  partnerNumber: number;
  template: OfferTemplate;
  status: OfferStatus;
  details: OfferDetails;
  total: OfferTotal;
  submittedAt: string;
  /** Set when the company edited the offer after sending it ("Updated" tag). */
  updatedAt: string | null;
  rejectionReason: string | null;
  /** MW_006: the last day the client can accept it (Cairo date, YYYY-MM-DD). */
  validUntil: string | null;
  /** MW_006: what the price includes / excludes and the company's terms. */
  terms: OfferTerms;
  /** MW_006: set when the company withdrew it ("Withdrawn by the company"). */
  withdrawalReason: string | null;
  /** The winning company's identity; null for every other offer. */
  company: WinnerCompany | null;
  inquiries: ClientInquiry[];
  /** True when the client had not opened it before this response. */
  isNew: boolean;
};

export type OrderTimelineEntry = { status: OrderStatus; at: string };

/** GET /api/orders/:reference */
export type ClientOrderDetails = OrderRecord & {
  status: OrderStatus;
  category: ServiceCategory;
  updatedAt: string;
  offers: ClientOffer[];
  timeline: OrderTimelineEntry[];
  acceptedOfferId: string | null;
  deliveredAt: string | null;
  completedAt: string | null;
  completionMode: CompletionMode | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  /** MW_006 §12.1: the agreed total, copied from the accepted offer at acceptance. */
  agreedTotal: OfferTotal | null;
  paymentStatus: PaymentStatus;
  /** MW_006 §4.3: the winner's milestones and shared files; null before acceptance. */
  shipment: ClientShipment | null;
  /** MW_006 §6.1: the client's rating of the winner. */
  review: ClientReview | null;
  /** Completed, not rated yet: the review prompt. */
  canReview: boolean;
};

/** POST accept / reject / cancel / confirm-receipt: the order's new state. */
export type ClientOrderActionResult = { reference: string; status: OrderStatus };
