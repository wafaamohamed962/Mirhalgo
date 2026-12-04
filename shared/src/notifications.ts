import { z } from 'zod';

/*
 * MW_006 §9: in-app notifications (company members and clients) + email preferences. The
 * database writes a notification (and an outbox email when the preference allows it) in the
 * same transaction as the event.
 */

/** Company member notifications (spec §9.2, company column). */
export const COMPANY_NOTIFICATION_TYPES = [
  'request_matched',
  'offer_accepted',
  'offer_rejected',
  'offer_not_selected',
  'offer_expired',
  'inquiry_received',
  'order_delivered',
  'order_completed',
  'review_received',
  'document_expiring',
  'document_expired',
  'offers_suspended',
  'invitation_accepted',
  'member_deactivated',
  'ticket_replied',
] as const;

/** Client notifications (spec §9.2, client column). */
export const CLIENT_NOTIFICATION_TYPES = [
  'offer_received',
  'offer_updated',
  'offer_withdrawn',
  'inquiry_replied',
  'shipment_updated',
  'order_delivered',
  'order_completed',
  'review_requested',
  'review_replied',
] as const;

/** Always on, in-app and email (spec §8.7). */
export const SECURITY_NOTIFICATION_TYPES = [
  'email_changed',
  'password_changed',
  'new_login',
] as const;

export const NOTIFICATION_TYPES = [
  ...new Set([
    ...COMPANY_NOTIFICATION_TYPES,
    ...CLIENT_NOTIFICATION_TYPES,
    ...SECURITY_NOTIFICATION_TYPES,
  ]),
] as unknown as readonly NotificationType[];
export type NotificationType =
  | (typeof COMPANY_NOTIFICATION_TYPES)[number]
  | (typeof CLIENT_NOTIFICATION_TYPES)[number]
  | (typeof SECURITY_NOTIFICATION_TYPES)[number];

export const isSecurityNotification = (type: NotificationType) =>
  (SECURITY_NOTIFICATION_TYPES as readonly string[]).includes(type);

/** Notification types a company member can switch (security ones are fixed). */
export const COMPANY_PREFERENCE_TYPES = [
  ...COMPANY_NOTIFICATION_TYPES,
] as const satisfies readonly NotificationType[];

export const NOTIFICATION_RULES = { bellLimit: 10, pageSize: 20, pollSeconds: 30 } as const;

/** Values the UI interpolates into `notifications.text.<type>`. Never HTML. */
export type NotificationData = {
  orderId?: string;
  offerId?: string;
  inquiryId?: string;
  ticketId?: string;
  documentType?: string;
  memberName?: string;
  milestone?: string;
  days?: number;
  device?: string;
};

export type UserNotification = {
  id: string;
  type: NotificationType;
  data: NotificationData;
  createdAt: string;
  readAt: string | null;
};

/** GET /api/notifications */
export type NotificationPage = {
  items: UserNotification[];
  unread: number;
  /** id of the last item, for the next page; null on the last page. */
  nextCursor: string | null;
};

export const notificationListQuerySchema = z.object({
  filter: z.enum(['all', 'unread']).default('all'),
  type: z
    .enum(NOTIFICATION_TYPES as unknown as [NotificationType, ...NotificationType[]])
    .optional(),
  cursor: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(NOTIFICATION_RULES.pageSize),
});

/** POST /api/notifications/read: some ids, or all of them. */
export const markNotificationsReadSchema = z.union([
  z.object({ all: z.literal(true) }),
  z.object({
    ids: z
      .array(z.string().regex(/^\d{1,18}$/))
      .min(1)
      .max(100),
  }),
]);
export type MarkNotificationsReadInput = z.infer<typeof markNotificationsReadSchema>;

export type ChannelPreference = { inApp: boolean; email: boolean };

/** Settings → Notifications (per member). */
export type NotificationPreferences = {
  events: Record<(typeof COMPANY_PREFERENCE_TYPES)[number], ChannelPreference>;
  /** One email a day with the new matching requests instead of one per request. */
  dailySummary: boolean;
};

const channel = z.object({ inApp: z.boolean(), email: z.boolean() }).strict();
export const notificationPreferencesSchema = z
  .object({
    events: z
      .object(
        Object.fromEntries(COMPANY_PREFERENCE_TYPES.map((type) => [type, channel])) as Record<
          (typeof COMPANY_PREFERENCE_TYPES)[number],
          typeof channel
        >,
      )
      .partial()
      .strict(),
    dailySummary: z.boolean(),
  })
  .strict();
export type NotificationPreferencesInput = z.infer<typeof notificationPreferencesSchema>;

/** Defaults: everything in-app and by email, no daily summary. */
export const DEFAULT_CHANNEL: ChannelPreference = { inApp: true, email: true };
