import { http, HttpResponse, type RequestHandler } from 'msw';
import {
  REPORT_TYPES,
  SERVICE_CATEGORIES,
  cairoToday,
  categoryOf,
  reportQuerySchema,
  sumByCurrency,
  type Money,
  type ReportData,
  type ReportQuery,
  type ReportType,
} from '@mirhalgo/shared';
import type { FakeCompanyApi, FakeOffer } from './fakeCompanyApi';
import { companyRoute, fail, ok, type RouteCtx } from './fakeKit';
import { SELF_ID } from './fixtures';

/*
 * Test-only stand-in for the REAL company API: reports (MW_006 §7): the 7 reports per range + the CSV export.
 * Uses fakeKit.ts (companyRoute = membership + permission check, ok / fail, formOf).
 *
 * Mirrors backend/src/routes/company.ts + services/reports.ts: `reports` permission (Owner +
 * Manager), team performance Owner only (403), unknown type 404, the query validated with the
 * shared `reportQuerySchema` (400), the period resolved like `resolvePeriod` (Cairo dates).
 * The numbers are aggregated from the base fake's offers and orders (our offers, by the month
 * they were submitted), amounts per currency (never added across currencies).
 */

type Period = { from: string; to: string };

const BOM = String.fromCharCode(0xfeff);

/** Same as backend `resolvePeriod`: this month, the last 3 / 12 calendar months, or custom. */
function resolvePeriod({ range, from, to }: ReportQuery): Period {
  const today = cairoToday();
  if (range === 'custom' && from && to) return { from, to };
  const monthsBack = range === '12m' ? 11 : range === '3m' ? 2 : 0;
  const [y, m] = today.split('-').map(Number) as [number, number];
  return {
    from: new Date(Date.UTC(y, m - 1 - monthsBack, 1)).toISOString().slice(0, 10),
    to: today,
  };
}

/** Every "YYYY-MM" from `from` to `to`. */
function monthsOf({ from, to }: Period): string[] {
  const months: string[] = [];
  let [y, m] = from.split('-').map(Number) as [number, number];
  const last = to.slice(0, 7);
  for (;;) {
    const month = `${y}-${String(m).padStart(2, '0')}`;
    months.push(month);
    if (month >= last || months.length > 30) return months;
    m += 1;
    if (m > 12) [y, m] = [y + 1, 1];
  }
}

const cairoDate = (at: string) => cairoToday(new Date(at));
const rate = (accepted: number, decided: number) => (decided ? accepted / decided : null);

/** The money of one offer total, one entry per currency. */
const moneyOf = (offer: FakeOffer): Money[] => [
  ...(offer.total.foreign ? [offer.total.foreign] : []),
  ...(offer.total.egpMinor !== undefined
    ? [{ amountMinor: offer.total.egpMinor, currency: 'EGP' as const }]
    : []),
];

export const TEAM_ROWS = [
  { memberId: 'member-owner', name: 'Owner Demo', offers: 12, accepted: 4 },
  { memberId: 'member-agent', name: 'Agent Demo', offers: 6, accepted: 1 },
];

