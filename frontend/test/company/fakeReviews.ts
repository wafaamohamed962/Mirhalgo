import { http, type RequestHandler } from 'msw';
import type { z } from 'zod';
import {
  REVIEW_RULES,
  SUB_RATINGS,
  reviewListQuerySchema,
  reviewReplySchema,
  reviewReportSchema,
  type CompanyReview,
  type CompanyReviewsPage,
  type ReviewsSummary,
} from '@mirhalgo/shared';
import type { FakeCompanyApi } from './fakeCompanyApi';
import { companyRoute, fail, ok } from './fakeKit';

/*
 * Test-only stand-in for the REAL company API: reviews (MW_006 §6.2). Follows
 * backend/src/services/reviews.ts + the SQL functions (reply_review, update_review_reply,
 * report_review, company_review_summary):
 * - GET /reviews?stars= (`work`): the summary over ALL reviews (average, count, 5★→1★,
 *   sub-rating averages) + the list newest first, filtered by stars; opening it marks the
 *   reviews seen (the response still shows them as new, like the API);
 * - one reply per review (`reviews.reply`: Owner / Manager; 409 REPLY_ALREADY_EXISTS), editable
 *   for 24 hours (409 REPLY_EDIT_CLOSED); reporting stores a flag (`reviews.reply`).
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MEMBER = 'Omar Adel';

type StoredReview = Omit<CompanyReview, 'reply' | 'isNew'> & {
  reply: { text: string; at: string; editedAt: string | null; by: string | null } | null;
  seen: boolean;
};

export function createReviewsFake(base: FakeCompanyApi, now = Date.now()) {
  const iso = (ago: number) => new Date(now - ago).toISOString();
  const review = (
    id: string,
    orderId: string,
    overall: number,
    sub: [number | null, number | null, number | null],
    comment: string | null,
    ago: number,
    extra: Partial<StoredReview> = {},
  ): StoredReview => ({
    id,
    orderId,
    clientName: 'Mona A.',
    overall,
    communication: sub[0],
    punctuality: sub[1],
    value: sub[2],
    comment,
    createdAt: iso(ago),
    editedAt: null,
    reply: null,
    reported: false,
    seen: true,
    ...extra,
  });

  // fictional reviews on our completed orders, newest first
  const state = {
    reviews: [
      review('rv-4', 'MG1009', 5, [5, 4, null], 'Fast and clear updates at every step.', 2 * HOUR, {
        clientName: 'Karim H.',
        seen: false,
      }),
      review('rv-3', 'MG1006', 3, [3, 2, 4], 'The truck arrived a day late.', 2 * DAY, {
        clientName: 'Ahmed Y.',
        // replied an hour ago: still editable
        reply: { text: 'Sorry for the delay.', at: iso(HOUR), editedAt: null, by: MEMBER },
      }),
      review('rv-2', 'MG1003', 4, [null, null, null], null, 10 * DAY, {
        // replied 5 days ago: the 24-hour edit window is closed
        reply: { text: 'Thank you!', at: iso(5 * DAY), editedAt: null, by: MEMBER },
      }),
      review('rv-1', 'MG1002', 5, [5, 5, 5], 'Excellent service.', 30 * DAY, {
        clientName: 'Sara M.',
      }),
    ],
  };

  const api = (path: string) => `*/api/company${path}`;
  const role = () => base.state.role;
  const find = (id: string) => state.reviews.find((r) => r.id === id);

  async function parse<S extends z.ZodTypeAny>(request: Request, schema: S) {
    const result = schema.safeParse(await request.json().catch(() => undefined));
    return result.success ? (result.data as z.output<S>) : null;
  }

  const average = (values: Array<number | null>) => {
    const set = values.filter((v): v is number => v !== null);
    return set.length
      ? Math.round((set.reduce((a, b) => a + b, 0) / set.length) * 100) / 100
      : null;
  };

  function summary(): ReviewsSummary {
    const all = state.reviews;
    const distribution = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 };
    for (const r of all) distribution[String(r.overall) as keyof typeof distribution]++;
    return {
      average: average(all.map((r) => r.overall)),
      count: all.length,
      distribution,
      subAverages: Object.fromEntries(
        SUB_RATINGS.map((key) => [key, average(all.map((r) => r[key]))]),
      ) as ReviewsSummary['subAverages'],
    };
  }

  const view = ({ seen, reply, ...rest }: StoredReview): CompanyReview => ({
    ...rest,
    reply: reply && {
      ...reply,
      editableUntil: new Date(
        Date.parse(reply.at) + REVIEW_RULES.replyEditHours * HOUR,
      ).toISOString(),
    },
    isNew: !seen,
  });

  const handlers: RequestHandler[] = [
    http.get(
      api('/reviews'),
      companyRoute(role, 'work', (_ctx, request) => {
        const query = reviewListQuerySchema.safeParse(
          Object.fromEntries(new URL(request.url).searchParams),
        );
        if (!query.success) return fail(400, 'VALIDATION_ERROR');
        const { stars } = query.data;
        const items = state.reviews
          .filter((r) => !stars || r.overall === stars)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .map(view);
        for (const r of state.reviews) if (!stars || r.overall === stars) r.seen = true;
        return ok({ summary: summary(), items } satisfies CompanyReviewsPage);
      }),
    ),
    http.post(
      api('/reviews/:id/reply'),
      companyRoute(role, 'reviews.reply', async (_ctx, request, { id }) => {
        const input = await parse(request, reviewReplySchema);
        if (!input) return fail(400, 'VALIDATION_ERROR');
        const target = find(id!);
        if (!target) return fail(404, 'NOT_FOUND');
        if (target.reply) return fail(409, 'REPLY_ALREADY_EXISTS');
        target.reply = {
          text: input.text,
          at: new Date().toISOString(),
          editedAt: null,
          by: MEMBER,
        };
        return ok({ id }, 201);
      }),
    ),
    http.patch(
      api('/reviews/:id/reply'),
      companyRoute(role, 'reviews.reply', async (_ctx, request, { id }) => {
        const input = await parse(request, reviewReplySchema);
        if (!input) return fail(400, 'VALIDATION_ERROR');
        const target = find(id!);
        if (!target?.reply) return fail(404, 'NOT_FOUND');
        if (Date.now() - Date.parse(target.reply.at) > REVIEW_RULES.replyEditHours * HOUR)
          return fail(409, 'REPLY_EDIT_CLOSED');
        target.reply = { ...target.reply, text: input.text, editedAt: new Date().toISOString() };
        return ok({ id });
      }),
    ),
    http.post(
      api('/reviews/:id/report'),
      companyRoute(role, 'reviews.reply', async (_ctx, request, { id }) => {
        if (!(await parse(request, reviewReportSchema))) return fail(400, 'VALIDATION_ERROR');
        const target = find(id!);
        if (!target) return fail(404, 'NOT_FOUND');
        target.reported = true;
        return ok({ id, reported: true });
      }),
    ),
  ];

  const helpers = {
    find,
    /** No reviews yet (empty state). */
    clear() {
      state.reviews = [];
    },
  };

  return { state, handlers, helpers };
}
