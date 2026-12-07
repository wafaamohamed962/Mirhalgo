import { useEffect } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  NOTIFICATION_RULES,
  type MarkNotificationsReadInput,
  type NotificationPage,
  type NotificationType,
  type UserNotification,
} from '@mirhalgo/shared';
import { apiRequest } from '../../lib/apiClient';
import { useAuth } from '../auth/hooks/useAuth';

/*
 * MW_006 §9.1: in-app notifications of the logged-in user (company member or client).
 * Delivery: Supabase Realtime on the notifications table (RLS: own rows only) refreshes the
 * queries at once; 30-second polling is the fallback when Realtime is unavailable.
 */

export type NotificationFilter = { filter: 'all' | 'unread'; type?: NotificationType };

const listPath = ({ filter, type }: NotificationFilter, cursor?: string, limit?: number) => {
  const params = new URLSearchParams({ filter });
  if (type) params.set('type', type);
  if (cursor) params.set('cursor', cursor);
  if (limit) params.set('limit', String(limit));
  return `/notifications?${params}` as const;
};

export const notificationsApi = {
  list: (query: NotificationFilter, cursor?: string, limit?: number) =>
    apiRequest<NotificationPage>('GET', listPath(query, cursor, limit), { auth: true }),
  markRead: (input: MarkNotificationsReadInput) =>
    apiRequest<{ ok: true }>('POST', '/notifications/read', { body: input, auth: true }),
};

const POLL = NOTIFICATION_RULES.pollSeconds * 1000;
export const notificationKeys = { all: ['notifications'] as const };

/** Live refresh: a new row for this user invalidates every notification query. */
export function useNotificationsLive() {
  const { session } = useAuth();
  const queryClient = useQueryClient();
  const userId = session?.user.id;
  useEffect(() => {
    if (!userId) return;
    let stop: (() => void) | undefined;
    let cancelled = false;
    void import('../../lib/supabase')
      .then(({ supabase }) => {
        if (cancelled) return;
        const channel = supabase
          .channel(`notifications:${userId}`)
          .on(
            'postgres_changes',
            {
              event: 'INSERT',
              schema: 'public',
              table: 'notifications',
              filter: `recipient_id=eq.${userId}`,
            },
            () => {
              void queryClient.invalidateQueries({ queryKey: notificationKeys.all });
              // badges and lists change with the events behind notifications: the company
              // portal, and the client's orders (offers, shipment milestones, delivery) so the
              // order page and its timeline update at once instead of on the 30 s poll.
              // Literal roots: importing the portal query keys would pull them into this chunk.
              void queryClient.invalidateQueries({ queryKey: ['company'] });
              void queryClient.invalidateQueries({ queryKey: ['orders'] });
            },
          )
          .subscribe();
        stop = () => void supabase.removeChannel(channel);
      })
      .catch(() => undefined); // polling still works
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [userId, queryClient]);
}

/** The bell: the latest 10 + the unread count. */
export function useLatestNotifications() {
  return useQuery({
    queryKey: [...notificationKeys.all, 'latest'],
    queryFn: () =>
      notificationsApi.list({ filter: 'all' }, undefined, NOTIFICATION_RULES.bellLimit),
    refetchInterval: POLL,
    refetchOnWindowFocus: true,
  });
}

/** The full page: filters + "Load more". */
export function useNotificationPages(query: NotificationFilter) {
  return useInfiniteQuery({
    queryKey: [...notificationKeys.all, 'page', query],
    queryFn: ({ pageParam }) => notificationsApi.list(query, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: POLL,
  });
}

export function useMarkNotificationsRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: notificationsApi.markRead,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: notificationKeys.all }),
  });
}

/** Where a notification leads, by portal (mirrors the email links of the backend). */
export function notificationLink(item: UserNotification, portal: 'company' | 'customer'): string {
  const order = item.data.orderId ? encodeURIComponent(item.data.orderId) : '';
  if (portal === 'customer') {
    if (['email_changed', 'password_changed', 'new_login'].includes(item.type)) {
      return '/app/account/security';
    }
    return order ? `/app/orders/${order}` : '/app/notifications';
  }
  switch (item.type) {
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
      return item.data.ticketId
        ? `/company/support/tickets/${item.data.ticketId}`
        : '/company/support';
    default:
      return '/company/settings/account';
  }
}
