import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ChevronDown, SearchX, Send } from 'lucide-react';
import {
  COMPANY_OFFER_FILTERS,
  isOrderOpen,
  type CompanyOffer,
  type CompanyOfferFilter,
  type OfferStatus,
} from '@mirhalgo/shared';
import {
  Alert,
  Button,
  ConfirmDialog,
  EmptyState,
  Modal,
  QueryState,
  Tabs,
  Textarea,
} from '../../../components/ui';
import { OfferTermsView } from '../offers/OfferTermsView';
import { tabPanelProps } from '../../../components/ui/tabPanel';
import { useDateFormat } from '../../../lib/dateFormat';
import { normalizeSearch } from '../../../lib/search';
import { useQueryParam, useQuerySearch } from '../../../lib/useUrlState';
import { cn } from '../../../lib/utils';
import { companyApi } from '../../../services/api/company';
import {
  companyKeys,
  useCompanyAccount,
  useCompanyOffers,
} from '../../../services/api/companyQueries';
import { useApiMutation } from '../../../services/api/queries';
import { CategoryChip, CategoryIcon } from '../categories';
import { formatNumber, useOfferTotal } from '../companyFormat';
import { CompanyPageHeader, NewBadge } from '../components/common';
import { OrderDetailsModal } from '../components/OrderDetailsModal';
import { SearchBox } from '../components/SearchBox';
import { CompanyOrderStatusBadge, OfferStatusBadge } from '../components/StatusBadges';
import { OfferModal } from '../offers/OfferModal';
import { useOfferRows } from '../offers/useOfferRows';
import { useSeen } from '../seen';
import { useUrlModals } from '../urlModal';

/*
 * Our submitted offers (MW_004 spec B6, MW_005 spec §5): stats, the status filters and a search
 * (both in the URL), offers grouped by order (groups sorted by their latest offer). A card
 * opens to show its template fields (and loses "New"); Edit while the offer awaits the client
 * and the order is open; Mark as delivered on an accepted offer whose order is in progress.
 * Modals in the URL: ?edit=, ?order=. The competitor comparison stays on the mocked
 * Competitor offers page (plan §5 Q4).
 */

type Filter = CompanyOfferFilter;

/** "completed" = our accepted offer on an order the client completed (spec §5). */
const matches = (offer: CompanyOffer, filter: Filter) =>
  filter === 'all' ||
  (filter === 'completed'
    ? offer.status === 'accepted' && offer.orderStatus === 'completed'
    : offer.status === filter);

const canEdit = (offer: CompanyOffer) =>
  offer.status === 'submitted' && isOrderOpen(offer.orderStatus);
const canMarkDelivered = (offer: CompanyOffer) =>
  offer.status === 'accepted' && offer.orderStatus === 'in_progress';

const STATUS_STRIPE: Record<OfferStatus, string> = {
  submitted: 'border-s-blue-600',
  accepted: 'border-s-success',
  rejected: 'border-s-error',
  not_selected: 'border-s-slate-200',
  order_cancelled: 'border-s-slate-200',
  withdrawn: 'border-s-slate-200',
  expired: 'border-s-warning',
};

type Group = { orderId: string; offers: CompanyOffer[]; latest: string };

