import { http, HttpResponse } from 'msw';
import type { UserNotification } from '@mirhalgo/shared';

/*
 * A test stand-in for the REAL notifications API (MW_006 §9): the client's own rows, the unread
 * filter, "mark read" by ids or all. Realtime is not available in jsdom: the queries poll.
 */

export type FakeNotifications = { rows: UserNotification[] };

export function fakeNotificationRows(): UserNotification[] {
  const at = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
  return [
    {
      id: '3',
      type: 'offer_received',
      data: { orderId: 'MG1012' },
      createdAt: at(1),
      readAt: null,
    },
    {
      id: '2',
      type: 'offer_received',
      data: { orderId: 'MG1011' },
      createdAt: at(2),
      readAt: null,
    },
    {
      id: '1',
      type: 'shipment_updated',
      data: { orderId: 'MG1010' },
      createdAt: at(3),
      readAt: null,
    },
  ];
}

export function createNotificationsApi(state: FakeNotifications) {
  const ok = (data: unknown) => HttpResponse.json({ ok: true, data });
  return [
    http.get('*/api/notifications', ({ request }) => {
      const params = new URL(request.url).searchParams;
      const items = state.rows.filter(
        (n) =>
          (params.get('filter') !== 'unread' || !n.readAt) &&
          (!params.get('type') || n.type === params.get('type')),
      );
      return ok({ items, unread: state.rows.filter((n) => !n.readAt).length, nextCursor: null });
    }),
    http.post('*/api/notifications/read', async ({ request }) => {
      const body = (await request.json()) as { all?: true; ids?: string[] };
      const now = new Date().toISOString();
      for (const n of state.rows) if (body.all || body.ids?.includes(n.id)) n.readAt ??= now;
      return ok({ ok: true });
    }),
  ];
}
