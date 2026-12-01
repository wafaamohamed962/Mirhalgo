import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import {
  Ban,
  CheckCircle2,
  Clock,
  FileCheck2,
  FileX2,
  Inbox,
  MessageSquare,
  PackageCheck,
  Send,
  Truck,
  UserX,
  type LucideIcon,
} from 'lucide-react';
import {
  DASHBOARD_RANGES,
  KPI_OFFER_FILTER,
  type ActivityEntry,
  type CompanyDashboard,
  type CompanyInquiry,
  type CompanyKpis,
  type CompanyOffer,
  type CompanyRequest,
  type DashboardRange,
} from '@mirhalgo/shared';
import {
  Alert,
  EmptyState,
  ErrorState,
  Skeleton,
  buttonClasses,
  cardClasses,
} from '../../../components/ui';
import { useDateFormat } from '../../../lib/dateFormat';
import { useRelativeTime } from '../../../lib/relativeTime';
import { useQueryParam } from '../../../lib/useUrlState';
import { cn } from '../../../lib/utils';
import { useCompanyDashboard } from '../../../services/api/companyQueries';
import { CategoryChip, CategoryIcon } from '../categories';
import { categoryStripe } from '../categoryLook';
import { formatNumber, useOfferTotal } from '../companyFormat';
import { CompanyPageHeader, NewBadge } from '../components/common';
import { InquiryStatusBadge, OfferStatusBadge } from '../components/StatusBadges';
import { useSeen } from '../seen';

/*
 * Overview (MW_005 spec §4): 4 KPI cards for the chosen period (each opens "Our offers" with
 * the matching filter), requests awaiting our offer (max 8, "New" from the server), our latest
 * offers (5), inquiries awaiting reply and the recent activity (relative times). One request
 * (GET /company/dashboard?range=) feeds the page and the sidebar badges; it refreshes on focus,
 * every 30 s and after every action. Each block has its own loading, empty and error state.
 */

type DashboardQuery = ReturnType<typeof useCompanyDashboard>;

const KPIS: Array<{ key: keyof CompanyKpis; icon: LucideIcon }> = [
  { key: 'offersSubmitted', icon: Send },
  { key: 'offersAccepted', icon: FileCheck2 },
  { key: 'offersRejected', icon: FileX2 },
  { key: 'completedOrders', icon: PackageCheck },
];

function PeriodSelector({
  value,
  onChange,
}: {
  value: DashboardRange;
  onChange: (range: DashboardRange) => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      role="group"
      aria-label={t('companyPortal.overview.period.label')}
      className="inline-flex flex-wrap gap-1 rounded-full border border-slate-200 bg-white p-1"
    >
      {DASHBOARD_RANGES.map((range) => (
        <button
          key={range}
          type="button"
          aria-pressed={value === range}
          onClick={() => onChange(range)}
          className={cn(
            'min-h-11 rounded-full px-4 text-small font-semibold transition-colors',
            value === range ? 'bg-navy-900 text-white' : 'text-body hover:bg-slate-50',
          )}
        >
          {t(`companyPortal.overview.period.${range}`)}
        </button>
      ))}
    </div>
  );
}

