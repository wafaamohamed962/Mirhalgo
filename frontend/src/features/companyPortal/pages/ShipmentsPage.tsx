import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, PackageSearch } from 'lucide-react';
import { SHIPMENT_TABS, type ShipmentSummary, type ShipmentTab } from '@mirhalgo/shared';
import { EmptyState, Input, QueryState, Tabs } from '../../../components/ui';
import { useDateFormat } from '../../../lib/dateFormat';
import { useRelativeTime } from '../../../lib/relativeTime';
import { useQueryParam, useQuerySearch, useQueryText } from '../../../lib/useUrlState';
import { cn } from '../../../lib/utils';
import { useShipments } from '../../../services/api/companyQueries';
import { CategoryChip, CategoryIcon } from '../categories';
import { categoryStripe } from '../categoryLook';
import { useOfferTotal } from '../companyFormat';
import { CompanyPageHeader } from '../components/common';
import { SearchBox } from '../components/SearchBox';
import { useMilestoneLabel } from '../shipments/milestones';

/*
 * Shipments (MW_006 §4.1): accepted orders whose winning offer is ours. Tabs Active ·
 * Delivered (awaiting the client's confirmation) · Completed; search by order or client;
 * filter by the accepted date. A shipment without an update for 3 days is flagged.
 */

function Route({ shipment }: { shipment: ShipmentSummary }) {
  const { i18n } = useTranslation();
  const name = (n: ShipmentSummary['route']['from']) =>
    n ? (i18n.language === 'ar' ? n.ar : n.en) : '—';
  return (
    <span className="text-small">
      {name(shipment.route.from)} <span aria-hidden="true">←</span>
      <span className="sr-only">→</span> {name(shipment.route.to)}
    </span>
  );
}

function ShipmentCard({ shipment }: { shipment: ShipmentSummary }) {
  const { t } = useTranslation();
  const { formatDate } = useDateFormat();
  const ago = useRelativeTime();
  const total = useOfferTotal();
  const milestone = useMilestoneLabel();
  return (
    <li
      className={cn(
        'flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4 md:flex-row md:items-center md:justify-between',
        categoryStripe(shipment.category),
      )}
    >
      <div className="flex min-w-0 basis-40 flex-col gap-1.5">
        <span className="flex items-center gap-3">
          <CategoryIcon category={shipment.category} />
          <Link
            to={`/company/shipments/${shipment.orderId}`}
            dir="ltr"
            className="font-semibold whitespace-nowrap text-heading underline-offset-4 hover:underline"
          >
            {shipment.orderId}
          </Link>
          {shipment.needsUpdate && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-caption font-semibold text-amber-800">
              <AlertTriangle aria-hidden="true" className="size-3.5" />
              {t('companyPortal.shipments.needsUpdate')}
            </span>
          )}
        </span>
        <span className="text-small text-body">{shipment.clientName}</span>
        <Route shipment={shipment} />
      </div>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-small sm:grid-cols-4">
        <div>
          <dt className="text-caption text-muted">
            {t('companyPortal.shipments.columns.service')}
          </dt>
          <dd>
            <CategoryChip category={shipment.category} />
          </dd>
        </div>
        <div>
          <dt className="text-caption text-muted">{t('companyPortal.shipments.columns.total')}</dt>
          <dd className="font-semibold">{total(shipment.agreedTotal)}</dd>
        </div>
        <div>
          <dt className="text-caption text-muted">
            {t('companyPortal.shipments.columns.accepted')}
          </dt>
          <dd>{formatDate(shipment.acceptedAt)}</dd>
        </div>
        <div>
          <dt className="text-caption text-muted">
            {t('companyPortal.shipments.columns.milestone')}
          </dt>
          <dd>
            {shipment.currentMilestone
              ? milestone(shipment.category, shipment.currentMilestone)
              : t('companyPortal.shipments.noUpdates')}
            {shipment.lastUpdateAt && (
              <span className="block text-caption text-muted">{ago(shipment.lastUpdateAt)}</span>
            )}
          </dd>
        </div>
      </dl>
    </li>
  );
}

export default function ShipmentsPage() {
  const { t } = useTranslation();
  const [tab, setTab] = useQueryParam<ShipmentTab>('tab', 'active', SHIPMENT_TABS);
  const { input, setInput, search } = useQuerySearch('search');
  const [from, setFrom] = useQueryText('from');
  const [to, setTo] = useQueryText('to');
  const shipments = useShipments({
    tab,
    q: search || undefined,
    from: from || undefined,
    to: to || undefined,
  });

  return (
    <>
      <CompanyPageHeader
        title={t('companyPortal.nav.shipments')}
        note={t('companyPortal.shipments.intro')}
      />
      <div className="flex flex-col gap-5">
        <Tabs
          id="shipments-tabs"
          label={t('companyPortal.shipments.tabsLabel')}
          value={tab}
          onChange={setTab}
          items={SHIPMENT_TABS.map((value) => ({
            value,
            label: t(`companyPortal.shipments.tabs.${value}`),
            count: shipments.data?.counts[value],
          }))}
        />
        <div className="grid gap-3 sm:grid-cols-3">
          <SearchBox
            id="shipments-search"
            label={t('companyPortal.shipments.search')}
            placeholder={t('companyPortal.shipments.searchPlaceholder')}
            value={input}
            onChange={setInput}
          />
          <Input
            type="date"
            label={t('companyPortal.shipments.from')}
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
          <Input
            type="date"
            label={t('companyPortal.shipments.to')}
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </div>
        <QueryState
          query={shipments}
          isEmpty={(data) => data.items.length === 0}
          empty={
            <EmptyState icon={PackageSearch} title={t(`companyPortal.shipments.empty.${tab}`)} />
          }
        >
          {(data) => (
            <ul className="flex flex-col gap-3">
              {data.items.map((shipment) => (
                <ShipmentCard key={shipment.orderId} shipment={shipment} />
              ))}
            </ul>
          )}
        </QueryState>
      </div>
    </>
  );
}