export function createReportsFake(base: FakeCompanyApi) {
  const state = {
    /** Every report request the API answered (type + query string), in order. */
    requests: [] as Array<{ type: ReportType; query: Record<string, string> }>,
    /** Every CSV export request. */
    exports: [] as Array<{ type: ReportType; query: Record<string, string> }>,
    /** No activity in any period (empty state). */
    empty: false,
  };

  const inPeriod = (at: string, period: Period) => {
    const day = cairoDate(at);
    return !state.empty && day >= period.from && day <= period.to;
  };
  const ourOffers = (period: Period) =>
    base.state.offers.filter((o) => o.companyId === SELF_ID && inPeriod(o.createdAt, period));
  const orderOf = (offer: FakeOffer) => base.state.orders.find((o) => o.id === offer.orderId)!;
  const count = (list: FakeOffer[], status: FakeOffer['status']) =>
    list.filter((o) => o.status === status).length;

  const build: { [T in ReportType]: (period: Period) => ReportData[T] } = {
    funnel: (period) => {
      const offers = ourOffers(period);
      return {
        submitted: offers.length,
        accepted: count(offers, 'accepted'),
        rejected: count(offers, 'rejected'),
        notSelected: count(offers, 'not_selected'),
        withdrawn: count(offers, 'withdrawn'),
        expired: count(offers, 'expired'),
        orderCancelled: count(offers, 'order_cancelled'),
        awaiting: count(offers, 'submitted'),
      };
    },
    acceptance: (period) => ({
      months: monthsOf(period).map((month) => {
        const offers = ourOffers(period).filter((o) => cairoDate(o.createdAt).startsWith(month));
        const accepted = count(offers, 'accepted');
        const rejected = count(offers, 'rejected');
        const notSelected = count(offers, 'not_selected');
        return {
          month,
          accepted,
          rejected,
          notSelected,
          rate: rate(accepted, accepted + rejected + notSelected),
        };
      }),
    }),
    by_service: (period) => ({
      rows: SERVICE_CATEGORIES.map((category) => {
        const offers = ourOffers(period).filter((o) => categoryOf(orderOf(o).order) === category);
        const accepted = count(offers, 'accepted');
        return { category, offers: offers.length, accepted, rate: rate(accepted, offers.length) };
      }).filter((row) => row.offers > 0),
    }),
    shipments: (period) => ({
      months: monthsOf(period).map((month) => {
        const won = ourOffers(period).filter(
          (o) => o.status === 'accepted' && cairoDate(o.createdAt).startsWith(month),
        );
        const status = (s: string) => won.filter((o) => orderOf(o).status === s).length;
        return {
          month,
          active: won.length,
          delivered: status('delivered'),
          completed: status('completed'),
        };
      }),
    }),
    volume: (period) => {
      const accepted = ourOffers(period).filter((o) => o.status === 'accepted');
      return {
        months: monthsOf(period).map((month) => ({
          month,
          totals: sumByCurrency(
            accepted.filter((o) => cairoDate(o.createdAt).startsWith(month)).flatMap(moneyOf),
          ),
        })),
        totals: sumByCurrency(accepted.flatMap(moneyOf)),
      };
    },
    ratings: (period) => ({
      months: monthsOf(period).map((month, i) =>
        state.empty || i % 2
          ? { month, average: null, count: 0 }
          : { month, average: 4.5, count: 2 },
      ),
    }),
    team: () => ({ rows: state.empty ? [] : TEAM_ROWS }),
  };

  /** The report type + period of a request, or the error response the API would give. */
  const resolve = (ctx: RouteCtx, request: Request, params: Record<string, string>) => {
    const type = params.type as ReportType;
    if (!REPORT_TYPES.includes(type)) return { error: fail(404, 'NOT_FOUND') };
    const raw = Object.fromEntries(new URL(request.url).searchParams);
    const parsed = reportQuerySchema.safeParse(raw);
    if (!parsed.success) return { error: fail(400, 'VALIDATION_ERROR') };
    if (type === 'team' && ctx.role !== 'owner') return { error: fail(403, 'FORBIDDEN') };
    return { type, raw, period: resolvePeriod(parsed.data) };
  };

  const route = (handler: Parameters<typeof companyRoute>[2]): ReturnType<typeof companyRoute> =>
    companyRoute(() => base.state.role, 'reports', handler);

  const handlers: RequestHandler[] = [
    http.get(
      '*/api/company/reports/:type/export.csv',
      route((ctx, request, params) => {
        const r = resolve(ctx, request, params);
        if ('error' in r) return r.error;
        state.exports.push({ type: r.type, query: r.raw });
        const data = build[r.type](r.period);
        // UTF-8 BOM + a short body: the page only downloads it (the real CSV: backend tests)
        const body = JSON.stringify(data).replace(/[\n,]/g, ' ');
        const csv = `${BOM}report,from,to\n${r.type},${r.period.from},${r.period.to}\n${body}\n`;
        return new HttpResponse(csv, {
          headers: {
            'content-type': 'text/csv; charset=utf-8',
            'content-disposition': `attachment; filename="mirhalgo-${r.type}-${r.period.from}_${r.period.to}.csv"`,
          },
        });
      }),
    ),
    http.get(
      '*/api/company/reports/:type',
      route((ctx, request, params) => {
        const r = resolve(ctx, request, params);
        if ('error' in r) return r.error;
        state.requests.push({ type: r.type, query: r.raw });
        return ok({ type: r.type, ...r.period, data: build[r.type](r.period) });
      }),
    ),
  ];

  const helpers = {
    /** No offers / shipments / ratings in any period. */
    setEmpty(empty = true) {
      state.empty = empty;
    },
    /** The report the API would answer now (for expectations built from the same data). */
    report<T extends ReportType>(type: T, query: ReportQuery) {
      return build[type](resolvePeriod(query)) as ReportData[T];
    },
  };
  return { state, handlers, helpers };
}
