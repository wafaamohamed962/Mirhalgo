import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Download, Printer } from 'lucide-react';
import {
  CURRENCY_CODES,
  REPORT_RANGES,
  minorToMajor,
  type ReportQuery,
  type ReportRange,
  type ReportType,
} from '@mirhalgo/shared';
import { Button, Card, Input, QueryState, Tabs } from '../../../components/ui';
import { errorKey } from '../../../lib/apiClient';
import { useQueryParam, useQueryText } from '../../../lib/useUrlState';
import { companyApi } from '../../../services/api/company';
import { useReport, usePermission } from '../../../services/api/companyQueries';
import { useCompanyMoney } from '../companyFormat';
import { CompanyPageHeader } from '../components/common';
import { BarChart } from '../reports/BarChart';

/*
 * Reports (MW_006 §7), Owner + Manager: one period for every report (this month · 3 · 12
 * months · custom). Numbers are aggregated on the server (cached 5 minutes); business volume
 * stays per currency (one chart each, never added up). Each report exports to CSV (UTF-8 BOM)
 * and the page prints cleanly.
 */

const pct = (rate: number | null) => (rate === null ? '—' : `${(rate * 100).toFixed(1)}%`);

function ReportCard({
  type,
  query,
  children,
}: {
  type: ReportType;
  query: Partial<ReportQuery>;
  children: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const [busy, setBusy] = useState(false);
  const exportCsv = async () => {
    setBusy(true);
    try {
      await companyApi.exportReport(type, query, i18n.language);
    } catch (error) {
      toast.error(t(errorKey(error)));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="flex break-inside-avoid flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-h3">{t(`companyPortal.reports.titles.${type}`)}</h2>
        <Button
          variant="ghost"
          shape="form"
          className="h-10 px-3 text-small print:hidden"
          loading={busy}
          onClick={() => void exportCsv()}
        >
          <Download aria-hidden="true" className="size-4" />
          {t('companyPortal.reports.exportCsv')}
        </Button>
      </div>
      {children}
    </Card>
  );
}

function Funnel({ query }: { query: Partial<ReportQuery> }) {
  const { t } = useTranslation();
  const report = useReport('funnel', query);
  return (
    <ReportCard type="funnel" query={query}>
      <QueryState query={report}>
        {({ data }) => {
          const keys = [
            'submitted',
            'accepted',
            'rejected',
            'notSelected',
            'withdrawn',
            'expired',
            'orderCancelled',
            'awaiting',
          ] as const;
          return (
            <BarChart
              orientation="horizontal"
              title={t('companyPortal.reports.titles.funnel')}
              valueLabel={t('companyPortal.reports.count')}
              data={keys.map((key) => ({
                label: t(`companyPortal.reports.funnel.${key}`),
                value: data[key],
                display: `${data[key]}${key !== 'submitted' && data.submitted ? ` (${pct(data[key] / data.submitted)})` : ''}`,
              }))}
            />
          );
        }}
      </QueryState>
    </ReportCard>
  );
}

function Acceptance({ query }: { query: Partial<ReportQuery> }) {
  const { t } = useTranslation();
  const report = useReport('acceptance', query);
  return (
    <ReportCard type="acceptance" query={query}>
      <p className="text-small text-muted">{t('companyPortal.reports.acceptanceNote')}</p>
      <QueryState query={report}>
        {({ data }) => (
          <BarChart
            title={t('companyPortal.reports.titles.acceptance')}
            valueLabel={t('companyPortal.reports.rate')}
            data={data.months.map((m) => ({
              label: m.month,
              value: (m.rate ?? 0) * 100,
              display: pct(m.rate),
            }))}
          />
        )}
      </QueryState>
    </ReportCard>
  );
}

function ByService({ query }: { query: Partial<ReportQuery> }) {
  const { t } = useTranslation();
  const report = useReport('by_service', query);
  return (
    <ReportCard type="by_service" query={query}>
      <QueryState query={report}>
        {({ data }) => (
          <BarChart
            orientation="horizontal"
            title={t('companyPortal.reports.titles.by_service')}
            valueLabel={t('companyPortal.reports.offers')}
            data={data.rows.map((r) => ({
              label: t(`companyPortal.categories.${r.category}`),
              value: r.offers,
              display: `${r.offers} · ${t('companyPortal.reports.acceptedShort', { rate: pct(r.rate) })}`,
            }))}
          />
        )}
      </QueryState>
    </ReportCard>
  );
}

function Shipments({ query }: { query: Partial<ReportQuery> }) {
  const { t } = useTranslation();
  const report = useReport('shipments', query);
  return (
    <ReportCard type="shipments" query={query}>
      <QueryState query={report}>
        {({ data }) => (
          // three measures → three small charts on one scale each, never a shared palette
          <div className="grid gap-4 md:grid-cols-3">
            {(['active', 'delivered', 'completed'] as const).map((key) => (
              <div key={key} className="flex flex-col gap-2">
                <h3 className="text-small font-semibold text-heading">
                  {t(`companyPortal.reports.shipments.${key}`)}
                </h3>
                <BarChart
                  title={t(`companyPortal.reports.shipments.${key}`)}
                  valueLabel={t('companyPortal.reports.count')}
                  data={data.months.map((m) => ({ label: m.month.slice(5), value: m[key] }))}
                />
              </div>
            ))}
          </div>
        )}
      </QueryState>
    </ReportCard>
  );
}

function Volume({ query }: { query: Partial<ReportQuery> }) {
  const { t } = useTranslation();
  const money = useCompanyMoney();
  const report = useReport('volume', query);
  return (
    <ReportCard type="volume" query={query}>
      <p className="text-small text-muted">{t('companyPortal.reports.volumeNote')}</p>
      <QueryState query={report}>
        {({ data }) =>
          data.totals.length === 0 ? (
            <p className="py-6 text-center text-small text-muted">
              {t('companyPortal.reports.noData')}
            </p>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {CURRENCY_CODES.filter((c) => data.totals.some((x) => x.currency === c)).map(
                (currency) => (
                  <div key={currency} className="flex flex-col gap-2">
                    <h3 className="text-small font-semibold text-heading">
                      {t(`money.${currency}`)} ·{' '}
                      {money(data.totals.find((x) => x.currency === currency)!)}
                    </h3>
                    <BarChart
                      title={t(`money.${currency}`)}
                      valueLabel={t('companyPortal.reports.amount')}
                      data={data.months.map((m) => {
                        const total = m.totals.find((x) => x.currency === currency);
                        return {
                          label: m.month.slice(5),
                          value: total ? minorToMajor(total.amountMinor, currency) : 0,
                          display: total ? money(total) : '0',
                        };
                      })}
                    />
                  </div>
                ),
              )}
            </div>
          )
        }
      </QueryState>
    </ReportCard>
  );
}

function Ratings({ query }: { query: Partial<ReportQuery> }) {
  const { t } = useTranslation();
  const report = useReport('ratings', query);
  return (
    <ReportCard type="ratings" query={query}>
      <QueryState query={report}>
        {({ data }) => (
          <BarChart
            title={t('companyPortal.reports.titles.ratings')}
            valueLabel={t('companyPortal.reports.average')}
            data={data.months.map((m) => ({
              label: m.month,
              value: m.average === null ? 0 : Number(m.average),
              display: m.average === null ? '—' : `${Number(m.average).toFixed(1)} (${m.count})`,
            }))}
          />
        )}
      </QueryState>
    </ReportCard>
  );
}

function Team({ query }: { query: Partial<ReportQuery> }) {
  const { t } = useTranslation();
  const report = useReport('team', query);
  return (
    <ReportCard type="team" query={query}>
      <QueryState query={report}>
        {({ data }) => (
          <table className="w-full text-small">
            <thead className="text-muted">
              <tr>
                <th scope="col" className="p-2 text-start">
                  {t('companyPortal.reports.member')}
                </th>
                <th scope="col" className="p-2 text-end">
                  {t('companyPortal.reports.offers')}
                </th>
                <th scope="col" className="p-2 text-end">
                  {t('companyPortal.reports.funnel.accepted')}
                </th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.memberId} className="border-t border-slate-200">
                  <th scope="row" className="p-2 text-start font-normal">
                    {r.name}
                  </th>
                  <td className="p-2 text-end">{r.offers}</td>
                  <td className="p-2 text-end">{r.accepted}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </QueryState>
    </ReportCard>
  );
}

export default function ReportsPage() {
  const { t } = useTranslation();
  const [range, setRange] = useQueryParam<ReportRange>('range', 'month', REPORT_RANGES);
  const [from, setFrom] = useQueryText('from');
  const [to, setTo] = useQueryText('to');
  const ownerOnly = usePermission('reports.team');
  const customReady = range !== 'custom' || (from && to && from <= to);
  const query: Partial<ReportQuery> = range === 'custom' ? { range, from, to } : { range };

  return (
    <>
      <CompanyPageHeader
        title={t('companyPortal.nav.reports')}
        note={t('companyPortal.reports.note')}
        actions={
          <Button
            variant="secondary"
            shape="form"
            className="print:hidden"
            onClick={() => window.print()}
          >
            <Printer aria-hidden="true" className="size-4" />
            {t('companyPortal.reports.print')}
          </Button>
        }
      />
      <div className="mb-5 flex flex-wrap items-end gap-3 print:hidden">
        <Tabs
          id="reports-range"
          label={t('companyPortal.reports.period')}
          value={range}
          onChange={setRange}
          items={REPORT_RANGES.map((value) => ({
            value,
            label: t(`companyPortal.reports.ranges.${value}`),
          }))}
        />
        {range === 'custom' && (
          <>
            <Input
              type="date"
              label={t('companyPortal.reports.from')}
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
            <Input
              type="date"
              label={t('companyPortal.reports.to')}
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </>
        )}
      </div>
      {customReady ? (
        <div className="grid gap-5 xl:grid-cols-2">
          <Funnel query={query} />
          <Acceptance query={query} />
          <ByService query={query} />
          <Ratings query={query} />
          <div className="xl:col-span-2">
            <Shipments query={query} />
          </div>
          <div className="xl:col-span-2">
            <Volume query={query} />
          </div>
          {ownerOnly && (
            <div className="xl:col-span-2">
              <Team query={query} />
            </div>
          )}
        </div>
      ) : (
        <p className="text-small text-muted">{t('companyPortal.reports.pickDates')}</p>
      )}
    </>
  );
}
