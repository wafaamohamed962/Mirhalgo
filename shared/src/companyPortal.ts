import type { CompanyStatus } from './api.js';
import type { CompanyActivity, InternationalScope } from './company.js';
import type { ChinaOrder, DomesticOrder, InternationalOrder, Order } from './schemas/orders.js';
import type { OfferDetails, OfferTotal } from './schemas/companyPortal.js';
import type { CompanyEventType, OfferStatus } from './marketplace.js';
import type { OfferTerms } from './schemas/companyPortal.js';
import type { CurrentMember } from './team.js';
import type { OrderStatus } from './portal.js';

/*
 * Company portal contract (MW_004 B1, real API since MW_005). Privacy rules live here too
 * (splitClientData / toCompanyOrder), so the API and the tests share them.
 */

// ── categories and offer templates (spec B2, B5) ─────────────────────────────────────────

/** Service categories, each with its own icon and colour in every list. */
export const SERVICE_CATEGORIES = [
  'sea',
  'international_land',
  'domestic_land',
  'air',
  'shein',
  'chinese_sites',
] as const;
export type ServiceCategory = (typeof SERVICE_CATEGORIES)[number];

/** The category of an order: international by mode, domestic land, China by source. */
export function categoryOf(order: Order | CompanyOrder): ServiceCategory {
  if (order.service === 'domestic') return 'domestic_land';
  if (order.service === 'china') return order.order.source === 'shein' ? 'shein' : 'chinese_sites';
  const { mode } = order.shipment;
  return mode === 'land' ? 'international_land' : mode;
}

/** The offer form follows the category; SHEIN and Chinese sites share one template. */
export const OFFER_TEMPLATES = [
  'sea',
  'international_land',
  'domestic_land',
  'air',
  'china',
] as const;
export type OfferTemplate = (typeof OFFER_TEMPLATES)[number];

export const TEMPLATE_OF: Record<ServiceCategory, OfferTemplate> = {
  sea: 'sea',
  international_land: 'international_land',
  domestic_land: 'domestic_land',
  air: 'air',
  shein: 'china',
  chinese_sites: 'china',
};

/** Total cost: foreign (USD / EUR) and/or EGP, or EGP only (spec B5). */
export const TOTAL_KIND: Record<OfferTemplate, 'dual' | 'egp'> = {
  sea: 'dual',
  international_land: 'dual',
  domestic_land: 'egp',
  air: 'dual',
  china: 'egp',
};
/** MW_006 §2.2: the ISO codes a "dual" total may use besides EGP. */
export const FOREIGN_CURRENCIES = ['USD', 'EUR', 'SAR', 'AED'] as const;
export type ForeignCurrency = (typeof FOREIGN_CURRENCIES)[number];

// ── statuses and ids ─────────────────────────────────────────────────────────────────

export const INQUIRY_STATUSES = ['awaiting_reply', 'replied'] as const;
export type InquiryStatus = (typeof INQUIRY_STATUSES)[number];

/** `suspended` blocks new offers and edits (MW_004 decision; set by `approve-company`). */
export const OFFER_SUBMISSION_STATUSES = ['allowed', 'suspended'] as const;
export type OfferSubmissionStatus = (typeof OFFER_SUBMISSION_STATUSES)[number];

/** Unique ids from a database sequence. */
export const OFFER_ID_PATTERN = /^OF-\d{6,}$/;
export const INQUIRY_ID_PATTERN = /^IQ-\d{6,}$/;

/** Shown on the overview (spec §4.2–§4.5). */
export const OVERVIEW_LIMITS = { awaitingOffer: 8, latestOffers: 5, inquiries: 5, activity: 10 };

/** The overview period (spec §4.1): offers by submission date, completions by completion date. */
export const DASHBOARD_RANGES = ['all', 'month', '30d'] as const;
export type DashboardRange = (typeof DASHBOARD_RANGES)[number];

/** "Our offers" filters (spec §5). `completed` = accepted offers whose order is completed. */
export const COMPANY_OFFER_FILTERS = [
  'all',
  'submitted',
  'accepted',
  'rejected',
  'not_selected',
  'completed',
  'order_cancelled',
  'withdrawn',
  'expired',
] as const;
export type CompanyOfferFilter = (typeof COMPANY_OFFER_FILTERS)[number];

/** Where each KPI card leads (spec §4.1). */
export const KPI_OFFER_FILTER = {
  offersSubmitted: 'all',
  offersAccepted: 'accepted',
  offersRejected: 'rejected',
  completedOrders: 'completed',
} as const satisfies Record<keyof CompanyKpis, CompanyOfferFilter>;

// ── privacy (spec §5, §8) ───────────────────────────────────────────────────────────

type ClientType = Order['contact']['clientType'];
type ChinaDelivery = ChinaOrder['delivery'];

