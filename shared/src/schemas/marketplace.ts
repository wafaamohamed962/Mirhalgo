import { z } from 'zod';
import { CLIENT_ORDER_FILTERS, CLIENT_ORDER_SORTS } from '../marketplace.js';
import {
  COMPANY_OFFER_FILTERS,
  DASHBOARD_RANGES,
  INQUIRY_STATUSES,
  REQUEST_MODES,
  REQUEST_SERVICES,
  REQUEST_SORTS,
} from '../companyPortal.js';
import { optional, textSchema } from './fields.js';
import { PORTAL_LIMITS, questionSchema } from './portal.js';

/*
 * MW_005 inputs: client actions (reject, cancel, ask) and the list queries of both portals.
 * Plain text only: the shared text rules refuse control characters, and the UI renders every
 * value as text (never HTML).
 */

export const MARKETPLACE_LIMITS = {
  /** Spec §6.2: "optional reason (max 300 characters)". */
  rejectReason: { min: 1, max: 300 },
  cancelReason: { min: 3, max: 300 },
  search: 40,
} as const;
const L = MARKETPLACE_LIMITS;

export const rejectOfferSchema = z.object({
  reason: optional(textSchema(L.rejectReason, 'validation.reasonLength', { multiline: true })),
});
export type RejectOfferInput = z.infer<typeof rejectOfferSchema>;

/** Cancelling needs a reason (spec §6.2). */
export const cancelOrderSchema = z.object({
  reason: textSchema(L.cancelReason, 'validation.reasonLength', { multiline: true }),
});
export type CancelOrderInput = z.infer<typeof cancelOrderSchema>;

/** A client question to the company behind one offer (the MW_002 question rules). */
export const askQuestionSchema = questionSchema;
export type AskQuestionInput = z.infer<typeof askQuestionSchema>;
export const QUESTION_LIMITS = PORTAL_LIMITS.question;

// ── list queries (query strings: every value arrives as text) ───────────────────────────────

const search = z
  .string()
  .trim()
  .max(L.search)
  .optional()
  .transform((value) => value || undefined);
const cursor = z.coerce.number().int().min(0).max(100_000).default(0);

/** GET /api/orders */
export const clientOrderListQuerySchema = z.object({
  status: z.enum(CLIENT_ORDER_FILTERS).default('all'),
  sort: z.enum(CLIENT_ORDER_SORTS).default('newest'),
  q: search,
  cursor,
});
export type ClientOrderListQuery = z.infer<typeof clientOrderListQuerySchema>;

/** GET /api/company/dashboard */
export const dashboardQuerySchema = z.object({ range: z.enum(DASHBOARD_RANGES).default('all') });

/** GET /api/company/offers */
export const companyOffersQuerySchema = z.object({
  status: z.enum(COMPANY_OFFER_FILTERS).default('all'),
  q: search,
});

/** GET /api/company/inquiries */
export const companyInquiriesQuerySchema = z.object({
  status: z.enum(['all', ...INQUIRY_STATUSES]).default('all'),
  q: search,
});

const isoDate = z
  .string()
  .regex(/^d{4}-d{2}-d{2}$/)
  .optional();
const flag = z
  .enum(['true', 'false'])
  .optional()
  .transform((value) => value === 'true');

/** GET /api/company/requests (MW_006 §2.1: filters, sort, 20 per page, hidden). */
export const companyRequestsQuerySchema = z.object({
  q: search,
  service: z.enum(REQUEST_SERVICES).optional(),
  mode: z.enum(REQUEST_MODES).optional(),
  from: isoDate,
  to: isoDate,
  unviewed: flag,
  hidden: flag,
  sort: z.enum(REQUEST_SORTS).default('newest'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});
export type CompanyRequestsQuery = z.infer<typeof companyRequestsQuerySchema>;
