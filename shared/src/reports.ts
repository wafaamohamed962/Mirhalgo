import { z } from 'zod';
import type { ServiceCategory } from './companyPortal.js';
import type { Money } from './money.js';

/*
 * MW_006 §7: reports for Owners and Managers. Every number is aggregated on the server for
 * the chosen period; amounts stay per currency (never added across currencies).
 */

export const REPORT_TYPES = [
  'funnel',
  'acceptance',
  'by_service',
  'shipments',
  'volume',
  'ratings',
  'team',
] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

/** Team performance is Owner only; the others are Owner + Manager. */
export const OWNER_ONLY_REPORTS: readonly ReportType[] = ['team'];

export const REPORT_RANGES = ['month', '3m', '12m', 'custom'] as const;
export type ReportRange = (typeof REPORT_RANGES)[number];

export const REPORT_RULES = { cacheSeconds: 300, maxCustomDays: 731 } as const;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'validation.required');

export const reportQuerySchema = z
  .object({
    range: z.enum(REPORT_RANGES).default('month'),
    from: isoDate.optional(),
    to: isoDate.optional(),
  })
  .superRefine((q, ctx) => {
    if (q.range !== 'custom') return;
    if (!q.from || !q.to || q.from > q.to) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'validation.dateRange', path: ['to'] });
      return;
    }
    const days = (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000;
    if (days > REPORT_RULES.maxCustomDays) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'validation.dateRange', path: ['to'] });
    }
  });
export type ReportQuery = z.infer<typeof reportQuerySchema>;

/** "YYYY-MM" */
export type Month = string;

export type FunnelReport = {
  submitted: number;
  accepted: number;
  rejected: number;
  notSelected: number;
  withdrawn: number;
  expired: number;
  orderCancelled: number;
  awaiting: number;
};

export type AcceptanceReport = {
  months: Array<{
    month: Month;
    accepted: number;
    rejected: number;
    notSelected: number;
    /** accepted ÷ (accepted + rejected + not selected); null when nothing was decided. */
    rate: number | null;
  }>;
};

export type ByServiceReport = {
  rows: Array<{ category: ServiceCategory; offers: number; accepted: number; rate: number | null }>;
};

export type ShipmentsReport = {
  months: Array<{ month: Month; active: number; delivered: number; completed: number }>;
};

export type VolumeReport = {
  months: Array<{ month: Month; totals: Money[] }>;
  totals: Money[];
};

export type RatingsReport = {
  months: Array<{ month: Month; average: number | null; count: number }>;
};

export type TeamReport = {
  rows: Array<{ memberId: string; name: string; offers: number; accepted: number }>;
};

export type ReportData = {
  funnel: FunnelReport;
  acceptance: AcceptanceReport;
  by_service: ByServiceReport;
  shipments: ShipmentsReport;
  volume: VolumeReport;
  ratings: RatingsReport;
  team: TeamReport;
};

/** GET /api/company/reports/:type */
export type Report<T extends ReportType = ReportType> = {
  type: T;
  /** The resolved period (Cairo dates, inclusive). */
  from: string;
  to: string;
  data: ReportData[T];
};