function KpiCards({ query }: { query: DashboardQuery }) {
  const { t } = useTranslation();
  if (query.isError && !query.data) {
    return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  }
  return (
    <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      {KPIS.map(({ key, icon: Icon }) => {
        const label = t(`companyPortal.overview.kpis.${key}`);
        return (
          // the whole card is clickable: the link covers it (a link cannot wrap dt / dd)
          <div
            key={key}
            className={cardClasses({
              className: 'relative flex flex-col gap-2 p-4 transition-shadow hover:shadow-lg',
            })}
          >
            <dt className="flex items-center gap-2 text-small text-muted">
              <Icon aria-hidden="true" className="size-4 shrink-0 text-blue-600" />
              <Link
                to={`/company/offers?status=${KPI_OFFER_FILTER[key]}`}
                aria-label={t('companyPortal.overview.kpiLink', { label })}
                className="text-muted no-underline after:absolute after:inset-0 after:rounded-lg"
              >
                {label}
              </Link>
            </dt>
            <dd className="text-heading">
              {query.data ? (
                <span dir="ltr" className="text-h2">
                  {formatNumber(query.data.kpis[key])}
                </span>
              ) : (
                <Skeleton className="h-9 w-16" />
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/** A titled card with an optional "View all" link and its own loading / error state. */
function Block({
  title,
  viewAll,
  query,
  children,
}: {
  title: string;
  viewAll?: string;
  query: DashboardQuery;
  children: (data: CompanyDashboard) => ReactNode;
}) {
  const { t } = useTranslation();
  let body: ReactNode;
  if (query.data) body = children(query.data);
  else if (query.isError) {
    body = <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  } else {
    body = (
      <div className="flex flex-col gap-3">
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-16 rounded-sm" />
        ))}
      </div>
    );
  }
  return (
    <section
      className={cardClasses({ className: 'flex flex-col gap-4 p-5' })}
      aria-label={title}
      aria-busy={query.isPending}
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-h3">{title}</h2>
        {viewAll && (
          <Link to={viewAll} className="text-small font-semibold whitespace-nowrap">
            {t('companyPortal.overview.viewAll')}
          </Link>
        )}
      </div>
      {body}
    </section>
  );
}

const ROW = 'flex flex-wrap items-center gap-3 rounded-sm border border-slate-200 bg-white p-3';

function AwaitingOffer({
  requests,
  suspended,
}: {
  requests: CompanyRequest[];
  suspended: boolean;
}) {
  const { t } = useTranslation();
  const { formatDate } = useDateFormat();
  if (requests.length === 0) {
    return <EmptyState icon={Inbox} title={t('companyPortal.overview.awaitingOffer.empty')} />;
  }
  return (
    <ul className="flex flex-col gap-3">
      {requests.map((request) => (
        <li key={request.id} className={cn(ROW, categoryStripe(request.category))}>
          <CategoryIcon category={request.category} />
          <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                to={`/company/requests?order=${request.id}`}
                dir="ltr"
                className="font-semibold whitespace-nowrap text-heading"
              >
                {request.id}
              </Link>
              {request.isNew && <NewBadge />}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-caption text-muted">
              <CategoryChip category={request.category} />
              <span>{formatDate(request.createdAt)}</span>
            </div>
          </div>
          {suspended ? (
            <button
              type="button"
              disabled
              className={buttonClasses({
                variant: 'secondary',
                shape: 'form',
                className: 'h-11 px-4 text-small',
              })}
            >
              {t('companyPortal.submitOffer')}
            </button>
          ) : (
            <Link
              to={`/company/requests?order=${request.id}&offer=new`}
              className={buttonClasses({ shape: 'form', className: 'h-11 px-4 text-small' })}
              aria-label={t('companyPortal.submitOfferFor', { id: request.id })}
            >
              {t('companyPortal.submitOffer')}
            </Link>
          )}
        </li>
      ))}
    </ul>
  );
}

function LatestOffers({ offers }: { offers: CompanyOffer[] }) {
  const { t } = useTranslation();
  const total = useOfferTotal();
  if (offers.length === 0) {
    return <EmptyState icon={Send} title={t('companyPortal.overview.latestOffers.empty')} />;
  }
  return (
    <ul className="flex flex-col gap-3">
      {offers.map((offer) => (
        <li key={offer.id} className={cn(ROW, categoryStripe(offer.category))}>
          <CategoryIcon category={offer.category} />
          <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1">
            <Link
              to={`/company/offers?search=${offer.id}`}
              dir="ltr"
              className="font-semibold whitespace-nowrap text-heading rtl:text-end"
            >
              {offer.id}
            </Link>
            <span className="text-caption text-muted">
              {t('companyPortal.onOrder', { id: offer.orderId })} ·{' '}
              {t(`companyPortal.categories.${offer.category}`)}
            </span>
          </div>
          <span dir="auto" className="text-small font-semibold text-heading">
            {total(offer.total)}
          </span>
          <OfferStatusBadge status={offer.status} />
        </li>
      ))}
    </ul>
  );
}

function AwaitingInquiries({ inquiries }: { inquiries: CompanyInquiry[] }) {
  const { t } = useTranslation();
  const { isNew } = useSeen();
  const { formatDate } = useDateFormat();
  if (inquiries.length === 0) {
    return <EmptyState icon={MessageSquare} title={t('companyPortal.overview.inquiries.empty')} />;
  }
  return (
    <ul className="flex flex-col gap-3">
      {inquiries.map((inquiry) => (
        <li key={inquiry.id} className={cn(ROW, categoryStripe(inquiry.category))}>
          <CategoryIcon category={inquiry.category} />
          <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                to={`/company/inquiries?inquiry=${inquiry.id}`}
                dir="ltr"
                className="font-semibold whitespace-nowrap text-heading"
              >
                {inquiry.id}
              </Link>
              {isNew('inquiry', inquiry.id) && <NewBadge />}
              <InquiryStatusBadge status={inquiry.status} />
            </div>
            {/* user content: plain text, clipped (never raw HTML) */}
            <p className="line-clamp-2 text-small text-body">{inquiry.question}</p>
            <span className="text-caption text-muted">
              {t('companyPortal.onOrder', { id: inquiry.orderId })} ·{' '}
              {formatDate(inquiry.createdAt)}
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}

const ACTIVITY_ICONS: Record<ActivityEntry['type'], LucideIcon> = {
  request_matched: Inbox,
  offer_submitted: Send,
  offer_updated: FileCheck2,
  offer_accepted: CheckCircle2,
  offer_rejected: FileX2,
  offer_not_selected: UserX,
  order_cancelled: Ban,
  inquiry_received: MessageSquare,
  inquiry_replied: MessageSquare,
  order_delivered: Truck,
  order_completed: PackageCheck,
};

function Activity({ entries }: { entries: ActivityEntry[] }) {
  const { t } = useTranslation();
  const { formatDate } = useDateFormat();
  const ago = useRelativeTime();
  if (entries.length === 0) {
    return <EmptyState icon={Clock} title={t('companyPortal.overview.activity.empty')} />;
  }
  return (
    <ol className="flex flex-col gap-3">
      {entries.map((entry) => {
        const Icon = ACTIVITY_ICONS[entry.type];
        return (
          <li key={entry.id} className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-blue-50 text-blue-700"
            >
              <Icon className="size-4" />
            </span>
            <div className="flex min-w-0 flex-col">
              <span className="text-small text-body">
                {t(`companyPortal.activity.${entry.type}`, {
                  orderId: entry.orderId,
                  offerId: entry.offerId,
                  inquiryId: entry.inquiryId,
                })}
              </span>
              <time
                dateTime={entry.at}
                title={formatDate(entry.at, true)}
                className="text-caption text-muted"
              >
                {ago(entry.at)}
              </time>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export default function OverviewPage() {
  const { t } = useTranslation();
  const [range, setRange] = useQueryParam<DashboardRange>('range', 'all', DASHBOARD_RANGES);
  const dashboard = useCompanyDashboard(range);
  const suspended = dashboard.data?.offerSubmission === 'suspended';
  return (
    <>
      <CompanyPageHeader
        title={t('companyPortal.nav.overview')}
        back={false}
        actions={<PeriodSelector value={range} onChange={setRange} />}
      />
      <div className="flex flex-col gap-6">
        {suspended && <Alert tone="info">{t('companyPortal.suspended')}</Alert>}
        <KpiCards query={dashboard} />
        <div className="grid items-start gap-6 lg:grid-cols-2">
          <Block
            title={t('companyPortal.overview.awaitingOffer.title')}
            viewAll="/company/requests"
            query={dashboard}
          >
            {(data) => <AwaitingOffer requests={data.awaitingOffer} suspended={suspended} />}
          </Block>
          <Block
            title={t('companyPortal.overview.latestOffers.title')}
            viewAll="/company/offers"
            query={dashboard}
          >
            {(data) => <LatestOffers offers={data.latestOffers} />}
          </Block>
          <Block
            title={t('companyPortal.overview.inquiries.title')}
            viewAll="/company/inquiries"
            query={dashboard}
          >
            {(data) => <AwaitingInquiries inquiries={data.awaitingInquiries} />}
          </Block>
          <Block title={t('companyPortal.overview.activity.title')} query={dashboard}>
            {(data) => <Activity entries={data.activity} />}
          </Block>
        </div>
      </div>
    </>
  );
}
