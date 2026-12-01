import { bypass, delay, http, HttpResponse, type JsonBodyType } from 'msw';
import type { z } from 'zod';
import {
  categoryOf,
  changePasswordSchema,
  companyContactSchema,
  offerPrivacySchema,
  type ApiError,
  type ApiResponse,
  type CompanyAccount,
  type CompanyOffer,
  type CompetitorComparison,
  type CompetitorRow,
  type ErrorCode,
  type OrderStatus,
} from '@mirhalgo/shared';
import type { CompanyState, CompanyStore } from './db';
import { COMPANIES, SELF_ID, type MockCompanyOrder, type MockOffer } from './fixtures';

/*
 * MSW handlers for the parts of the company portal that stay mocked in MW_005 (out of scope):
 * - Competitor offers (GET /company/competitors[/:orderId]) over fictional fixtures, with the
 *   MW_004 privacy rules (no competitor id / name / alias, hidden offers only counted);
 * - the settings saves (contact, privacy, password), kept per account: GET /company/me answers
 *   with the REAL account (fetched past the mock) plus the saved changes, so a save stays
 *   (plan §5 Q2; without mocks the settings page shows them read-only).
 * Everything else (/company/me, dashboard, requests, offers, inquiries) is the real API.
 */

const ok = (data: JsonBodyType, status = 200) => HttpResponse.json({ ok: true, data }, { status });
const fail = (status: number, code: ErrorCode) =>
  HttpResponse.json<ApiError>({ ok: false, error: { code, message: code } }, { status });

/** The token's claims. supabase-js tokens are JWTs; the mock only reads them (no signature). */
function claims(request: Request): { sub: string; role: unknown } | null {
  const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  const payload = token?.split('.')[1];
  if (!payload) return null;
  try {
    const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as {
      sub?: string;
      app_metadata?: { role?: unknown };
    };
    return json.sub ? { sub: json.sub, role: json.app_metadata?.role } : null;
  } catch {
    return null;
  }
}

