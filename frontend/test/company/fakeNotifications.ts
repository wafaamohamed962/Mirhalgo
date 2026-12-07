import { http, type RequestHandler } from 'msw';
import {
  markNotificationsReadSchema,
  notificationListQuerySchema,
  type NotificationData,
  type NotificationPage,
  type NotificationType,
  type UserNotification,
} from '@mirhalgo/shared';
import type { FakeCompanyApi } from './fakeCompanyApi';
import { companyRoute, fail, ok } from './fakeKit';

/*
 * Test-only stand-in for the REAL notifications API of the logged-in member (MW_006 §9):
 * GET /api/notifications, POST /api/notifications/read.
 *
 * Mirrors backend/src/services/notifications.ts: own rows only, newest id first, `filter`
 * (all | unread) and `type`, a cursor = the last id of the page (`id < cursor`), `limit`
 * (default 20), `unread` = every unread row whatever the filter; "read" marks the given ids
 * (or all) that are still unread. Starts empty: tests add rows with `helpers.add`.
 */

type Row = UserNotification;

export function createNotificationsFake(base: FakeCompanyApi) {
  const state = { rows: [] as Row[], seq: 0 };
  const route = (handler: Parameters<typeof companyRoute>[2]) =>
    companyRoute(() => base.state.role, 'work', handler);

  const handlers: RequestHandler[] = [
    http.get(
      '*/api/notifications',
      route((_ctx, request) => {
        const query = notificationListQuerySchema.safeParse(
          Object.fromEntries(new URL(request.url).searchParams),
        );
        if (!query.success) return fail(400, 'VALIDATION_ERROR');
        const { filter, type, cursor, limit } = query.data;
        const rows = state.rows
          .filter((n) => filter === 'all' || !n.readAt)
          .filter((n) => !type || n.type === type)
          .filter((n) => !cursor || Number(n.id) < cursor)
          .sort((a, b) => Number(b.id) - Number(a.id));
        const page = rows.slice(0, limit);
        return ok({
          items: page,
          unread: state.rows.filter((n) => !n.readAt).length,
          nextCursor: rows.length > limit ? page[page.length - 1]!.id : null,
        } satisfies NotificationPage);
      }),
    ),
    http.post(
      '*/api/notifications/read',
      route(async (_ctx, request) => {
        const input = markNotificationsReadSchema.safeParse(
          await request.json().catch(() => undefined),
        );
        if (!input.success) return fail(400, 'VALIDATION_ERROR');
        const now = new Date().toISOString();
        for (const n of state.rows)
          if ('all' in input.data || input.data.ids.includes(n.id)) n.readAt ??= now;
        return ok({ ok: true });
      }),
    ),
  ];

  const helpers = {
    /** A new notification for the member, `minutesAgo` old (ids grow like the table's). */
    add(type: NotificationType, data: NotificationData = {}, minutesAgo = 0) {
      const row: Row = {
        id: String(++state.seq),
        type,
        data,
        createdAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
        readAt: null,
      };
      state.rows.push(row);
      return row;
    },
    find: (id: string) => state.rows.find((n) => n.id === id),
  };
  return { state, handlers, helpers };
}
