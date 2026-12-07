import { useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { EyeOff, Inbox, RotateCcw, SearchX } from 'lucide-react';
import {
  REQUESTS_PAGE_SIZE,
  REQUEST_MODES,
  REQUEST_SERVICES,
  REQUEST_SORTS,
  isOrderOpen,
  type CompanyRequest,
} from '@mirhalgo/shared';
import {
  Alert,
  Button,
  Checkbox,
  EmptyState,
  Input,
  QueryState,
  Select,
  Tabs,
} from '../../../components/ui';
import { useDateFormat } from '../../../lib/dateFormat';
import { useQuerySearch } from '../../../lib/useUrlState';
import { cn } from '../../../lib/utils';
import type { RequestsQuery } from '../../../services/api/company';
import { useCompanyAccount, useCompanyRequests } from '../../../services/api/companyQueries';
import { CategoryChip, CategoryIcon } from '../categories';
import { categoryStripe } from '../categoryLook';
import { formatNumber } from '../companyFormat';
import { CompanyPageHeader, NewBadge } from '../components/common';
import { OrderDetailsModal } from '../components/OrderDetailsModal';
import { SearchBox } from '../components/SearchBox';
import { CompanyOrderStatusBadge } from '../components/StatusBadges';
import { OfferModalRoute } from '../offers/OfferModalRoute';
import { useUrlModals } from '../urlModal';
import { useHideRequest } from '../useHideRequest';

/*
 * Available requests (MW_004 spec B4, MW_005 §5): open orders matched to this company, newest
 * first, searchable by order id (service and mode are filters, MW_006 §2.1). "New" until the
 * company opens one (server side).
 * Details and the offer form are modals whose state is in the URL (?order=, ?offer=new).
 */

type Actions = {
  suspended: boolean;
  openDetails: (id: string) => void;
  openOffer: (id: string) => void;
  /** MW_006 §2.1: "Not interested" / restore. */
  setHidden: (id: string, hidden: boolean) => void;
};

function OffersCount({ request }: { request: CompanyRequest }) {
  const { t } = useTranslation();
  return (
    <span className="flex flex-col items-start gap-0.5">
      <span className="px-2 font-semibold">{formatNumber(request.offersCount)}</span>
      {request.ourOffersCount > 0 && (
        <span className="px-2 text-caption text-muted">
          {t('companyPortal.requests.youHave', { count: request.ourOffersCount })}
        </span>
      )}
    </span>
  );
}

function RowActions({
  request,
  suspended,
  openDetails,
  openOffer,
  setHidden,
}: { request: CompanyRequest } & Actions) {
  const { t } = useTranslation();
  const label =
    request.ourOffersCount > 0
      ? t('companyPortal.requests.submitAdditional')
      : t('companyPortal.submitOffer');
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        variant="secondary"
        shape="form"
        className="h-11 px-4 text-small"
        onClick={() => openDetails(request.id)}
        aria-label={t('companyPortal.requests.detailsFor', { id: request.id })}
      >
        {t('companyPortal.requests.details')}
      </Button>
      {isOrderOpen(request.status) && (
        <Button
          shape="form"
          className="h-11 px-4 text-small"
          disabled={suspended}
          onClick={() => openOffer(request.id)}
          aria-label={`${label} — ${request.id}`}
        >
          {label}
        </Button>
      )}
      <Button
        variant="ghost"
        shape="form"
        className="h-11 px-3 text-small"
        onClick={() => setHidden(request.id, !request.hidden)}
        aria-label={`${t(request.hidden ? 'companyPortal.requests.restore' : 'companyPortal.requests.notInterested')} — ${request.id}`}
      >
        {request.hidden ? (
          <RotateCcw aria-hidden="true" className="size-4" />
        ) : (
          <EyeOff aria-hidden="true" className="size-4" />
        )}
        {t(
          request.hidden
            ? 'companyPortal.requests.restore'
            : 'companyPortal.requests.notInterested',
        )}
      </Button>
    </div>
  );
}

function OrderId({ request }: { request: CompanyRequest }) {
  return (
    <span className="flex items-center gap-3">
      <CategoryIcon category={request.category} />
      <span dir="ltr" className="font-semibold whitespace-nowrap text-heading">
        {request.id}
      </span>
      {request.isNew && <NewBadge />}
    </span>
  );
}