/**
 * An order as a company sees it before acceptance: nothing that identifies or reaches the
 * client. Removed: the contact block (name, phone, WhatsApp, business name), the receiver
 * (China) and every detailed street address (trucking, pickup / delivery, loading /
 * unloading, China delivery). Countries, regions, cities, ports and airports stay, and so
 * does the client type and the seller's (supplier) address.
 */
export type CompanyOrder =
  | (Omit<InternationalOrder, 'contact'> & { clientType: ClientType })
  | (Omit<DomesticOrder, 'contact'> & { clientType: ClientType })
  | (Omit<ChinaOrder, 'contact' | 'delivery'> & {
      clientType: ClientType;
      delivery: Omit<ChinaDelivery, 'address' | 'receiverName' | 'receiverPhone'>;
    });

/** Only the winning company receives this, after acceptance (spec §1 decision 5). */
export type ClientContact = {
  name: string;
  phone: string;
  whatsapp: string;
  businessName: string | null;
  /** China orders: who receives the parcel. */
  receiverName: string | null;
  receiverPhone: string | null;
  /** Every street address of the order, by field ("trucking.originAddress", "delivery.address"). */
  addresses: Array<{ field: string; value: string }>;
};

const ADDRESS_FIELDS = [
  ['shipment', 'trucking', 'originAddress'],
  ['shipment', 'trucking', 'destinationAddress'],
  ['shipment', 'pickupAddress'],
  ['shipment', 'deliveryAddress'],
  ['shipment', 'loadingAddress'],
  ['shipment', 'unloadingAddress'],
  ['delivery', 'address'],
] as const;

/** Removes (and returns) the street addresses of a deep-copied order. */
function takeAddresses(order: Record<string, unknown>) {
  const found: ClientContact['addresses'] = [];
  for (const path of ADDRESS_FIELDS) {
    let parent: unknown = order;
    for (const key of path.slice(0, -1)) {
      parent =
        parent && typeof parent === 'object' ? (parent as Record<string, unknown>)[key] : undefined;
    }
    const key = path[path.length - 1]!;
    if (parent && typeof parent === 'object' && key in parent) {
      const value = (parent as Record<string, unknown>)[key];
      if (typeof value === 'string') found.push({ field: path.slice(1).join('.'), value });
      delete (parent as Record<string, unknown>)[key];
    }
  }
  return found;
}

/** The ONE place client data is removed from an order (API and tests). */
export function toCompanyOrder(order: Order): CompanyOrder {
  return splitClientData(order).order;
}

/** The company view of an order + the client data it removed (for the winner only). */
export function splitClientData(order: Order): { order: CompanyOrder; client: ClientContact } {
  const { contact, ...rest } = structuredClone(order);
  let receiverName: string | null = null;
  let receiverPhone: string | null = null;
  if (rest.service === 'china') {
    const delivery = rest.delivery as Partial<ChinaDelivery>;
    receiverName = delivery.receiverName ?? null;
    receiverPhone = delivery.receiverPhone ?? null;
    delete delivery.receiverName;
    delete delivery.receiverPhone;
  }
  const addresses = takeAddresses(rest as Record<string, unknown>);
  const whatsapp = contact.whatsappSameAsPhone
    ? contact.phone
    : (contact.whatsapp ?? contact.phone);
  return {
    order: { ...rest, clientType: contact.clientType } as CompanyOrder,
    client: {
      name: contact.fullName,
      phone: contact.phone,
      whatsapp,
      businessName: contact.businessName ?? null,
      receiverName,
      receiverPhone,
      addresses,
    },
  };
}

// ── responses (spec §7.1) ──────────────────────────────────────────────────────────────

/** GET /api/company/me: the company's own identity and portal settings. */
export type CompanyAccount = {
  id: string;
  legalName: string;
  /** Short display name; null → the legal name is shown. */
  alias: string | null;
  /** Login email (read-only here). */
  email: string;
  contactEmail: string;
  contactPhone: string;
  activities: CompanyActivity[];
  internationalScope: InternationalScope | null;
  accountStatus: CompanyStatus;
  offerSubmission: OfferSubmissionStatus;
  /** MW_006 §8.9: why offers are suspended (null while allowed). */
  suspensionReason: SuspensionReason | null;
  hideOffers: boolean;
  /** MW_006 §3: the logged-in member and what the role may do. */
  member: CurrentMember;
};

/** MW_006 §8.3 / §8.9 */
export const SUSPENSION_REASONS = ['document_expired', 'administration'] as const;
export type SuspensionReason = (typeof SUSPENSION_REASONS)[number];

/** A matched request in a list (available requests, the overview). */
export type CompanyRequest = {
  id: string;
  category: ServiceCategory;
  service: Order['service'];
  createdAt: string;
  status: OrderStatus;
  /** Every offer on the order, from every company. */
  offersCount: number;
  ourOffersCount: number;
  /** Not opened by this company yet ("New"). */
  isNew: boolean;
  /** MW_006 §2.1: "Not interested" (hidden from the list, restorable). */
  hidden: boolean;
};

