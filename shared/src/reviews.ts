import { z } from 'zod';
import { optional, textSchema } from './schemas/fields.js';

/*
 * MW_006 §6: the client rates the winning company once per completed order; the company
 * replies once. Averages are always calculated on the server from these rows.
 */

export const REVIEW_RULES = {
  editDays: 14,
  replyEditHours: 24,
  comment: { min: 1, max: 500 },
  reply: { min: 1, max: 500 },
  reportReason: { min: 1, max: 300 },
} as const;

export const SUB_RATINGS = ['communication', 'punctuality', 'value'] as const;
export type SubRating = (typeof SUB_RATINGS)[number];

const stars = z.coerce
  .number({ invalid_type_error: 'validation.rating' })
  .int('validation.rating')
  .min(1, 'validation.rating')
  .max(5, 'validation.rating');
const optionalStars = z.preprocess(
  (value) => (value === '' || value === null || value === 0 ? undefined : value),
  stars.optional(),
);

/** POST / PATCH /api/orders/:ref/review */
export const orderReviewSchema = z.object({
  overall: stars,
  communication: optionalStars,
  punctuality: optionalStars,
  value: optionalStars,
  comment: optional(
    textSchema(REVIEW_RULES.comment, 'validation.reviewLength', { multiline: true }),
  ),
});
export type OrderReviewInput = z.input<typeof orderReviewSchema>;
export type OrderReviewValues = z.output<typeof orderReviewSchema>;

/** POST / PATCH /api/company/reviews/:id/reply */
export const reviewReplySchema = z.object({
  text: textSchema(REVIEW_RULES.reply, 'validation.reviewReplyLength', { multiline: true }),
});
export type ReviewReplyInput = z.infer<typeof reviewReplySchema>;

/** POST /api/company/reviews/:id/report (stored for future moderation). */
export const reviewReportSchema = z.object({
  reason: optional(
    textSchema(REVIEW_RULES.reportReason, 'validation.reasonLength', { multiline: true }),
  ),
});
export type ReviewReportInput = z.infer<typeof reviewReportSchema>;

export const reviewListQuerySchema = z.object({
  stars: z.coerce.number().int().min(1).max(5).optional(),
});

export type ReviewRatings = {
  overall: number;
  communication: number | null;
  punctuality: number | null;
  value: number | null;
};

export type ReviewReply = { text: string; at: string; editedAt: string | null };

/** The client's own review, on the order. */
export type ClientReview = ReviewRatings & {
  comment: string | null;
  createdAt: string;
  editedAt: string | null;
  /** The client can edit until this time (14 days). */
  editableUntil: string;
  reply: ReviewReply | null;
};

/** A review as the company sees it. */
export type CompanyReview = ReviewRatings & {
  id: string;
  orderId: string;
  /** First name + initial of the last name. */
  clientName: string;
  comment: string | null;
  createdAt: string;
  editedAt: string | null;
  reply: (ReviewReply & { by: string | null; editableUntil: string }) | null;
  reported: boolean;
  isNew: boolean;
};

export type ReviewsSummary = {
  average: number | null;
  count: number;
  /** Number of reviews per overall star, keys "1".."5". */
  distribution: Record<'1' | '2' | '3' | '4' | '5', number>;
  subAverages: Record<SubRating, number | null>;
};

/** GET /api/company/reviews */
export type CompanyReviewsPage = { summary: ReviewsSummary; items: CompanyReview[] };

/** A review in the public company profile (client directory). */
export type PublicReview = ReviewRatings & {
  id: string;
  clientName: string;
  comment: string | null;
  createdAt: string;
  reply: ReviewReply | null;
};