function groupByOrder(offers: CompanyOffer[]): Group[] {
  const groups = new Map<string, CompanyOffer[]>();
  for (const offer of offers)
    groups.set(offer.orderId, [...(groups.get(offer.orderId) ?? []), offer]);
  return [...groups]
    .map(([orderId, list]) => {
      const sorted = [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return { orderId, offers: sorted, latest: sorted[0]!.createdAt };
    })
    .sort((a, b) => b.latest.localeCompare(a.latest));
}

function OfferCard({
  offer,
  onEdit,
  onDelivered,
  onWithdraw,
  onDuplicate,
}: {
  offer: CompanyOffer;
  onEdit: () => void;
  onDelivered: () => void;
  onWithdraw: () => void;
  onDuplicate: () => void;
}) {
  const { t } = useTranslation();
  const { formatDate } = useDateFormat();
  const total = useOfferTotal();
  const rows = useOfferRows();
  const { isNew, markSeen } = useSeen();
  const [open, setOpen] = useState(false);
  const panelId = `offer-${offer.id}-details`;
  const toggle = () => {
    setOpen((value) => !value);
    markSeen('offer', offer.id, offer.status); // opening a card removes "New" (spec B6)
  };
  const details = rows(offer);

  return (
    <li
      className={cn(
        'flex flex-col gap-3 rounded-lg border border-s-4 border-slate-200 bg-white p-4',
        STATUS_STRIPE[offer.status],
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span dir="ltr" className="font-semibold whitespace-nowrap text-heading">
          {offer.id}
        </span>
        {isNew('offer', offer.id, offer.status) && <NewBadge />}
        <OfferStatusBadge status={offer.status} />
        <span className="ms-auto text-caption text-muted">{formatDate(offer.createdAt)}</span>
      </div>
      {offer.status === 'accepted' && (
        <div className="flex flex-wrap items-center gap-2 text-small">
          <span className="text-muted">{t('companyPortal.offers.orderStatus')}:</span>
          <CompanyOrderStatusBadge status={offer.orderStatus} />
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 text-small">
        <span className="text-muted">{t(`companyPortal.templates.${offer.template}`)}</span>
        <span dir="auto" className="font-semibold text-heading">
          {total(offer.total)}
        </span>
      </div>
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-caption text-muted">
        {offer.validUntil && (
          <span>
            {t('companyPortal.offers.validUntil', { date: formatDate(offer.validUntil) })}
          </span>
        )}
        {offer.submittedBy && (
          <span>{t('companyPortal.offers.by', { name: offer.submittedBy })}</span>
        )}
      </p>
      {offer.status === 'withdrawn' && (
        <p className="rounded-sm bg-slate-50 p-3 text-small text-body">
          <span className="font-semibold">{t('companyPortal.offers.withdrawnNote')}</span>
          {offer.withdrawalReason && `: ${offer.withdrawalReason}`}
        </p>
      )}
      {offer.status === 'rejected' && offer.rejectionReason && (
        <p className="rounded-sm bg-red-50 p-3 text-small text-red-700">
          <span className="font-semibold">{t('companyPortal.offers.rejectionReason')}: </span>
          {offer.rejectionReason}
        </p>
      )}
      {open && (
        <div id={panelId}>
          {details.length ? (
            <dl className="grid gap-x-6 gap-y-2 rounded-sm bg-slate-50 p-3 sm:grid-cols-2">
              {details.map((row) => (
                <div key={row.label} className="flex min-w-0 flex-col">
                  <dt className="text-caption text-muted">{row.label}</dt>
                  <dd dir="auto" className="text-small break-words text-heading">
                    {row.value}
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="text-small text-muted">{t('companyPortal.offers.noDetails')}</p>
          )}
          <OfferTermsView terms={offer.terms} />
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="ghost"
          shape="form"
          className="h-11"
          onClick={toggle}
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
        >
          <ChevronDown
            aria-hidden="true"
            className={cn('size-4 transition-transform', open && 'rotate-180')}
          />
          {open ? t('companyPortal.offers.hideDetails') : t('companyPortal.offers.showDetails')}
        </Button>
        {canEdit(offer) && (
          <Button
            variant="secondary"
            shape="form"
            className="h-11 px-4 text-small"
            onClick={onEdit}
          >
            {t('companyPortal.offers.edit')}
          </Button>
        )}
        {offer.status === 'submitted' && (
          <Button
            variant="ghost"
            shape="form"
            className="h-11 px-4 text-small"
            onClick={onWithdraw}
          >
            {t('companyPortal.offers.withdraw')}
          </Button>
        )}
        {offer.orderOpen && (
          <Button
            variant="ghost"
            shape="form"
            className="h-11 px-4 text-small"
            onClick={onDuplicate}
          >
            {t('companyPortal.offers.duplicate')}
          </Button>
        )}
        {canMarkDelivered(offer) && (
          <Button
            shape="form"
            className="h-11 px-4 text-small"
            onClick={onDelivered}
            aria-label={t('companyPortal.offers.markDeliveredFor', { id: offer.orderId })}
          >
            {t('companyPortal.offers.markDelivered')}
          </Button>
        )}
      </div>
    </li>
  );
}

const STATS: Filter[] = ['all', 'submitted', 'accepted', 'rejected'];

function Stats({ offers }: { offers: CompanyOffer[] }) {
  const { t } = useTranslation();
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {STATS.map((key) => (
        <div key={key} className="rounded-lg border border-slate-200 bg-white p-3">
          <dt className="text-caption text-muted">{t(`companyPortal.offers.stats.${key}`)}</dt>
          <dd dir="ltr" className="text-h3 text-heading rtl:text-end">
            {formatNumber(offers.filter((o) => matches(o, key)).length)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export default function OffersPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const offers = useCompanyOffers();
  const suspended = useCompanyAccount().data?.offerSubmission === 'suspended';
  const [filter, setFilter] = useQueryParam<Filter>('status', 'all', COMPANY_OFFER_FILTERS);
  const { input, setInput, search } = useQuerySearch('search');
  const { params, open, close } = useUrlModals();
  const editId = params.get('edit');
  const duplicateId = params.get('duplicate');
  const detailsId = params.get('order');
  const [delivering, setDelivering] = useState<CompanyOffer | null>(null);
  const [withdrawing, setWithdrawing] = useState<CompanyOffer | null>(null);
  const [reason, setReason] = useState('');
  const withdraw = useApiMutation(
    ({ id, why }: { id: string; why: string }) => companyApi.withdrawOffer(id, why),
    {
      success: 'companyPortal.offers.withdrawn',
      onSuccess: () => {
        setWithdrawing(null);
        setReason('');
        void queryClient.invalidateQueries({ queryKey: companyKeys.all });
      },
    },
  );
  const duplicating = offers.data?.find((offer) => offer.id === duplicateId && offer.orderOpen);
  const markDelivered = useApiMutation(companyApi.markDelivered, {
    success: 'companyPortal.offers.delivered',
    onSuccess: () => {
      setDelivering(null);
      void queryClient.invalidateQueries({ queryKey: companyKeys.all });
    },
  });

  const query = normalizeSearch(search);
  // only an offer awaiting the client on an open order can be edited; an old link says why
  const editing = offers.data?.find((offer) => offer.id === editId && canEdit(offer));
  const editBlocked = Boolean(editId && offers.data && !editing);

  return (
    <>
      <CompanyPageHeader
        title={t('companyPortal.nav.offers')}
        note={t('companyPortal.offers.note')}
      />
      {editBlocked && (
        <div className="mb-5">
          <Alert tone="info">{t('errors.OFFER_NOT_EDITABLE')}</Alert>
        </div>
      )}
      <QueryState
        query={offers}
        isEmpty={(data) => data.length === 0}
        empty={<EmptyState icon={Send} title={t('companyPortal.offers.empty')} />}
      >
        {(data) => {
          const shown = data.filter(
            (offer) =>
              matches(offer, filter) &&
              (!query ||
                normalizeSearch(offer.id).includes(query) ||
                normalizeSearch(offer.orderId).includes(query)),
          );
          const groups = groupByOrder(shown);
          return (
            <div className="flex flex-col gap-5">
              <Stats offers={data} />
              <SearchBox
                id="offers-search"
                label={t('companyPortal.offers.search')}
                placeholder={t('companyPortal.offers.searchPlaceholder')}
                value={input}
                onChange={setInput}
              />
              <Tabs
                id="offers"
                label={t('companyPortal.offers.filterLabel')}
                value={filter}
                onChange={(value) => setFilter(value as Filter)}
                items={COMPANY_OFFER_FILTERS.map((value) => ({
                  value,
                  label: t(`companyPortal.offers.stats.${value}`),
                  count: data.filter((o) => matches(o, value)).length,
                }))}
              />
              <div {...tabPanelProps('offers', filter)} className="flex flex-col gap-5">
                {groups.length === 0 ? (
                  <EmptyState icon={SearchX} title={t('companyPortal.offers.noResults')} />
                ) : (
                  groups.map((group) => {
                    const first = group.offers[0]!;
                    return (
                      <section
                        key={group.orderId}
                        aria-label={t('companyPortal.offers.groupLabel', { id: group.orderId })}
                        className="flex flex-col gap-3"
                      >
                        <header className="flex flex-wrap items-center gap-3">
                          <CategoryIcon category={first.category} />
                          <h2 dir="ltr" className="text-h3 whitespace-nowrap">
                            {group.orderId}
                          </h2>
                          <CategoryChip category={first.category} />
                          <span className="text-small text-muted">
                            {t('companyPortal.offers.ourCount', { count: group.offers.length })}
                          </span>
                          <Button
                            variant="ghost"
                            shape="form"
                            className="ms-auto h-11"
                            onClick={() => open({ order: group.orderId })}
                          >
                            {t('companyPortal.offers.orderDetails')}
                          </Button>
                        </header>
                        <ul className="flex flex-col gap-3">
                          {group.offers.map((offer) => (
                            <OfferCard
                              key={offer.id}
                              offer={offer}
                              onEdit={() => open({ edit: offer.id })}
                              onDelivered={() => setDelivering(offer)}
                              onWithdraw={() => setWithdrawing(offer)}
                              onDuplicate={() => open({ duplicate: offer.id })}
                            />
                          ))}
                        </ul>
                      </section>
                    );
                  })
                )}
              </div>
            </div>
          );
        }}
      </QueryState>

      {editing && (
        <OfferModal
          orderId={editing.orderId}
          template={editing.template}
          offer={editing}
          suspended={suspended}
          onClose={() => close(['edit'])}
        />
      )}
      {duplicating && (
        <OfferModal
          orderId={duplicating.orderId}
          template={duplicating.template}
          offer={duplicating}
          duplicate
          suspended={suspended}
          onClose={() => close(['duplicate'])}
        />
      )}
      {withdrawing && (
        <Modal
          title={t('companyPortal.offers.withdrawTitle', { id: withdrawing.id })}
          description={t('companyPortal.offers.withdrawText')}
          onClose={() => setWithdrawing(null)}
          footer={
            <>
              <Button variant="secondary" shape="form" onClick={() => setWithdrawing(null)}>
                {t('ui.cancel')}
              </Button>
              <Button
                variant="danger"
                shape="form"
                loading={withdraw.isPending}
                onClick={() => withdraw.mutate({ id: withdrawing.id, why: reason.trim() })}
              >
                {t('companyPortal.offers.withdraw')}
              </Button>
            </>
          }
        >
          <Textarea
            label={t('companyPortal.offers.withdrawReason')}
            maxLength={300}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Modal>
      )}
      {delivering && (
        <ConfirmDialog
          title={t('companyPortal.offers.deliveredConfirm.title', { id: delivering.orderId })}
          description={t('companyPortal.offers.deliveredConfirm.text')}
          confirmLabel={t('companyPortal.offers.deliveredConfirm.confirm')}
          cancelLabel={t('ui.cancel')}
          onConfirm={() => {
            if (!markDelivered.isPending) markDelivered.mutate(delivering.id);
          }}
          onCancel={() => setDelivering(null)}
        />
      )}
      {detailsId && (
        <OrderDetailsModal
          orderId={detailsId}
          onClose={() => close(['order'])}
          onSubmitOffer={
            suspended
              ? undefined
              : () => void navigate(`/company/requests?order=${detailsId}&offer=new`)
          }
        />
      )}
    </>
  );
}
