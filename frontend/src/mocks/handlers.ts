import { delay, http, HttpResponse, type JsonBodyType } from 'msw';
import type { ApiError, ErrorCode, NotificationEvent } from '@mirhalgo/shared';
import type { MockDb } from './db';

/*
 * MSW handlers for the customer portal (MW_002 B2): same paths and `{ ok, data }` shapes as
 * the future real API. Auth endpoints are not handled here, so they reach the real API
 * (`onUnhandledFrame: 'bypass'`, decision 17).
 */

const OTP_DEMO_CODE = '123456';

const ok = (data: JsonBodyType, status = 200) => HttpResponse.json({ ok: true, data }, { status });
const fail = (status: number, code: ErrorCode) =>
  HttpResponse.json<ApiError>({ ok: false, error: { code, message: code } }, { status });

const id = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
const now = () => new Date().toISOString();

/** Copy of `value` without `keys` (list endpoints return summaries). */
const omit = <T extends object, K extends keyof T>(value: T, keys: readonly K[]) =>
  Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key as K))) as Omit<
    T,
    K
  >;

export function createHandlers(db: MockDb, { latency = 400 }: { latency?: number } = {}) {
  /** Realistic latency (spec B2), skipped in unit tests. */
  const wait = () => (latency ? delay(latency) : Promise.resolve());
  const api = (path: string) => `*/api${path}`;
  const body = async <T>(request: Request) => (await request.json().catch(() => ({}))) as T;

  return [
    // ── profile & quota ─────────────────────────────────────────────────────
    // The identity itself comes from the real profiles row (services/api/ownProfile.ts):
    // GET /me/avatar only provides the mocked avatar, and name/gender updates go to Supabase.
    // GET /me is the REAL API (role + company status, MW_004 A1), so it is never mocked.
    http.get(api('/me/avatar'), async () => (await wait(), ok(db.me))),
    http.post(api('/me/avatar'), async ({ request }) => {
      await wait();
      db.me.avatarUrl = (await body<{ dataUrl: string }>(request)).dataUrl;
      return ok(db.me);
    }),
    ...(['email', 'phone'] as const).flatMap((kind) => [
      http.post(api(`/me/${kind}`), async ({ request }) => {
        await wait();
        const value = (await body<Record<string, string>>(request))[kind] ?? '';
        db.pendingChange = { kind, value };
        return ok(null);
      }),
      http.post(api(`/me/${kind}/confirm`), async ({ request }) => {
        await wait();
        const { code } = await body<{ code: string }>(request);
        if (db.pendingChange?.kind !== kind) return fail(400, 'OTP_EXPIRED');
        if (code !== OTP_DEMO_CODE) return fail(400, 'OTP_INVALID');
        db.me[kind] = db.pendingChange.value;
        db.pendingChange = null;
        return ok(db.me);
      }),
    ]),
    // GET /me/summary and the drafts are the real API (MW_003 B2/B3): not mocked, they pass
    // through to the server.

    // the companies directory and its reviews: the real API since MW_006 §6.2 (a rating
    // comes only from a completed order: POST /api/orders/:ref/review)

    // notifications: the real API since MW_006 (GET /api/notifications, POST /read)

    // ── account ────────────────────────────────────────────────────────────
    http.get(
      api('/account/security'),
      async () => (await wait(), ok({ sessions: db.sessions, activity: db.activity })),
    ),
    http.post(api('/account/password'), async ({ request }) => {
      await wait();
      const { currentPassword } = await body<{ currentPassword: string }>(request);
      // demo rule so the error state can be shown: "wrong" is the wrong password
      return currentPassword === 'wrong' ? fail(400, 'INVALID_CREDENTIALS') : ok(null);
    }),
    http.post(api('/account/sessions/logout-others'), async () => {
      await wait();
      db.sessions = db.sessions.filter((s) => s.current);
      return ok({ sessions: db.sessions, activity: db.activity });
    }),
    http.get(api('/account/notification-preferences'), async () => (await wait(), ok(db.prefs))),
    http.patch(api('/account/notification-preferences'), async ({ request }) => {
      await wait();
      const { event, channel, value } = await body<{
        event: NotificationEvent;
        channel: 'inApp' | 'email';
        value: boolean;
      }>(request);
      if (event !== 'security') db.prefs[event][channel] = value; // security alerts: always on
      return ok(db.prefs);
    }),
    http.get(api('/account/addresses'), async () => (await wait(), ok(db.addresses))),
    http.post(api('/account/addresses'), async ({ request }) => {
      await wait();
      const input = await body<MockDb['addresses'][number]>(request);
      if (input.isDefault || db.addresses.length === 0) {
        db.addresses.forEach((a) => (a.isDefault = false));
        input.isDefault = true;
      }
      db.addresses.push({ ...input, landmark: input.landmark ?? '', id: id('ad') });
      return ok(db.addresses);
    }),
    http.patch(api('/account/addresses/:id'), async ({ params, request }) => {
      await wait();
      const address = db.addresses.find((a) => a.id === params.id);
      if (!address) return fail(404, 'NOT_FOUND');
      const input = await body<MockDb['addresses'][number]>(request);
      if (input.isDefault) db.addresses.forEach((a) => (a.isDefault = false));
      Object.assign(address, input, { landmark: input.landmark ?? '' });
      return ok(db.addresses);
    }),
    http.delete(api('/account/addresses/:id'), async ({ params }) => {
      await wait();
      const removed = db.addresses.find((a) => a.id === params.id);
      db.addresses = db.addresses.filter((a) => a.id !== params.id);
      if (removed?.isDefault && db.addresses[0]) db.addresses[0].isDefault = true;
      return ok(db.addresses);
    }),
    http.post(api('/account/addresses/:id/default'), async ({ params }) => {
      await wait();
      db.addresses.forEach((a) => (a.isDefault = a.id === params.id));
      return ok(db.addresses);
    }),
    http.get(
      api('/account/balance'),
      async () => (await wait(), ok({ ...db.attempts, history: db.balanceHistory })),
    ),
    http.post(api('/account/data-export'), async () => (await wait(), ok(null))),
    http.post(api('/account/delete'), async ({ request }) => {
      await wait();
      const { password } = await body<{ password: string }>(request);
      return password === 'wrong' ? fail(400, 'INVALID_CREDENTIALS') : ok(null);
    }),

    // ── support ────────────────────────────────────────────────────────────
    http.get(
      api('/support/tickets'),
      async () => (await wait(), ok(db.tickets.map((ticket) => omit(ticket, ['messages'])))),
    ),
    http.get(api('/support/tickets/:id'), async ({ params }) => {
      await wait();
      const ticket = db.tickets.find((t) => t.id === params.id);
      return ticket ? ok(ticket) : fail(404, 'NOT_FOUND');
    }),
    http.post(api('/support/tickets'), async ({ request }) => {
      await wait();
      const input = await body<{
        subject: string;
        category: MockDb['tickets'][number]['category'];
        orderReference?: string;
        message: string;
        attachment: { name: string; size: number } | null;
      }>(request);
      const ticket = {
        id: id('tk'),
        reference: `TK-${String(22 + db.tickets.length).padStart(6, '0')}`,
        subject: input.subject,
        category: input.category,
        status: 'open' as const,
        orderReference: input.orderReference ?? null,
        updatedAt: now(),
        messages: [
          {
            id: id('m'),
            from: 'customer' as const,
            body: input.message,
            at: now(),
            attachment: input.attachment,
          },
        ],
      };
      db.tickets.unshift(ticket);
      return ok(ticket, 201);
    }),
    http.post(api('/support/tickets/:id/messages'), async ({ params, request }) => {
      await wait();
      const ticket = db.tickets.find((t) => t.id === params.id);
      if (!ticket) return fail(404, 'NOT_FOUND');
      const { message } = await body<{ message: string }>(request);
      ticket.messages.push({
        id: id('m'),
        from: 'customer',
        body: message,
        at: now(),
        attachment: null,
      });
      ticket.status = ticket.status === 'resolved' ? 'open' : ticket.status;
      ticket.updatedAt = now();
      return ok(ticket);
    }),
  ];
}
