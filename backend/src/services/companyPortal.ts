import {
  OVERVIEW_LIMITS,
  TEMPLATE_OF,
  splitClientData,
  type ActivityEntry,
  type CompanyAccount,
  type CompanyDashboard,
  type CompanyEventType,
  type CompanyInquiry,
  type CompanyOffer,
  type CompanyOfferFilter,
  type CompanyRequest,
  type CompanyRequestDetails,
  type DashboardRange,
  type InquiryStatus,
  type OfferDetails,
  type OfferValues,
  type Order,
} from '@mirhalgo/shared';
import { logEvent } from '../lib/logger.js';
import { db } from '../lib/supabase.js';
import type { AuthUser } from '../middleware/requireAuth.js';
import type { CompanyRequestRow, InquiryRow, OfferRow } from '../types/database.js';
import { getCompanyStatus } from './companies.js';
import {
  invalid,
  notFound,
  offerArgs,
  offerTotal,
  orderInfo,
  rowsOf,
  rpc,
  type OrderInfo,
} from './marketplace.js';
import { loadOrder } from './orders.js';

/*
 * /api/company/* (MW_005 spec §4, §5, §7.1). Every read is scoped to the calling company:
 * orders only through a match, offers / inquiries / events only its own. Order data goes
 * through splitClientData: client contact data and street addresses only reach the company
 * whose offer was accepted (spec §5, §8). Writes go through the marketplace functions.
 */

/** Lists are capped: the portal shows recent work; older items stay reachable by search. */
const LIST_LIMIT = 500;

const OFFER_COLUMNS =
  'id, order_id, company_id, template, details, foreign_amount, foreign_currency, egp_amount, status, rejection_reason, submitted_at, updated_at, edited_at, decided_at, client_seen_at';

// ── mapping ─────────────────────────────────────────────────────────────────────────────

function toRequest(row: CompanyRequestRow): CompanyRequest {
  return {
    id: row.reference,
    category: row.category,
    service: row.service,
    createdAt: row.submitted_at,
    status: row.status,
    offersCount: row.offers_count,
    ourOffersCount: row.our_offers_count,
    isNew: row.first_viewed_at === null,
  };
}

function toOffer(row: OfferRow, order: OrderInfo): CompanyOffer {
  return {
    id: row.id,
    orderId: order.reference,
    category: order.category,
    template: row.template,
    status: row.status,
    orderStatus: order.status,
    details: row.details as OfferDetails,
    total: offerTotal(row),
    createdAt: row.submitted_at,
    updatedAt: row.edited_at ?? row.submitted_at,
    decidedAt: row.decided_at,
    rejectionReason: row.rejection_reason,
  };
}

async function withOrders(rows: OfferRow[]): Promise<CompanyOffer[]> {
  const orders = await orderInfo(rows.map((r) => r.order_id));
  return rows.flatMap((row) => {
    const order = orders.get(row.order_id);
    return order ? [toOffer(row, order)] : [];
  });
}

/** Cancelled / completed orders: their open questions no longer need a reply. */
const CLOSED_ORDER_STATUSES = new Set(['cancelled', 'completed']);

async function toInquiries(company: string, rows: InquiryRow[]): Promise<CompanyInquiry[]> {
  const orderIds = [...new Set(rows.map((r) => r.order_id))];
  const [orders, ours] = await Promise.all([
    orderInfo(orderIds),
    orderIds.length
      ? rowsOf(
          db
            .from('offers')
            .select('id, order_id, status, foreign_amount, foreign_currency, egp_amount')
            .eq('company_id', company)
            .in('order_id', orderIds)
            .order('submitted_at'),
        )
      : Promise.resolve([]),
  ]);
  return rows.flatMap((row) => {
    const order = orders.get(row.order_id);
    if (!order) return [];
    return [
      {
        id: row.id,
        orderId: order.reference,
        offerId: row.offer_id,
        category: order.category,
        status: row.status,
        question: row.question,
        createdAt: row.asked_at,
        reply: row.reply && row.replied_at ? { text: row.reply, sentAt: row.replied_at } : null,
        ours: ours
          .filter((o) => o.order_id === row.order_id)
          .map((o) => ({ id: o.id, status: o.status, total: offerTotal(o) })),
      },
    ];
  });
}

const contains = (value: string, q: string) => value.toLowerCase().includes(q.toLowerCase());

// ── account ─────────────────────────────────────────────────────────────────────────────

