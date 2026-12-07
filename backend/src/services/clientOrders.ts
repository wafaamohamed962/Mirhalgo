import {
  CLIENT_ORDERS_PAGE_SIZE,
  type ClientInquiry,
  type ClientOffer,
  type ClientOrderActionResult,
  type ClientOrderDetails,
  type ClientOrderList,
  type ClientOrderListQuery,
  type ForeignCurrency,
  type OfferDetails,
  type OrderStatus,
  type ServiceCategory,
  type WinnerCompany,
} from '@mirhalgo/shared';
import { config } from '../config.js';
import { logEvent } from '../lib/logger.js';
import { db } from '../lib/supabase.js';
import type { AuthUser } from '../middleware/requireAuth.js';
import type { InquiryRow, OfferRow } from '../types/database.js';
import { notFound, offerTotal, rowsOf, rpc, termsOf, totalOf } from './marketplace.js';
import { loadOrder } from './orders.js';
import { signedUrl } from './portalFiles.js';
import { clientReview } from './reviews.js';
import { clientShipment, clientShipmentFileUrl } from './shipments.js';

/*
 * The client side of the marketplace (MW_005 spec §6, §7.2). Every call is scoped to the
 * caller's own orders. Offers are anonymous ("MirhalGo Partner #NNN", numbered per order by
 * first offer); the company's identity is returned only for the accepted offer, and nothing
 * about other clients or competitors ever is (spec §8).
 */

/** GET /api/orders */
export async function listOrders(
  user: AuthUser,
  { status, sort, q, cursor }: ClientOrderListQuery,
): Promise<ClientOrderList> {
  const page = await rpc('customer_orders', {
    p_customer: user.id,
    p_status: status,
    p_search: q ?? null,
    p_oldest: sort === 'oldest',
    p_offset: cursor,
    p_limit: CLIENT_ORDERS_PAGE_SIZE,
  });
  const next = cursor + page.items.length;
  return { ...page, nextCursor: next < page.total ? next : null };
}

/** Partner numbers per order: companies in the order of their first offer (1, 2, 3…). */
function partnerNumbers(offers: OfferRow[]) {
  const numbers = new Map<string, number>();
  for (const offer of [...offers].sort((a, b) => a.submitted_at.localeCompare(b.submitted_at)))
    if (!numbers.has(offer.company_id)) numbers.set(offer.company_id, numbers.size + 1);
  return numbers;
}

/** MW_006 §8.1 / §8.5: the display name and the contact details the company chose. */
async function winnerCompany(companyId: string): Promise<WinnerCompany | null> {
  const [company, profile] = await Promise.all([
    db
      .from('companies')
      .select('legal_name, display_name, whatsapp, contact_email, contact_phone')
      .eq('id', companyId)
      .maybeSingle(),
    db.from('profiles').select('email, phone').eq('id', companyId).maybeSingle(),
  ]);
  if (company.error) throw company.error;
  if (profile.error) throw profile.error;
  if (!company.data) return null;
  const row = company.data;
  return {
    name: row.display_name ?? row.legal_name,
    email: row.contact_email ?? profile.data?.email ?? '',
    phone: row.contact_phone ?? profile.data?.phone ?? '',
    whatsapp: row.whatsapp,
  };
}

const toInquiry = (row: InquiryRow): ClientInquiry => ({
  id: row.id,
  question: row.question,
  askedAt: row.asked_at,
  reply:
    row.reply && row.replied_at
      ? {
          text: row.reply,
          sentAt: row.replied_at,
          attachment: row.reply_file_name ? { id: `i-${row.id}`, name: row.reply_file_name } : null,
        }
      : null,
});

/**
 * GET /api/orders/:reference: the order + offers + inquiries + timeline. Opening it marks the
 * offers as seen (the response still flags which ones were new).
 */