function RequestsTable({ requests, ...actions }: { requests: CompanyRequest[] } & Actions) {
  const { t } = useTranslation();
  const { formatDate } = useDateFormat();
  const columns = ['order', 'date', 'service', 'offers', 'status', 'actions'] as const;
  return (
    <>
      {/* tablet / desktop: the spec's table */}
      <div className="relative hidden overflow-x-auto rounded-lg border border-slate-200 bg-white md:block">
        <table className="w-full min-w-3xl text-small">
          <thead className="bg-slate-50 text-muted">
            <tr>
              {columns.map((column) => (
                <th key={column} scope="col" className="p-3 text-start font-semibold">
                  {t(`companyPortal.requests.columns.${column}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {requests.map((request) => (
              <tr
                key={request.id}
                className={cn('border-t border-slate-200', categoryStripe(request.category))}
              >
                <th scope="row" className="p-3 text-start font-normal">
                  <OrderId request={request} />
                </th>
                <td className="p-3 whitespace-nowrap">{formatDate(request.createdAt)}</td>
                <td className="p-3">
                  <CategoryChip category={request.category} />
                </td>
                <td className="p-3">
                  <OffersCount request={request} />
                </td>
                <td className="p-3">
                  <CompanyOrderStatusBadge status={request.status} />
                </td>
                <td className="p-3">
                  <RowActions request={request} {...actions} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* phones: one card per request, the same content */}
      <ul className="flex flex-col gap-3 md:hidden">
        {requests.map((request) => (
          <li
            key={request.id}
            className={cn(
              'flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4',
              categoryStripe(request.category),
            )}
          >
            <OrderId request={request} />
            <div className="flex flex-wrap items-center gap-2 text-caption text-muted">
              <CategoryChip category={request.category} />
              <CompanyOrderStatusBadge status={request.status} />
              <span>{formatDate(request.createdAt)}</span>
            </div>
            <div className="flex items-center gap-2 text-small">
              <span className="text-muted">{t('companyPortal.requests.columns.offers')}:</span>
              <OffersCount request={request} />
            </div>
            <RowActions request={request} {...actions} />
          </li>
        ))}
      </ul>
    </>
  );
}

/** The filters live in the URL, so Back restores the list (MW_003 rule). */
function useRequestFilters() {
  const [params, setParams] = useSearchParams();
  const value = (key: string) => params.get(key) ?? '';
  const set = (key: string, next: string) =>
    setParams(
      (current) => {
        const out = new URLSearchParams(current);
        if (next) out.set(key, next);
        else out.delete(key);
        if (key !== 'page') out.delete('page');
        return out;
      },
      { replace: true },
    );
  return { value, set };
}

export default function RequestsPage() {
  const { t } = useTranslation();
  const suspended = useCompanyAccount().data?.offerSubmission === 'suspended';
  const { input, setInput, search } = useQuerySearch('search');
  const filters = useRequestFilters();
  const page = Math.max(1, Number(filters.value('page')) || 1);
  const hiddenView = filters.value('view') === 'hidden';
  const query: RequestsQuery = {
    q: search || undefined,
    service: filters.value('service') || undefined,
    mode: filters.value('mode') || undefined,
    from: filters.value('from') || undefined,
    to: filters.value('to') || undefined,
    unviewed: filters.value('unviewed') === '1',
    hidden: hiddenView,
    sort: filters.value('sort') === 'oldest' ? 'oldest' : 'newest',
    page,
  };
  const requests = useCompanyRequests(query);
  const hide = useHideRequest();
  const { params, open, close } = useUrlModals();
  const orderId = params.get('order');
  const offerFor = params.get('offer') === 'new' ? orderId : null;

  const actions: Actions = {
    suspended,
    openDetails: (id) => open({ order: id }),
    openOffer: (id) => open({ order: id, offer: 'new' }),
    setHidden: (id, hidden) => hide.mutate({ id, hidden }),
  };
  const option = (group: string) => (value: string) => ({
    value,
    label: t(`companyPortal.requests.filters.${group}.${value}`),
  });
  const totalPages = Math.max(1, Math.ceil((requests.data?.total ?? 0) / REQUESTS_PAGE_SIZE));

  return (
    <>
      <CompanyPageHeader
        title={t('companyPortal.nav.requests')}
        note={t('companyPortal.requests.note')}
      />
      <div className="flex flex-col gap-5">
        {suspended && <Alert tone="info">{t('companyPortal.suspended')}</Alert>}
        <Tabs
          id="requests-view"
          label={t('companyPortal.requests.views')}
          value={hiddenView ? 'hidden' : 'available'}
          onChange={(view) => filters.set('view', view === 'hidden' ? 'hidden' : '')}
          items={[
            { value: 'available', label: t('companyPortal.requests.available') },
            {
              value: 'hidden',
              label: t('companyPortal.requests.hiddenTab'),
              count: requests.data?.hiddenCount,
            },
          ]}
        />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <SearchBox
            id="requests-search"
            label={t('companyPortal.requests.search')}
            placeholder={t('companyPortal.requests.searchPlaceholder')}
            value={input}
            onChange={setInput}
          />
          <Select
            label={t('companyPortal.requests.filters.service.label')}
            placeholder={t('companyPortal.requests.filters.any')}
            options={REQUEST_SERVICES.map(option('service'))}
            value={filters.value('service')}
            onChange={(e) => filters.set('service', e.target.value)}
          />
          <Select
            label={t('companyPortal.requests.filters.mode.label')}
            placeholder={t('companyPortal.requests.filters.any')}
            options={REQUEST_MODES.map(option('mode'))}
            value={filters.value('mode')}
            onChange={(e) => filters.set('mode', e.target.value)}
          />
          <Select
            label={t('companyPortal.requests.filters.sort.label')}
            options={REQUEST_SORTS.map(option('sort'))}
            value={query.sort}
            onChange={(e) => filters.set('sort', e.target.value === 'newest' ? '' : e.target.value)}
          />
          <Input
            type="date"
            label={t('companyPortal.requests.filters.from')}
            value={filters.value('from')}
            onChange={(e) => filters.set('from', e.target.value)}
          />
          <Input
            type="date"
            label={t('companyPortal.requests.filters.to')}
            value={filters.value('to')}
            onChange={(e) => filters.set('to', e.target.value)}
          />
          <div className="flex items-end pb-2">
            <Checkbox
              label={t('companyPortal.requests.filters.unviewed')}
              checked={query.unviewed}
              onChange={(e) => filters.set('unviewed', e.target.checked ? '1' : '')}
            />
          </div>
        </div>
        <QueryState
          query={requests}
          isEmpty={(data) => data.total === 0 && !search && !query.service && !query.mode}
          empty={
            <EmptyState
              icon={hiddenView ? EyeOff : Inbox}
              title={t(
                hiddenView ? 'companyPortal.requests.hiddenEmpty' : 'companyPortal.requests.empty',
              )}
            />
          }
        >
          {(data) =>
            data.items.length ? (
              <>
                <RequestsTable requests={data.items} {...actions} />
                <nav
                  aria-label={t('companyPortal.requests.pagination')}
                  className="flex items-center justify-between gap-3 text-small text-muted"
                >
                  <span>
                    {t('companyPortal.requests.pageOf', {
                      page,
                      pages: totalPages,
                      total: data.total,
                    })}
                  </span>
                  <span className="flex gap-2">
                    <Button
                      variant="secondary"
                      shape="form"
                      disabled={page <= 1}
                      onClick={() => filters.set('page', String(page - 1))}
                    >
                      {t('companyPortal.requests.previous')}
                    </Button>
                    <Button
                      variant="secondary"
                      shape="form"
                      disabled={page >= totalPages}
                      onClick={() => filters.set('page', String(page + 1))}
                    >
                      {t('companyPortal.requests.next')}
                    </Button>
                  </span>
                </nav>
              </>
            ) : (
              <EmptyState icon={SearchX} title={t('companyPortal.requests.noResults')} />
            )
          }
        </QueryState>
      </div>

      {orderId && !offerFor && (
        <OrderDetailsModal
          orderId={orderId}
          onClose={() => close(['order'])}
          onSubmitOffer={suspended ? undefined : () => open({ offer: 'new' })}
        />
      )}
      {offerFor && <OfferModalRoute orderId={offerFor} onClose={() => close(['order', 'offer'])} />}
    </>
  );
}
