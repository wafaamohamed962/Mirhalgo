import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Check, Download, MapPin } from 'lucide-react';
import {
  REVIEW_RULES,
  SUB_RATINGS,
  type ClientOrderDetails,
  type OrderReviewInput,
} from '@mirhalgo/shared';
import { Button, StarRating, StarRatingInput, Textarea } from '../../../components/ui';
import { errorKey } from '../../../lib/apiClient';
import { useDateFormat } from '../../../lib/dateFormat';
import { openFile, ordersApi } from '../../../services/api/orders';
import { keys } from '../../../services/api/queries';
import { useOfferTotal } from '../../companyPortal/companyFormat';
import '../../../i18n/company';

/*
 * MW_006 on the client's order: the agreed total (copied at acceptance, §12.1), the timeline
 * with the company's shared milestones and files (§4.3), and the review of the winner (§6.1).
 */

export function AgreedTotal({ order }: { order: ClientOrderDetails }) {
  const { t } = useTranslation();
  const total = useOfferTotal();
  if (!order.agreedTotal) return null;
  return (
    <div className="flex flex-col">
      <dt className="text-caption text-muted">{t('portal.orders.agreedTotal')}</dt>
      <dd className="text-small font-semibold text-heading">{total(order.agreedTotal)}</dd>
    </div>
  );
}

type Entry = {
  key: string;
  at: string;
  title: string;
  note?: string | null;
  file?: { id: string; name: string } | null;
  milestone: boolean;
};