export async function getOrderDetails(
  user: AuthUser,
  reference: string,
): Promise<ClientOrderDetails> {
  const { row, record } = await loadOrder({ reference, customerId: user.id });
  const [offers, inquiries, history] = await Promise.all([
    rowsOf(db.from('offers').select('*').eq('order_id', row.id).order('submitted_at')) as Promise<
      OfferRow[]
    >,
    rowsOf(db.from('inquiries').select('*').eq('order_id', row.id).order('asked_at')),
    rowsOf(
      db
        .from('order_status_history')
        .select('status, created_at')
        .eq('order_id', row.id)
        .order('created_at'),
    ),
  ]);

  const acceptedId = (row.accepted_offer_id as string | null) ?? null;
  const accepted = offers.find((o) => o.id === acceptedId);
  const [winner, review] = await Promise.all([
    accepted ? winnerCompany(accepted.company_id) : Promise.resolve(null),
    clientReview(row.id),
  ]);
  const numbers = partnerNumbers(offers);

  // only the offers in this response: one submitted meanwhile stays new for the next read
  const unseen = offers.filter((o) => o.client_seen_at === null).map((o) => o.id);
  if (unseen.length) {
    const { error } = await db
      .from('offers')
      .update({ client_seen_at: new Date().toISOString() })
      .in('id', unseen)
      .is('client_seen_at', null);
    if (error) throw error;
  }

  const clientOffers: ClientOffer[] = offers.map((offer) => ({
    id: offer.id,
    partnerNumber: numbers.get(offer.company_id) ?? 0,
    template: offer.template,
    status: offer.status,
    details: offer.details as OfferDetails,
    total: offerTotal(offer),
    submittedAt: offer.submitted_at,
    updatedAt: offer.edited_at,
    rejectionReason: offer.rejection_reason,
    validUntil: offer.valid_until,
    terms: termsOf(offer.terms),
    withdrawalReason: offer.withdrawal_reason,
    company: offer.id === acceptedId ? winner : null,
    inquiries: inquiries.filter((i) => i.offer_id === offer.id).map(toInquiry),
    isNew: offer.client_seen_at === null,
  }));

  return {
    ...record,
    status: row.status as OrderStatus,
    category: row.category as ServiceCategory,
    updatedAt: row.updated_at as string,
    offers: clientOffers,
    timeline: history.map((h) => ({ status: h.status, at: h.created_at })),
    acceptedOfferId: acceptedId,
    deliveredAt: (row.delivered_at as string | null) ?? null,
    completedAt: (row.completed_at as string | null) ?? null,
    completionMode: (row.completion_mode as ClientOrderDetails['completionMode']) ?? null,
    cancelledAt: (row.cancelled_at as string | null) ?? null,
    cancelReason: (row.cancel_reason as string | null) ?? null,
    agreedTotal: acceptedId
      ? totalOf(
          row.agreed_foreign_minor as number | null,
          row.agreed_foreign_currency as ForeignCurrency | null,
          row.agreed_egp_minor as number | null,
        )
      : null,
    paymentStatus: (row.payment_status as ClientOrderDetails['paymentStatus']) ?? 'not_required',
    shipment: acceptedId
      ? await clientShipment(
          row.id,
          row.category as ServiceCategory,
          (row.tracking_reference as string | null) ?? null,
        )
      : null,
    review,
    canReview: row.status === 'completed' && review === null,
  };
}

/**
 * GET /api/orders/:ref/files/:fileId: a file the client may open (5-minute signed URL):
 * a shared shipment file (`u-` / `d-`) or a reply's file (`i-<inquiry id>`).
 */
export async function clientFileUrl(user: AuthUser, reference: string, fileId: string) {
  const { row } = await loadOrder({ reference, customerId: user.id });
  if (fileId.startsWith('i-')) {
    const { data, error } = await db
      .from('inquiries')
      .select('reply_file_path, reply_file_name')
      .eq('id', fileId.slice(2))
      .eq('order_id', row.id)
      .eq('customer_id', user.id)
      .maybeSingle();
    if (error) throw error;
    if (!data?.reply_file_path || !data.reply_file_name) throw notFound();
    return signedUrl(data.reply_file_path, data.reply_file_name);
  }
  return clientShipmentFileUrl(row.id, fileId);
}

// ── actions (each one transaction in SQL; ownership + status re-checked there) ─────────────

const result = (reference: string, status: OrderStatus): ClientOrderActionResult => ({
  reference,
  status,
});

export async function acceptOffer(user: AuthUser, reference: string, offerId: string, ip?: string) {
  const status = await rpc('accept_offer', {
    p_customer: user.id,
    p_reference: reference,
    p_offer: offerId,
    // MW_006 §12.3: off by default; the order then waits for payment (docs/payments.md)
    p_require_payment: config.PAYMENTS_ENABLED,
  });
  logEvent('offer_accepted', ip, { userId: user.id, reference });
  return result(reference, status);
}

export async function rejectOffer(
  user: AuthUser,
  reference: string,
  offerId: string,
  reason?: string,
) {
  const status = await rpc('reject_offer', {
    p_customer: user.id,
    p_reference: reference,
    p_offer: offerId,
    p_reason: reason ?? null,
  });
  return result(reference, status);
}

export async function cancelOrder(user: AuthUser, reference: string, reason: string, ip?: string) {
  const status = await rpc('cancel_order', {
    p_customer: user.id,
    p_reference: reference,
    p_reason: reason,
  });
  logEvent('order_cancelled', ip, { userId: user.id, reference });
  return result(reference, status);
}

export async function confirmReceipt(user: AuthUser, reference: string, ip?: string) {
  const status = await rpc('confirm_receipt', { p_customer: user.id, p_reference: reference });
  logEvent('order_completed', ip, { userId: user.id, reference });
  return result(reference, status);
}

/** POST /api/orders/:ref/offers/:offerId/inquiries: a question to that offer's company. */
export async function askQuestion(
  user: AuthUser,
  reference: string,
  offerId: string,
  question: string,
): Promise<ClientInquiry> {
  const id = await rpc('ask_inquiry', {
    p_customer: user.id,
    p_reference: reference,
    p_offer: offerId,
    p_question: question,
  });
  const { data, error } = await db.from('inquiries').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('inquiry not found after insert');
  return toInquiry(data);
}
