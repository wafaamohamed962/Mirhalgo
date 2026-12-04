import {
  REVIEW_RULES,
  type ClientReview,
  type CompanyReview,
  type CompanyReviewsPage,
  type OrderReviewValues,
  type PublicReview,
  type ReviewRatings,
} from '@mirhalgo/shared';
import { db } from '../lib/supabase.js';
import type { AuthUser } from '../middleware/requireAuth.js';
import type { CompanyActor } from '../middleware/requireMember.js';
import type { ReviewRow } from '../types/database.js';
import { memberNames, notFound, orderInfo, rowsOf, rpc } from './marketplace.js';

/*
 * MW_006 §6. The client rates the winning company once per completed order (editable for
 * 14 days); Owners / Managers reply once (editable for 24 hours) or report a review. Averages
 * come from company_review_summary(), never from the client.
 */

const DAY = 86_400_000;
const HOUR = 3_600_000;
const plus = (iso: string, ms: number) => new Date(Date.parse(iso) + ms).toISOString();

const ratings = (row: ReviewRow): ReviewRatings => ({
  overall: row.overall,
  communication: row.communication,
  punctuality: row.punctuality,
  value: row.value,
});

const replyOf = (row: ReviewRow) =>
  row.reply && row.replied_at
    ? { text: row.reply, at: row.replied_at, editedAt: row.reply_edited_at }
    : null;

/** "Sara A." — never the client's full name or contact. */
function shortName(first: string | null, last: string | null) {
  const initial = last?.trim().charAt(0);
  return [first?.trim(), initial && `${initial}.`].filter(Boolean).join(' ');
}

async function clientNames(customerIds: string[]) {
  const unique = [...new Set(customerIds)];
  if (!unique.length) return new Map<string, string>();
  const rows = await rowsOf(
    db.from('profiles').select('id, first_name, last_name').in('id', unique),
  );
  return new Map(rows.map((r) => [r.id, shortName(r.first_name, r.last_name)]));
}

// ── client ──────────────────────────────────────────────────────────────────────────────

export async function clientReview(orderId: string): Promise<ClientReview | null> {
  const { data, error } = await db
    .from('reviews')
    .select('*')
    .eq('order_id', orderId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const row = data as ReviewRow;
  return {
    ...ratings(row),
    comment: row.comment,
    createdAt: row.created_at,
    editedAt: row.edited_at,
    editableUntil: plus(row.created_at, REVIEW_RULES.editDays * DAY),
    reply: replyOf(row),
  };
}

const reviewArgs = (user: AuthUser, reference: string, input: OrderReviewValues) => ({
  p_customer: user.id,
  p_reference: reference,
  p_overall: input.overall,
  p_communication: input.communication ?? null,
  p_punctuality: input.punctuality ?? null,
  p_value: input.value ?? null,
  p_comment: input.comment ?? null,
});

async function orderIdOf(user: AuthUser, reference: string) {
  const { data, error } = await db
    .from('orders')
    .select('id')
    .eq('reference', reference)
    .eq('customer_id', user.id)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw notFound();
  return data.id;
}

/** POST /api/orders/:ref/review (once, completed orders only; checked in SQL). */
export async function submitReview(user: AuthUser, reference: string, input: OrderReviewValues) {
  await rpc('submit_review', reviewArgs(user, reference, input));
  return (await clientReview(await orderIdOf(user, reference)))!;
}

/** PATCH /api/orders/:ref/review (within 14 days). */
export async function updateReview(user: AuthUser, reference: string, input: OrderReviewValues) {
  await rpc('update_review', reviewArgs(user, reference, input));
  return (await clientReview(await orderIdOf(user, reference)))!;
}

// ── company ─────────────────────────────────────────────────────────────────────────────

/** GET /api/company/reviews?stars=: summary + list; opening the page marks reviews seen. */
export async function listCompanyReviews(
  actor: CompanyActor,
  stars?: number,
): Promise<CompanyReviewsPage> {
  let query = db
    .from('reviews')
    .select('*')
    .eq('company_id', actor.companyId)
    .order('created_at', { ascending: false })
    .limit(500);
  if (stars) query = query.eq('overall', stars);
  const [summary, rows, reports] = await Promise.all([
    rpc('company_review_summary', { p_company: actor.companyId }),
    rowsOf(query) as Promise<ReviewRow[]>,
    rowsOf(db.from('review_reports').select('review_id').eq('company_id', actor.companyId)),
  ]);
  const [orders, clients, members] = await Promise.all([
    orderInfo(rows.map((r) => r.order_id)),
    clientNames(rows.map((r) => r.customer_id)),
    memberNames(rows.map((r) => r.replied_by)),
  ]);
  const reported = new Set(reports.map((r) => r.review_id));

  const unseen = rows.filter((r) => r.company_seen_at === null).map((r) => r.id);
  if (unseen.length) {
    const { error } = await db
      .from('reviews')
      .update({ company_seen_at: new Date().toISOString() })
      .in('id', unseen)
      .is('company_seen_at', null);
    if (error) throw error;
  }

  const items: CompanyReview[] = rows.map((row) => {
    const reply = replyOf(row);
    return {
      id: row.id,
      orderId: orders.get(row.order_id)?.reference ?? '',
      clientName: clients.get(row.customer_id) ?? '',
      ...ratings(row),
      comment: row.comment,
      createdAt: row.created_at,
      editedAt: row.edited_at,
      reply: reply && {
        ...reply,
        by: row.replied_by ? (members.get(row.replied_by) ?? null) : null,
        editableUntil: plus(reply.at, REVIEW_RULES.replyEditHours * HOUR),
      },
      reported: reported.has(row.id),
      isNew: row.company_seen_at === null,
    };
  });
  return { summary, items };
}

const replyArgs = (actor: CompanyActor, id: string, text: string) => ({
  p_company: actor.companyId,
  p_member: actor.memberId,
  p_review: id,
  p_text: text,
});

export const replyToReview = (actor: CompanyActor, id: string, text: string) =>
  rpc('reply_review', replyArgs(actor, id, text)).then(() => ({ id }));

export const editReviewReply = (actor: CompanyActor, id: string, text: string) =>
  rpc('update_review_reply', replyArgs(actor, id, text)).then(() => ({ id }));

export const reportReview = (actor: CompanyActor, id: string, reason?: string) =>
  rpc('report_review', {
    p_company: actor.companyId,
    p_member: actor.memberId,
    p_review: id,
    p_reason: reason ?? null,
  }).then(() => ({ id, reported: true }));

// ── public (client directory) ──────────────────────────────────────────────────────────

export async function publicReviews(companyId: string, limit = 50): Promise<PublicReview[]> {
  const rows = (await rowsOf(
    db
      .from('reviews')
      .select('*')
      .eq('company_id', companyId)
      .order('created_at', { ascending: false })
      .limit(limit),
  )) as ReviewRow[];
  const clients = await clientNames(rows.map((r) => r.customer_id));
  return rows.map((row) => ({
    id: row.id,
    clientName: clients.get(row.customer_id) ?? '',
    ...ratings(row),
    comment: row.comment,
    createdAt: row.created_at,
    reply: replyOf(row),
  }));
}
