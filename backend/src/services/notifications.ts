import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  COMPANY_PREFERENCE_TYPES,
  DEFAULT_CHANNEL,
  isSecurityNotification,
  type MarkNotificationsReadInput,
  type NotificationPage,
  type NotificationPreferences,
  type NotificationPreferencesInput,
  type NotificationType,
  type UserNotification,
} from '@mirhalgo/shared';
import { config } from '../config.js';
import { db } from '../lib/supabase.js';
import type { NotificationRow } from '../types/database.js';
import { rowsOf } from './marketplace.js';

/*
 * MW_006 §9: in-app notifications of the logged-in user (company member or client). The rows
 * are written in SQL with their event (notify_user / the activity_events trigger); here they
 * are read, marked read, and the email preferences are kept. Realtime delivers new rows to
 * the browser through RLS; this API is the 30-second fallback.
 */

const toNotification = (row: NotificationRow): UserNotification => ({
  id: String(row.id),
  type: row.type as NotificationType,
  data: row.data as UserNotification['data'],
  createdAt: row.created_at,
  readAt: row.read_at,
});

/** GET /api/notifications?filter=&type=&cursor=&limit= */
export async function listNotifications(
  userId: string,
  {
    filter,
    type,
    cursor,
    limit,
  }: {
    filter: 'all' | 'unread';
    type?: NotificationType;
    cursor?: number;
    limit: number;
  },
): Promise<NotificationPage> {
  let query = db
    .from('notifications')
    .select('*')
    .eq('recipient_id', userId)
    .order('id', { ascending: false })
    .limit(limit + 1);
  if (filter === 'unread') query = query.is('read_at', null);
  if (type) query = query.eq('type', type);
  if (cursor) query = query.lt('id', cursor);
  const [rows, unread] = await Promise.all([
    rowsOf(query) as Promise<NotificationRow[]>,
    db
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('recipient_id', userId)
      .is('read_at', null),
  ]);
  if (unread.error) throw unread.error;
  const page = rows.slice(0, limit);
  return {
    items: page.map(toNotification),
    unread: unread.count ?? 0,
    nextCursor: rows.length > limit ? String(page[page.length - 1]!.id) : null,
  };
}

/** POST /api/notifications/read: the given ids (own only) or all. */
export async function markNotificationsRead(userId: string, input: MarkNotificationsReadInput) {
  let query = db
    .from('notifications')
    .update({ read_at: new Date().toISOString() })
    .eq('recipient_id', userId)
    .is('read_at', null);
  if ('ids' in input) query = query.in('id', input.ids.map(Number));
  const { error } = await query;
  if (error) throw error;
  return { ok: true };
}

/** A security event or a member event raised by the API (in-app + email, in SQL). */
export async function notifyUser(
  userId: string,
  type: NotificationType,
  data: Record<string, unknown> = {},
) {
  const { error } = await db.rpc('notify_user', { p_user: userId, p_type: type, p_data: data });
  if (error) console.error(`notify: ${type} failed: ${error.message}`);
}

// ── preferences (spec §8.7) ────────────────────────────────────────────────────────────

export async function getNotificationPreferences(userId: string): Promise<NotificationPreferences> {
  const [rows, prefs] = await Promise.all([
    rowsOf(db.from('notification_preferences').select('*').eq('user_id', userId)),
    db.from('member_preferences').select('daily_summary').eq('user_id', userId).maybeSingle(),
  ]);
  if (prefs.error) throw prefs.error;
  const events = Object.fromEntries(
    COMPANY_PREFERENCE_TYPES.map((type) => {
      const row = rows.find((r) => r.type === type);
      return [type, row ? { inApp: row.in_app, email: row.email } : { ...DEFAULT_CHANNEL }];
    }),
  ) as NotificationPreferences['events'];
  return { events, dailySummary: prefs.data?.daily_summary ?? false };
}

export async function updateNotificationPreferences(
  userId: string,
  input: NotificationPreferencesInput,
): Promise<NotificationPreferences> {
  const rows = Object.entries(input.events).map(([type, channel]) => ({
    user_id: userId,
    type,
    in_app: channel!.inApp,
    email: channel!.email,
  }));
  if (rows.length) {
    const { error } = await db.from('notification_preferences').upsert(rows);
    if (error) throw error;
  }
  const { error } = await db
    .from('member_preferences')
    .upsert({ user_id: userId, daily_summary: input.dailySummary }, { onConflict: 'user_id' });
  if (error) throw error;
  return getNotificationPreferences(userId);
}

// ── unsubscribe links (spec §9.3: non-security emails) ─────────────────────────────────

const unsubscribeKey = () =>
  createHmac('sha256', config.OTP_PEPPER).update('unsubscribe:v1').digest();

function signature(userId: string, type: string) {
  return createHmac('sha256', unsubscribeKey()).update(`${userId}:${type}`).digest('base64url');
}

/** Signed link (no login needed); `type` "daily_summary" switches the summary off. */
export function unsubscribeUrl(userId: string, type: string) {
  const params = new URLSearchParams({ u: userId, t: type, s: signature(userId, type) });
  return `${config.PUBLIC_API_URL}/api/notifications/unsubscribe?${params}`;
}

/** GET /api/notifications/unsubscribe: true when the signature is valid and the change saved. */
export async function unsubscribe(userId: string, type: string, sig: string): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(userId) || !/^[a-z_]{3,40}$/.test(type)) return false;
  const expected = Buffer.from(signature(userId, type));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false;
  if (isSecurityNotification(type as NotificationType)) return false;
  if (type === 'daily_summary') {
    const { error } = await db
      .from('member_preferences')
      .upsert({ user_id: userId, daily_summary: false }, { onConflict: 'user_id' });
    if (error) throw error;
    return true;
  }
  const { data } = await db
    .from('notification_preferences')
    .select('in_app')
    .eq('user_id', userId)
    .eq('type', type)
    .maybeSingle();
  const { error } = await db.from('notification_preferences').upsert({
    user_id: userId,
    type,
    in_app: data?.in_app ?? true,
    email: false,
  });
  if (error) throw error;
  return true;
}
