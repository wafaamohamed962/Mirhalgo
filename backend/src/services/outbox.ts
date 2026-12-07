import { isSecurityNotification, type NotificationType } from '@mirhalgo/shared';
import { config } from '../config.js';
import type { Lang } from '../i18n/index.js';
import { db } from '../lib/supabase.js';
import type { EmailOutboxRow } from '../types/database.js';
import { mailProvider } from './mail/provider.js';
import {
  dailySummaryEmail,
  notificationEmail,
  type MailContent,
  type NotificationEmailData,
} from './mail/templates.js';
import { rowsOf } from './marketplace.js';
import { unsubscribeUrl } from './notifications.js';

/*
 * MW_006 §9.3: the email outbox worker. Emails are written in the same transaction as their
 * event; this worker sends them with retry and backoff (finish_outbox). A failed email never
 * fails the user's action. Runs every minute (jobs.ts) and with `npm run jobs -w backend`.
 */

const BATCH = 20;

/** The app page an email links to, by notification type and the recipient's portal. */
export function notificationPath(type: string, data: NotificationEmailData, role: string): string {
  const order = data.orderId ? encodeURIComponent(String(data.orderId)) : '';
  if (role !== 'company') {
    if (isSecurityNotification(type as NotificationType)) return '/app/account/security';
    return order ? `/app/orders/${order}` : '/app/notifications';
  }
  switch (type) {
    case 'request_matched':
      return order ? `/company/requests?order=${order}` : '/company/requests';
    case 'offer_accepted':
    case 'order_delivered':
    case 'order_completed':
      return order ? `/company/shipments/${order}` : '/company/shipments';
    case 'offer_rejected':
    case 'offer_not_selected':
    case 'offer_expired':
      return order ? `/company/offers?search=${order}` : '/company/offers';
    case 'inquiry_received':
      return '/company/inquiries';
    case 'review_received':
      return '/company/reviews';
    case 'document_expiring':
    case 'document_expired':
    case 'offers_suspended':
      return '/company/settings/documents';
    case 'invitation_accepted':
    case 'member_deactivated':
      return '/company/settings/team';
    case 'ticket_replied':
      return data.ticketId
        ? `/company/support/tickets/${encodeURIComponent(String(data.ticketId))}`
        : '/company/support';
    case 'email_changed':
    case 'password_changed':
    case 'new_login':
      return '/company/settings/account';
    default:
      return '/company/notifications';
  }
}

function render(row: EmailOutboxRow, role: string): MailContent {
  const lang: Lang = row.language === 'en' ? 'en' : 'ar';
  if (row.template === 'daily_summary') {
    return dailySummaryEmail({
      count: Number((row.data as { count?: number }).count ?? 0),
      lang,
      link: `${config.APP_URL}/company/requests`,
      unsubscribeUrl: unsubscribeUrl(row.user_id ?? '', 'daily_summary'),
    });
  }
  const { type, data } = row.data as { type: string; data: NotificationEmailData };
  return notificationEmail({
    type,
    data: data ?? {},
    lang,
    link: `${config.APP_URL}${notificationPath(type, data ?? {}, role)}`,
    unsubscribeUrl:
      row.user_id && !isSecurityNotification(type as NotificationType)
        ? unsubscribeUrl(row.user_id, type)
        : null,
  });
}

/** Sends one batch. Returns how many were sent / failed. Never throws for one bad email. */
export async function runOutbox(limit = BATCH): Promise<{ sent: number; failed: number }> {
  if (!mailProvider.configured) return { sent: 0, failed: 0 };
  const { data, error } = await db.rpc('claim_outbox_batch', { p_limit: limit });
  if (error) throw error;
  const rows = (data ?? []) as EmailOutboxRow[];
  if (!rows.length) return { sent: 0, failed: 0 };

  const userIds = [...new Set(rows.flatMap((r) => (r.user_id ? [r.user_id] : [])))];
  const roles = new Map(
    userIds.length
      ? (await rowsOf(db.from('profiles').select('id, role').in('id', userIds))).map((p) => [
          p.id,
          p.role as string,
        ])
      : [],
  );

  let sent = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      // company-level emails (operations inbox) have no user: they link to the company portal
      const role = row.user_id ? (roles.get(row.user_id) ?? 'customer') : 'company';
      await mailProvider.send({ to: row.to_email, ...render(row, role) });
      await db.rpc('finish_outbox', { p_id: row.id, p_ok: true });
      sent++;
    } catch (cause) {
      failed++;
      const message = (cause as Error).message ?? 'send failed';
      await db.rpc('finish_outbox', { p_id: row.id, p_ok: false, p_error: message });
    }
  }
  return { sent, failed };
}