/** Status changes + shared milestones, oldest first; shared documents under the list. */
export function TimelineWithMilestones({ order }: { order: ClientOrderDetails }) {
  const { t, i18n } = useTranslation();
  const { formatDate } = useDateFormat();
  const shipment = order.shipment;
  const label = (code: string) => {
    const m = shipment?.milestones.find((x) => x.code === code);
    return m ? (i18n.language === 'ar' ? m.labelAr : m.labelEn) : code;
  };
  const entries: Entry[] = [
    ...order.timeline.map((e) => ({
      key: `s-${e.status}-${e.at}`,
      at: e.at,
      title: t(`portal.timeline.${e.status}`),
      milestone: false,
    })),
    ...(shipment?.updates ?? []).map((u) => ({
      key: `u-${u.id}`,
      at: u.at,
      title: label(u.milestone),
      note: u.note,
      file: u.file,
      milestone: true,
    })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  if (entries.length === 0) {
    return (
      <p className="rounded-lg bg-white p-5 text-small text-muted shadow-md">
        {t('portal.timeline.empty')}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-5">
      {shipment?.trackingReference && (
        <p className="rounded-lg bg-white p-4 text-small shadow-md">
          {t('portal.orders.tracking')}:{' '}
          <span dir="ltr" className="font-semibold text-heading">
            {shipment.trackingReference}
          </span>
        </p>
      )}
      <ol className="flex flex-col rounded-lg bg-white p-5 shadow-md">
        {entries.map((entry, index) => (
          <li key={entry.key} className="relative flex gap-4 pb-6 last:pb-0">
            {index < entries.length - 1 && (
              <span
                aria-hidden="true"
                className="absolute start-4 top-9 h-[calc(100%-2.25rem)] w-0.5 bg-blue-600"
              />
            )}
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full border-2 border-blue-600 bg-blue-600 text-white">
              {entry.milestone ? (
                <MapPin aria-hidden="true" className="size-4" />
              ) : (
                <Check aria-hidden="true" className="size-4" />
              )}
            </span>
            <div className="flex flex-col gap-0.5 pt-1.5">
              <p className="text-small font-semibold text-heading">{entry.title}</p>
              <p className="text-caption text-muted">
                <time dateTime={entry.at}>{formatDate(entry.at, true)}</time>
              </p>
              {entry.note && (
                <p dir="auto" className="text-small whitespace-pre-line text-body">
                  {entry.note}
                </p>
              )}
              {entry.file && (
                <button
                  type="button"
                  onClick={() => void openFile(order.reference, entry.file!.id)}
                  className="inline-flex items-center gap-1 self-start text-small font-semibold text-link"
                >
                  <Download aria-hidden="true" className="size-4" />
                  {entry.file.name}
                </button>
              )}
            </div>
          </li>
        ))}
      </ol>
      {shipment && shipment.documents.length > 0 && (
        <section className="rounded-lg bg-white p-5 shadow-md">
          <h3 className="mb-3 font-semibold text-heading">
            {t('portal.orders.shipmentDocuments')}
          </h3>
          <ul className="flex flex-col gap-2">
            {shipment.documents.map((doc) => (
              <li key={doc.id}>
                <button
                  type="button"
                  onClick={() => void openFile(order.reference, doc.id)}
                  className="inline-flex items-center gap-2 text-small font-semibold text-link"
                >
                  <Download aria-hidden="true" className="size-4" />
                  {t(`companyPortal.shipments.documentTypes.${doc.type}`)} — {doc.name}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** Rate the winning company once after completion; edit within 14 days (spec §6.1). */
export function ReviewSection({ order }: { order: ClientOrderDetails }) {
  const { t } = useTranslation();
  const { formatDate } = useDateFormat();
  const queryClient = useQueryClient();
  const review = order.review;
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState<OrderReviewInput>({
    overall: review?.overall ?? 0,
    communication: review?.communication ?? undefined,
    punctuality: review?.punctuality ?? undefined,
    value: review?.value ?? undefined,
    comment: review?.comment ?? '',
  });
  const [saving, setSaving] = useState(false);
  if (!order.canReview && !review) return null;
  const editable = review && Date.parse(review.editableUntil) > Date.now();

  const save = async () => {
    setSaving(true);
    try {
      await (review
        ? ordersApi.updateReview(order.reference, value)
        : ordersApi.submitReview(order.reference, value));
      toast.success(t('portal.review.saved'));
      setEditing(false);
      await queryClient.invalidateQueries({ queryKey: keys.order(order.reference) });
    } catch (error) {
      toast.error(t(errorKey(error)));
    } finally {
      setSaving(false);
    }
  };

  if (review && !editing) {
    return (
      <section className="flex flex-col gap-2 rounded-lg bg-white p-5 shadow-md">
        <h3 className="font-semibold text-heading">{t('portal.review.yours')}</h3>
        <StarRating value={review.overall} />
        {review.comment && (
          <p dir="auto" className="text-small whitespace-pre-line text-body">
            {review.comment}
          </p>
        )}
        <p className="text-caption text-muted">{formatDate(review.createdAt)}</p>
        {review.reply && (
          <div className="rounded-sm bg-slate-50 p-3 text-small">
            <p className="font-semibold text-heading">{t('portal.review.companyReply')}</p>
            <p dir="auto" className="whitespace-pre-line text-body">
              {review.reply.text}
            </p>
          </div>
        )}
        {editable && (
          <Button
            variant="secondary"
            shape="form"
            className="self-start"
            onClick={() => setEditing(true)}
          >
            {t('portal.review.edit')}
          </Button>
        )}
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-4 rounded-lg bg-white p-5 shadow-md">
      <h3 className="font-semibold text-heading">{t('portal.review.prompt')}</h3>
      <StarRatingInput
        legend={t('portal.review.overall')}
        value={value.overall || undefined}
        onChange={(overall) => setValue((v) => ({ ...v, overall }))}
      />
      <div className="grid gap-3 sm:grid-cols-3">
        {SUB_RATINGS.map((key) => (
          <label key={key} className="flex flex-col gap-1 text-small">
            <span className="font-semibold text-heading">{t(`portal.review.sub.${key}`)}</span>
            <select
              className="h-11 rounded-sm border border-slate-200 bg-white px-2"
              value={value[key] ? String(value[key]) : ''}
              onChange={(e) =>
                setValue((v) => ({
                  ...v,
                  [key]: e.target.value ? Number(e.target.value) : undefined,
                }))
              }
            >
              <option value="">{t('portal.review.optional')}</option>
              {[5, 4, 3, 2, 1].map((n) => (
                <option key={n} value={n}>{`${n}★`}</option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <Textarea
        label={t('portal.review.comment')}
        maxLength={REVIEW_RULES.comment.max}
        value={String(value.comment ?? '')}
        onChange={(e) => setValue((v) => ({ ...v, comment: e.target.value }))}
      />
      <Button
        shape="form"
        className="self-start"
        disabled={!value.overall}
        loading={saving}
        onClick={() => void save()}
      >
        {t('portal.review.submit')}
      </Button>
    </section>
  );
}