/** GET /api/company/me. Alias / contact settings stay mocked (plan §5 Q2). */
export async function getAccount(user: AuthUser): Promise<CompanyAccount> {
  const [company, profile, services, status] = await Promise.all([
    db
      .from('companies')
      .select('id, legal_name, activities, offer_submission')
      .eq('id', user.id)
      .maybeSingle(),
    db.from('profiles').select('email, phone').eq('id', user.id).maybeSingle(),
    db
      .from('company_services')
      .select('international_scope')
      .eq('company_id', user.id)
      .maybeSingle(),
    getCompanyStatus(user.id),
  ]);
  for (const r of [company, profile, services]) if (r.error) throw r.error;
  if (!company.data || !profile.data || !status) throw notFound();
  const row = company.data as unknown as {
    id: string;
    legal_name: string;
    activities: CompanyAccount['activities'];
    offer_submission: CompanyAccount['offerSubmission'];
  };
  return {
    id: row.id,
    legalName: row.legal_name,
    alias: null,
    email: profile.data.email,
    contactEmail: profile.data.email,
    contactPhone: profile.data.phone,
    activities: row.activities,
    internationalScope:
      (services.data as { international_scope: CompanyAccount['internationalScope'] } | null)
        ?.international_scope ?? null,
    accountStatus: status,
    offerSubmission: row.offer_submission,
    hideOffers: false,
  };
}

// ── requests ────────────────────────────────────────────────────────────────────────────

/** GET /api/company/requests: matched orders that are still open, newest first. */
export async function listRequests(user: AuthUser, q?: string): Promise<CompanyRequest[]> {
  const rows = await rpc('company_requests', { p_company: user.id });
  return rows.map(toRequest).filter((r) => !q || contains(r.id, q));
}

/** One matched order (any status). 404 when the company was never matched to it. */
async function matchedOrder(user: AuthUser, reference: string) {
  const [row] = await rpc('company_requests', { p_company: user.id, p_reference: reference });
  if (!row) throw notFound();
  return row;
}

/** GET /api/company/requests/:id: the order without client data (the winner gets it). */
export async function getRequest(
  user: AuthUser,
  reference: string,
): Promise<CompanyRequestDetails> {
  const match = await matchedOrder(user, reference);
  const { record } = await loadOrder({ reference });
  if (match.first_viewed_at === null) {
    const { error } = await db
      .from('order_company_matches')
      .update({ first_viewed_at: new Date().toISOString() })
      .eq('order_id', match.order_id)
      .eq('company_id', user.id)
      .is('first_viewed_at', null);
    if (error) throw error;
  }
  const { order, client } = splitClientData(record.order as Order);
  return {
    ...toRequest(match),
    order,
    client: match.accepted_offer_company === user.id ? client : null,
    attachments: record.attachments.map((a) => ({ name: a.name, slot: a.slot })),
  };
}

// ── offers ──────────────────────────────────────────────────────────────────────────────

async function ownOffer(user: AuthUser, id: string): Promise<OfferRow> {
  const { data, error } = await db
    .from('offers')
    .select(OFFER_COLUMNS)
    .eq('id', id)
    .eq('company_id', user.id)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw notFound();
  return data as OfferRow;
}

async function offerById(user: AuthUser, id: string): Promise<CompanyOffer> {
  const [offer] = await withOrders([await ownOffer(user, id)]);
  if (!offer) throw notFound();
  return offer;
}

/** POST /api/company/requests/:id/offers. The template must be the order's (spec B5). */
export async function submitOffer(
  user: AuthUser,
  reference: string,
  offer: OfferValues,
  ip?: string,
): Promise<CompanyOffer> {
  const match = await matchedOrder(user, reference);
  if (TEMPLATE_OF[match.category] !== offer.template) throw invalid();
  const id = await rpc('submit_offer', {
    p_company: user.id,
    p_reference: reference,
    p_template: offer.template,
    ...offerArgs(offer),
  });
  logEvent('offer_submitted', ip, { userId: user.id, reference });
  return offerById(user, id);
}

/** PATCH /api/company/offers/:id: only `submitted` offers on an open order (checked in SQL). */
export async function updateOffer(
  user: AuthUser,
  id: string,
  offer: OfferValues,
): Promise<CompanyOffer> {
  const current = await ownOffer(user, id);
  if (current.template !== offer.template) throw invalid();
  await rpc('update_offer', { p_company: user.id, p_offer: id, ...offerArgs(offer) });
  return offerById(user, id);
}

/** GET /api/company/offers?status=&q= (spec §5 filters). */
export async function listOffers(
  user: AuthUser,
  { status, q }: { status: CompanyOfferFilter; q?: string },
): Promise<CompanyOffer[]> {
  let query = db
    .from('offers')
    .select(OFFER_COLUMNS)
    .eq('company_id', user.id)
    .order('submitted_at', { ascending: false })
    .limit(LIST_LIMIT);
  if (status !== 'all') query = query.eq('status', status === 'completed' ? 'accepted' : status);
  const offers = await withOrders((await rowsOf(query)) as OfferRow[]);
  return offers.filter(
    (offer) =>
      (status !== 'completed' || offer.orderStatus === 'completed') &&
      (!q || contains(offer.orderId, q) || contains(offer.id, q)),
  );
}