const hiddenCompanies = new Set<string>(COMPANIES.filter((c) => c.hideOffers).map((c) => c.id));
const newest = <T extends { createdAt: string }>(list: T[]) =>
  [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

/** Fixture order status → the real lifecycle (for the offer cards of the comparison). */
const ORDER_STATUS: Record<MockCompanyOrder['status'], OrderStatus> = {
  open: 'offers_received',
  awarded: 'in_progress',
  completed: 'completed',
  cancelled: 'cancelled',
};

export function createCompanyHandlers(
  store: CompanyStore,
  { latency = 400 }: { latency?: number } = {},
) {
  const wait = () => (latency ? delay(latency) : Promise.resolve());
  const api = (path: string) => `*/api/company${path}`;

  type Ctx = { state: CompanyState; accountId: string };

  /** Auth like the real API (401 / 403), then the account's state. */
  const route =
    (
      handler: (
        ctx: Ctx,
        request: Request,
        params: Record<string, string>,
      ) => Promise<Response> | Response,
    ) =>
    async ({
      request,
      params,
    }: {
      request: Request;
      params: Record<string, string | readonly string[] | undefined>;
    }) => {
      await wait();
      const who = claims(request);
      if (!who) return fail(401, 'UNAUTHORIZED');
      if (who.role !== 'company') return fail(403, 'FORBIDDEN');
      return handler(
        { state: store.load(who.sub), accountId: who.sub },
        request,
        params as Record<string, string>,
      );
    };

  async function parse<S extends z.ZodTypeAny>(request: Request, schema: S) {
    const body: unknown = await request
      .clone()
      .json()
      .catch(() => undefined);
    const result = schema.safeParse(body);
    return result.success ? (result.data as z.output<S>) : null;
  }

  /** The real account (the request goes past the mock), merged with a mocked change. */
  async function realAccount(request: Request): Promise<CompanyAccount | null> {
    const url = request.url.replace(/\/company\/(settings\/.*|me)$/, '/company/me');
    const response = await fetch(
      bypass(
        new Request(url, {
          headers: { authorization: request.headers.get('authorization') ?? '' },
        }),
      ),
    ).catch(() => null);
    const body = (await response?.json().catch(() => null)) as ApiResponse<CompanyAccount> | null;
    return body?.ok ? body.data : null;
  }

  // ── competitor views (privacy as in MW_004) ──────────────────────────────────────────────

  const ours = (state: CompanyState, orderId: string) =>
    state.offers.filter((o) => o.companyId === SELF_ID && o.orderId === orderId);
  const others = (state: CompanyState, orderId: string) =>
    state.offers.filter((o) => o.orderId === orderId && o.companyId !== SELF_ID);
  const visibleOrder = (state: CompanyState, orderId: string) => {
    const order = state.orders.find((o) => o.id === orderId);
    return order && (order.assignedTo.includes(SELF_ID) || ours(state, orderId).length > 0)
      ? order
      : undefined;
  };

  const offerView = (order: MockCompanyOrder, offer: MockOffer): CompanyOffer => ({
    id: offer.id,
    orderId: offer.orderId,
    category: categoryOf(order.order),
    template: offer.template,
    status: offer.status,
    orderStatus: ORDER_STATUS[order.status],
    details: offer.details,
    total: offer.total,
    createdAt: offer.createdAt,
    updatedAt: offer.updatedAt,
    decidedAt: offer.status === 'submitted' ? null : offer.updatedAt,
    rejectionReason: offer.rejectionReason,
  });

  /** Competitors as "#N" (numbered by their first offer on this order), hidden ones counted. */
  function comparison(state: CompanyState, order: MockCompanyOrder): CompetitorComparison {
    const theirs = others(state, order.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const visible = theirs.filter((o) => !hiddenCompanies.has(o.companyId));
    const labels = new Map<string, number>();
    for (const offer of visible)
      if (!labels.has(offer.companyId)) labels.set(offer.companyId, labels.size + 1);
    return {
      orderId: order.id,
      category: categoryOf(order.order),
      ours: newest(ours(state, order.id)).map((o) => offerView(order, o)),
      competitors: visible.map((o) => ({
        label: labels.get(o.companyId)!,
        status: o.status,
        template: o.template,
        createdAt: o.createdAt,
        total: o.total,
      })),
      hiddenCount: new Set(
        theirs.filter((o) => hiddenCompanies.has(o.companyId)).map((o) => o.companyId),
      ).size,
    };
  }

  return [
    http.get(
      api('/me'),
      route(async ({ state }, request) => {
        const account = await realAccount(request);
        return account ? ok({ ...account, ...state.overrides }) : fail(503, 'NETWORK_ERROR');
      }),
    ),

    http.get(
      api('/competitors'),
      route(({ state }) => {
        const rows: CompetitorRow[] = newest(
          state.orders.filter((o) => visibleOrder(state, o.id) && others(state, o.id).length > 0),
        ).map((order) => {
          const view = comparison(state, order);
          return {
            orderId: order.id,
            category: view.category,
            service: order.order.service,
            ours: view.ours.map(({ id, status, total }) => ({ id, status, total })),
            visibleCount: view.competitors.length,
            hiddenCount: view.hiddenCount,
          };
        });
        return ok(rows);
      }),
    ),

    http.get(
      api('/competitors/:orderId'),
      route(({ state }, _request, { orderId }) => {
        const order = visibleOrder(state, orderId!);
        return order ? ok(comparison(state, order)) : fail(404, 'NOT_FOUND');
      }),
    ),

    http.patch(
      api('/settings/contact'),
      route(async (ctx, request) => {
        const input = await parse(request, companyContactSchema);
        if (!input) return fail(400, 'VALIDATION_ERROR');
        const account = await realAccount(request);
        if (!account) return fail(503, 'NETWORK_ERROR');
        Object.assign(ctx.state.overrides, input);
        store.save(ctx.accountId);
        return ok({ ...account, ...ctx.state.overrides });
      }),
    ),

    http.patch(
      api('/settings/privacy'),
      route(async (ctx, request) => {
        const input = await parse(request, offerPrivacySchema);
        if (!input) return fail(400, 'VALIDATION_ERROR');
        const account = await realAccount(request);
        if (!account) return fail(503, 'NETWORK_ERROR');
        ctx.state.overrides.hideOffers = input.hideOffers;
        store.save(ctx.accountId);
        return ok({ ...account, ...ctx.state.overrides });
      }),
    ),

    http.post(
      api('/settings/password'),
      route(async (_ctx, request) => {
        const input = await parse(request, changePasswordSchema);
        if (!input) return fail(400, 'VALIDATION_ERROR');
        // mocked (spec B9); "wrong" is the demo's wrong current password
        if (input.currentPassword === 'wrong') return fail(400, 'INVALID_CREDENTIALS');
        return ok(null);
      }),
    ),
  ];
}
