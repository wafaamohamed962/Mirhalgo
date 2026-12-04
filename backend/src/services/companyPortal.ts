import {
  OVERVIEW_LIMITS,
  REQUESTS_PAGE_SIZE,
  ROLE_PERMISSIONS,
  TEMPLATE_OF,
  isOrderOpen,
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
  type CompanyRequestPage,
  type CompanyRequestsQuery,
  type DashboardRange,
  type InquiryStatus,
  type OfferDetails,
  type OfferValues,
  type Order,
} from '@mirhalgo/shared';
import { logEvent } from '../lib/logger.js';
import { db } from '../lib/supabase.js';
import { HttpError } from '../middleware/errorHandler.js';
import type { CompanyActor } from '../middleware/requireMember.js';
import type { CompanyRequestRow, InquiryRow, OfferRow } from '../types/database.js';
import type { IncomingFile } from './companyFiles.js';
import { getCompanyStatus } from './companies.js';
import {
  invalid,
  memberNames,
  notFound,
  offerArgs,
  offerTotal,
  orderInfo,
  rowsOf,
  rpc,
  termsOf,
  type OrderInfo,
} from './marketplace.js';
import { loadOrder } from './orders.js';
import { removePortalFile, signedUrl, storePortalFile } from './portalFiles.js';

/*
 * /api/company/* (MW_005 spec §4, §5, §7.1; MW_006 §2, §11). Every read is scoped to the
 * member's company: orders only through a match, offers / inquiries / events only its own.
 * Order data goes through splitClientData: client contact data and street addresses only reach
 * the company whose offer was accepted. Writes go through the marketplace functions, which
 * record the member who acted.
 */

/** Lists are capped: the portal shows recent work; older items stay reachable by search. */
const LIST_LIMIT = 500;
/** MW_006 §2.4: one reply file (PDF / image). */
const REPLY_FILE_MAX = 5 * 1024 * 1024;

const OFFER_COLUMNS =
  'id, order_id, company_id, template, details, foreign_amount_minor, foreign_currency, egp_amount_minor, status, rejection_reason, submitted_at, updated_at, edited_at, decided_at, client_seen_at, valid_until, terms, submitted_by, updated_by, withdrawn_at, withdrawal_reason';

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
    hidden: row.hidden,
  };
}

function toOffer(row: OfferRow, order: OrderInfo, names: Map<string, string>): CompanyOffer {
  const by = row.updated_by ?? row.submitted_by;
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
    validUntil: row.valid_until,
    terms: termsOf(row.terms),
    submittedBy: by ? (names.get(by) ?? null) : null,
    withdrawalReason: row.withdrawal_reason,
    orderOpen: isOrderOpen(order.status),
  };
}

async function withOrders(rows: OfferRow[]): Promise<CompanyOffer[]> {
  const [orders, names] = await Promise.all([
    orderInfo(rows.map((r) => r.order_id)),
    memberNames(rows.flatMap((r) => [r.submitted_by, r.updated_by])),
  ]);
  return rows.flatMap((row) => {
    const order = orders.get(row.order_id);
    return order ? [toOffer(row, order, names)] : [];
  });
}

/** Cancelled / completed orders: their open questions no longer need a reply. */
const CLOSED_ORDER_STATUSES = new Set(['cancelled', 'completed']);

async function toInquiries(company: string, rows: InquiryRow[]): Promise<CompanyInquiry[]> {
  const orderIds = [...new Set(rows.map((r) => r.order_id))];
  const [orders, ours, names] = await Promise.all([
    orderInfo(orderIds),
    orderIds.length
      ? rowsOf(
          db
            .from('offers')
            .select(
              'id, order_id, status, foreign_amount_minor, foreign_currency, egp_amount_minor',
            )
            .eq('company_id', company)
            .in('order_id', orderIds)
            .order('submitted_at'),
        )
      : Promise.resolve([]),
    memberNames(rows.map((r) => r.replied_by)),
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
        reply:
          row.reply && row.replied_at
            ? {
                text: row.reply,
                sentAt: row.replied_at,
                by: row.replied_by ? (names.get(row.replied_by) ?? null) : null,
                attachment: row.reply_file_name ? { name: row.reply_file_name } : null,
              }
            : null,
        ours: ours
          .filter((o) => o.order_id === row.order_id)
          .map((o) => ({ id: o.id, status: o.status, total: offerTotal(o) })),
      },
    ];
  });
}

const contains = (value: string, q: string) => value.toLowerCase().includes(q.toLowerCase());

// ── account ─────────────────────────────────────────────────────────────────────────────

