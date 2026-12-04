import {
  REPORT_RULES,
  cairoToday,
  minorToDecimalString,
  type Report,
  type ReportData,
  type ReportQuery,
  type ReportType,
} from '@mirhalgo/shared';
import { t, type Lang, type TranslationKey } from '../i18n/index.js';
import type { CompanyActor } from '../middleware/requireMember.js';
import { rpc } from './marketplace.js';

/*
 * MW_006 §7: the seven reports, aggregated in SQL (company_report) for one period, cached
 * for 5 minutes per company / report / period. Amounts stay per currency. CSV export is
 * UTF-8 with a BOM so Excel opens Arabic correctly.
 */

type CacheEntry = { at: number; value: Report };
const cache = new Map<string, CacheEntry>();
const MAX_CACHE = 2000;

/** The period in Cairo dates: this month, the last 3 / 12 months (calendar), or custom. */
export function resolvePeriod({ range, from, to }: ReportQuery, now = new Date()) {
  const today = cairoToday(now);
  if (range === 'custom' && from && to) return { from, to };
  const monthsBack = range === '12m' ? 11 : range === '3m' ? 2 : 0;
  const [y, m] = today.split('-').map(Number) as [number, number];
  const start = new Date(Date.UTC(y, m - 1 - monthsBack, 1)).toISOString().slice(0, 10);
  return { from: start, to: today };
}

export async function getReport<T extends ReportType>(
  actor: CompanyActor,
  type: T,
  query: ReportQuery,
): Promise<Report<T>> {
  const { from, to } = resolvePeriod(query);
  const key = `${actor.companyId}:${type}:${from}:${to}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < REPORT_RULES.cacheSeconds * 1000) return hit.value as Report<T>;
  const data = (await rpc('company_report', {
    p_company: actor.companyId,
    p_type: type,
    p_from: from,
    p_to: to,
  })) as ReportData[T];
  const value: Report<T> = { type, from, to, data };
  if (cache.size >= MAX_CACHE) cache.clear();
  cache.set(key, { at: Date.now(), value });
  return value;
}

/** Tests only. */
export const clearReportCache = () => cache.clear();

// ── CSV ─────────────────────────────────────────────────────────────────────────────────

/** A spreadsheet cell: quoted, inner quotes doubled; formula prefixes neutralised. */
function cell(value: unknown): string {
  let text = value == null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

const rate = (value: number | null) => (value == null ? '' : (value * 100).toFixed(1));

/** One report as CSV rows (header first), labels in the member's language. */
export function reportCsv(report: Report, lang: Lang): string {
  const h = (key: string) => t(lang, `reports.columns.${key}` as TranslationKey);
  const category = (key: string) => t(lang, `reports.categories.${key}` as TranslationKey);
  const rows: unknown[][] = [];
  const d = report.data as ReportData[ReportType];
  switch (report.type) {
    case 'funnel': {
      const f = d as ReportData['funnel'];
      rows.push([h('stage'), h('count'), h('percent')]);
      for (const key of [
        'submitted',
        'accepted',
        'rejected',
        'notSelected',
        'withdrawn',
        'expired',
        'orderCancelled',
        'awaiting',
      ] as const) {
        rows.push([h(key), f[key], f.submitted ? ((f[key] / f.submitted) * 100).toFixed(1) : '']);
      }
      break;
    }
    case 'acceptance':
      rows.push([h('month'), h('accepted'), h('rejected'), h('notSelected'), h('rate')]);
      for (const m of (d as ReportData['acceptance']).months) {
        rows.push([m.month, m.accepted, m.rejected, m.notSelected, rate(m.rate)]);
      }
      break;
    case 'by_service':
      rows.push([h('category'), h('offers'), h('accepted'), h('rate')]);
      for (const r of (d as ReportData['by_service']).rows) {
        rows.push([category(r.category), r.offers, r.accepted, rate(r.rate)]);
      }
      break;
    case 'shipments':
      rows.push([h('month'), h('active'), h('delivered'), h('completed')]);
      for (const m of (d as ReportData['shipments']).months) {
        rows.push([m.month, m.active, m.delivered, m.completed]);
      }
      break;
    case 'volume':
      rows.push([h('month'), h('currency'), h('amount')]);
      for (const m of (d as ReportData['volume']).months) {
        for (const total of m.totals) {
          rows.push([
            m.month,
            total.currency,
            minorToDecimalString(total.amountMinor, total.currency),
          ]);
        }
      }
      for (const total of (d as ReportData['volume']).totals) {
        rows.push([
          h('total'),
          total.currency,
          minorToDecimalString(total.amountMinor, total.currency),
        ]);
      }
      break;
    case 'ratings':
      rows.push([h('month'), h('average'), h('reviews')]);
      for (const m of (d as ReportData['ratings']).months) {
        rows.push([m.month, m.average ?? '', m.count]);
      }
      break;
    case 'team':
      rows.push([h('member'), h('offers'), h('accepted')]);
      for (const r of (d as ReportData['team']).rows) rows.push([r.name, r.offers, r.accepted]);
      break;
  }
  const title = [
    [t(lang, `reports.titles.${report.type}` as TranslationKey), `${report.from} → ${report.to}`],
  ];
  return `﻿${[...title, [], ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}

/** Safe file name: mirhalgo-funnel-2026-12-01_2026-12-04.csv */
export const reportFileName = (report: Report) =>
  `mirhalgo-${report.type}-${report.from}_${report.to}.csv`;