/** MW_006 §2.1 */
export const REQUESTS_PAGE_SIZE = 20;
export const REQUEST_SORTS = ['newest', 'oldest'] as const;
export type RequestSort = (typeof REQUEST_SORTS)[number];
export const REQUEST_SERVICES = ['international', 'domestic', 'china'] as const;
export const REQUEST_MODES = ['sea', 'air', 'land'] as const;

/** GET /api/company/requests */
export type CompanyRequestPage = {
  items: CompanyRequest[];
  total: number;
  page: number;
  pageSize: number;
  hiddenCount: number;
};

/** GET /api/company/requests/:id */
export type CompanyRequestDetails = CompanyRequest & {
  order: CompanyOrder;
  /** Only for the company whose offer was accepted; null for everyone else. */
  client: ClientContact | null;
  /** File names only (no download links). */
  attachments: Array<{ name: string; slot: string }>;
};

export type CompanyOffer = {
  id: string;
  orderId: string;
  category: ServiceCategory;
  template: OfferTemplate;
  status: OfferStatus;
  /** The order's current status (Mark as delivered needs `in_progress`). */
  orderStatus: OrderStatus;
  details: OfferDetails;
  total: OfferTotal;
  createdAt: string;
  updatedAt: string;
  decidedAt: string | null;
  /** Rejected offers only (the client's optional reason). */
  rejectionReason: string | null;
  /** MW_006 §2.2 */
  validUntil: string | null;
  terms: OfferTerms;
  /** The member who sent / last edited it. */
  submittedBy: string | null;
  withdrawalReason: string | null;
  /** The order is still open: "Duplicate as new offer" is allowed. */
  orderOpen: boolean;
};

/** Another company's offer (mocked competitors page): a label number only. */
export type CompetitorOffer = {
  label: number;
  status: OfferStatus;
  template: OfferTemplate;
  createdAt: string;
  total: OfferTotal;
};

/** GET /api/company/competitors/:orderId (mock, out of scope in MW_005). */
export type CompetitorComparison = {
  orderId: string;
  category: ServiceCategory;
  ours: CompanyOffer[];
  competitors: CompetitorOffer[];
  /** Companies that hide their offers: counted, never returned. */
  hiddenCount: number;
};

/** GET /api/company/competitors (mock): one row per order with other companies' offers. */
export type CompetitorRow = {
  orderId: string;
  category: ServiceCategory;
  service: Order['service'];
  ours: Array<Pick<CompanyOffer, 'id' | 'status' | 'total'>>;
  visibleCount: number;
  hiddenCount: number;
};

export type CompanyInquiry = {
  id: string;
  orderId: string;
  offerId: string;
  category: ServiceCategory;
  status: InquiryStatus;
  question: string;
  createdAt: string;
  /** Read-only once sent. MW_006 §2.4: one optional file; the member who replied. */
  reply: {
    text: string;
    sentAt: string;
    by: string | null;
    attachment: { name: string } | null;
  } | null;
  /** Our offers on that order. */
  ours: Array<Pick<CompanyOffer, 'id' | 'status' | 'total'>>;
};

export type ActivityEntry = {
  id: string;
  type: CompanyEventType;
  at: string;
  orderId?: string;
  offerId?: string;
  inquiryId?: string;
  /** MW_006 §3.3: the member who did it (company actions). */
  actorName?: string;
};

/** Calculated on the server for the chosen period (spec §4.1). */
export type CompanyKpis = {
  offersSubmitted: number;
  offersAccepted: number;
  offersRejected: number;
  completedOrders: number;
};

/** The sidebar badges (spec §4.6). */
export type CompanyCounts = {
  requestsWithoutOffer: number;
  offersUnderReview: number;
  inquiriesAwaiting: number;
  /** MW_006 §1: shipments without an update for 3 days or more. */
  shipmentsNeedingUpdate: number;
  newReviews: number;
  /** Settings alerts (expiring / expired documents, pending service changes). */
  settingsAlerts: number;
  repliedTickets: number;
  unreadNotifications: number;
};

/** MW_006 §11: the second card row and the banners. */
export type CompanyOverviewExtras = {
  activeShipments: number;
  averageRating: number | null;
  reviewsCount: number;
  documentsExpiringSoon: number;
  banners: {
    offersSuspended: SuspensionReason | null;
    documentExpired: boolean;
    pendingServiceChange: boolean;
  };
};

/** GET /api/company/dashboard?range= (spec §4). Lists are already limited (OVERVIEW_LIMITS). */
export type CompanyDashboard = {
  range: DashboardRange;
  kpis: CompanyKpis;
  counts: CompanyCounts;
  offerSubmission: OfferSubmissionStatus;
  awaitingOffer: CompanyRequest[];
  latestOffers: CompanyOffer[];
  awaitingInquiries: CompanyInquiry[];
  activity: ActivityEntry[];
  extras: CompanyOverviewExtras;
};