/** GET /api/company/me: the company, its settings and the logged-in member. */
export async function getAccount(actor: CompanyActor): Promise<CompanyAccount> {
  const [company, member, services, status] = await Promise.all([
    db
      .from('companies')
      .select(
        'id, legal_name, display_name, activities, offer_submission, suspension_reason, hide_offers, contact_email, contact_phone',
      )
      .eq('id', actor.companyId)
      .maybeSingle(),
    db
      .from('profiles')
      .select('email, first_name, last_name')
      .eq('id', actor.memberId)
      .maybeSingle(),
    db
      .from('company_services')
      .select('international_scope')
      .eq('company_id', actor.companyId)
      .maybeSingle(),
    getCompanyStatus(actor.companyId),
  ]);
  for (const r of [company, member, services]) if (r.error) throw r.error;
  if (!company.data || !member.data || !status) throw notFound();
  const row = company.data;
  const name = [member.data.first_name, member.data.last_name].filter(Boolean).join(' ');
  return {
    id: row.id,
    legalName: row.legal_name,
    alias: row.display_name && row.display_name !== row.legal_name ? row.display_name : null,
    email: member.data.email,
    contactEmail: row.contact_email ?? member.data.email,
    contactPhone: row.contact_phone ?? '',
    activities: row.activities as CompanyAccount['activities'],
    internationalScope:
      (services.data as { international_scope: CompanyAccount['internationalScope'] } | null)
        ?.international_scope ?? null,
    accountStatus: status,
    offerSubmission: row.offer_submission,
    suspensionReason: row.suspension_reason,
    hideOffers: row.hide_offers,
    member: {
      id: actor.memberId,
      name,
      email: member.data.email,
      role: actor.role,
      permissions: [...ROLE_PERMISSIONS[actor.role]],
    },
  };
}

// ── requests ────────────────────────────────────────────────────────────────────────────

/** GET /api/company/requests: matched open orders, filtered, 20 per page (spec §2.1). */
export async function listRequests(
  actor: CompanyActor,
  query: CompanyRequestsQuery,
): Promise<CompanyRequestPage> {
  const page = await rpc('company_request_page', {
    p_company: actor.companyId,
    p_search: query.q ?? null,
    p_service: query.service ?? null,
    p_mode: query.mode ?? null,
    p_from: query.from ?? null,
    p_to: query.to ?? null,
    p_unviewed: query.unviewed,
    p_hidden: query.hidden,
    p_oldest: query.sort === 'oldest',
    p_offset: (query.page - 1) * REQUESTS_PAGE_SIZE,
    p_limit: REQUESTS_PAGE_SIZE,
  });
  return {
    items: page.items,
    total: page.total,
    hiddenCount: page.hiddenCount,
    page: query.page,
    pageSize: REQUESTS_PAGE_SIZE,
  };
}

/** One matched order (any status). 404 when the company was never matched to it. */
async function matchedOrder(actor: CompanyActor, reference: string) {
  const [row] = await rpc('company_requests', {
    p_company: actor.companyId,
    p_reference: reference,
  });
  if (!row) throw notFound();
  return row;
}

/** GET /api/company/requests/:id: the order without client data (the winner gets it). */
export async function getRequest(
  actor: CompanyActor,
  reference: string,
): Promise<CompanyRequestDetails> {
  const match = await matchedOrder(actor, reference);
  const { record } = await loadOrder({ reference });
  if (match.first_viewed_at === null) {
    const { error } = await db
      .from('order_company_matches')
      .update({ first_viewed_at: new Date().toISOString() })
      .eq('order_id', match.order_id)
      .eq('company_id', actor.companyId)
      .is('first_viewed_at', null);
    if (error) throw error;
  }
  const { order, client } = splitClientData(record.order as Order);
  return {
    ...toRequest(match),
    order,
    client: match.accepted_offer_company === actor.companyId ? client : null,
    attachments: record.attachments.map((a) => ({ name: a.name, slot: a.slot })),
  };
}

/** POST / DELETE /api/company/requests/:id/hide ("Not interested"; the client is never told). */
export async function setRequestHidden(actor: CompanyActor, reference: string, hidden: boolean) {
  await rpc('hide_request', {
    p_company: actor.companyId,
    p_member: actor.memberId,
    p_reference: reference,
    p_hidden: hidden,
  });
  return { id: reference, hidden };
}

// ── offers ──────────────────────────────────────────────────────────────────────────────

