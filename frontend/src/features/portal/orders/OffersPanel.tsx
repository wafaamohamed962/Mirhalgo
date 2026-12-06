import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Clock, Columns3, LayoutList, MessageSquare, Paperclip } from 'lucide-react';
import {
  cairoToday,
  isOrderOpen,
  type ClientOffer,
  type ClientOrderDetails,
  type OfferStatus,
  type WinnerCompany,
} from '@mirhalgo/shared';
import '../../../i18n/company'; // the offer template field labels (shared with the company portal)
import { Alert, Button, ConfirmDialog, EmptyState } from '../../../components/ui';
import { useDateFormat } from '../../../lib/dateFormat';
import { cn } from '../../../lib/utils';
import { openFile, ordersApi } from '../../../services/api/orders';
import { keys, useApiMutation } from '../../../services/api/queries';
import { useOfferTotal } from '../../companyPortal/companyFormat';
import { useOfferRows } from '../../companyPortal/offers/useOfferRows';
import { OfferTermsView } from '../../companyPortal/offers/OfferTermsView';
import { usePartnerName } from '../components/companyIdentity';
import { StatusPill, type StatusTone } from '../components/StatusBadge';
import { QuestionModal, RejectModal } from './OrderModals';

/*
 * Offers tab (MW_005 spec §6.2): anonymous cards ("MirhalGo Partner #NNN", numbered per order)
 * with the total and every template field, the submission date + "Updated", accept (final) /
 * reject (optional reason) / ask a question, and the questions + replies under each offer.
 * Compare shows the offers side by side. After acceptance: the in-progress banner and the
 * winning company's name and contact; the other offers read "Not selected".
 */

type Dialog = { kind: 'accept' | 'reject' | 'ask'; offer: ClientOffer } | null;

const TONES: Record<OfferStatus, StatusTone> = {
  submitted: 'warning',
  accepted: 'success',
  rejected: 'error',
  not_selected: 'muted',
  order_cancelled: 'muted',
  withdrawn: 'muted',
  expired: 'muted',
};

const canAsk = (order: ClientOrderDetails, offer: ClientOffer) =>
  (offer.status === 'submitted' || offer.status === 'accepted') &&
  order.status !== 'completed' &&
  order.status !== 'cancelled';

function Winner({ company }: { company: WinnerCompany }) {
  const { t } = useTranslation();
  const rows: Array<[string, string | null]> = [
    [t('portal.offers.winner.name'), company.name],
    [t('portal.offers.winner.phone'), company.phone],
    [t('portal.offers.winner.whatsapp'), company.whatsapp],
    [t('portal.offers.winner.email'), company.email],
  ];
  return (
    <section className="rounded-lg border border-success bg-white p-5">
      <h3 className="mb-3 font-semibold text-heading">{t('portal.offers.winner.title')}</h3>
      <dl className="grid gap-3 sm:grid-cols-2">
        {rows
          .filter((row): row is [string, string] => Boolean(row[1]))
          .map(([label, value]) => (
            <div key={label} className="flex flex-col">
              <dt className="text-caption text-muted">{label}</dt>
              <dd dir="ltr" className="text-small font-semibold text-heading rtl:text-end">
                {value}
              </dd>
            </div>
          ))}
      </dl>
    </section>
  );
}