/** POST /api/company/offers/:id/delivered: the winner marks the shipment delivered. */
export async function markDelivered(user: AuthUser, id: string, ip?: string) {
  await rpc('mark_delivered', { p_company: user.id, p_offer: id });
  const offer = await offerById(user, id);
  logEvent('order_delivered', ip, { userId: user.id, reference: offer.orderId });
  return offer;
}

// ── inquiries ───────────────────────────────────────────────────────────────────────────

/** GET /api/company/inquiries?status=&q= */
export async function listInquiries(
  user: AuthUser,
  { status, q }: { status: 'all' | InquiryStatus; q?: string },
): Promise<CompanyInquiry[]> {
  let query = db
    .from('inquiries')
    .select('*')
    .eq('company_id', user.id)
    .order('asked_at', { ascending: false })
    .limit(LIST_LIMIT);
  if (status !== 'all') query = query.eq('status', status);
  const inquiries = await toInquiries(user.id, await rowsOf(query));
  return inquiries.filter(
    (i) => !q || contains(i.id, q) || contains(i.orderId, q) || contains(i.question, q),
  );
}

/** POST /api/company/inquiries/:id/reply: once, final. */
export async function replyInquiry(
  user: AuthUser,
  id: string,
  reply: string,
): Promise<CompanyInquiry> {
  await rpc('reply_inquiry', { p_company: user.id, p_inquiry: id, p_reply: reply });
  const { data, error } = await db.from('inquiries').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data) throw notFound();
  const [inquiry] = await toInquiries(user.id, [data]);
  if (!inquiry) throw notFound();
  return inquiry;
}

/** Open questions on orders that are still active, newest first (overview block). */
async function awaitingInquiries(company: string, rows: InquiryRow[]) {
  const orders = await orderInfo(rows.map((r) => r.order_id));
  const active = rows.filter(
    (r) => !CLOSED_ORDER_STATUSES.has(orders.get(r.order_id)?.status ?? ''),
  );
  return toInquiries(company, active.slice(0, OVERVIEW_LIMITS.inquiries));
}

// ── overview ────────────────────────────────────────────────────────────────────────────

async function recentActivity(user: AuthUser): Promise<ActivityEntry[]> {
  const events = await rowsOf(
    db
      .from('activity_events')
      .select('id, type, order_id, offer_id, inquiry_id, created_at')
      .eq('recipient_id', user.id)
      .eq('audience', 'company')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(OVERVIEW_LIMITS.activity),
  );
  const orders = await orderInfo(events.flatMap((e) => (e.order_id ? [e.order_id] : [])));
  return events.map((e) => ({
    id: String(e.id),
    type: e.type as CompanyEventType,
    at: e.created_at,
    ...(e.order_id && orders.has(e.order_id) && { orderId: orders.get(e.order_id)!.reference }),
    ...(e.offer_id && { offerId: e.offer_id }),
    ...(e.inquiry_id && { inquiryId: e.inquiry_id }),
  }));
}

/** GET /api/company/dashboard?range=: KPIs, the 4 blocks and the sidebar badges (spec §4). */
export async function getDashboard(
  user: AuthUser,
  range: DashboardRange,
): Promise<CompanyDashboard> {
  const [stats, requests, latest, inquiries, activity, company] = await Promise.all([
    rpc('company_dashboard_stats', { p_company: user.id, p_range: range }),
    rpc('company_requests', { p_company: user.id }),
    rowsOf(
      db
        .from('offers')
        .select(OFFER_COLUMNS)
        .eq('company_id', user.id)
        .order('submitted_at', { ascending: false })
        .limit(OVERVIEW_LIMITS.latestOffers),
    ),
    rowsOf(
      db
        .from('inquiries')
        .select('*')
        .eq('company_id', user.id)
        .eq('status', 'awaiting_reply')
        .order('asked_at', { ascending: false })
        .limit(LIST_LIMIT),
    ),
    recentActivity(user),
    db.from('companies').select('offer_submission').eq('id', user.id).maybeSingle(),
  ]);
  if (company.error) throw company.error;
  return {
    range,
    kpis: stats.kpis,
    counts: stats.counts,
    offerSubmission:
      (company.data as { offer_submission: CompanyDashboard['offerSubmission'] } | null)
        ?.offer_submission ?? 'suspended',
    awaitingOffer: requests
      .filter((r) => r.our_offers_count === 0)
      .slice(0, OVERVIEW_LIMITS.awaitingOffer)
      .map(toRequest),
    latestOffers: await withOrders(latest as OfferRow[]),
    awaitingInquiries: await awaitingInquiries(user.id, inquiries),
    activity,
  };
}