async function ownOffer(actor: CompanyActor, id: string): Promise<OfferRow> {
  const { data, error } = await db
    .from('offers')
    .select(OFFER_COLUMNS)
    .eq('id', id)
    .eq('company_id', actor.companyId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw notFound();
  return data as unknown as OfferRow;
}

/** One of the company's own offers (also used by Shipments). */
export async function getCompanyOffer(actor: CompanyActor, id: string): Promise<CompanyOffer> {
  const [offer] = await withOrders([await ownOffer(actor, id)]);
  if (!offer) throw notFound();
  return offer;
}

/** POST /api/company/requests/:id/offers. The template must be the order's (spec B5). */
export async function submitOffer(
  actor: CompanyActor,
  reference: string,
  offer: OfferValues,
  ip?: string,
): Promise<CompanyOffer> {
  const match = await matchedOrder(actor, reference);
  if (TEMPLATE_OF[match.category] !== offer.template) throw invalid();
  const id = await rpc('submit_offer', {
    p_company: actor.companyId,
    p_member: actor.memberId,
    p_reference: reference,
    p_template: offer.template,
    ...offerArgs(offer),
  });
  logEvent('offer_submitted', ip, { userId: actor.memberId, reference });
  return getCompanyOffer(actor, id);
}

/** PATCH /api/company/offers/:id: only `submitted` offers on an open order (checked in SQL). */
export async function updateOffer(
  actor: CompanyActor,
  id: string,
  offer: OfferValues,
): Promise<CompanyOffer> {
  const current = await ownOffer(actor, id);
  if (current.template !== offer.template) throw invalid();
  await rpc('update_offer', {
    p_company: actor.companyId,
    p_member: actor.memberId,
    p_offer: id,
    ...offerArgs(offer),
  });
  return getCompanyOffer(actor, id);
}

/** POST /api/company/offers/:id/withdraw (spec §2.3): only before the client decides. */
export async function withdrawOffer(actor: CompanyActor, id: string, reason?: string) {
  await rpc('withdraw_offer', {
    p_company: actor.companyId,
    p_member: actor.memberId,
    p_offer: id,
    p_reason: reason ?? null,
  });
  return getCompanyOffer(actor, id);
}

/**
 * POST /api/company/offers/:id/duplicate: the values for a new offer form (any status, the
 * order still open). Nothing is created until the company sends the form.
 */
export async function duplicateOffer(actor: CompanyActor, id: string): Promise<CompanyOffer> {
  const offer = await getCompanyOffer(actor, id);
  if (!offer.orderOpen) throw new HttpError(409, 'ORDER_NOT_OPEN', 'ORDER_NOT_OPEN');
  return offer;
}

/** GET /api/company/offers?status=&q= (spec §5 filters + withdrawn / expired). */
export async function listOffers(
  actor: CompanyActor,
  { status, q }: { status: CompanyOfferFilter; q?: string },
): Promise<CompanyOffer[]> {
  let query = db
    .from('offers')
    .select(OFFER_COLUMNS)
    .eq('company_id', actor.companyId)
    .order('submitted_at', { ascending: false })
    .limit(LIST_LIMIT);
  if (status !== 'all') query = query.eq('status', status === 'completed' ? 'accepted' : status);
  const offers = await withOrders((await rowsOf(query)) as unknown as OfferRow[]);
  return offers.filter(
    (offer) =>
      (status !== 'completed' || offer.orderStatus === 'completed') &&
      (!q || contains(offer.orderId, q) || contains(offer.id, q)),
  );
}

/** POST /api/company/offers/:id/delivered: the "delivered" milestone (spec §4.2). */
export async function markDelivered(actor: CompanyActor, id: string, ip?: string) {
  await rpc('mark_delivered', {
    p_company: actor.companyId,
    p_member: actor.memberId,
    p_offer: id,
  });
  const offer = await getCompanyOffer(actor, id);
  logEvent('order_delivered', ip, { userId: actor.memberId, reference: offer.orderId });
  return offer;
}

// ── inquiries ───────────────────────────────────────────────────────────────────────────

/** GET /api/company/inquiries?status=&q= */
export async function listInquiries(
  actor: CompanyActor,
  { status, q }: { status: 'all' | InquiryStatus; q?: string },
): Promise<CompanyInquiry[]> {
  let query = db
    .from('inquiries')
    .select('*')
    .eq('company_id', actor.companyId)
    .order('asked_at', { ascending: false })
    .limit(LIST_LIMIT);
  if (status !== 'all') query = query.eq('status', status);
  const inquiries = await toInquiries(actor.companyId, await rowsOf(query));
  return inquiries.filter(
    (i) => !q || contains(i.id, q) || contains(i.orderId, q) || contains(i.question, q),
  );
}

async function inquiryRow(actor: CompanyActor, id: string): Promise<InquiryRow> {
  const { data, error } = await db
    .from('inquiries')
    .select('*')
    .eq('id', id)
    .eq('company_id', actor.companyId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw notFound();
  return data;
}

/** POST /api/company/inquiries/:id/reply: once, final; one optional file (spec §2.4). */
export async function replyInquiry(
  actor: CompanyActor,
  id: string,
  reply: string,
  file?: IncomingFile,
): Promise<CompanyInquiry> {
  const current = await inquiryRow(actor, id);
  if (current.status === 'replied') {
    throw new HttpError(409, 'INQUIRY_ALREADY_REPLIED', 'INQUIRY_ALREADY_REPLIED');
  }
  const stored = file
    ? await storePortalFile(actor.companyId, 'inquiries', file, REPLY_FILE_MAX)
    : null;
  try {
    await rpc('reply_inquiry', {
      p_company: actor.companyId,
      p_member: actor.memberId,
      p_inquiry: id,
      p_reply: reply,
      p_file: stored,
    });
  } catch (error) {
    await removePortalFile(stored?.path);
    throw error;
  }
  const [inquiry] = await toInquiries(actor.companyId, [await inquiryRow(actor, id)]);
  if (!inquiry) throw notFound();
  return inquiry;
}

/** GET /api/company/inquiries/:id/file: the reply's file (signed URL, 5 minutes). */
export async function inquiryFileUrl(actor: CompanyActor, id: string) {
  const row = await inquiryRow(actor, id);
  if (!row.reply_file_path || !row.reply_file_name) throw notFound();
  return signedUrl(row.reply_file_path, row.reply_file_name);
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

async function recentActivity(actor: CompanyActor): Promise<ActivityEntry[]> {
  const events = await rowsOf(
    db
      .from('activity_events')
      .select('id, type, order_id, offer_id, inquiry_id, actor_type, actor_id, created_at')
      .eq('recipient_id', actor.companyId)
      .eq('audience', 'company')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(OVERVIEW_LIMITS.activity),
  );
  const [orders, names] = await Promise.all([
    orderInfo(events.flatMap((e) => (e.order_id ? [e.order_id] : []))),
    memberNames(events.filter((e) => e.actor_type === 'company').map((e) => e.actor_id)),
  ]);
  return events.map((e) => ({
    id: String(e.id),
    type: e.type as CompanyEventType,
    at: e.created_at,
    ...(e.order_id && orders.has(e.order_id) && { orderId: orders.get(e.order_id)!.reference }),
    ...(e.offer_id && { offerId: e.offer_id }),
    ...(e.inquiry_id && { inquiryId: e.inquiry_id }),
    ...(e.actor_type === 'company' &&
      e.actor_id &&
      names.get(e.actor_id) && { actorName: names.get(e.actor_id) }),
  }));
}

/** GET /api/company/dashboard?range=: KPIs, the blocks, every badge, the extras (spec §11). */
export async function getDashboard(
  actor: CompanyActor,
  range: DashboardRange,
): Promise<CompanyDashboard> {
  const [stats, requests, latest, inquiries, activity] = await Promise.all([
    rpc('company_dashboard', {
      p_company: actor.companyId,
      p_member: actor.memberId,
      p_range: range,
    }),
    rpc('company_requests', { p_company: actor.companyId }),
    rowsOf(
      db
        .from('offers')
        .select(OFFER_COLUMNS)
        .eq('company_id', actor.companyId)
        .order('submitted_at', { ascending: false })
        .limit(OVERVIEW_LIMITS.latestOffers),
    ),
    rowsOf(
      db
        .from('inquiries')
        .select('*')
        .eq('company_id', actor.companyId)
        .eq('status', 'awaiting_reply')
        .order('asked_at', { ascending: false })
        .limit(LIST_LIMIT),
    ),
    recentActivity(actor),
  ]);
  return {
    range,
    kpis: stats.kpis,
    counts: stats.counts,
    offerSubmission: actor.offerSubmission,
    awaitingOffer: requests
      .filter((r) => r.our_offers_count === 0 && !r.hidden)
      .slice(0, OVERVIEW_LIMITS.awaitingOffer)
      .map(toRequest),
    latestOffers: await withOrders(latest as unknown as OfferRow[]),
    awaitingInquiries: await awaitingInquiries(actor.companyId, inquiries),
    activity,
    extras: stats.extras,
  };
}
