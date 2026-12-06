import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Flag, Star } from 'lucide-react';
import {
  REVIEW_RULES,
  SUB_RATINGS,
  type CompanyReview,
  type ReviewsSummary,
} from '@mirhalgo/shared';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  QueryState,
  StarRating,
  Tabs,
  Textarea,
} from '../../../components/ui';
import { errorKey } from '../../../lib/apiClient';
import { useDateFormat } from '../../../lib/dateFormat';
import { useQueryParam } from '../../../lib/useUrlState';
import { companyApi } from '../../../services/api/company';
import { useCompanyReviews, usePermission } from '../../../services/api/companyQueries';
import { formatNumber } from '../companyFormat';
import { CompanyPageHeader, NewBadge } from '../components/common';

/*
 * Reviews (MW_006 §6.2): the average, the count, the 5★ → 1★ distribution and the sub-rating
 * averages (all calculated on the server); the list newest first with a star filter; one public
 * reply per review (Owner / Manager), editable for 24 hours; "Report" stores it for moderation.
 */

const STAR_FILTERS = ['all', '5', '4', '3', '2', '1'] as const;

function Summary({ summary }: { summary: ReviewsSummary }) {
  const { t } = useTranslation();
  const max = Math.max(1, ...Object.values(summary.distribution));
  return (
    <section className="grid gap-6 rounded-lg border border-slate-200 bg-white p-5 md:grid-cols-[auto_1fr_1fr]">
      <div className="flex flex-col items-center justify-center gap-1">
        <span className="text-display font-bold text-heading">
          {summary.average === null ? '—' : Number(summary.average).toFixed(1)}
        </span>
        {summary.average !== null && <StarRating value={Number(summary.average)} />}
        <span className="text-small text-muted">
          {t('companyPortal.reviews.count', { count: summary.count })}
        </span>
      </div>
      <ul className="flex flex-col gap-1.5" aria-label={t('companyPortal.reviews.distribution')}>
        {(['5', '4', '3', '2', '1'] as const).map((stars) => (
          <li key={stars} className="flex items-center gap-2 text-small">
            <span className="w-8 shrink-0" dir="ltr">
              {stars}★
            </span>
            <span className="h-2 flex-1 overflow-hidden rounded-full bg-slate-50">
              <span
                className="block h-full rounded-full bg-gold-500"
                style={{ width: `${(summary.distribution[stars] / max) * 100}%` }}
              />
            </span>
            <span className="w-8 shrink-0 text-end">
              {formatNumber(summary.distribution[stars])}
            </span>
          </li>
        ))}
      </ul>
      <dl className="grid content-center gap-2 text-small">
        {SUB_RATINGS.map((key) => (
          <div key={key} className="flex justify-between gap-2">
            <dt className="text-muted">{t(`companyPortal.reviews.sub.${key}`)}</dt>
            <dd className="font-semibold">
              {summary.subAverages[key] === null
                ? '—'
                : Number(summary.subAverages[key]).toFixed(1)}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function ReplyForm({ review, onDone }: { review: CompanyReview; onDone: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [text, setText] = useState(review.reply?.text ?? '');
  const save = useMutation({
    mutationFn: () =>
      review.reply
        ? companyApi.editReviewReply(review.id, text.trim())
        : companyApi.replyToReview(review.id, text.trim()),
    onSuccess: async () => {
      toast.success(t('companyPortal.reviews.replySaved'));
      await queryClient.invalidateQueries({ queryKey: ['company', 'reviews'] });
      onDone();
    },
    onError: (error) => toast.error(t(errorKey(error))),
  });
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) save.mutate();
      }}
    >
      <Textarea
        label={t('companyPortal.reviews.reply')}
        hint={t('companyPortal.reviews.replyHint')}
        maxLength={REVIEW_RULES.reply.max}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="flex gap-2">
        <Button type="submit" shape="form" loading={save.isPending} disabled={!text.trim()}>
          {t('companyPortal.reviews.sendReply')}
        </Button>
        <Button variant="secondary" shape="form" onClick={onDone}>
          {t('ui.cancel')}
        </Button>
      </div>
    </form>
  );
}

function ReviewCard({ review, canReply }: { review: CompanyReview; canReply: boolean }) {
  const { t } = useTranslation();
  const { formatDate } = useDateFormat();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [reporting, setReporting] = useState(false);
  const report = useMutation({
    mutationFn: () => companyApi.reportReview(review.id),
    onSuccess: async () => {
      toast.success(t('companyPortal.reviews.reported'));
      await queryClient.invalidateQueries({ queryKey: ['company', 'reviews'] });
    },
    onError: (error) => toast.error(t(errorKey(error))),
  });
  const replyEditable = review.reply && Date.parse(review.reply.editableUntil) > Date.now();
  return (
    <li className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-2">
          <StarRating value={review.overall} />
          <span className="font-semibold text-heading">{review.clientName}</span>
          {review.isNew && <NewBadge />}
        </span>
        <span className="text-caption text-muted">
          <Link
            to={`/company/shipments/${review.orderId}`}
            dir="ltr"
            className="font-semibold text-link"
          >
            {review.orderId}
          </Link>{' '}
          · {formatDate(review.createdAt)}
          {review.editedAt && ` · ${t('companyPortal.reviews.edited')}`}
        </span>
      </div>
      {review.comment && (
        <p dir="auto" className="text-small whitespace-pre-line text-body">
          {review.comment}
        </p>
      )}
      <ul className="flex flex-wrap gap-3 text-caption text-muted">
        {SUB_RATINGS.filter((key) => review[key] !== null).map((key) => (
          <li key={key}>
            {t(`companyPortal.reviews.sub.${key}`)}: {review[key]}★
          </li>
        ))}
      </ul>
      {review.reply && !editing && (
        <div className="rounded-sm bg-slate-50 p-3">
          <p className="text-caption font-semibold text-heading">
            {t('companyPortal.reviews.ourReply')}
            {review.reply.by && ` · ${review.reply.by}`}
          </p>
          <p dir="auto" className="text-small whitespace-pre-line text-body">
            {review.reply.text}
          </p>
        </div>
      )}
      {editing ? (
        <ReplyForm review={review} onDone={() => setEditing(false)} />
      ) : (
        <div className="flex flex-wrap gap-2">
          {canReply && (!review.reply || replyEditable) && (
            <Button
              variant="secondary"
              shape="form"
              className="h-10 px-3 text-small"
              onClick={() => setEditing(true)}
            >
              {review.reply
                ? t('companyPortal.reviews.editReply')
                : t('companyPortal.reviews.replyAction')}
            </Button>
          )}
          {canReply &&
            (review.reported ? (
              <span className="text-caption text-muted">
                {t('companyPortal.reviews.reportedTag')}
              </span>
            ) : (
              <Button
                variant="ghost"
                shape="form"
                className="h-10 px-3 text-small"
                onClick={() => setReporting(true)}
              >
                <Flag aria-hidden="true" className="size-4" />
                {t('companyPortal.reviews.report')}
              </Button>
            ))}
        </div>
      )}
      {reporting && (
        <ConfirmDialog
          title={t('companyPortal.reviews.reportTitle')}
          description={t('companyPortal.reviews.reportText')}
          confirmLabel={t('companyPortal.reviews.report')}
          cancelLabel={t('ui.cancel')}
          tone="danger"
          onConfirm={() => {
            setReporting(false);
            report.mutate();
          }}
          onCancel={() => setReporting(false)}
        />
      )}
    </li>
  );
}

export default function ReviewsPage() {
  const { t } = useTranslation();
  const [filter, setFilter] = useQueryParam('stars', 'all', STAR_FILTERS);
  const stars = filter === 'all' ? undefined : Number(filter);
  const reviews = useCompanyReviews(stars);
  const canReply = usePermission('reviews.reply') ?? false;
  return (
    <>
      <CompanyPageHeader
        title={t('companyPortal.nav.reviews')}
        note={t('companyPortal.reviews.note')}
      />
      <QueryState query={reviews}>
        {(data) => (
          <div className="flex flex-col gap-5">
            <Summary summary={data.summary} />
            <Tabs
              id="reviews-stars"
              label={t('companyPortal.reviews.filter')}
              value={filter}
              onChange={setFilter}
              items={STAR_FILTERS.map((value) => ({
                value,
                label: value === 'all' ? t('companyPortal.reviews.all') : `${value}★`,
              }))}
            />
            {data.items.length === 0 ? (
              <EmptyState icon={Star} title={t('companyPortal.reviews.empty')} />
            ) : (
              <ul className="flex flex-col gap-3">
                {data.items.map((review) => (
                  <ReviewCard key={review.id} review={review} canReply={canReply} />
                ))}
              </ul>
            )}
          </div>
        )}
      </QueryState>
    </>
  );
}