function Questions({ offer, reference }: { offer: ClientOffer; reference: string }) {
  const { t } = useTranslation();
  const { formatDate } = useDateFormat();
  if (offer.inquiries.length === 0) return null;
  return (
    <section aria-label={t('portal.offers.questions')} className="flex flex-col gap-2">
      <h4 className="flex items-center gap-2 text-small font-semibold text-heading">
        <MessageSquare aria-hidden="true" className="size-4 text-blue-600" />
        {t('portal.offers.questions')}
      </h4>
      <ul className="flex flex-col gap-2">
        {offer.inquiries.map((inquiry) => (
          <li
            key={inquiry.id}
            className="flex flex-col gap-2 rounded-sm bg-slate-50 p-3 text-small"
          >
            {/* user content: plain text, never HTML */}
            <p dir="auto" className="whitespace-pre-line text-heading">
              {inquiry.question}
            </p>
            <span className="text-caption text-muted">{formatDate(inquiry.askedAt, true)}</span>
            {inquiry.reply ? (
              <div className="border-s-2 border-blue-600 ps-3">
                <p className="text-caption font-semibold text-muted">{t('portal.offers.reply')}</p>
                <p dir="auto" className="whitespace-pre-line text-body">
                  {inquiry.reply.text}
                </p>
                {inquiry.reply.attachment && (
                  <button
                    type="button"
                    onClick={() => void openFile(reference, inquiry.reply!.attachment!.id)}
                    className="inline-flex items-center gap-1 text-small font-semibold text-link"
                  >
                    <Paperclip aria-hidden="true" className="size-4" />
                    {inquiry.reply.attachment.name}
                  </button>
                )}
                <span className="text-caption text-muted">
                  {formatDate(inquiry.reply.sentAt, true)}
                </span>
              </div>
            ) : (
              <p className="text-caption text-muted">{t('portal.offers.awaitingReply')}</p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function OfferCard({
  offer,
  order,
  isNew,
  onAction,
}: {
  offer: ClientOffer;
  order: ClientOrderDetails;
  isNew: boolean;
  onAction: (kind: 'accept' | 'reject' | 'ask') => void;
}) {
  const { t } = useTranslation();
  const { formatDate } = useDateFormat();
  const partnerName = usePartnerName();
  const total = useOfferTotal();
  const rows = useOfferRows()(offer);
  // MW_006 §2.3: an offer past its validity date cannot be accepted (the server refuses too)
  const pastValidity =
    offer.status === 'submitted' && Boolean(offer.validUntil && offer.validUntil < cairoToday());
  const decidable = isOrderOpen(order.status) && offer.status === 'submitted' && !pastValidity;

  return (
    <article
      className={cn(
        'flex h-full flex-col gap-4 rounded-lg border-2 bg-white p-5 shadow-md',
        offer.status === 'accepted' ? 'border-success' : 'border-transparent',
        (offer.status === 'not_selected' || offer.status === 'order_cancelled') && 'opacity-70',
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold text-heading">
              {offer.company?.name ?? partnerName(offer.partnerNumber)}
            </h3>
            {isNew && (
              <span className="rounded-full bg-violet-600 px-2 text-caption font-semibold text-white">
                {t('portal.offers.new')}
              </span>
            )}
          </div>
          <StatusPill
            tone={TONES[offer.status]}
            label={t(`portal.offers.status.${offer.status}`)}
          />
        </div>
        <p dir="auto" className="text-h3 text-heading">
          {total(offer.total)}
        </p>
      </div>
      <p className="flex flex-wrap items-center gap-2 text-caption text-muted">
        <span>
          {t('portal.offers.submittedAt')}: {formatDate(offer.submittedAt, true)}
        </span>
        {offer.updatedAt && (
          <span
            title={formatDate(offer.updatedAt, true)}
            className="rounded-full bg-blue-50 px-2 font-semibold text-blue-700"
          >
            {t('portal.offers.updated')}
          </span>
        )}
        {offer.validUntil && offer.status === 'submitted' && (
          <span>{t('portal.offers.validUntil', { date: formatDate(offer.validUntil) })}</span>
        )}
      </p>
      {(offer.status === 'expired' || pastValidity) && (
        <p className="rounded-sm bg-amber-50 p-3 text-small text-amber-800">
          {t('portal.offers.expiredNote')}
        </p>
      )}
      {offer.status === 'withdrawn' && (
        <p className="rounded-sm bg-slate-50 p-3 text-small text-body">
          <span className="font-semibold">{t('portal.offers.withdrawnNote')}</span>
          {offer.withdrawalReason && `: ${offer.withdrawalReason}`}
        </p>
      )}
      {rows.length ? (
        <dl className="grid gap-x-4 gap-y-2 rounded-sm bg-slate-50 p-3 sm:grid-cols-2">
          {rows.map((row) => (
            <div key={row.label} className="flex min-w-0 flex-col">
              <dt className="text-caption text-muted">{row.label}</dt>
              <dd dir="auto" className="text-small break-words whitespace-pre-line text-heading">
                {row.value}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-small text-muted">{t('portal.offers.noDetails')}</p>
      )}
      <OfferTermsView terms={offer.terms} />
      {offer.status === 'rejected' && offer.rejectionReason && (
        <p className="rounded-sm bg-red-50 p-3 text-small text-red-700">
          <span className="font-semibold">{t('portal.offers.rejectionReason')}: </span>
          {offer.rejectionReason}
        </p>
      )}
      <Questions offer={offer} reference={order.reference} />
      <div className="mt-auto flex flex-wrap gap-2">
        {decidable && (
          <>
            <Button shape="form" onClick={() => onAction('accept')}>
              {t('portal.offers.accept')}
            </Button>
            <Button variant="secondary" shape="form" onClick={() => onAction('reject')}>
              {t('portal.offers.reject')}
            </Button>
          </>
        )}
        {canAsk(order, offer) && (
          <Button variant="ghost" shape="form" onClick={() => onAction('ask')}>
            {t('portal.offers.ask')}
          </Button>
        )}
      </div>
    </article>
  );
}

/** The offers side by side: total, every filled template field, date, status. */
function Comparison({ offers }: { offers: ClientOffer[] }) {
  const { t } = useTranslation();
  const { formatDate } = useDateFormat();
  const partnerName = usePartnerName();
  const total = useOfferTotal();
  const toRows = useOfferRows();
  const fields = offers.map((offer) => new Map(toRows(offer).map((r) => [r.label, r.value])));
  const labels = [...new Set(fields.flatMap((map) => [...map.keys()]))];
  const rows: Array<[string, (offer: ClientOffer, i: number) => string]> = [
    [t('portal.offers.total'), (offer) => total(offer.total)],
    ...labels.map((label): [string, (o: ClientOffer, i: number) => string] => [
      label,
      (_offer, i) => fields[i]!.get(label) ?? '—',
    ]),
    [t('portal.offers.submittedAt'), (offer) => formatDate(offer.submittedAt)],
    [t('portal.offers.statusLabel'), (offer) => t(`portal.offers.status.${offer.status}`)],
  ];
  return (
    <div className="relative overflow-x-auto rounded-lg bg-white shadow-md">
      <table className="w-full min-w-xl text-start text-small">
        <caption className="sr-only">{t('portal.offers.compare')}</caption>
        <thead>
          <tr className="border-b border-slate-200">
            <th scope="col" className="p-4 text-start text-muted">
              {t('portal.offers.partner')}
            </th>
            {offers.map((offer) => (
              <th key={offer.id} scope="col" className="p-4 text-start text-heading">
                {offer.company?.name ?? partnerName(offer.partnerNumber)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label} className="border-b border-slate-200 last:border-0">
              <th scope="row" className="p-4 text-start font-semibold text-muted">
                {label}
              </th>
              {offers.map((offer, i) => (
                <td key={offer.id} dir="auto" className="p-4 text-heading">
                  {value(offer, i)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Offers that were new when this page showed them. Each read marks offers as seen on the
 * server, so the 30 s refresh answers isNew:false: keep the tag for the whole visit.
 */
function useNewOfferIds(offers: ClientOffer[]) {
  const ids = useRef(new Set<string>());
  for (const offer of offers) if (offer.isNew) ids.current.add(offer.id);
  return ids.current;
}

export function OffersPanel({ order }: { order: ClientOrderDetails }) {
  const { t } = useTranslation();
  const partnerName = usePartnerName();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [compare, setCompare] = useState(false);
  const newIds = useNewOfferIds(order.offers);
  const close = () => setDialog(null);
  // the order, the list (counts, badges) and the balance all follow an action
  const sync = { invalidate: [keys.orders, keys.summary] };

  const accept = useApiMutation(
    (offer: ClientOffer) => ordersApi.acceptOffer(order.reference, offer.id),
    { ...sync, success: 'portal.offers.accepted', onSuccess: close },
  );
  const reject = useApiMutation(
    ({ offer, reason }: { offer: ClientOffer; reason?: string }) =>
      ordersApi.rejectOffer(order.reference, offer.id, reason),
    { ...sync, success: 'portal.offers.rejected', onSuccess: close },
  );
  const ask = useApiMutation(
    ({ offer, question }: { offer: ClientOffer; question: string }) =>
      ordersApi.askQuestion(order.reference, offer.id, question),
    { ...sync, success: 'portal.offers.questionSent', onSuccess: close },
  );

  if (order.offers.length === 0) {
    return (
      <EmptyState icon={Clock} title={t('portal.offers.none')} text={t('portal.offers.noneText')} />
    );
  }
  const winner = order.offers.find((offer) => offer.id === order.acceptedOfferId);
  const label = (offer: ClientOffer) => offer.company?.name ?? partnerName(offer.partnerNumber);

  return (
    <div className="flex flex-col gap-4">
      {order.status === 'in_progress' && (
        <Alert tone="success">{t('portal.offers.inProgressBanner')}</Alert>
      )}
      {winner?.company && <Winner company={winner.company} />}

      {order.offers.length > 1 && (
        <Button
          variant="secondary"
          shape="form"
          className="self-end"
          aria-pressed={compare}
          onClick={() => setCompare((value) => !value)}
        >
          {compare ? (
            <LayoutList aria-hidden="true" className="size-4" />
          ) : (
            <Columns3 aria-hidden="true" className="size-4" />
          )}
          {t(compare ? 'portal.offers.showCards' : 'portal.offers.compare')}
        </Button>
      )}

      {compare ? (
        <Comparison offers={order.offers} />
      ) : (
        <ul className="grid gap-4 lg:grid-cols-2">
          {order.offers.map((offer) => (
            <li key={offer.id}>
              <OfferCard
                offer={offer}
                order={order}
                isNew={newIds.has(offer.id)}
                onAction={(kind) => setDialog({ kind, offer })}
              />
            </li>
          ))}
        </ul>
      )}

      {dialog?.kind === 'accept' && (
        <ConfirmDialog
          title={t('portal.offers.acceptTitle', { partner: label(dialog.offer) })}
          description={t('portal.offers.acceptText')}
          confirmLabel={t('portal.offers.accept')}
          cancelLabel={t('ui.cancel')}
          onConfirm={() => {
            if (!accept.isPending) accept.mutate(dialog.offer);
          }}
          onCancel={close}
        />
      )}
      {dialog?.kind === 'reject' && (
        <RejectModal
          title={t('portal.offers.rejectTitle', { partner: label(dialog.offer) })}
          description={t('portal.offers.rejectText')}
          confirmLabel={t('portal.offers.reject')}
          busy={reject.isPending}
          onConfirm={(reason) => reject.mutate({ offer: dialog.offer, reason })}
          onClose={close}
        />
      )}
      {dialog?.kind === 'ask' && (
        <QuestionModal
          busy={ask.isPending}
          onSend={(question) => ask.mutate({ offer: dialog.offer, question })}
          onClose={close}
        />
      )}
    </div>
  );
}
