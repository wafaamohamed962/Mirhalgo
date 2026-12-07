import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Lock } from 'lucide-react';
import { REVIEW_SORTS, type Review, type ReviewSort } from '@mirhalgo/shared';
import {
  Avatar,
  BackButton,
  QueryState,
  Select,
  Skeleton,
  StarRating,
  buttonClasses,
} from '../../../components/ui';
import { useDateFormat } from '../../../lib/dateFormat';
import { useCompany, useReviews } from '../../../services/api/queries';
import { useCompanyIdentity } from '../components/companyIdentity';
import { newRequestFor } from '../requests/shared';

/**
 * MW_006 §6: a rating comes only from a completed order (My Orders → the order → Rate). The
 * profile explains where to rate instead of a form.
 */
function RateNote() {
  const { t } = useTranslation();
  return (
    <div className="flex items-start gap-3 rounded-lg bg-slate-50 p-4 text-small text-body">
      <Lock aria-hidden="true" className="size-5 shrink-0 text-muted" />
      {t('portal.rate.fromOrders')}
    </div>
  );
}

function ReviewItem({ review }: { review: Review }) {
  const { formatDate } = useDateFormat();
  return (
    <article className="flex flex-col gap-2 border-b border-slate-200 py-4 last:border-0">
      <div className="flex flex-wrap items-center gap-3">
        <p dir="auto" className="font-semibold text-heading">
          {review.author}
        </p>
        <StarRating value={review.rating} />
        <p className="text-caption text-muted">{formatDate(review.createdAt)}</p>
      </div>
      {review.comment && (
        // the company's reply follows the comment on its own line
        <p dir="auto" className="whitespace-pre-line text-body">
          {review.comment}
        </p>
      )}
    </article>
  );
}

function Reviews({ companyId }: { companyId: string }) {
  const { t } = useTranslation();
  const [sort, setSort] = useState<ReviewSort>('newest');
  const reviews = useReviews(companyId, sort);
  return (
    <section className="flex flex-col gap-3 rounded-lg bg-white p-5 shadow-md">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-h3">{t('portal.reviews.title')}</h2>
        <div className="w-44">
          <Select
            label={t('portal.reviews.sort')}
            value={sort}
            onChange={(event) => setSort(event.target.value as ReviewSort)}
            options={REVIEW_SORTS.map((value) => ({
              value,
              label: t(`portal.reviews.${value}`),
            }))}
          />
        </div>
      </div>
      <QueryState
        query={reviews}
        isEmpty={(list) => list.length === 0}
        empty={<p className="py-4 text-small text-muted">{t('portal.reviews.empty')}</p>}
      >
        {(list) => (
          <div>
            {list.map((review) => (
              <ReviewItem key={review.id} review={review} />
            ))}
          </div>
        )}
      </QueryState>
    </section>
  );
}

/** /app/companies/:id (spec B5). */
export default function CompanyProfilePage() {
  const { t, i18n } = useTranslation();
  const { id = '' } = useParams();
  const company = useCompany(id);
  const identity = useCompanyIdentity();
  const number = (value: number) => value.toLocaleString(i18n.language);

  return (
    <div className="flex flex-col gap-5">
      <BackButton />
      <QueryState query={company} skeleton={<Skeleton className="h-96 rounded-lg" />}>
        {(data) => {
          const { name, logoUrl } = identity(data);
          return (
            <div className="grid gap-5 lg:grid-cols-[2fr_1fr]">
              <div className="flex flex-col gap-5">
                <section className="flex flex-col gap-4 rounded-lg bg-white p-6 shadow-md">
                  <div className="flex flex-wrap items-center gap-4">
                    <Avatar name={name} src={logoUrl} size="lg" />
                    <div className="min-w-0 flex-1">
                      <h2 dir="auto" className="text-h2">
                        {name}
                      </h2>
                      <StarRating value={data.rating} />
                    </div>
                    <Link
                      to={newRequestFor([data.id])}
                      className={buttonClasses({ shape: 'form' })}
                    >
                      {t('portal.companies.sendRequest')}
                    </Link>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {data.categories.map((category) => (
                      <span
                        key={category}
                        className="rounded-full bg-blue-50 px-3 py-1 text-caption font-semibold text-blue-600"
                      >
                        {t(`portal.companies.categories.${category}`)}
                      </span>
                    ))}
                  </div>
                  <p dir="auto" className="text-body">
                    {data.about}
                  </p>
                  <dl className="grid grid-cols-3 gap-3 rounded-sm bg-slate-50 p-4 text-center">
                    {(
                      [
                        [
                          'rating',
                          data.rating.toLocaleString(i18n.language, { maximumFractionDigits: 1 }),
                        ],
                        ['reviewsCount', number(data.reviewsCount)],
                        ['completedOrders', number(data.completedOrders)],
                      ] as const
                    ).map(([key, value]) => (
                      <div key={key}>
                        <dt className="text-caption text-muted">
                          {t(`portal.companies.stats.${key}`)}
                        </dt>
                        <dd className="text-h3 text-heading">{value}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
                <Reviews companyId={data.id} />
              </div>

              <aside className="flex flex-col gap-5">
                <section className="rounded-lg bg-white p-5 shadow-md">
                  <h2 className="mb-3 text-h3">{t('portal.companies.services')}</h2>
                  <ul className="flex flex-wrap gap-2">
                    {data.services.map((service) => (
                      <li
                        key={service}
                        className="rounded-full bg-blue-50 px-3 py-1 text-caption font-semibold text-blue-600"
                      >
                        {t(`portal.companyServices.${service}`)}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-3 text-small text-muted">
                    {t('portal.companies.years', {
                      count: data.yearsInBusiness,
                      formatted: number(data.yearsInBusiness),
                    })}
                  </p>
                </section>
                <section className="rounded-lg bg-white p-5 shadow-md">
                  <h2 className="mb-3 text-h3">{t('portal.companies.areas')}</h2>
                  <p className="text-small text-body">
                    {data.allGovernorates
                      ? t('portal.companies.allEgypt')
                      : new Intl.ListFormat(i18n.language).format(
                          data.coveredGovernorates.map((g) => t(`options.governorate.${g}`)),
                        )}
                  </p>
                </section>
                <section className="rounded-lg bg-white p-5 shadow-md">
                  <h2 className="mb-3 text-h3">{t('portal.rate.title')}</h2>
                  <RateNote />
                </section>
              </aside>
            </div>
          );
        }}
      </QueryState>
    </div>
  );
}
